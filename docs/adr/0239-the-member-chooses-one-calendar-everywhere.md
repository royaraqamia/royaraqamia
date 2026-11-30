# The member chooses one calendar everywhere

Dates read Hijri across the site and the app today, with deliberate Gregorian
exceptions: rates printed both calendars side by side, memory facts and news
digests were Gregorian, spendtrack picked its own formatter, and the two
clients pinned their output with a Hijri-only fixture. A member had no way to
choose, and adding one by changing each formatter locally would have produced
exactly the mix this decision removes.

## The decision

- **One choice per member**: `user_settings.date_calendar` is `'hijri'` (the
  shipped default, Umm al-Qura) or `'gregorian'`. It is owned by the member's
  RLS policy and read from `GET /api/me` by both clients; the account switch
  writes `PATCH /api/account/date-calendar`. A guest reads Hijri and sees no
  switch, because a document cannot carry a per-visitor cookie ([ADR-0176](0176-a-document-that-sets-a-cookie-is-a-document-no-one-can-cache.md)).
- **One formatter**: `shared/date-display.ts#formatCalendarDate(date, calendar, options)`
  is the only place an instant or a day becomes text. The browser gets the
  calendar from the session's active value; a server route, a digest or a
  recalled-memory citation passes the calendar it read for that member. A
  module is shared by all requests, so server code never holds the choice in
  module state.
- **Entry follows display**: the web picker renders either grid but stores only
  ISO `YYYY-MM-DD`; the app's platform date dialogs format their labels from
  the same choice. Stored values never name a calendar.
- **What is not a calendar stays as it is**: relative sentences (`منذ خمس
دقائق`, `الآن`) name no calendar and keep their [ADR-0104](0104-a-shared-formatter-returns-parts-not-sentences.md)
  split. Time zones — the visitor's clock, and Damascus where a rule names it —
  do not change. Both calendars use Latin digits and Arabic month names.

## Why not the alternatives

- **A locale setting**. `ar-SA` and `ar-SY` carry more than a calendar: weekday
  names, month names, digit systems and collation. A locale toggle would move
  several of those at once and would not say what a Hijri date means.
- **A cookie or a document prop**. A cookie on a document makes it uncached for
  everyone ([ADR-0176](0176-a-document-that-sets-a-cookie-is-a-document-no-one-can-cache.md)),
  and the account subtree is deliberately a static shell.
- **A formatter that reads a global on the server**. Two members' requests
  share the module; the last reader would decide what everyone sees. Only the
  browser, where the value belongs to one person, publishes it as state.

## Consequences

- The rates board and the consultation hint lose their second calendar: a
  chosen calendar is the one shown, with no exception.
- Memory recall, news dates and scan history format their dates from the
  member's choice at read or write time, so inbox and screen agree.
- The parity fixture carries both calendars, and `check:parity` still fails a
  Kotlin stamp that bypasses the shared formatter.
- The choice is observable: the browser publishes it through
  `useSyncExternalStore` and the app through Compose state, so an always-mounted
  date repaints when the switch changes instead of waiting for navigation.
