# Founding — methodology

*My submission for the Proofr full-stack internship assignment: build a cold-emailing tool, using Mapped as the reference. This document follows the requested headings.*

---

## Approach: the problem as I understood it

Mapped solves a narrow, painful problem well. A student wants a coffee chat with a banker. Finding the right banker means reading hundreds of profiles; writing to each one well means finding something genuinely shared. Most students run out of time and send a few careful emails, or a lot of generic ones.

The mechanics underneath are four steps: **a profile → a ranked list with reasons → a personalised draft → a review-and-send loop with tracking.** The brief moves the domain from investment banking to Indian startups, and adds the requirement that I build the database myself.

So the real problem is not "send email". It is **producing an email that is both personal and true, at a volume a human can still review.** Anybody can merge `{firstName}` into a template. The hard parts are:

1. Where does the *reason* come from, and is it real?
2. How do you keep the personal sentence from becoming AI slop?
3. How do you let someone send 40 emails without sending 40 mistakes?

Everything I built is an answer to one of those three.

### From a minimal brief to a product

I did not start with screens. I started with the constraint that decided the architecture: **no API keys.** That rules out hosted LLM APIs and hosted email-verification APIs, which rules out a serverless platform that cannot hold a socket or a file. So: one long-running process, a local database, a local model, and SMTP I control. Everything else follows.

Then I signed up to Mapped and clicked through it. The flow I copied is the flow: profile → ranked people → person view → review → track. The flow I deliberately changed: **reasons are shown, not implied.** Mapped tells you which banker to email; I wanted the score to be inspectable, because a ranker you cannot audit is a black box you either trust completely or ignore.

Then I built the four screens against a fixed sample profile, and only then built the CV upload — because the matching quality is the product, and the upload is the convenience.

**What is in the shipped build:** an account (sign up or sign in, PBKDF2 password, HttpOnly session), CV or manual profile, a ranked founder list with reasons, a per-founder profile view, drafts reviewed and edited one at a time, sending with a delay and a test guardrail, tracking, plus three things a cold-email tool needs to be usable in practice — CSV import for your own leads, a campaign that owns its template, and one scheduled follow-up with a “follow-ups due” queue.

**What I cut, on purpose:** timezone-aware send windows and a background scheduler, IMAP reply sync, mailbox rotation, and multi-step drip sequences beyond the single follow-up. Each is a real feature of a production cold-email tool; none of them is what the brief is testing. See *Limitations*.

---

## Data sourcing

**148 startups, 292 founders**, curated by hand into `data/startups.json`.

Sources, in order of use: company websites (`/about`, `/careers`, footer) for domain, city, product and founders; public funding coverage for stage, founding year and headcount; founder interviews and public LinkedIn profiles for current names and titles; engineering blogs and open-source repos for the technology tags. No scraping, no logged-in sessions, no purchased lists.

Selection was driven by the person the tool is for, not by "largest Indian startups":

- Indian HQ with real engineering, not a sales office.
- A role a strong 22-year-old could plausibly get. `hiring` is a coarse flag (careers page had open roles when curated) and 147 of 148 rows carry it, so it is a 3-point tiebreaker only — never the reason a founder appears.
- Sector spread across what a CS student actually picks: fintech, SaaS, devtools, AI/ML, health, space, EV, D2C, gaming, agritech, climate, web3.
- Stage spread from seed to bootstrapped to listed.
- Cities beyond Bengaluru: Chennai, Pune, Hyderabad, Delhi NCR, Mumbai, Patna, Ahmedabad, Indore.

Each record has `about` (what they build), `hook` (what would make an engineer want to work there), `tags` (technologies, used for stack matching), plus sector, city, stage, size, founding year and the founders with titles.

**The honest weakness:** people change jobs. The dataset is stamped *curated*, not *live*, and the UI says so. Before any real send I would re-check the founder's current title. That is thirty seconds per name, and I would rather say it than hide it.

