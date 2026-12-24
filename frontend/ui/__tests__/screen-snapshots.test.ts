import { describe, expect, it } from 'vitest';

import { composeScreenContext, type ScreenBase } from '@/frontend/state/screen-context';
import type { ScreenScope } from '@/frontend/state/screen-scopes';
import type { ScreenContext } from '@/shared/contracts/screen-context';
import { resolveScreen } from '@/shared/contracts/screens';
import { athkarScreenScope } from '@/frontend/ui/athkar/athkar-screen-scope';
import { accountScreenScope } from '@/frontend/ui/account/account-screen-scope';
import { calculatorScreenScope } from '@/frontend/ui/calculator/calculator-screen-scope';
import { codingTaskScope, codingTasksScope } from '@/frontend/ui/coding/coding-screen-scope';
import {
  communityComposerScope,
  communityFeedScope,
  communityPostScope,
} from '@/frontend/ui/community/community-screen-scope';
import { consultationBookingScope } from '@/frontend/ui/consultation/consultation-screen-scope';
import {
  flashcardsCardEditScope,
  flashcardsDeckPageScope,
  flashcardsReviewScope,
  flashcardsScreenScope,
  flashcardsSharedScope,
} from '@/frontend/ui/flashcards/flashcards-screen-scope';
import {
  habitflowHabitScope,
  habitflowScreenScope,
} from '@/frontend/ui/habitflow/habitflow-screen-scope';
import {
  linksnapScreenScope,
  linksnapUnlockScope,
} from '@/frontend/ui/linksnap/linksnap-screen-scope';
import { newsScreenScope } from '@/frontend/ui/news/news-screen-scope';
import { notificationsScreenScope } from '@/frontend/ui/notifications/notifications-screen-scope';
import { notesEditorScope, notesScreenScope } from '@/frontend/ui/notes/notes-screen-scope';
import {
  quranScreenScope,
  quranSurahScreenScope,
  quranTafsirScope,
} from '@/frontend/ui/quran/quran-screen-scope';
import { ratesScreenScope } from '@/frontend/ui/rates/rates-screen-scope';
import { scanScreenScope } from '@/frontend/ui/scan/scan-screen-scope';
import {
  spendtrackExpenseScope,
  spendtrackScreenScope,
} from '@/frontend/ui/spendtrack/spendtrack-screen-scope';

/**
 * The nine app roots, each with the snapshot it publishes (ADR-0181, #1420).
 *
 * One fixture per app: the route the member is on, the title the document
 * carries, and the scope the surface registers while it draws. The assertion is
 * the composition the turn actually receives — the registry's own screen id and
 * title, plus whatever the surface added — so a root that stops registering is
 * a failing fixture rather than a quiet gap.
 *
 * `title` stands in for `document.title` here: the publisher's own test proves
 * the browser's title reaches the snapshot, and this one proves each app's
 * registration composes with it.
 */
interface AppFixture {
  app: string;
  route: string;
  search?: string;
  screenId: string;
  title: string;
  scopes: ScreenScope[];
  expect: Partial<Pick<ScreenContext, 'tab' | 'focus' | 'fields' | 'overlays'>>;
}

/** The account subtree's scope for a path, as the layout registers it. */
function accountScope(path: string): ScreenScope {
  const scope = accountScreenScope(path);
  if (!scope) throw new Error(`no account screen scope for ${path}`);
  return scope;
}

