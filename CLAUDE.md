# CLAUDE.md: instructions for Claude Code

This repository is **Opportunity Hunter**: an n8n workflow (which also runs **without n8n**, locally, through `local/run.mjs`) + an optional Playwright robot that find scholarships, fellowships and tech jobs, write cover letters with the **Claude API**, review them with a second Claude call, and email a digest. You (Claude Code) are expected to **deploy it for the user end to end** when asked.

Always answer the user in **their language** (many users write in French).

## Repository map

| Path | What it is |
|---|---|
| `workflow/chasseur-opportunites.json` | the n8n workflow (52 nodes). Do not hand-edit; `setup/deploy.py` injects the user's config into it at deploy time |
| `setup/deploy.py` | one-command deploy through the n8n public API (credentials, config, create/update, activate, `--run`) |
| `.env.example` → `.env` | n8n URL + API key, Claude API key, SMTP (secrets, git-ignored) |
| `config.example.json` → `config.local.json` | the user's profile, CV links, emails, options (personal data, git-ignored) |
| `local/run.mjs` | **local mode without n8n**: executes the same workflow JSON on the user's computer (Node 20+) |
| `robot/` | optional form-filling robot (Docker, Node 22, Playwright, `@anthropic-ai/sdk`) |
| `robot/llm.js` | shared Claude/DeepSeek request + response helpers (used by n8n nodes and the robot) |
| `robot/traps.js` | shared list of anti-AI traps and prompt-injection patterns |
| `LISEZ-MOI.md` | manual setup guide in French |

## Deployment procedure (follow in order)

