// Dicionário de chinês (CC-CEDICT)
const DB_NAME = "wcs-dicts";
const STORE = "zh";

export const isChinese = (text) => /\p{Script=Han}/u.test(text);
const isHan = (c) => /\p{Script=Han}/u.test(c);

// ---------- IndexedDB ----------
const withPyKeys = (v) => {
  const py = v.pinyin.toLowerCase();
  return { ...v, py, pyn: py.replace(/[1-5]/g, "") };
};

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      const tx = req.transaction;
      const st = db.objectStoreNames.contains(STORE)
        ? tx.objectStore(STORE)
        : db.createObjectStore(STORE, { keyPath: "id", autoIncrement: true });
      if (!st.indexNames.contains("simp")) st.createIndex("simp", "simp");
      if (!st.indexNames.contains("trad")) st.createIndex("trad", "trad");
      if (!st.indexNames.contains("py")) {
        st.createIndex("py", "py");
        st.createIndex("pyn", "pyn");
        st.openCursor().onsuccess = (e) => {
          const c = e.target.result;
          if (!c) return;
          c.update(withPyKeys(c.value));
          c.continue();
        };
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
const wrap = (req) =>
  new Promise((res, rej) => {
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
const done = (tx) =>
  new Promise((res, rej) => {
    tx.oncomplete = res;
    tx.onerror = () => rej(tx.error);
    tx.onabort = () => rej(tx.error);
  });

export async function countZh() {
  const db = await openDB();
  try {
    return await wrap(db.transaction(STORE).objectStore(STORE).count());
  } finally {
    db.close();
  }
}

export async function clearZh() {
  const db = await openDB();
  const tx = db.transaction(STORE, "readwrite");
  tx.objectStore(STORE).clear();
  await done(tx);
  db.close();
}

// ---------- Importação do CC-CEDICT ----------
export async function importCedict(file, onProgress = () => {}) {
  let stream = file.stream();
  if (/\.gz$/i.test(file.name))
    stream = stream.pipeThrough(new DecompressionStream("gzip"));
  else if (/\.zip$/i.test(file.name))
    throw new Error(
      "Arquivo .zip: extraia antes e escolha o .u8/.txt (ou use a versão .gz).",
    );

  const text = await new Response(stream).text();
  const rows = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line || line[0] === "#") continue;
    const m = line.match(/^(\S+) (\S+) \[([^\]]*)\] \/(.*)\/\s*$/);
    if (m)
      rows.push(
        withPyKeys({
          trad: m[1],
          simp: m[2],
          pinyin: m[3],
          defs: m[4].split("/").filter(Boolean),
        }),
      );
  }
  if (rows.length < 1000)
    throw new Error("Este arquivo não parece ser o CC-CEDICT.");

  await clearZh();
  const db = await openDB();
  const CHUNK = 8000;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const tx = db.transaction(STORE, "readwrite");
    const st = tx.objectStore(STORE);
    for (const r of rows.slice(i, i + CHUNK)) st.add(r);
    await done(tx);
    onProgress(Math.min(i + CHUNK, rows.length), rows.length);
  }
  db.close();
  return rows.length;
}

// ---------- Pinyin: ni3 hao3 → nǐ hǎo ----------
const TONES = {
  a: "āáǎàa",
  e: "ēéěèe",
  i: "īíǐìi",
  o: "ōóǒòo",
  u: "ūúǔùu",
  ü: "ǖǘǚǜü",
};

function syllableToMarks(syl) {
  const m = syl.match(/^([A-Za-züÜ:]+?)([1-5])$/);
  if (!m) return syl;
  const tone = parseInt(m[2], 10);
  const base = m[1].replace(/u:/g, "ü").replace(/U:/g, "Ü");
  if (tone === 5) return base; // tom neutro
  let idx = base.search(/[aeAE]/);
  if (idx < 0 && /ou/i.test(base)) idx = base.search(/o/i);
  if (idx < 0)
    for (let i = base.length - 1; i >= 0; i--)
      if ("aeiouüAEIOUÜ".includes(base[i])) {
        idx = i;
        break;
      }
  if (idx < 0) return base;
  const ch = base[idx];
  const marked = TONES[ch.toLowerCase()][tone - 1];
  return (
    base.slice(0, idx) +
    (ch === ch.toLowerCase() ? marked : marked.toUpperCase()) +
    base.slice(idx + 1)
  );
}
export const pinyinToMarks = (s) => s.split(" ").map(syllableToMarks).join(" ");

// Escrita "de palavra": xué xí → xuéxí. Apóstrofo quando a sílaba seguinte começa com a/o/e
// (xī'ān, nǚ'ér). Até 3 sílabas fica tudo junto; 4 sílabas vira 2+2 (convenção dos livros);
// acima disso mantém os espaços para continuar legível.
const VOWEL_START = /^[aeoāáǎàēéěèōóǒò]/i;
export function pinyinWord(raw) {
  const syl = pinyinToMarks(raw).split(" ").filter(Boolean);
  const group = (arr) =>
    arr.map((s, i) => (i > 0 && VOWEL_START.test(s) ? "'" : "") + s).join("");
  if (syl.length <= 3) return group(syl);
  if (syl.length === 4)
    return group(syl.slice(0, 2)) + " " + group(syl.slice(2));
  return syl.join(" ");
}

