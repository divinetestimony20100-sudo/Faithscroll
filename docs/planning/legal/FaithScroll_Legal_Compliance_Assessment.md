# FaithScroll — Cameroon Law 2024/017 Compliance Assessment and Safeguards

*Technical and compliance-gap analysis for FaithScroll, prepared 28 December 2026. This is not legal advice. It is designed to brief a qualified Cameroonian data-protection lawyer and to define the safeguards the platform will implement before any real user data is processed.*

**Sources.** Primary: Law No. 2024/017 of 23 December 2024 on Personal Data Protection, certified copy (English), text read directly from the scanned official publication (prc.cm; copy at dataprotection.africa). Secondary: DLA Piper Cameroon guide (19 Mar 2026), Altiris Conseil regulatory briefing (28 Nov 2026), LexAfrica (31 Oct 2025), DataGuidance Cameroon, Pollicy (Aug 2025), AU Malabo Convention status list (2 Feb 2026).

## 1. The provisions you flagged

| Section | Text (official English) | What it means for FaithScroll |
| --- | --- | --- |
| **5** | "Sensitive data: information relating in particular to religious, philosophical, political or trade union opinions and activities, banking transactions, racial or ethnic origin, linguistic or regional origin, sex life, genetics, biometrics, health, legal proceedings, and criminal sanctions." Also defines profiling as automated use of data to assess "health, preferences, location and economic situation". | Faith content creates data about users' religious opinions and activities. **Linguistic or regional origin** is also sensitive — in Cameroon this maps directly to the Anglophone/Francophone divide. |
| **32** | Transfer to a foreign country or international organisation "shall be subject to the prior authorization of the Personal Data Protection Authority". The Authority must first ensure destination adequacy, a signed legal instrument with the destination country, binding security rules on the importer, and **compliance with SCCs drafted and published by the Authority** (conditions by regulation). | Hosting in Paris is a foreign transfer. Even an EU destination needs the Authority's authorisation; the Authority's SCCs do not exist yet. |
| **48(1)** | "The processing of data relating to religious, philosophical, political or trade-union opinions and activities, to racial or ethnic origin, to linguistic or regional origin, to genetics and to health biometrics **shall be prohibited**." | This is a flat prohibition with **no consent exception in the section itself**. FaithScroll's core function — users discovering, watching, liking, saving and discussing Christian content — generates exactly this category of data. |
| **48(2)** | Banking-transaction data "prohibited without the prior authorisation of the competent public authorities and bodies". | Shows that, for the other category in the section, the legislature created an authorisation route. No equivalent route is written for religious data. |
| **49** | "It shall be prohibited to process personal data without the prior authorization of the relevant government services and entities, under the terms and conditions provided for in this law." | Prior authorisation is the default for all processing (consistent with Art. 19 as reported by DLA Piper and Altiris). It is an open legal question whether a Section 49 authorisation can lawfully authorise Section 48 data. |
| **73** | Persons processing personal data "shall have 18 (eighteen) months from the date of enactment ... to comply". | The compliance window ended on **23 June 2026**. |
| Related | **9(3)**: consent of a person under 18 is valid only with father and mother or legal representative. **44/65**: automated profiling requires explicit informed consent; profiling is a criminal offence (3–10 years and/or XAF 1–20M). **50**: processing without prior consent prohibited. **53/74**: Authority and implementation rules set by decree, not yet adopted. **27(2)**: annual security report to the Authority. **29/30**: register of processing and processor contracts. **33**: DPIA for high-risk processing. **36**: interconnection of files only where necessary for a legal obligation. | Minors cannot self-consent; the recommendation feed is profiling; the Authority cannot yet grant authorisations because it does not exist. |

**Conclusion on Article 48.** The prohibition is absolute on its face. User consent, explicit or otherwise, does not appear to resolve it, and there is currently no implementing decree defining an authorisation procedure. Until a qualified Cameroonian lawyer gives a written opinion — or the Authority is established and grants an authorisation — **FaithScroll must not process religious-related personal data of Cameroon-resident users in production.** The platform will therefore be built with a hard legal hold (Section 5 below).