const APPS: readonly AppFixture[] = [
  {
    app: 'news',
    route: '/news',
    screenId: 'news',
    title: 'أخبار اليوم',
    scopes: [newsScreenScope()],
    expect: { tab: null, focus: null, fields: {}, overlays: [] },
  },
  {
    app: 'rates',
    route: '/rates',
    screenId: 'rates',
    title: 'أسعار الصرف',
    scopes: [ratesScreenScope('parallel')],
    expect: { tab: 'parallel' },
  },
  {
    app: 'scan',
    route: '/scan',
    screenId: 'scan',
    title: 'ماسح الرموز',
    scopes: [scanScreenScope()],
    expect: { tab: null, focus: null, fields: {}, overlays: [] },
  },
  {
    app: 'quran',
    route: '/quran',
    screenId: 'quran',
    title: 'القرآن الكريم',
    scopes: [quranScreenScope()],
    expect: { tab: null, focus: null },
  },
  {
    app: 'quran-surah',
    route: '/quran/18',
    screenId: 'quran-surah',
    title: 'سورة الكهف',
    scopes: [quranSurahScreenScope(18)],
    expect: { focus: { kind: 'surah', id: '18' } },
  },
  {
    app: 'athkar',
    route: '/athkar/evening',
    screenId: 'athkar',
    title: 'أذكار الصباح والمساء',
    scopes: [athkarScreenScope('evening')],
    expect: { tab: 'evening' },
  },
  {
    app: 'linksnap',
    route: '/',
    search: 'tab=/linksnap',
    screenId: 'linksnap',
    title: 'اختصار الروابط',
    scopes: [linksnapScreenScope()],
    expect: { tab: '/linksnap', focus: null, fields: {} },
  },
  {
    app: 'linksnap-unlock',
    route: '/linksnap/unlock/abc123',
    screenId: 'linksnap-unlock',
    title: 'رابط محمي',
    scopes: [linksnapUnlockScope()],
    expect: { fields: {} },
  },
  {
    app: 'habitflow',
    route: '/habitflow',
    screenId: 'habitflow',
    title: 'تتبُّع العادات',
    scopes: [habitflowScreenScope(null)],
    expect: { focus: null },
  },
  {
    app: 'spendtrack',
    route: '/spendtrack',
    screenId: 'spendtrack',
    title: 'المصروفات',
    scopes: [spendtrackScreenScope('last_7')],
    expect: { tab: 'last_7' },
  },

  {
    app: 'notes',
    route: '/notes',
    screenId: 'notes',
    title: 'الملاحظات',
    scopes: [notesScreenScope()],
    expect: { tab: null, focus: null, fields: {}, overlays: [] },
  },
  {
    app: 'community',
    route: '/community',
    screenId: 'community',
    title: 'المجتمع',
    scopes: [communityFeedScope('following')],
    expect: { tab: 'following', focus: null, fields: {} },
  },
  {
    app: 'community-post',
    route: '/community/hello-world',
    screenId: 'community-post',
    title: 'منشور',
    scopes: [communityPostScope('post-1')],
    expect: { focus: { kind: 'post', id: 'post-1' }, fields: {} },
  },
  {
    app: 'account',
    route: '/account',
    screenId: 'account',
    title: 'حسابي',
    scopes: [accountScope('/account')],
    expect: { focus: null, fields: {}, overlays: [] },
  },
  {
    app: 'notifications',
    route: '/notifications',
    screenId: 'notifications',
    title: 'الإشعارات',
    scopes: [notificationsScreenScope()],
    expect: { tab: null, focus: null, fields: {}, overlays: [] },
  },
  {
    app: 'calculator',
    route: '/calculator',
    screenId: 'calculator',
    title: 'الحاسبة',
    scopes: [calculatorScreenScope({ expression: '12×3', scientific: true }, { result: '36' })],
    expect: { tab: 'scientific', fields: { expression: '12×3', result: '36' } },
  },
  {
    app: 'flashcards',
    route: '/cards',
    screenId: 'flashcards',
    title: 'بطاقات الاستذكار',
    scopes: [flashcardsScreenScope()],
    expect: { focus: null, fields: {}, overlays: [] },
  },
  {
    app: 'flashcards-deck',
    route: '/cards/deck-1',
    screenId: 'flashcards-deck',
    title: 'مجموعة',
    scopes: [flashcardsDeckPageScope('deck-1')],
    expect: { focus: { kind: 'deck', id: 'deck-1' }, fields: {} },
  },
  {
    app: 'flashcards-review',
    route: '/cards/deck-1/review',
    screenId: 'flashcards-review',
    title: 'مراجعة بطاقات',
    scopes: [flashcardsReviewScope('card-1')],
    expect: { focus: { kind: 'card', id: 'card-1' }, fields: {} },
  },
  {
    app: 'flashcards-shared',
    route: '/cards/shared/abc123',
    screenId: 'flashcards-shared',
    title: 'مجموعة مشتركة',
    scopes: [flashcardsSharedScope()],
    expect: { focus: null, fields: {}, overlays: [] },
  },
  {
    app: 'consultation',
    route: '/consultation/book',
    screenId: 'consultation',
    title: 'حجز استشارة',
    scopes: [consultationBookingScope('slots', 'pkg-1')],
    expect: { tab: 'slots', focus: { kind: 'package', id: 'pkg-1' }, fields: {} },
  },
  {
    app: 'coding',
    route: '/coding',
    screenId: 'coding',
    title: 'مهام البرمجة',
    scopes: [codingTasksScope()],
    expect: { focus: null, fields: {}, overlays: [] },
  },
  {
    app: 'coding-task',
    route: '/coding/task-1',
    screenId: 'coding',
    title: 'تفاصيل المهمة',
    scopes: [codingTaskScope('task-1')],
    expect: { focus: { kind: 'task', id: 'task-1' }, fields: {} },
  },
];

