# The database, and how founder emails are found

This is the supporting note for the assignment: what is in the database, where each field came from, what I could verify, what I could not, and what founder emails would cost to find at scale.

*Live app: https://founding-cold-outreach-for-indian-startups-4md98m.freebuff.site*
*Dataset: [`data/startups.json`](data/startups.json)*

---

## 1. What is in it

**148 Indian startups, 292 founders.** Every record is in `data/startups.json` and is loaded by the app at boot; nothing is generated on the fly and nothing is fetched while you use it.

Each company row carries:

| Field | Meaning |
| --- | --- |
| `name`, `domain`, `city`, `sector` | Identity and location |
| `stage`, `founded`, `size` | Funding stage, founding year, headcount band |
| `hiring` | Whether the careers page had open roles when the row was curated |
| `tags` | Technologies, used for stack matching only |
| `about` | What the company builds, in one or two sentences |
| `hook` | The one thing that would make an engineer want to work there |
| `people` | Founders with their current role, and a quoted sentence where one exists |
| `source` | The URL, HTTP status, page title and fetch timestamp of the page checked |
| `teamPage` | The team or about page read for founder details, with its status and date |

Emails are deliberately **not** stored. See section 3.

---

## 2. Where it came from

Sourced by hand, from public material, in this order:

1. **The company's own website** — home page, `/about`, `/team`, `/careers`, footer. This gives the domain, city, the product in their own words, and usually the founders and their titles.
2. **Public funding coverage** — funding announcements, Inc42, YourStory, ETtech, and the company's own blog. This gives stage, founding year and headcount band.
3. **Founder interviews and public profiles** — names, current titles, and enough about the company's technical bet to write one true "what stands out" line.
4. **Developer-facing artefacts** — public repositories, engineering blogs, conference talks — to fill the technology tags honestly. Juspay really does use Haskell; SigNoz really does run on Go and ClickHouse.

No scraping behind a login, no purchased lists, no data broker. The dataset is small on purpose: a hundred and fifty records I can defend are worth more than ten thousand I cannot.

### How the startups were chosen

The pool is defined by the person the tool is for, not by "the biggest Indian startups":

- **Indian headquarters and Indian engineering.** A team that ships product from Bengaluru or Pune, not a sales office.
- **A role a strong 22-year-old could plausibly get.** A forty-person Series A team hires juniors; a twelve-thousand-person listed company mostly does not. `hiring` is coarse — it only records that the careers page had open roles when the row was curated — and 147 of 148 rows carry it, which is exactly why it is a three-point tiebreaker in scoring and can never make an unrelated founder look relevant.
- **Sector spread across what a CS student actually picks from** — fintech, SaaS, developer tools, AI and ML, health, space, EV, D2C, gaming, agritech, climate, web3 — so filtering by interest returns a real list rather than a reshuffle of the same ten companies.
- **Stage spread from seed to bootstrapped to listed**, because "early-stage" and "profitable" are different bets and the user should be able to choose.
- **Cities beyond Bengaluru.** About sixty per cent is Bengaluru, but Chennai, Pune, Hyderabad, Delhi NCR, Mumbai, Patna, Ahmedabad and Indore are all present.

The weakest column is `hiring`, and the score treats it that way.

---

## 3. What was actually verified

A curated dataset has a credibility problem: every row looks equally certain, and it is not. So every row was treated as a claim and checked by a script. Two scripts do this, and both re-write the JSON in place so the evidence travels with the data.

### Company pages — `scripts/enrich.ts`

Fetches each domain's home page and records the URL that answered, the page title, the HTTP status and the timestamp.

| Result | Rows |
| --- | --- |
| HTTP 200 with a readable page | **132** |
| HTTP 202 with a bot-challenge page (no usable content) | 1 |
| HTTP 403 — bot protection | 9 |
| HTTP 429 — rate limited | 1 |
| HTTP 404 — page missing | 1 |
| HTTP 406 — refused by content negotiation | 1 |
| No response (DNS or connection failure) | 3 |
| **Total** | **148** |

