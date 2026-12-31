# Sentry privacy configuration review for FaithScroll

**Review date:** 28 December 2026  
**Scope:** Read-only investigation of IP and geographic enrichment, organization/project privacy controls, SDK controls and ingestion/storage limitations for `faithscroll-fc` and its four projects. This report recommends future settings; it does not authorize changes.

## Executive finding

Sentry added location information during ingestion even though the two manually constructed test envelopes contained no user or request context. The web record contained an inferred `user.ip_address` and `user.geo`; the server record contained inferred `user.geo` but no populated IP field. Sentry's official documentation confirms that geographic information is extracted from the incoming IP address even when **Prevent Storing of IP Addresses** is enabled. Therefore, that IP-storage toggle alone is not a no-geo guarantee. The documented way to remove the stored geographic fields is an Advanced Data Scrubbing rule such as `[Remove] [Anything] from [$user.geo.**]`.[5][6]

The currently inspected settings are not yet the recommended privacy posture: the IP-storage flag is off at the organization and all four projects; standard scrubbing is enabled at each project but the organization-level scrubbing flags are off. The highest-confidence future configuration is a uniform organization-level server-side rule set that prevents storing IP addresses and removes the whole user context (including `user.geo`), combined with strict SDK minimization and a separately authorized verification plan. It remains impossible to promise that Sentry SaaS never transiently processes the network source IP of a direct incoming connection: Sentry must receive the connection to ingest the event, and its documented GeoIP pipeline can derive location before event storage scrubbing. If the legal requirement is no transmission/processing of an end-user IP by Sentry at all, keep telemetry disabled unless an approved trusted relay/proxy design is assessed and tested; even then Sentry will see the relay's egress address.

## What was inspected

I read Sentry's React, React Native, Node.js and Deno data-collection documentation, server-side and advanced scrubbing documentation, Sentry's EU data-storage documentation and the official API schema. I also read the authenticated Sentry API responses for the organization and each project using GET requests only. The project API values below were read on 28 December 2026; no settings were edited. The received test records were inspected read-only by event ID. No new telemetry was sent.

## Current organization and project settings

| Scope | Platform | Prevent storing IP (`scrubIPAddresses`) | Standard scrubbing (`dataScrubber`) | Default scrubbing (`dataScrubberDefaults`) | Custom sensitive/safe fields | Relay PII config |
|---|---|---:|---:|---:|---|---|
| Organization `faithscroll-fc` | — | **Off** | **Off** | **Off** | Both empty | `null` |
| `faithscroll-web` | `javascript-react` | **Off** | On | On | Both empty | `null` |
| `faithscroll-mobile` | `react-native` | **Off** | On | On | Both empty | `null` |
| `faithscroll-server` | `node-express` | **Off** | On | On | Both empty | `null` |
| `faithscroll-edge` | `deno` | **Off** | On | On | Both empty | `null` |

These are the returned API fields, not a claim that every ingestion path has been exercised. Sentry documents the project GET endpoint used for the readback.[8] Its server-side scrubbing documentation says organization-wide rules, when configured, override project settings; the future policy should consequently be configured consistently at organization scope or deliberately mirrored and checked at every project, rather than relying on assumptions about fallback.[5]

Adjacent organization metadata returned `require2FA=false`; that is an account-access control, not an IP/geo scrubber. The Sentry organization response's `regionUrl` field was `null`, so the API read did not itself independently identify the region. The owner confirmed this is the EU organization, and project DSNs use `ingest.de.sentry.io`, which Sentry says EU organizations must use. Verify the region in Organization Settings / Legal & Compliance before permanent telemetry is enabled.[9][11]

## Why IP and geo appear

Sentry's SDK documentation distinguishes SDK-side inference from server-side enrichment. For React and the JavaScript Node/Deno SDKs, `dataCollection.userInfo: false` disables SDK inference of user IP information; it does not remove the remote address from the transport connection. Sentry documents server-side IP inference from incoming requests and warns that addresses may also be included in captured headers, cookies or query parameters.[1][3][4][12]

On the server, Sentry can resolve a location from the incoming address and place the result in `user.geo`. Sentry explicitly states this happens even when IP storage is disabled. The setting controls whether the address is retained in the event; the geo fields may still be retained unless an Advanced Data Scrubbing rule removes them.[5] Sentry's closed issue #92201 documents the same behavior, including a maintainer response that this is expected; the official documentation added the geo-removal rule afterward.[13]

