# CreatorKit staging rehearsal

Use a dedicated Docker host and context with Compose v2, Git, Node 24 and encrypted storage. Never layer these files over production. Run from a clean, reviewed checkout of dmy5156/postmill. Use synthetic tenants only. Restrict ingress to TCP 443 and administrative access. Keep the source URL anonymously accessible. Point an approved staging DNS name to this host and permit ACME TLS-ALPN validation. Confirm egress rules for the staging Inngest environment. No external mail relay is required.

## Prepare a candidate

1. Review [release requirements](../../creatorkit/RELEASE.md), tracked files, redistribution rights, licences, notices and build inputs before exposing source. Record the approver, commit, tool versions and image provenance. Never use upstream publishing workflows.
2. Copy staging.env.example outside Git to a protected file (0600). Set F to its absolute path in a clean shell. Fill every field except STAGE_DIGEST. Use the full Git HEAD, an absolute external archive directory, a host beginning with staging. and approved operator values. Use plain dotenv values compatible with Node and Compose. Generate JWT, encryption, database and Redis secrets independently with `openssl rand -hex 32`. Escrow keys separately. Use only the dedicated Inngest staging event and signing keys. Never log expanded Compose config.
3. Run the following on the staging host. Archive creation is exclusive. Preserve the resulting SHA-256 and inspect the tar contents before building. Only public values become build arguments.

```sh
release() { node deploy/staging/release.mjs "$1" "$F"; }
release archive
release build
```

4. After registry and signing approval, publish the reviewed local ghcr.io/dmy5156/postmill image tagged with the commit via the operator's approved process. Verify signature and provenance and set STAGE_DIGEST to the 64 hex digits of the registry manifest digest. Labels alone cannot establish provenance.
5. Run `release config`. For upgrades pause dispatch, stop writers and snapshot first. Run `release up` only after staging approval. This pulls by digest, checks revision and baked brand values, then runs migrations before starting the app. Registration, AI and paid integrations stay disabled. Confirm TLS, /api/health/live, secure cookies and forwarding. Register the HTTPS /api/inngest endpoint in the staging environment only. Verify signatures, retries and idempotency. Check SMTP capture through Mailpit on the private network (8025 for inspection via an authorized tunnel). Do not expose the inbox.
6. Run `release verify` to compare the running image and anonymous source with the checkout. With locked e2e dependencies and Chromium installed, export only STAGE_HOST, STAGE_COMMIT and STAGE_SOURCE_DIR to a separate shell and run `node e2e/release-source.mjs`. Check public shares, policies and signed-in About manually too. Retain source for every served revision. The proxy mounts one candidate at a time. Arrange durable historical hosting before wider rollout.

## Backup and recovery

Run `bash deploy/staging/drill.sh` on a disposable host for a synthetic restore. It removes its own drill volumes. For staging snapshots pause Inngest and block incoming traffic. In a clean shell with F defined, use the following commands.

```sh
stage() { docker compose --env-file "$F" -p creatorkit-staging -f deploy/staging/compose.yaml -f deploy/staging/compose.staging.yaml "$@"; }
stage stop proxy app
bash deploy/staging/backup.sh "$F" "$NEW_ENCRYPTED_BACKUP_DIRECTORY"
```

Require successful completion and verify SHA256SUMS in the snapshot directory. Keep an encrypted off-host copy with the release manifest, key references and timestamp. Agree retention, restore time and acceptable data loss before scheduling daily and pre-change backups. Test restoration regularly.

On migration, source, auth or billing failure keep dispatch paused. Preserve failed volumes. On an isolated replacement host use the prior approved checkout, matching environment, digest and archive. Start only PostgreSQL with fresh volumes. Restore db.dump with `stage exec -T postgres pg_restore --exit-on-error -U stage -d stage < db.dump`. Restore uploads.tar and archives.tar at the root of their respective empty volumes preserving ownership. Load dump.rdb into an empty Redis data volume with AOF initially off, verify markers and enable AOF, allowing rewrite to finish before restarting with normal configuration. Never overlay stale AOF. Follow drill.sh for isolated restore checks. Reconcile queued jobs, external events, wallet totals and possible data loss before replay. Verify readable media and tenant isolation. Repeat up and verify against the prior release, then reopen traffic and resume dispatch only after operator sign-off. Never run old code against incompatible migrations.
