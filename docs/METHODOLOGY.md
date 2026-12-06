# Founding — a cold-emailing tool for Indian startups

**Proofr full-stack internship assignment · methodology and build notes**

Live app: https://founding-cold-outreach-for-indian-startups-4md98m.freebuff.site
Source: https://github.com/Poorna-Sai-Sriharsha/Cold-Emailing

---

## Approach

### The problem underneath the brief

Mapped solves a narrow problem well: a student wants a coffee chat with an investment banker, and finding the right banker plus writing something genuinely shared takes hours. Mapped turns that into a few minutes. The mechanics are four steps — a profile goes in, a ranked list of people with reasons comes out, a personalised draft is written, and a review-and-send loop tracks what happened.

The brief moves that from investment banking to Indian startups and adds the harder requirement: build the database yourself.

So the problem I actually had to solve was not "send email". It was **producing an email that is both personal and true, at a volume one person can still review.** Anyone can merge a first name into a template. The three hard parts are:

1. Where does the *reason* for contacting this specific person come from, and is it real?
2. How do you keep the personal sentence from turning into generic AI text?
3. How do you let someone send forty emails without sending forty mistakes?

Every design decision in the build answers one of those three questions.

### The constraint that decided the architecture

The brief said no API keys, open-source models or free tools only, and never put keys in the repository. That single line rules out hosted LLM APIs, hosted email-verification APIs, and any platform where two people share an account. It also, less obviously, ruled out a purely serverless first design: sending mail and probing a mailbox both need a socket, and a file-backed database needs a filesystem.

I resolved it by building one codebase with two runtimes. The local build is a long-running Bun process with SQLite and a real SMTP client — the version that can send mail for real from a machine you control. The hosted build is the same API on Cloudflare Workers with D1, so there is a public link anyone can open, and sending there is captured rather than delivered because Workers cannot open a mail socket. I would rather ship both and explain the difference than pretend one of them does everything.

### How I worked

I started from the flow, not the screens. I signed up to Mapped, clicked through it, and wrote down the five transitions: background, ranked people, person view, review and send, track. Those five became the five screens, and each one is a real transition rather than a menu item — the profile view is what the ranker produced for that person, the draft is written from that profile plus the founder's record, and the contact row is created by the send.

Then I built the ranker against a fixed sample profile, because matching quality is the product and the CV upload is the convenience. The upload came afterwards. The last thing I built was the part that makes the output defensible: every founder record had to carry the URL, HTTP status and date of the page it was checked against, and every founder card had to say plainly what it knew and what it did not.

**What is in the shipped build:** an account with a hashed password and an HttpOnly session; a profile from CV upload or typing; 292 founders ranked with visible reasons and point values; a profile view with the founder's experience and background; one editable draft per founder with live checks and a preview as the recipient; sending behind a test guardrail; tracking of sent, opened, clicked, replied, bounced, unsubscribed and failed; CSV import for your own leads; campaigns with a template and one follow-up; CSV export; and a settings screen for the sending identity and the optional local model.

**What I cut on purpose:** inbox sync for automatic reply detection, mailbox rotation and warmup, timezone-aware send windows, background scheduling, and drip sequences longer than one follow-up. Each is a real feature of a production cold-email tool. None of them is what this brief tests, and a half-working version of any of them would be worse than saying so. They are listed again under Limitations.

---

## Data sourcing

### What is in the database

**148 Indian startups and 292 founders**, all in `data/startups.json`, all loadable by the app. Nothing in the shipped database is generated at request time and nothing is invented to fill a column.

Each row carries the company name, domain, city, sector, stage, founding year, headcount band, a short description of what they build (`about`), the one thing that would make an engineer want to work there (`hook`), the technology tags used for stack matching, a hiring flag, and the founders with their current titles. Emails are deliberately not stored — more on that in the next section.

### Where each field came from

In order of use:

1. **The company's own website** — home page, `/about`, `/team`, `/careers` and the footer. This gives the domain, the city, the product in their own words, and often the founders and their titles.
2. **Public funding coverage** — funding announcements, Inc42, YourStory, ETtech, and the company's own blog. This gives stage, founding year and headcount band.
3. **Founder interviews and public profiles** — names, current titles, and enough about the company's technical bet to write one true line about what stands out.
4. **Developer-facing artefacts** — public repositories, engineering blogs and conference talks. This is what makes the technology tags honest rather than guessed; Juspay really does use Haskell, and SigNoz really does run on Go and ClickHouse.

