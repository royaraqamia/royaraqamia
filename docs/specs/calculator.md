# Calculator — plan

«الحاسبة» is the family's eleventh app: a fast, exact calculator that works
with the radio off, signed out, and on the same page for a guest and a member.
It is modelled on the phone calculators members already use, not on a new
interaction to learn.

The decision is [ADR-0297](../adr/0297-the-calculator-evaluates-exactly-on-the-device.md).
The surface is `/calculator` (the home strip tab `/?tab=/calculator`), listed in
the `التَّطبيقات` sheet after «بطاقات الاستذكار», and bundled in the Android app
as a member of the eleven-app catalog.

## Behaviour

| Area        | Rule                                                                                                                                                                                                                                                                                      |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Parsing     | Numbers, `+ − × ÷ ^`, postfix `%` and `!`, parentheses, constants `π` and `e`, `Ans`, implicit multiplication, functions `sin cos tan asin acos atan ln log sqrt cbrt abs`.                                                                                                               |
| Precision   | Finite decimals and `+ − × ÷ %` integer powers are exact BigInt rationals. Irrational results go through a 15-significant-digit decimal path and come back as a rational. Max 1,000 digits per side.                                                                                      |
| Display     | Up to 12 significant digits, half up; thousands grouped with `,`; scientific notation at `10^12` and below `10^-9`; trailing zeros trimmed; no negative zero. `0.1 + 0.2` is `0.3`.                                                                                                       |
| Percent     | Smart percent: `A + B% = A + A·B/100`, `A − B% = A − A·B/100`; `A × B%` and `A ÷ B%` use `B/100`; standalone `B%` is `B/100`. `100 + 10% + 10% = 121`.                                                                                                                                    |
| Precedence  | `!` binds to the primary, `^` is right-associative and allows a signed exponent, `%` applies to the whole power (`3!^2% = 0.36`), unary minus reads `-2^2 = -4`.                                                                                                                          |
| Errors      | Incomplete input shows no error; syntax, division by zero, domain and too-large answers show one Arabic sentence in the display and are never written to history.                                                                                                                         |
| Input       | An editable expression field with live result preview, function keys that wrap the trailing operand (`30` → `sin(30)`), token-aware backspace, full desktop keyboard, paste normalization of Arabic-Indic digits and symbols.                                                             |
| Modes       | «عادي» and «علمي»; the scientific panel adds trig/inverse trig (`2nd`), `DEG`/`RAD`, logs, roots, parentheses, `x²`, `xʸ`, `π`, `e`, `n!`, `ANS` and memory `MC/MR/M+/M−/MS`.                                                                                                             |
| Persistence | Per-identity `localStorage` key `royaraqamia:calculator:v1:<identity>`: history (max 100), memory rational, angle unit and scientific mode. History stores the exact resolved `Ans` fraction so a row always replays to its own result.                                                   |
| Layout      | House semantic tokens in light and dark; centered display title and shared `TabChips` mode tabs below it; Aref Ruqaa (`--font-digits`) for read-only numbers; the expression field stays in the UI face. The keypad is `dir="ltr"` with operators on the right; 44 px+ targets on phones. |

## What is not in v1

- No account tables, outbox or cross-device history sync. The persistence
  boundary is one small serialisable object, so a future Local Store product can
  take it over without touching the engine or the UI.
- No unit or currency converter: `/rates` owns live rates and their freshness,
  and a converter is a separate product decision.

## Verification

- `frontend/ui/calculator/__tests__/engine.test.ts` — arithmetic, percent,
  functions, errors, limits and formatting.
- `frontend/state/calculator/__tests__/use-calculator.test.ts` — keypad
  transitions, memory, history and persistence round-trips.
- `e2e/calculator.spec.ts` — the rendered surface: exact decimals, chained
  `Ans`, smart percent, scientific mode, keyboard, reload persistence, the apps
  sheet row and the 393 × 852 phone layout.
- Gates: `check:surfaces`, `check:screens`, `check:plan`, `check:native-manifest`,
  `check:native-graph`, `check:css-sources`, `check:copy`, `check:digits`,
  `check:arabic`, `check:read-policy` and the route's weight budget in
  `perf/budget.json`.