// ---------- Busca e segmentação ----------
const NOISE =
  /^(surname |variant of|old variant of|erhua variant of|also written)/i;
const rank = (list) =>
  [...list].sort(
    (a, b) =>
      (a.defs.every((d) => NOISE.test(d)) ? 1 : 0) -
      (b.defs.every((d) => NOISE.test(d)) ? 1 : 0),
  );

export async function segmentZh(text, find) {
  const chars = Array.from(text.replace(/\s+/g, ""));
  if (chars.length && chars.every(isHan)) {
    const direct = await find(chars.join(""));
    if (direct.length) return [{ text: chars.join(""), entries: rank(direct) }];
  }
  const segments = [];
  let i = 0;
  while (i < chars.length && segments.length < 12) {
    if (!isHan(chars[i])) {
      i++;
      continue;
    }
    let end = i;
    while (end < chars.length && isHan(chars[end])) end++;
    let k = i;
    while (k < end && segments.length < 12) {
      let hit = null;
      for (let len = Math.min(8, end - k); len >= 1; len--) {
        const piece = chars.slice(k, k + len).join("");
        const entries = await find(piece);
        if (entries.length) {
          hit = { text: piece, entries: rank(entries) };
          k += len;
          break;
        }
      }
      if (hit) segments.push(hit);
      else k++;
    }
    i = end;
  }
  return segments;
}

export async function lookupZh(text) {
  const db = await openDB();
  try {
    const st = () => db.transaction(STORE).objectStore(STORE);
    if ((await wrap(st().count())) === 0)
      return { available: false, segments: [] };
    const find = async (form) => {
      const s = st();
      const [a, b] = await Promise.all([
        wrap(s.index("simp").getAll(form)),
        wrap(s.index("trad").getAll(form)),
      ]);
      const seen = new Set();
      return [...a, ...b].filter((e) => !seen.has(e.id) && seen.add(e.id));
    };
    return { available: true, segments: await segmentZh(text, find) };
  } finally {
    db.close();
  }
}

// Converte o resultado no formato que o resto da extensão usa
export function buildDict(segments) {
  const multi = segments.length > 1;
  const head = (e) => (e.simp === e.trad ? e.simp : `${e.simp} / ${e.trad}`);
  const senses = [];
  for (const seg of segments)
    for (const e of seg.entries.slice(0, multi ? 2 : 4)) {
      if (senses.length >= 10) break;
      senses.push({
        pos: "",
        text: `${head(e)} ${pinyinWord(e.pinyin)} — ${e.defs.slice(0, 4).join("; ")}`,
      });
    }
  const firsts = segments.map((s) => s.entries[0]);
  const phonetic = firsts.map((e) => pinyinWord(e.pinyin)).join(" ");
  const simp = firsts.map((e) => e.simp).join("");
  const trad = firsts.map((e) => e.trad).join("");
  const forms = simp !== trad ? `简 ${simp} · 繁 ${trad}` : "";
  return { phonetic, forms, senses, notice: "", multi };
}

// =====================================================================
// Pinyin
// =====================================================================
const TONE_MAP = (() => {
  const m = {};
  const rows = {
    a: "āáǎà",
    e: "ēéěè",
    i: "īíǐì",
    o: "ōóǒò",
    u: "ūúǔù",
    v: "ǖǘǚǜ",
  };
  for (const [base, marks] of Object.entries(rows))
    [...marks].forEach((ch, i) => (m[ch] = [base, i + 1]));
  return m;
})();

const SYLLABLES = (() => {
  const set = new Set();
  const add = (inits, finals) =>
    inits.forEach((i) => finals.forEach((f) => set.add(i + f)));
  add(
    ["b", "p", "m", "f", "d", "t", "n", "l"],
    "a o e ai ei ao ou an en ang eng ong i ia ie iao iu ian in iang ing u ua uo uai ui uan un uang".split(
      " ",
    ),
  );
  add(["n", "l"], ["v", "ve"]);
  add(
    ["g", "k", "h", "zh", "ch", "sh", "r", "z", "c", "s"],
    "a e ai ei ao ou an en ang eng ong u ua uo uai ui uan un uang i".split(" "),
  );
  add(
    ["j", "q", "x"],
    "i ia ie iao iu ian in iang ing iong u ue uan un".split(" "),
  );
  add(["y"], "a ao e ou an ang ong i in ing u ue uan un".split(" "));
  add(["w"], "a o ai ei an en ang eng u".split(" "));
  add([""], "a o e ai ei ao ou an en ang eng er".split(" "));
  return set;
})();

