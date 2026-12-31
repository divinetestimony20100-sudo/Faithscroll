# FaithScroll Sentry readiness report

**Status date:** 28 December 2026, 21:14 UTC  
**Organization:** `faithscroll-fc` (owner-confirmed EU organization)  
**Projects:** `faithscroll-web`, `faithscroll-mobile`, `faithscroll-server`, and `faithscroll-edge`

The approved organization privacy configuration is complete and read-back verified. Sentry's UI shows IP prevention enabled and locked by organization policy on all four projects. The project API's raw `scrubIPAddresses` field still returns `false` on each project, so the project-level stored value is not verified as `true`; the effective organization override is what the UI confirms.

## Configuration verified

A fresh authenticated organization GET returned HTTP 200. It showed `dataScrubber=true`, `dataScrubberDefaults=true`, and `scrubIPAddresses=true`. Its `relayPiiConfig` contained exactly two rules, each with method `remove` and data type `anything`: `$user.geo.**` and `$user.ip_address`. No other rule was present.

Read-only project GETs returned HTTP 200 for all four projects. Each returned `dataScrubber=true` and `dataScrubberDefaults=true`. Each raw project `scrubIPAddresses` field returned `false`.

The project Security & Privacy pages showed Data Scrubber, Use Default Scrubbers, and Prevent Storing of IP Addresses as enabled and locked under organization policy. This was observed on the web, mobile, server, and edge projects. The pages also showed the organization-level rules. No project-only Advanced Data Scrubbing rules were added. Sentry describes organization Advanced Data Scrubbing rules as applying to upcoming events.[1] [2]

No further Sentry settings were changed after this read-back. No telemetry was sent. The two existing synthetic test records were not modified or deleted. SDKs remain disabled in normal operation, and no deployment was made.

## Behaviour verified

The UI confirms that all four projects display IP prevention as enabled under the organization override. The project pages show the rule configuration inherited from the organization. This verifies the visible configuration state, not the outcome of processing a new event.

Before this configuration, read-only inspection of the two approved test events showed Sentry-added `user.geo` metadata, and the web event also contained an inferred `user.ip_address`. The submitted envelopes did not include those fields. This confirms the prior enrichment behavior and why server-side organization rules were needed. Those records remain unchanged.

## Behaviour not yet verified

No post-change event was sent, so the stored-event result of the new IP and geo rules is untested. This is intentional: the authorization prohibits further telemetry. Existing events predate the change, and the rules apply only to upcoming events.[1] [2]

The organization IP-storage setting and the `$user.geo.**` rule do not establish that Sentry never transiently receives or processes a source IP during ingress. Sentry documents that geo information can be inferred from an incoming IP even when IP storage is disabled. The configured rule is intended to remove the stored geo fields, but no post-change event was inspected to confirm that outcome.[1] [2]

Permanent SDK behavior is not verified. Web and server SDK wiring remains disabled by default; mobile has no approved device-event test; Edge has no SDK wiring pending runtime compatibility review. No stack-trace, request-context, attachment, or free-text payload acceptance test was performed.

## Remaining privacy and EU data-residency limits

The IP-prevention flag is a storage control. It is not proof that the direct connection's source IP is never processed at Sentry's ingress. The geo-removal rule is a stored-event control for the specified structured path. These settings do not prove removal of personal information embedded in arbitrary messages, tags, attachments, stack frames, or source context. Keep SDK payload minimization in place and do not include user identity or religious-profile information in Sentry events.

The owner identified `faithscroll-fc` as the EU organization, and the project DSNs use Sentry's EU ingestion host. The organization GET returned `regionUrl=null`, so that API response did not independently establish the region. Confirm the region in Sentry's organization settings before any future permanent telemetry activation. Sentry's EU documentation describes event data and specified backups as EU-stored, while some account, support, organization, project, and operational metadata may remain US-processed or US-stored.[3] [4] EU residency therefore does not mean every related data flow is confined to the EU.

FaithScroll's legal hold remains active. Staging-only use, synthetic test data, no public launch, and no-paid-spend restrictions remain in force. No real user or religious-profile data may be processed until the required legal review and approvals are complete.

## Read-back record

| Project | API `dataScrubber` | API `dataScrubberDefaults` | Raw API `scrubIPAddresses` | UI effective IP prevention |
|---|---:|---:|---:|---|
| `faithscroll-web` | `true` | `true` | `false` | Enabled, locked by organization policy |
| `faithscroll-mobile` | `true` | `true` | `false` | Enabled, locked by organization policy |
| `faithscroll-server` | `true` | `true` | `false` | Enabled, locked by organization policy |
| `faithscroll-edge` | `true` | `true` | `false` | Enabled, locked by organization policy |

## References

[1]: https://docs.sentry.io/security-legal-pii/scrubbing/server-side-scrubbing/ "Sentry server-side data scrubbing"
[2]: https://docs.sentry.io/security-legal-pii/scrubbing/advanced-datascrubbing/ "Sentry Advanced Data Scrubbing"
[3]: https://docs.sentry.io/organization/data-storage-location/ "Sentry data storage location"
[4]: https://www.sentry.help/en/articles/13964378-sentry-s-eu-region-faq "Sentry EU region FAQ"