No scraping behind a login, no purchased lists, no data broker. The dataset is small on purpose: a hundred and fifty records I can defend are worth more than ten thousand I cannot.

### How the 148 were chosen

The selection rule was the person the tool is for, not "the biggest Indian startups":

- **Indian headquarters and Indian engineering.** A team that ships product from Bengaluru or Pune, not a sales office with a global brand on the door.
- **A role a strong 22-year-old could plausibly get.** A forty-person Series A team hires juniors; a twelve-thousand-person listed company mostly does not. The `hiring` flag is coarse — it only records that the careers page had open roles when I curated the row — and 147 of the 148 rows carry it, which is exactly why it is a three-point tiebreaker in scoring and never a reason on its own.
- **Sector spread across what a computer-science student actually picks** — fintech, SaaS, developer tools, AI and ML, health, space, EV, D2C, gaming, agritech, climate, web3 — so that filtering by interest returns a real list rather than a reshuffle of the same ten companies.
- **Stage spread from seed to bootstrapped to listed**, because "early-stage" and "profitable" are different bets and the person doing the outreach should choose.
- **Cities beyond Bengaluru.** About sixty per cent is Bengaluru, but Chennai, Pune, Hyderabad, Delhi NCR, Mumbai, Patna, Ahmedabad and Indore are all represented.

### The provenance pass

A curated dataset has a credibility problem: every row looks equally certain, and it is not. So after the data was in place I ran a second pass that treated each row as a claim to be checked. Two scripts fetch the company's domain and record what came back.

For the company rows, `scripts/enrich.ts` fetches the home page and the about page and writes four fields onto each record: the URL that answered, the page title, the HTTP status, and the fetch timestamp.

The result: **132 of the 148 rows returned a readable page, and now carry its URL, title, HTTP status and fetch date.** The remaining sixteen are listed with their actual failure in `DATA.md` — nine returned 403 and one 406 (bot protection), one returned 429 (rate limit), one 404, one a 202 challenge page with no usable content, and three did not respond at all. Those rows keep the facts I curated by hand and carry an explicit "no source fetched" note instead of a fake one.

For the founders, `scripts/enrich-founders.ts` looks for the company's team or about page, reads it, and — when the page introduces a founder in a sentence — stores that sentence verbatim, with the page it came from. **Twenty-six company pages had a readable team page, and 48 of the 292 founders now have a quoted sentence from their own company's site.** The other 244 do not have one, and their profile simply omits the row. I did not write a plausible biography for them, because a fabricated "previously at Google, IIT Bombay" is the single most damaging thing a tool like this can do: the user sends it to a stranger who immediately knows it is made up.

This is the difference between a dataset that is finished and a dataset that is honest, and it is the part of the assignment I would defend hardest. Every number in this document can be reproduced by running the two scripts against the JSON.

**The known weakness, stated in the product:** roles drift. Someone listed as CTO may have moved on since the row was checked. The UI stamps each source with the date it was fetched, and before any real send I would re-check the founder's current title on the team page — thirty seconds per name, and worth it.

---

## Email-finding method

Five layers, cheapest first. Everything except the paid verifier runs live today.

**0. The Discover pass (free).** Before guessing, read what the company already publishes. Nine pages per company — home, `/contact`, `/contact-us`, `/about`, `/team`, `/privacy`, `/privacy-policy`, `/press`, `/.well-known/security.txt` — plus the author field of commits in the GitHub org the site links to. Each address keeps the exact URL it came from, and it is attached to a founder only when the name lines up. Team inboxes are marked and never assigned to a person. This is the layer that answers “find emails that are not sitting on a listing page”.

**1. Pattern generation (free).** From a name and a company domain, generate the conventions Indian companies actually use, ranked by how often they appear: `first@`, `first.last@`, `flast@`, `firstlast@`, `f.last@`, `last@`, plus the underscore and dash variants — eight candidates per founder. Free, instant, and wrong maybe half the time on its own. The app labels each one "pattern guess, not verified" until a check runs.

