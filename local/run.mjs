#!/usr/bin/env node
// =====================================================================================
//  Opportunity Hunter: LOCAL MODE, on your own computer, without n8n.
//
//  Runs the very same workflow (workflow/chasseur-opportunites.json): same sources, same
//  filters, same Claude prompts, same safety checks. The workflow's nodes are executed by
//  this small engine instead of n8n.
//
//    node local/run.mjs              one search now, then exit (the digest is saved in data/reports/)
//    node local/run.mjs --serve      stays on: a search every 12 h + working "Apply" buttons (http://localhost:5678)
//    node local/run.mjs --apply 12   apply by email to opportunity #12 (same checks as the button)
//
//  Reads .env (ANTHROPIC_API_KEY, optional SMTP_*) and config.local.json, like setup/deploy.py.
//  Without SMTP settings, nothing is emailed: messages are written to data/outbox/ as .eml files.
// =====================================================================================
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import Anthropic from '@anthropic-ai/sdk';
import Parser from 'rss-parser';
import nodemailer from 'nodemailer';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'data');
const MEMORY = path.join(DATA, 'memory.json');
const PORT = Number(process.env.PORT || 5678);
const log = (...a) => console.log(new Date().toLocaleTimeString(), ...a);
const fail = (msg) => { console.error('\n[ERREUR] ' + msg); process.exit(1); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// ---------- settings ----------
const envFile = path.join(ROOT, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !line.trim().startsWith('#') && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
const env = (k) => (process.env[k] || '').trim();
const cfgFile = path.join(ROOT, 'config.local.json');
if (!fs.existsSync(cfgFile)) fail('config.local.json introuvable : copie config.example.json en config.local.json et remplis-le.');
let local;
try { local = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); } catch (e) { fail('config.local.json n\'est pas un JSON valide : ' + e.message); }
delete local._comment;

fs.mkdirSync(DATA, { recursive: true });
const memory = fs.existsSync(MEMORY) ? JSON.parse(fs.readFileSync(MEMORY, 'utf8')) : {};
memory.staticData ??= { global: {} };
memory.approval_secret ??= crypto.randomBytes(18).toString('base64url');
const saveMemory = () => fs.writeFileSync(MEMORY, JSON.stringify(memory, null, 1));
local.n8n_base_url = `http://localhost:${PORT}`;
if (!local.approval_secret || local.approval_secret === 'CHANGE-MOI') local.approval_secret = memory.approval_secret;

const model = local.ai?.model || 'claude-opus-5-5';
if (/^claude-/.test(model) && !env('ANTHROPIC_API_KEY')) fail('ANTHROPIC_API_KEY manquante dans .env (clé sur https://platform.claude.com/settings/keys).');
if (/^deepseek/.test(model) && !env('DEEPSEEK_API_KEY')) fail('DEEPSEEK_API_KEY manquante dans .env.');
const ROBOT_URL = (env('ROBOT_URL') || 'http://127.0.0.1:3000').replace(/\/$/, '');
const anthropic = env('ANTHROPIC_API_KEY') ? new Anthropic({ apiKey: env('ANTHROPIC_API_KEY'), maxRetries: 4, timeout: 300000 }) : null;

// ---------- workflow ----------
const wf = JSON.parse(fs.readFileSync(path.join(ROOT, 'workflow', 'chasseur-opportunites.json'), 'utf8'));
const NODES = Object.fromEntries(wf.nodes.map(n => [n.name, n]));
const CONNS = wf.connections;
const MARKER = '/*__LOCAL_CONFIG__*/null';
const cfgNode = NODES['Config & Profil'].parameters;
if (!cfgNode.jsCode.includes(MARKER)) fail('le nœud « Config & Profil » ne contient pas le repère de configuration.');
cfgNode.jsCode = cfgNode.jsCode.replace(MARKER, JSON.stringify(local));
const parentsOf = (name) => Object.entries(CONNS).filter(([, c]) => (c.main || []).some(o => (o || []).some(x => x.node === name))).map(([p]) => p);

// ---------- n8n-style expressions:  "={{ $json.x }}"  or  "=text {{ expr }} text" ----------
function evaluate(value, ctx) {
  if (typeof value !== 'string' || !value.startsWith('=')) return value;
  const tpl = value.slice(1);
  const run = (expr) => new Function('$json', '$', '$binary', `return (${expr});`)(ctx.json, ctx.$, ctx.binary);
  const whole = tpl.match(/^\s*\{\{([\s\S]*)\}\}\s*$/);
  if (whole && !whole[1].includes('}}')) return run(whole[1]);
  return tpl.replace(/\{\{([\s\S]*?)\}\}/g, (m, expr) => { const v = run(expr); return v === undefined || v === null ? '' : String(v); });
}

// ---------- one execution of the graph, from a trigger node ----------
async function execute(trigger, triggerItems) {
  const out = { [trigger]: [triggerItems] };
  const executed = new Set([trigger]);
  let webhookResponse = null;

  const ref = (i) => (name) => {
    const items = out[name]?.[0] || [];
    return { first: () => items[0], last: () => items[items.length - 1], all: () => items,
      get item() { return items[i] ?? items[0]; }, isExecuted: executed.has(name) };
  };

  // nodes reachable from the trigger, run as soon as all their reachable parents are done
  const reach = new Set(); const stack = [trigger];
  while (stack.length) {
    const n = stack.pop(); if (reach.has(n)) continue; reach.add(n);
    for (const o of CONNS[n]?.main || []) for (const c of o || []) stack.push(c.node);
  }
  const pending = new Map();
  for (const n of reach) if (n !== trigger) pending.set(n, { inputs: [], waiting: new Set(parentsOf(n).filter(p => reach.has(p))) });
  let ready = [];
  const deliver = (from) => (CONNS[from]?.main || []).forEach((o, oi) => (o || []).forEach(c => {
    const p = pending.get(c.node); if (!p) return;
    (p.inputs[c.index || 0] ??= []).push(...(out[from]?.[oi] || []));
    p.waiting.delete(from);
    if (!p.waiting.size && !ready.includes(c.node)) ready.push(c.node);
  }));
  deliver(trigger);

  while (ready.length) {
    const batch = ready; ready = [];
    await Promise.all(batch.map(async (name) => {
      const node = NODES[name];
      const p = pending.get(name);
      const items = node.type.endsWith('.merge') ? p.inputs.flatMap(x => x || []) : (p.inputs[0] || []);
      if (!items.length) { out[name] = []; deliver(name); return; }   // like n8n: no input item, node not run
      let result;
      try { result = await runNode(node, items, ref, (r) => { webhookResponse = r; }); }
      catch (e) {
        if (node.onError === 'continueRegularOutput') result = [[{ json: { error: { message: String(e.message || e) } } }]];
        else { log(`⚠️  ${name} : ${e.message}`); result = []; }
      }
      if (node.alwaysOutputData && !(result[0] || []).length) result[0] = [{ json: {} }];
      out[name] = result; executed.add(name);
      deliver(name);
    }));
  }
  saveMemory();
  return { out, webhookResponse };
}

// ---------- node types ----------
const rss = new Parser({ timeout: 30000, headers: { 'User-Agent': 'Mozilla/5.0 (Opportunity Hunter; +https://github.com/Dagbegnon229/opportunity-hunter)' } });

async function runNode(node, items, ref, setResponse) {
  const P = node.parameters || {};
  const type = node.type.split('.').pop();
  switch (type) {
    case 'code': {
      const fn = new Function('$', '$input', '$getWorkflowStaticData', `return (async () => {\n${P.jsCode}\n})();`);
      const res = await fn(ref(0), { all: () => items, first: () => items[0] }, () => memory.staticData.global);
      return [(Array.isArray(res) ? res : [res]).map(x => (x && x.json ? x : { json: x }))];
    }
    case 'merge': return [items];
    case 'if': {
      const yes = [], no = [];
      items.forEach((it, i) => {
        const ctx = { json: it.json, $: ref(i), binary: it.binary };
        const ok = (P.conditions?.conditions || []).every(c => Boolean(evaluate(c.leftValue, ctx)));
        (ok ? yes : no).push(it);
      });
      return [yes, no];
    }
    case 'rssFeedRead': {
      const feed = await rss.parseURL(evaluate(P.url, { json: items[0].json, $: ref(0) }));
      return [feed.items.map(json => ({ json }))];
    }
    case 'httpRequest': return [await perItem(node, items, (it, i) => httpItem(node, it, ref(i)))];
    case 'emailSend': return [await perItem(node, items, async (it, i) => [await sendEmail(node, it, ref(i))])];
    case 'respondToWebhook': {
      const it = items[0];
      const headers = Object.fromEntries((P.options?.responseHeaders?.entries || []).map(h => [h.name, h.value]));
      setResponse({ body: String(evaluate(P.responseBody, { json: it.json, $: ref(0) }) ?? ''), headers });
      return [items];
    }
    case 'stickyNote': case 'webhook': case 'scheduleTrigger': return [items];
    default: throw new Error(`type de nœud non géré en local : ${node.type}`);
  }
}

// Like n8n: each item is processed (and retried) on its own; with "continue on error", a failed item
// becomes { error } and the others go on.
async function perItem(node, items, fn) {
  const res = [];
  const tries = node.retryOnFail ? (node.maxTries || 3) : 1;
  for (let i = 0; i < items.length; i++) {
    for (let t = 1; t <= tries; t++) {
      try { res.push(...await fn(items[i], i)); break; }
      catch (e) {
        if (t < tries) { await sleep(node.waitBetweenTries || 1000); continue; }
        if (node.onError !== 'continueRegularOutput') throw e;
        res.push({ json: { error: { message: String(e.message || e) } } });
      }
    }
  }
  return res;
}

async function httpItem(node, item, $) {
  const P = node.parameters || {};
  const ctx = { json: item.json, $, binary: item.binary };
  let url = String(evaluate(P.url, ctx)).replace('http://robot-candidature:3000', ROBOT_URL);
  const timeout = P.options?.timeout || 120000;
  const asFile = P.options?.response?.response?.responseFormat === 'file';

  // CV given as a local file path (local mode only)
  if (asFile && !/^https?:/i.test(url)) {
    const file = path.resolve(ROOT, url);
    if (!fs.existsSync(file)) throw new Error(`fichier introuvable : ${file}`);
    return [{ json: {}, binary: { data: { data: fs.readFileSync(file).toString('base64'), mimeType: 'application/pdf', fileName: path.basename(file) } } }];
  }
  const body = P.sendBody ? JSON.parse(String(evaluate(P.jsonBody, ctx))) : undefined;

  // Claude: official SDK
  if (url.startsWith('https://api.anthropic.com/')) {
    if (!anthropic) throw new Error('ANTHROPIC_API_KEY manquante');
    const msg = body.fallbacks
      ? await anthropic.beta.messages.create({ ...body, betas: ['server-side-fallback-2026-07-01'] })
      : await anthropic.messages.create(body);
    return [{ json: JSON.parse(JSON.stringify(msg)) }];
  }

  const headers = { 'User-Agent': 'Mozilla/5.0 (Opportunity Hunter)' };
  if (body) headers['content-type'] = 'application/json';
  if (P.genericAuthType === 'httpHeaderAuth') {
    if (url.startsWith('https://api.deepseek.com/') || (url.startsWith(ROBOT_URL) && /^deepseek/.test(model))) headers.authorization = `Bearer ${env('DEEPSEEK_API_KEY')}`;
    else headers['x-api-key'] = env('ANTHROPIC_API_KEY');
  }
  if (P.nodeCredentialType === 'googlePalmApi') headers['x-goog-api-key'] = env('GEMINI_API_KEY');
  const r = await fetch(url, { method: P.method || 'GET', headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeout) });
  if (asFile) {
    if (!r.ok) throw new Error(`${r.status} ${url}`);
    const buf = Buffer.from(await r.arrayBuffer());
    return [{ json: {}, binary: { data: { data: buf.toString('base64'), mimeType: r.headers.get('content-type') || 'application/pdf', fileName: 'CV.pdf' } } }];
  }
  const text = await r.text();
  if (!r.ok) throw new Error(`${r.status} ${text.slice(0, 300)}`);
  let data; try { data = JSON.parse(text); } catch { data = { data: text }; }
  return Array.isArray(data) ? data.map(json => ({ json })) : [{ json: data }];
}

