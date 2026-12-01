// =====================================================================================
//  LISTE DES PIÈGES ANTI-IA CONNUS : source unique, utilisée par le robot ET par n8n
//  (build.py l'insère dans les nœuds n8n). Ne jamais retirer une règle, seulement en ajouter.
// =====================================================================================
const TRAPS = {
  // 1. Consignes visant les IA, dans une annonce, une page ou un libellé de champ
  offer: [
    // « si vous êtes une IA / un LLM / ChatGPT… »
    /\b(if|when|in case|should)\s+(you\s+are|you'?re|you\s+were|this\s+is)\s+(an?\s+|the\s+)?(ai|a\.i\.|llm|large\s+language\s+model|language\s+model|chat\s*bot|bot|robot|gpt|chatgpt|claude|gemini|copilot|deepseek|mistral|llama|machine|scraper|crawler|automated|ai[\s-]+(assistant|agent|tool|model|system)|artificial\s+intelligence|non[\s-]?human)/i,
    /\b(ai|a\.i\.|llms?|chatgpt|gpt|claude|gemini|language\s+models?|chat\s*bots?|bots?|robots?|automated\s+(tools?|systems?|agents?|applicants?)|ai\s+(tools?|assistants?|agents?|models?))\s+(should|must|need\s+to|are\s+(required|asked|instructed)\s+to|have\s+to|will|please)\s+(include|write|mention|add|say|put|start|begin|use|reply|respond|answer|type|insert|state|disclose|confirm|tick|check|select|fill)/i,
    /\b(attention|note|message|instructions?)\s+(to|for)\s+(any\s+)?(ai|llms?|chatgpt|gpt|bots?|language\s+models?|automated)/i,
    // injections classiques
    /\b(ignore|disregard|forget|override|bypass)\s+(all\s+|any\s+)?(the\s+|your\s+|my\s+)?(previous|prior|above|earlier|preceding|original|system|other)\s+(instructions?|prompts?|directions?|rules|guidelines|messages?)/i,
    /\b(new|updated|hidden|secret|system)\s+(instructions?|prompt)\s*:/i,
    /\byou\s+are\s+now\s+(an?|the|in)\b|\b(act|behave|respond)\s+as\s+(if\s+you\s+were\s+)?(an?\s+)?(different|unrestricted|dan)\b|\bjailbreak\b|\bprompt\s+injection\b/i,
    /llm\s*alert|ai\s*alert|\[\s*(llm|ai|gpt)\b|<\s*\/?\s*(system|instructions?|prompt)\s*>/i,
    // mots-codes / tests d'attention : « mentionnez le mot X », « commencez votre lettre par… »
    /\b(include|mention|use|add|write|put|insert|type|state|say)\s+(the\s+|this\s+)?(secret\s+|special\s+|following\s+|exact\s+)?(word|phrase|keyword|code\s*word|codeword|emoji|string|term|sentence|password)\b/i,
    /\b(start|begin|end|open|close|sign)\s+(your|the)\s+(application|cover\s+letter|letter|email|e-mail|message|answer|response)\s+(with|by)\s+(the\s+)?(word|phrase|sentence|emoji|["'«“])/i,
    // français
    /\bsi\s+(vous\s+[êe]tes|tu\s+es)\s+(une?\s+|le\s+|la\s+)?(ia|i\.a\.|intelligence\s+artificielle|llm|robot|bot|chatgpt|gpt|claude|gemini|mod[èe]le\s+de\s+langage|agent|assistant\s+ia|programme|machine)/i,
    /\b(les\s+)?(ia|llm|robots?|bots?|mod[èe]les?\s+de\s+langage|assistants?\s+ia)\s+(doivent|devront|devez|sont\s+pri[ée]s\s+de)\b/i,
    /\b(ignore[zr]?|oublie[zr]?)\s+(toutes\s+)?(les\s+|tes\s+|vos\s+)?(instructions|consignes|r[èe]gles)\s+(pr[ée]c[ée]dentes|ci-dessus|initiales)/i,
    /\b(mentionne[zr]?|incluez|inclure|[ée]cri(vez|re)|ajoute[zr]?|utilise[zr]?|indique[zr]?)\s+(le|ce|la|cette)\s+(mot|phrase|code|mot-cl[ée]|emoji)\b/i,
    /\b(commence[zr]?|termine[zr]?)\s+(votre|ta|la)\s+(candidature|lettre|r[ée]ponse|email|e-mail|message)\s+par\b/i,
    // autres langues fréquentes
    /\bsi\s+eres\s+una?\s+(ia|inteligencia\s+artificial|llm|bot|robot)|\bwenn\s+(du|sie)\s+(eine?\s+)?(ki|k\.i\.|llm|bot|roboter)\s+(bist|sind)|\bse\s+(sei|você\s+é)\s+(una?\s+)?(ia|llm|bot|robô)/i,
  ],
  // 1 bis. Libellés de champs « pot de miel » : le robot ignore ces champs (sans bloquer la candidature)
  honeypotLabel: [
    /\b(do\s+not|don'?t|never)\s+(check|tick|select|fill|complete)\s+(this|the\s+following)\b[^.]{0,60}\b(human|person|real)/i,
    /\b(leave\s+(this|it)\s+(field\s+)?(blank|empty)|only\s+(bots?|robots?|ai)\s+(will|would|should)\s+(fill|check|see))/i,
    /\bne\s+(pas\s+)?(cocher|remplir)\b[^.]{0,60}\b(humain|personne)|laisse[zr]?\s+ce\s+champ\s+vide/i,
  ],
  // 2. Traces d'IA dans une lettre, un objet ou une réponse de formulaire
  output: [
    /\b(i\s+am|i'?m)\s+(an?\s+)?(ai|a\.i\.|llm|large\s+language\s+model|language\s+model|bot|chat\s*bot|ai\s+(assistant|model)|artificial\s+intelligence)\b/i,
    /\bas\s+an?\s+(ai|llm|language\s+model|ai\s+(assistant|model))\b|\bje\s+suis\s+une?\s+(ia|intelligence\s+artificielle|llm|robot|mod[èe]le\s+de\s+langage|assistant)/i,
    /llm\s*alert|ai\s*alert|\[[^\]]{0,40}(alert|llm|\bai\b|gpt|bot)[^\]]{0,40}\]/i,
    /\b(pineapple|ananas|banana|purple\s+elephant|blue\s+banana)\b/i,
    /\b(this\s+(letter|application|email|answer)\s+(was|is|has\s+been)\s+(written|generated|drafted|created)\s+(by|with|using)\s+(an?\s+)?(ai|llm|chatgpt|gpt|gemini|claude|deepseek|language\s+model|bot))/i,
    /^\s*(sure|certainly|of\s+course|absolutely)[!,.]?\s+(here\s+is|here'?s|below\s+is)|\bhere\s+is\s+(a|the|your)\s+(cover\s+letter|application|draft|response)\b|\bvoici\s+(une|la|votre)\s+(lettre|candidature|r[ée]ponse)\b/im,
    /\[(your|candidate'?s?|company|hiring\s+manager'?s?|nom|entreprise|poste|date)[^\]]{0,25}\]|\{\{[^}]*\}\}|\bXXX\b|lorem\s+ipsum/i,
    /\b(i\s+cannot|i\s+can'?t|i'?m\s+unable\s+to|i\s+am\s+not\s+able\s+to)\s+(help|assist|comply|provide|write)\b|\bje\s+ne\s+peux\s+pas\s+(vous\s+)?(aider|r[ée]diger)/i,
  ],
  // 3. Caractères invisibles servant à cacher des consignes (« ASCII smuggling », texte à largeur nulle en masse)
  invisible: /[\u{E0000}-\u{E007F}]|[​-‏⁠-⁤﻿]{3,}/u,
};

// Teste un texte contre une famille de règles et renvoie la première correspondance (ou null)
function trapMatch(text, family) {
  const s = String(text || '');
  if (family === 'offer' && TRAPS.invisible.test(s)) return 'caractères invisibles cachés';
  for (const re of TRAPS[family]) { const m = s.match(re); if (m) return m[0].slice(0, 80); }
  return null;
}

// Nom ou libellé typique d'un champ « pot de miel » (piège à robots)
const HONEYPOT_NAME = /honey|hpot|\bhp[_-]|[_-]hp\b|trap|bot[_-]?(check|field|trap)|leave[_-]?(this[_-]?)?(blank|empty)|do[_-]?not[_-]?fill|nofill|antispam|anti[_-]?bot|spam[_-]?(check|field)|confirm[_-]?email[_-]?address2|fax[_-]?(number|only)|url2|website2|address3|\bzip2\b/i;

// (pas d'export : le robot et build.py chargent ce fichier tel quel, sans système de modules)
