import { firebaseConfig } from "./firebase-config.js";
import {
  DEFAULTS, LocalStore, SharedStore, loadFirebase, createFamily, joinFamily,
  formatCode, lsGet, lsSet,
} from "./store.js";

const MOODS = [
  { v: 1, face: "😠", label: "怒り" },
  { v: 2, face: "😢", label: "落ち込み" },
  { v: 3, face: "😐", label: "ふつう" },
  { v: 4, face: "🙂", label: "いい感じ" },
  { v: 5, face: "😄", label: "ごきげん" },
];
const RESULT_LABEL = { good: "→ よくなった 😊", same: "→ 変わらない 😐", bad: "→ 逆効果 😣" };
const WD = "日月火水木金土";
const K_FAMILY = "kimochi-family";
const K_NAME = "kimochi-name";
const K_REMINDER = "kimochi-reminder";

// テスト用: localhost で ?emulator を付けたときだけ Firebase エミュレーターに接続
const EMULATOR = ["localhost", "127.0.0.1"].includes(location.hostname) && new URLSearchParams(location.search).has("emulator");

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
let toastTimer;
function toast(msg) {
  const t = $("toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 2200);
}
const fail = (e) => { console.error(e); toast(e && e.message ? e.message : "うまくいきませんでした"); };
function toLocalInput(d) { const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 16); }
const nowLocal = () => toLocalInput(new Date());
const todayKey = () => nowLocal().slice(0, 10);

// ---------------------------------------------------------------- 保存先
let store = null;
let unsubscribe = null;
let data = { entries: [], triggers: [...DEFAULTS.triggers], actions: [...DEFAULTS.actions] };

function useStore(s) {
  if (unsubscribe) unsubscribe();
  if (store) store.close();
  store = s;
  unsubscribe = store.subscribe((d) => { data = d; renderAll(); });
}

function onSharedError(err) {
  console.error(err);
  toast("共有データを読めませんでした。設定の「ふたりで共有」を確認してください");
}

async function connectShared(code) {
  const fb = await loadFirebase(firebaseConfig, { emulator: EMULATOR });
  useStore(new SharedStore(fb, code, { name: lsGet(K_NAME) || "", onError: onSharedError }));
}

async function initStore() {
  const code = lsGet(K_FAMILY);
  if (firebaseConfig && code) {
    renderAll(); // 接続できるまでは空のまま表示する
    try { await connectShared(code); }
    catch (e) { console.error(e); toast("共有データに接続できませんでした。この端末の記録を表示します"); useStore(new LocalStore()); }
  } else {
    useStore(new LocalStore());
  }
}

// ---------------------------------------------------------------- タブ
let currentTab = "record";
document.querySelectorAll("nav button").forEach((b) => b.onclick = () => showTab(b.dataset.tab));
function showTab(tab) {
  currentTab = tab;
  document.querySelectorAll("nav button").forEach((x) => x.classList.toggle("active", x.dataset.tab === tab));
  document.querySelectorAll("main section").forEach((s) => s.classList.toggle("active", s.id === tab));
  renderAll();
  window.scrollTo(0, 0);
}
function renderAll() {
  $("mode").textContent = store && store.mode === "shared" ? `ふたりで共有中${store.memberCount ? `（${store.memberCount}人）` : ""}` : "この端末だけ";
  $("mode").classList.toggle("shared", !!store && store.mode === "shared");
  renderForm();
  renderReminderBanner();
  if (currentTab === "history") renderHistory();
  if (currentTab === "insight") renderInsights();
  if (currentTab === "settings") renderSettings();
}

// ---------------------------------------------------------------- だれの気持ち
const PEOPLE = [
  { v: "wife", label: "妻" },
  { v: "husband", label: "夫" },
];
const K_WHO = "kimochi-who";
// who がない古い記録は、もともとの用途どおり「妻」として扱う
const whoOf = (e) => (e.who === "husband" ? "husband" : "wife");
const personLabel = (v) => (PEOPLE.find((p) => p.v === v) || PEOPLE[0]).label;

// 「すべて / 妻 / 夫」の切り替えボタン
function renderSeg(id, options, value, onPick) {
  $(id).innerHTML = options.map((o) =>
    `<button type="button" data-v="${o.v}" class="${o.v === value ? "sel" : ""} who-${o.v}" aria-pressed="${o.v === value}">${o.label}</button>`).join("");
  $(id).querySelectorAll("button").forEach((b) => b.onclick = () => onPick(b.dataset.v));
}
const FILTERS = [{ v: "all", label: "ふたり" }, ...PEOPLE];

