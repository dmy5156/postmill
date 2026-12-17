# Phase 12 release rehearsal — NO-GO

Base 4f8a164089bad8a0b7234dd4f995cb0353b2899e in dmy5156/postmill. No deployment, registry publication, external approval or production change. The [runbook](../deploy/staging/README.md) describes the staging candidate. Repeat the gates on the exact release commit.

## Observed locally

- `node --test creatorkit/*.test.mjs` passed 33 checks including revision, host, digest and secret validation. Studio registry check with `node --import /tmp/p9/hook.mjs tools/codegen/generate-studio-descriptor-registry.mjs --check` found no drift. Temporary glob resolution was used. Deepgram runtime import skipped.
- Temporary focused harnesses `bash /tmp/p11/all`, `bash /tmp/p10/run`, `bash /tmp/p9/all` and `bash /tmp/p6/run apps/frontend/src/components/billing/{inr-billing,usage-panel}.spec.tsx` passed 113, 374, 292 and 5 test executions respectively. These used isolated dependencies, aliases, mocks and disposable data. Harness paths are session evidence only.
- On a fresh disposable PostgreSQL 19 database, Prisma migrate deploy applied 52 migrations. `prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel libraries/nestjs-libraries/src/database/prisma/schema.prisma --exit-code` found no drift. Repeat migrations on staging PostgreSQL 17.
- `node deploy/staging/release.mjs config /tmp/p12/mock.env` passed with synthetic settings. Caddy validated the configuration via `caddy validate --adapter caddyfile --config -`. No fork image was started.
- `bash deploy/staging/drill.sh` verified four checksums, restored marker 12 in a fresh PostgreSQL 17 database, recovered the Redis 7.4 key and read markers from both restored tar files. Redis warned about memory overcommit. Review host memory policy and test persistence under load. Actual encrypted off-host recovery and timings remain open.
- `node deploy/staging/release.mjs archive /tmp/p12/mock.env` produced base archive SHA-256 7b2ccfc7833c53d1f519ba494eca6197463713edb13a67c23befa1451973914b. `node --env-file=/tmp/p12/mock.env /tmp/p12/src/e2e/local.mjs` used Chromium with the real BrandLinks component rendered in a loopback fixture. The anonymous download matched. Public HTTPS and deployed image equivalence remain unverified.

## Blocking checks

1. On the disposable checkout, pnpm 10.34.4 `pnpm install --frozen-lockfile` was stopped for disk pressure after 1,029 packages. `pnpm run test`, `pnpm run test:coverage`, `pnpm run test:int` and `pnpm run build` could not run with missing Vitest or Next. On a larger clean runner repeat installation and all jobs in test.yml including lint, integration, coverage and schema checks. Run designer-browser.yml with a disposable frontend and Chromium, including `pnpm exec playwright test --config playwright.designer-editing.config.ts` from e2e. Full browser and Phase 06 acceptance remain open.
2. `node tools/check-brand.mjs` rejected default public settings. Supply approved operator origins, source, docs, support and policies. Rebuild from reviewed source, verify signed digest, migrate, run the runbook's verify and browser commands, and record image ID, commit and anonymous download hash.
3. No operator, legal, security or finance sign-offs recorded. Review AGPL notices and third-party rights, privacy, retention, refunds, tax, provider data handling and commercial terms for AI, social APIs, payments, mail and Inngest. Approve quotas and spending caps for compute, database, encrypted backups, media egress, job retries, mail, payment fees and AI usage. Record owners, dated approvals, alerts and rollback authority before enabling any integration.

## Outstanding manual sandbox checks

Use isolated test accounts and separately reviewed sandbox settings. Keep all live keys absent.

- Complete signup and onboarding with no key. Check free creation and export, paid AI limits, user key priority, eligible managed admin fallback, shutdown and wallet reconciliation across retries.
- Exercise ₹149 Razorpay test purchase, signature failure, duplicate delivery, renewal, cancellation, refund and access revocation. Reconcile ledger and provider totals.
- Check two tenants, OAuth denial and reconnect, timezone scheduling, Inngest signature rejection and retry, signed media expiry and isolation. Confirm SMTP capture, TLS cookies and private service ports.
- Verify operator roles, audit records, export, erasure and retention. Restore a representative encrypted snapshot and rehearse rollback with dispatch paused. Record recovery times and reconcile jobs before resuming.

Maintain NO-GO until every critical check and approval has evidence.