That matches FaithScroll's read-only event evidence. Event `4252c4031b0c44269564231e90cc211d` (`faithscroll-web`) was stored with inferred IP and geo. Event `d5d4e0e5ed2448a18d55bc031ae09e3d` (`faithscroll-server`) was stored with inferred geo and no populated IP field. The submitted envelopes omitted these values; both stored records had zero stack frames, no request field or breadcrumbs, and no populated user ID, username or email. The stored enrichment therefore came from Sentry's ingestion-side processing, not those fields in the submitted event JSON. Both records remain untouched.

## SDK controls and limitations by FaithScroll project

### Web — React / JavaScript

The current initializer sets `dataCollection.userInfo: false`, disables cookies, headers, bodies and query parameters, disables breadcrumbs, and clears user/request/context fields in `beforeSend`. Those are appropriate minimization controls and should remain in force. They prevent the SDK from constructing many identifiable fields, but cannot stop Sentry's ingestion service from seeing the source address of a direct connection or from adding geo after the SDK's `beforeSend` hook. Sentry also documents request URL/path collection for captured request events; paths can themselves contain identifiers, so request events should remain disabled or their request context removed before send.[1]

### Server — Node / Express

The current initializer uses the same `userInfo:false` and request-data minimization controls as the web initializer. Keep them, never call `Sentry.setUser()` with account identifiers, and do not add user/request context or sensitive values to exception messages. Node's docs say explicit `Sentry.setUser()` values are always sent, independently of `userInfo`; `userInfo:false` only governs inferred data. The Node guide also says the SDK may collect full request URLs and, by default, request headers, cookies, query strings and request bodies unless disabled.[3][12] The configured exclusions reduce that SDK-originated surface but do not suppress ingress GeoIP enrichment.

### Mobile — Expo / React Native

The current initializer sets `sendDefaultPii:false`, removes event user/request/context data in `beforeSend`, and disables breadcrumbs. This is valuable but is not enough to suppress the incoming connection IP: Sentry's React Native documentation says the backend infers the user's IP by default. It documents setting `ip_address` to a placeholder as a way to override the default, but a placeholder is not a substitute for Sentry-side IP-retention and geo-removal controls and could produce misleading location data; do not rely on it as the privacy guarantee. The RN documentation also says the HTTP User-Agent is attached by default, outgoing request URLs/referers and full query strings can be sent, and console breadcrumbs may contain personal data. Keep request capture and logs/breadcrumbs off, avoid `Sentry.setUser()`, and remove request context in the final SDK filter; then use the same server-side IP and geo rules as for the other projects.[2]

### Edge — Deno

No Deno SDK is wired to the application, and no Edge telemetry was sent. The official Deno guide documents `dataCollection.userInfo:false`, request-data controls and the same warning that headers, cookies or query values can carry IP-like values.[4] Do not enable this project until the actual Supabase-hosted runtime is verified against the Deno SDK's documented requirements and the proposed Sentry server-side policy is active. If later approved, use the same no-user/no-request/no-breadcrumb policy as Node and verify that all options are supported by the deployed SDK/runtime versions.

### Event hooks are not ingestion controls

`beforeSend` runs before the SDK transmits its event. It can remove data that the SDK is about to send, but it cannot control Sentry's network-layer source address or guarantee that server-side enrichment will not add fields after ingestion. Current web and server initializers do not remove exception stack traces; a separate policy decision is needed before permanently enabling them, since stack frames can expose file paths and source context. No initializer or SDK configuration was changed during this review.

## Recommended deny-by-default configuration (recommendation only)