// ---------------------------------------------------------------- 記録フォーム
const defaultWho = () => (lsGet(K_WHO) === "husband" ? "husband" : "wife");
let form = { who: defaultWho(), mood: null, triggers: new Set(), actions: new Set() };
let editingId = null;

function renderForm() {
  renderSeg("f-who", PEOPLE, form.who, (v) => { form.who = v; renderForm(); });
  $("f-mood").innerHTML = MOODS.map((m) =>
    `<button type="button" data-v="${m.v}" class="${form.mood === m.v ? "sel" : ""}" aria-pressed="${form.mood === m.v}">${m.face}<small>${m.label}</small></button>`).join("");
  $("f-mood").querySelectorAll("button").forEach((b) => b.onclick = () => { form.mood = +b.dataset.v; renderForm(); });
  $("f-mood-title").textContent = `${personLabel(form.who)}の機嫌は？`;
  // 編集中の記録に、今は選択肢にない項目が含まれていても表示する
  renderChips("f-triggers", [...new Set([...data.triggers, ...form.triggers])], form.triggers);
  renderChips("f-actions", [...new Set([...data.actions, ...form.actions])], form.actions);
  $("editing-banner").hidden = !editingId;
  $("save").textContent = editingId ? "更新する" : "記録する";
}
function renderChips(id, items, set) {
  $(id).innerHTML = items.map((t, i) => `<button type="button" class="chip ${set.has(t) ? "sel" : ""}" data-i="${i}" aria-pressed="${set.has(t)}">${esc(t)}</button>`).join("");
  $(id).querySelectorAll("button").forEach((b) => b.onclick = () => {
    const t = items[+b.dataset.i];
    set.has(t) ? set.delete(t) : set.add(t);
    b.classList.toggle("sel"); b.setAttribute("aria-pressed", set.has(t));
  });
}
function resetForm() {
  // 「だれの気持ち」は直前の選択を引き継ぐ
  form = { who: defaultWho(), mood: null, triggers: new Set(), actions: new Set() };
  editingId = null;
  $("f-date").value = nowLocal(); $("f-result").value = ""; $("f-note").value = "";
  renderForm();
}
function startEdit(id) {
  const e = data.entries.find((x) => x.id === id);
  if (!e) return;
  editingId = id;
  form = { who: whoOf(e), mood: e.mood, triggers: new Set(e.triggers || []), actions: new Set(e.actions || []) };
  $("f-date").value = e.date; $("f-result").value = e.result || ""; $("f-note").value = e.note || "";
  showTab("record");
}
$("edit-cancel").onclick = () => { resetForm(); showTab("history"); };

$("save").onclick = () => {
  if (!form.mood) return toast("機嫌を選んでください");
  if (!store) return toast("接続中です。少し待ってからもう一度押してください");
  const entry = {
    who: form.who,
    date: $("f-date").value || nowLocal(),
    mood: form.mood,
    triggers: [...form.triggers],
    actions: [...form.actions],
    result: $("f-result").value,
    note: $("f-note").value.trim(),
  };
  const wasEditing = editingId;
  if (!wasEditing) lsSet(K_WHO, form.who);
  // 共有時もまず端末内に反映されるので、サーバーの応答は待たない
  (wasEditing ? store.update(wasEditing, entry) : store.add(entry)).catch(fail);
  resetForm();
  toast(`${personLabel(entry.who)}の気持ちを${wasEditing ? "更新" : "記録"}しました`);
  if (wasEditing) showTab("history");
};

