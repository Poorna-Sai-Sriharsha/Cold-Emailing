# The database and the founder-email approach

## How many, and where from

**148 startups, 292 founders.** Every record is in `data/startups.json` and is loadable by the app; nothing is generated on the fly.

Sourced by hand, from public material, in this order:

1. **Company websites** — `/about`, `/careers`, the footer. This gives the legal name, the domain, the city, the product in their own words, and often the founders.
2. **Public funding coverage** — funding announcements, Inc42/YourStory/ETtech stories, and the company's own blog. This gives stage, founding year and headcount band.
3. **Founder interviews and public LinkedIn profiles** — names, current titles, and enough about the company's technical bet to write one true "what stands out" line.
4. **Open-source and developer-facing artefacts** — repos, engineering blogs, conference talks — to fill the tech tags honestly (Juspay: Haskell, Rust; SigNoz: Go, ClickHouse).

No scraping. No logged-in sessions. No purchased lists. The dataset is small on purpose: a hundred records I can defend is worth more than ten thousand I cannot.

### How I chose the startups

The pool is defined by the user, not by "biggest Indian startups":

- **Indian HQ and Indian engineering.** A Bengaluru or Pune team that ships product, not a sales office.
- **A role a strong 22-year-old could actually get.** A 40-person Series A team hires juniors; a 12,000-person listed company mostly does not. `hiring` is a coarse flag (careers page had open roles when I curated the row) and 147 of 148 carry it, so it is deliberately only a 3-point tiebreaker in scoring — it can never make an unrelated founder look relevant.
- **Spread across the sectors a CS student actually picks from** — fintech, SaaS, devtools, AI/ML, health, space, EV, D2C, gaming, agritech — so filtering by interest produces a real list, not a reshuffle of ten companies.
- **Spread across stages** — seed to bootstrapped to listed — because "early-stage" and "profitable" are different bets and the ranker should let the user choose.
- **Cities beyond Bengaluru.** 60% Bengaluru, but Chennai, Pune, Hyderabad, Delhi NCR, Mumbai, Patna, Ahmedabad and Indore are present, because plenty of good teams are not in the one city everyone moves to.

Each record carries `about` (what they build), `hook` (the one thing that would make an engineer want to work there), `tags` (technologies, used for stack matching), `sector`, `city`, `stage`, `size`, `founded`, `hiring`, and the founders with their current titles.

What the dataset does **not** have is a verified `hiring` field per company — see the note above. It is the weakest column here, and the scoring treats it that way.

**Known weakness:** roles drift. Someone listed as CTO may have moved on. The dataset is stamped `verified: curated`, not `live`, and the app repeats that in the UI. Before a real send I would re-check the founder's LinkedIn and the company's team page — thirty seconds per name.

## How I would find founder emails

Four layers, cheapest first. The app implements the first three.

**1. Pattern generation (free).** From `name + company domain`, generate the conventions Indian companies actually use:

```
first@            harshil@razorpay.com
first.last@       harshil.mathur@razorpay.com
flast@            hmathur@razorpay.com
firstlast@        harshilmathur@razorpay.com
f.last@           h.mathur@razorpay.com
last@             mathur@razorpay.com
```

Ranked by observed frequency. Free, instant, and wrong maybe half the time on its own.

**2. Domain check (free).** `MX` lookup on the domain. If there are no MX records the domain cannot receive mail at all and every candidate is dead — this alone kills a surprising share of guesses. Implemented; returns the actual MX hosts.

**3. SMTP mailbox probe (free, needs a server).** Connect to the MX on port 25, `EHLO`, `MAIL FROM`, `RCPT TO:<candidate>`. A `250` means the mailbox exists, `550` means it does not. Two caveats, both surfaced in the UI rather than hidden:

- Residential ISPs and most clouds block outbound port 25. The app reports "port 25 blocked, run from a server or use a verifier" instead of pretending.
- Catch-all domains accept every address, which makes a `250` meaningless. The correct test is to probe a random address first; if that is accepted too, the domain is catch-all and the candidate is `risky`, not `verified`.

**4. Paid verification (the backstop).** For anything that survives, a bulk verifier gives a bounce-grade verdict. Then the *only* thing that truly proves an address is a send that does not bounce — so the first message to a new domain should be low volume and monitored.

### The sample I actually ran (14 founders, live)

`server/emailfind.ts` builds eight candidates per founder from the name plus the company domain (`first@`, `first.last@`, `f.last@`, `first_last@`, dash and joined variants), then verifies. I ran it on 5 December 2026 against the first founder of the first 14 startups in the dataset. No personal email addresses are reproduced here — only the domain and the verdict:

| Startup | Domain | MX hosts | Verdict |
|---|---|---|---|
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

**Result: 14 of 14 domains accept mail (MX resolves, 1–8 hosts, 0.04–3.1 s per lookup). That is 112 candidate addresses queued from 14 founders.**

The mailbox-level half of the check did not complete here, and the tool says so rather than guessing: from a residential connection outbound port 25 is blocked, so the SMTP probe returns `warn — probe blocked or timed out` and the address stays `mx-ok` (domain is real, mailbox is not proven). Running the same code on a VPS with port 25 open is the only change needed to turn those into `verified` / `does not exist` verdicts.

Cost of that run: **₹0** — public DNS, no API key, no quota. Total time: about ten seconds for fourteen founders.

### What it costs per 1,000 founders

| Step | Cost per address | Per 1,000 | Notes |
| --- | --- | --- | --- |
| Pattern generation | $0 | **$0** | This app |
| MX / DNS check | $0 | **$0** | Public DNS, no quota |
| SMTP RCPT probe | $0 | **$0** | Needs a VPS with port 25 open (~$5/mo flat) |
| Paid verifier | ~$0.0004 | **~$0.40** | Bulk verification pricing |
| Enrichment API (when patterns fail) | ~$0.01–0.02 | **$10–$20** | Apollo/Hunter-style lookup |
| Manual fallback | ~2 min each | **~33 hours** | Website, press kit, GitHub commits, podcast notes |

**Realistic blended cost: $1–$20 per 1,000 founders**, depending on how many need enrichment. If 70% resolve from patterns + MX + SMTP, 1,000 founders costs about $3–6 plus a few dollars of compute. The expensive failure mode is not verification, it is sending to an unverified list and burning the domain.

At the volumes this tool is designed for — 20 to 50 emails a day from one inbox — the infrastructure cost is a single $5 VPS and a domain. The constraint is deliverability, not compute.

### Deliverability, briefly

A verified address still lands in spam if the domain is cold. The non-negotiables: SPF, DKIM and DMARC configured; a separate domain for outreach, not your main one; volume that ramps over two to three weeks; plain text with at most one link; a real `List-Unsubscribe` header (the app adds one); and stop after two follow-ups. The tool enforces the soft cap and the delay between sends, and adds the unsubscribe header and footer to every message.
