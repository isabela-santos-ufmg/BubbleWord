import {
  isChinese,
  lookupZh,
  buildDict,
  lookupPinyin,
  buildDictPinyin,
  looksLikePinyin,
} from "./lang/zh.js";
import { getWiktionary } from "./lang/wiktionary.js";

const DEFAULTS = {
  apiUrl: "https://api.groq.com/openai/v1/chat/completions",
  model: "openai/gpt-oss-20b",
  apiKey: "",
  mwKey: "",
  explainLang: "português do Brasil",
  zhScript: "simplificados",
  fallbackModels: "qwen/qwen3.8-27b,openai/gpt-oss-120b",
};
const MAX_SENSES = 8;
const MAX_MW = 5;

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === "LOOKUP") {
    lookup(msg)
      .then(sendResponse)
      .catch((e) => sendResponse({ error: e.message }));
    return true;
  }
});

async function lookup({ word, sentence, url, pageLang }) {
  const lang = await chooseLang(word, sentence, pageLang);
  const { mwKey } = await chrome.storage.sync.get(DEFAULTS);
  let dict;
  if (lang === "zh") dict = await getDictionaryZh(word);
  else if (lang === "en") dict = await getDictionary(word, mwKey);
  else dict = await getDictionaryWikt(word, lang);

  const promptSenses = dict.multi ? [] : dict.senses;
  const extra = dict.multi ? dict.senses.map((s) => s.text).join("\n") : "";
  const mode = lang === "zh" && !isChinese(word) ? "pinyin" : "hanzi";
  const ai = await getContextExplanation(
    word,
    sentence,
    promptSenses,
    lang,
    extra,
    mode,
  ).catch((e) => ({ error: e.message }));

  const chosen = ai && ai.sense ? dict.senses[ai.sense - 1] : null;
  const best = chosen || dict.senses[0];

  const id = await saveEntry({
    id: crypto.randomUUID(),
    word,
    lang,
    sentence,
    definition: best
      ? best.pos
        ? `(${best.pos}) ${best.text}`
        : best.text
      : "",
    phonetic: dict.phonetic,
    forms: dict.forms || "",
    contextExplanation: ai && ai.text ? ai.text : "",
    aiModel: ai && ai.model ? ai.model : "",
    url,
    senses: dict.senses,
    sense: ai && ai.sense ? ai.sense : null,
    date: new Date().toISOString(),
  });
  return { dict, ai, id, lang };
}

const LATIN_LANGS = ["en", "fr", "it", "es"];

function detectSentenceLang(text) {
  return new Promise((resolve) => {
    try {
      chrome.i18n.detectLanguage(text, (r) => {
        if (chrome.runtime.lastError || !r) return resolve(null);
        const top = r.languages && r.languages[0];
        resolve(
          top && r.isReliable && LATIN_LANGS.includes(top.language)
            ? top.language
            : null,
        );
      });
    } catch (_) {
      resolve(null);
    }
  });
}

async function chooseLang(word, sentence, pageLang) {
  if (isChinese(word)) return "zh";
  const { studyLang = "auto" } = await chrome.storage.local.get("studyLang");
  if (studyLang === "zh") return "zh"; // escolha manual: chinês (pinyin)
  if (LATIN_LANGS.includes(studyLang)) return studyLang;
  if (looksLikePinyin(word, sentence)) return "zh"; // pinyin com tons
  const detected = await detectSentenceLang(sentence);
  if (detected) return detected;
  const p = String(pageLang || "")
    .toLowerCase()
    .split("-")[0];
  return LATIN_LANGS.includes(p) ? p : "en";
}

// ---------- francês / italiano / espanhol ----------
async function getDictionaryWikt(word, lang) {
  try {
    const senses = await getWiktionary(word, lang, MAX_SENSES);
    return { phonetic: "", forms: "", senses, notice: "", multi: false };
  } catch (e) {
    return {
      phonetic: "",
      forms: "",
      senses: [],
      notice: "Wiktionary: " + e.message,
      multi: false,
    };
  }
}