// ---------------------------------------------------------------- 履歴
let histFilter = "all";
function fmtDate(s) {
  const d = new Date(s);
  return `${d.getMonth() + 1}/${d.getDate()}（${WD[d.getDay()]}）${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}
function renderHistory() {
  renderSeg("h-filter", FILTERS, histFilter, (v) => { histFilter = v; renderHistory(); });
  const list = data.entries
    .filter((e) => histFilter === "all" || whoOf(e) === histFilter)
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
  if (!list.length) {
    $("list").innerHTML = data.entries.length
      ? `<div class="empty">${personLabel(histFilter)}の記録はまだありません</div>`
      : `<div class="empty">まだ記録がありません<br>設定の「サンプルを入れる」で試せます</div>`;
    return;
  }
  const shared = store?.mode === "shared";
  $("list").innerHTML = list.map((e) => {
    const m = MOODS.find((x) => x.v === e.mood) || MOODS[2];
    const by = shared && e.byName ? ` ・ 記録: ${esc(e.byName)}` : "";
    const w = whoOf(e);
    return `<div class="entry">
      <div class="face" aria-hidden="true">${m.face}</div>
      <div class="body">
        <div class="meta"><span class="who-badge who-${w}">${personLabel(w)}</span>${fmtDate(e.date)} ・ ${m.label}${by}${e.updatedAt ? " ・ 編集済み" : ""}${e.sample ? `<span class="sample-badge">サンプル</span>` : ""}</div>
        ${e.triggers?.length ? `<div class="tags">きっかけ: ${e.triggers.map((t) => `<span>${esc(t)}</span>`).join("")}</div>` : ""}
        ${e.actions?.length ? `<div class="tags">対応: ${e.actions.map((t) => `<span>${esc(t)}</span>`).join("")} ${RESULT_LABEL[e.result] || ""}</div>` : ""}
        ${e.note ? `<p>${esc(e.note)}</p>` : ""}
      </div>
      <div class="ops">
        <button class="edit" data-id="${esc(e.id)}">編集</button>
        <button class="del" data-id="${esc(e.id)}">削除</button>
      </div>
    </div>`;
  }).join("");
  $("list").querySelectorAll(".edit").forEach((b) => b.onclick = () => startEdit(b.dataset.id));
  $("list").querySelectorAll(".del").forEach((b) => b.onclick = () => {
    if (!b.classList.contains("armed")) { b.classList.add("armed"); b.textContent = "本当に削除"; return; }
    store.remove(b.dataset.id).catch(fail);
    toast("削除しました");
  });
}

// ---------------------------------------------------------------- 傾向
let insFilter = "all";
const avg = (ms) => ms.reduce((a, b) => a + b, 0) / ms.length;

function renderInsights() {
  renderSeg("i-filter", FILTERS, insFilter, (v) => { insFilter = v; renderInsights(); });
  const all = data.entries;
  const es = all.filter((e) => insFilter === "all" || whoOf(e) === insFilter);
  if (!es.length) {
    $("insights").innerHTML = all.length
      ? `<div class="empty">${personLabel(insFilter)}の記録はまだありません</div>`
      : `<div class="empty">記録がたまると、ここに傾向が表示されます<br>設定の「サンプルを入れる」で試せます</div>`;
    return;
  }
  let html = "";

  // 直近30日の推移: 「ふたり」のときは妻と夫を別の線で描く
  const series = (insFilter === "all" ? PEOPLE : PEOPLE.filter((p) => p.v === insFilter)).map((p) => {
    const mine = all.filter((e) => whoOf(e) === p.v);
    const days = [];
    for (let i = 29; i >= 0; i--) {
      const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - i);
      const key = toLocalInput(d).slice(0, 10);
      const ms = mine.filter((e) => String(e.date).slice(0, 10) === key).map((e) => e.mood);
      days.push({ d, avg: ms.length ? avg(ms) : null });
    }
    return { ...p, days };
  });
  const W = 600, H = 160, P = 24;
  const x = (i) => P + (i * (W - P * 2)) / 29, y = (v) => H - P - ((v - 1) * (H - P * 2)) / 4;
  let svg = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="直近30日の機嫌の推移">`;
  MOODS.forEach((m) => svg += `<line x1="${P}" x2="${W - P}" y1="${y(m.v)}" y2="${y(m.v)}" stroke="var(--border)"/><text x="0" y="${y(m.v) + 4}">${m.face}</text>`);
  series.forEach((s) => {
    const color = `var(--${s.v})`;
    const pts = s.days.map((d, i) => d.avg == null ? null : [x(i), y(d.avg)]).filter(Boolean);
    if (pts.length > 1) svg += `<polyline fill="none" stroke="${color}" stroke-width="2" points="${pts.map((p) => p.join(",")).join(" ")}"/>`;
    pts.forEach((p) => svg += `<circle cx="${p[0]}" cy="${p[1]}" r="3.5" fill="${color}"/>`);
  });
  [0, 7, 14, 21, 29].forEach((i) => svg += `<text x="${x(i) - 10}" y="${H - 6}">${series[0].days[i].d.getMonth() + 1}/${series[0].days[i].d.getDate()}</text>`);
  svg += `</svg>`;
  const legend = series.length > 1 ? `<div class="legend">${series.map((s) => `<span><i class="dot who-${s.v}"></i>${s.label}</span>`).join("")}</div>` : "";
  html += `<div class="card"><h3>直近30日の推移</h3>${svg}${legend}</div>`;

  // 曜日別の平均: 「ふたり」のときは並べて表示
  html += `<div class="card"><h3>曜日別の平均</h3>${WD.split("").map((w, i) => {
    const rows = series.map((s) => {
      const ms = all.filter((e) => whoOf(e) === s.v && new Date(e.date).getDay() === i).map((e) => e.mood);
      const a = ms.length ? avg(ms) : 0;
      return `<div class="stat"><span>${series.length > 1 ? `${w}・${s.label}` : w}</span><div class="barwrap"><div class="bar who-${s.v}" style="width:${(a / 5) * 100}%"></div></div><span>${ms.length ? a.toFixed(1) : "—"}</span></div>`;
    });
    return rows.join("");
  }).join("")}</div>`;

  const tc = {};
  es.filter((e) => e.mood <= 2).forEach((e) => (e.triggers || []).forEach((t) => tc[t] = (tc[t] || 0) + 1));
  const topT = Object.entries(tc).sort((a, b) => b[1] - a[1]).slice(0, 5);
  html += `<div class="card"><h3>機嫌が悪いときに多いきっかけ</h3>${topT.length
    ? topT.map(([t, n]) => `<div class="stat"><span>${esc(t)}</span><span>${n}回</span></div>`).join("")
    : `<div class="note">機嫌が悪い日の記録がまだありません</div>`}</div>`;

  const ac = {};
  es.filter((e) => RESULT_LABEL[e.result]).forEach((e) => (e.actions || []).forEach((a) => {
    ac[a] = ac[a] || { good: 0, same: 0, bad: 0 }; ac[a][e.result]++;
  }));
  const ranked = Object.entries(ac).map(([a, c]) => {
    const total = c.good + c.same + c.bad;
    return { a, total, rate: c.good / total, bad: c.bad };
  }).sort((p, q) => q.rate - p.rate || q.total - p.total);
  html += `<div class="card"><h3>効果があった対応</h3>${ranked.length
    ? ranked.map((r) => `<div class="stat"><span>${esc(r.a)}</span><div class="barwrap"><div class="bar" style="width:${r.rate * 100}%"></div></div><span>${Math.round(r.rate * 100)}%（${r.total}回${r.bad ? `・逆効果${r.bad}` : ""}）</span></div>`).join("")
    : `<div class="note">「対応」と「結果」を記録すると表示されます</div>`}</div>`;

  const summary = series.map((s) => {
    const ms = all.filter((e) => whoOf(e) === s.v).map((e) => e.mood);
    return `${s.label} ${ms.length}件・平均 ${ms.length ? avg(ms).toFixed(1) : "—"}`;
  }).join(" ／ ");
  html += `<p class="note">${summary}</p>`;
  $("insights").innerHTML = html;
}

