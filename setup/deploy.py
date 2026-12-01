#!/usr/bin/env python3
"""Deploy Opportunity Hunter to your n8n in one command (Python 3.9+, no dependency).

What it does, through the n8n public API:
  1. creates the credentials: Claude API key (Header Auth), SMTP, and optionally Gemini;
  2. writes your profile and settings into the "Config & Profil" node;
  3. creates the workflow (or updates it, KEEPING its memory of offers already seen);
  4. activates it, and with --run starts a first search right away.

Usage (from the repository root):
  python setup/deploy.py            # deploy or update
  python setup/deploy.py --run      # deploy, then launch a search (you get the digest by email)
  python setup/deploy.py --check    # only validate .env and config.local.json, change nothing

Inputs (never committed, see .gitignore):
  .env               copied from .env.example   : n8n URL + API key, Claude API key, SMTP
  config.local.json  copied from config.example.json : your profile, CV links, emails
"""
import json
import secrets
import sys
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WORKFLOW = ROOT / "workflow" / "chasseur-opportunites.json"
STATE = ROOT / ".deploy-state.json"
MARKER = "/*__LOCAL_CONFIG__*/null"


def fail(msg):
    print(f"\n[ERREUR] {msg}")
    sys.exit(1)


def read_env():
    path = ROOT / ".env"
    if not path.exists():
        fail("fichier .env introuvable : copie .env.example en .env et remplis-le.")
    env = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            k, v = line.split("=", 1)
            env[k.strip()] = v.strip().strip('"').strip("'")
    need = ["N8N_URL", "N8N_API_KEY", "ANTHROPIC_API_KEY", "SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASSWORD"]
    missing = [k for k in need if not env.get(k)]
    if missing:
        fail("à remplir dans .env : " + ", ".join(missing))
    env["N8N_URL"] = env["N8N_URL"].rstrip("/")
    if not env["ANTHROPIC_API_KEY"].startswith("sk-ant-"):
        print("[ATTENTION] ANTHROPIC_API_KEY ne commence pas par « sk-ant- » : vérifie que c'est bien une clé de l'API Claude.")
    return env


def read_config():
    path = ROOT / "config.local.json"
    if not path.exists():
        fail("fichier config.local.json introuvable : copie config.example.json en config.local.json et remplis-le.")
    try:
        cfg = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as e:
        fail(f"config.local.json n'est pas un JSON valide : {e}")
    cfg.pop("_comment", None)
    p = cfg.get("profile") or {}
    missing = [f"profile.{k}" for k in ("full_name", "email", "country_of_residence", "nationality", "summary") if not p.get(k)]
    if not cfg.get("cv_url_en"):
        missing.append("cv_url_en")
    email = cfg.get("email") or {}
    missing += [f"email.{k}" for k in ("from", "digest_to") if not email.get(k)]
    if missing:
        fail("à remplir dans config.local.json : " + ", ".join(missing))
    return cfg


