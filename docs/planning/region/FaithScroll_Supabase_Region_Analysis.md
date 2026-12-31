# FaithScroll — Supabase Region Recommendation

*Prepared 28 December 2026. Supabase cannot move a project between regions later (it requires a project migration), so this decision is long-term.*

## Recommendation

**Create the FaithScroll Supabase project in West Europe (Paris), `eu-west-3`.**

Paris is the best measured match for FaithScroll's core market (Cameroon), it is inside the European Union (the strongest data-protection jurisdiction available to us, which matters a great deal under Cameroon's 2024 data protection law), it is the natural network hub for francophone Central and West Africa, and it costs the same as every other region. Frankfurt is a very close second and remains the fallback. London and Zurich are viable but carry specific legal drawbacks. There is no African region on Supabase at all, so "hosting in Cameroon" is not an option with this stack.

![Latency from Douala to candidate regions](/home/ubuntu/faithscroll_plan/region/latency_douala.png)

## 1. How the evidence was gathered

- **Latency:** real ping data from RIPE Atlas probe **7050 (Douala-IX, AS328913)**, the only publicly connected Cameroon probe. Seven-day medians (about 7,000 samples per target, December 2026) to RIPE Atlas anchors in each region. Where no anchor exists (London, US East), the figure comes from the corresponding root-server ping (a single-site server, so a good proxy).
- **Route:** an actual traceroute from Douala to Frankfurt and Amsterdam, showing the transit path out of Cameroon.
- **Market:** DataReportal *Digital 2027: Cameroon* (published November 2026), Internet Society Pulse, and UN diaspora figures.
- **Legal:** Cameroon Law No. 2024/017 of 23 December 2024, the African Union Malabo Convention status list (2 February 2026), DLA Piper's Cameroon guide (March 2026), and Supabase's data residency FAQ.
- **Providers:** Supabase regions, read replicas and Edge Functions regional documentation; Cloudflare R2 data location and Stream FAQ; Sentry region documentation.

### Measured results (median round-trip time from Douala)

| Destination | Region available on Supabase? | Median RTT |
| --- | --- | :-: |
| Madrid | No (reference) | 103 ms |
| **Paris** | **Yes (eu-west-3)** | **124–142 ms (3 anchors, median ≈128)** |
| Amsterdam | No (reference) | 125–133 ms |
| **Frankfurt** | Yes (eu-central-1) | 127–147 ms (median ≈131) |
| **London** | Yes (eu-west-2) | ≈134 ms (root-server ping only) |
| **Zurich** | Yes (eu-central-2) | 142 ms |
| US East | Yes (us-east-1) | ≈204 ms (root-server ping only) |
| Dubai | No (reference) | 217–228 ms |
| Johannesburg | No (reference) | 227–253 ms |
| **Mumbai** | Yes (ap-south-1) | 232–320 ms |
| **Singapore** | Yes (ap-southeast-1) | 263 ms |
| Nairobi | No (reference) | 292 ms |

Douala to the Lagos anchor is 20 ms and to the local Douala anchor 0.3 ms, confirming the probe is a valid Cameroonian vantage point.

**Route out of Cameroon (traceroute, December 2026):** Douala local hops (Camtel/Orange network, 196.49.x and 102.219.x) take 1–2 ms; the latency jumps to ≈96–135 ms at hop 5 (the submarine cable crossing), then runs over European transit networks to Amsterdam (≈133 ms) and via the Frankfurt Internet Exchange DE-CIX (≈147 ms). In other words, Cameroonian traffic reaches the internet's European backbone, not African clouds. Paris, Frankfurt and London are all within about 10 ms of each other for Cameroon; the Middle East, South Asia and South Africa are 1.7–2.5 times further.

## 2. Comparison across the criteria you listed