## 2. FaithScroll features and data categories that could fall under Sections 5, 32, 48, 49 and 73

| Feature | Data generated | Falls under | Risk |
| --- | --- | :-: | --- |
| Account creation | Email, username, password hash (held by Supabase Auth), IP address, device information | Personal (5) | Low |
| Profile bio, links | Free text that may state faith; links to churches or ministries | May reveal religious opinions (5, 48) | Medium |
| Creator content (videos, audio sermons, worship, images) | Uploads revealing the **creator's** religious activity | Sensitive (5, 48) | High for creators |
| Viewing, likes, saves, follows, playlists | Behaviour that reveals the **viewer's** religious interests | Sensitive by inference (5, 48) | **High** |
| Home "Recommended" personalised feed | Ranking based on inferred preferences | Profiling (5, 44, 65) plus religious inference | **High** |
| Search queries | Scripture and faith terms typed by the user | Reveals religious interest (5, 48) | **High** if stored per user |
| Comments, stories (mood with scripture), messaging | Free text expressing belief | Sensitive (5, 48) | High |
| Creator applications | Links, content description, policy acknowledgements | Religious activity (48) | High |
| Moderation records, strikes, appeals | Conduct records; "legal proceedings and criminal sanctions" are listed as sensitive data | Possibly (5) | Medium to High |
| Analytics (views, watch time, traffic sources) | Per-user behaviour; aggregate is not personal data | Profiling if per-user (5, 44) | Medium to High |
| Gemini assistant conversations | Questions that may reveal religious belief or personal data | Potentially sensitive (5, 48) | High |
| UI language preference | Stored language choice | **Linguistic origin (5, 48)** | High if stored per account |
| Region or country field | Any stored location | Regional origin (5, 48) | **Must not collect** |

## 3. Authorisations and safeguards that may be required (for the lawyer to confirm)

1. **Prior authorisation of processing** (Sections 19 and 49) from the Personal Data Protection Authority, with its *cahier des charges* (specifications). The Authority must be established by decree first.
2. **A specific basis or authorisation for religious-related data** under Section 48, or an opinion that Section 48 prohibits it outright until amended or regulated. Alternative: a legal restructuring so that no religious data of Cameroon-resident users is processed (not realistic for this product).
3. **Prior authorisation for international transfers** (Section 32) to France, with SCCs published by the Authority (not yet published). The lawyer should advise whether transfer can proceed before the SCCs exist.
4. **Data protection impact assessment** (Section 33) covering profiling, sensitive data, minors and the AI assistant.
5. **Register of processing operations** (Section 29), **processor contracts** (Section 30) with Supabase, Cloudflare, Google (Gemini) and Sentry, **annual security report** (Section 27(2)), and **immediate breach notification** to the Authority and data subjects (Section 22).
6. **Avoiding "interconnection of files"** across purposes (Section 36) — for example, linking search history to the feed, or linking moderation records to content interests.
7. **Minors**: either an 18+ minimum age, or verifiable parental/guardian consent under Section 9(3) and prior authorisation for files relating to minors.

## 4. Safeguards the platform will implement regardless of legal outcome

These are built now and are on by default, so that no real-user production processing can occur without clearance.