const NO_SMTP = "Candidature NON envoyée : ajoute SMTP_HOST, SMTP_PORT, SMTP_USER et SMTP_PASSWORD dans .env pour postuler par email.";
let transport;
function mailer() {
  if (transport) return transport;
  if (env('SMTP_HOST') && env('SMTP_USER')) {
    const secure = !/^(0|false|no|non)$/i.test(env('SMTP_SECURE') || 'true');
    transport = nodemailer.createTransport({ host: env('SMTP_HOST'), port: Number(env('SMTP_PORT') || (secure ? 465 : 587)), secure,
      auth: { user: env('SMTP_USER'), pass: env('SMTP_PASSWORD') } });
  } else {
    transport = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'unix' });   // no SMTP: keep the mail locally
  }
  return transport;
}

async function sendEmail(node, item, $) {
  const P = node.parameters || {};
  const ctx = { json: item.json, $, binary: item.binary };
  const o = P.options || {};
  const names = String(evaluate(o.attachments || '', ctx) || '').split(',').map(s => s.trim()).filter(Boolean);
  const attachments = names.filter(k => item.binary?.[k]).map(k => ({
    filename: item.binary[k].fileName || k, content: Buffer.from(item.binary[k].data, 'base64'), contentType: item.binary[k].mimeType }));
  const mail = {
    from: evaluate(P.fromEmail, ctx), to: evaluate(P.toEmail, ctx), subject: evaluate(P.subject, ctx),
    ...(P.emailFormat === 'html' ? { html: evaluate(P.html, ctx) } : { text: evaluate(P.text, ctx) }),
    ...(P.ccEmail ? { cc: evaluate(P.ccEmail, ctx) } : {}), ...(P.bccEmail ? { bcc: evaluate(P.bccEmail, ctx) } : {}),
    ...(o.replyTo ? { replyTo: evaluate(o.replyTo, ctx) } : {}), ...(o.bccEmail ? { bcc: evaluate(o.bccEmail, ctx) } : {}),
    attachments,
  };
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  if (mail.html) {   // the digest: always kept as a page you can open
    const dir = path.join(DATA, 'reports'); fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `rapport_${stamp}.html`);
    fs.writeFileSync(file, `<!doctype html><meta charset="utf-8"><title>${mail.subject}</title>${mail.html}`);
    log('📄 rapport enregistré :', file);
  }
  // Without SMTP, a digest can stay on this computer, but an application must really leave: refuse it,
  // so it is never marked "sent" when it was not.
  if (!mail.html && !env('SMTP_HOST')) throw new Error(NO_SMTP);
  const info = await mailer().sendMail(mail);
  if (info.message) {
    const dir = path.join(DATA, 'outbox'); fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${stamp}_${String(mail.to).replace(/[^\w.@-]/g, '_')}.eml`);
    fs.writeFileSync(file, info.message);
    log(`✉️  pas de SMTP dans .env : email NON envoyé, gardé dans ${file}`);
  } else log(`✉️  email envoyé à ${mail.to}`);
  return { json: { ...item.json, accepted: info.accepted || [] }, binary: item.binary };
}

// ---------- robot (optional): started automatically when enabled in config ----------
let robotProcess;
async function ensureRobot() {
  if (!local.robot?.enabled || env('ROBOT_URL')) return;
  const ok = await fetch(ROBOT_URL + '/health', { signal: AbortSignal.timeout(2000) }).then(r => r.ok).catch(() => false);
  if (ok || robotProcess) return;
  const dir = path.join(ROOT, 'robot');
  if (!fs.existsSync(path.join(dir, 'node_modules', 'playwright'))) {
    log('⚠️  robot activé mais pas installé : lance  cd robot && npm install && npx playwright install chromium');
    return;
  }
  robotProcess = spawn(process.execPath, ['server.js'], { cwd: dir, stdio: 'inherit', env: { ...process.env, CV_DIR: path.join(dir, 'cv'), HOST: '127.0.0.1', PORT: '3000' } });
  for (let i = 0; i < 20; i++) {
    await sleep(500);
    if (await fetch(ROBOT_URL + '/health').then(r => r.ok).catch(() => false)) { log('🤖 robot prêt'); return; }
  }
  log('⚠️  le robot ne répond pas : les formulaires en ligne seront ignorés');
}

// ---------- commands ----------
let running = false;
async function search() {
  if (running) { log('une recherche est déjà en cours'); return; }
  running = true;
  try {
    await ensureRobot();
    log('🔎 recherche en cours (sources, filtres, Claude, relecture)…');
    const { out } = await execute('Toutes les 12h', [{ json: {} }]);
    const g = memory.staticData.global;
    const found = (out['Résultats robot']?.[0] || []).length;
    log(`✅ terminé : ${found} opportunité(s) dans le rapport · ${g.errors || 0} erreur(s) IA · ${Object.keys(g.seen || {}).length} offres déjà vues au total`);
    if (!out['Construire le rapport']?.[0]?.length) log('aucune nouvelle opportunité pertinente cette fois-ci (rien à envoyer)');
    memory.last_run = new Date().toISOString(); saveMemory();
  } finally { running = false; }
}

async function apply(query) {
  const { webhookResponse } = await execute('Lien Postuler', [{ json: { query, headers: {}, params: {} } }]);
  return webhookResponse || { body: env('SMTP_HOST') ? "Échec de l'envoi : regarde le message dans le terminal." : NO_SMTP };
}

const args = process.argv.slice(2);
if (args[0] === '--apply') {
  if (!args[1]) fail('usage : node local/run.mjs --apply <numéro de l\'opportunité>');
  const r = await apply({ id: String(args[1]), token: local.approval_secret });
  console.log((r?.body || 'aucune réponse').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
  process.exit(0);
} else if (args[0] === '--serve') {
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, `http://localhost:${PORT}`);
    if (u.pathname === '/webhook/postuler') {
      const r = await apply(Object.fromEntries(u.searchParams));
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', ...(r?.headers || {}) });
      return res.end(r?.body || 'OK');
    }
    if (u.pathname.startsWith('/webhook/chasseur-lancer')) {
      search().catch(e => log('⚠️ ', e.message));
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
      return res.end('Recherche lancée ✅ — le rapport arrivera dans quelques minutes.');
    }
    res.writeHead(404); res.end('not found');
  });
  server.listen(PORT, '127.0.0.1', () => log(`🌍 Opportunity Hunter tourne en local : http://localhost:${PORT} (Ctrl+C pour arrêter)`));
  const EVERY = 12 * 3600 * 1000;
  const due = () => !memory.last_run || Date.now() - Date.parse(memory.last_run) >= EVERY;
  if (due()) await search(); else log('prochaine recherche :', new Date(Date.parse(memory.last_run) + EVERY).toLocaleString());
  setInterval(() => { if (due()) search().catch(e => log('⚠️ ', e.message)); }, 60 * 1000);
} else {
  await search();
  robotProcess?.kill();
  process.exit(0);
}
