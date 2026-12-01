# Portal subscription links

The customer portal supports up to 50 independently revocable bearer URLs per
native ClientRecord. Creating or deleting a link does not rotate the client's
SubID, UUID, protocol credentials, inbound/Host selection, or forwarding rules.
All downloads still pass the existing MGMA source/account/quota checks and native
subscription renderer, including its HWID enforcement and response headers.

The owner-only `/api/portal/subscription-links` endpoints list metadata, create
links, explicitly reveal a URL (`GET /:id`), and delete one link (`DELETE /:id`).
Portal JWT ownership supplies the client ID; request bodies cannot select another
account. URL tokens are HMAC indexed and AES-GCM encrypted with a domain-separated
key derived from the existing `XUI_MGMA_TOKEN_PEPPER`. Metadata responses never
contain tokens, ciphertext, or digests. The browser only holds revealed URLs in
component state and clears them when hidden, expired, or dismissed.

Startup adds `portal_subscription_links` and `portal_subscription_clients` through
the existing GORM migration list. It does not rewrite existing proxy or portal
records. Existing single-grant URLs remain valid under the existing settings;
their metadata appears as a legacy row (ID 0), which can be revoked separately.
Their plaintext URLs and past request metadata cannot be recovered. Admin
single-grant APIs keep their existing replace/revoke behavior. Full credential
regeneration also removes every managed link and its metadata in the same
transaction as the native identity change and runtime queue operation.

Each successful GET download records bounded, client-reported User-Agent/device
metadata, trusted source IP, first/last download time, and count under that link.
Only the 20 most recent client fingerprints are retained. Raw HWIDs are never
stored in this table. These observations are neither verified device identities
nor live proxy sessions. Failed requests, usage info, HEAD, and HTML do not count.
Deletion removes the associated observations and the final buffered authorization
check prevents a revoked bearer from exposing freshly regenerated credentials.

Acceptance: create two links in a temporary account; fetch each through the native
renderer with distinct client headers; refresh the portal and inspect attribution;
delete the first; check base64, JSON and Clash routes reject it while the second
and a pre-existing control still work. Preserve a consistent database backup and
the previous release before deployment. Link deletion stops future downloads;
already downloaded proxy credentials require full regeneration to revoke.