class N8n:
    def __init__(self, url, key):
        self.base, self.key = url + "/api/v1", key

    def call(self, method, path, body=None):
        data = json.dumps(body).encode("utf-8") if body is not None else None
        req = urllib.request.Request(self.base + path, data=data, method=method, headers={
            "X-N8N-API-KEY": self.key, "Content-Type": "application/json", "Accept": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                raw = r.read().decode("utf-8")
                return json.loads(raw) if raw else {}
        except urllib.error.HTTPError as e:
            detail = e.read().decode("utf-8", "replace")[:400]
            if e.code == 401:
                fail("n8n refuse la clé API (401) : vérifie N8N_API_KEY (Settings > n8n API dans n8n).")
            raise RuntimeError(f"n8n {method} {path} -> {e.code} : {detail}") from None
        except urllib.error.URLError as e:
            fail(f"n8n injoignable à {self.base} : {e.reason}. Vérifie N8N_URL.")

    def credential(self, state, key, name, type_, data):
        """Create the credential once; reuse its id on later runs (n8n never returns secrets back)."""
        if state.get("credentials", {}).get(key):
            return state["credentials"][key]
        c = self.call("POST", "/credentials", {"name": name, "type": type_, "data": data})
        state.setdefault("credentials", {})[key] = {"id": c["id"], "name": c["name"]}
        print(f"  identifiant créé : {name}")
        return state["credentials"][key]


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")   # accents lisibles dans la console Windows
    args = set(sys.argv[1:])
    env, cfg = read_env(), read_config()
    state = json.loads(STATE.read_text(encoding="utf-8")) if STATE.exists() else {}

    # Secret of the "Apply" buttons: generated once, kept in the state file
    if not cfg.get("approval_secret") or cfg["approval_secret"] == "CHANGE-MOI":
        cfg["approval_secret"] = state.get("approval_secret") or secrets.token_urlsafe(24)
    state["approval_secret"] = cfg["approval_secret"]
    cfg["n8n_base_url"] = env["N8N_URL"]
    if env.get("GEMINI_API_KEY") and not (cfg.get("ai") or {}).get("fallback_model"):
        cfg.setdefault("ai", {})["fallback_model"] = "gemini-3.5-flash-lite"

    wf = json.loads(WORKFLOW.read_text(encoding="utf-8"))
    nodes = {n["name"]: n for n in wf["nodes"]}
    code = nodes["Config & Profil"]["parameters"]["jsCode"]
    if MARKER not in code:
        fail("le nœud « Config & Profil » du workflow ne contient pas le repère de configuration : fichier modifié ?")
    print("Configuration lue : profil de", cfg["profile"]["full_name"], "· modèle", (cfg.get("ai") or {}).get("model", "claude-opus-5-5 (défaut)"))
    if "--check" in args:
        print("OK : .env et config.local.json sont complets. Rien n'a été modifié.")
        return

    n8n = N8n(env["N8N_URL"], env["N8N_API_KEY"])
    n8n.call("GET", "/workflows?limit=1")
    print("n8n joignable :", env["N8N_URL"])

    claude = n8n.credential(state, "claude", "Claude API (Opportunity Hunter)", "httpHeaderAuth",
                            {"name": "x-api-key", "value": env["ANTHROPIC_API_KEY"]})
    secure = env.get("SMTP_SECURE", "true").lower() in ("1", "true", "yes", "oui")
    smtp = n8n.credential(state, "smtp", "SMTP (Opportunity Hunter)", "smtp", {
        "user": env["SMTP_USER"], "password": env["SMTP_PASSWORD"], "host": env["SMTP_HOST"],
        "port": int(env["SMTP_PORT"]), "secure": secure, **({} if secure else {"disableStartTls": False})})
    gemini = None
    if env.get("GEMINI_API_KEY"):
        gemini = n8n.credential(state, "gemini", "Gemini (Opportunity Hunter)", "googlePalmApi",
                                {"host": "https://generativelanguage.googleapis.com", "apiKey": env["GEMINI_API_KEY"]})
    STATE.write_text(json.dumps(state, indent=2), encoding="utf-8")

    # Credentials on the nodes + your configuration in "Config & Profil"
    for n in wf["nodes"]:
        p = n.get("parameters", {})
        if p.get("genericAuthType") == "httpHeaderAuth":
            n["credentials"] = {"httpHeaderAuth": claude}
        elif n["type"] == "n8n-nodes-base.emailSend":
            n["credentials"] = {"smtp": smtp}
        elif p.get("nodeCredentialType") == "googlePalmApi" and gemini:
            n["credentials"] = {"googlePalmApi": gemini}
    nodes["Config & Profil"]["parameters"]["jsCode"] = code.replace(MARKER, json.dumps(cfg, ensure_ascii=False, indent=2))

    body = {"name": wf["name"], "nodes": wf["nodes"], "connections": wf["connections"], "settings": wf.get("settings", {})}
    wid = state.get("workflow_id")
    if wid:
        try:
            live = n8n.call("GET", f"/workflows/{wid}")
        except RuntimeError:
            live, wid = None, None
            print("  ancien workflow introuvable : création d'un nouveau")
        if live is not None:
            sd = live.get("staticData")
            if sd:
                body["staticData"] = json.loads(sd) if isinstance(sd, str) else sd   # keep memory of seen offers
            n8n.call("PUT", f"/workflows/{wid}", body)
            print("Workflow mis à jour (mémoire conservée) :", wid)
    if not wid:
        wid = n8n.call("POST", "/workflows", body)["id"]
        state["workflow_id"] = wid
        STATE.write_text(json.dumps(state, indent=2), encoding="utf-8")
        print("Workflow créé :", wid)

    n8n.call("POST", f"/workflows/{wid}/activate")
    print("Workflow actif : une recherche toutes les 12 heures.")
    print("Ouvrir dans n8n :", f"{env['N8N_URL']}/workflow/{wid}")
    launch = f"{env['N8N_URL']}/webhook/chasseur-lancer"
    if "--run" in args:
        try:
            with urllib.request.urlopen(launch, timeout=60) as r:
                print("Recherche lancée :", r.read().decode("utf-8", "replace")[:200])
            print("Le récapitulatif arrivera par email à", cfg["email"]["digest_to"], "dans quelques minutes.")
        except urllib.error.URLError as e:
            print(f"[ATTENTION] lancement impossible ({e}). Ouvre {launch} dans ton navigateur.")
    else:
        print("Lancer une recherche maintenant :", launch)
    print("\nRien n'est envoyé à ta place tant que auto_apply.enabled et robot.enabled restent à false.")


if __name__ == "__main__":
    main()
