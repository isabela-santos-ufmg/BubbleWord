(() => {
  // ---------- Estado ----------
  let enabled = true; // chave geral (popup / atalho Alt+Shift+W)
  let siteAllowed = null; // neste site: null = ainda não decidiu, true = usar, false = não usar
  let host = null;
  let shadow = null;
  let lastRange = null;
  let markList = []; // { range, id, data } — palavras marcadas nesta página
  const missed = new Set(); // ids que não foram achados na página

  const isOn = () => enabled && siteAllowed === true;
  const esc = (s) =>
    String(s ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
  const clean = (s) => String(s ?? "").replace(/\*+/g, "");
  const cssClean = (s) =>
    String(s ?? "")
      .replace(/(?:\.[\w-]+(?:\s*\.[\w-]+)*)\s*\{[^{}]*\}/g, "")
      .replace(/\s+/g, " ")
      .trim();

  // ---------- Bolinha do mouse ----------
  const ball = document.createElement("div");
  ball.className = "wcs-ball hidden";
  document.documentElement.appendChild(ball);

  let bx = 0,
    by = 0,
    raf = 0;
  document.addEventListener(
    "mousemove",
    (e) => {
      bx = e.clientX;
      by = e.clientY;
      ball.classList.remove("hidden");
      if (!raf)
        raf = requestAnimationFrame(() => {
          ball.style.transform = `translate3d(${bx}px, ${by}px, 0)`;
          raf = 0;
        });
    },
    { passive: true },
  );
  document.addEventListener(
    "mousedown",
    () => ball.classList.add("down"),
    true,
  );
  document.addEventListener(
    "mouseup",
    () => ball.classList.remove("down"),
    true,
  );
  document.documentElement.addEventListener("mouseleave", () =>
    ball.classList.add("hidden"),
  );

  // ---------- Marcador permanente ----------
  const marks = window.CSS && CSS.highlights ? new Highlight() : null;
  if (marks) CSS.highlights.set("wcs-mark", marks);

  function paint() {
    if (!marks) return;
    marks.clear();
    if (isOn()) markList.forEach((m) => marks.add(m.range));
  }

  const key = (u) => {
    try {
      const x = new URL(u);
      return x.origin + x.pathname;
    } catch (_) {
      return u;
    }
  };
  const samePage = (u) => key(u) === key(location.href);

  const dataFromEntry = (w) => ({
    word: w.word,
    sentence: w.sentence,
    lang: w.lang || "en",
    dict: {
      phonetic: w.phonetic || "",
      forms: w.forms || "",
      senses:
        w.senses || (w.definition ? [{ pos: "", text: w.definition }] : []),
      notice: "",
    },
    ai: {
      text: w.contextExplanation,
      model: w.aiModel,
      sense: w.sense || null,
    },
  });

  function buildTextMap() {
    const walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_TEXT,
      {
        acceptNode: (n) =>
          n.parentElement &&
          !/^(SCRIPT|STYLE|NOSCRIPT|TEXTAREA)$/.test(n.parentElement.tagName)
            ? NodeFilter.FILTER_ACCEPT
            : NodeFilter.FILTER_REJECT,
      },
    );
    const chars = [],
      map = [];
    let lastSpace = false,
      node;
    while ((node = walker.nextNode())) {
      const t = node.nodeValue;
      for (let i = 0; i < t.length; i++) {
        if (/\s/.test(t[i])) {
          if (lastSpace) continue;
          chars.push(" ");
          lastSpace = true;
        } else {
          chars.push(t[i]);
          lastSpace = false;
        }
        map.push([node, i]);
      }
    }
    return { text: chars.join(""), map };
  }

  function findRange(tm, w) {
    const needle = (w.sentence || "")
      .replace(/^…\s*/, "")
      .replace(/\s*…$/, "")
      .trim();
    if (!needle) return null;
    const at = tm.text.indexOf(needle);
    if (at < 0) return null;
    const word = w.word.replace(/\s+/g, " ").trim();
    const escRe = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const cjk = /\p{Script=Han}/u.test(word);
    const re = new RegExp(
      cjk ? escRe : "(?<![\\p{L}\\p{N}])" + escRe + "(?![\\p{L}\\p{N}])",
      "iu",
    );
    const m = re.exec(needle);
    if (!m) return null;
    const s = at + m.index,
      e = s + m[0].length - 1;
    try {
      const r = document.createRange();
      r.setStart(tm.map[s][0], tm.map[s][1]);
      r.setEnd(tm.map[e][0], tm.map[e][1] + 1);
      return r;
    } catch (_) {
      return null;
    }
  }

  let syncTimer;
  const scheduleSync = () => {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(syncMarks, 150);
  };
  async function syncMarks() {
    if (!isOn()) {
      paint();
      return;
    }
    const { words = [] } = await chrome.storage.local.get("words");
    const ids = new Set(words.map((w) => w.id));
    markList = markList.filter((m) => m.id === null || ids.has(m.id));
    const have = new Set(markList.map((m) => m.id));
    const pending = words.filter(
      (w) => !have.has(w.id) && !missed.has(w.id) && samePage(w.url),
    );
    if (pending.length) {
      const tm = buildTextMap();
      for (const w of pending) {
        const range = findRange(tm, w);
        if (range) markList.push({ range, id: w.id, data: dataFromEntry(w) });
        else missed.add(w.id);
      }
    }
    paint();
  }

  function markAt(x, y) {
    for (const m of markList) {
      if (!m.data) continue;
      for (const r of Array.from(m.range.getClientRects()))
        if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom)
          return m;
    }
    return null;
  }

  // ---------- Permissao ----------
  const ASK_STYLE = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    .ask { position: fixed; top: 16px; right: 16px; z-index: 2147483647; width: 300px; background: #fff; color: #333;
      border: 1px solid #E6E6E6; border-radius: 12px; padding: 14px; font: 14px/1.45 Georgia, "Times New Roman", serif;
      box-shadow: 0 8px 28px rgba(0,0,0,.22); }
    .t { font-size: 15px; }
    .o { color: #8E8E93; font-size: 12px; margin: 2px 0 10px; word-break: break-all; }
    .r { display: flex; gap: 6px; align-items: center; font-size: 12px; color: #8E8E93; cursor: pointer; }
    .b { display: flex; gap: 8px; justify-content: flex-end; margin-top: 12px; }
    button { font: 600 13px Georgia, serif; border: 0; border-radius: 999px; padding: 6px 14px; cursor: pointer; }
    .yes { background: #F4FF3A; color: #000; }
    .no { background: #F3F3F3; color: #4B4B50; }
  `;
  let askHost = null,
    askTimer = 0;

  function hideAsk() {
    clearTimeout(askTimer);
    if (askHost) {
      askHost.remove();
      askHost = null;
    }
  }

  function showAsk() {
    if (askHost || !/^(https?|file):$/.test(location.protocol)) return;
    askHost = document.createElement("div");
    const sh = askHost.attachShadow({ mode: "open" });
    sh.innerHTML = `<style>${ASK_STYLE}</style>
      <div class="ask" role="dialog" aria-label="Word Context Saver">
        <div class="t">Usar o <b>Word Context Saver</b> neste site?</div>
        <div class="o">${esc(location.hostname || location.href)}</div>
        <label class="r"><input type="checkbox" id="rem"> Lembrar a escolha para este site</label>
        <div class="b"><button class="no" id="no">Agora não</button><button class="yes" id="yes">Usar aqui</button></div>
      </div>`;
    document.documentElement.appendChild(askHost);

    const decide = async (allow) => {
      const decision = allow ? "allow" : "deny";
      if (sh.getElementById("rem").checked) {
        const { sitePrefs = {} } = await chrome.storage.local.get("sitePrefs");
        sitePrefs[location.origin] = decision;
        await chrome.storage.local.set({ sitePrefs });
      } else {
        try {
          sessionStorage.setItem("wcs:decision", decision);
        } catch (_) {} // vale só nesta aba
      }
      siteAllowed = allow;
      refresh();
    };
    sh.getElementById("yes").onclick = () => decide(true);
    sh.getElementById("no").onclick = () => decide(false);
    askTimer = setTimeout(hideAsk, 20000); // sem resposta: some e a extensão fica inativa
  }

  async function loadDecision() {
    const { sitePrefs = {} } = await chrome.storage.local.get("sitePrefs");
    let d = sitePrefs[location.origin];
    if (!d) {
      try {
        d = sessionStorage.getItem("wcs:decision");
      } catch (_) {}
    }
    siteAllowed = d === "allow" ? true : d === "deny" ? false : null;
  }

  function refresh() {
    const on = isOn();
    document.documentElement.classList.toggle("wcs-on", on);
    if (!on) {
      removeUI();
      ball.classList.add("hidden");
    }
    if (enabled && siteAllowed === null) showAsk();
    else hideAsk();
    scheduleSync();
  }

  (async () => {
    const r = await chrome.storage.local.get({ enabled: true });
    enabled = r.enabled;
    await loadDecision();
    refresh();
    setTimeout(() => {
      missed.clear();
      syncMarks();
    }, 2000); // páginas que carregam depois
  })();

  chrome.storage.onChanged.addListener(async (ch, area) => {
    if (area !== "local") return;
    if (ch.enabled) {
      enabled = ch.enabled.newValue;
      refresh();
    }
    if (ch.sitePrefs) {
      await loadDecision();
      refresh();
    }
    if (ch.words) scheduleSync();
  });

  const STYLE = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    .btn { position: fixed; z-index: 2147483647; background: #F4FF3A; color: #000;
      border: none; border-radius: 999px; padding: 5px 12px; font: 600 13px Georgia, serif; cursor: pointer;
      box-shadow: 0 2px 10px rgba(0,0,0,.25); }
    .panel { position: fixed; z-index: 2147483647; width: 360px; max-height: 60vh; overflow: auto;
      background: #fff; color: #333; border: 1px solid #E6E6E6; border-radius: 12px; padding: 14px;
      font: 13px/1.5 Georgia, "Times New Roman", serif; box-shadow: 0 8px 28px rgba(0,0,0,.22); }
    h3 { margin: 0 0 2px; font-size: 17px; }
    .tag { font: 600 10px system-ui, sans-serif; background: #F3F3F3; color: #8E8E93; border-radius: 999px; padding: 2px 7px; margin-left: 8px; vertical-align: middle; }
    .ph { color: #8E8E93; margin-bottom: 4px; }
    .sense { padding: 3px 6px; margin-top: 2px; border-radius: 6px; }
    .sense.hit { background: #EBFFB3; font-weight: 600; }
    .ai { margin-top: 10px; padding: 8px 10px; background: #DDFFE2; border-radius: 8px; white-space: pre-wrap; }
    .err { color: #b91c1c; margin-top: 6px; }
    .sent { margin-top: 8px; color: #8E8E93; font-style: italic; }
    .ok { margin-top: 8px; color: #15803d; font-size: 12px; }
  `;

  function ensureHost() {
    if (host) return;
    host = document.createElement("div");
    shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `<style>${STYLE}</style><div id="root"></div>`;
    document.documentElement.appendChild(host);
  }
  function removeUI() {
    if (host) {
      host.remove();
      host = null;
      shadow = null;
    }
  }

  function position(rect, w, h) {
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - w - 8));
    let top = rect.bottom + 8;
    if (top + h > window.innerHeight) top = Math.max(8, rect.top - h - 8);
    return { left, top };
  }

  function panelShell(rect) {
    removeUI();
    ensureHost();
    const root = shadow.getElementById("root");
    const p = position(rect, 360, 260);
    root.innerHTML = `<div class="panel" style="left:${p.left}px;top:${p.top}px"></div>`;
    return root.querySelector(".panel");
  }

  const LANG_TAG = { en: "EN", fr: "FR", it: "IT", es: "ES", zh: "中文" };
  function renderResult({ word, sentence, lang, dict, ai }, footer) {
    const tag = LANG_TAG[lang]
      ? `<span class="tag">${LANG_TAG[lang]}</span>`
      : "";
    let html = `<h3>${esc(word)}${tag}</h3>`;
    if (dict && dict.phonetic)
      html += `<div class="ph">${esc(dict.phonetic)}</div>`;
    if (dict && dict.forms) html += `<div class="ph">${esc(dict.forms)}</div>`;
    if (dict && dict.senses && dict.senses.length) {
      dict.senses.forEach((s, i) => {
        const hit = ai && ai.sense === i + 1;
        html += `<div class="sense${hit ? " hit" : ""}">${i + 1}. ${s.pos ? `<i>${esc(s.pos)}</i> ` : ""}${esc(cssClean(s.text))}${hit ? " ✓" : ""}</div>`;
      });
    } else if (!(dict && dict.notice))
      html += `<div class="err">Sem definição nos dicionários (pode ser flexão, expressão ou nome próprio).</div>`;
    if (dict && dict.notice)
      html += `<div class="err">${esc(dict.notice)}</div>`;
    if (ai && ai.text)
      html += `<div class="ai"><b>No contexto</b>${ai.model ? ` <small>(${esc(ai.model)})</small>` : ""}:\n${esc(clean(ai.text))}</div>`;
    else if (ai && ai.error)
      html += `<div class="err">IA: ${esc(ai.error)}</div>`;
    return html + `<div class="sent">“${esc(sentence)}”</div>` + footer;
  }

  function getSentence(sel) {
    const range = sel.getRangeAt(0);
    let el = range.commonAncestorContainer;
    if (el.nodeType === 3) el = el.parentElement;
    const block =
      el.closest("p,li,blockquote,td,h1,h2,h3,h4,article,section,div") || el;
    const pre = document.createRange();
    pre.selectNodeContents(block);
    pre.setEnd(range.startContainer, range.startOffset);
    const start = pre.toString().length;
    const full = block.textContent;
    const end = start + range.toString().length;
    const stop = /[.!?。！？\n]/; // inclui a pontuação chinesa
    let s = start;
    while (s > 0 && !stop.test(full[s - 1])) s--;
    let e = end;
    while (e < full.length && !stop.test(full[e])) e++;
    const sentence = full
      .slice(s, Math.min(e + 1, full.length))
      .replace(/\s+/g, " ")
      .trim();
    return clip(sentence, range.toString().trim(), 300);
  }
  function clip(sentence, word, max) {
    if (sentence.length <= max) return sentence;
    const i = Math.max(0, sentence.toLowerCase().indexOf(word.toLowerCase()));
    let a = Math.max(0, i - Math.floor(max / 2));
    let b = Math.min(sentence.length, a + max);
    a = Math.max(0, b - max);
    return (
      (a > 0 ? "… " : "") +
      sentence.slice(a, b).trim() +
      (b < sentence.length ? " …" : "")
    );
  }

  // ---------- Fluxos ----------
  function showButton(rect, word, sentence, range) {
    removeUI();
    ensureHost();
    const root = shadow.getElementById("root");
    const btn = document.createElement("button");
    btn.className = "btn";
    btn.textContent = "Significado";
    const p = position(rect, 110, 30);
    btn.style.left = p.left + "px";
    btn.style.top = p.top + "px";
    btn.onmousedown = (e) => e.preventDefault();
    btn.onclick = () => lookup(rect, word, sentence, range);
    root.appendChild(btn);
  }

  function lookup(rect, word, sentence, range) {
    const temp = { range, id: null, data: null }; // marca já na hora, antes da resposta
    markList.push(temp);
    paint();

    panelShell(rect).innerHTML = `<h3>${esc(word)}</h3><div>Carregando…</div>`;
    chrome.runtime.sendMessage(
      {
        type: "LOOKUP",
        word,
        sentence,
        url: location.href,
        pageLang: document.documentElement.lang || "",
      },
      (res) => {
        if (!res || res.error) {
          markList = markList.filter((m) => m !== temp);
          paint();
          const p = shadow && shadow.querySelector(".panel");
          if (p)
            p.innerHTML = `<h3>${esc(word)}</h3><div class="err">${esc(res?.error || "Erro")}</div>`;
          return;
        }
        const data = {
          word,
          sentence,
          lang: res.lang,
          dict: res.dict,
          ai: res.ai,
        };
        markList = markList.filter((m) => m === temp || m.id !== res.id);
        temp.id = res.id;
        temp.data = data;
        paint();
        const p = shadow && shadow.querySelector(".panel");
        if (p)
          p.innerHTML = renderResult(
            data,
            `<div class="ok">✓ Salvo automaticamente</div>`,
          );
      },
    );
  }

  function openSaved(hit) {
    const panel = panelShell(hit.range.getBoundingClientRect());
    panel.innerHTML = renderResult(
      hit.data,
      `<div class="ok">Já salva ✓</div>`,
    );
  }

  // ---------- Eventos ----------
  document.addEventListener("mouseup", (e) => {
    if (!isOn()) return;
    if (host && e.composedPath().includes(host)) return;
    const x = e.clientX,
      y = e.clientY;
    setTimeout(() => {
      const sel = window.getSelection();
      const text = sel ? sel.toString().trim() : "";
      if (!text || text.length > 40 || sel.rangeCount === 0) {
        const hit = !text ? markAt(x, y) : null; // clique simples sobre palavra marcada
        if (hit) openSaved(hit);
        else removeUI();
        return;
      }
      lastRange = sel.getRangeAt(0).cloneRange();
      showButton(
        lastRange.getBoundingClientRect(),
        text,
        getSentence(sel),
        lastRange,
      );
    }, 10);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      removeUI();
      hideAsk();
    }
  });
})();
