// Tales & Words — AI tutor proxy + model router (Vercel Function, no deps).
// Muse manages the routing below (ali, 2026-12-17: «انت تكون السيد عليهم»).
// Keys live ONLY in Vercel env; the client never sees them and cannot send a
// free-form prompt — only whitelisted learning tasks, so strangers cannot
// burn the free quota on arbitrary requests. Endpoint/contract = ex64.
//
// ROUTER: each task walks its chain until a model answers. Failover on
// 429/5xx/timeout/network/empty. A provider with no env key is skipped
// silently, so adding GROQ_API_KEY / OPENROUTER_API_KEY in Vercel later
// activates that leg with NO rebuild. FREE MODELS ONLY — the guard below
// rejects anything paid, in CONFIG and env overrides alike (ali: never pay).
const CONFIG = {
  // chat: stronger model first (conversation quality), flash-lite last resort.
  chat: [
    "gemini:gemini-3.5-flash",
    "groq:openai/gpt-oss-120b",
    "openrouter:openrouter/free",
    "gemini:gemini-3.5-flash-lite",
  ],
  // explain/correct: cheap model first (quota), stronger flash as last resort.
  explain: [
    "gemini:gemini-3.5-flash-lite",
    "groq:openai/gpt-oss-20b",
    "openrouter:openrouter/free",
    "gemini:gemini-3.5-flash",
  ],
  correct: [
    "gemini:gemini-3.5-flash-lite",
    "groq:openai/gpt-oss-20b",
    "openrouter:openrouter/free",
    "gemini:gemini-3.5-flash",
  ],
};
// Per-task override without a rebuild, e.g.
// AI_ROUTER_CHAT="groq:openai/gpt-oss-120b,gemini:gemini-3.5-flash-lite"
const OVERRIDE_ENV = {
  chat: "AI_ROUTER_CHAT",
  explain: "AI_ROUTER_EXPLAIN",
  correct: "AI_ROUTER_CORRECT",
};
const PROVIDER_ENV = {
  gemini: "GEMINI_API_KEY",
  groq: "GROQ_API_KEY",
  openrouter: "OPENROUTER_API_KEY",
};
const OPENAI_COMPAT_URL = {
  groq: "https://api.groq.com/openai/v1/chat/completions",
  openrouter: "https://openrouter.ai/api/v1/chat/completions",
};
// Groq free tier whitelist (old Llama models left it Aug 2026 — never add).
const GROQ_FREE = new Set(["openai/gpt-oss-120b", "openai/gpt-oss-20b"]);

const MAX_INPUT = 600;          // chars from the learner
const MAX_HISTORY = 8;          // chat turns kept
const MAX_CHAIN = 6;            // attempts ceiling, env overrides included
const ATTEMPT_TIMEOUT_MS = 12000;
const TOTAL_BUDGET_MS = 25000;  // client aborts at 30s (ex64 aiCall64) — answer inside it
const LEVELS = ["A1", "A2", "B1", "B2"];
const LANG = { en: "English", de: "German" };

// Hard free-only guard. Anything not provably free is rejected/skipped.
function freeAllowed(provider, model) {
  if (provider === "openrouter")
    return /^[A-Za-z0-9._\/-]+(:free)?$/.test(model) &&
      (model === "openrouter/free" || model.endsWith(":free"));
  if (provider === "groq") return GROQ_FREE.has(model);
  if (provider === "gemini")
    return /^gemini-[\w.-]*(flash|flash-lite)[\w.-]*$/i.test(model) &&
      !/(pro|image|tts|transcribe|omni|computer|embed|audio|live|video|veo|imagen|lyria|robotics)/i.test(model);
  return false;
}

// "provider:model" entries; model itself may contain ":" (…:free) and "/",
// so split on the FIRST colon only. Invalid/paid entries are dropped.
function parseEntries(entries) {
  const chain = [];
  for (const entry of entries) {
    const s = String(entry).trim();
    const i = s.indexOf(":");
    if (i < 1) continue;
    const provider = s.slice(0, i).trim().toLowerCase();
    let model = s.slice(i + 1).trim();
    if (provider === "gemini") model = model.toLowerCase(); // ids are lowercase
    if (!Object.prototype.hasOwnProperty.call(PROVIDER_ENV, provider) ||
        !freeAllowed(provider, model)) continue;
    if (!chain.some((c) => c.provider === provider && c.model === model))
      chain.push({ provider, model });
    if (chain.length >= MAX_CHAIN) break;
  }
  return chain;
}
function parseChain(task) {
  const raw = process.env[OVERRIDE_ENV[task]];
  if (raw && raw.trim()) {
    const chain = parseEntries(raw.split(","));
    if (chain.length) return chain;
    // An override that filters down to nothing falls back to CONFIG.
  }
  return parseEntries(CONFIG[task]);
}