// ---------------------------------------------------------------- 設定: 共有
let shareUi = { busy: false, confirmLeave: false };

function renderShare() {
  const el = $("share-body");
  if (!firebaseConfig) {
    el.innerHTML = `<p class="note" style="margin-top:0">ふたりで同じ記録を見るには、最初に一度だけ Firebase の設定が必要です。手順はリポジトリの <b>docs/SETUP.md</b> にあります。設定するまでは、記録はこの端末の中だけに保存されます。</p>`;
    return;
  }
  const name = lsGet(K_NAME) || "";
  if (!store) { el.innerHTML = `<p class="note" style="margin-top:0">接続しています…</p>`; return; }
  if (store.mode === "shared") {
    el.innerHTML = `
      <p style="margin:0 0 4px;font-size:13px">共有コード（相手の端末で入力してもらいます）</p>
      <div class="row" style="align-items:center">
        <span class="code" id="share-code">${esc(formatCode(store.code))}</span>
        <button class="ghost shrink" id="share-copy">コピー</button>
      </div>
      <label class="title" for="share-name">あなたの呼び名（履歴に表示）</label>
      <div class="row"><input id="share-name" value="${esc(name)}" placeholder="例：たろう"><button class="ghost shrink" id="share-name-save">保存</button></div>
      <p class="note">共有中の人数: ${store.memberCount || "—"}人。コードを知っている人は誰でも参加できるので、ほかの人には教えないでください。</p>
      <div style="margin-top:10px">${shareUi.confirmLeave
        ? `<div class="confirm">この端末での共有をやめます。共有中の記録は消えず、同じコードでいつでも戻れます。<div class="row"><button class="ghost strong" id="share-leave-ok">共有をやめる</button><button class="ghost" id="share-leave-no">キャンセル</button></div></div>`
        : `<button class="ghost" id="share-leave">この端末での共有をやめる</button>`}</div>`;
    $("share-copy").onclick = () => copyText(store.code, "コードをコピーしました");
    $("share-name-save").onclick = () => { const v = $("share-name").value.trim(); lsSet(K_NAME, v); store.name = v; toast("保存しました"); };
    if ($("share-leave")) $("share-leave").onclick = () => { shareUi.confirmLeave = true; renderShare(); };
    if ($("share-leave-no")) $("share-leave-no").onclick = () => { shareUi.confirmLeave = false; renderShare(); };
    if ($("share-leave-ok")) $("share-leave-ok").onclick = () => {
      lsSet(K_FAMILY, null); shareUi.confirmLeave = false; useStore(new LocalStore()); toast("この端末だけの保存に戻しました");
    };
    return;
  }
  const localCount = data.entries.filter((e) => !e.sample).length;
  el.innerHTML = `
    <p class="note" style="margin-top:0">記録をサーバーに保存して、ふたりの端末で同じデータを見られるようにします。</p>
    <label class="title" for="share-name">あなたの呼び名（履歴に表示）</label>
    <input id="share-name" value="${esc(name)}" placeholder="例：たろう">
    <div class="stack" style="margin-top:12px">
      <button class="ghost strong" id="share-create" ${shareUi.busy ? "disabled" : ""}>新しく共有を始める</button>
      ${localCount ? `<label class="check"><input type="checkbox" id="share-upload" checked> この端末の記録 ${localCount} 件も共有に入れる</label>` : ""}
    </div>
    <label class="title" for="share-join-code">相手から共有コードをもらった場合</label>
    <div class="row"><input id="share-join-code" placeholder="例：ABCDE-FGH23" autocomplete="off" autocapitalize="characters"><button class="ghost shrink" id="share-join" ${shareUi.busy ? "disabled" : ""}>参加</button></div>`;
  const saveName = () => lsSet(K_NAME, $("share-name").value.trim());
  $("share-create").onclick = async () => {
    saveName();
    const upload = $("share-upload")?.checked;
    const local = data;
    shareUi.busy = true; renderShare();
    try {
      const fb = await loadFirebase(firebaseConfig, { emulator: EMULATOR });
      const code = await createFamily(fb, { triggers: local.triggers, actions: local.actions });
      lsSet(K_FAMILY, code);
      await connectShared(code);
      if (upload) await store.addMany(local.entries.filter((e) => !e.sample));
      toast("共有を始めました。コードを相手に伝えてください");
    } catch (e) { fail(e); }
    shareUi.busy = false; renderAll();
  };
  $("share-join").onclick = async () => {
    saveName();
    const raw = $("share-join-code").value; // 再描画で入力欄が作り直される前に読む
    shareUi.busy = true; renderShare();
    try {
      const fb = await loadFirebase(firebaseConfig, { emulator: EMULATOR });
      const code = await joinFamily(fb, raw);
      lsSet(K_FAMILY, code);
      await connectShared(code);
      toast("共有に参加しました");
    } catch (e) { fail(e); }
    shareUi.busy = false; renderAll();
  };
}

