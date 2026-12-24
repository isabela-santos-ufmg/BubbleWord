import { importCedict, countZh, clearZh } from "./lang/zh.js";

const $ = id => document.getElementById(id);
const DEFAULTS = {
  apiUrl: "https://api.groq.com/openai/v1/chat/completions",
  model: "openai/gpt-oss-20b",
  apiKey: "",
  mwKey: "",
  explainLang: "português do Brasil",
  zhScript: "simplificados",
  fallbackModels: "qwen/qwen3.8-27b,openai/gpt-oss-120b"
};
const ids = Object.keys(DEFAULTS);

chrome.storage.sync.get(DEFAULTS).then(cfg => ids.forEach(i => ($(i).value = cfg[i])));

$("save").onclick = async () => {
  const cfg = {};
  ids.forEach(i => (cfg[i] = $(i).value.trim()));
  await chrome.storage.sync.set(cfg);
  $("msg").textContent = "Salvo ✓";
};

// ---------- Modelos disponíveis ----------
$("list").onclick = async () => {
  const out = $("models");
  out.textContent = "Buscando…";
  try {
    const key = $("apiKey").value.trim();
    const base = $("apiUrl").value.trim().replace(/\/chat\/completions\/?$/, "");
    const res = await fetch(base + "/models", { headers: { Authorization: "Bearer " + key } });
    if (!res.ok) throw new Error("Erro " + res.status);
    const data = await res.json();
    const list = data.data.map(m => m.id)
      .filter(id => !/whisper|guard|safeguard|orpheus|tts|playai/i.test(id)).sort();
    out.innerHTML = "Clique para usar como principal:<br>";
    list.forEach(id => {
      const b = document.createElement("button");
      b.textContent = id;
      b.style.margin = "3px";
      b.onclick = () => { $("model").value = id; };
      out.appendChild(b);
    });
  } catch (e) { out.textContent = "Falha: " + e.message; }
};

// ---------- Dicionário chinês ----------
async function refreshZh() {
  try {
    const n = await countZh();
    $("zhStatus").textContent = n ? `✓ ${n.toLocaleString("pt-BR")} verbetes instalados.` : "Nenhum dicionário instalado.";
  } catch (e) { $("zhStatus").textContent = "Erro ao ler o dicionário: " + e.message; }
}
$("zhImport").onclick = async () => {
  const file = $("zhFile").files[0];
  if (!file) { $("zhStatus").textContent = "Escolha o arquivo do CC-CEDICT primeiro."; return; }
  const prog = $("zhProg");
  prog.hidden = false; prog.removeAttribute("value");
  $("zhStatus").textContent = "Lendo o arquivo…";
  try {
    const n = await importCedict(file, (done, total) => {
      prog.max = total; prog.value = done;
      $("zhStatus").textContent = `Importando… ${done.toLocaleString("pt-BR")} / ${total.toLocaleString("pt-BR")}`;
    });
    $("zhStatus").textContent = `✓ Pronto: ${n.toLocaleString("pt-BR")} verbetes importados.`;
  } catch (e) { $("zhStatus").textContent = "Falha: " + e.message; }
  prog.hidden = true;
};
$("zhClear").onclick = async () => { await clearZh(); refreshZh(); };
refreshZh();

// ---------- Sites lembrados ----------
async function renderSites() {
  const { sitePrefs = {} } = await chrome.storage.local.get("sitePrefs");
  const box = $("sites");
  box.textContent = "";
  const origins = Object.keys(sitePrefs);
  if (!origins.length) { box.innerHTML = '<span class="muted">Nenhum site lembrado. A extensão pergunta a cada site novo.</span>'; return; }
  origins.forEach(o => {
    const row = document.createElement("div");
    row.className = "row";
    const label = document.createElement("span");
    label.textContent = `${o} — ${sitePrefs[o] === "allow" ? "usar" : "não usar"}`;
    const btn = document.createElement("button");
    btn.textContent = "Esquecer";
    btn.onclick = async () => { delete sitePrefs[o]; await chrome.storage.local.set({ sitePrefs }); renderSites(); };
    row.append(label, btn);
    box.appendChild(row);
  });
}
renderSites();
