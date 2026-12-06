"use strict";
// UFC Edit panel: starts the "UFC Edit yap" workflow of 7mtoker/ufc-edit-cloud and lists runs + finished videos.
// The token never leaves this browser except to api.github.com.
const REPO = "7mtoker/ufc-edit-cloud";
const WF = "edit.yml";
const API = "https://api.github.com";
const KEY = "ufcPanelToken";
const $ = (id) => document.getElementById(id);
let memToken = "";
let timer = null;

function getToken() {
  try { return localStorage.getItem(KEY) || memToken; } catch (e) { return memToken; }
}
function setToken(t) {
  memToken = t;
  try { t ? localStorage.setItem(KEY, t) : localStorage.removeItem(KEY); } catch (e) { /* private mode: memory only */ }
}

class ApiError extends Error {
  constructor(status, msg) { super(msg); this.status = status; }
}

function explain(status, body) {
  const m = (body && body.message) || "";
  if (status === 401) return "Token yanlış ya da süresi dolmuş. Yeni token oluşturup tekrar gir.";
  if (status === 403) {
    if (/rate limit/i.test(m)) return "GitHub istek sınırı doldu, birkaç dakika sonra tekrar dene.";
    return "Token'ın bu işlem için izni yok. Gerekli: Actions = Read and write, Contents = Read-only.";
  }
  if (status === 404) return "Repoya erişim yok. Token'da 'ufc-edit-cloud' reposu seçili mi, sahibi 7mtoker mı?";
  if (status === 422) return "Girdi hatalı: " + (m || "kutuları kontrol et") + ".";
  if (status === 0) return "İnternet bağlantısı yok ya da GitHub'a ulaşılamıyor.";
  return `GitHub hatası (${status}): ${m || "bilinmeyen hata"}`;
}

async function api(path, opts = {}) {
  let r;
  try {
    r = await fetch(API + path, {
      ...opts,
      headers: {
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "Authorization": "Bearer " + getToken(),
        ...(opts.body ? { "Content-Type": "application/json" } : {}),
      },
      cache: "no-store",
    });
  } catch (e) {
    throw new ApiError(0, explain(0));
  }
  if (r.status === 204) return null;
  let body = null;
  try { body = await r.json(); } catch (e) { /* empty */ }
  if (!r.ok) {
    if (r.status === 401) showToken(explain(401));
    throw new ApiError(r.status, explain(r.status, body));
  }
  return body;
}

function msg(el, text, kind) {
  el.textContent = text || "";
  el.className = "msg" + (kind ? " " + kind : "");
}

function showToken(text) {
  $("tokenBox").hidden = false;
  for (const id of ["formBox", "runsBox", "videosBox"]) $(id).hidden = true;
  $("logout").hidden = true;
  if (text) msg($("tokenMsg"), text, "err");
  stopRefresh();
}

function showApp() {
  $("tokenBox").hidden = true;
  for (const id of ["formBox", "runsBox", "videosBox"]) $(id).hidden = false;
  $("logout").hidden = false;
  refresh();
  startRefresh();
}

// ---------------------------------------------------------------- token
$("tokenSave").addEventListener("click", async () => {
  const t = $("tokenIn").value.trim();
  if (!t) return msg($("tokenMsg"), "Token'ı yapıştır.", "err");
  setToken(t);
  msg($("tokenMsg"), "Kontrol ediliyor…");
  try {
    await api(`/repos/${REPO}/actions/workflows/${WF}`);
    $("tokenIn").value = "";
    msg($("tokenMsg"), "");
    showApp();
  } catch (e) {
    setToken("");
    showToken(e.message);
  }
});

$("logout").addEventListener("click", () => {
  setToken("");
  showToken("");
  msg($("tokenMsg"), "Token bu tarayıcıdan silindi.", "ok");
});

// ---------------------------------------------------------------- start an edit
const RANGE = /^\d+([.:]\d{1,2})?-\d+([.:]\d{1,2})?(,\d+([.:]\d{1,2})?-\d+([.:]\d{1,2})?)*$/;

