# A light theme for the site only

The site painted dark unconditionally: `app/layout.tsx` put `dark` on `<html>`,
`app/tailwind.css` keyed the `dark:` variant off that always-present class, and
`shared/tokens/tokens.json` declared one palette in `:root`. There was no light
set to switch to, and ADR-0054 had made the Android shell dark for the same
reason. A member who preferred light had no choice on any device.

## The decision

1. **The site gets a second palette, the app does not.** `colorLight` in
   `shared/tokens/tokens.json` is emitted as `:root[data-theme='light']` beside
   the dark `:root`. The Android generator keeps reading `color`, so no Kotlin,
   resource or splash colour changes and this pull request carries no Android
   release note. ADR-0054's dark-only shell remains in force.
2. **Three choices, dark default.** The stored value is `light | dark | system`.
   The default stays dark so existing screenshots and the dark-only visual
   baseline still describe what a member sees on a first visit. `system` resolves
   through `matchMedia` and keeps following it while selected.
3. **The browser owns the choice.** `roy-appearance` lives in `localStorage`;
   there is no migration, endpoint or RLS policy, and a guest can change it.
   A pre-paint script in the root layout's `<head>` resolves the stored value and
   writes both `data-theme` (the palette selector) and the `dark` class (the
   Tailwind variant), so a stored light choice never flashes dark first. The
   single `theme-color` meta follows the resolved theme.
4. **One control, in the account rows.** `AppearanceToggle` sits beside the
   device's notification switch in `AccountRows`: both are device settings, not
   profile attributes, and both stay available to guests. Its labels are a
   web-only module rather than a `shared/copy` source — the app never draws the
   control, so a generated Kotlin object would only hold unused strings.
5. **Chrome follows the tokens.** The navbar, tab bar, assistant launcher,
   back control, services sheet and home strip now read semantic tokens rather
   than hardcoded dark greys, so the palette switch changes the chrome with the
   rest of the page. The generated light palette emits only the values that
   differ from dark, which keeps the shell inside its shipped-CSS budget.

## Considered options

- **Two states, stored as a boolean.** Rejected: adding "follow the system"
  later would need a storage migration; the enum costs nothing now.
- **A profile column on the server.** Rejected for this change: it would put a
  device preference behind auth, add a migration and an endpoint, and pair a
  native control the app deliberately does not draw. It remains available if
  cross-device sync becomes a requirement.
- **A cookie read by the edge.** Rejected: the preference is not needed on the
  server, and a pre-paint script already avoids the flash without a cookie on
  every cached document (ADR-0176).
- **Light theme in the APK in the same change.** Rejected: it means a second
  Compose colour scheme, new launch and splash colours, new raster baselines and
  an Android release note. Keeping the app dark is a product decision, not a
  backlog item masquerading as a bug.

## Consequences

- The token generator asserts AA on twelve light text/fill pairs before writing
  either stylesheet; the dark assertions are unchanged.
- The account toggle and a Playwright appearance spec cover the three modes,
  the pre-paint bootstrap and the light palette's contrast. The native visual
  gate keeps its dark-only captures: a light baseline there would need a light
  app screen, which does not exist by decision 1.
- Components that still name `neutral-*`, `black` or `white` directly keep doing
  so in both modes; those that already wrote a light base under a `dark:` variant
  now finally use that base. Converting the remaining hard-coded colours is a
  per-surface job, not part of this decision.