// ---------- chinês ----------
async function getDictionaryZh(word) {
  const empty = { phonetic: "", forms: "", senses: [], multi: false };
  try {
    if (!isChinese(word)) {
      // seleção em pinyin
      const p = await lookupPinyin(word);
      if (!p.available)
        return {
          ...empty,
          notice:
            "Dicionário chinês não instalado. Abra Opções → Chinês e importe o CC-CEDICT.",
        };
      if (!p.groups.length)
        return {
          ...empty,
          notice:
            "Nenhuma palavra com essa pronúncia. Com os tons (xuéxí ou xue2xi2) a busca fica mais precisa.",
        };
      return buildDictPinyin(p.groups);
    }
    const r = await lookupZh(word);
    if (!r.available)
      return {
        ...empty,
        notice:
          "Dicionário chinês não instalado. Abra Opções → Chinês e importe o CC-CEDICT.",
      };
    if (!r.segments.length)
      return {
        ...empty,
        notice: "Nenhum verbete encontrado para essa seleção.",
      };
    return buildDict(r.segments);
  } catch (e) {
    return { ...empty, notice: "Dicionário chinês: " + e.message };
  }
}

// ---------- inglês ----------
async function getDictionary(word, mwKey) {
  let mwError = "";
  const [mw, fd] = await Promise.all([
    getMerriam(word, mwKey).catch((e) => {
      mwError = e.message;
      return null;
    }),
    getFreeDictionary(word).catch(() => null),
  ]);

  const senses = [];
  const seen = new Set();
  const add = (list, max) => {
    for (const s of list || []) {
      if (senses.length >= max) break;
      const k = s.text.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      senses.push(s);
    }
  };
  add(mw && mw.senses, MAX_MW);
  add(fd && fd.senses, MAX_SENSES);

  return {
    phonetic: (mw && mw.phonetic) || (fd && fd.phonetic) || "",
    forms: "",
    senses,
    notice: mwError ? "Merriam-Webster: " + mwError : "",
    multi: false,
  };
}

async function getMerriam(word, key) {
  if (!key) return null;
  const w = word.toLowerCase();
  const res = await fetch(
    `https://www.dictionaryapi.com/api/v3/references/learners/json/${encodeURIComponent(w)}?key=${encodeURIComponent(key)}`,
  );
  if (!res.ok) throw new Error("erro " + res.status + " (confira a chave)");
  let data;
  try {
    data = await res.json();
  } catch (_) {
    throw new Error("chave inválida ou sem acesso ao Learner's Dictionary");
  }
  if (!Array.isArray(data)) throw new Error("resposta inesperada");

  const entries = data.filter(
    (e) =>
      e &&
      typeof e === "object" &&
      e.shortdef &&
      e.shortdef.length &&
      (e.meta?.stems || []).some((s) => s.toLowerCase() === w),
  );
  if (!entries.length) return null;

  const senses = [];
  for (const e of entries)
    for (const d of e.shortdef)
      senses.push({ pos: e.fl || "", text: d, source: "MW" });
  const ipa = entries[0].hwi?.prs?.find((p) => p.ipa)?.ipa;
  return { phonetic: ipa ? `/${ipa}/` : "", senses };
}

async function getFreeDictionary(word) {
  const res = await fetch(
    "https://api.dictionaryapi.dev/api/v2/entries/en/" +
      encodeURIComponent(word.toLowerCase()),
  );
  if (!res.ok) throw new Error("não encontrada");
  const data = await res.json();
  const first = data[0];
  const senses = [];
  for (const m of first.meanings || [])
    for (const d of m.definitions.slice(0, 2))
      senses.push({ pos: m.partOfSpeech, text: d.definition, source: "FD" });
  return { phonetic: first.phonetic || "", senses };
}

