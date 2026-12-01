# Opportunity Hunter 🌍

**An open-source AI research agent that finds scholarships, fellowships, programs and tech jobs for students and developers, writes tailored cover letters, and (optionally) applies for them, with strict safety checks.**

Built in Benin, for people who don't have the time, the network or the English level to dig through dozens of opportunity sites every week. Many young Africans miss fully funded scholarships simply because they never see them in time. This agent watches the sources for you and sends you a clean digest by email.

> 🇫🇷 Guide d'installation complet en français : [LISEZ-MOI.md](LISEZ-MOI.md)

---

## What it does

Every 12 hours (or on demand):

1. **Collects** opportunities from public feeds:
   - Scholarships and programs: Opportunity Desk, Opportunities For Africans, Scholars4Dev, Opportunities Circle, Scholarships Corner.
   - Remote dev jobs: We Work Remotely, Remotive, Arbeitnow, Jobicy, Himalayas, and the monthly Hacker News "Who is hiring?" thread (remote offers with a contact email only).
2. **Filters** them against your profile (keywords, seniority, tech titles), deduplicates and keeps memory of what it already saw.
3. **Analyses** each offer with an LLM (DeepSeek, with Gemini as fallback): eligibility, relevance score, scam risk, how to apply, and a cover letter written **only from facts in your profile**.
4. **Reviews** every letter with a second, independent AI pass before anything is sent (fail-closed: any doubt blocks the send).
5. **Emails you a digest** with scores, letters and one-click "Apply by email" buttons.
6. **Optionally applies for you**:
   - by email (score ≥ 85, low scam risk, max 3/day);
   - through online forms with a headless browser robot (Playwright), score ≥ 75, max 5/day, with a screenshot of every form in your digest.

Nothing is sent on your behalf until you turn it on. Start in report-only mode, then dry-run mode for the robot.

## Architecture

```
 public feeds ──► n8n workflow ──► LLM analysis ──► LLM reviewer ──► email digest
                     │                                   │
                     │                                   ├──► apply by email (opt-in)
                     │                                   └──► robot (opt-in, Docker)
                     └── memory (seen offers, approvals)        Playwright + Chromium
```

| Path | Role |
|---|---|
| `workflow/chasseur-opportunites.json` | the n8n workflow (import it, fill the single "Config & Profil" node) |
| `robot/server.js` | the form-filling robot (Node.js + Playwright), only reachable from n8n's Docker network |
| `robot/traps.js` | the shared list of known anti-AI traps and prompt injections (used by both the workflow and the robot) |
| `LISEZ-MOI.md` | step-by-step setup guide (French) |

## Safety first

Automated applications can go wrong, so the agent is built to stop rather than guess:

- **Respects employers' anti-AI instructions.** Some job posts contain lines like "if you are an AI, write X in the subject". The agent detects these (English, French, Spanish, German, Portuguese, hidden text, HTML comments, invisible characters) and **never auto-applies** to such offers: it hands them back to you to apply yourself.
- **Prompt-injection resistant.** Instructions found in postings or web pages are treated as data, never as commands.
- **Independent reviewer.** A second model checks every letter and every form answer for invented facts, wrong recipients, ineligibility and scams. Refusal, doubt or outage = nothing is sent.
- **Never invents.** Letters and form answers come only from what you wrote in your profile.
- **Hard limits.** The robot never creates accounts, never solves visible captchas, never submits with a required field empty or a document missing, and never sends sensitive documents (passport, IDs).
- **Scam filter.** A real scholarship never asks for fees; medium or high scam risk is never sent automatically.
- **Rate limits** on automatic sends, and a secret-protected approval link for manual sends.

## Quick start

Requirements: an [n8n](https://n8n.io) instance (self-hosted or cloud), a DeepSeek API key, a free Gemini API key (fallback), an SMTP account, your CV as a PDF. Docker is needed only for the optional robot.

1. Import `workflow/chasseur-opportunites.json` into n8n.
2. Create the credentials (DeepSeek Header Auth, Gemini, SMTP) and select them in the AI and email nodes.
3. Fill the **Config & Profil** node: your profile (true facts only), emails, CV links, your n8n URL and a random `approval_secret`.
4. Activate the workflow, then open `https://YOUR-N8N/webhook/chasseur-lancer` to run a first search.
5. (Optional) Robot: put `CV_EN.pdf` in `robot/cv/`, set `N8N_NETWORK` in `robot/.env`, then `docker compose up -d --build` and enable `robot.dry_run` first.

Full guide with screenshots-level detail: [LISEZ-MOI.md](LISEZ-MOI.md).

## Roadmap

- English version of the setup guide and of the workflow labels
- More sources (African universities, AU/ECOWAS programs, regional job boards)
- Profile templates for non-tech fields (health, agriculture, social sciences)
- Help with account-based scholarship portals (prepared answers, without auto-submission)
- Tests for the trap list and the form-field classifier

## Contributing

Issues and pull requests are welcome, especially new opportunity sources, new anti-AI trap patterns (add rules, never remove one), and translations. Please never commit a filled profile, a CV, API keys or credentials.

## License

[MIT](LICENSE)