/** The route provider's half of the snapshot, for one fixture. */
function baseOf(fixture: AppFixture): ScreenBase {
  const resolved = resolveScreen(fixture.route, fixture.search ?? '');
  return {
    route: fixture.route,
    product: resolved?.product ?? '',
    screenId: resolved?.screenId ?? '',
    title: fixture.title,
    tab: resolved?.tab ?? null,
  };
}

describe('the app roots', () => {
  for (const fixture of APPS) {
    it(`${fixture.app} answers with its screen id and title`, () => {
      const snapshot = composeScreenContext(baseOf(fixture), fixture.scopes);

      expect(snapshot.screenId).toBe(fixture.screenId);
      expect(snapshot.title).toBe(fixture.title);
      expect(snapshot.route).toBe(fixture.route);
      expect(snapshot).toMatchObject(fixture.expect);
    });
  }

  it('names the surface the route table carries, not a second list', () => {
    expect(APPS.map(({ route, search }) => resolveScreen(route, search ?? '')?.screenId)).toEqual(
      APPS.map(({ screenId }) => screenId)
    );
  });
});

describe('the records a surface puts in hand', () => {
  const notes = (): ScreenBase => baseOf(APPS.find(({ app }) => app === 'notes') as AppFixture);

  it('reports the note being edited and not its unsent body', () => {
    const scope = notesEditorScope({ id: 'note-1', body: 'مسودَّة لم تُرسل' });
    const snapshot = composeScreenContext(notes(), [notesScreenScope(), scope as ScreenScope]);

    expect(snapshot.focus).toEqual({ kind: 'note', id: 'note-1' });
    expect(snapshot.overlays).toEqual([{ id: 'notes.editor', kind: 'dialog' }]);
    expect(snapshot.fields).toEqual({});
    expect(JSON.stringify(snapshot)).not.toContain('مسودَّة');
  });

  it('reports the expense form’s allowlisted fields and nothing else', () => {
    const scope = spendtrackExpenseScope(
      {
        amount: '12.50',
        category_id: 'food',
        date: '2026-11-15',
        description: 'قهوة',
        currency: 'SYP',
        password: 'hunter2',
      },
      'expense-1'
    );
    const snapshot = composeScreenContext(
      baseOf(APPS.find(({ app }) => app === 'spendtrack') as AppFixture),
      [spendtrackScreenScope('this_month'), scope]
    );

    expect(snapshot.focus).toEqual({ kind: 'expense', id: 'expense-1' });
    expect(snapshot.fields).toEqual({
      amount: '12.50',
      category_id: 'food',
      date: '2026-11-15',
      description: 'قهوة',
      currency: 'SYP',
    });
    expect(JSON.stringify(snapshot)).not.toContain('hunter2');
  });

  it('reports the habit the edit dialog holds, above the dashboard', () => {
    const snapshot = composeScreenContext(
      baseOf(APPS.find(({ app }) => app === 'habitflow') as AppFixture),
      [habitflowScreenScope('habit-1'), habitflowHabitScope(true, 'habit-1') as ScreenScope]
    );

    expect(snapshot.focus).toEqual({ kind: 'habit', id: 'habit-1' });
    expect(snapshot.overlays).toEqual([{ id: 'habitflow.habit', kind: 'dialog' }]);
    expect(snapshot.fields).toEqual({});
  });

  it('reports the Ayah whose tafsir is open beside the sura', () => {
    const snapshot = composeScreenContext(
      baseOf(APPS.find(({ app }) => app === 'quran-surah') as AppFixture),
      [quranSurahScreenScope(18), quranTafsirScope(10) as ScreenScope]
    );

    expect(snapshot.focus).toEqual({ kind: 'ayah', id: '10' });
    expect(snapshot.overlays).toEqual([{ id: 'quran-surah.tafsir', kind: 'dialog' }]);
  });

  it('reports the post being read, by id, and never its words', () => {
    const snapshot = composeScreenContext(
      baseOf(APPS.find(({ app }) => app === 'community-post') as AppFixture),
      [communityPostScope('post-1')]
    );

    expect(snapshot.focus).toEqual({ kind: 'post', id: 'post-1' });
    expect(snapshot.fields).toEqual({});
    expect(snapshot.text).toBe('');
  });

  it('names the composer and refuses the draft nobody has sent', () => {
    const scope = communityComposerScope(true, 'مسودَّة لم تُرسل', 'post-1');
    const snapshot = composeScreenContext(
      baseOf(APPS.find(({ app }) => app === 'community') as AppFixture),
      [communityFeedScope('following'), scope as ScreenScope]
    );

    expect(snapshot.overlays).toEqual([{ id: 'community.composer', kind: 'dialog' }]);
    expect(snapshot.focus).toEqual({ kind: 'post', id: 'post-1' });
    expect(snapshot.fields).toEqual({});
    expect(snapshot.text).toBe('');
    expect(JSON.stringify(snapshot)).not.toContain('مسودَّة');
  });

  it('registers nothing while the composer is closed', () => {
    expect(communityComposerScope(false, 'مسودَّة')).toBeNull();
  });

  it('names the open card dialog without its unsent draft', () => {
    const snapshot = composeScreenContext(
      baseOf(APPS.find(({ app }) => app === 'flashcards-deck') as AppFixture),
      [flashcardsDeckPageScope('deck-1'), flashcardsCardEditScope(true, 'card-1') as ScreenScope]
    );

    expect(snapshot.overlays).toEqual([{ id: 'flashcards-deck.card-edit', kind: 'dialog' }]);
    expect(snapshot.focus).toEqual({ kind: 'card', id: 'card-1' });
    expect(snapshot.fields).toEqual({});
  });

  it('keeps the deck in hand when a new card dialog has no card yet', () => {
    const snapshot = composeScreenContext(
      baseOf(APPS.find(({ app }) => app === 'flashcards-deck') as AppFixture),
      [flashcardsDeckPageScope('deck-1'), flashcardsCardEditScope(true, null) as ScreenScope]
    );

    expect(snapshot.overlays).toEqual([{ id: 'flashcards-deck.card-edit', kind: 'dialog' }]);
    expect(snapshot.focus).toEqual({ kind: 'deck', id: 'deck-1' });
  });

  it('publishes the calculator expression and result, and nothing from a credential', () => {
    const snapshot = composeScreenContext(
      baseOf(APPS.find(({ app }) => app === 'calculator') as AppFixture),
      [calculatorScreenScope({ expression: '12×3', scientific: true }, { result: '36' })]
    );

    expect(snapshot.fields).toEqual({ expression: '12×3', result: '36' });
    expect(snapshot.text).toBe('');
  });
});
