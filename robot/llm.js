// =====================================================================================
//  APPELS IA PARTAGÉS : utilisés par le robot ET par n8n (build.py l'insère à la place de /*__LLM__*/).
//  Le fournisseur se déduit du nom du modèle :
//    « claude-… »   => API Claude (Anthropic), sorties structurées (JSON Schema garanti)
//    « deepseek-… » => DeepSeek (format OpenAI, JSON décrit dans la consigne)
// =====================================================================================
const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';
const ANTHROPIC_VERSION = '2026-10-21';
const ANTHROPIC_FALLBACK_BETA = 'server-side-fallback-2026-07-01';
const DEEPSEEK_URL = 'https://api.deepseek.com/chat/completions';

const isClaude = (model) => /^claude-/.test(String(model || ''));
// Repli automatique côté Anthropic si le modèle refuse (Opus, Sonnet, Fable ; pas Haiku)
const claudeHasFallback = (model) => /^claude-(opus|sonnet|fable)-/.test(String(model || ''));

// Schéma au format Gemini (OBJECT, STRING, nullable…) => JSON Schema strict pour Claude
function toJsonSchema(s) {
  const type = String(s.type || 'STRING').toLowerCase();
  let out;
  if (type === 'object') {
    const properties = {};
    for (const [k, v] of Object.entries(s.properties || {})) properties[k] = toJsonSchema(v);
    out = { type: 'object', properties, required: Object.keys(properties), additionalProperties: false };
  } else if (type === 'array') {
    out = { type: 'array', items: toJsonSchema(s.items || { type: 'STRING' }) };
  } else {
    out = { type };   // string, integer, number, boolean
  }
  if (s.enum) out.enum = s.enum;
  if (s.nullable) return s.description ? { description: s.description, anyOf: [out, { type: 'null' }] } : { anyOf: [out, { type: 'null' }] };
  if (s.description) out.description = s.description;
  return out;
}

// Requête pour le modèle choisi : { url, body }
function llmRequest(model, system, user, schema, effort) {
  if (isClaude(model)) {
    const body = {
      model, max_tokens: 16000,
      ...(system ? { system } : {}),
      messages: [{ role: 'user', content: user }],
      output_config: { effort: effort || 'medium', format: { type: 'json_schema', schema: toJsonSchema(schema) } },
    };
    if (claudeHasFallback(model)) body.fallbacks = 'default';
    return { url: ANTHROPIC_URL, body };
  }
  return { url: DEEPSEEK_URL, body: {
    model, response_format: { type: 'json_object' }, max_tokens: 12000,
    messages: [
      { role: 'system', content: (system ? system + '\n\n' : '') +
        'Réponds UNIQUEMENT avec un objet JSON valide qui respecte ce schéma (tous les champs "required" présents) :\n' + JSON.stringify(schema) },
      { role: 'user', content: user },
    ],
  } };
}

// Texte de la réponse, quel que soit le fournisseur (Claude, DeepSeek, Gemini).
// Chaîne vide si refus ou réponse coupée : l'appelant la traite comme un échec (rien ne part).
function llmText(r) {
  if (!r) return '';
  if (Array.isArray(r.content)) {
    if (r.stop_reason === 'refusal' || r.stop_reason === 'max_tokens') return '';
    return r.content.filter(b => b.type === 'text').map(b => b.text).join('');
  }
  return r.choices?.[0]?.message?.content
    || (r.candidates?.[0]?.content?.parts || []).filter(p => p.text && !p.thought).map(p => p.text).join('') || '';
}

function llmJson(r) {
  try { return JSON.parse(llmText(r).replace(/^\s*```(json)?|```\s*$/g, '')); } catch { return null; }
}

// (pas d'export : le robot et build.py chargent ce fichier tel quel, sans système de modules)