**2. Domain check (free).** An MX lookup on the domain. If there are no MX records the domain cannot receive mail at all and every candidate is dead, which kills a surprising share of guesses before anything else runs. The application returns the actual mail hosts, not just a yes or no. On the hosted build this goes through DNS-over-HTTPS because Workers have no DNS module; locally it uses the runtime's resolver. Same records either way.

**3. SMTP mailbox probe (free, needs a server).** Connect to the mail host on port 25, send `EHLO`, `MAIL FROM`, then `RCPT TO:<candidate>`. A 250 means the mailbox exists, a 550 means it does not. Two caveats are surfaced in the interface rather than hidden:

- Residential connections and most clouds block outbound port 25. The probe reports "port 25 blocked, run this from a server or use a verifier" instead of guessing.
- Catch-all domains accept every address, which makes a 250 meaningless. The correct test is to probe a random address first; if that is accepted too, the domain is catch-all and the candidate is marked risky rather than verified.

**4. Paid verification (the backstop).** For anything that survives, a bulk verifier gives a bounce-grade verdict for about $0.0004 an address. The only definitive proof of an address is a send that does not bounce, which is why the first message to a new domain should be low volume and watched.

### The sample I actually ran (the whole dataset)

On 6 December 2026 I ran the Discover pass across all 148 startups with `bun run scripts/discover.ts`: 1,332 page requests, 557 answered, 42 unreachable, the rest blocked or absent. It produced **403 distinct addresses in 100 of the 148 companies** — 240 person-like, 163 team inboxes — in **169 seconds for ₹0**.

Where they came from: contact pages 109, home pages 109, privacy policies 88, GitHub commits 73, about 10, press 8, security.txt 5, team 1.

**None of those addresses are in the repository.** The committed dataset carries companies, founders, domains and the URL each fact came from, and no address at all. The pass writes what it found to `data/startups.local.json`, which is gitignored, and the hosted build keeps them in its private D1 database. The method and the counts are public and reproducible; the personal data is not. A fresh clone therefore starts with zero cached addresses and fills them by pressing Discover — the honest default, and the only one the brief allows.

| Measure | Result |
| --- | --- |
| Startups scanned | 148 |
| Pages requested / answered / unreachable | 1,332 / 557 / 42 |
| Addresses found | 403 |
| Person-like / team inboxes | 240 / 163 |
| Companies with at least one address | 100 |
| GitHub orgs / commits read | 21 / 231 |
| **Founders matched by name** | **2 of 292** |

**That last row is the finding, not a failure of the crawler.** Two thirds of these companies publish a contactable address; almost none publish the founder's. What is published is `support@`, `grievance@` or a compliance officer's mailbox, which is exactly why pattern generation and domain verification still exist in this product. The two founders who were reachable this way came from GitHub commit authors, found by reading `.patch` files with `?until=<founding year>` — old commits written by founders, invisible in the API's latest-commits feed and free of the 60-requests-an-hour unauthenticated quota.

The pass is honest about the edges: Zerodha, Eternal (Zomato), Digantara and Bira 91 answer nothing to an automated fetch (0 of 9 pages), and the report records that instead of showing an empty success.

### The MX sample I actually ran

On 5 December 2026 I ran the live checker against the first founder of the first fourteen startups in the dataset. Each founder produces eight candidates, so that is 112 addresses generated and checked against fourteen domains. No personal addresses are reproduced here, only the domain and the verdict.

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

**Fourteen of fourteen domains accept mail**, with between one and eight mail hosts and lookups between 0.04 and 3.1 seconds. That is 112 candidate addresses queued from fourteen founders, in about ten seconds, for zero rupees.

The mailbox-level half did not complete here and the tool says so instead of pretending: from a home connection outbound port 25 is blocked, so the probe returns a warning and the addresses stay at mx-ok — the domain is real, the mailbox is not proven. Running the same code on a five-dollar VPS with port 25 open is the only change needed to turn those into verified or does-not-exist verdicts.

### What it costs per thousand

| Step | Per address | Per 1,000 | Note |
| --- | --- | --- | --- |
| Discover pass | $0 | **$0** | This app: 148 companies in 169 s |
| Pattern generation | $0 | **$0** | This app |
| MX and DNS check | $0 | **$0** | Public DNS, no quota |
| SMTP probe | $0 | **$0** | Needs a VPS with port 25 open, about $5 a month flat |
| Paid verifier | ~$0.0004 | **~$0.40** | Bulk verification pricing |
| Enrichment API | ~$0.01–0.02 | **$10–$20** | Only when patterns fail |
| Manual fallback | ~2 minutes each | **~33 hours** | Site, press kit, commits, podcast notes |