How I would scale the sourcing without breaking the rules: public startup directories (Startup India registry, YC's India companies, Inc42 and YourStory archives), MCA filings for incorporation and directors, and company career pages for live roles — all of it read by a human-reviewed pipeline, not a scraper. The bottleneck should be review, not collection.

---

## Email-finding method

Four layers, cheapest first. The app implements the first three, live.

**1. Pattern generation (free).** From name + domain, generate the conventions Indian companies use: `first@`, `first.last@`, `flast@`, `firstlast@`, `f.last@`, `last@`, ranked by frequency.

**2. Domain check (free).** An MX lookup. No MX means the domain cannot receive mail and every candidate is dead. Returns the actual MX hosts.

**3. SMTP mailbox probe (free, needs a server).** Connect to the MX on port 25, `EHLO`, `MAIL FROM`, `RCPT TO:<candidate>`. `250` = mailbox exists, `550` = it does not. Two caveats, shown in the UI rather than hidden: residential ISPs and most clouds block outbound port 25 (the app says so instead of pretending), and catch-all domains accept everything (probe a random address first; if that is accepted too, the candidate is `risky`, not verified).

**4. Paid verification.** A bounce-grade verdict from a bulk verifier for anything that survives. The only definitive proof of an address is a send that does not bounce.

### Cost per 1,000 founders

| Step | Per 1,000 | Note |
| --- | --- | --- |
| Pattern generation | **$0** | in this app |
| MX / DNS check | **$0** | public DNS |
| SMTP RCPT probe | **$0** | a $5/mo VPS with port 25 open |
| Paid verifier | **~$0.40** | bulk pricing, ~$0.0004 each |
| Enrichment API when patterns fail | **$10–$20** | ~$0.01–0.02 each |
| Manual fallback | **~33 hours** | ~2 min each: site, press kit, GitHub, podcasts |

**Blended: about $1–$20 per 1,000.** If 70% resolve from patterns + MX + SMTP, 1,000 founders costs roughly $3–6 plus a few dollars of compute. The expensive failure is not verification, it is sending to an unverified list and burning the domain.

Email is deliberately **not stored as a fact** in the dataset. The app generates candidates, checks them on demand, and labels every one "pattern guess — not verified" until a check runs. I would rather ship a tool that admits it does not know than one that quietly guesses.

---

## Matching and personalisation

### Matching

Seven signals, each with a weight and a reason sentence, computed from facts on both sides:

| Signal | Weight | Example reason |
| --- | --- | --- |
| Sector you want vs. sector they are in | 28 | "Fintech is on your list — Zerodha is a fintech company" |
| Same city | 22 | "Also in Bengaluru — no move required for a coffee" |
| Stack overlap (your skills ∩ their tech tags) | 7 each, max 21 | "3 shared technologies: TypeScript, React, Node.js" |
| Interests found in what they build | 5 each, max 12 | "You follow payments and dev tools" |
| Industry adjacency with your CV | 10 | "You've worked with Zoho" |
| Stage fits your range | 8 | "Stage fits what you asked for" |
| Openly hiring | 3 | "Open to hiring" — added only when another reason already exists |

Scores are capped at 100. **If nothing connects, the score is 0 and the founder is ranked last with the reason "few things in common."** That is a feature: a ranking that cannot say "no match" is not a ranking.

Deliberate omission: I do not claim shared schools or mutual connections for founders, because I could not verify them per person. A fabricated "we both went to IIT Bombay" is worse than no line at all. When I add verified alumni data, it becomes the highest-weighted signal — for this product it is the single strongest reason a cold email gets answered.

### Personalisation

Two parts, and only one of them is generated.

**The fixed part** is a short template the user can read and edit: greeting, the one grounded line, one line about who you are, one small ask, a signature. Most of the email never changes. That is what keeps it true.

**The generated part** is one opening sentence. Its inputs are limited to the facts the ranker already chose — the sector, the city, the overlapping stack, the interest — plus the startup's `about` and `hook`. Three guardrails:

- **The model is optional.** Ollama with `qwen2.5:7b-instruct` (or any OpenAI-compatible server) writes the sentence. If it is offline, a deterministic sentence is composed from the same facts, so the product never blocks on a model.
- **The output is validated.** Under 45 words, no banned phrases ("hope this finds you well", "I came across", "impressive"), and it must actually mention the company. Anything else is discarded silently and the grounded fallback is used.
- **The UI shows the evidence.** Every draft lists which facts it was built on, and every founder shows the point breakdown behind their score. A reviewer can check the sentence against the facts in two seconds.

That last point is the whole idea. Mapped's insight is that the AI should write *one sentence that points to something real*, not the whole email. I made that constraint visible instead of trusting it.

---

## Tools and AI used

- **Claude (via an agentic coding tool) for the build.** I wrote the product decisions, the scoring model, the dataset schema and the guardrails; the agent wrote the bulk of the implementation, and I reviewed and corrected it — including four real bugs found by typechecking and one runtime failure (a regex built from the string `c++`) found by an end-to-end smoke test.
- **Ollama + qwen2.5:7b-instruct** for the optional opening sentence. Free, local, open weights, no key, no data leaving the machine. 3B models work too but write flatter sentences.
- **No hosted model API anywhere.** That was the constraint and it shaped the architecture.
- **Free tooling only**: Bun, Hono, SQLite (via `bun:sqlite`), React, Vite, Tailwind, nodemailer, `unpdf` and `mammoth` for CV text extraction. No paid services, no accounts, no keys.
- **Public DNS** for MX lookups; raw sockets for the SMTP probe.

The interesting engineering is not the model call. It is the fact that the app works *without* the model — the model improves the sentence, it does not carry the product.

---

## Tech stack and architecture

```
React + Vite + Tailwind  ──fetch──▶  Hono on Bun
                                        ├── match.ts      score + reasons
                                        ├── compose.ts    template, opener, model, checks
                                        ├── emailfind.ts  patterns, MX, SMTP RCPT
                                        ├── mailer.ts     nodemailer | capture + tracking
                                        └── extract.ts    CV text → facts
                                              │
                                        SQLite (data/app.db)
                                        data/startups.json
```

**Bun** because it is one runtime for the server, the SQLite driver and the test scripts, starts in milliseconds, and ships a bundler — which kept the dependency count small, and small mattered because the whole point was to run with no accounts.

**SQLite** because the state is a single user's outreach history. A file that can be copied, inspected and deleted is the right database for this. No migrations framework: the schema is created on boot.

**Hono** because it is a tiny router that runs the same on Bun and on Workers, so if this ever needs to be hosted the API does not have to be rewritten.

**React + Vite + Tailwind** because the review screen is the product and it needs to be fast to iterate on. No component library: the UI is a handful of primitives, which kept the bundle at 68 kB gzipped.

**One process, no queue, no cloud.** The sending loop sleeps between messages in the request, capped at ten seconds so a batch cannot hang a request. At real volume that becomes a queue and a worker — see *Beyond*.

**Storage of secrets:** SMTP credentials live in the local SQLite file, never in the repository, never in a client bundle. The API never returns the password (it returns a sentinel), and the app ships with `.env.example` and a `.gitignore` that excludes both the database and `.env`.

---

## Costs

**To run this as built: $0.** Local model, local database, no services. The only cost is the machine.

**To run it as a real tool for one person:**

| Item | Monthly |
| --- | --- |
| 1 vCPU / 1 GB VPS (Fly, Hetzner, Railway) | $5–10 |
| Domain + a second outreach domain | ~$2 |
| Google Workspace or Zoho Mail for the sending inbox | $0–6 |
| Email verification, ~2,000 addresses/month | ~$1 |
| Model | $0 (local) or ~$2–5 (a small hosted open model) |
| **Total** | **≈ $8–25/month** |

**At scale (10,000 emails/month, 5 inboxes):** sending $0–30, verification ~$5, compute ~$20–40 for a small VM plus storage, model $10–50 if hosted. Roughly **$60–150/month**, dominated by inboxes and deliverability infrastructure, not by AI. That is worth stating plainly: for this product class, the model is the cheapest part.

The genuinely expensive resource is **human review time** — about fifteen seconds per email. That is the constraint I would design around next, not compute.

---

## Limitations and trade-offs

**What does not work yet**

- **No reply detection.** Replies are marked by hand. IMAP sync is the obvious next step; I did not build it because a half-working inbox sync is worse than an honest manual button.
- **One sending identity.** No mailbox rotation, no warmup automation, no per-domain throttling.
- **No scheduling.** No send windows, no timezones, no follow-up sequences. It sends one email, now.
- **The dataset is static and curated.** 148 startups, not 20,000 profiles. It is a sample I can defend, not a directory.
- **Open tracking is weak.** A pixel, so Apple Mail blocks most of it. Clicks and replies are the real signals.
- **One account per install.** The account gates the workspace, but there is no team model and no per-user partitioning of leads or sends. A hosted multi-tenant version needs that partitioning plus a queue per inbox.
- **One follow-up, not a drip.** A campaign carries a single follow-up after N days. There is no multi-step sequence editor, and nothing sends on a timer — the due list is explicit and you press send. I preferred a visible queue over a silent scheduler I could not fully test in the time available.

**Trade-offs I made and would defend**

- **Fewer records, better records.** A hundred startups I can explain beats ten thousand scraped rows I cannot. The brief said a working approach on a real sample matters more than a big database.
- **Deterministic fallback over model dependency.** The app must work on a laptop with no network. That constraint cost some sentence variety and bought reliability, which matters more when the output is going to a stranger's inbox.
- **A guardrail that blocks sends.** Default-on test-inbox redirection is friction. It is also the only reason this tool is safe to demo, and the brief explicitly said not to email real founders.
- **Manual reasons over inferred ones.** I refused to claim shared schools or mutual connections I could not verify. It makes some reasons blander; it makes none of them false.
- **No component library.** More code to write, a 68 kB bundle and full control of the visual language.

---

## Beyond the product

**If I owned this, the next four things, in order:**

0. **Turn the one follow-up into a real sequence.** The data model already has `step`, a campaign template and a due queue; the missing piece is a scheduler and per-step timing.

1. **Verified alumni and mutual connections.** The strongest reason a cold email gets answered is a real shared history. Public alumni directories plus company team pages make this tractable, and it turns a good opener into a great one.
2. **Reply-aware sequences.** First email, one follow-up at day 3, one last touch at day 7, stop on reply. This is where the tool stops being a drafter and becomes an outreach system — and where reply detection stops being optional.
3. **Deliverability as a first-class feature.** Domain warmup, SPF/DKIM/DMARC checks against live DNS with a plain-English verdict, bounce handling, and a per-domain reputation view. Cold email tools die on deliverability, and every one of them treats it as a settings page.
4. **A "what they're working on" feed per founder.** Pull their public writing, releases and job posts so the reason is current, not a static field from a JSON file. The matching engine already has the shape for it: a new signal type, a new weight, a new reason sentence.

**How I would engineer it to scale:** move sending into a queue with a worker per inbox, keep SQLite for local dev and Postgres for the hosted version, store events append-only so attribution survives, and put the model behind a small inference service so swapping qwen for something better in six months is a config change. The important part is that the *matching and grounding logic is already pure functions over data* — they do not care whether the data comes from a JSON file or a warehouse.

**How I would shape the product:** Mapped is a tool for one moment — recruiting season. The durable version is a **career relationship layer**: it remembers who you spoke to, when, and what came of it, and it resurfaces the right person when you are ready to move again. The outreach email is the beginning of a relationship that most tools throw away the moment it is sent. The asset is the graph of people you have actually met, not the emails you sent.

**What I would measure:** replies per 100 sends, and time from profile to first send. Not emails sent. Volume is the vanity metric in this category; the reason someone writes back is the only thing that matters.

---

*Source: `github.com/<you>/founding` · Run with `bun install && bun run dev` · No keys required.*