| Scope | Recommended policy |
|---|---|
| Organization `faithscroll-fc` | Enable standard server-side scrubbing and its default rules; enable **Prevent Storing of IP Addresses**. Add an Advanced Data Scrubbing remove rule for `$user.geo.**` (the exact documented workaround), and preferably remove `$user.**` entirely because FaithScroll does not need event-level user identity. Remove `$http.**` / request context if request details are not essential. Review attachments, logs and custom event fields separately: the ordinary PII field list is limited and does not recognize all free-text or religious-profile content.[5][6][7] |
| `faithscroll-web` | Retain `dataCollection.userInfo:false`; keep cookies, headers, bodies, query params, breadcrumbs, replay, tracing, logs and user identity disabled. Strip request context before send; do not attach profile, account or faith-related data. Enforce the organization-side IP and geo rules. |
| `faithscroll-mobile` | Keep `sendDefaultPii:false`; do not call `Sentry.setUser()`. Keep HTTP-client capture, request URLs/query data, logs, replay, screenshots, view hierarchy and breadcrumbs off unless separately privacy-reviewed. Apply organization-side IP and geo rules; `sendDefaultPii:false` alone is not an IP/geo guarantee.[2] |
| `faithscroll-server` | Retain `dataCollection.userInfo:false`; disable headers, cookies, bodies, query data and request context, and never set a user from the authenticated FaithScroll account. Apply the same organization-side IP and geo rules.[3][12] |
| `faithscroll-edge` | Leave SDK unconfigured until runtime compatibility is checked. If later authorized, apply Deno's equivalent `userInfo:false`, request minimization and final-event filtering plus the same server-side IP/geo rules.[4] |

At the organization level, confirm effective behavior on every project after any future approved setting change. Sentry's standard server-side PII list includes `user.geo` fields, `user.ip_address`, common request fields and user identity fields, but the settings must not be treated as a guarantee for arbitrary free text, arbitrary custom attributes, attachments or stack frames.[5][7] Avoid trying to identify religious text by adding broad substrings to the legacy “Additional Sensitive Fields” list: Sentry warns that a short substring can scrub unrelated messages. Prevent such data from entering events at source and use narrowly scoped Advanced Data Scrubbing rules for known structured paths.[5][6]

## Ingestion, storage and EU-region caveats

The server-side setting can prevent the IP address from being stored in the event and an Advanced Data Scrubbing rule can remove stored `user.geo`. These are storage-time controls, not proof that the raw source address is never processed transiently at Sentry's ingress. Sentry's docs say data scrubbing happens before the event is saved; they do not promise that GeoIP lookup is skipped when IP storage is disabled.[5][6] A future authorized acceptance test would need to inspect the stored event after the change; no test is proposed or performed here because the owner prohibited further telemetry.

Sentry's current data-storage page says event data and related backups for an EU organization are stored in Frankfurt, Germany. Its EU-region FAQ says EU data residency is available on all plans at the same price, but also explains that some account, integration and organization metadata may be stored in the US. The documented US-held categories include user accounts/authenticators, organization settings/configuration/teams, audit logs, project metadata, DSN keys and detailed usage data; support-ticket/chat content is also stored in the US. Thus “EU region” describes the selected location for event data and specified artifacts, not every operational, account, support or integration flow.[9][10]

For EU organizations Sentry requires the region-specific API domain `de.sentry.io` and event ingestion hostname `o<number>.ingest.de.sentry.io`; its documentation says EU organizations cannot ingest via the generic `sentry.io` or legacy `app.getsentry.com` endpoint.[9][11] FaithScroll's project DSNs use the `ingest.de.sentry.io` host. Confirm the organization region in the dashboard before future SDK activation, and preserve the exact EU DSNs. These regional guarantees do not remove the need for qualified legal review under FaithScroll's existing legal hold.

If the requirement becomes “Sentry must never receive the user's original IP,” direct client-to-Sentry ingestion is not adequate to demonstrate that. Sentry maintainers have described self-hosted Relay as an option to strip PII before forwarding, but that is a separate architecture requiring security, operational and legal assessment; Sentry would still see the relay's egress IP, and geo removal would still be required.[13] It has not been designed, enabled or deployed for FaithScroll. If even transient processing of the relay address is unacceptable, leave Sentry telemetry disabled.

## Outstanding actions (not performed)

1. Keep all four Sentry SDKs disabled in normal operation and do not set permanent DSNs yet.
2. After separate owner authorization, set a uniform organization-level IP-storage and geo-removal policy, with project-level effective settings verified for all four projects. No change is authorized by this report.
3. Before any future telemetry, prepare a documented payload minimization checklist and a test plan; obtain separate explicit authorization for any event, then inspect its stored readback once without retry. Do not modify or delete the two existing records unless separately authorized.
4. Confirm the EU region in Organization Settings / Legal & Compliance, since the API's `regionUrl` field was null in the read response.
5. Verify the Deno runtime and SDK compatibility before any Edge instrumentation; do not infer it from the Sentry project platform label.
6. Decide separately whether stack traces are acceptable. The current web and Node `beforeSend` functions retain exception stack frames; the prior first server test record (not the two minimal-envelope test records described above) retained 10 frames.

