# CreatorKit operations

## Rollout

Apply migration `20261217150000_operator_controls` and regenerate Prisma before starting upgraded API and worker processes. Existing subscriptions start unpaused and follow deployment pricing. Configure the existing wallet policy and real payment providers separately. Verify the daily Inngest retention function, storage credentials and shared upload and archive volumes on workers. Run an isolated restore and deletion rehearsal before production.

## Platform support

Use an authenticated, database-confirmed super-admin account. Workspace owners and billing managers cannot perform platform actions. GET `/admin/operations/{orgId}` returns the plan and coverage, memberships, AI provider flags, current price version and caps, usage, 50 recent failed media job IDs, 50 recent support actions, and up to 100 outstanding cleanup records. Raw errors, prompts, storage paths and credentials are excluded.

POST to the same path in SaaS mode. Use a new UUID per intended action and keep it with the support case. A replay returns HTTP 409. Choose a reason from `billing-correction`, `incident`, `customer-request`, `abuse`, or `reconciliation`. Use the request ID to correlate requests without copying customer messages or secrets into audit records.

```json
{
  "requestId": "1ddbb437-03b6-4f07-9c2c-4db6c1af7a85",
  "action": "cap",
  "amount": 0,
  "reason": "incident"
}
```

| Action | Input and effect |
| --- | --- |
| support | Record a reason-only support event. |
| credit | Signed nonzero integer amount up to one million credits in either direction. Adjusts purchased credits on paid workspaces. Debits cannot overdraw. |
| cap | Nonnegative integer amount. Limits monthly managed credit exposure, including pending holds. Zero stops new managed reservations. Deployment caps remain in force. |
| pause / resume | Block or restore protected AI calls, including customer keys. In-flight work may still settle. |
| approve-price | Set target to the exact active wallet version. A later version change stops managed use until approved. |
| follow-prices | Resume following the deployed wallet policy. Publish price changes under a fresh version. |
| revoke | Set target to a non-owner membership ID to disable it and revoke that member's workspace API keys, OAuth authorizations and federation grants. |
| disable-provider | Set target to an AI configuration ID. Also pauses workspace AI to prevent unintended managed fallback. Review configuration before resuming. |
| refund | Set target to a charge ID verified against the workspace. The audit entry records intent. Check processor and webhook state for completion. Never resubmit an uncertain outcome under a fresh ID. |

Use the existing super-admin PATCH `/admin/orgs/{orgId}/limit-overrides` for numeric plan overrides. Use provider checkout and verified events for paid tier changes. SaaS blocks legacy manual grants and direct workspace refunds. No support action grants paid coverage. To stop protected SaaS AI globally, set CREATORKIT_AI_SHUTDOWN=true on every API and worker and restart them. CREATORKIT_MANAGED_AI_DISABLED stops managed calls only.

## Customer access and erasure

Billing managers can review UTC-month managed usage, pending requests and ledger balances and download a CSV. Included credits are recorded on wallet activity. Invoice and receipt links depend on provider support. INR receipts remain separate from tax invoices.

Use the existing owner-only [organization export](../user-guide/organization-export.md) before erasure. Support, cleanup and financial records are excluded from portable imports. Reconcile active subscriptions, unsettled charges and pending AI holds before deleting a workspace. Confirm external subscription cancellation in the payment provider.

SaaS deletion stages cleanup in the same transaction as local index, identity and workspace teardown. The retention worker processes up to 100 due tasks per daily run, with backoff on failed attempts. It handles platform tenant storage, archive files, active render keys, queued posts, autopost and refresh cancellation, and the configured external retrieval store. Queued cancellations are best effort for already executing jobs. Inspect cleanup attempts with the original org ID. Investigate persistent failures and verify the destination before changing a task. Changed storage settings, legacy non-UUID local paths and changed AI settings require review. Keep former index locations tracked when migrating providers.

Billing ledger and receipt identifiers remain for reconciliation. Define retention separately for financial records, provider histories, versioned objects, backups and mounted third-party storage. Verify actual deletion on those systems. This worker cannot erase third-party history or retired stores it cannot address.
