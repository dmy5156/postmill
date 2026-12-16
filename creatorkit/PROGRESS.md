# Progress

- [x] 01 Baseline and inventory — DONE
- [x] 02 Brand and ownership — DONE (local acceptance checks)
- [x] 03 Tenant boundaries — DONE (focused local tests)
- [ ] 04 Free plan and fail-closed billing — TODO
- [ ] 05 Paid AI enforcement — TODO
- [ ] 06 Optional onboarding and free creator experience — TODO
- [ ] 07 Credit wallet and metering — TODO
- [ ] 08 Hybrid AI gateway — TODO
- [ ] 09 Razorpay and INR — TODO
- [ ] 10 Social channels and media — TODO
- [ ] 11 Admin and operations — TODO
- [ ] 12 Release rehearsal — TODO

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

## External approvals pending

- Provider permissions, billing sandbox, production pricing, operator domains and legal review.