function copyText(text, okMsg) {
  if (navigator.clipboard) navigator.clipboard.writeText(text).then(() => toast(okMsg), () => toast("コピーできませんでした。長押しで選択してください"));
  else toast("コピーできませんでした。長押しで選択してください");
}

// ---------------------------------------------------------------- 設定: リマインダー
function reminderTime() { return lsGet(K_REMINDER) || "21:00"; }
$("r-time").value = reminderTime();
$("r-time").onchange = () => { lsSet(K_REMINDER, $("r-time").value || "21:00"); updateGoogleLink(); renderReminderBanner(); };

function reminderStart() {
  const [h, m] = reminderTime().split(":").map(Number);
  const d = new Date(); d.setHours(h, m, 0, 0);
  if (d < new Date()) d.setDate(d.getDate() + 1);
  return d;
}
const pad = (n) => String(n).padStart(2, "0");
const icsLocal = (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`;

export function buildIcs(start, appUrl) {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
  return [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//kimochi-memo//JA", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:kimochi-reminder-${Date.now()}@kimochi-memo`,
    `DTSTAMP:${stamp}`,
    `DTSTART:${icsLocal(start)}`,
    "DURATION:PT5M",
    "RRULE:FREQ=DAILY",
    "SUMMARY:きもちメモを記録する",
    `DESCRIPTION:今日の様子を記録しましょう ${appUrl}`,
    `URL:${appUrl}`,
    "BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:きもちメモを記録する", "TRIGGER:PT0M", "END:VALARM",
    "END:VEVENT", "END:VCALENDAR", "",
  ].join("\r\n");
}
function appUrl() { return location.origin + location.pathname; }
$("r-ics").onclick = () => {
  const ics = buildIcs(reminderStart(), appUrl());
  saveFile(new Blob([ics], { type: "text/calendar;charset=utf-8" }), "kimochi-memo-reminder.ics");
};
function updateGoogleLink() {
  const s = reminderStart(); const e = new Date(s.getTime() + 5 * 60000);
  const q = new URLSearchParams({
    action: "TEMPLATE", text: "きもちメモを記録する", dates: `${icsLocal(s)}/${icsLocal(e)}`,
    recur: "RRULE:FREQ=DAILY", details: `今日の様子を記録しましょう ${appUrl()}`,
  });
  $("r-google").href = "https://calendar.google.com/calendar/render?" + q.toString();
}
function renderReminderBanner() {
  const [h, m] = reminderTime().split(":").map(Number);
  const now = new Date();
  const past = now.getHours() * 60 + now.getMinutes() >= h * 60 + m;
  const hasToday = data.entries.some((e) => String(e.date).slice(0, 10) === todayKey());
  $("reminder-banner").hidden = !(past && !hasToday && !editingId);
}

