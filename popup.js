const $ = (id) => document.getElementById(id);
let words = [];
const openIds = new Set();

const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const cssClean = (s) =>
  String(s ?? "").replace(/(?:\.[\w-]+(?:\s*\.[\w-]+)*)\s*\{[^{}]*\}/g, "");
const clean = (s) =>
  cssClean(String(s ?? "").replace(/\*+/g, ""))
    .replace(/\s+/g, " ")
    .trim();

async function load() {
  ({ words = [] } = await chrome.storage.local.get("words"));
  const { enabled = true } = await chrome.storage.local.get("enabled");
  $("enabled").checked = enabled;
  $("studyLang").value = (
    await chrome.storage.local.get({ studyLang: "auto" })
  ).studyLang;
  render();
}

function sensesHtml(w) {
  if (w.senses && w.senses.length)
    return w.senses
      .map((s, i) => {
        const hit = w.sense === i + 1;
        return `<div class="sense${hit ? " hit" : ""}">${i + 1}. ${s.pos ? `<i>${esc(s.pos)}</i> ` : ""}${esc(clean(s.text))}${hit ? " ✓" : ""}</div>`;
      })
      .join("");
  return w.definition
    ? `<div class="sense">${esc(clean(w.definition))}</div>`
    : "";
}

function render() {
  const q = $("q").value.toLowerCase();
  const filtered = words.filter((w) =>
    (w.word + " " + w.sentence + " " + w.contextExplanation)
      .toLowerCase()
      .includes(q),
  );
  if (!filtered.length) {
    $("list").innerHTML =
      `<div class="empty">${words.length ? "Nada encontrado." : "Nenhuma palavra salva ainda. Selecione uma palavra em qualquer página."}</div>`;
    return;
  }
  $("list").innerHTML = filtered
    .map((w) => {
      const meaning = clean(w.contextExplanation) || clean(w.definition);
      return `<div class="card${openIds.has(w.id) ? " open" : ""}" data-id="${w.id}">
      <button class="del" data-del="${w.id}" title="Remover" aria-label="Remover">×</button>
      <p class="main"><b>${esc(w.word)}:</b> ${esc(meaning)}</p>
      <div class="detail">
        ${w.phonetic ? `<div class="ph">${esc(w.phonetic)}</div>` : ""}
        ${w.forms ? `<div class="ph">${esc(w.forms)}</div>` : ""}
        ${sensesHtml(w)}
        ${w.contextExplanation ? `<div class="expl">${esc(String(w.contextExplanation).replace(/\*+/g, ""))}</div>` : ""}
        <span class="sentence">“${esc(w.sentence)}”</span>
        ${w.url ? `<a class="src" href="${esc(w.url)}" target="_blank" rel="noopener">abrir página</a>` : ""}
      </div>
    </div>`;
    })
    .join("");
}

// ---------- CSV ----------
const csvCell = (v) =>
  '"' +
  String(v ?? "")
    .replace(/"/g, '""')
    .replace(/\r?\n/g, " ") +
  '"';
function exportCSV() {
  const header = [
    "word",
    "lang",
    "sentence",
    "definition",
    "context_explanation",
    "phonetic",
    "forms",
    "ai_model",
    "url",
    "date",
  ];
  const rows = words.map((w) =>
    [
      w.word,
      w.lang || "en",
      w.sentence,
      clean(w.definition),
      String(w.contextExplanation || "").replace(/\*+/g, ""),
      w.phonetic,
      w.forms,
      w.aiModel,
      w.url,
      w.date,
    ]
      .map(csvCell)
      .join(","),
  );
  const csv = "\uFEFF" + [header.join(","), ...rows].join("\r\n");
  const url = URL.createObjectURL(
    new Blob([csv], { type: "text/csv;charset=utf-8" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = `palavras-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

// ---------- Eventos ----------
$("q").oninput = render;
$("export").onclick = exportCSV;
$("close").onclick = () => window.close();

let armTimer;
$("clear").onclick = async () => {
  const btn = $("clear");
  if (!btn.classList.contains("armed")) {
    btn.classList.add("armed");
    btn.title = "Clique de novo para apagar tudo";
    armTimer = setTimeout(() => {
      btn.classList.remove("armed");
      btn.title = "Apagar todas as palavras";
    }, 3000);
    return;
  }
  clearTimeout(armTimer);
  btn.classList.remove("armed");
  await chrome.storage.local.set({ words: [] });
  load();
};

$("list").onclick = async (e) => {
  const del = e.target.closest("[data-del]");
  if (del) {
    words = words.filter((w) => w.id !== del.dataset.del);
    await chrome.storage.local.set({ words });
    render();
    return;
  }
  if (e.target.closest("a")) return;
  const card = e.target.closest(".card");
  if (!card) return;
  const id = card.dataset.id;
  if (openIds.has(id)) openIds.delete(id);
  else openIds.add(id);
  card.classList.toggle("open");
};

$("studyLang").onchange = (e) =>
  chrome.storage.local.set({ studyLang: e.target.value });
$("enabled").onchange = (e) =>
  chrome.storage.local.set({ enabled: e.target.checked });
$("opts").onclick = (e) => {
  e.preventDefault();
  chrome.runtime.openOptionsPage();
};

load();