So **132 of 148 rows carry a live, readable source page with a status and a date.** The other sixteen are not silently dropped: the row keeps its URL and the failed status, the app says "no source fetched", and the list is below.

### Founders — `scripts/enrich-founders.ts`

Looks for the company's team or about page, reads it, and when the page introduces a founder in a sentence, stores that sentence **verbatim** with the page it came from.

| Result | Count |
| --- | --- |
| Company pages with a readable team/about page | **26** |
| Founders with a sentence quoted from their own company's page | **48 of 292** |

The remaining 244 founders do not have a quoted biography, because their company does not publish one that can be read. Their profile omits the row. I did not write a plausible "previously at Google, IIT Bombay" for them: a fabricated line is the most damaging thing a tool like this can put in front of a stranger, and it is what makes cold-email tools untrustworthy.

Every profile card ends with a footer that names the page checked and the date, or says plainly that nothing answered.

### The sixteen rows without a readable company page

| Company | Domain | Status | Why |
| --- | --- | --- | --- |
| PolicyBazaar | policybazaar.com | 403 | Bot protection |
| DevRev | devrev.ai | 429 | Rate limited |
| Whatfix | whatfix.com | 403 | Bot protection |
| MoEngage | moengage.com | 403 | Bot protection |
| Keka | keka.com | 403 | Bot protection |
| Meesho | meesho.com | 403 | Bot protection |
| BigBasket | bigbasket.com | 403 | Bot protection |
| Nykaa | nykaa.com | 403 | Bot protection |
| OfBusiness | ofbusiness.com | 406 | Refused content negotiation |
| ElasticRun | elasticrun.in | 404 | Page missing |
| BluSmart | blusmart.in | 403 | Bot protection |
| Yulu | yulu.bike | no response | DNS or connection failure |
| Dream11 | dream11.com | 403 | Bot protection |
| Eternal (Zomato) | zomato.com | no response | DNS or connection failure |
| Bira 91 | bira91.com | no response | DNS or connection failure |
| Zepto | zepto.com | 202 | Bot-challenge page |

These rows keep the facts curated by hand and carry an explicit note. I could have routed around several of them with a headless browser; I chose not to, because a dataset that quietly changes technique per row is harder to trust than one that records the failure.

### Reproducing it

```bash
bun run scripts/enrich.ts            # re-check company pages, write source + status
bun run scripts/enrich-founders.ts   # read team pages, attach quoted sentences
```

Both are idempotent and both are silent about credentials because there are none. The report from the last run is written to `data/enrich-report.json`.

**Known weakness, stated in the product:** roles drift. Someone listed as CTO may have moved on since the row was checked. The UI stamps every source with its date, and before a real send I would re-check the founder's current title on the team page — thirty seconds per name, and worth it.

---

## 4. How founder emails are found

Five layers, cheapest first. Everything except the paid verifier runs live.

**0. The Discover pass (free, built).** Before guessing anything, read what the company already publishes. For every company the app fetches nine pages — home, `/contact`, `/contact-us`, `/about`, `/team`, `/privacy`, `/privacy-policy`, `/press` and `/.well-known/security.txt` — and then the author field of commits in the public GitHub org the site links to. Addresses come out of `mailto:` links and page text; every one keeps the exact URL it was read from. A founder is credited with an address only when the name lines up: in the local part, in the text next to the address, or as the commit author. Team inboxes (`hello@`, `grievance@`, `compliance@`) are marked as such and never attached to a person.

### The discovery run — all 148 startups, live

On 6 December 2026, `bun run scripts/discover.ts` ran the pass over the whole dataset. No personal addresses are reproduced in this document; the app shows each one with its source URL.