1. **Check prerequisites.** First ask how the user wants to run it, if they did not say:
   - **locally on their computer, without n8n** (simplest; searches run while the PC is on): follow "Local mode" below instead of steps 4–5;
   - **on n8n** (always on): `python --version` (3.9+) and an **n8n** instance. If they have none, offer:
     - n8n Cloud (https://n8n.io), simple; the robot is then not available;
     - self-hosted with Docker on a VPS: `docker volume create n8n_data && docker run -d --name n8n --restart unless-stopped -p 5678:5678 -e N8N_HOST=<domain> -e WEBHOOK_URL=https://<domain>/ -v n8n_data:/home/node/.n8n docker.n8n.io/n8nio/n8n`, behind a reverse proxy with HTTPS (Caddy or Traefik). Don't expose it without HTTPS.
2. **Collect what you need from the user.** Ask in one message, not one item at a time:
   - n8n URL, and an n8n API key (n8n → Settings → n8n API → Create an API key);
   - a Claude API key (https://platform.claude.com/settings/keys);
   - SMTP details (Gmail: `smtp.gmail.com`, port 465, an App Password from https://myaccount.google.com/apppasswords);
   - their CV as a PDF (a local path) and a **direct-download link** to it (Google Drive: `https://drive.google.com/uc?export=download&id=<FILE_ID>`);
   - what they are looking for (scholarships, remote jobs, fields, countries).

   **Secrets:** ask the user to paste the keys **directly into `.env`** themselves (create it from `.env.example` and open it for them). Never echo a key back in chat, never commit it, and never write it anywhere except `.env`.
3. **Build `config.local.json`** from `config.example.json`.
   - If the user gave a CV PDF, read it and draft the `profile` from it.
   - **Only facts that are in the CV or that the user told you.** Never invent or embellish a degree, a number, an employer or a skill: the letters are written from this profile and sent in the user's name.
   - Show the drafted profile to the user and get an explicit OK before deploying.
   - Adapt `keywords` (in the workflow defaults) only if the user is outside tech; you can set them in `config.local.json` under `"keywords"`.
4. **Validate, then deploy:**
   ```bash
   python setup/deploy.py --check     # validates .env and config.local.json, changes nothing
   python setup/deploy.py --run       # creates credentials + workflow, activates it, starts a first search
   ```
   Re-running `python setup/deploy.py` later **updates** the same workflow and **keeps its memory** (offers already seen). The ids are in `.deploy-state.json` (git-ignored).
5. **Verify.** Tell the user to check their inbox (and spam) for the digest within ~10 minutes. If nothing arrives, open the workflow's **Executions** tab in n8n (the URL is printed by the script) and read the failing node:
   - `IA · analyse + lettre` 401: wrong Claude key;
   - 400: read the message, often a model id;
   - `Email · rapport` error: SMTP settings or Gmail App Password.
6. **Safe defaults.** The deployment starts in **report-only mode**: `auto_apply.enabled=false`, `robot.enabled=false`. Turn on automatic sending **only when the user explicitly asks**, after they have read a few digests. Then set `"auto_apply": {"enabled": true}` in `config.local.json` and redeploy.

## Local mode (no n8n)

`local/run.mjs` reads `workflow/chasseur-opportunites.json` and runs its nodes itself (the Code nodes, RSS, HTTP, IF, merge, email). Never fork the logic into it: change the workflow, and both modes follow.

1. `node --version` (20+). Then `cd local && npm install`.
2. `.env`: only `ANTHROPIC_API_KEY` is required. SMTP is optional: without it, digests go to `data/reports/` (HTML) and `data/outbox/` (.eml), and email applications are **refused** (never marked as sent). `N8N_*` are not used.
3. `config.local.json`: same as the n8n mode (step 3 below). `cv_url_en` / `cv_url_fr` may be local paths (e.g. `cv/CV_EN.pdf`). `n8n_base_url` and `approval_secret` are set automatically.
4. Run:
   ```bash
   node local/run.mjs            # one search, then exit; prints the path of the digest
   node local/run.mjs --serve    # every 12 h + "Apply" buttons on http://localhost:5678 (127.0.0.1 only)
   node local/run.mjs --apply 12 # apply by email to opportunity #12 (needs SMTP)
   ```
5. Open the digest from `data/reports/` for the user. Memory is in `data/memory.json` (git-ignored); deleting it resets the "already seen" list.
6. To keep it running, suggest a scheduled task (Windows Task Scheduler, cron, launchd) that runs `node local/run.mjs`, or leave `--serve` open.

Robot in local mode (no Docker): `cd robot && npm install && npx playwright install chromium`, CV in `robot/cv/CV_EN.pdf`, then `"robot": {"enabled": true, "dry_run": true}`. `run.mjs` starts it on 127.0.0.1:3000 when needed (or set `ROBOT_URL` in `.env` to use one already running).

Errors: a failed Claude call shows in the terminal and in the digest as an analysis error. 401 = wrong key; 400 = read the message (often a model id).

## Optional: the form-filling robot (self-hosted n8n with Docker only)

For the local mode, see "Local mode" above.

On a server that runs n8n:
```bash
git clone <this repo> && cd opportunity-hunter/robot
cp /path/to/CV_EN.pdf cv/CV_EN.pdf            # required (CV_FR.pdf optional)
docker inspect <n8n_container> --format '{{json .NetworkSettings.Networks}}'   # first key = network name
echo "N8N_NETWORK=<network_name>" > .env
docker compose up -d --build
docker logs robot-candidature                  # expect "robot prêt sur le port 3000"
```
Then set `"robot": {"enabled": true, "dry_run": true}` in `config.local.json` and redeploy. In dry-run mode the robot fills forms **without submitting** and attaches screenshots to the digest. Switch `dry_run` to `false` only on the user's explicit request after they have checked those screenshots.

The robot is never exposed to the internet: only n8n reaches it, at `http://robot-candidature:3000`. It needs about 1.2 GB of RAM while working.

## Model and cost

- Default model: `claude-opus-5-5` for analysis and for the reviewer, with adaptive thinking:
  - effort `medium` for analysis (`ai.effort`);
  - effort `high` for the review (`ai.review_effort`).
- Requests use structured outputs (`output_config.format` with a strict JSON schema) and the server-side refusal fallback (`fallbacks: "default"`).
- If the user wants to spend less, they can set `"ai": {"model": "claude-haiku-5-5"}` and keep Opus for `review_model`. Explain the trade-off (weaker letters, much lower cost) and let them choose. Fewer offers per run (`ai.max_evaluations_per_run`) also lowers cost.
- DeepSeek also works: set the model to `deepseek-…`, and set the Header Auth credential to `Authorization: Bearer <key>`.

## Rules you must keep

- **Never remove or weaken a safety check:**
  - the anti-AI trap detection (`robot/traps.js`, `TRAP_*` regexes);
  - the independent reviewer (fail-closed);
  - the robot's refusals (accounts, visible captchas, missing required fields, honeypot fields).
  You may add trap rules, never delete them.
- Never send an application, enable `auto_apply`, or set `robot.dry_run=false` without the user's explicit request.
- Never put passports, ID numbers or other sensitive documents in the profile or the robot's `cv/` folder.
- Never commit `.env`, `config.local.json`, `.deploy-state.json`, CVs or any filled profile.
- When testing changes to the workflow on a real n8n, use a temporary workflow and delete it afterwards.

## Common requests and what to run

| User says | Do |
|---|---|
| "Deploy it" / "installe-le" | the full procedure above |
| "Run it locally" / "en local sur mon PC" / "sans n8n" | the "Local mode" section: `cd local && npm install`, `.env` with the Claude key, `config.local.json`, then `node local/run.mjs` |
| "Update my profile" | edit `config.local.json`, show the diff, then `python setup/deploy.py` |
| "Run a search now" | local mode: `node local/run.mjs`; n8n: `python setup/deploy.py --run` |
| "Apply automatically by email" | confirm with the user, set `auto_apply.enabled=true`, redeploy |
| "Install the robot" | the robot section; always start with `dry_run: true` |
| "Use a cheaper model" | `ai.model` to `claude-haiku-5-5` (explain the trade-off), redeploy |
| "Update to the latest version" | `git pull`, then `python setup/deploy.py`; the memory is kept. Rebuild the robot if `robot/` changed |
