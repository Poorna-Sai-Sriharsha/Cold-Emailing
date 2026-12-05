# Founding

**Cold outreach for people who want to work at Indian startups.**

You add your background. Founding ranks 292 founders at 148 Indian startups against it, shows you *why* each one is relevant, writes one grounded opening line per person, and lets you review, edit and send — from an inbox you control, one email at a time.

Built as a Proofr internship assignment, with [Mapped](https://mpped.com) as the reference product. Mapped does this for investment banking recruiting in the US. This does it for engineering and product roles at Indian startups, against a database I built myself.

---

## Run it

```bash
bun install
bun run dev        # API on :3001, app on :5173
```

Then open **http://127.0.0.1:5173** and create your account — the first account owns the workspace.

Nothing else is required. No API keys, no external services. The startup dataset, a sample profile and a seeded SQLite database are created on first boot.

Production-style single process:

```bash
bun run build
bun run start      # serves the built app + API on http://127.0.0.1:3001
```

Requires [Bun](https://bun.sh) 1.1+. Tested on Bun 1.4.2, Windows and Linux.

---

## What is in it

| Screen | What it does |
| --- | --- |
| **Your account** | Sign up or sign in. One workspace per install, PBKDF2-SHA256 password, HttpOnly session cookie. Every `/api` route is closed without it. |
| **Your profile** | Upload a CV (PDF/DOCX/TXT) or type. Facts are extracted locally into education, roles, skills, interests, target sectors, cities and stage. No model, no API key, no upload. |
| **Founders** | All 292 founders ranked by a score built only from facts you share, with the reason shown and a point value per reason. Filter by sector, city, stage, hiring, score. Click any row for their profile. **Import your own leads** from a CSV — they join the same pool and are always draftable. |
| **Profile view** | The founder, the startup, what they build, what stands out, every match reason with its evidence, email candidates with live checks, contact history. |
| **Review & send** | One email per founder: a fixed, editable template plus one generated opening line. Word/link/spam-phrase checks, a preview as the recipient, and a send button that respects the guardrail. **Campaign** grouping, a campaign-level template and a follow-up template live at the top. |
| **Outreach** | Every contact with its state — sent, opened, clicked, replied, bounced, unsubscribed, **failed (with the error)** — its timeline, CSV export, **follow-ups due** and one-click follow-up sends. |
| **Settings** | Sender identity, test-inbox guardrail, SMTP, the local model endpoint, and the template. |

### The three things that make it more than a mail merge

1. **Every match is a fact.** Seven signals, each with a weight and a sentence: sector, city, stack overlap, interests, stage, hiring, industry adjacency. No overlap means a score of 0 and bottom of the list — the tool says "few things in common" rather than inventing a reason. "Open to hiring" is a 3-point tiebreaker that only applies once something else already connects you.
2. **The generated sentence is grounded.** The opener can only use the facts the ranker selected. If a local model writes something that mentions no shared fact, contains a banned phrase, or runs long, it is thrown away and a deterministic line written from those same facts is used instead. The UI shows which facts the email was built on.
3. **Nothing sends by accident.** The guardrail (on by default) redirects every message to one inbox you own and prefixes the subject with `[test → intended@address]`. With no SMTP configured, sends are captured to `data/outbox/*.eml` so the whole loop — drafts, sends, opens, clicks, unsubscribe — still runs without touching an inbox.

---

## Architecture

```
 Browser (React + Vite + Tailwind)
        │  fetch /api/*
        ▼
 Hono on Bun ──────────────────────────────────────────
   ├── matching     server/match.ts     score + reasons from profile × startup
   ├── composing    server/compose.ts   template, grounded opener, model, checks
   ├── finding      server/emailfind.ts name+domain patterns, MX, SMTP RCPT
   ├── sending      server/mailer.ts    nodemailer | capture-to-outbox, tracking
   └── extraction   server/extract.ts   CV text → structured facts
        │
        ▼
 SQLite (data/app.db)  +  curated dataset (data/startups.json)
```

One process, one file of state, no cloud dependencies. The model is optional and local:

```bash
ollama pull qwen2.5:7b-instruct
ollama serve
# Settings → The model → Test model
```

Any OpenAI-compatible server works too — point the base URL at it and switch the protocol.

---

## The database

148 startups, 292 founders, hand-curated. See **[DATA.md](DATA.md)** for how it was sourced, the selection criteria, and the founder-email approach with real per-1,000 costs.

Emails are deliberately **not** stored as fact. `harshil@razorpay.com` is generated from a name and a domain, then checked against DNS. The UI labels every candidate "pattern guess — not verified" until you run a check.

---

## Layout

```
server/        API, matching, composing, email finding, mailer, CV extraction
src/           React app (pages, components, types)
data/          startups.json (the dataset) · app.db (created at boot) · outbox/
docs/          METHODOLOGY.md — the written submission
scripts/       (none — the app seeds itself)
```

## Honest limitations

- Replies are marked by hand. There is no IMAP sync, so the tool never guesses whether someone answered.
- One sending identity. No mailbox rotation, no warmup automation.
- The dataset is curated, not live. Roles change; re-check before a real send.
- Open tracking is a pixel: Apple Mail blocks most of them. Replies are the number that matters.
- Sending stops at a soft daily cap and a delay between messages; there is no timezone-aware send window and no background worker.
- One account per install — the account gates the workspace, but there is no team model or per-user data partitioning.
- One follow-up per campaign, not a drip sequence. Due sends are listed for you to send, not sent on a timer.

`docs/METHODOLOGY.md` covers the trade-offs, the costs, and what I would build next.