| # | Safeguard | Implementation |
| :-: | --- | --- |
| S1 | **Legal hold on production** | `platform_settings.launch_control.legal_status = "hold"` by default. The API refuses new production registrations and all non-invited writes with a clear message while on hold. Only the Owner, with MFA step-up, can change the status, and only after recording reviewer, firm, date, scope, documents and outcome. The change is written to the append-only audit log. |
| S2 | **Separate test data** | Test accounts are flagged `is_test=true` and labelled "Staging/test data" everywhere in the UI. They are never created in production for real people without clearance. |
| S3 | **No religious-affinity fields** | No religion, denomination, church or "faith level" field in profiles, onboarding or creator applications. Content *topics* (sermon, worship, Bible study) describe content, not people. |
| S4 | **No linguistic or regional-origin field** | UI language is kept on the device only, never stored on the account. No country or region field. |
| S5 | **Non-personalised Home at launch** | Home is chronological plus editorial/quality ranking that uses content signals only. Personalised ranking is built but disabled (`feature_flags.personalised_feed=false`) until legally cleared. |
| S6 | **No per-user search history** | Search queries are used transiently and only stored as aggregate counts after a minimum-bucket (k-anonymity) threshold. Creators never see individual queries. |
| S7 | **Minimal behavioural analytics** | Real view/playback events with a rotating, per-post anonymous session token; no user ID in analytics events; aggregates only. No religious-interest profiling in analytics. |
| S8 | **AI assistant off by default** | Gemini integration is built behind `feature_flags.ai_assistant=false`. When enabled after approval: no user ID, email, phone, profile or history sent; prompt redaction for emails/phones/URLs; no prompt storage; per-user rate limits, quotas and a kill switch. |
| S9 | **Age** | 18+ self-declaration at launch (recommended; remote setting), because under-18 consent under Section 9(3) requires a parent and guardian or legal representative. |
| S10 | **Data minimisation in logs** | No IP addresses, emails or message content in application logs or Sentry; request logging is metadata-only; Supabase log retention is minimal. |
| S11 | **Retention schedule** | Retention values recorded in `platform_settings.retention` and enforced by scheduled jobs (stories 24h, expired uploads 7 days, deleted media 30 days, analytics aggregates 24 months, moderation evidence 2 years, security logs 12 months). Values pending legal confirmation. |
| S12 | **Export and erasure** | Self-service data export and two-step deletion built end-to-end (spec §4.3), as Section 38 requires erasure on request. |
| S13 | **Media residency control** | Cloudflare Stream stays disabled until assessed. R2, when enabled, uses EU jurisdiction (Section 6). |
| S14 | **Geographic scope control** | A remote setting `launch_control.cameroon_processing = "blocked"` until authorised. The API can refuse processing for accounts self-identifying or detected as Cameroon-resident. A lawyer must confirm whether this is sufficient, because IP detection cannot catch people travelling in Cameroon. |

## 5. Launch gate (how the hold works)

The platform has two distinct states. **Staging** (test accounts only, labelled data) is fully usable for development, QA and demos. **Production processing** requires an Owner approval record:

```
launch_control:
  legal_status: "hold"            # hold | approved_with_conditions | approved
  legal_review: { reviewer, firm, date, scope, outcome, documents_urls[] }
  cameroon_processing: "blocked"  # blocked | authorised (authorisation reference)
  transfer_authorisation: "pending" # pending | authorised (reference)
  dpia_completed: false
  processing_register_completed: false
```

Until `legal_status = approved` (or `approved_with_conditions` with recorded conditions), registration and personal-data processing for real users stay blocked. Changing any field requires the Owner's MFA step-up, is audited, and produces an incident-notes record.

## 6. Data residency — corrected description

| Data flow | Location | Notes |
| --- | --- | --- |
| PostgreSQL primary database, Auth records, Storage origin objects, automated backups | **Paris (eu-west-3), France** | Primary residency commitment. |
| API/Edge Functions execution | Pinned to **eu-west-3** | Same region as the database. |
| Logs and telemetry of the Supabase platform | Supabase states logs are ingested and stored at **EU data centres**; support may access globally with logs. | Disclose. |
| Customer account information (Supabase billing/settings) | Processed by Supabase outside the region (controller: Supabase). | Disclose. |
| Storage content delivery | Global CDN; may cache outside the region. | Disclose. |
| Cloudflare R2 (optional, EU jurisdiction) | Objects stored and processed **in the EU**. | Only if you enable R2. |
| Cloudflare Stream | **Disabled.** If enabled later, Cloudflare's global network, no EU-jurisdiction option documented. | Awaiting assessment. |
| Gemini (Google) | **US processing**; paid tier: no training use; prompts retained up to 55 days for abuse monitoring. | Off by default; no identifiable data sent. |
| Sentry (existing org) | **US (Iowa)**. EU region available only by creating a new org. | See below. |
| Email provider | To be chosen; EU region recommended. | Not yet configured. |
| Web hosting and Android builds | Manus-hosted (US/EU depending on platform); no personal data except logs. | Disclose. |