// ---------------------------------------------------------------- 設定: ホーム画面に追加
let installEvent = null;
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvent = e; renderInstall(); });
window.addEventListener("appinstalled", () => { installEvent = null; toast("ホーム画面に追加しました"); renderInstall(); });
function renderInstall() {
  const el = $("install-body");
  const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (standalone) { el.innerHTML = `<p class="note" style="margin-top:0">ホーム画面から起動しています。</p>`; return; }
  if (installEvent) {
    el.innerHTML = `<button class="ghost strong" id="install-btn">ホーム画面に追加する</button>`;
    $("install-btn").onclick = async () => { installEvent.prompt(); await installEvent.userChoice; installEvent = null; renderInstall(); };
    return;
  }
  el.innerHTML = ios
    ? `<p class="note" style="margin-top:0">Safari で開き、下の共有ボタン（□に↑）→「ホーム画面に追加」を選んでください。</p>`
    : `<p class="note" style="margin-top:0">ブラウザのメニュー（︙）から「ホーム画面に追加」または「アプリをインストール」を選んでください。</p>`;
}

// ---------------------------------------------------------------- 設定: 選択肢
function renderOptions() {
  ["triggers", "actions"].forEach((k) => {
    const el = $(k === "triggers" ? "s-triggers" : "s-actions");
    el.innerHTML = data[k].map((t, i) => `<button class="chip" data-i="${i}">${esc(t)} ×</button>`).join("");
    el.querySelectorAll("button").forEach((b) => b.onclick = () => {
      const list = data[k].filter((_, i) => i !== +b.dataset.i);
      store.setOptions(k, list).catch(fail);
    });
  });
}
function addOption(k, inputId) {
  const v = $(inputId).value.trim();
  if (!v || data[k].includes(v)) return;
  $(inputId).value = "";
  store.setOptions(k, [...data[k], v]).catch(fail);
}
$("s-trigger-add").onclick = () => addOption("triggers", "s-trigger-new");
$("s-action-add").onclick = () => addOption("actions", "s-action-new");