| Measure | Result |
| --- | --- |
| Startups scanned | **148** |
| Pages requested | **1,332** (9 per company) |
| Pages answered (2xx) | **557** |
| Pages unreachable (timeout / DNS) | **42** |
| Pages blocked or absent (403 / 404 / 429 / 5xx) | **733** |
| Distinct addresses found | **403** |
| Person-like addresses | **240** |
| Team inboxes | **163** |
| Startups with at least one address | **100 of 148 (68%)** |
| GitHub orgs discovered | **21** |
| Commits read (API + `.patch`) | **231** |
| Addresses from commit authors | **73** |
| **Founders name-matched** | **2 of 292** |
| Wall time | **169 s** |
| Cost | **₹0** |

Where the addresses came from: contact 109, home page 109, privacy policy 88, GitHub 73, about 10, press 8, security.txt 5, team 1.

**None of those addresses are in the repository: the committed dataset stores companies, founders, domains and source URLs, and the pass writes addresses to the gitignored `data/startups.local.json` (locally) or the private D1 database (hosted). The numbers below are reproducible; the addresses are not published.

**The honest headline: 403 addresses, 2 founders.**** Two thirds of these companies do publish a contactable address, but it is a support desk or a grievance officer named under a privacy policy — not the founder. Exactly two founders had a personal address discoverable this way (both from GitHub commit author fields, both on gmail). That is the real shape of the problem: the address you want is almost never the one that is published. It is the reason the pattern + MX path below still exists, and the reason the UI shows found addresses and generated candidates side by side instead of hiding one behind the other.

Two details worth recording. Zerodha, Eternal (Zomato), Digantara and Bira 91 answer no page to an automated fetch at all — 0 of 9 — and the report says so rather than showing an empty success. And GitHub's unauthenticated API allows 60 requests an hour, which one full run exhausts; the pass therefore reads commit `.patch` files (served by github.com, no quota) and uses `?until=<founding year>` to look at the commits founders actually wrote, which are years old and invisible in the latest-commits feed. That fallback produced both of the founder matches.

**1. Pattern generation (free).** From `name + company domain`, generate the conventions Indian companies actually use:

```
first@            first@acme.in
first.last@       first.last@acme.in
flast@            flast@acme.in
firstlast@        firstlast@acme.in
f.last@           f.last@acme.in
first_last@       first_last@acme.in
first-last@       first-last@acme.in
last@             last@acme.in
```

The real candidates are only ever produced at runtime, from a founder's own name and their company's domain. This document and the repository use a placeholder domain; no address belonging to a person appears in either.

Eight candidates per founder, ranked by observed frequency. Free, instant, and wrong maybe half the time on its own — which is why every candidate is labelled "pattern guess, not verified" until a check runs.

**2. Domain check (free).** An MX lookup on the domain. No MX records means the domain cannot receive mail at all and every candidate is dead. This alone kills a surprising share of guesses. The app returns the actual mail hosts, not just a boolean. The hosted build uses DNS-over-HTTPS because Workers have no DNS module; the local build uses the system resolver. Same records.

**3. SMTP mailbox probe (free, needs a server).** Connect to the mail host on port 25, `EHLO`, `MAIL FROM`, `RCPT TO:<candidate>`. A 250 means the mailbox exists; a 550 means it does not. Two caveats are shown in the UI rather than hidden:

- Residential connections and most clouds block outbound port 25. The probe reports "port 25 blocked, run this from a server or use a verifier" instead of guessing.
- Catch-all domains accept every address, which makes a 250 meaningless. The correct test is to probe a random address first; if that is accepted too, the domain is catch-all and the candidate is `risky`, not `verified`.

**4. Paid verification (the backstop).** For anything that survives, a bulk verifier gives a bounce-grade verdict at about $0.0004 an address. The only definitive proof of an address is a send that does not bounce, so the first message to a new domain should be low volume and monitored.

### The MX sample I actually ran (14 domains, live)

On 5 December 2026 I ran the checker against the first founder of the first fourteen startups in the dataset. Eight candidates each, so 112 generated addresses, checked against fourteen domains. No personal addresses are reproduced here — only the domain and the verdict.

