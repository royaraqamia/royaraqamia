# royaraqamia

> We build websites and applications with an entrepreneurial vision that benefits people; we also provide students and new graduates with comprehensive professional training for building websites and applications.

**royaraqamia** is a private, production-grade monorepo that powers the company's marketing site and a suite of first-party SaaS products — a public community and a certificate-verification service — all unified under a single Next.js application, a shared clean-architecture backend, and one Supabase database.

|                    |                                                                                            |
| ------------------ | ------------------------------------------------------------------------------------------ |
| **Stack**          | Next.js 16 · React 19 · TypeScript 7 · Tailwind CSS 4                                      |
| **Backend**        | Hexagonal architecture (ports & adapters) over Supabase                                    |
| **Database**       | Supabase (PostgreSQL 17, Auth, Storage, RLS)                                               |
| **Infrastructure** | Illevante VPS (next start in Docker, Caddy) · Upstash Redis · Resend · Sentry · Cloudflare |
| **Testing**        | Vitest (unit/integration) · Playwright (E2E)                                               |
| **Language**       | Arabic (primary, RTL)                                                                      |

---

## Table of Contents

- [Project Description](#project-description)
- [Architecture & Directory Structure](#architecture--directory-structure)
- [Prerequisites & Tech Stack](#prerequisites--tech-stack)
- [Getting Started](#getting-started)
- [Environment Variables](#environment-variables)
- [Running the Test Suite](#running-the-test-suite)
- [Deployment](#deployment)
- [License](#license)

---

## Project Description

The application is a single Next.js 16 (App Router) deployment that serves multiple products from one codebase:

- **Marketing site** — the company's landing page, portfolio, services, and training offerings (`app/page.tsx`).
- **Community** — the public, SEO-oriented article feed rendered from Markdown (`app/community`).
- **News** — a daily Arabic digest of world news, written by a scheduled workflow from a fixed source list and published to `/news` (`app/news`, `.github/workflows/news-digest.yml`). Readers propose sources by pasting any link; an hourly worker (`scripts/news/resolve-source-requests.mjs`) turns it into a feed and adds it to that reader's own list, or flags it for a human.

- **Certificates** — certificate issuance, admin management, and QR-based public verification (`app/admin/certificates`, `app/verify`).
- **Auth & Accounts** — OTP-based email authentication, password reset, and admin role management (`app/auth`).

The backend is intentionally decoupled from Next.js: business logic lives in `backend/services`, data access behind interfaces in `backend/repositories`, external integrations behind interfaces in `backend/clients`, and thin inbound handlers in `backend/controllers`. Server-side data fetching for React Server Components lives in `backend/loaders`. The frontend is organized by feature (`frontend/ui`, `frontend/state`, `frontend/api`) with shared utilities, transport layers, and a structured logger per side (`backend/shared/logger`, `frontend/shared/logger`). All DI wiring is centralized in `backend/config` factory functions.

---

## Architecture & Directory Structure

The codebase is split into four concerns: **routes** (`app/`), **backend** (ports & adapters), **frontend** (UI & client state), and **shared contracts**. Tests live alongside their source.

```
royaraqamia/
├── app/                          # Next.js App Router — pages, layouts, route handlers

│   ├── admin/certificates/       #   Certificate CRUD (admin only)
│   ├── api/version/              #   Version probe endpoint
│   ├── app-info/                 #   Application information page
│   ├── auth/                     #   Login, signup, OTP, password reset/update
│   ├── community/                #   Public community (list + [slug] article)
│   ├── community/                #   The public community feed and composer
│   ├── habitflow/                #   Habit tracker product (+ api/)
│   ├── linksnap/                 #   URL shortener product (+ api/, landing)
│   ├── spendtrack/               #   Expense tracker product (+ categories/)
│   ├── verify/                   #   Public certificate verification
│   ├── terms/ · privacy/ · offline/
│   ├── layout.tsx · page.tsx     #   Root marketing layout & home page
│   └── global.css                #   Tailwind entry point
│
├── backend/                      # Clean architecture — business logic + infrastructure
│   ├── clients/                  #   Outbound adapters (Resend email, Cloudflare Turnstile, Upstash)
│   ├── config/                   #   Composition roots / DI wiring — factory functions that bind
│   │                             #   concretes to interfaces (auth.ts, linksnap.ts, habitflow.ts, …)
│   ├── controllers/              #   Thin inbound handlers — parse request → call ONE service → shape
│   │                             #   response (auth, certificates, spendtrack, linksnap)
│   ├── loaders/                  #   Server-side data loaders for React Server Components
│   ├── middleware/               #   Session middleware, auth guards, rate-limit helpers
│   ├── models/                   #   Data shapes (Supabase auto-generated database types)
│   ├── repositories/             #   Data access — the only code that knows the DB, behind interfaces
│   ├── services/                 #   Pure business logic (auth, blogpress, certificates, habitflow,
│   │                             #   linksnap, notifications, spendtrack)
│   ├── shared/                   #   Leaf utilities — logger, admin-validator, rate limiters, error classes
│   └── transport/                #   Network mechanics — HTTP helpers, cookies, cache revalidation
│
├── frontend/                     # Client-side code, organized by layer
│   ├── api/                      #   Domain-meaningful API calls (auth, blogpress, spendtrack, …)
│   ├── state/                    #   React hooks & contexts (session, notifications, product state)
│   ├── transport/                #   Network mechanics — HTTP client (request<T>), Supabase browser client
│   ├── shared/                   #   Leaf utilities — logger, constants, fonts, formatting, metadata (no app imports)
│   └── ui/                       #   Components / views / screens — presentation only
│       ├── primitives/           #     Low-level UI primitives (shadcn/ui: button, dialog, input, …)
│       ├── shared/               #     Cross-cutting UI (error boundary, navbar, page-header)
│       ├── app-shell/            #     App layout shell
│       └── <product>/            #     Product-specific components (blogpress, habitflow, linksnap, …)
│
├── shared/                       # The API contract — request/response types both sides import
│   └── contracts/                #   Zod schemas + TS types per domain (auth, community, certificates, …)
│
├── supabase/
│   └── migrations/               #   Versioned SQL migrations (schema, RLS, storage buckets)
│
├── e2e/                          # Playwright end-to-end tests (+ responsive variants)
│   └── setup-test-user.ts        #   Bootstraps a test account via Supabase Admin API
│
├── scripts/
│   ├── generate-icons.mjs    #   Icon/PWA asset generation
│   ├── compute-version.mjs   #   Bakes the deploy identity into the server bundle
│   ├── android-release.mjs   #   The Android cut: grade a batch, write its notes
│   └── android-publish.mjs   #   Sign the APK, stamp and serve the manifest
│
├── data/                         # Static content (e.g. testimonials)
├── public/                       # Static assets, PWA files
├── .github/
│   ├── actions/setup-environment #   Composite Node/CI setup action
│   ├── workflows/code-quality.yml#   Lint, format, type-check, test, build pipeline
│   └── workflows/android-release.yml #   The APK batch cut (dispatched by hand)
│
├── package.json                  # Scripts, dependencies, engines
├── next.config.js                # Security headers, CSP, Sentry & bundle-analyzer wiring
├── vitest.config.mts             # Unit/integration test runner config
├── playwright.config.ts          # E2E config (5 device projects, auto web server)
├── example.env                   # Environment template (safe to commit)
└── tsconfig.json                 # Strict TypeScript configuration
```

> **Separation of concerns:** The dependency rule flows inward: `controller → service → repository / client`. Controllers never contain business logic; services depend on interfaces, never on HTTP or SQL directly; repositories are the only code that knows the database. All DI wiring is centralized in `backend/config/` factory functions. `shared/contracts` keeps request/response shapes typed and identical on both sides of the network boundary. `backend/shared/logger` and `frontend/shared/logger` are the single logging boundary per deployment side — no `console.error` or `console.warn` calls exist outside the logger itself.

---

## Prerequisites & Tech Stack

### Runtimes & Tooling

| Tool             | Required                      | Notes                                                                                        |
| ---------------- | ----------------------------- | -------------------------------------------------------------------------------------------- |
| **Node.js**      | `>= 20.9` (declared: `>= 18`) | Node 22 LTS is the CI-verified version (`.github/actions/setup-environment`)                 |
| **npm**          | `>= 10`                       | npm 9+ works; `npm ci` is used in CI                                                         |
| **Git**          | any recent version            | For cloning & version control                                                                |
| **Supabase CLI** | `>= 2.x` (install globally)   | Needed for migrations — **not** a project devDependency; `npm i -g supabase` (or see step 4) |

### Languages

- **TypeScript `7.x`** — strict mode (`strict`, `noUncheckedIndexedAccess`, `noImplicitReturns`, `noUnusedLocals/Parameters`)
- **Next.js 16 (App Router)** with **React 19** and server components
- **Tailwind CSS 4** + `@tailwindcss/postcss` + `tw-animate-css`
- **CSS** — custom properties / design tokens, RTL-first styling

### Runtime Services (all external)

| Service                  | Purpose                                                                  | Package / Config                         |
| ------------------------ | ------------------------------------------------------------------------ | ---------------------------------------- |
| **Supabase**             | PostgreSQL database, Auth (OTP + email), Storage (post images), Realtime | `@supabase/supabase-js`, `@supabase/ssr` |
| **Upstash Redis**        | Distributed rate limiting                                                | `@upstash/ratelimit`, `@upstash/redis`   |
| **Resend**               | Transactional & OTP emails                                               | `resend`                                 |
| **Sentry**               | Error monitoring & performance                                           | `@sentry/nextjs`                         |
| **Cloudflare Turnstile** | Bot protection on auth forms                                             | server-side `siteverify` call            |
| **Illevante VPS**        | Origin (Docker + Caddy behind Cloudflare), deploy                        | `deploy/vps/`, `Dockerfile`              |

### UI & Utilities

Radix UI primitives + shadcn/ui components · Motion (Framer Motion successor) · Lucide React · react-hook-form + Zod · Recharts (charts) · qrcode (certificate QR) · Sonner (toasts) · Vaul · embla-carousel.

---

## Getting Started

### 1. Clone the repository

```bash
git clone git@github.com:your-org/royaraqamia.git
cd royaraqamia
```

### 2. Install dependencies

```bash
npm ci
```

> `npm ci` is preferred for reproducible installs (locked via `package-lock.json`). The project ships a `.npmrc` with `legacy-peer-deps=true`. A `postinstall` hook patches the TypeScript install for the project's toolchain.

### 3. Configure environment variables

```bash
cp example.env .env.local
```

Then fill in every key described in the [Environment Variables](#environment-variables) table. **Do not commit `.env`** — it is git-ignored.

### 4. Run database migrations

Schema changes, Row-Level Security policies, and storage buckets are managed as **incremental** versioned SQL migrations in `supabase/migrations/`, applied with the Supabase CLI (`npm i -g supabase` if you haven't installed it globally).

> **The base schema is in the repository.** The first migration, `20260718105449_base_schema.sql`, carries the schema production had before the recorded history (`posts`, `users`, `categories`, `expenses`, `habits`, `habit_logs`, `short_links`, `analytics_events`, the `post_status` enum and `handle_new_user`). Every later file builds on it, so `supabase start` rebuilds the database from this directory alone. History is append-only from here: a change is a new file. `supabase db dump --schema-only` is still the way to read the live schema, and a restore is still the way to recover data.

```bash
# One-time login (only if you haven't linked the project)
supabase login

# Link this repo to your Supabase project
supabase link --project-ref <PROJECT_REF>

# Apply pending incremental migrations
supabase db push
```

Migrations are applied in filename order. New schema changes should always be added as a new numbered migration file, never by editing existing ones.

> **Merged migrations apply themselves.** `Migration Drift` compares `supabase/migrations/` with the project's recorded history (ADR 0040); the Supabase GitHub integration applies merged files on `main`, and the workflow is ordered plan → vet → wait → verify so nobody drives a migration by hand (ADR 0041). The workflow's own apply is a manual recovery (`workflow_dispatch` with `apply: true`) on `SUPABASE_ACCESS_TOKEN`, plus `SUPABASE_DB_PASSWORD` if the CLI needs the documented CI path. Anything destructive (`DROP TABLE`/`COLUMN`, `TRUNCATE`, RLS off, Auth or Storage writes, unbounded deletes) is refused and waits for a person. Check it yourself with `npm run check:migrations`; see [supabase.md](docs/supabase.md#drift-check-and-apply).

### 5. Start the development server

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) (RTL Arabic site by default).

> **Required env at dev time:** `next.config.js` fails the build if `NEXT_PUBLIC_WHATSAPP_PHONE` is unset. `Vitest` injects a test value automatically for unit tests.

### Common scripts

| Command                           | Description                                               |
| --------------------------------- | --------------------------------------------------------- |
| `npm run dev`                     | Start the Next.js dev server with HMR                     |
| `npm run build`                   | Generate icons → `tsc --noEmit` → production `next build` |
| `npm start`                       | Run the production server (after `build`)                 |
| `npm run lint` / `lint:fix`       | ESLint on the whole repo / auto-fix                       |
| `npm run format`                  | Prettier write across the repo                            |
| `npm test`                        | Run all unit/integration tests once (Vitest)              |
| `npm run test:watch`              | Run tests in watch mode                                   |
| `npm run test:e2e`                | Run Playwright end-to-end tests                           |
| `npm run icons`                   | Regenerate icon assets                                    |
| `node scripts/generate-vapid.mjs` | Generate a Web Push VAPID key pair                        |

---

## Environment Variables

Copy `example.env` to `.env.local` and set each value. All values below are **placeholders** — never commit real secrets.

| Variable                               | Description                                                                                            | Example / Placeholder                          | Required                         |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------ | ---------------------------------------------- | -------------------------------- |
| `NEXT_PUBLIC_SITE_URL`                 | Public canonical origin of the site                                                                    | `https://royaraqamia.com`                      | ✅                               |
| `PUBLIC_ORIGIN`                        | Runtime origin every absolute URL is built from (ADR-0178); defaults to `NEXT_PUBLIC_SITE_URL`         | `https://royaraqamia.com`                      | ✅ in production                 |
| `NEXT_PUBLIC_WHATSAPP_PHONE`           | WhatsApp number for contact CTAs                                                                       | `963000000000`                                 | ✅ (build-time enforced)         |
| `NEXT_PUBLIC_SUPABASE_URL`             | Supabase project URL (client + server)                                                                 | `https://<project-ref>.supabase.co`            | ✅                               |
| `SUPABASE_URL`                         | Alias of the Supabase project URL                                                                      | `https://<project-ref>.supabase.co`            | ✅                               |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Public anon/publishable key (safe for the browser)                                                     | `sb_publishable_...`                           | ✅                               |
| `SUPABASE_SERVICE_ROLE_KEY`            | **Secret.** Server-only Supabase secret key (`sb_secret_...`; admin operations, E2E setup)             | `sb_secret_...`                                | ✅                               |
| `RESEND_API_KEY`                       | Resend API key for transactional email                                                                 | `re_...`                                       | ✅                               |
| `RESEND_FROM_EMAIL`                    | Sender address for outgoing email                                                                      | `no-reply@royaraqamia.com`                     | ✅                               |
| `RESEND_FROM_NAME`                     | Sender display name                                                                                    | `رؤيَة رقَميَّة`                                   | ✅                               |
| `NEXT_PUBLIC_SENTRY_DSN`               | Public Sentry DSN (client SDK)                                                                         | `https://...@o000000.ingest.sentry.io/0000000` | ✅                               |
| `SENTRY_DSN`                           | Server-side Sentry DSN                                                                                 | `https://...@o000000.ingest.sentry.io/0000000` | ✅                               |
| `SENTRY_ORG`                           | Sentry organization slug (build plugin)                                                                | `your-org-slug`                                | ✅ (for CI build)                |
| `SENTRY_PROJECT`                       | Sentry project slug (build plugin)                                                                     | `your-project-slug`                            | ✅ (for CI build)                |
| `SENTRY_AUTH_TOKEN`                    | **Secret.** Sentry auth token (build plugin, sourcemap upload)                                         | `sntrys_...`                                   | ✅ (for CI build)                |
| `ADMIN_EMAILS`                         | Comma-separated emails granted admin access                                                            | `admin@royaraqamia.com,ops@royaraqamia.com`    | ✅                               |
| `ADMIN_SYNC_SECRET`                    | **Secret.** Bearer token for the scheduled allowlist sync; deliberately not the Supabase key           | `change-me` (random 32+ bytes)                 | for the allowlist workflow       |
| `MCP_TOKEN_ENCRYPTION_KEY`             | **Secret.** 32-byte key (hex) encrypting MCP OAuth refresh tokens and coding-agent installation tokens | `a1b2...` (64 hex chars)                       | for `/mcp` and `/api/coding`     |
| `KEYBOARD_REWRITE_SECRET`              | **Secret.** HMAC key signing the IME's short-lived rewrite credential (ADR-0220)                       | `change-me` (random 32+ bytes)                 | falls back to the MCP key        |
| `GITHUB_APP_ID`                        | Numeric id of the GitHub App that executes coding tasks (ADR-0219)                                     | `123456`                                       | for `/api/coding` only           |
| `GITHUB_APP_PRIVATE_KEY`               | **Secret.** The App's PEM private key; literal `\n` escapes are accepted                               | `-----BEGIN PRIVATE KEY-----\n...`             | for `/api/coding` only           |
| `GITHUB_APP_CLIENT_ID`                 | OAuth client id used to connect a member's GitHub account                                              | `Iv23li...`                                    | for `/api/coding` only           |
| `GITHUB_APP_CLIENT_SECRET`             | **Secret.** That OAuth client's secret                                                                 | `change-me`                                    | for `/api/coding` only           |
| `MCP_STATIC_CLIENT_GITHUB_ID`          | Pre-registered GitHub OAuth App client id (ADR-0163)                                                   | `Ov23li...`                                    | for the GitHub app in the store  |
| `MCP_STATIC_CLIENT_GITHUB_SECRET`      | **Secret.** That app's client secret; empty leaves GitHub on DCR                                       | `github-secret`                                | for the GitHub app in the store  |
| `MCP_CATALOG_AGENT_TOKEN`              | **Secret.** Bearer token for the catalogue agent's scoped endpoint; empty refuses every agent request  | `agent-token`                                  | for the catalogue agent workflow |
| `ANONYMOUS_IP_SALT`                    | **Secret.** Salt hashing a visitor's IP for the anonymous allowance                                    | `change-me` (random 32+ bytes)                 | falls back to the MCP key        |
| `UPSTASH_REDIS_REST_URL`               | Upstash Redis REST endpoint (rate limiting)                                                            | `https://<db>.upstash.io`                      | ✅                               |
| `UPSTASH_REDIS_REST_TOKEN`             | **Secret.** Upstash Redis REST token                                                                   | `AVNS_...`                                     | ✅                               |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY`       | Cloudflare Turnstile site key (client)                                                                 | `0x4AAAA...`                                   | ✅                               |
| `TURNSTILE_SECRET_KEY`                 | **Secret.** Cloudflare Turnstile secret (server verify)                                                | `0x4AAAA...`                                   | ✅                               |
| `PENDING_LOGIN_SECRET`                 | **Secret.** Key encrypting the short-lived pending-login cookie                                        | `change-me` (random 32+ bytes)                 | ✅ (falls back to service-role)  |
| `PASSWORD_BREACH_CHECK_ENABLED`        | Enable HIBP breached-password check (set `false` to disable)                                           | `true`                                         | optional (default `true`)        |
| `E2E_TEST_EMAIL`                       | Email of the Playwright test account                                                                   | `e2e+ci@example.com`                           | for `test:e2e`                   |
| `E2E_TEST_PASSWORD`                    | **Secret.** Password of the Playwright test account                                                    | `change-me`                                    | for `test:e2e`                   |
| `E2E_VISUAL_EMAIL`                     | Email of the visual gate's dedicated fixture account (#920)                                            | `visual+ci@example.com`                        | for `visual:capture`             |
| `E2E_VISUAL_PASSWORD`                  | **Secret.** Password of the visual gate's fixture account (#920)                                       | `change-me`                                    | for `visual:capture`             |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY`         | Public Web Push VAPID key (safe for the browser)                                                       | `BElN...`                                      | Web Push only                    |
| `PUSH_ENDPOINT_ALLOWLIST`              | Comma-separated push-service hosts allowed for dispatch                                                | `fcm.googleapis.com,...`                       | Web Push only                    |
| `PUSH_WEBHOOK_TOKEN`                   | **Secret.** Bearer token for the habit-reminder push webhook                                           | `change-me`                                    | Web Push only                    |
| `VAPID_PRIVATE_KEY`                    | **Secret.** Server-only Web Push VAPID private key                                                     | `f7Qz...`                                      | Web Push only                    |
| `VAPID_SUBJECT`                        | Web Push contact (must be `mailto:` or `https:` URL)                                                   | `mailto:admin@royaraqamia.com`                 | Web Push only                    |

| `CRON_SECRET` | **Secret.** Bearer token the scheduled jobs send to `/api/rates/refresh` | `change-me` (random 32 bytes) | for the rates cron |

| `TURN_POOL_SIZE` | How many assistant turns the runner executes at once (#2007); bounded by provider limits and memory, not CPU. See `docs/assistant/runner.md` | `16` | Turn runner |
| `TURN_QUEUE_MAX` | Most queued + running turns before the start call answers 429; empty means eight times the pool, floor 64 | `128` | Turn runner |
| `TURN_ALERT_PCT` | Project ceiling percentage that logs a warning and alerts the operator once a day | `80` | Turn runner |
| `TURN_METRICS_MS` | Interval of the runner's one queue-depth / wait / run-time / failure line | `60000` | Turn runner |

| `AI_CHAT_BASE_URL` | OpenAI-compatible base URL of the assistant's provider (empty = the OpenCode gateway) | `https://opencode.ai/inference/go/openai/v1` | Chats assistant only |
| `AI_CHAT_MODEL` | The model id the assistant asks for (empty = `deepseek-v4.1-flash`) | `deepseek-v4.1-flash` | Chats assistant only |
| `AI_CHAT_API_KEY` | **Secret.** Provider key for the assistant's turns; empty falls back to `OPENCODE_API_KEY`, and neither means the assistant is off, not broken | `change-me` | Chats assistant only |
| `AI_CHAT_JUDGE_MODEL` | The reviewer of a finished draft (ADR-0213; empty = `claude-haiku-5-5`). It scores and asks for one rewrite and never writes member-facing text; `off` keeps the single-model turn | `claude-haiku-5-5` | Chats assistant only |
| `AI_SPEECH_GEMINI_API_KEY` | **Secret.** Google AI Studio key for the voice-note speech primary, `gemini-transcribe-1` (ADR-0303). Use a project with no billing enabled; the code caps it below the free 30 RPM / 300 RPD limits. Empty skips Gemini | `change-me` | Chats assistant only |
| `AI_SPEECH_ACCOUNT_ID` | Cloudflare account id for the Whisper fallback (ADR-0302). Empty skips Cloudflare and leaves the OpenCode gateway's `mimo-v2.6-flash` as the final fallback | `0123456789abcdef0123456789abcdef` | Chats assistant only |
| `AI_SPEECH_API_KEY` | **Secret.** Token with Workers AI Run permission for the Whisper fallback (ADR-0302); empty skips Cloudflare. The daily clip cap stays below the free Neuron allocation | `change-me` | Chats assistant only |
| `TAVILY_API_KEY` | **Secret.** Tavily key for the assistant's web search (ADR-0206); empty means the `search_web` tool is never declared and the assistant answers from its own data and training, exactly as before | `change-me` | Chats assistant only |
| `GEOAPIFY_API_KEY` | **Secret.** Geoapify key for a shared location's map and place name (ADR-0267); empty still stores the point and the card names its coordinates, but draws no map. The free plan allows commercial production use with attribution | `change-me` | Chats only |

| `AI_EMBEDDING_BASE_URL` | The OpenAI-compatible base URL of the embedding provider, when it is not the chat provider's. This deployment's chat gateway serves chat models only (ADR-0190), so the two are normally different; empty falls back to `AI_CHAT_BASE_URL` | `https://api.cloudflare.com/client/v4/accounts/<account>/ai/v1` | Chats assistant only |
| `AI_EMBEDDING_API_KEY` | **Secret.** Key for the embedding provider; empty falls back to `AI_CHAT_API_KEY`. It is a read-only token on the account that already hosts R2 | `change-me` | Chats assistant only |
| `AI_EMBEDDING_MODEL` | The embedding model the specialist shortlist and recall use — never the chat model (empty = both rank by words, and a turn still answers) | `@cf/baai/bge-m3` | Chats assistant only |
| `AI_EMBEDDING_DIMENSIONS` | The model's vector width. It must match what the caller stores: memory's table and the specialist artifact are both `1024`; a different width for either needs a new generation and a rebuild (memory's is a new table plus `npm run embeddings:backfill`), and until then that path stays lexical with one operator warning | `1024` | Chats assistant only |
| `MEMORY_EXTRACTION` | Whether a settled assistant turn is read for facts worth saving (`1`/`true` turns it on; empty is off). One provider call per turn, and a failed extraction is a warning - never a failed answer | `1` | Chats assistant only |
| `AGENT_TASKS_DISABLED` | The operator's stop for every scheduled assistant run in the deployment (`1`/`true` stops them; empty runs them). A stopped sweep answers without claiming, so it takes no lease and spends nothing. The member's own stop is the `users.agent_tasks_paused` switch | `1` | Chats assistant only |
| `TELEGRAM_MEMBER_BOT_TOKEN` | **Secret.** Token of the member-facing Telegram bot (ADR 0301), created with BotFather. Empty keeps the door off: no link can start and no message is sent | `123456:ABC...` | Telegram member door only |
| `TELEGRAM_MEMBER_BOT_USERNAME` | The member bot's username without `@`, used only to build the one-time deep link on the account row. Empty keeps the door off | `RoyaraqamiaBot` | Telegram member door only |

> **Web Push (VAPID):** OS-level push notifications (browser subscription → server dispatch via `web-push`) activate once the five keys above are set. Generate a key pair with `node scripts/generate-vapid.mjs`; put the public key in `NEXT_PUBLIC_VAPID_PUBLIC_KEY` and keep `VAPID_PRIVATE_KEY` + `PUSH_WEBHOOK_TOKEN` server-only. `PUSH_ENDPOINT_ALLOWLIST` defaults to the known push-service hosts and is fail-closed. Without these keys the push pipeline is a graceful no-op — in-app notifications keep working.

> **Naming convention:** `NEXT_PUBLIC_*` variables are inlined into the client bundle and are therefore **not** secrets. Everything else must only be read server-side. The Supabase **service-role key** bypasses RLS — never expose it to the browser.

---

## Running the Test Suite

### Unit & integration tests (Vitest)

Tests are co-located as `**/*.test.{ts,tsx}` (e.g. `backend/services/__tests__/`, `frontend/ui/__tests__/`, `shared/contracts/__tests__/`). They run in a `jsdom` environment with globals enabled.

```bash
# Run all unit/integration tests once
npm test

# Run in watch mode while developing
npm run test:watch

# Run a single test file
npx vitest run backend/services/certificates/__tests__/certificate-verification.test.ts
```

### End-to-end tests (Playwright)

Playwright covers the main products plus a dedicated **responsive suite** executed across four device projects (mobile 320/375/428px and tablet 768px). The config starts `npm run dev` on port 3000 itself (`reuseExistingServer: false`, so a stale server must be stopped first). The responsive projects only match `e2e/responsive-offline.spec.ts`, which needs a production build and `PUBLIC_OFFLINE_E2E=1`.

```bash
# Full E2E run (all projects)
npm run test:e2e

# A single spec file
npx playwright test e2e/quran-reader.spec.ts

# The offline breakpoint matrix (needs `npm run build && npm run start`)
PUBLIC_OFFLINE_E2E=1 npx playwright test e2e/responsive-offline.spec.ts

# Interactive UI mode
npx playwright test --ui
```

Before running E2E tests, ensure `E2E_TEST_EMAIL` and `E2E_TEST_PASSWORD` are set in `.env.local` — `e2e/setup-test-user.ts` creates (or refreshes) the test account via the Supabase Admin API, and puts it on the Pro plan so the owned-item caps (ADR-0075) do not gate the suite's fixtures. Run it with `--purge-stale=<minutes>` to drop the fixtures of runs that died mid-suite — the window is what keeps a concurrent run's rows; the offline job runs it at 90, past its own 40-minute timeout — or with `--reset` to purge every product row the account owns when it is already over a cap. The HTML report is written to `playwright-report/` and traces are captured on first retry.

The visual gate records against its own account, not that shared one: set `E2E_VISUAL_EMAIL` and `E2E_VISUAL_PASSWORD` and run `npm run visual:capture`, which provisions the account with `e2e/setup-test-user.ts --visual --reset` before the browser. Without the pair the capture skips with a message naming both variables and writes no evidence (#920).

### CI

`.github/workflows/code-quality.yml` runs on every push/PR to `main`/`master`: **Prettier check → ESLint → `tsc --noEmit` → `npm test` → `npm run build`** on Node 22.

---

## Deployment

The production build is compiled by Next.js into a container image and served by the VPS origin.

### Build

```bash
# Production build (icons → type-check → next build)
npm run build
```

This produces the optimized production bundle in `.next/` ready for `next start` or a serverless platform.

### Deploy the origin

1. **Build and publish the image** — `gh workflow run 'Publish origin image'` on `main`. It builds
   in Actions so the origin stays a pure runtime, starts the image (and the turn worker) in the
   runner, and pushes `:latest` plus the commit tag to GHCR only once both start.
2. **Pull it on the box** — `ssh -p 2222 deploy@91.98.55.148`, then
   `cd /opt/royaraqamia && sudo bash deploy.sh`. The script pulls, boots the new image beside the live
   container, and recreates the stack only once that candidate answers `/manifest.json` — on the
   digest it proved.
3. **Purge the edge** — `gh workflow run 'Purge the edge'`. A prerendered page carries a year of
   `s-maxage`, so without the purge the old HTML stays in Cloudflare.

### Platform configuration

- `next.config.js` — enforces a strict **Content-Security-Policy**, security headers (HSTS, X-Frame-Options, Permissions-Policy, etc.), remote-image allowlists, and wires the **Sentry** webpack plugin (enabled on the production image build, with sourcemaps tunnelled through `/monitoring`).
- `.github/workflows/code-quality.yml` — gates merges with lint, type-check, tests, and a production build.

### Post-deploy

- Verify the live site at the production URL and the version probe at `/api/version`.
- Monitor errors and performance in the Sentry dashboard (DSN-based, `monitoring` tunnel).
- Run migrations via `supabase db push` **before** deploying code that depends on new columns.

---

## Versioning

Every deploy has a unique, monotonic identity: `<X.Y.Z>+build.<N>.<7-char-sha>` (SemVer 2.0 core + build metadata). The build metadata is ignored for SemVer precedence but names the exact deploy.

- **`X.Y.Z`** � the product version, from the committed `package.json#version`. It is bumped by hand at a milestone, not by a merge (an `APP_VERSION` env override pins a manual deploy).
- **`N`** � every commit on the deployed branch (`git rev-list --count HEAD`).
- **`<sha>`** — 7-char commit hash (from the image build, `git rev-parse --short HEAD` locally, `unknown` as last resort).

### The web has no releases

There is no `Release` workflow, no `web-X.Y.Z` tag, no GitHub Release and no `CHANGELOG.md` for the site (ADR-0090). Continuous deployment means nobody installs a version: the deploy identity above — the commit, not a number — is what `/api/version`, Sentry and a support conversation need. A merge ships nothing: the image build bakes its own commit, and that is what tells two deploys apart.

The `android-*` tag line, its releases and its changelog belong to the Android shell, which is a thing people install; it has its own clock and its own version (below).

### The Android shell ships in batches, cut by hand

`.github/workflows/android-release.yml` has no schedule: the owner dispatches it, and it publishes
**one** update for the batch of native changes that accumulated (ADR-0090 and its 2026-11-04
amendment):

1. **Grades the batch.** Everything under `android/**`, `capacitor.config.ts` or a Capacitor plugin dependency since the last `android-*` release is graded together: breaking / `!` ? **major**, `feat` ? **minor**, anything else ? **patch**. No native change means nothing to publish.
2. **Collects the notes.** Each pull request that changes the shell adds a file under `android/release-notes/unreleased/` with the Arabic sentence a user reads; the cut folds them into the release and refuses to ship without one.
3. **Builds, signs and verifies** the APK, uploads it to the storage bucket the site serves from, and downloads it back to hash it against the manifest (ADR-0044, ADR-0047).
4. **Releases it** as `android-<version>` � the notes users read � and commits the version, notes, `public/android/changelog.json` and `public/android/latest.json` together, so the site announces exactly the verified bytes.

A dispatch with no native change publishes nothing. A failed cut is re-run from the Actions page; no
workflow watches for an overdue release.

### Downloading the Android shell

The newest APK is always at <https://github.com/royaraqamia/royaraqamia/releases/latest>: the Android release is the one that claims "Latest", so it resolves to the current `android-X.Y.Z` tag with `royaraqamia-<version>.apk` attached.

A device does not use that URL. It downloads the same bytes from our own origin, at `https://royaraqamia.com/android/royaraqamia-<version>.apk`, because `release-assets.githubusercontent.com` is not reachable from everywhere the app has users ([ADR-0047](docs/adr/0047-the-apk-is-served-from-our-own-origin.md)). The notes those users read come from `public/android/latest.json`, served from the same origin and drawn by the app's update card; the site has no release-notes page ([ADR-0124](docs/adr/0124-the-release-notes-page-is-gone.md)).

### Where the version is shown

- `GET /api/version` returns `version` (the unchanged deployment fingerprint), plus `releaseVersion`, `commit`, `ref`, `env`, and `releasedAt`.
- `frontend/shared/sw-update.ts` is the web update channel: a document load checks for a new worker,
  waits for the deploy to be ready, and takes it - one silent reload, no prompt and no gesture
  (ADR-0134). A take that activates nothing falls back to a reload through a deadline instead of
  looping (ADR-0055). A swapped worker still replaces the document once (ADR-0039), and a swap waits
  for the previous worker's clients to go away - so a deploy lands on a load: a refresh, or the next
  launch (inside the Android shell, its next cold start).
- Sentry releases are tagged with `releaseVersion` (server, edge, and client), and the sourcemaps the image
  uploads are named the same generated string (`next.config.js`), so an event and its map always agree.

### Commands

```bash
# What the next Android cut would release, without touching anything
node scripts/android-release.mjs --plan

# Inspect the baked version module (regenerated by prebuild/predev)
cat backend/config/generated/app-version.ts
```

---

## License

All rights reserved. This codebase is **PRIVATE and CONFIDENTIAL** — see [SECURITY.md](SECURITY.md) for the vulnerability reporting process.

**Contact:** contact@royaraqamia.com