function renderSettings() {
  renderShare();
  if (!store) return;
  renderInstall();
  renderOptions();
  updateGoogleLink();
}

// ---------------------------------------------------------------- 設定: サンプル
$("sample-add").onclick = async () => {
  try {
    await store.removeMany(data.entries.filter((e) => e.sample).map((e) => e.id));
    const T = data.triggers, A = data.actions;
    const pick = (arr, n) => [...arr].sort(() => Math.random() - 0.5).slice(0, n);
    const list = [];
    for (const who of ["wife", "husband"]) for (let i = 20; i >= 0; i--) {
      const d = new Date(); d.setDate(d.getDate() - i); d.setHours((who === "wife" ? 19 : 21) + (i % 2), (i * 13) % 60, 0, 0);
      const wd = d.getDay();
      // 例: 妻は月曜に下がりがち、夫は水曜に下がりがち
      let mood = who === "wife" ? (wd === 1 ? 2 : wd === 5 || wd === 6 ? 4 : 3) : (wd === 3 ? 2 : wd === 0 || wd === 6 ? 4 : 3);
      mood = Math.max(1, Math.min(5, mood + (Math.random() < 0.3 ? (Math.random() < 0.5 ? -1 : 1) : 0)));
      const low = mood <= 2;
      const triggers = low ? pick(T.filter((t) => ["寝不足", "仕事", "疲れ", "家事"].includes(t)), 2) : mood >= 4 ? [] : pick(T, 1);
      const actions = low ? pick(A, 1 + (i % 2)) : [];
      const goodish = actions.some((a) => ["話を聴いた", "家事をした", "ねぎらった"].includes(a));
      const result = actions.length ? (goodish ? "good" : actions.includes("謝った") ? "same" : Math.random() < 0.3 ? "bad" : "same") : "";
      list.push({ who, date: toLocalInput(d), mood, triggers, actions, result, note: low ? "（例）" : "", sample: true });
    }
    await store.addMany(list);
    toast("サンプルを入れました");
  } catch (e) { fail(e); }
};
$("sample-del").onclick = () => {
  store.removeMany(data.entries.filter((e) => e.sample).map((e) => e.id)).then(() => toast("サンプルを消しました"), fail);
};

// ---------------------------------------------------------------- 設定: バックアップ
function saveFile(blob, filename) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
$("export").onclick = () => {
  const out = { entries: data.entries.map(({ id, ...rest }) => rest), triggers: data.triggers, actions: data.actions };
  $("export-text").value = JSON.stringify(out, null, 2);
  $("export-box").hidden = false;
};
$("export-copy").onclick = () => copyText($("export-text").value, "コピーしました");
$("export-dl").onclick = () => saveFile(new Blob([$("export-text").value], { type: "application/json" }), `kimochi-memo-${todayKey()}.json`);
$("import").onclick = () => $("import-file").click();
$("import-file").onchange = async (ev) => {
  const f = ev.target.files[0]; ev.target.value = "";
  if (!f) return;
  let d;
  try {
    d = JSON.parse(await f.text());
    if (!Array.isArray(d.entries)) throw new Error();
  } catch (e) { return toast("ファイルの形式が正しくありません"); }
  const box = $("import-confirm");
  box.innerHTML = `${d.entries.length}件の記録を読み込みます。${store.mode === "shared" ? "共有中の記録（相手の端末にも表示中のもの）" : "今の記録"}はすべて置き換わります。<div class="row"><button class="ghost strong" id="imp-ok">置き換えて読み込む</button><button class="ghost" id="imp-no">やめる</button></div>`;
  box.hidden = false;
  $("imp-no").onclick = () => box.hidden = true;
  $("imp-ok").onclick = () => {
    box.hidden = true;
    store.replaceAll(d).then(() => toast("読み込みました"), fail);
  };
};

// ---------------------------------------------------------------- 起動
if ("serviceWorker" in navigator && (location.protocol === "https:" || EMULATOR || location.hostname === "localhost")) {
  navigator.serviceWorker.register("sw.js").catch((e) => console.warn("service worker", e));
}
resetForm();
initStore();
setInterval(renderReminderBanner, 60 * 1000);