## Change and telemetry statement

During this investigation, **no additional telemetry was sent; no Sentry organization or project setting was changed; neither of the two existing test records was modified or deleted; no SDK was permanently enabled; and no source, deployment or production configuration was changed or deployed.** The Sentry settings inspections were GET-only.

## References

[1] Sentry, [React data collected](https://docs.sentry.io/platforms/javascript/guides/react/data-management/data-collected/), updated 14 Dec 2026.  
[2] Sentry, [React Native data collected](https://docs.sentry.io/platforms/react-native/data-management/data-collected/), updated 2 Dec 2026.  
[3] Sentry, [Node.js data collected](https://docs.sentry.io/platforms/javascript/guides/node/data-management/data-collected/), updated 14 Dec 2026.  
[4] Sentry, [Deno data collected](https://docs.sentry.io/platforms/javascript/guides/deno/data-management/data-collected/), updated 14 Dec 2026.  
[5] Sentry, [Server-Side Data Scrubbing](https://docs.sentry.io/security-legal-pii/scrubbing/server-side-scrubbing/), updated 4 Dec 2026.  
[6] Sentry, [Advanced Data Scrubbing](https://docs.sentry.io/security-legal-pii/scrubbing/advanced-datascrubbing/), updated 4 Dec 2026.  
[7] Sentry, [Event PII Fields](https://docs.sentry.io/security-legal-pii/scrubbing/server-side-scrubbing/event-pii-fields/).  
[8] Sentry API, [Retrieve a Project](https://docs.sentry.io/api/projects/retrieve-a-project/), `GET /api/0/projects/{organization}/{project}/`; used read-only for the project settings snapshot on 28 Dec 2026. Organization snapshot was read with `GET /api/0/organizations/faithscroll-fc/`.  
[9] Sentry, [Data Storage Location (US or EU)](https://docs.sentry.io/organization/data-storage-location/), updated 22 Oct 2026.  
[10] Sentry Help Center, [EU Region FAQ](https://www.sentry.help/en/articles/13964378-sentry-s-eu-region-faq), updated Dec 2026.  
[11] Sentry, [IP Ranges and region-specific endpoints](https://docs.sentry.io/security-legal-pii/security/ip-ranges/), updated 15 Sep 2026.  
[12] Sentry, [Node.js API and IP-address guidance](https://docs.sentry.io/platforms/javascript/guides/node/configuration/apis/).  
[13] Sentry, [Issue #92201: Sentry continues to extract geo when “store IP address” is disabled](https://github.com/getsentry/sentry/issues/92201), closed as completed 4 Jun 2025.  

**FaithScroll local implementation inspected:** `client/src/sentry.ts`, `server/_core/sentry.ts`, `mobile_app/src/sentry.ts`, `docs/PHASE_B_MILESTONE.md` (post-approval event readback). No local implementation files were edited for this review.


## Configuration completion addendum — 2026-12-28 21:14 UTC

This report's settings snapshot and recommendations above describe the pre-change baseline. They are superseded for current status by [SENTRY_READINESS_REPORT.md](SENTRY_READINESS_REPORT.md).

The owner-approved organization configuration is now complete: organization GET read-back returned `dataScrubber=true`, `dataScrubberDefaults=true`, `scrubIPAddresses=true`, and exactly two Remove/Anything rules for `$user.geo.**` and `$user.ip_address`. The rules were not overwritten or expanded. No telemetry was sent after the change, and the two existing test records were not modified or deleted.

Read-only GETs for `faithscroll-web`, `faithscroll-mobile`, `faithscroll-server`, and `faithscroll-edge` returned `dataScrubber=true` and `dataScrubberDefaults=true`. The raw project API `scrubIPAddresses` field remained `false` on all four. Each project's Security & Privacy UI showed Prevent Storing of IP Addresses enabled and locked under the organization policy, confirming the effective organization override in the UI. No project-only rules were added. Post-change event behavior has not been tested because no further telemetry was authorized.