function normalizePinyinInput(str) {
  const s = str
    .normalize("NFC")
    .toLowerCase()
    .replace(/u:/g, "v")
    .replace(/ü/g, "v");
  let plain = "";
  const tones = [];
  for (const ch of s) {
    if (TONE_MAP[ch]) {
      plain += TONE_MAP[ch][0];
      tones.push(TONE_MAP[ch][1]);
    } else if (/[1-5]/.test(ch)) {
      if (tones.length)
        tones[tones.length - 1] = tones[tones.length - 1] || +ch;
    } else if (/[a-z]/.test(ch)) {
      plain += ch;
      tones.push(0);
    } else if (ch === "'" || ch === "’" || ch === " ") {
      plain += " ";
      tones.push(0);
    } else return null;
  }
  return { plain, tones };
}

function segmentChunk(chunk, tones, offset, limit = 6) {
  const results = [];
  const failed = new Set();
  const rec = (i, acc) => {
    if (results.length >= limit) return true;
    if (i === chunk.length) {
      results.push(acc);
      return true;
    }
    if (failed.has(i)) return false;
    let any = false;
    for (let len = Math.min(6, chunk.length - i); len >= 1; len--) {
      const s = chunk.slice(i, i + len);
      if (!SYLLABLES.has(s) && !(s === "r" && i > 0)) continue; // "r" final = erhua
      const tn = tones.slice(offset + i, offset + i + len).filter(Boolean);
      if (tn.length > 1) continue; // 1 tom por sílaba
      if (rec(i + len, [...acc, { s, tone: tn[0] || 0 }])) any = true;
    }
    if (!any) failed.add(i);
    return any;
  };
  rec(0, []);
  return results;
}

export function parsePinyin(token) {
  const p = normalizePinyinInput(token);
  if (!p) return [];
  const chunks = [];
  let pos = 0;
  for (const part of p.plain.split(" ")) {
    if (part) chunks.push({ part, offset: pos });
    pos += part.length + 1;
  }
  if (!chunks.length) return [];
  const segs = chunks.map((c) => segmentChunk(c.part, p.tones, c.offset));
  if (segs.some((s) => !s.length)) return [];
  if (chunks.length === 1) return segs[0]; // várias opções de recorte
  return [segs.flatMap((s) => s[0])]; // apóstrofo/espaço já define as sílabas
}

const toNumbered = (syls, withTones) =>
  syls
    .map(({ s, tone }) => s.replace(/v/g, "u:") + (withTones ? tone || 5 : ""))
    .join(" ");

export async function searchPinyin(token, findPy) {
  for (const syls of parsePinyin(token)) {
    if (syls.some((x) => x.tone)) {
      const r = await findPy("py", toNumbered(syls, true));
      if (r.length) return r;
    }
    const r = await findPy("pyn", toNumbered(syls, false));
    if (r.length) return r;
  }
  return [];
}

const noiseOf = (e) => (e.defs.every((d) => NOISE.test(d)) ? 1 : 0);
const rankCommon = (list) =>
  [...list].sort(
    (a, b) => noiseOf(a) - noiseOf(b) || b.defs.length - a.defs.length,
  );

export async function lookupPinyin(text) {
  const db = await openDB();
  try {
    const st = () => db.transaction(STORE).objectStore(STORE);
    if ((await wrap(st().count())) === 0)
      return { available: false, groups: [] };
    const findPy = (idx, key) => wrap(st().index(idx).getAll(key));
    const mk = async (tk) => {
      const entries = rankCommon(await searchPinyin(tk, findPy));
      return entries.length
        ? { text: tk, entries, total: entries.length }
        : null;
    };
    const whole = await mk(text.replace(/\s+/g, "")); // "xué xí" = uma palavra só
    if (whole) return { available: true, groups: [whole] };
    const groups = [];
    for (const tk of text.trim().split(/\s+/).slice(0, 6)) {
      const g = await mk(tk);
      if (g) groups.push(g);
    }
    return { available: true, groups };
  } finally {
    db.close();
  }
}

export function buildDictPinyin(groups) {
  const multi = groups.length > 1;
  const head = (e) => (e.simp === e.trad ? e.simp : `${e.simp} / ${e.trad}`);
  const senses = [];
  for (const g of groups)
    for (const e of g.entries.slice(0, multi ? 2 : 12)) {
      if (senses.length >= 12) break;
      senses.push({
        pos: "",
        text: `${head(e)} ${pinyinWord(e.pinyin)} — ${e.defs.slice(0, 4).join("; ")}`,
      });
    }
  const total = groups[0].total;
  const forms =
    !multi && total > 12
      ? `${total} palavras com essa pronúncia (mostrando 12)`
      : "";
  return { phonetic: "", forms, senses, notice: "", multi };
}

const UNIQUE_MARK = /[āēīōūǎěǐǒǔǖǘǚǜ]/;
const ANY_TONE = /[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]|[a-zü:]+[1-5]/i;
export function looksLikePinyin(word, sentence = "") {
  if (!ANY_TONE.test(word)) return false;
  const ok = (t) => parsePinyin(t).length > 0;
  if (!word.split(/\s+/).every(ok)) return false;
  const toks = sentence
    .split(/[\s,.;:!?“”"()\[\]—-]+/)
    .filter((t) => /\p{L}/u.test(t));
  if (!toks.length) return UNIQUE_MARK.test(word);
  const good = toks.filter(ok).length;
  return good / toks.length >= 0.7 && UNIQUE_MARK.test(word + " " + sentence);
}
