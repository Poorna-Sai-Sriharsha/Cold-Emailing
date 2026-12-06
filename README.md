# Founding

**Cold outreach for people who want to work at Indian startups.**

Founding takes your background, ranks 292 founders at 148 Indian startups against it, shows you *why* each one is relevant, writes one grounded opening line per person, and lets you review, edit and send — one email at a time, from an inbox you control.

It is the Proofr internship assignment, built with [Mapped](https://mpped.com) as the reference product. Mapped does this for investment-banking recruiting in the US. Founding does it for engineering and product roles at Indian startups, against a database I built myself.

- **Live app:** https://founding-cold-outreach-for-indian-startups-4md98m.freebuff.site
- **Source:** https://github.com/Poorna-Sai-Sriharsha/Cold-Emailing
- **Written submission:** [`docs/METHODOLOGY.md`](docs/METHODOLOGY.md)
- **Database + founder-email note:** [`DATA.md`](DATA.md)

The live app is a Cloudflare Worker with a D1 database. Nothing is seeded with fake people: it boots with the 148 startups and a sample profile you replace with your own.

---

## Trying it: who can sign in, and what "send" actually does

This is the part that surprises people, so it is stated here rather than buried.

**The hosted link gives you two ways in: the sample account, or an account of your own.** The screen offers both — create an account with any address, or press *sample credentials* and sign in as:

```
email:    poorna@example.com
password: password123
```

**Every account on one install shares the same workspace** — one profile, one set of drafts, one tracker. Signing up does not partition the data, because a per-user split would be a team model this tool does not need. The sample account and any account you create see the same founders, drafts and sends.

**Signing up does not rewrite that profile.** The seeded demo keeps the name and address it ships with (`Poorna`, `poorna@example.com`); renaming it is a deliberate edit on **Your profile**, so a reviewer creating an account cannot rename the demo everyone else sees.

**On the hosted build, a send is captured, not delivered.** Cloudflare Workers have no SMTP socket, so the app composes the message in full, records it with `transport: "captured"` and serves that exact MIME message back as a downloadable `.eml` from Outreach. The guardrail is on either way, so the recipient is rewritten to the test inbox and the founder is only ever recorded as *intended*. Press Send, then open Outreach to see the contact, its timeline and the `.eml`.

**To deliver a real email, run it locally.** The local build has a real SMTP client:

```bash
bun install
bun run dev            # API on :3001, app on :5173
```

Create an account, put your own name and background in on **Your profile**, then open **Settings → SMTP** and enter host `smtp.gmail.com`, port `587`, STARTTLS, your address and a 16-character Gmail **app password** (a normal account password is refused by Google: `535 5.7.8 BadCredentials`). Set **Test inbox** to your own address, keep the guardrail on, press **Test connection**, then send a draft. The message is delivered through your SMTP account, and the founder's address stays in the `intended` column.

Credentials are stored in `data/app.db` (gitignored) and are **per install, not per account** — if you pass this folder to someone else, clear the SMTP password in Settings first.

| Proof, 6 December 2026 | What was run | Result |
| --- | --- | --- |
| A second account can be created | `POST /api/auth/register` with `reviewer-check@example.com` on production and preview, beside the sample account | `200`, and the sample account still signs in `200` |
| Registering leaves the demo profile alone | fresh SQLite file, `POST /api/auth/register` as the only account, then `GET /api/bootstrap` | `profile.name` still `Poorna`, `profile.email` still `poorna@example.com` |
| The sample account signs in | `POST /api/auth/login` with `poorna@example.com` | `200` on both environments; the app provisions that sample account on first sign-in |
| A hosted send is captured | `scripts/smoke-hosted.sh` against production (34/34) | contact `transport: "captured"`, `.eml` download `200` and starts with `To: ` |
| A local send is delivered | Settings → Gmail SMTP → Send, guardrail on, twice | `ok: true, transport: "smtp"`; contact `to: phtkgmz@gmail.com`, `intended: n••••@myjar.app` (masked), `status: sent`, `error: null` |

---

## 1. The flow

The assignment asks for five steps, in this order. They are the five screens.

```mermaid
flowchart LR
    A["1 · Add your background<br/>CV upload or typed"] --> B["2 · Find the right people<br/>role, company, reason"]
    B --> C["3 · Profile view<br/>their experience and background"]
    C --> D["4 · Review and send<br/>edit, check, test-send"]
    D --> E["5 · Track outreach<br/>sent, opened, replied, follow-ups"]

    classDef step fill:#eef4ef,stroke:#1c3b2e,color:#1c3b2e
    class A,B,C,D,E step
```

Each arrow is a real transition in the product, not a menu item: the profile is what the ranker produced, the draft is written from the profile plus the founder's record, and the contact row is created by the send.

![Today, after a real send](docs/screenshots/01-today.png)

*Today, after the run below: 292 founders ranked, six sends recorded, the newest one delivered over SMTP to the test inbox.*

---

## 2. What each screen does

| Screen | What it does |
| --- | --- |
| **Account** | Sign in or create an account — every account on an install shares one workspace, and signing up never rewrites the shared profile. PBKDF2 password hashing, HttpOnly session cookie, every `/api` route closed without it. |
| **Your profile** | Upload a CV (PDF, DOCX or TXT) or type. Facts are extracted by the app itself into education, roles, skills, interests, target sectors, cities and stage. No model, no API key, nothing sent to a third party. |
| **Find people** | All 292 founders ranked by a score built only from facts you share, with the reason and its point value shown. Filter by sector, city, stage, hiring and score. Import your own leads from a CSV. |
| **Profile view** | The founder, the company, what they build, what stands out, every match reason with its evidence, the founder's background (see below), eight email candidates with live checks, and their contact history. |
| **Review and send** | One email per founder: a fixed, editable template plus one generated opening line. Word, link and spam-phrase checks, a preview as the recipient, and a send button that respects the guardrail. Campaigns group the drafts and carry the template and follow-up. |
| **Outreach** | Every contact with its state — sent, opened, clicked, replied, bounced, unsubscribed, failed (with the error) — its timeline, CSV export, follow-ups that are due, and one-click follow-up sends. |
| **Settings** | Sender identity, test-inbox guardrail, SMTP, the optional local model endpoint, and the email template. |

---

## 2a. One real run, screen by screen

Every image below is from a single pass on 6 December 2026 against the local build on `127.0.0.1:3001`, with the guardrail on and Gmail SMTP configured: profile → ranked founders → founder card → draft for Misbah Ashraf → send → tracker. Nothing is a mock-up and no state was edited by hand.

**1. The background.** Facts extracted from the CV or typed, each one editable, with the completeness bar that says which facts the ranker will use.

![Your background](docs/screenshots/02-profile.png)

**2. The ranked list.** 292 founders, each with a score, a role, a company and the reason — here the ranker's own sentence plus the technology tags that produced the overlap. 82 founders clear the strong-match bar; the rest sit below it rather than being padded up.

![Founders worth writing to](docs/screenshots/03-founders.png)

**3. The founder view.** The card opens over the list with the company, what it builds, the experience block, and every reason with its point value. The footer says which page was checked and when.

![A founder's card](docs/screenshots/04-founder-card.png)

**4. Review and send.** One generated opening line on a fixed template, the six checks scoring 100/100, the facts the opener was allowed to use, and the guardrail line naming where the message will actually go.

![Review and send](docs/screenshots/05-review.png)

**5. The send.** The guardrail states what happened in one sentence: redirected to the test inbox, founder untouched, status `sent`, button closed.

![Sent through the guardrail](docs/screenshots/06-sent.png)

**6. The tracker.** The same message as sent — `To phtkgmz@gmail.com (intended m••••@myjar.app) · via smtp` — with its timeline, the manual reply/bounce controls and the follow-up button.

![Outreach](docs/screenshots/07-outreach.png)

**7. Settings.** The guardrail switch, the test inbox it redirects to, the daily cap and gap, and SMTP reported as configured.

![Settings](docs/screenshots/08-settings.png)

**A note on the address in screen 6.** The tracker prints the candidate the tool generated for that founder in its `intended` column — a pattern guess from the name and the company domain, which is how the tool labels guesses everywhere. It is not an address copied from any page, and no address of any kind is stored in this repository: `data/startups.json` carries none, `DATA.md` masks the sample it shows, and an address pass writes to a gitignored file.

---

## 3. The profile view — experience and background

This is the step that is easiest to fake, so it is the one that is labelled most carefully.

The founder card shows two different kinds of fact and never mixes them:

```mermaid
flowchart TB
    subgraph curated["Curated facts (checked by hand)"]
        R["Current role at the company"]
        C["Sector · stage · headcount · city · founding year"]
        W["What the company builds, and what stands out"]
        S["Technology tags used for matching"]
    end
    subgraph fetched["Fetched facts (dated, per row)"]
        P["The company page a crawler fetched"]
        Q["The sentence that page uses to introduce this founder"]
    end
    curated --> Card["Profile view"]
    fetched --> Card
    Card --> Note["Footer: 'Checked against domain on 5 Dec 2026'<br/>or 'No public page could be fetched'"]
```

- **Now / Company / Working on** come from the curated record. They are the same facts the ranker and the email writer use, so the card, the reasons and the email cannot disagree.
- **"On their site"** is a sentence copied verbatim from the company's own about or team page, with the URL next to it. 48 of the 292 founders have one. The other 244 companies do not publish a team page we could read, and the card simply omits the row rather than inventing a bio.
- **The footer** always states which page was checked and when, or says plainly that no page answered. Prior companies and education are only shown when the company publishes them; they are never guessed.

The same rule runs through the dataset: 132 of the 148 rows carry the URL, HTTP status, page title and fetch timestamp of a page that returned content. Sixteen did not — nine 403s, one 429, one 404, one 406, one 202 challenge page and three with no response — and each is listed with its actual failure in [`DATA.md`](DATA.md). Nothing is dressed up as verified when it is not.

---

## 4. Architecture

One codebase, two runtimes, the same React app.

```mermaid
flowchart TB
    subgraph browser["Browser — React + Vite + Tailwind"]
        UI["Profile · People · Profile view · Drafts · Outreach · Settings"]
    end

    subgraph api["HTTP API — Hono"]
        direction TB
        AUTH["auth<br/>PBKDF2 · session cookie"]
        MATCH["matching<br/>7 weighted signals"]
        COMPOSE["composing<br/>template · grounded opener · checks"]
        FIND["email finding<br/>patterns · MX · SMTP probe"]
        SEND["sending<br/>guardrail · transport · tracking"]
        EXTRACT["extraction<br/>CV text → facts"]
    end

    subgraph state["State"]
        DB[("SQLite<br/>local: data/app.db<br/>hosted: Cloudflare D1")]
        SEED["data/startups.json<br/>148 startups · 292 founders"]
    end

    UI -->|"fetch /api/*"| AUTH
    UI --> MATCH
    UI --> COMPOSE
    UI --> FIND
    UI --> SEND
    UI --> EXTRACT
    AUTH --> DB
    MATCH --> DB
    COMPOSE --> DB
    FIND --> DB
    SEND --> DB
    SEED --> DB
```

| Module | File | Responsibility |
| --- | --- | --- |
| API | `server/index.ts`, `worker/index.ts` | Every route, the auth middleware, tracking endpoints, static app |
| Data | `server/db.ts`, `worker/index.ts` | Schema, migrations, settings and profile access |
| Matching | `server/match.ts` | Score and reasons from profile × startup, plus the ranking |
| Composing | `server/compose.ts` | Template rendering, grounded opener, optional model, email checks |
| Email discovery | `shared/discover.ts`, `scripts/discover.ts` | Free Discover pass: nine public pages plus GitHub commit authors, every address with its source URL; dataset run writes `data/discovery.json` |
| Email finding | `server/emailfind.ts`, `worker/emailfind.ts` | Pattern generation, MX (node:dns or DNS-over-HTTPS), SMTP probe |
| Sending | `server/mailer.ts`, `worker/index.ts` | Guardrail, nodemailer or capture, pixel, click and unsubscribe links |
| Extraction | `server/extract.ts` | CV text → structured profile facts |

The **local build** is Bun + Hono + `bun:sqlite` + nodemailer, one process, one file of state, no cloud dependency. The **hosted build** is the same Hono app on Cloudflare Workers with D1, because Workers have neither a filesystem nor a mail socket. Three things differ, and only those three:

| | Local (Bun) | Hosted (Workers + D1) |
| --- | --- | --- |
| State | `data/app.db` (SQLite file) | D1 (SQLite over HTTP), same schema |
| Sending | nodemailer over SMTP, or captured to `data/outbox/*.eml` | Always captured to an `outbox` table, downloadable as `.eml` from Outreach |
| MX lookup | `node:dns` | DNS-over-HTTPS, same records |
| CV parsing | PDF, DOCX, TXT | Verified on the hosted build with a PDF (331 characters, 6 skills); DOCX untested there; paste always works |

Everything else — routes, request bodies, response shapes, scoring, composition, tracking, unsubscribe — is the same code path, which is why the same 32-check suite runs green against both.

---

## 5. The database

**148 startups, 292 founders**, all in `data/startups.json`. Emails are deliberately *not* stored.

```mermaid
flowchart LR
    A["Company websites<br/>home, /about, /team"] --> D["Curated row<br/>name · domain · city · sector<br/>stage · founded · size · tags<br/>about · hook · founders"]
    B["Funding coverage<br/>Inc42 · YourStory · ETtech"] --> D
    C["Founder interviews<br/>public profiles"] --> D
    D --> E["Provenance pass<br/>fetch each domain, keep the<br/>URL + status + date"]
    E --> F["132/148 rows with a live source<br/>48 founders quoted from<br/>their company's own page"]
```

`DATA.md` explains the selection criteria, the founder-email method, the 14-founder live sample (14/14 domains accept mail, 112 candidates) and the cost per 1,000. In one line: patterns and DNS are free, a paid verifier is about $0.40 per 1,000, enrichment is $10–$20 per 1,000, and the real cost of a bad list is a burned domain.

---

## 6. How a founder is ranked

Seven signals, each one a fact that exists in both the profile and the startup record. No overlap means a score of 0 and the bottom of the list — the tool says "few things in common" rather than inventing a reason.

| Signal | Points | Where it comes from |
| --- | --- | --- |
| Sector on your list | 28 | `profile.sectors` × `startup.sector` |
| Same city | 22 | `profile.cities` / `profile.location` × `startup.city` |
| Shared technologies | up to 21 | `profile.skills` × `startup.tags` |
| Interests that match | up to 12 | `profile.interests` × `about + hook + tags` |
| Stage fits | 8 | `profile.stages` × `startup.stage` |
| Industry adjacency | 10 | a company on your CV appears in their text |
| Open to hiring | 3 | `startup.hiring`, **only** as a tiebreaker once something else already connects you |

The last row is the honest one. 147 of 148 startups are flagged as hiring, so that field can never be a reason on its own — otherwise every founder would look relevant. It adds three points only when another signal already fired.

---

## 7. How the email is written

```mermaid
sequenceDiagram
    participant R as Ranker
    participant G as Grounded opener
    participant M as Local model (optional)
    participant C as Checks
    participant U as You

    R->>G: top two reasons with their facts
    G->>G: one sentence using only those facts
    G->>M: facts + draft idea
    M-->>G: rewritten sentence, or nothing
    G->>G: validate — names the company, no banned phrase, 25–320 chars
    alt model output fails
        G->>G: keep the rules sentence, mark aiFailed
    end
    G->>C: subject + body
    C-->>U: word count, links, all-caps, spam phrases, unsubscribe
    U->>U: edit, preview as recipient, send
```

The template is fixed and editable. Only the opening line is generated, and it can only use the facts the ranker selected: sector, city, stack overlap, interest, or industry adjacency. A model is optional — Ollama or any OpenAI-compatible server — and its output is thrown away if it mentions another company, uses a banned phrase, or runs long. The UI shows which facts the email was built on, so "why this email" is always answerable.

---

## 8. How a founder's address is found

```mermaid
flowchart LR
    N["Name + company domain"] --> P["8 patterns<br/>first@ · first.last@ · flast@<br/>firstlast@ · f.last@ · last@ …"]
    P --> MX{"MX records?"}
    MX -- "none" --> X["invalid<br/>domain cannot receive mail"]
    MX -- "found" --> S{"SMTP RCPT probe<br/>(local build, port 25)"}
    S -- "250" --> V["deliverable"]
    S -- "550" --> U["does not exist"]
    S -- "blocked" --> W["mx-ok<br/>domain real, mailbox unproven"]
```

Every candidate is labelled with how it was obtained. Nothing is shown as "verified" because a pattern looked plausible, and the SMTP probe reports "port 25 blocked" instead of guessing when the network forbids it.

**No address is in this repository.** The committed dataset stores companies, founders, domains and provenance URLs — never an email address belonging to a person. A Discover run writes its results to `data/startups.local.json`, which is gitignored, and the hosted build keeps the found addresses in its private D1 database. The numbers from the measured pass are below; the addresses themselves stay where they belong.

---

## 9. Sending, guardrails and tracking

The guardrail is on by default, and it is the reason this tool is safe to demo: every send is redirected to one inbox you own, with the subject prefixed `[test → intended@address]`. With no SMTP configured, the message is still composed in full and captured, so drafts, sends, opens, clicks and unsubscribes all work without touching a real inbox.

```mermaid
flowchart TB
    D["Draft + founder"] --> G{"Guardrail on?"}
    G -- "yes" --> T["Send to your test inbox<br/>subject prefixed [test → …]"]
    G -- "no" --> F["Send to the founder"]
    T --> TR["Record contact<br/>pixel · click links · List-Unsubscribe"]
    F --> TR
    TR --> O["Outreach timeline"]
    O --> FU{"followup_days passed<br/>and no reply?"}
    FU -- "yes" --> ONE["One follow-up, listed as due"]
    FU -- "no" --> O
```

Replies are marked by hand: there is no IMAP sync, so the tool never claims someone answered when they did not.

---

## 10. The interface

Five screens in the order the brief asks for, reachable from a fixed sidebar on desktop and a scrolling chip bar on mobile. Three rules run through all of them:

- **A loader, not an empty state, while data is on its way.** The workspace splash names what it is loading; the founder list shows placeholder rows in the shape of the results; drafts, outreach and the founder card each say what they are fetching. An empty state only appears once a request has actually returned nothing, because the two look identical to a user and only one of them is true.
- **Every action that waits, says it is waiting.** Drafting, discovering, verifying, sending, saving, uploading and importing all swap their icon for a spinner and disable the button.
- **An error is a sentence, not a blank screen.** API failures raise a toast with the server's message; a missing API gets a full page with the command to start it and a retry button.

The founder view is a centred card rather than a side panel, so the list stays visible behind it and the card is readable at 840px wide. It closes on Escape, on the backdrop and on the ×, and scrolls internally rather than moving the page. It mounts on `document.body`: a `position: fixed` element inside an animated ancestor is positioned against that ancestor, which pushed the card thousands of pixels down the page while the backdrop dimmed the list. Portalling it out of the page tree was the fix.

Mobile is one column at 390px: the chip bar scrolls sideways without a visible scrollbar, the founder card fits the screen and scrolls inside itself, and the long lists drop their secondary columns rather than shrinking the text.

---

## 11. Run it locally

```bash
bun install
bun run dev        # API on :3001, app on :5173
```

Open **http://127.0.0.1:5173** and create an account — every account on the install shares one workspace. Nothing else is needed: no API keys, no external services. The dataset, a sample profile and the SQLite database are created on first boot.

Production-style single process:

```bash
bun run build
bun run start      # app + API on http://127.0.0.1:3001
```

Requires [Bun](https://bun.sh) 1.1+. Tested on Bun 1.4.2, Windows and Linux.

Optional, and never required:

```bash
ollama pull qwen2.5:7b-instruct   # then Settings → The model → Test model
```

The model only polishes the opening line. Without it, the rules-based opener is used and the UI says so.

---

## 12. Run the hosted build (Workers + D1)

```bash
bun run build                       # React app → dist/
bun run build:worker                # worker/index.ts → worker-build/index.js
npx wrangler dev --port 8788 --ip 127.0.0.1
# open http://127.0.0.1:8788
```

`wrangler.toml` creates a local D1 database under `.wrangler/`. The deployed version uses the D1 instance provisioned for the site, and the site is deployed with `worker-build/deploy.json` (manifest, `dist/` as static assets, SPA fallback).

---

## 13. What was actually verified

Everything below was run on 5 and 6 December 2026. Nothing here is an estimate.

| Check | Command | Result |
| --- | --- | --- |
| Types (app, server, worker, scripts) | `bun run typecheck` | 0 errors |
| Frontend build | `bun run build` | 1586 modules, 258 kB JS (74 kB gzip), 0 errors |
| Worker bundle | `bun run build:worker` | ESM bundle, 0 errors |
| Hosted API, local runtime (workerd) | `bash scripts/smoke-hosted.sh` | schema + seed + auth + people |
| Hosted API, deployed preview | `BASE=https://…-preview.freebuff.site bash scripts/smoke-hosted.sh` | **34/34 checks** |
| Local Bun API | `BASE=http://127.0.0.1:3001 SMOKE_EMAIL=… SMOKE_PASS=… bash scripts/smoke-hosted.sh` | **32/32 checks**, including the guardrail rewrite (6 Dec) |
| Founder card, desktop | scripted browser check at 1200×780 | card 840×718 at top 31px, inside the viewport, body scroll locked, closes on Escape |
| Founder card, mobile | scripted browser check at 390×780 | card 366×718, inside the viewport, scrolls inside itself |
| Loading states | scripted browser check, 250 ms after navigation | "Loading your drafts…" and "Loading every send and its events…" visible before the data lands |
| Horizontal overflow | `document.documentElement.scrollWidth` at 390px | 380 of 380 — no sideways scroll on mobile |
| **First real SMTP send** | local build → a throwaway SMTP server on `127.0.0.1:2525`, guardrail on | message accepted (2,528 bytes), tool reported `transport: "smtp"`, redirected to the test inbox — ![the received message](docs/screenshots/test-email-received.png) |
| **Delivered to a real inbox (Gmail SMTP, twice)** | local build, `smtp.gmail.com:587` with an app password, guardrail on, two drafts sent from the UI | both accepted, no error: contact `to phtkgmz@gmail.com`, `intended nishchay@myjar.app` at 18:42:01Z and `intended misbah@myjar.app` at 18:59:12Z, `status: sent`, `transport: "smtp"`, `error: null` |
| The guardrail, as the user sees it | the same run, screens 5 and 6 | "Guardrail redirected this to phtkgmz@gmail.com instead of misbah@myjar.app." — and the founder's address appears only in the `intended` column of the tracker |
| Hosted CV extraction | `POST /api/profile/parse` with a one-page PDF on the preview | 331 characters read, six skills extracted |
| **Clean clone, README setup** | `git clone` → `bun install --frozen-lockfile` → typecheck, build, worker build → `bun run start` on port 3009 with an empty `DB_PATH` → smoke | 54 tracked files, every step clean, app served `200`, **32/32** on a brand-new database |
| Production deployment | `curl` on the published URL | HTML 200, CSS 200, JS 200, SPA route 200, `/api/bootstrap` 401 without a session |
| Live founder-email sample | 14 founders, first founder of 14 startups | 14/14 domains accept mail (1–8 MX hosts), 112 candidates |
| Dataset provenance | `bun run scripts/enrich.ts`, `scripts/enrich-founders.ts` | 132/148 rows with a readable source page (16 documented failures), 26 team pages read, 48 founder quotes |

The smoke suite signs in, checks the dataset counts, ranks the founder list, opens a profile, runs an MX check, creates a draft, sends it, confirms the guardrail redirected it, downloads the captured `.eml`, reads the stats, exports the CSV and confirms an unauthenticated request is refused.

Mail did leave this machine: the two Gmail rows above went through a real SMTP handshake and an authenticated submission to Google, which accepted both messages. What the repository cannot show is the inside of the inbox they landed in — that screenshot has to be taken by whoever owns the mailbox. The app-side half of that proof is screen 6, where the same message reads `To phtkgmz@gmail.com (intended misbah@myjar.app) · via smtp`.

What it does **not** cover: a model-written sentence (no Ollama on this machine — the grounded path is what ran), and a `.docx` upload on the worker (PDF is verified, DOCX goes through mammoth and I have not exercised it there).

---

## 14. Limitations

- Replies are marked by hand. No IMAP sync, so no automatic reply detection.
- One sending identity. No mailbox rotation, no warmup automation.
- The dataset is curated, not live. Roles drift; the app stamps every row with the date it was checked, and you should re-check before a real send.
- 16 of 148 company sites refuse automated fetches (403/429), so those rows keep the curated facts and an explicit "no source fetched" note.
- Prior companies and education are only present for founders whose company publishes them (48 of 292). The rest show only what is verifiable.
- Open tracking is a pixel. Apple Mail blocks most of them; replies are the number that matters.
- Sending stops at a soft daily cap and a delay between messages. There is no timezone-aware window and no background worker.
- Accounts share one workspace. Sign-up is open and the sample account always signs in, but there is no team model and no per-user partitioning of leads or sends. Registering an account never renames the demo profile; that is an edit on Your profile.
- One follow-up per campaign, not a drip sequence. Due sends are listed for you to send, not sent on a timer.
- The hosted build cannot open a mail socket, so it captures sends instead of delivering them. The local build is the one that sends for real.

---

## 15. Layout

```
server/        Bun API: routes, auth, matching, composing, email finding, mailer, extraction
worker/        The same API for Cloudflare Workers + D1
src/           React app (pages, components, types)
data/          startups.json (the dataset, no addresses) · startups.local.json (gitignored Discover cache) · app.db · outbox/
shared/        discover.ts — the free Discover pass, shared by Bun, Workers and the scripts
scripts/       enrich.ts · enrich-founders.ts (provenance) · discover.ts (address pass) · smoke-hosted.sh
docs/          METHODOLOGY.md — the written submission · screenshots/ — the run below
wrangler.toml  local runtime for the hosted build
```
