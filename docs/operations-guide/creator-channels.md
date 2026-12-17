# CreatorKit channel setup and private downloads

## Register the operator apps

Use a staging HTTPS origin for `FRONTEND_URL`, without a trailing slash. Substitute it literally for `{origin}`. Register the following channel redirects separately from sign-in redirects. Supply credentials only to server processes, including workers.

| Channel | Operator variables | Redirect |
| --- | --- | --- |
| YouTube | YOUTUBE_CLIENT_ID, YOUTUBE_CLIENT_SECRET | `{origin}/integrations/social/youtube` |
| Facebook Pages | FACEBOOK_APP_ID, FACEBOOK_APP_SECRET | `{origin}/integrations/social/facebook` |
| Instagram via Facebook | Same Facebook app | `{origin}/integrations/social/instagram` |
| Instagram Login | INSTAGRAM_APP_ID, INSTAGRAM_APP_SECRET | `{origin}/integrations/social/instagram-standalone` |

These paths come from the v1 social adapters in libraries/providers and the shared kernel instagram-base.ts. Facebook and linked Instagram append `?refresh=<value>` during code exchange when params.refresh is present. Verify exact redirect matching during reconnect. Avoid wildcard registrations. Standalone Instagram validates the HTTPS return origin. Use FACEBOOK_CONFIG_ID for Facebook Login for Business and verify its configured permissions.

In SaaS mode an unbound channel uses the operator app. A member with channels/manage can save a named app under Settings → Channels and select it during connection. The selected configuration must be enabled and belong to the same workspace and provider. Reconnect after credential or scope changes. Disconnect the channel to revoke access. Disabling an app alone cannot invalidate a token already issued by the vendor.

## Consent and release checks

- Enable YouTube Data and Analytics APIs. Review the adapter's profile, email, youtube, youtube.force-ssl, youtube.readonly, youtube.upload, youtubepartner and yt-analytics.readonly scopes. Check partner eligibility, quota and upload restrictions before requesting Google verification.
- For Pages review pages_show_list, business_management, pages_manage_posts, pages_manage_engagement, pages_read_engagement and read_insights. Linked Instagram requests pages_show_list, pages_read_engagement, business_management, instagram_basic, instagram_content_publish, instagram_manage_comments and instagram_manage_insights.
- Instagram Login requests instagram_business_basic, instagram_business_content_publish, instagram_business_manage_comments and instagram_business_manage_insights. Use a professional account. Verify privacy, data deletion and deauthorization callbacks, business verification and Meta App Review before public access.
- Test workspace A with an override and B with operator keys. Check consent, reconnect, refresh, disconnect during a queue wait, scheduled publication and analytics with missing metrics. Use test accounts only. Verify manual export independently when OAuth is unavailable.
- New analytics fan-out checkpoints and events contain organizationId and id only. Workers reload channel state. Review retention and access to older Inngest runs that may contain credentials and rotate affected tokens as appropriate.

## Private platform media

Use STORAGE_PROVIDER=s3, S3_REGION=auto, S3_ENDPOINT=https://ACCOUNT.r2.cloudflarestorage.com, S3_BUCKET and bucket-scoped S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY for R2. Set S3_PUBLIC_URL to a stable HTTPS base for stored paths. Keep the bucket private and disable anonymous CDN and r2.dev access. Signing a link cannot restrict a publicly accessible original.

An authenticated member with media/read can POST `/files/{id}/download-link` for an existing platform file. The response contains url and expiresIn (300 seconds). Use the URL immediately as an attachment. Treat it as a bearer credential and keep it out of logs and persistent posts. The handler excludes deleted rows, other tenants, local disk, mounted storage and legacy paths.

In staging confirm anonymous GET is denied, a fresh signed GET and range request work and the same link fails after expiry. This download endpoint does not convert existing public previews, manual exports or provider fetch URLs. Validate those paths separately before changing a production bucket policy. Video renders retain the 180-second limit, dimension and frame-rate checks, and claim cleanup on failure. Exercise the actual encoder and storage together in staging.