| Startup | Domain | MX hosts | Verdict |
| --- | --- | --- | --- |
| Zerodha | zerodha.com | 5 | mx-ok |
| Razorpay | razorpay.com | 5 | mx-ok |
| CRED | cred.club | 1 | mx-ok |
| Groww | groww.in | 6 | mx-ok |
| Slice | sliceit.com | 1 | mx-ok |
| Jupiter | jupiter.money | 1 | mx-ok |
| smallcase | smallcase.com | 5 | mx-ok |
| Juspay | juspay.in | 5 | mx-ok |
| Cashfree | cashfree.com | 6 | mx-ok |
| Open | open.money | 3 | mx-ok |
| FamPay | fampay.in | 5 | mx-ok |
| Jar | myjar.app | 5 | mx-ok |
| Navi | navi.com | 8 | mx-ok |
| Zeta | zeta.tech | 1 | mx-ok |

**14 of 14 domains accept mail** (1–8 mail hosts, 0.04–3.1 s per lookup): **112 candidate addresses from 14 founders**, in about ten seconds, for ₹0.

The mailbox half did not complete here, and the tool says so rather than pretending: from a home connection outbound port 25 is blocked, so the probe returns `warn — probe blocked or timed out` and each address stays `mx-ok` — domain real, mailbox unproven. Running the same code on a $5 VPS with port 25 open is the only change needed to turn those into `verified` / `does not exist` verdicts.

### What it costs per 1,000 founders

| Step | Cost per address | Per 1,000 | Notes |
| --- | --- | --- | --- |
| Discover pass (148 startups in 169 s) | $0 | **$0** | This app, no key, no quota |
| Pattern generation | $0 | **$0** | This app |
| MX / DNS check | $0 | **$0** | Public DNS, no quota |
| SMTP RCPT probe | $0 | **$0** | Needs a VPS with port 25 open (~$5/mo flat) |
| Paid verifier | ~$0.0004 | **~$0.40** | Bulk verification pricing |
| Enrichment API (when patterns fail) | ~$0.01–0.02 | **$10–$20** | Apollo/Hunter-style lookup |
| Manual fallback | ~2 min each | **~33 hours** | Website, press kit, GitHub commits, podcast notes |

**Realistic blended cost: $1–$20 per 1,000 founders**, depending on how many need enrichment. If 70% resolve from patterns + MX + SMTP, 1,000 founders costs about $3–6 plus a few dollars of compute. The expensive failure mode is not verification — it is sending to an unverified list and burning the domain.

At the volume this tool is designed for — 20 to 50 emails a day from one inbox — the infrastructure is a single $5 VPS and a domain. The constraint is deliverability, not compute.

### Deliverability, briefly

A verified address still lands in spam if the domain is cold. The non-negotiables: SPF, DKIM and DMARC configured; a separate domain for outreach, never the main one; volume that ramps over two to three weeks; plain text with at most one link; a real `List-Unsubscribe` header, which the app adds; and stopping after two follow-ups. The tool enforces a soft daily cap, a delay between sends and the unsubscribe link, but it does not touch your DNS records and says nothing about your domain reputation — that is a deployment task.

---

## 5. Where the data lives, and the one difference when hosted

**Locally**, the JSON is loaded into SQLite on first boot (`data/app.db`) with the provenance fields alongside the curated ones. That is the build that can send real mail.

**Hosted**, the same seed runs against Cloudflare D1, so the deployed app and the local app show identical records, reasons and profile cards. The only difference is delivery: Workers have no mail socket, so a hosted send is captured to an `outbox` table and offered as a downloadable `.eml` instead of being delivered. Drafts, tracking, opens, clicks, unsubscribes and CSV export all behave the same, which is why the same 31-check API suite passes against both.

Resetting a hosted workspace clears the per-user tables and re-seeds the dataset; the provenance columns are re-seeded with it, so the source URLs and founder quotes survive a reset.

---

*Live app: https://founding-cold-outreach-for-indian-startups-4md98m.freebuff.site*
*Source: https://github.com/Poorna-Sai-Sriharsha/Cold-Emailing*