**Realistically $1 to $20 per thousand founders**, depending on how many need enrichment. If seventy per cent resolve from patterns plus MX plus SMTP, a thousand founders costs three to six dollars plus a few dollars of compute. The expensive failure is not verification — it is sending to an unverified list and burning the domain.

### Deliverability, briefly

A verified address still lands in spam if the domain is cold. The non-negotiables: SPF, DKIM and DMARC configured; a separate domain for outreach rather than the main one; volume that ramps over two to three weeks; plain text with at most one link; a real List-Unsubscribe header, which the app adds; and stopping after two follow-ups. The tool enforces a soft daily cap, a delay between messages and the unsubscribe link on every email, but it does not configure your DNS records for you and it says nothing about your domain reputation — that is a deployment task, not a product feature.

---

## Matching and personalisation

### Matching

Seven signals, each of them a fact that exists on both sides — in the profile and in the startup record. Every signal carries its weight and a sentence explaining itself, and the interface shows the breakdown behind every score.

| Signal | Points | Reason shown to the user |
| --- | --- | --- |
| Sector is on your list | 28 | "Fintech is on your list — Zerodha is a fintech company" |
| Same city | 22 | "Also in Bengaluru — no move required for a coffee" |
| Shared technologies | 7 each, max 21 | "3 shared technologies: TypeScript, React, Node.js" |
| Interests found in what they build | 5 each, max 12 | "You follow payments and dev tools" |
| Industry adjacency from your CV | 10 | "You have worked with Zoho" |
| Stage fits your range | 8 | "Stage fits what you asked for" |
| Open to hiring | 3 | "Open to hiring" — only when another signal already fired |

Scores are capped at 100. **If nothing connects, the score is zero, the founder is ranked last, and the reason says "few things in common".** That is deliberate: a ranking that cannot say no match is not a ranking, and a tool that always finds a reason teaches you to stop reading them.

The last row is the honest one. Almost every startup in the dataset is flagged as hiring, so that field can never be a reason by itself or every founder would look relevant. It adds three points only after something else already connected you, which makes it a tiebreaker rather than a signal.

**A deliberate omission:** I do not claim shared schools or mutual connections, because I could not verify them person by person. A fabricated "we both went to IIT Bombay" is worse than no line at all. When verified alumni data exists, it becomes the highest-weighted signal, because for this product it is the strongest reason a cold email gets answered.

### Personalisation

Two parts, and only one of them is generated.

**The fixed part** is a short template the user can read and edit: a greeting, the one grounded line, a line about who you are, a small ask, a signature. Most of the email never changes. That is what keeps it true, and it is what makes the output reviewable in fifteen seconds.

**The generated part is one opening sentence.** Its inputs are limited to the facts the ranker already selected — the sector, the city, the overlapping stack, the interest, the industry adjacency — plus the startup's own description and hook. Three guardrails sit around it:

- **The model is optional.** Ollama with `qwen2.5:7b-instruct`, or any OpenAI-compatible local server, rewrites the sentence. If it is offline, a deterministic sentence is composed from the same facts. The product never blocks on a model, which matters when the whole constraint is no API keys.
- **The output is validated.** It must mention the company, must not contain a banned phrase ("hope this finds you well", "I came across", "impressive"), and must stay inside a length window. Anything that fails is discarded and the rules-based sentence is kept, with a flag in the UI saying the model was skipped.
- **The evidence is visible.** Every draft lists which facts it was built on, and every founder shows the point breakdown behind their score. A reviewer can check the sentence against the facts in two seconds, which is the entire point.

That last idea is what I took from Mapped. The insight is not that AI writes the email; it is that the AI should write *one sentence that points at something real*. I made that constraint visible instead of trusting it, because an unverifiable personal line is exactly how these tools fail.

### The profile view

The fourth step of the brief — the person's experience and background — is the easiest place to fake something, so it is the screen I labelled most carefully.

The founder card shows two different kinds of fact and never mixes them. **Curated facts** are the current role, the sector, stage, headcount, city and founding year, what the company builds and what stands out, and the technology tags used for matching. They are the same facts the ranker and the email writer use, so the card, the reasons and the email cannot disagree with each other.

