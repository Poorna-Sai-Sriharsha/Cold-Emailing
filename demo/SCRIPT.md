# Demo video — shot list and narration

**File:** `demo/founding-walkthrough.webm` (1440×900, screen recording of the deployed preview)
**App:** https://founding-cold-outreach-for-indian-startups-4md98m-preview.freebuff.site

The recording has no microphone track. Read the narration below over it, or paste it into
YouTube/Drive as captions. Timings are approximate — the order is exact.

---

## 0:00 — Today

> This is Founding. It ranks 292 founders at 148 Indian startups against your background,
> shows you why each one is relevant, and writes one grounded opening line per person.
> Everything here runs on a Cloudflare Worker with a D1 database, and nothing in the
> database is a fake placeholder.

## 0:15 — Your profile

> The only input that matters. I can upload a CV — parsed locally, no upload to a third
> party — or type it. Education, roles, skills, interests, target sectors, cities and stage
> all feed the ranker. The sample profile is loaded so you can click through immediately.

## 0:35 — Founders

> 292 founders, ranked from my profile and never from popularity. Each row carries the
> reason it is here: sector, city, shared stack. The score is on the left, the reason is
> under the name. No facts in common means zero and the bottom of the list — the tool is
> allowed to say no match.

## 0:50 — Profile view

> This is the step the brief calls the profile view, and it is the one I labelled most
> carefully. Two kinds of fact, never mixed. The curated record says the current role,
> the company, and what they build. Then **On their site** — a sentence copied verbatim
> from Zerodha's own about page, with the URL beside it, and a footer that says which page
> was checked and on what date. 48 of 292 founders have one. The rest show only the
> verifiable facts, because a guessed biography is worse than no biography.

## 1:20 — Review and send

> One email per founder. The template is fixed and editable; only the opening line is
> generated, and it can only use the facts listed under "What this email is built on" —
> here, Fintech and Bengaluru. The checks run live: subject length, word count, no banned
> AI phrases, one link, and the unsubscribe header. The guardrail is on by default, so the
> send goes to my own test inbox, with the real recipient in the subject. That is why the
> assignment says a test send is enough.

## 1:55 — Send

> Pressing send writes the contact, the captured message and the tracking pixel. On the
> hosted build the message is captured to an outbox and downloadable as a `.eml`; the
> local build is the one that speaks SMTP for real.

## 2:10 — Outreach

> Every contact with its state and its timeline. Sent, opened, clicked, replied, bounced,
> unsubscribed, failed with the error. CSV export, follow-ups that are due, and one-click
> follow-up sends. Replies are marked by hand — there is no inbox sync, so the tool never
> pretends someone answered when they did not.

## 2:30 — Close

> That is the whole loop: background, ranked people with reasons, their profile and
> background, review, send, track. The README has the architecture, the data provenance
> and every check I ran; `DATA.md` has the database and the founder-email method; and the
> methodology doc is the written submission.

---

## What the recording does and does not show

| Shown | Not shown |
| --- | --- |
| Sign-in session already established | Account creation (covered by the API suite, not filmed) |
| Real ranked data from D1, including the quoted founder sentence | CV upload (PDF/DOCX parsing is local-only) |
| Live draft with checks and the guardrail note | A real SMTP delivery — no credentials on this machine |
| A successful captured send, recorded in Outreach | A model-written opener — no Ollama running here |

Both gaps are stated in the README rather than hidden.
