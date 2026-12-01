# Opportunity Hunter 🌍

**An open-source AI research agent, powered by Claude, that finds scholarships, fellowships, programs and tech jobs for students and developers, writes tailored cover letters, and (optionally) applies for them, with strict safety checks.**

Built in Benin, for people who don't have the time, the network or the English level to dig through dozens of opportunity sites every week. Many young Africans miss fully funded scholarships simply because they never see them in time. This agent watches the sources for you and sends you a clean digest by email.

> 🇫🇷 Guide d'installation complet en français : [LISEZ-MOI.md](LISEZ-MOI.md)

---

## What it does

Every 12 hours (or on demand), on n8n or [directly on your computer](#-run-it-locally-without-n8n):

1. **Collects** opportunities from public feeds:
   - scholarships and programs: Opportunity Desk, Opportunities For Africans, Scholars4Dev, Opportunities Circle, Scholarships Corner;
   - remote dev jobs: We Work Remotely, Remotive, Arbeitnow, Jobicy, Himalayas, and the monthly Hacker News "Who is hiring?" thread (only remote offers with a contact email).
2. **Filters** them against your profile (keywords, seniority, tech titles), deduplicates them and remembers what it already saw.
3. **Analyses** each offer with **Claude**:
   - eligibility, relevance score, scam risk and how to apply;
   - a cover letter written **only from facts in your profile**;
   - structured output, so the answer always follows the schema.
4. **Reviews** every letter with a second, independent Claude call before anything is sent. It is fail-closed: any doubt blocks the send.
5. **Emails you a digest** with scores, letters and one-click "Apply by email" buttons.
6. **Optionally applies for you**:
   - by email: score ≥ 85, low scam risk, at most 3 per day;
   - through online forms, with a headless browser robot (Playwright + the Anthropic SDK): score ≥ 75, at most 5 per day, with a screenshot of every form in your digest.

Nothing is sent on your behalf until you turn it on.

## 🚀 Deploy with Claude Code (recommended)

The repository includes a [`CLAUDE.md`](CLAUDE.md) that teaches [Claude Code](https://claude.com/claude-code) how to deploy and operate the agent. You don't need to know n8n.

**1. Get the code and start Claude Code in it:**
```bash
git clone https://github.com/Dagbegnon229/opportunity-hunter.git
cd opportunity-hunter
claude
```

**2. Paste this prompt** (put your CV PDF in the folder first):
```text
Deploy Opportunity Hunter for me by following CLAUDE.md.
My CV is ./my-cv.pdf. I'm looking for fully funded master's scholarships
and remote junior developer jobs. Draft my profile from the CV, show it to me
before deploying, and keep everything in report-only mode for now.
```
Claude Code then:
- asks for your n8n URL, your Claude API key and your SMTP settings (you paste the keys into `.env` yourself);
- drafts `config.local.json` from your CV and asks you to confirm it;
- runs `python setup/deploy.py --check`, then `python setup/deploy.py --run`;
- tells you where to look if the first digest doesn't arrive.

**3. Later prompts you can use:**

| You want to | Prompt |
|---|---|
| Run a search now | `Run a search now.` |
| Fix your profile | `Update my profile: I just finished my bachelor's degree in June 2026. Redeploy.` |
| Turn on automatic email applications | `I've read a few digests and they look right. Turn on automatic email applications.` |
| Install the form-filling robot | `Install the form-filling robot on my server in dry-run mode, following CLAUDE.md.` |
| Spend less | `Switch the analysis to claude-haiku-5-5 and keep Opus for the reviewer.` |
| Update to the latest version | `Pull the latest version and redeploy without losing the workflow's memory.` |

## 💻 Run it locally, without n8n

You don't need n8n, a server or a domain. `local/run.mjs` runs the very same workflow on your computer: same sources, same filters, same Claude prompts, same safety checks.

Requirements: [Node.js 20+](https://nodejs.org) and a Claude API key.

```bash
cd local && npm install && cd ..
cp .env.example .env                       # put ANTHROPIC_API_KEY in it (SMTP is optional)
cp config.example.json config.local.json   # your profile (true facts only)
node local/run.mjs                         # one search now
```

| Command | What it does |
|---|---|
| `node local/run.mjs` | one search, then exits; the digest is saved in `data/reports/` (open it in your browser) |
| `node local/run.mjs --serve` | stays on: a search every 12 hours, and the digest's "Apply" buttons work at http://localhost:5678 |
| `node local/run.mjs --apply 12` | applies by email to opportunity #12, with the same checks as the button |

Good to know:
- **Without SMTP settings**, nothing leaves your computer: the digest is kept in `data/reports/` and a copy of the email in `data/outbox/`. Applying by email does need SMTP; without it, the application is refused, never marked as sent.
- In `config.local.json`, `cv_url_en` can be a local file, such as `"cv/CV_EN.pdf"`.
- The memory (offers already seen, letters) is in `data/memory.json`, which is git-ignored.
- **The robot also runs locally, without Docker.** Run `cd robot && npm install && npx playwright install chromium` once, put your CV in `robot/cv/CV_EN.pdf`, and set `"robot": {"enabled": true, "dry_run": true}`. `run.mjs` then starts it by itself.
- Or simply ask Claude Code: `Run it locally on my computer, without n8n, following CLAUDE.md.`

## Deploy by hand (one command)

Requirements:
- Python 3.9+;
- an [n8n](https://n8n.io) instance: self-hosted or n8n Cloud;
- a [Claude API key](https://platform.claude.com/settings/keys);
- an SMTP account (Gmail with an App Password works);
- your CV as a PDF, reachable through a direct-download link.

```bash
cp .env.example .env                       # n8n URL + API key, Claude API key, SMTP
cp config.example.json config.local.json   # your profile (true facts only), CV links, emails
python setup/deploy.py --check             # validates both files, changes nothing
python setup/deploy.py --run               # credentials + workflow + activation + first search
```

Running `python setup/deploy.py` again later updates the same workflow and keeps its memory of offers already seen.

Prefer clicking through n8n? Import `workflow/chasseur-opportunites.json` and follow [LISEZ-MOI.md](LISEZ-MOI.md).

## Architecture

```
 public feeds ──► n8n workflow ──► Claude: analysis + letter ──► Claude: independent review ──► email digest
                     │                                                    │
                     │                                                    ├──► apply by email (opt-in)
                     │                                                    └──► robot (opt-in, Docker)
                     └── memory (seen offers, approvals)                       Playwright + Claude
```

| Path | Role |
|---|---|
| `workflow/chasseur-opportunites.json` | the n8n workflow |
| `setup/deploy.py` | one-command deploy through the n8n API (no dependency) |
| `local/run.mjs` | runs the same workflow on your computer, without n8n |
| `CLAUDE.md` | operating manual for Claude Code |
| `robot/server.js` | the form-filling robot (Node.js + Playwright + `@anthropic-ai/sdk`), only reachable from n8n's Docker network |
| `robot/llm.js` | shared Claude request and response helpers, used by the workflow and the robot |
| `robot/traps.js` | shared list of known anti-AI traps and prompt injections |

## How it uses Claude

| Step | Model (default) | Settings |
|---|---|---|
| Analysis + cover letter | `claude-opus-5-5` | adaptive thinking, effort `medium`, strict JSON schema output |
| Independent review before any send | `claude-opus-5-5` | effort `high`, fail-closed |
| Robot: filling a form | same as analysis | effort `low`, strict JSON schema |
| Robot: reviewing its own answers before clicking Submit | same as review | effort `high`, fail-closed |

The calls use the server-side refusal fallback (`fallbacks: "default"`). A refusal or a truncated answer is treated as a failure, so nothing is sent.

**Cost** depends on how many offers pass the filters. With the defaults (up to 30 offers per run, 2 runs a day), expect **a few dollars a day with Opus** and **a few cents a day with `claude-haiku-5-5`** for the analysis. Lower `ai.max_evaluations_per_run` to spend less, and watch your usage in the Claude Console.

DeepSeek is also supported: use a `deepseek-…` model name, with an `Authorization: Bearer` credential.

## Safety first

Automated applications can go wrong, so the agent is built to stop rather than guess:

- **Respects employers' anti-AI instructions.** Some job posts contain lines like "if you are an AI, write X in the subject". The agent detects them (English, French, Spanish, German, Portuguese, hidden text, HTML comments, invisible characters) and **never auto-applies** to such offers: it hands them back to you so you apply yourself.
- **Resists prompt injection.** Instructions found in postings or web pages are treated as data, never as commands.
- **Independent reviewer.** A second Claude call checks every letter and every form answer for invented facts, wrong recipients, ineligibility and scams. A refusal, a doubt or an outage means nothing is sent.
- **Never invents.** Letters and form answers come only from what you wrote in your profile.
- **Hard limits.** The robot never creates accounts, never solves visible captchas, never submits a form with a required field empty or a document missing, and never sends sensitive documents (passport, IDs).
- **Scam filter.** A real scholarship never asks for fees. Offers with medium or high scam risk are never sent automatically.
- **Rate limits** on automatic sends, and a secret-protected approval link for manual sends.

## Roadmap

- English version of the setup guide and of the workflow labels
- More sources (African universities, AU/ECOWAS programs, regional job boards)
- Profile templates for non-tech fields (health, agriculture, social sciences)
- Help with scholarship portals that require an account (prepared answers, without auto-submission)
- Automated tests for the trap list, the form-field classifier and the deploy script

## Contributing

Issues and pull requests are welcome. We especially want:
- new opportunity sources;
- new anti-AI trap patterns (add rules, never remove one);
- translations.

Please never commit a filled profile, a CV, API keys or credentials.

## License

[MIT](LICENSE)