**Fetched facts** are the company page that was read and, when the page introduces this founder in a sentence, that sentence verbatim with its URL beside it. Forty-eight of the 292 founders have one. The rest get no row rather than an invented one.

Every card ends with a footer that states which page was checked and on what date, or says plainly that no page answered. Prior companies and education appear only when the company publishes them. There is no field in the database for a guessed biography, which is the only reliable way to guarantee one never appears.

---

## Tools and AI used

**The build was done with an agentic coding tool (Claude), with me making the product decisions.** I set the scope, the five-screen flow, the scoring model and its weights, the dataset schema, the provenance requirement and every guardrail. The agent wrote most of the implementation. I reviewed it, corrected it, and found real bugs by testing rather than by reading — four caught by strict typechecking across the app, server, worker and scripts, one runtime failure caused by a regular expression being built from the string `c++`, and one where SQLite's `exec()` silently split a schema on newlines, which only appeared when the same schema was run against D1. That last one is a good example of why running the same test suite against both runtimes earned its keep.

**Ollama with qwen2.5:7b-instruct** writes the optional opening sentence. Free, local, open weights, no key, and nothing leaves the machine. Smaller 3B models work but write flatter sentences; the validation step rejects more of their output.

**No hosted model API anywhere.** That was the constraint, and it shaped the architecture rather than being worked around at the end.

**Everything else is free and open source:** Bun as the runtime, bundler and SQLite driver; Hono as the router; React, Vite and Tailwind for the interface; nodemailer for SMTP; `unpdf` and `mammoth` for reading CV text; esbuild for the worker bundle; Wrangler for the local D1 environment. DNS lookups use public resolvers. There is no paid service, no account and no key in the project.

**AI in the product is deliberately small.** It writes one sentence, it can be switched off, and its output is thrown away when it breaks a rule. The interesting engineering is not the model call; it is that the product works without the model at all.

---

## Tech stack and architecture

### The shape

One React application, one API, two runtimes, the same routes and response shapes in both.

```
Browser — React · Vite · Tailwind
   Profile · People · Profile view · Drafts · Outreach · Settings
                          │  fetch /api/*
                          ▼
API — Hono
   auth · matching · composing · email finding · sending · extraction
                          │
                          ▼
State
   local  → SQLite file (data/app.db) + nodemailer + node DNS
   hosted → Cloudflare D1 + captured outbox + DNS-over-HTTPS
```

| Module | Responsibility |
| --- | --- |
| API | Every route, the auth middleware, tracking endpoints, serving the app |
| Data | Schema creation, column migrations, settings and profile access |
| Matching | Score and reasons from profile × startup, plus the ranking |
| Composing | Template rendering, grounded opener, optional model, email checks |
| Email finding | Pattern generation, MX, SMTP probe, verdicts and cost model |
| Sending | Guardrail, transport, tracking pixel, click and unsubscribe links |
| Extraction | CV text to structured profile facts |

### The tables

Ten tables, created on boot, with additive migrations so an existing database keeps working.

| Table | Holds | The brief's name for it |
| --- | --- | --- |
| `users`, `sessions` | the account (PBKDF2 hash + salt) and its HttpOnly session | users |
| `profile` | the user's facts: education, past companies, skills, interests, target sectors, cities, stage | user_facts |
| `startups` | the 148 curated rows, with source URL, HTTP status, title and fetch date | startups |
| `people` | the 292 founders: name, role, the quoted sentence and its URL | people |
| `drafts` | one email per founder: subject, body, the facts it was built on, status | emails |
| `contacts` | one row per send: `actual_to`, `intended_to`, transport, status, error | the match *and* the send |
| `events` | opens, clicks, replies, bounces, unsubscribes, each with a timestamp | tracking |
| `campaigns` | the template, the follow-up template and the follow-up delay | grouping |
| `settings` | sender identity, guardrail, test inbox, SMTP, model endpoint | settings |
| `suppression` | unsubscribed addresses, checked before every send | compliance |

Matching is deliberately **not** a table. Score and reasons are computed from `profile × startups` on read, so there is no stored rank to go stale when a profile is edited — the same reason the founder card, the listed reasons and the email opener cannot disagree.

### Why these choices