$("form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const f = new FormData(ev.target);
  const v = (k) => String(f.get(k) || "").trim();
  const inputs = {
    fighter: v("fighter"),
    opponent: v("opponent"),
    music: v("music"),
    range: v("range").replace(/\s+/g, ""),
    style: v("style") || "hype",
    mode: v("mode") || "auto",
    format: "9:16",
    clips: "",
  };
  const out = $("formMsg");
  if (!inputs.fighter) return msg(out, "Dövüşçü adını yaz.", "err");
  if (!inputs.music) return msg(out, "Şarkı linkini yaz.", "err");
  if (!RANGE.test(inputs.range)) return msg(out, "Aralık şöyle olmalı: 0.45-1.15", "err");
  const btn = $("go");
  btn.disabled = true;
  msg(out, "Gönderiliyor…");
  try {
    await api(`/repos/${REPO}/actions/workflows/${WF}/dispatches`, {
      method: "POST",
      body: JSON.stringify({ ref: "main", inputs }),
    });
    msg(out, "Edit başladı. Aşağıdaki listede görünecek (1–2,5 saat sürer).", "ok");
    setTimeout(refresh, 3000);
    setTimeout(refresh, 9000);
  } catch (e) {
    msg(out, e.message, "err");
  } finally {
    btn.disabled = false;
  }
});

// ---------------------------------------------------------------- lists
const STATE = {
  queued: ["Sırada", "run"], waiting: ["Bekliyor", "run"], pending: ["Bekliyor", "run"],
  requested: ["Sırada", "run"], in_progress: ["Çalışıyor", "run"],
};
const DONE = {
  success: ["Bitti", "ok"], failure: ["Hata", "bad"], cancelled: ["İptal edildi", "bad"],
  timed_out: ["Süre doldu", "bad"], startup_failure: ["Başlamadı", "bad"],
};

function minutes(a, b) {
  const m = Math.max(0, Math.round((b - a) / 60000));
  return m >= 60 ? `${Math.floor(m / 60)} sa ${m % 60} dk` : `${m} dk`;
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

async function loadRuns() {
  const d = await api(`/repos/${REPO}/actions/workflows/${WF}/runs?per_page=8`);
  const ul = $("runs");
  ul.replaceChildren();
  const runs = (d && d.workflow_runs) || [];
  if (!runs.length) ul.append(el("li", "empty", "Henüz edit yok."));
  for (const r of runs) {
    const [label, kind] = r.status === "completed" ? (DONE[r.conclusion] || [r.conclusion || "Bitti", "bad"])
      : (STATE[r.status] || [r.status, "run"]);
    const start = new Date(r.run_started_at || r.created_at);
    const end = r.status === "completed" ? new Date(r.updated_at) : new Date();
    const li = el("li", "runrow");
    li.append(el("span", "dot " + kind));
    const a = el("a", null, r.display_title || r.name);
    a.href = r.html_url;
    a.target = "_blank";
    a.rel = "noopener";
    li.append(a);
    li.append(el("span", "meta",
      `${label} · ${minutes(start, end)} · ${start.toLocaleString("tr-TR", { dateStyle: "short", timeStyle: "short" })} · günlük için dokun`));
    ul.append(li);
  }
  $("runsAge").textContent = "güncellendi " + new Date().toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

async function loadVideos() {
  const d = await api(`/repos/${REPO}/releases?per_page=20`);
  const ul = $("videos");
  ul.replaceChildren();
  const rel = (d || []).filter((r) => /^edit-/.test(r.tag_name) && r.assets && r.assets.length);
  if (!rel.length) ul.append(el("li", "empty", "Henüz biten video yok."));
  for (const r of rel) {
    const a = r.assets.find((x) => /\.mp4$/i.test(x.name)) || r.assets[0];
    const li = el("li", "vid");
    li.append(el("div", "t", r.name || r.tag_name));
    li.append(el("div", "meta", `${new Date(r.published_at || r.created_at).toLocaleString("tr-TR",
      { dateStyle: "short", timeStyle: "short" })} · ${(a.size / 1e6).toFixed(0)} MB`));
    const dl = el("a", "dl", "▶ İndir / İzle");
    dl.href = a.browser_download_url;
    dl.target = "_blank";
    dl.rel = "noopener";
    const pg = el("a", "dl alt", "Ayrıntılar (şarkı modu, çekim sayısı)");
    pg.href = r.html_url;
    pg.target = "_blank";
    pg.rel = "noopener";
    li.append(dl, pg);
    ul.append(li);
  }
}

async function refresh() {
  if (!getToken()) return;
  const results = await Promise.allSettled([loadRuns(), loadVideos()]);
  const bad = results.find((x) => x.status === "rejected");
  if (bad && bad.reason && bad.reason.status !== 401) {
    $("runsAge").textContent = bad.reason.message;
  }
}

function startRefresh() {
  stopRefresh();
  timer = setInterval(() => { if (!document.hidden) refresh(); }, 20000);
}
function stopRefresh() {
  if (timer) clearInterval(timer);
  timer = null;
}
document.addEventListener("visibilitychange", () => { if (!document.hidden && getToken()) refresh(); });

// ---------------------------------------------------------------- start
if (getToken()) showApp(); else showToken("");