| Criterion | **Paris (eu-west-3)** | Frankfurt (eu-central-1) | London (eu-west-2) | Zurich (eu-central-2) | Ireland (eu-west-1) | Stockholm (eu-north-1) | Mumbai / Singapore | US East / São Paulo |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Cameroon latency | **≈128 ms (fastest measured Supabase region)** | ≈131 ms | ≈134 ms | 142 ms | Not measured; typically +10–20 ms vs London (estimate) | Not measured; farther (estimate 170–190 ms) | 232–320 / 263 ms | ≈204 ms / not measured |
| EU user latency | Very low | Very low | Low | Low | Low | Low | High | High |
| Francophone Africa / CEMAC fit | **Best (France-IX hub for francophone ISPs; French-speaking market)** | Good | Moderate | Good | Moderate | Moderate | Poor | Poor |
| Nigeria / Anglophone Cameroon fit | Good | Good | **Good** | Good | Good | Moderate | Poor | Poor |
| Legal jurisdiction | **EU / GDPR** | **EU / GDPR** | UK GDPR (outside EU) | Switzerland (outside EU; adequacy with EU) | **EU / GDPR** | **EU / GDPR** | India / Singapore | US (CLOUD Act) / Brazil (LGPD) |
| Cameroon 2024-law transfer case | Strong (EU SCC framework; Malabo/GDPR-style) | Strong | Weaker (UK adequacy for EU expires in 2031 unless renewed) | Weaker (adequacy relies on Swiss recognition) | Strong | Strong | Weak | Weakest |
| Cloudflare / GitHub / Sentry fit | All region-independent | Same | Same | Same | Same | Same | Same | Same |
| Backups / DR (Supabase Pro) | Same feature set everywhere | Same | Same | Same | Same | Same | Same | Same |
| Read-replica expansion | Add replicas later in any region | Same | Same | Same | Same | Same | Same | Same |
| Price | Same plan price (Supabase does not publish region-specific pricing) | Same | Same | Same | Same | Same | Same | Same |
| Ops timezone vs Cameroon (WAT, UTC+1) | **UTC+1 (same)** | UTC+1/+2 (same) | UTC | UTC+1 | UTC | UTC+1/+2 | Far ahead | Far behind |

## 3. Region-by-region assessment

**Paris (eu-west-3) — recommended.** Lowest measured latency from Cameroon among Supabase regions (≈128 ms median; two of three Paris anchors at 124–128 ms). Inside the EU. Paris is a principal peering hub for francophone West and Central African operators (France-IX), which matches Cameroon's francophone majority, France's status as the largest Cameroonian diaspora (≈128,000 born in Cameroon living in France, UN data mid-2024), and growth potential across CEMAC countries (Gabon, Congo, Chad, CAR, Equatorial Guinea) and francophone Europe. Same UTC+1 as Cameroon. *Disadvantages:* slightly less central than Frankfurt for Eastern Europe, Middle East and East Africa; Paris is not where Cameroonian subsea cables land (Lisbon, London and Brazil are), but the measured path is already the shortest.

**Frankfurt (eu-central-1) — strong fallback.** Essentially tied on latency (≈131 ms median). The DE-CIX exchange is the largest in the world and Frankfurt is the natural hub for Germany, Eastern Europe, the Middle East and East Africa. Germany has a mature privacy and security reputation. *Disadvantages:* comparatively better for markets FaithScroll is unlikely to prioritise first (Eastern Europe, Middle East); slightly slower measured route from Cameroon; the traceroute shows the Douala→Frankfurt path actually transits via UK/DE-CIX, adding a hop compared with Paris.