**Bun** because it is one runtime for the server, the SQLite driver and the scripts, starts in milliseconds, and ships a bundler. That kept the dependency count small, and small mattered because the whole point was running with no accounts.

**SQLite** because the state is one person's outreach history. A file you can copy, open and delete is the right database for that. The schema is created on boot, with small additive migrations for new columns so an existing database keeps working.

**Hono** because it is a small router that runs unchanged on Bun and on Workers. That single decision is what made the public deployment a week of work rather than a rewrite, and it is the choice I would make again first.

**React, Vite and Tailwind** because the review screen is the product and it needed to be fast to iterate on. No component library: a handful of primitives kept the bundle at sixty-eight kilobytes gzipped and gave full control of the visual language.

**Cloudflare Workers and D1** for the hosted build, because they were free, needed no card, and let me keep the same Hono routes. Three things genuinely differ and only three: the store is D1 instead of a file; sending is captured to an outbox table and downloadable as a `.eml` instead of going over SMTP, because Workers cannot open a socket; and MX lookups go over HTTPS DNS instead of the system resolver. Everything else — scoring, composition, tracking, unsubscribe, the CSV export — is the same code path, which is why the same thirty-four-check suite runs green against both.

### The interface, and the states that are usually skipped

The five screens follow the brief's order because the order *is* the product: profile, ranked people with reasons, the founder's background, a draft you can edit and check, and a tracker. The interface is deliberately quiet — one accent colour, facts in the same place on every card, and the reason for a match always shown next to the score rather than hidden behind a tooltip.

What took the most time was not the layout. It was the three states that are easy to leave as an afterthought:

- **Loading.** A request takes about a second on the hosted build, and an empty list looks exactly like a broken one. Every screen that fetches now shows a named loader — placeholder rows shaped like the results for the founder list, "Loading your drafts…" for review, "Loading every send and its events…" for the tracker — and the empty state is only rendered after a response has actually come back empty.
- **Erroring.** A failed request surfaces the server's own sentence in a toast, and a missing API gets a page that names the command to start it plus a retry. Nothing fails silently into a blank panel.
- **Working.** Drafting, discovering, verifying, sending, saving, uploading and importing all disable their button and swap the icon for a spinner, so a second click cannot queue the same action twice.

The founder view is a centred card, not a side panel, because a side panel at 840px squeezes the list into a strip. Testing it produced the one real bug worth reporting: the card is `position: fixed`, and a fixed element inside an animated ancestor is positioned against that ancestor, so the backdrop dimmed the list while the card itself sat thousands of pixels down the page. Portalling it to `document.body` fixed it, and the measurement that proves it is in the README (840×718 at top 31 inside a 1200×780 viewport; 366×718 inside 390×780).