function systemPrompt(task, lang, level) {
  const L = LANG[lang];
  const base =
    `You are a patient ${L} tutor for an Arabic-speaking learner at CEFR ${level}. ` +
    `Keep replies short. Use simple ${L} at or slightly above ${level}. ` +
    `Explain in simple Arabic only when correcting or when asked. Never mention the other language.`;
  if (task === "chat")
    return base + ` Hold a natural conversation in ${L}. Reply in 1-3 short sentences, end with one easy question. If the learner makes a clear mistake, first give the corrected sentence in Arabic brackets, then continue.`;
  if (task === "explain")
    return base + ` Explain the given ${L} word or sentence in simple Arabic: meaning, why it is built this way, and one new short example in ${L} with Arabic translation. Max 6 lines.`;
  if (task === "correct")
    return base + ` Correct the learner's ${L} sentence. Answer in Arabic: the corrected sentence, then each mistake and why in one short line. If it is already correct, say so and give one more natural version.`;
  return null;
}

// Gemini wants turns starting with "user" and alternating roles; a capped
// history slice can start mid-pair or repeat a role, so normalise here.
// OpenAI-compatible providers reuse the same normalised turns (model→assistant).
function normaliseTurns(history, input) {
  const turns = [];
  const push = (role, text) => {
    const last = turns[turns.length - 1];
    if (last && last.role === role) last.parts[0].text += "\n" + text;
    else turns.push({ role, parts: [{ text }] });
  };
  for (const t of (Array.isArray(history) ? history : []).slice(-MAX_HISTORY)) {
    if (!t || (t.role !== "user" && t.role !== "model") || typeof t.text !== "string" || !t.text) continue;
    if (!turns.length && t.role === "model") continue;
    push(t.role, t.text.slice(0, MAX_INPUT));
  }
  push("user", input);
  return turns;
}

// One attempt. Returns { text } on success, { kind: "quota"|"upstream" } on
// any failure (429, other HTTP incl. model-specific 400, timeout, network,
// empty reply) — the router then moves to the next chain entry.
async function attempt({ provider, model }, key, sys, turns, timeoutMs) {
  try {
    let r, extract;
    if (provider === "gemini") {
      r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        {
          method: "POST",
          redirect: "manual", // never forward the key header on a redirect
          signal: AbortSignal.timeout(timeoutMs),
          headers: { "Content-Type": "application/json", "x-goog-api-key": key },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: sys }] },
            contents: turns,
            generationConfig: { maxOutputTokens: 400, temperature: 0.7 },
          }),
        }
      );
      extract = (d) => {
        const parts = d?.candidates?.[0]?.content?.parts;
        return Array.isArray(parts)
          ? parts.map((p) => (typeof p?.text === "string" ? p.text : "")).join("") : "";
      };
    } else {
      r = await fetch(OPENAI_COMPAT_URL[provider], {
        method: "POST",
        redirect: "manual", // never forward the key header on a redirect
        signal: AbortSignal.timeout(timeoutMs),
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
        body: JSON.stringify({
          model,
          messages: [
            { role: "system", content: sys },
            ...turns.map((t) => ({
              role: t.role === "model" ? "assistant" : "user",
              content: t.parts[0].text,
            })),
          ],
          max_tokens: 400,
          temperature: 0.7,
        }),
      });
      extract = (d) => {
        const c = d?.choices?.[0]?.message?.content;
        if (Array.isArray(c))
          return c.map((p) => (typeof p?.text === "string" ? p.text : "")).join("");
        return typeof c === "string" ? c : "";
      };
    }
    if (r.status === 429) return { kind: "quota" };
    if (!r.ok) return { kind: "upstream" };
    const out = String(extract(await r.json()) || "").trim();
    return out ? { text: out } : { kind: "upstream" }; // empty → failover
  } catch {
    return { kind: "upstream" }; // timeout / network / bad JSON → failover
  }
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "method" });

  let body = req.body || {};
  if (typeof body === "string") {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  // "null" / arrays / numbers parse fine but are not a request (reviewer64).
  if (!body || typeof body !== "object" || Array.isArray(body)) body = {};
  const task = body.task;
  const lang = body.lang === "de" ? "de" : "en"; // strict: no prototype keys
  const level = LEVELS.includes(body.level) ? body.level : "A2";
  const sys = systemPrompt(task, lang, level);
  const input = (typeof body.text === "string" ? body.text : "").trim().slice(0, MAX_INPUT);
  if (!sys || !input) return res.status(400).json({ error: "bad_request" });

  const turns = normaliseTurns(body.history, input);
  const started = Date.now();
  const failures = [];
  let tried = false;
  for (const entry of parseChain(task)) {
    const key = (process.env[PROVIDER_ENV[entry.provider]] || "").trim();
    if (!key) continue; // provider not activated yet — skip silently
    const remaining = TOTAL_BUDGET_MS - (Date.now() - started);
    if (tried && remaining < 1000) break;
    tried = true;
    const result = await attempt(
      entry, key, sys, turns, Math.min(ATTEMPT_TIMEOUT_MS, Math.max(remaining, 1))
    );
    if (result.text)
      return res.status(200).json({ text: result.text, via: `${entry.provider}:${entry.model}` });
    failures.push(result.kind);
  }
  // Preserve the ex64 client contract exactly.
  if (!tried) return res.status(503).json({ error: "no_key" });
  if (failures.length && failures.every((k) => k === "quota"))
    return res.status(429).json({ error: "quota" });
  return res.status(502).json({ error: "upstream" });
}
