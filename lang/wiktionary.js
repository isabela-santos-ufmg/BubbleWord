// Conteúdo do Wiktionary: licença CC BY-SA.
const BASE = "https://en.wiktionary.org/api/rest_v1/page/definition/";

export function stripHtml(h) {
  return String(h ?? "")
    .replace(/<(style|script)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&amp;/g, "&")
    .replace(/(?:\.[\w-]+(?:\s*\.[\w-]+)*)\s*\{[^{}]*\}/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseWiktionary(json, code) {
  const groups = (json && json[code]) || [];
  const senses = [];
  for (const g of groups)
    for (const d of (g.definitions || []).slice(0, 3)) {
      const text = stripHtml(d.definition);
      if (text)
        senses.push({
          pos: String(g.partOfSpeech || "").toLowerCase(),
          text,
          source: "WK",
        });
    }
  return senses;
}

// Verbo conjugado / plural / feminino: "first-person plural present indicative of manger" → "manger"
const FORM_WORDS =
  /(plural|singular|feminine|masculine|person|participle|tense|present|past|future|imperfect|preterite|subjunctive|imperative|indicative|conditional|infinitive|gerund|inflection|form of|diminutive|augmentative|superlative|comparative|contraction|alternative)/i;
export function findLemma(senses, word) {
  for (const s of senses) {
    if (!FORM_WORDS.test(s.text)) continue;
    const m = s.text.match(/\bof\s+([\p{L}][\p{L}'’-]*)\s*(?:[:.;,]|$)/iu);
    if (m && m[1].toLowerCase() !== word.toLowerCase()) return m[1];
  }
  return null;
}

async function fetchTerm(term, code) {
  const res = await fetch(BASE + encodeURIComponent(term));
  if (res.status === 404) return [];
  if (!res.ok) throw new Error("erro " + res.status);
  return parseWiktionary(await res.json(), code);
}

export async function getWiktionary(word, code, max = 8) {
  // O Wiktionary diferencia maiúsculas: "Chat" no começo da frase → tenta também "chat"
  const tries =
    word === word.toLowerCase() ? [word] : [word, word.toLowerCase()];
  let senses = [],
    used = word;
  for (const t of tries) {
    const s = await fetchTerm(t, code);
    if (s.length) {
      senses = s;
      used = t;
      break;
    }
  }

  // acrescenta os sentidos da forma-base (ex.: mangeons → manger)
  const lemma = findLemma(senses.slice(0, 3), used);
  if (lemma) {
    const ls = await fetchTerm(lemma, code).catch(() => []);
    senses = [
      ...senses.slice(0, 3),
      ...ls.map((s) => ({ ...s, pos: `${lemma} · ${s.pos}` })),
    ];
  }

  const seen = new Set(),
    out = [];
  for (const s of senses) {
    const k = s.text.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(s);
    if (out.length >= max) break;
  }
  return out;
}