Every screen described here is in the README as a screenshot from one uninterrupted pass on 6 December 2026 — background, ranked list, founder card, draft, guardrail redirect, tracker and settings — taken on the local build after a real delivery through Gmail SMTP ([the run, screen by screen](https://github.com/Poorna-Sai-Sriharsha/Cold-Emailing#2a-one-real-run-screen-by-screen)). The images are captures of that session rather than mock-ups, and they are the same messages whose contact rows are quoted above.

### Accounts, and what a send actually does

The product is a tool for one job-seeker, not a multi-tenant SaaS, so an install has one workspace and any number of accounts that share it. A reviewer signs in with the sample account printed on the screen (`poorna@example.com` / `password123`), which the app provisions on first use, or creates their own account with any address; both land in the same founders, drafts and tracker. A duplicate address is refused with `409 That email already has an account. Sign in instead.` rather than a constraint error. I did not partition the data per account: that would be a team model I would have had to build and could not have justified in the time, and it would hide the run the screenshots show. Registration adds a way in and nothing else — it leaves the shared profile untouched, so the demo keeps the name and address it was seeded with until someone edits them on Your profile. My first version copied the new account's name onto the profile while it still read "Poorna", which meant the first reviewer to sign up would silently rename the demo for everyone; both runtimes now only create the account.

The more important consequence is what the send button means in each runtime, because the brief is explicit that no founder may be emailed:

- **Hosted:** Workers cannot open an SMTP socket, so the message is composed in full, stored with `transport: "captured"` and served back as the exact MIME message (`.eml`). The loop a reviewer can exercise end to end is draft → checks → send → captured contact → timeline → `.eml` download.
- **Local:** the build has a real SMTP client. Configure any mailbox in Settings, put your own address in the test inbox, leave the guardrail on, and the message is delivered through that account while the founder stays in the `intended` column. I ran exactly that against Gmail SMTP: `transport: "smtp"`, `ok: true`, contact `to: phtkgmz@gmail.com`, `intended: nishchay@myjar.app`, `status: sent`, `error: null`.

I deliberately did not add a hosted mail relay, because every option for one is an API key at a vendor, which the brief rules out. The honest split — a public link that captures, a local build that delivers — is in the README with the commands and the responses, rather than left for a reviewer to discover by pressing send and wondering where the email went.

Credentials are stored per install in `data/app.db`, which is gitignored and never committed. That also means SMTP settings are not per account: anyone who opens this same local copy sends from the configured mailbox, so the password field should be cleared before the folder changes hands.

### Secrets, accounts and safety

The account gates the workspace: passwords are hashed with PBKDF2 and a per-user salt, the session is an HttpOnly cookie marked Secure only when served over HTTPS, and every API route refuses an unauthenticated request. Accounts share the workspace: signing up adds a way in, not a separate set of data, and it does not touch the shared profile.

SMTP credentials live in the local database only, never in the repository, never in a client bundle, and the API returns a sentinel instead of the password. `.gitignore` excludes the database, the environment file and build output, and the project ships with an `.env.example` instead of an `.env`.

The guardrail is on by default and it is the reason this tool is safe to demonstrate: every send is redirected to one inbox you own, with the subject prefixed to show the intended recipient. With no SMTP configured the message is still composed and captured in full, so drafts, sends, opens, clicks and unsubscribes all work without touching a real person's inbox.

---

## Costs

### What it cost to build and host

**Zero rupees.** No paid API, no paid database, no domain purchase, no card on file. The hosting is a free tier, the database is included with it, the model runs on my laptop when it runs at all, and the dataset was built from public pages.

### What it would cost to run for one person

| Item | Monthly |
| --- | --- |
| Small VPS for the local build, 1 vCPU and 1 GB | $5–10 |
| Domain, plus a separate outreach domain | ~$2 |
| Sending inbox, Google Workspace or Zoho Mail | $0–6 |
| Email verification, about 2,000 addresses a month | ~$1 |
| Model | $0 local, or $2–5 for a small hosted open model |
| **Total** | **$8–25 a month** |

The hosted build as deployed costs nothing at this volume, but it also cannot deliver mail, so a real user would run the local build on the VPS and point the sender at their own inbox.

### At scale

Ten thousand emails a month across five inboxes: sending $0–30, verification around $5, compute $20–40 for a small machine plus storage, model $10–50 if hosted. Roughly **$60–150 a month**, dominated by inboxes and deliverability, not by AI.

That last number is worth stating plainly. For this product class the model is the cheapest part of the stack, and any pitch that treats inference cost as the constraint has the economics backwards. The genuinely expensive resource is **human review time** — about fifteen seconds per email — and that is what I would design around next.

---

## Limitations and trade-offs

### What does not work yet

- **No reply detection.** Replies are marked by hand. Inbox sync is the obvious next step, and a half-working sync that silently misses replies would be worse than an honest button.
- **The hosted build cannot send.** Workers have no mail socket, so the deployed version captures every send to an outbox and offers it as a `.eml` download. The local build sends for real through SMTP. This is a platform limit, not an unfinished feature, and I would rather show both than hide it.
- **One sending identity.** No mailbox rotation, no warmup automation, no per-domain throttling beyond the delay between messages.
- **No scheduling.** No send windows, no timezones, no background timer. A follow-up is listed when it is due and you press send.
- **The dataset is static and curated.** 148 startups, not twenty thousand profiles. It is a sample I can defend, stamped with the date each row was checked, not a live directory.
- **Sixteen company sites refuse automated fetches.** They returned 403, 406, 429, 404 or nothing at all, so those rows keep the hand-curated facts and an explicit no-source note. I could have routed around the block with a browser; I did not, because a dataset that quietly switches technique per row is harder to trust than one that records the failure.
- **Only 48 founders have a quoted biography.** The other 244 work at companies that do not publish a readable team page. The card omits the row rather than filling it.
- **Open tracking is a pixel.** Apple Mail blocks most of them, so opens undercount. Clicks and replies are the numbers that mean something.
- **Accounts share one workspace.** Sign-up is open and the sample account always signs in, but there is no team model and no per-user partitioning of leads or sends.
- **Hosted CV parsing works for PDF, DOCX is unverified.** `unpdf` runs inside the worker: a one-page PDF returned 331 characters and six skills on the deployed preview. DOCX goes through mammoth there and I did not have a real `.docx` to test with, so the UI's "paste the text instead" path is the fallback I can vouch for. Line structure matters too — a PDF with no line breaks parses into one long paragraph, which is exactly what that test produced.
- **The interface was checked in one browser.** Chromium at 1200×780 and 390×780, by scripted DOM measurements rather than by eye across Safari, Firefox and real phones. The layout is a single Tailwind breakpoint set and it holds at those two widths, but I have not watched it on an iPhone.
- **The model path is unverified on this machine.** No Ollama was running during the final checks, so the deterministic opener is what I actually watched produce emails. The model path is validated and falls back correctly by design, but I have not seen a model-written sentence ship in the final build.

### Trade-offs I made and would defend

- **Fewer records, better records.** A hundred and fifty startups I can explain beat ten thousand rows I cannot. The brief asked for a working approach on a real sample, not a directory.
- **Deterministic fallback over model dependency.** The app must work on a laptop with no network. That costs some sentence variety and buys reliability, which matters more when the output goes to a stranger's inbox.
- **A guardrail that blocks sends.** Default-on redirection to your own inbox is friction. It is also the only reason this tool is safe to demo, and the brief explicitly said not to email real founders.
- **Manual reasons over inferred ones.** Refusing to claim shared schools or connections makes some reasons blander and none of them false.
- **Recording the failure instead of hiding it.** Sixteen unreadable domains and 244 founders without a published bio are in the documentation as numbers, not smoothed over. A reviewer who checks three rows at random should find exactly what the tool claims.
- **Two runtimes instead of one.** It doubles the surface to keep in step. It also means the tool has a public link and a real sending path, and the same test suite proves both.

---

## Beyond the product

### If I owned this, the next four things, in order

**First, verified alumni and mutual connections.** The strongest reason a cold email gets answered is a real shared history. Public alumni directories plus company team pages make it tractable, and the matching engine already has the shape for it: a new signal type, a new weight, a new reason sentence. It would turn a good opener into a great one.

**Second, turn the single follow-up into a real sequence.** The data model already carries the step, the campaign template and a due queue; what is missing is a scheduler and per-step timing, with a stop on reply.

**Third, deliverability as a first-class feature.** Domain warmup, SPF, DKIM and DMARC checks against live DNS with a plain-English verdict, bounce handling and a per-domain reputation view. Cold email tools die on deliverability, and every one of them treats it as a settings page.

**Fourth, a "what they are working on" feed per founder.** Pull their public writing, releases and job posts so the reason is current rather than a static field from a JSON file. That is the real fix for the weakness I admitted above: instead of re-checking titles by hand, the tool would notice the change.

### How I would engineer it to scale

Move sending into a queue with one worker per inbox and stop sending inside a request. Keep SQLite for local development and Postgres for the hosted version. Store events append-only so attribution survives a schema change. Put the model behind a small inference service so swapping qwen for something better in six months is a configuration change rather than a code change. The important part is that the matching and grounding logic are already pure functions over data: they do not care whether the data comes from a JSON file or a warehouse, which is what makes all of the above additive rather than a rewrite.

### How I would shape the product

Mapped is a tool for one moment — recruiting season. The durable version is a **career relationship layer**. It remembers who you spoke to, when, and what came of it, and it resurfaces the right person when you are ready to move again. The outreach email is the beginning of a relationship that most tools throw away the moment it is sent. The asset is the graph of people you have actually met, not the emails you sent.

### What I would measure

Replies per hundred sends, and time from profile to first send. Not emails sent. Volume is the vanity metric in this category; the reason someone writes back is the only thing that matters, and it is the thing the whole build is arranged around.

---

*Live app: https://founding-cold-outreach-for-indian-startups-4md98m.freebuff.site*
*Source and setup: https://github.com/Poorna-Sai-Sriharsha/Cold-Emailing*
*Run locally with `bun install && bun run dev`. No keys required.*