**London (eu-west-2).** ≈134 ms, good for the Anglophone North-West and South-West regions of Cameroon, Nigeria (Africa's largest internet market) and the UK diaspora. *Disadvantages:* outside the EU, so EU users' data in London is an international transfer requiring UK adequacy (EU adequacy for the UK currently runs until 27 December 2031 and could change), a weaker position under Cameroon's law, and it splits legal regimes (UK GDPR + EU GDPR) for no measured latency benefit.

**Zurich (eu-central-2).** 142 ms, excellent privacy reputation and Swiss neutrality. *Disadvantages:* outside the EU (Swiss adequacy with the EU depends on periodic renewals), a smaller availability zone footprint and less relevant market for FaithScroll. No advantage over Paris.

**Ireland, Stockholm.** Same EU legal benefits, but no measured advantage and farther from Cameroon. No reason to choose them.

**Mumbai, Singapore.** Latency 232–320 ms, nearly double Europe. Worth considering only if FaithScroll expands significantly into the Gulf, India or South-East Asia — and even then, a read replica plus Cloudflare's CDN for media is the better answer than moving the primary.

**US East (Virginia).** ≈204 ms (60% slower than Paris). US law (CLOUD Act) gives the least protection for Cameroonian and EU users; EU→US transfers require the Data Privacy Framework, which is politically fragile. Sentry (already in the US region) and Gemini (US) are unavoidable data flows we will disclose and minimise, but there is no reason to add the primary database to that list.

**São Paulo, Canada.** No relevance to the target markets.

**Africa.** Supabase has **no African region** (open feature request, April 2025). Johannesburg is ≈227–253 ms from Douala anyway, so even if it existed it would be worse than Paris for Cameroonian users. Nigeria/Gabon connectivity is excellent to Douala (20 ms) but Supabase offers nothing there.

## 4. Legal and data-protection analysis

1. **Cameroon Law No. 2024/017 (23 Dec 2024)** applies to data of people established, residing or in transit in Cameroon, regardless of where the company is. *(Corrected 28 Dec 2026 after reading the certified text; see the separate Legal Compliance Assessment.)*
   - **Section 48(1) prohibits processing data relating to religious opinions and activities** (among other categories), with **no consent exception in the section**. FaithScroll's core features (follows, likes, saves, watch history of Christian content, comments, AI conversations) generate this category of data. Consent alone does not resolve it.
   - **Section 5** also classifies **linguistic or regional origin** as sensitive — FaithScroll must not store UI language or region on accounts.
   - **Section 49 / 19:** processing requires prior authorisation of the Authority; the Authority is not yet established and the implementing decree is not adopted (DLA Piper, March 2026; Altiris, November 2026). **Section 73** gave 18 months from enactment to comply — the window ended **23 June 2026**.
   - **Section 32:** any transfer abroad needs prior authorisation and compliance with SCCs that the Authority has not yet published.
   - **Practical consequence:** region choice is not the legal gate. The platform runs under a **hard legal hold** (no production processing of real users' data) until a qualified Cameroonian lawyer clears the design and the required authorisations exist.
   - **EU hosting** remains the most defensible foreign destination (adequacy under GDPR, EU processor DPAs), but it does not itself satisfy Section 32.
2. **Malabo Convention (AU):** Cameroon **signed on 12 August 2021 but has not ratified** (AU status list, 2 Feb 2026). The national law is the binding instrument.
3. **EU GDPR / UK GDPR:** Hosting in an EU region keeps the core database, Auth records, storage objects and backups inside the EU (Supabase FAQ). This is not full residency: Supabase customer account/billing data, support access, platform telemetry, CDN delivery of stored content, Gemini (US, disabled by default), Cloudflare (R2 EU jurisdiction only once enabled; Stream disabled; DNS) and Sentry (EU region only if a new EU org is created) remain outside or partially outside France.
4. **Minors:** Section 9(3) makes consent of under-18s valid only with the support of father and mother or legal representative. **Recommended launch policy: 18+**, subject to legal advice (Law 2023/009 on children online also applies).

**Conclusion:** all non-African regions are "foreign" under Cameroon law, so legal factors favour an **EU member state** region. Among EU regions, Paris is the best latency and market fit.

## 5. Multimedia delivery (Cloudflare)

- **Cloudflare has a point of presence in Douala (code DLA / dla02).** Images, audio, posters and video segments served through Cloudflare R2 or Stream are cached in Douala and delivered at local speeds (tens of milliseconds), regardless of where the origin bucket sits. Media delivery is therefore **not** the reason to choose a region.
- What the region does affect: API calls, database queries, authentication, upload token issuance, analytics writes and any uncached first fetch (cache miss) of media. Cloudflare will fetch from origin on a miss; a Paris or Frankfurt origin serves Western Europe efficiently, and Cloudflare's Argo-style tiered caching mitigates this.
- **Cloudflare R2 EU jurisdiction:** when you enable R2, the intended bucket `faithscroll-media-eu` will use **EU jurisdiction** (objects stored and processed in the EU; jurisdiction fixed at creation), accessed only through the EU endpoint `https://<account_id>.eu.r2.cloudflarestorage.com` with private objects and short-lived signed URLs. This is documented now and enabled only after approval.
- **Cloudflare Stream has no EU-jurisdiction option.** Video stored in Stream is on Cloudflare's global network. This is a residual transfer to disclose; it is the main reason the Stream adapter is optional and owner-controlled.
- Cameroon's median fixed download speed is only **15.29 Mbps** (Ookla via DataReportal), with 92% of mobile connections on 3G/4G/5G. Data-saving defaults, poster-first loading, and capped video bitrates matter more than any few milliseconds of origin latency.

## 6. Reliability, backups, disaster recovery and expansion

- **Backups:** on the Pro plan ($25/mo, required before launch), daily backups are stored **in the same region** as the project; point-in-time recovery is a paid add-on. Backup encryption uses per-project keys in HSMs (Supabase FAQ).
- **Disaster recovery:** Supabase read replicas (Pro+) can be placed in other regions and used for redundancy, but I did not find a documented automatic cross-region failover, so the documented plan is restore-from-backup into a new project (RPO = up to 24 h on Pro without PITR; RTO = target 4–8 h, to be evidenced with a real restore test).
- **Expansion:** if North American or Gulf/South Asian demand grows, add a read replica (us-east-1, or ap-south-1 when Supabase offers Gulf users a closer region) and route read traffic with Supabase's geo-routing load balancer. Our Edge Functions can also be pinned per region. Media is already global through Cloudflare. This means the Paris primary does not lock FaithScroll's future.
- **Migration path:** Supabase documents project-to-project migration; all schema is in versioned SQL migrations in your GitHub, and media is exportable from R2/Supabase Storage, so the owner is not locked in.

## 7. Cost

Region choice does **not** change Supabase pricing (Free $0; Pro $25/month per project; compute add-ons and read replicas are priced by size, not location — Supabase does not publish region-specific pricing, so treat this as "no difference found" rather than "guaranteed"). R2 is priced by storage/operations regardless of jurisdiction. Stream is priced per stored and delivered minute. Sentry and Gemini are US-region services regardless.

## 8. What this recommendation means for the build

- Supabase project **`faithscroll-prod`** (and later a separate staging project) in **`eu-west-3` (Paris)**, organisation `Tenessine`.
- Edge Functions forced to `eu-west-3` (same region as the database) via the `x-region` header / client `region` option, so functions do not default to a location nearest the phone but far from the database.
- Cloudflare R2 bucket **EU jurisdiction** when enabled; Cloudflare CDN (Douala PoP) for all media.
- The privacy policy states: primary database, Auth, storage origin and backups in France (eu-west-3); and separately discloses Supabase support/account/telemetry processing, CDN delivery, Sentry, Gemini and Cloudflare as applicable. Paris is the primary region, not a guarantee that every operational flow stays in France.
- **Decisions for you (recommended defaults in brackets):**
  1. Sentry: your existing organisation `faithscroll` is in the **US region** and cannot be moved. [Recommended: create a new Sentry organisation in the **EU region** and use it for FaithScroll web, API and Android projects; alternative: keep the US org with strict PII redaction.]
  2. Gemini: **disabled by default**. If approved later: no user IDs, emails, phones, profile, history or religious-interest data; prompt redaction; no storage; kill switch. [Recommended: keep disabled until legal review.]
  3. Cloudflare Stream: **disabled** until assessed. [Recommended: stay on original-file delivery with Cloudflare caching for launch.]

## 9. Information I could not verify (do not treat as confirmed)

1. Whether Supabase compute capacity, performance or pricing differs between regions (not published).
2. London's Cameroon RTT is derived from a single London root-server ping (≈134 ms); no London RIPE anchor was available from this probe.
3. Ireland, Stockholm and São Paulo latencies are estimates only (no measurements taken from Cameroon).
4. Latency over MTN/Orange mobile networks in Cameroon — the probe sits at Douala-IX; mobile RTTs are typically 20–80 ms higher. Real-device tests (Phase E) will measure this.
5. Which Supabase edge location is chosen by default for Cameroonian visitors (unknown), which is why we pin `eu-west-3`.
6. Whether Supabase Storage's CDN has a Douala PoP (not verified); Cloudflare-hosted R2/Stream will.
7. Whether Sentry's EU region is available on the Free plan (not documented by Sentry).
7. Whether Supabase offers automatic cross-region failover today (not documented in the material reviewed).
8. Whether Sentry EU-region organisations are available on the Free plan.
9. The current status of the Cameroon Data Protection Authority (not yet established per 2026 sources), the pending decree, and whether any "adequate countries" list has been published.
10. Whether Cameroonian law will ever require local hosting (no such requirement in Law 2024/017 as summarised; decree could change this).
11. Cloudflare Stream's precise storage locations (global network; no jurisdiction option documented).
12. Long-term AWS/Supabase capacity guarantees for eu-west-3 (none published).
