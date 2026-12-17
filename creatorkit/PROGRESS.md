# Progress

- [x] 01 Baseline and inventory — DONE
- [x] 02 Brand and ownership — DONE (local acceptance checks)
- [x] 03 Tenant boundaries — DONE (focused local tests)
- [x] 04 Free plan and fail-closed billing — DONE (focused local acceptance checks)
- [x] 05 Paid AI enforcement — DONE (focused local acceptance checks)
- [ ] 06 Optional onboarding and free creator experience — BLOCKED on browser acceptance
- [x] 07 Credit wallet and metering — DONE (focused local acceptance checks)
- [x] 08 Hybrid AI gateway — DONE (focused local checks)
- [x] 09 Razorpay and INR — DONE (focused local checks)
- [x] 10 Social channels and media — DONE (focused local checks)
- [x] 11 Admin and operations — DONE (focused local checks)
- [ ] 12 Release rehearsal — BLOCKED (full CI, deployed browser checks and approvals)
- [ ] 13 Local development — BLOCKED (full build, live app browser and provider sandbox)

## Evidence by phase

### 01 Baseline and inventory

- Clean shallow clone of dmy5156/postmill at 979231b59de777b923dfde67591c345307d8edb8. No pre-existing changes. Root package and version.txt agree on 1.6.0. Audit reference 21505377e1fdb4560b26856d86c9ab19465953c4 differs. All 61 linked paths exist. Contents at that older revision were not compared.
- Node requires >=24.0.0 <25.0.0, project pin 24.19.0, observed 24.22.3. Used pnpm 10.34.4 from the registry in place of the environment default 11.25.0.
- Restored creatorkit/{RULES.md,PROGRESS.md,Upstream-Audit.md,phases/01.md through 12.md,policy.mjs,policy.test.mjs} from CreatorKit-Agent-Kit.zip. Added creatorkit/{guards.md,inventory.mjs,inventory.test.mjs,inventory.md}. Excluded the kit and zip via .dockerignore.
- pnpm install --frozen-lockfile --ignore-scripts hit the workspace inode limit at @slack/web-api 7.19.0. pnpm run test could not find vitest. Removed partial installation. pnpm --filter @postmill-ai/helpers install --config.node-linker=isolated --frozen-lockfile --ignore-scripts followed by pnpm --filter @postmill-ai/helpers test passed 81 tests in 10 files. Remaining suites unverified in libraries/{providers,nestjs-libraries} and apps/{backend,frontend,commands,sdk,extension}. Re-run on a larger filesystem before release.
- node creatorkit/inventory.mjs > creatorkit/inventory.md produced the baseline. node --test creatorkit/*.test.mjs passed 19 tests including repeatability, tracked application diff comparison and independent git grep checks. git diff --check and git diff --cached --check passed. Inspected untracked files. No database used.
- Review the static guard map for indirect dispatch. Self-host fallback and AI spend exposure remain open. Phase 02 covers branding, ownership and source access after review.

### 02 Brand and ownership

- Based on 1774846. Updated public settings in libraries/helpers/src/brand.ts, .env.example and Dockerfile. Applied the configuration in apps/frontend/src/{app,components}, apps/backend/src/services/auth, libraries/react-shared-libraries/src/translation and libraries/nestjs-libraries/src/{database,integrations,newsletter}. Updated apps/extension manifests and icons, apps/sdk/src defaults and tests. Added tools/check-brand.mjs, creatorkit/brand.test.mjs and creatorkit/RELEASE.md.
- pnpm 10.34.4 with isolated linker and filtered SDK/helpers install. pnpm --filter ./libraries/helpers --filter ./apps/sdk test passed 81 helper and 15 SDK tests. node --test creatorkit/*.test.mjs passed 25 tests. TypeScript parser checked 52 changed TS/TSX files. git diff --cached --check passed. node tools/check-brand.mjs rejected placeholder settings as expected.
- Signup, share and email destination tests include static checks. Full frontend and backend tests, type checking, Docker build, clean browser extension pairing and live policy/source verification remain unverified. No production credentials used. Release remains blocked on operator configuration. Next phase is tenant boundaries.

### 03 Tenant boundaries

- Base b1a248b in dmy5156/postmill. Updated apps/backend/src/{services/auth,api/routes,api/gateways}, libraries/helpers/src/{auth,utils/internal.fetch.ts}, libraries/nestjs-libraries/src/{auth,chat,database/prisma,inngest/activities,media/design-render} and agents/security.md. No schema changes.
- Rejected stale workspace choices, separated credential membership from plan and role checks, removed ten AI route exemptions and restricted support grants to 15 minutes with required audit. Scoped export memberships, design comments, preview cache, socket rooms, agent context, invitations and queued channel dispatch. Reviewed file.repository.ts getByIds and getFileByPath, which already constrain workspace and deletion. Existing last-owner protection remains in organization.service.ts.
- Node 24.22.3 and pnpm 10.34.4. pnpm --filter ./libraries/helpers test passed 86. node --test creatorkit/*.test.mjs passed 25. Focused Vitest run passed 198 in 13 suites covering auth middleware, public auth, policies, RBAC, resolver, API keys, organization service, data export, design share repository/service, AI Designer gateway, chat context and post activity. git diff --check passed.
- The full install exceeds the machine file limit. The focused run used an isolated Vitest 4.1.11 config with local source aliases, Prisma 6.5 generated from the schema, stubbed injected service dependencies and Inngest error base, and direct imports of selected provider-kernel exports. No live database or provider calls. Full monorepo build, controller coverage suite, end-to-end support cookies and concurrent database transactions remain unverified. Run normal CI and two-workspace integration tests before release.
- Next after review is Phase 04, free plan and billing defaults.

### 04 Free plan and fail-closed billing

- Started from e8892ff. Updated .env.example, agents/billing.md, libraries/helpers/src/billing, libraries/nestjs-libraries/src/{database/prisma,payments,chat,dashboard,inngest}, libraries/providers/{stripe,paypal}, apps/backend/src/{api/routes,services/auth} and apps/frontend/src/{app,components}. SaaS is opt-in. FREE sandbox defaults are one seat, one channel, ten monthly posts, 0.1 GiB and seven days of analytics. No unpaid trial grants paid coverage.
- Generated Prisma 6.5 client in isolation. Used prisma migrate diff --from-empty against the prior schema, loaded a legacy TEAM fixture, then applied 20261216110000_creatorkit_coverage via prisma db execute in disposable PostgreSQL. SQL assertions confirmed TEAM, channel count and add-ons survived with unverified coverage. No production migrations or external charges.
- Node 24.22.3, pnpm 10.34.4. pnpm --filter ./libraries/helpers test passed 87. node --test creatorkit/*.test.mjs passed 25. Focused Vitest 4.1.11 passed 176 across nine suites covering permissions, public auth, payment tiers and events, subscription service, liveness, coverage, add-ons and quota. Real PostgreSQL registration, competing storage writes, rollback and verified upgrade passed. git diff --check passed.
- Focused Vitest used temporary source aliases and stubs for unrelated injected dependencies. Full installation exceeded the file limit. A partial tsc check failed on missing modules, type declarations and incomplete provider exports. Run full CI and provider sandbox tests before release. Other quota dimensions share the lock but were not individually raced. Historical admin refunds conservatively suspend coverage. External refunds without a provider termination event require separate reconciliation.
- Reconcile legacy memberships before enabling SaaS as documented in agents/billing.md. Phase 05 is next for AI enforcement across all entry points.

### 05 Paid AI enforcement

- Based on 78e19aa in dmy5156/postmill. Updated apps/backend/src/{app.module.ts,services/ai,api/routes,api/gateways,public-api/routes/v1}, apps/frontend/src/components/{ai,layout,launches}, libraries/nestjs-libraries/src/{ai,agent,chat,comms,database/prisma,inngest/activities,media} and agents/security.md.
- Added a shared SaaS access policy and 80 paid HTTP handler annotations. Recheck active membership, permissions and coverage at execution, including model handles, tools, Designer socket mutations, BYOK tests, RAG, media adapters and background work. Retained self-host behavior, saved output reads, key deletion and non-AI rendering. Added upgrade messaging for the composer and shared AI errors.
- Node 24.22.3 and pnpm 10.34.4. pnpm --filter ./libraries/helpers test passed 87. node --test creatorkit/*.test.mjs passed 25. Focused Vitest 4.1.11 passed 125 in seven suites covering paid-access, paid-access.int-spec, paid-ai.interceptor, tool-firewall, ai-designer.gateway, org-rbac.guard and chat/auth.context. Tests include zero-dispatch service probes, a direct route interceptor, a mocked Redis worker after expiry and real membership revocation, permission and coverage checks on disposable PostgreSQL. git diff --check passed.
- tsc -p /tmp/p5 passed for the policy and interceptor with strict settings and Prisma 6.5. The partial workspace install still lacks dependencies. A broader isolated type check failed on missing modules and incomplete provider types. Vitest used temporary source aliases and stubs for unrelated imports and injected services. No live provider calls. The service matrix does not exercise every route over HTTP. Run full CI, browser, transport and provider sandbox tests before rollout.
## Phase 06 — Optional onboarding and managed AI

- Based on dmy5156/postmill 3d7ddc6. Updated apps/frontend/src/components/{setup,new-layout,layout,dashboard}, libraries/nestjs-libraries/src/{ai,database/prisma/organizations}, libraries/providers/{kernel,openai}, e2e/tests/94-setup-rbac.spec.ts, agents/security.md and .env.example.
- Setup completion requires settings update permission and no AI configuration. Free and expired SaaS workspaces bypass automatic setup, skip AI discovery and usage requests, and see a static dashboard example.
- Dedicated server-only OpenAI access requires paid authorization and no stored AI credentials. Both CREATORKIT_ADMIN_OPENAI_KEY and a positive CREATORKIT_ADMIN_AI_MONTHLY_REQUESTS are required on API and workers. Defaults off. Each attempted dispatch reserves a Credits row of type managed_ai_request per workspace per UTC month. This safety cap includes retries and uncertain outcomes. It does not debit a customer wallet. No failed-key switch. Restricted models and paths for chat, embeddings and generated images.
- node --test creatorkit/*.test.mjs passed 25. Focused vitest run passed 160 backend tests across 11 suites including managed-ai.int-spec, paid access, setup, organization and post.activity. Used disposable PostgreSQL and mocked outbound fetch, including concurrent final-slot reservations. Frontend vitest run passed 54 across setup-wizard, layout.component, use-ai-active, useAiUsage, dashboard.setup and dashboard.component. Temporary aliases and stubs isolated unrelated dependencies. Strict tsc -p /tmp/p5 passed for managed-ai.service.ts. git diff --check passed.
- Partial monorepo dependencies prevent full builds and running Playwright here. Verify fresh signup through dashboard with network capture, invitees and expired subscriptions in browser CI. Run provider sandbox checks before enabling. No production secrets, database changes or live provider calls. Next is Phase 07 wallet and metering after acceptance.

## Phase 07 — Credit wallet and metering

- Based on dmy5156/postmill 24a86cc. Changed libraries/nestjs-libraries/src/ai/{ai-wallet,managed-ai.service} and their integration tests, database/prisma/schema.prisma, migrations/20261217110000_creatorkit_wallet, .env.example and agents/billing.md.
- PostgreSQL append-only accounting for monthly included grants, purchases, prices, holds, usage, retries and releases. A shared transaction lock protects workspace and global caps. Metered managed chat, SSE streams, embeddings and fixed-price images. Retained the attempt counter and separate USD estimates. Uncertain calls wait for trusted evidence, including after restart.
- Prisma 6.5 generate and migrate diff, db execute against disposable PostgreSQL with the previous schema, then migrate diff --exit-code showed no drift. Verified the ledger mutation trigger rejected UPDATE. node tools/db/schema-destructive-guard.mjs passed. Strict tsc -p /tmp/p5 passed for wallet and managed transport. node --test creatorkit/*.test.mjs passed 25. Focused vitest run passed 166 in 13 suites with isolated dependencies, PostgreSQL and mocked provider traffic. Covered final-credit and global races, duplicate completion and purchases, simultaneous grants, rollover, delayed invoices, version conflicts, crash recovery, interrupted and complete streaming, timeout retries, images and embeddings. git diff --check passed.
- UTC calendar months assumed. Sandbox policy only. Managed access now requires CREATORKIT_WALLET_POLICY. No production migration, live payment or provider calls, automatic invoice polling or full monorepo build. Payment verification integration remains for billing work. Load-test the global writer lock before rollout. Phase 06 browser acceptance remains outstanding. Next is Phase 08 gateway, balance and cost preview.

## Phase 08 — Hybrid AI gateway

- Based on dmy5156/postmill 2ab513f. Changed apps/backend/src/api/routes/org-ai-settings.controller.ts, apps/frontend/src/{app/(app)/(site)/settings/ai/llm-providers,components/settings/ai}, libraries/nestjs-libraries/src/{ai,database/prisma/ai-settings,database/prisma/schema.prisma,database/prisma/migrations/20261217120000_managed_fallback_consent}, libraries/providers/{kernel,openai}, .env.example and agents/{security,billing}.md.
- Added isolated provider transports, balance and maximum hold previews, key removal and owner consent tied to the current key revision. Only direct OpenAI invalid_api_key 401 responses for gpt-4.1-mini chat may activate paid fallback. Added an eight-attempt managed limit per scoped request/job and CREATORKIT_MANAGED_AI_DISABLED. Existing arbitrary provider fallback is disabled in SaaS.
- Prisma 6.5 generate, migrate diff, db execute and drift check on disposable PostgreSQL passed. node tools/db/schema-destructive-guard.mjs passed. Focused vitest run passed 245 in 15 backend suites and 9 in two frontend suites. Includes encrypted keys, actual OpenAI adapter and SDK with mocked fetch, expired access, consent, redaction, stale settings and handles, no customer-key debit, timeouts, insufficient funds, emergency cutoff and UI permissions. node --test creatorkit/*.test.mjs passed 25. Strict tsc -p /tmp/p5 passed for wallet, managed transport, paid access and settings repository. git diff --check passed.
- Used isolated dependencies and stubs for unrelated services. Full build, browser acceptance and live provider checks remain outstanding. Review the provider's invalid-key billing treatment before enabling consent. No production migration, deployment or external charges. Next is Phase 09 Razorpay and INR.

## Phase 09 — Razorpay and INR

- Based on 53f1b62. Added libraries/providers/razorpay, optional payments kernel methods, payments.env.ts, backend registry and billing routes, PaymentsService.applyEvent reconciliation, Prisma migration 20261217130000_razorpay_inr, subscriptions/inr.repository.ts and frontend billing/inr-billing.tsx. Existing USD pricing remains unchanged.
- Focused Vitest runs (bash /tmp/p9/all and bash /tmp/p6/run apps/frontend/src/components/billing/inr-billing.spec.tsx) passed 292 backend/provider tests in 21 suites and 3 jsdom tests. See payments/razorpay.int-spec.ts for ₹149, plan drift, forged and mismatched events, failures, replay, late renewals, cancellation and partial refunds. Stripe and PayPal fixtures now expect the existing expiry field.
- Isolated test dependencies, mocked vendor transport, unrelated DI stubs and a payment-only registry were used. Focused tsc (bash /tmp/p9/type), disposable PostgreSQL migration and Prisma migrate diff, frozen offline lockfile check, studio registry check and node --test creatorkit/*.test.mjs (25 passed) succeeded.
- See docs/operations-guide/subscriptions.md for reviewed Razorpay references and pending test-mode rehearsal, catalog and live approval. No full build, real browser checkout, vendor transactions, production migration or deployment. Next is Phase 10 social channels and media.

## Phase 10 — Social channels and media

- Based on b225937. Updated integrations/integration.manager.ts, helpers/src/auth/tenant.ts, inngest/activities/analytics.activity.ts, inngest.types.ts and backend analytics-collection.ts. Named SaaS apps require an enabled matching workspace configuration. The channel snapshot queue carries IDs only and reloads credentials. Added scoped private-download.ts, FileService and FilesController support for five-minute platform S3 links. Preserved existing adapters and manual exports.
- Updated creatorkit/inventory.md and docs/operations-guide/creator-channels.md with the provider matrix, exact redirects, review and staging steps. No secrets configured or external posts made.
- bash /tmp/p10/run ran isolated Vitest with temporary dependency aliases, unrelated service stubs and mocked provider traffic. 374 tests passed in 18 suites covering two workspaces, OAuth, token refresh, disconnect, watchlists, analytics fan-out and partial metrics, revoked queued channels, duplicate publish claims, R2 upload, local SDK signature and TTL checks, render limits and failed claim cleanup. node --test creatorkit/*.test.mjs passed 25 tests. Focused tsc -p /tmp/p10 passed for private-download.ts and tenant.ts. git diff --check passed.
- Full build, browser and actual encoder runs, provider review, staging accounts and private bucket expiry/range checks remain pending. Signed downloads do not restrict an already public object. Review historical Inngest credential retention. Next is Phase 11 admin and operations.

## Phase 11 — Admin and operations

- Based on e43e126. Added operations.controller.ts, subscriptions/operations.repository.ts and operations.service.ts, migration 20261217150000_operator_controls, wallet caps, price approval and AI pause checks. Reused super-admin numeric plan overrides and provider-verified plan changes. The operator interface is an authenticated API. Frontend billing/usage-panel.tsx adds customer usage, CSV and provider documents.
- Updated users/deletion.service.ts, retention/workspace-cleanup.ts, retention activity and repository, org portability exclusions and AI vector adapters. See docs/operations-guide/creator-operations.md for operator actions, retry status and retention boundaries.
- bash /tmp/p11/all passed 113 tests across 19 suites using isolated dependencies, unrelated service stubs, mocked remote calls and disposable PostgreSQL. Tested super-admin denial, atomic audit and duplicate adjustment handling, refund scope, secret exclusion, caps, shutdown, price pinning, membership revocation, real temporary file cleanup after a failed attempt, vector filters and two workspaces. bash /tmp/p6/run on usage-panel.spec.tsx and inr-billing.spec.tsx passed 5 jsdom tests. node --test creatorkit/*.test.mjs passed 25 tests.
- Prisma 6.5 migrate diff, schema-destructive-guard, disposable db execute, client generation and zero-drift comparison passed. Focused tsc -p /tmp/p11 for operations repository and cleanup passed. git diff --check passed.
- No production changes. Full build, browser, live refund, remote index, bucket, queue and retention rehearsal pending. Existing billing IDs remain for reconciliation. Verify third-party storage, former stores and backup retention separately. Next is Phase 12 release rehearsal.

## Phase 12 — Release rehearsal

Added deploy/staging, Dockerfile volume ownership, e2e/release-source.mjs and creatorkit/release.test.mjs. See [release report](release-report.md) for commands, evidence and pending sandbox cases. Local restore drill and 33 CreatorKit checks passed. NO-GO pending a larger CI runner, approved staging image and deployed verification. Follow [the staging runbook](../deploy/staging/README.md) next.

## Phase 13 — Local development

- See README Quick Start, .env.local.example, tools/local-dev.mjs and docker/docker-compose.dev.yaml. Root Compose builds the fork. The tag workflow targets the fork and requires explicit CREATORKIT_PUBLISH_IMAGES opt-in. Leave it off pending the Phase 12 release gates and public build arguments.
- The local helper passed --check with Node 24 and pnpm 10.34.4 in a disposable directory. Both Compose configurations validated and all dev host ports resolved to loopback. PostgreSQL 17, Redis 7.4 and Mailpit passed up --wait. Prisma migrate deploy applied 52 migrations after database readiness. Redis returned PONG. SMTP capture and Chromium inbox inspection passed. Removed the disposable stack and volume.
- node --test creatorkit/*.test.mjs passed 35 tests. Temporary focused Vitest harnesses passed 113 wallet, access and operator tests, 292 billing and authorization tests including mocked Razorpay, 72 auth service tests after resolving undici and 30 onboarding and billing UI tests in jsdom.
- pnpm run build failed with next and cross-env missing after the prior disk-limited installation. e2e/local-signup.mjs stopped at connection refused on port 4200. Repeat the full bootstrap, build and browser tests on a larger runner. Exercise the jobs profile with the running API and run Razorpay test-mode checkout with approved test credentials. No provider transaction, image publication or deployment performed.

## External approvals pending

- Provider permissions, billing sandbox, production pricing, operator domains and legal review.