**Paris is the primary region. It is not a guarantee that every operational, support, account or content-delivery flow stays in France.**

## 7. Sentry

Sentry documents an EU region (Frankfurt) and a US region (Iowa). The region is chosen when the organisation is created and cannot be changed. Your organisation `faithscroll` is in the **US region**. Some data is stored in the US regardless of the chosen region: user accounts, notification settings and 2FA, integration metadata, access tokens, organisation settings, teams and audit logs, cron check-ins, project metadata, DSNs, usage data, SSO metadata, uptime-check data, and anything shared in support tickets.

The Free plan availability of the EU region is **not stated** in Sentry's documentation; it could not be verified. **Recommendation:** you create a new organisation `faithscroll-eu` with EU data storage, then reconnect the Sentry connector so I can create the web, API and Android projects there. Until then, no Sentry events will be sent from production (staging only, with redaction). If you prefer to keep the US organisation, we document the US metadata above and rely on redaction and sampling.

## 8. Gemini

No prompt will contain a user ID, email, phone number, display name, profile information, viewing history or religious-profile data. Prompts are redacted for contact details and URLs before transmission. The assistant is disabled by default, and the kill switch is available to the Owner. Discovery results are limited to content that is public and permitted for the requesting viewer. No conversation is stored. **The assistant will not be enabled for Cameroon-resident users until the lawyer has reviewed the external-AI flow under Sections 32 and 48.**

## 9. Cloudflare R2 and Stream

**R2 (intended configuration, not enabled yet):** bucket `faithscroll-media-eu` created with **EU jurisdiction** (objects stored and processed in the EU; jurisdiction is fixed at creation). Access only through the jurisdiction endpoint `https://<account_id>.eu.r2.cloudflarestorage.com`, using a scoped Object Read & Write API token held only in Supabase Edge Function secrets. All objects private; the API issues short-lived signed URLs after permission checks. Lifecycle rules remove abandoned uploads and deleted media. Cloudflare signs a data-processing addendum; this is the Section 30 processor contract.

**Stream: disabled** (`media.video_provider = "original"`). It stays off until a written assessment of its global storage, processing, signed playback and retention behaviour is done and you approve it.

## 10. Open legal questions for the qualified lawyer

1. Does Section 48 permit *any* processing of religious-related data, or is an amendment or implementing instrument required first?
2. Can a Section 49 authorisation (or Section 48(2)-style route) authorise religious data, and what are the conditions?
3. What authorisation is required for a platform processing content created by approved Christian creators?
4. Can international transfer under Section 32 proceed before the Authority publishes SCCs? What interim safeguards are acceptable?
5. Is per-post anonymous view counting, aggregate analytics or non-personalised editorial ranking "processing of sensitive data" when it does not identify individuals?
6. Are moderation and strike records (not criminal sanctions) sensitive data under Section 5?
7. Is 18+ self-declaration sufficient, or are additional age-assurance measures required (Law 2023/009 on children online)?
8. Are there sector-specific or broadcast rules (Ministry of Posts and Telecommunications, ANTIC, censorship laws) that apply to Christian media distribution in Cameroon?
9. What must the processing register, DPIA and processor contracts contain to match the Authority's future *cahier des charges*?
10. Does the platform's recommendation system fall within "profiling" under Section 65 when the default is non-personalised?
