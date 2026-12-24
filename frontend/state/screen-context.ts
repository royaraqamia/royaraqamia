import { readableFields, readableText } from '@/shared/contracts/screen-context-fields';
import {
  SCREEN_CONTEXT_OVERLAYS_MAX,
  plainText,
  type ScreenContext,
  type ScreenContextInput,
  type ScreenContextOverlay,
} from '@/shared/contracts/screen-context';
import { resolveScreen, scopeIsBlind, screenIsBlind } from '@/shared/contracts/screens';
import { SITE_NAME } from '@/frontend/shared/metadata';
import { screenScopes, type ScreenScope } from './screen-scopes';
import { screenLocation } from './screen-location';

/**
 * The screen this tab is on, as the tab knows it (ADR-0181).
 *
 * It lives in the session's memory and nowhere else: not in `localStorage`, not
 * in a cookie, not in a table, and not in a log. A page the member left is not
 * context, it is a record of where they have been, so a reload starts blind and
 * the shell's route provider fills the location again as the page mounts.
 *
 * It is a module rather than a React context on purpose. The shell records the
 * route and title cheaply before the assistant panel's chunk loads; the
 * composer reads `publishedScreen()` at the moment it sends a turn, which is
 * exactly when it has to be current — a render-based value would be a keystroke
 * behind, and debouncing field edits would only make the snapshot older.
 *
 * Two sources feed it: the shell's route provider (`screen-location.ts`),
 * which owns everything a path knows, and the overlay registry in
 * `screen-scopes.ts`, which is what a surface registers while it is on screen —
 * the sheet it opened, the record in hand, the fields it may show (#1419). The
 * registry is a separate module so a page that registers a scope does not carry
 * the policy into its bundle; this file is the panel's half, where the policy
 * is applied and the snapshot is composed.
 */

export {
  registerScreenScope,
  screenScopes,
  subscribeScreenScopes,
  type ScreenScope,
  type ScreenScopeKind,
} from './screen-scopes';

/** What the route provider alone knows: the path and the surface it draws. */
export interface ScreenBase {
  route: string;
  product: string;
  screenId: string;
  title: string;
  tab: string | null;
}

/** `%s | SITE_NAME`, the template `app/layout.tsx` gives every page. */
const TITLE_SUFFIX = ` | ${SITE_NAME}`;

/** The page's own title, without the site's name appended to it. */
function screenTitle(title: string): string {
  const value = plainText(title);
  return value.endsWith(TITLE_SUFFIX) ? value.slice(0, -TITLE_SUFFIX.length).trim() : value;
}

/** A path the matrix does not carry still has a first segment to name it by. */
function productOfRoute(pathname: string): string {
  const [first] = pathname.split('/').filter(Boolean);
  return first ?? 'site';
}

/**
 * What a turn sends, or `null` when this tab has no eyes yet.
 *
 * Composed at read time from the shell's recorded location and the scopes the
 * current surface registered, so a navigation, an opened sheet and a keystroke
 * are all reflected without waiting for a settle timer or for a publish event.
 */
export function publishedScreen(): ScreenContextInput | null {
  const here = screenLocation();
  if (!here) return null;

  const resolved = resolveScreen(here.pathname, here.search);
  const registered = screenScopes();

  // The admin area publishes nothing at all, and an admin dialog opened over a
  // member page closes the eyes just as the route does (ADR-0181, decision 8).
  if (
    (resolved !== null && screenIsBlind(resolved.screenId)) ||
    registered.some((scope) => scopeIsBlind(scope.id))
  ) {
    return { blind: true };
  }

  return composeScreenContext(
    {
      route: here.pathname,
      product: resolved?.product ?? productOfRoute(here.pathname),
      screenId: resolved?.screenId ?? '',
      title: screenTitle(here.title),
      tab: resolved?.tab ?? null,
    },
    registered
  );
}

/** The screen's own registration: the last one, because a page registers once. */
function screenScopeOf(all: readonly ScreenScope[]): ScreenScope | null {
  for (let index = all.length - 1; index >= 0; index -= 1) {
    const candidate = all[index];
    if (candidate?.kind === 'screen') return candidate;
  }
  return null;
}

/**
 * The snapshot the turn receives, composed from the route and the stack.
 *
 * The topmost overlay is what the member has in hand, so its focus, tab, fields
 * and text win; the page underneath is still visible by route, title and overlay
 * list. A screen whose policy allows nothing (or has no policy at all) reports
 * no fields and no text, whatever its registration asked for — which is what an
 * opt-out means (ADR-0181, decision 4 and 5).
 */
export function composeScreenContext(
  base: ScreenBase,
  registered: readonly ScreenScope[] = screenScopes()
): ScreenContext {
  const overlays: ScreenContextOverlay[] = registered
    .filter((scope) => scope.kind !== 'screen')
    .map(({ id, kind }) => ({ id, kind }))
    .slice(-SCREEN_CONTEXT_OVERLAYS_MAX);

  const screen = screenScopeOf(registered);
  const open = registered.filter((scope) => scope.kind !== 'screen');
  const active = open.length > 0 ? (open.at(-1) ?? null) : screen;

  return {
    ...base,
    tab: active?.tab ?? base.tab,
    overlays,
    focus: active?.focus ?? screen?.focus ?? null,
    fields: readableFields(base.screenId, active?.fields ?? []),
    text: readableText(base.screenId, active?.text ?? ''),
    updatedAt: new Date().toISOString(),
  };
}
