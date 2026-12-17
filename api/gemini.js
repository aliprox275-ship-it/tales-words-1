// Tales & Words — Gemini proxy (Vercel Function, no dependencies).
// Key lives ONLY in Vercel env GEMINI_API_KEY. Client never sees it,
// and cannot send a free-form prompt: only whitelisted learning tasks,
// so strangers cannot burn the free quota on arbitrary requests.
const MODEL = "gemini-3.5-flash-lite";
const MAX_INPUT = 600;          // chars from the learner
const MAX_HISTORY = 8;          // chat turns kept
const LEVELS = ["A1", "A2", "B1", "B2"];
const LANG = { en: "English", de: "German" };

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
function normaliseTurns(history, input) {
  const turns = [];
  const push = (role, text) => {
    const last = turns[turns.length - 1];
    if (last && last.role === role) last.parts[0].text += "\n" + text;
    else turns.push({ role, parts: [{ text }] });
  };
  for (const t of (Array.isArray(history) ? history : []).slice(-MAX_HISTORY)) {
    if (!t || (t.role !== "user" && t.role !== "model") || !t.text) continue;
    if (!turns.length && t.role === "model") continue;
    push(t.role, String(t.text).slice(0, MAX_INPUT));
  }
  push("user", input);
  return turns;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "method" });
  const key = process.env.GEMINI_API_KEY;
  if (!key) return res.status(503).json({ error: "no_key" });

  let body = req.body || {};
  if (typeof body === "string") {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  // "null" / arrays / numbers parse fine but are not a request (reviewer64).
  if (!body || typeof body !== "object" || Array.isArray(body)) body = {};
  const task = body.task;
  const lang = LANG[body.lang] ? body.lang : "en";
  const level = LEVELS.includes(body.level) ? body.level : "A2";
  const sys = systemPrompt(task, lang, level);
  const input = String(body.text || "").trim().slice(0, MAX_INPUT);
  if (!sys || !input) return res.status(400).json({ error: "bad_request" });

  try {
    const r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`,
      {
        method: "POST",
        signal: AbortSignal.timeout(25000),
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: sys }] },
          contents: normaliseTurns(body.history, input),
          generationConfig: { maxOutputTokens: 400, temperature: 0.7 },
        }),
      }
    );
    if (r.status === 429) return res.status(429).json({ error: "quota" });
    if (!r.ok) return res.status(502).json({ error: "upstream" });
    const data = await r.json();
    const out = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("").trim();
    if (!out) return res.status(502).json({ error: "empty" });
    return res.status(200).json({ text: out });
  } catch {
    return res.status(502).json({ error: "network" });
  }
}