// ---------- modelos reserva ----------
async function getContextExplanation(
  word,
  sentence,
  senses,
  lang,
  extra,
  mode,
) {
  const stored = await chrome.storage.sync.get(DEFAULTS);
  const cfg = {
    apiKey: stored.apiKey,
    apiUrl: stored.apiUrl || DEFAULTS.apiUrl,
    model: stored.model || DEFAULTS.model,
    explainLang: stored.explainLang || DEFAULTS.explainLang,
    zhScript: stored.zhScript || DEFAULTS.zhScript,
    fallbackModels: stored.fallbackModels ?? DEFAULTS.fallbackModels,
  };
  if (!cfg.apiKey)
    throw new Error("Configure a API key nas opções da extensão");

  sentence = sentence.slice(0, 400);
  const models = [cfg.model, ...cfg.fallbackModels.split(",")]
    .map((m) => m.trim())
    .filter((m, i, a) => m && a.indexOf(m) === i);

  const errors = [];
  for (const model of models) {
    try {
      let text = await callModel(
        cfg,
        model,
        word,
        sentence,
        senses,
        lang,
        extra,
        mode,
      );
      let sense = null;
      const m = text.match(/^\s*Sentido:\s*(\d+|nenhum)\s*\n?/i);
      if (m) {
        const n = parseInt(m[1], 10);
        if (n >= 1 && n <= senses.length) sense = n;
        text = text.slice(m[0].length).trim();
      }
      text = text.replace(/\*+/g, "");
      return { text, model, sense };
    } catch (e) {
      errors.push(`${model}: ${e.message}`);
      if (e.fatal) break;
    }
  }
  throw new Error("Todos os modelos falharam → " + errors.join(" | "));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function buildPrompt(cfg, lang, word, sentence, senses, extra, mode) {
  const hasSenses = senses && senses.length > 0;
  const noMd = " Não use markdown (sem asteriscos).";
  let list = "";
  if (hasSenses)
    list =
      "\nSentidos:\n" +
      senses
        .map((s, i) => `${i + 1}. ${s.pos ? `(${s.pos}) ` : ""}${s.text}`)
        .join("\n");
  else if (extra) list = "\nPalavras segundo o dicionário CC-CEDICT:\n" + extra;

  let system;
  if (lang === "zh") {
    const pick = hasSenses
      ? `Receberá uma frase, uma palavra destacada e uma lista numerada de sentidos do dicionário CC-CEDICT. ` +
        `Responda exatamente neste formato, uma informação por linha:\n` +
        `Sentido: N (número do sentido que melhor se encaixa NESTA frase; "Sentido: nenhum" se nenhum servir)\n`
      : `Receberá uma frase e um trecho destacado${extra ? " com as palavras do dicionário CC-CEDICT" : ""}. ` +
        `Responda exatamente neste formato, uma informação por linha:\n`;
    const pyNote =
      mode === "pinyin"
        ? `A palavra destacada está escrita em PINYIN (sem caracteres); a lista traz as palavras do dicionário com essa pronúncia. ` +
          `Escolha a que melhor se encaixa na frase e, na linha 中文, comece escrevendo essa palavra em caracteres. `
        : "";
    system =
      `Você ajuda estudantes iniciantes de chinês mandarim que falam português. ` +
      pyNote +
      pick +
      `中文: explicação curta em chinês simples (vocabulário HSK 1-3, caracteres ${cfg.zhScript}) do que a palavra/trecho significa aqui\n` +
      `Pinyin: pinyin com marcas de tom da linha 中文\n` +
      `Português: em ${cfg.explainLang}, 1 ou 2 frases simples para iniciante, com a tradução mais natural e, se ajudar, ` +
      `uma dica para lembrar o caractere ou de como usar.` +
      noMd;
  } else {
    const name =
      { en: "inglês", fr: "francês", it: "italiano", es: "espanhol" }[lang] ||
      "inglês";
    const lines = lang === "en" ? "3 linhas curtas" : "4 linhas curtas";
    const romance =
      lang === "en"
        ? ""
        : " Se for verbo conjugado, diga o infinitivo e o tempo/modo; se for substantivo, diga o gênero. " +
          "Avise se for um falso cognato com o português.";
    const idiom =
      lang === "en"
        ? "Se for phrasal verb ou expressão idiomática, mencione."
        : "Se for expressão idiomática, mencione.";
    system = hasSenses
      ? `Você ajuda estudantes de ${name}. Receberá uma frase, uma palavra destacada e uma lista numerada de sentidos do dicionário. ` +
        `Responda assim: na PRIMEIRA linha escreva exatamente "Sentido: N" com o número do sentido que melhor se encaixa NESTA frase ` +
        `(ou "Sentido: nenhum" se nenhum servir, por exemplo em expressões idiomáticas). ` +
        `Nas linhas seguintes, em ${cfg.explainLang} e em no máximo ${lines}, explique o que a palavra significa neste contexto ` +
        `e dê a tradução mais natural.` +
        romance +
        noMd
      : `Você ajuda estudantes de ${name}. Dada uma frase e uma palavra destacada, explique em ${cfg.explainLang}, ` +
        `em no máximo ${lines}, o que a palavra significa NESTE contexto e dê a tradução mais natural. ` +
        idiom +
        romance +
        noMd;
  }
  return { system, user: `Frase: "${sentence}"\nPalavra: "${word}"${list}` };
}

async function callModel(
  cfg,
  model,
  word,
  sentence,
  senses,
  lang,
  extra,
  mode,
) {
  const { system, user } = buildPrompt(
    cfg,
    lang,
    word,
    sentence,
    senses,
    extra,
    mode,
  );
  const body = JSON.stringify({
    model,
    temperature: 0.2,
    max_tokens: 800,
    ...(model.includes("gpt-oss") ? { reasoning_effort: "low" } : {}),
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
  });

  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(cfg.apiUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + cfg.apiKey,
      },
      body,
    });

    if (res.status === 429 && attempt === 0) {
      const wait = Math.min(parseFloat(res.headers.get("retry-after")) || 3, 8);
      await sleep(wait * 1000);
      continue;
    }

    if (!res.ok) {
      let detail = "";
      try {
        detail = (await res.json()).error?.message || "";
      } catch (_) {}
      const err = new Error(`${res.status} ${detail}`.trim());
      if (res.status === 401 || res.status === 403) err.fatal = true;
      throw err;
    }

    const data = await res.json();
    let text = data.choices?.[0]?.message?.content || "";
    text = text.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
    if (!text) throw new Error("resposta vazia");
    return text;
  }
  throw new Error("limite de requisições (429)");
}

async function saveEntry(entry) {
  const { words = [] } = await chrome.storage.local.get("words");
  const dup = words.find(
    (w) =>
      w.word.toLowerCase() === entry.word.toLowerCase() &&
      w.sentence === entry.sentence,
  );
  if (dup) return dup.id;
  words.unshift(entry);
  await chrome.storage.local.set({ words });
  return entry.id;
}

// ---------- Ligar / desligar ----------
async function refreshBadge() {
  const { enabled = true } = await chrome.storage.local.get("enabled");
  chrome.action.setBadgeText({ text: enabled ? "" : "OFF" });
  chrome.action.setBadgeBackgroundColor({ color: "#8E8E93" });
}
refreshBadge();
chrome.storage.onChanged.addListener((ch, area) => {
  if (area === "local" && ch.enabled) refreshBadge();
});
chrome.commands.onCommand.addListener(async (cmd) => {
  if (cmd !== "toggle-enabled") return;
  const { enabled = true } = await chrome.storage.local.get("enabled");
  await chrome.storage.local.set({ enabled: !enabled });
});
