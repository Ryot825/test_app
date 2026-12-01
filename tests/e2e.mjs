// きもちメモの通しテスト。Firebase エミュレーター上で動かす（npm test）。
// 1. この端末だけモード: 記録 → 編集 → 削除、リマインダー表示、ホーム画面追加（manifest / service worker / オフライン）
// 2. ふたりで共有モード: 夫が共有を開始 → 妻がコードで参加 → 互いの記録・編集が同期される
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(here, "..", "public");
const SDK_DIR = path.join(here, "node_modules", "firebase");
let playwright;
try { playwright = require("playwright"); }
catch { playwright = require(path.join((process.env.NODE_PATH || "").split(":")[0], "playwright")); }

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".webmanifest": "application/manifest+json", ".png": "image/png", ".json": "application/json" };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (p.endsWith("/")) p += "index.html";
  const file = path.join(PUBLIC, p);
  if (!file.startsWith(PUBLIC) || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(5173, "localhost", r));
const BASE = "http://localhost:5173/";

let failures = 0;
function check(cond, label) {
  console.log(`${cond ? "  ✓" : "  ✗"} ${label}`);
  if (!cond) failures++;
}

const browser = await playwright.chromium.launch();

async function newPage({ shared }) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: shared ? "block" : "allow" });
  // Firebase SDK はネットに出ず node_modules から配信する
  await ctx.route("https://www.gstatic.com/firebasejs/11.10.0/*", (route) => {
    const name = new URL(route.request().url()).pathname.split("/").pop();
    route.fulfill({ path: path.join(SDK_DIR, name), contentType: "text/javascript" });
  });
  if (shared) {
    await ctx.route("**/firebase-config.js", (route) => route.fulfill({
      contentType: "text/javascript",
      body: `export const firebaseConfig = { apiKey: "demo-key", projectId: "demo-kimochi", authDomain: "demo-kimochi.firebaseapp.com", appId: "1:1:web:1" };`,
    }));
  }
  const page = await ctx.newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") page.errors.push(m.text()); });
  await page.goto(BASE + (shared ? "?emulator" : ""));
  return page;
}
const tab = (page, name) => page.click(`nav button[data-tab="${name}"]`);
async function record(page, { who, mood, trigger, action, result, note }) {
  await tab(page, "record");
  if (who) await page.click(`#f-who button[data-v="${who}"]`);
  await page.click(`#f-mood button[data-v="${mood}"]`);
  if (trigger) await page.click(`#f-triggers button:text-is("${trigger}")`);
  if (action) await page.click(`#f-actions button:text-is("${action}")`);
  if (result) await page.selectOption("#f-result", result);
  if (note) await page.fill("#f-note", note);
  await page.click("#save");
}
const entries = (page) => page.$$eval("#list .entry", (els) => els.map((e) => e.innerText.replace(/\s+/g, " ")));

// ------------------------------------------------------------ 1. この端末だけ
console.log("この端末だけモード");
{
  const page = await newPage({ shared: false });
  check((await page.textContent("#mode")).includes("この端末だけ"), "保存先の表示が「この端末だけ」");

  await record(page, { mood: 2, trigger: "寝不足", action: "話を聴いた", result: "good", note: "最初のメモ" });
  await tab(page, "history");
  let list = await entries(page);
  check(list.length === 1 && list[0].includes("最初のメモ") && list[0].includes("寝不足"), "記録が履歴に出る");

  // 編集
  await page.click("#list .edit");
  check(await page.isVisible("#editing-banner"), "編集モードになる");
  check((await page.inputValue("#f-note")) === "最初のメモ", "編集フォームに元の内容が入る");
  check(await page.$eval('#f-triggers button:text-is("寝不足")', (b) => b.classList.contains("sel")), "元のきっかけが選択済み");
  await page.click('#f-mood button[data-v="4"]');
  await page.fill("#f-note", "編集後のメモ");
  await page.click("#save");
  list = await entries(page);
  check(list.length === 1 && list[0].includes("編集後のメモ") && list[0].includes("いい感じ") && list[0].includes("編集済み"), "編集が反映され、件数は増えない");

  // リロードしても残る
  await page.reload();
  await tab(page, "history");
  list = await entries(page);
  check(list.length === 1 && list[0].includes("編集後のメモ"), "再読み込み後も記録が残る");

  // 妻と夫の両方を記録できる
  await record(page, { who: "husband", mood: 1, trigger: "仕事", note: "夫の記録" });
  await tab(page, "history");
  list = await entries(page);
  check(list.length === 2 && list.some((t) => /^\S+ 夫/.test(t) && t.includes("夫の記録")) && list.some((t) => /^\S+ 妻/.test(t) && t.includes("編集後のメモ")), "妻と夫の記録が、それぞれ名前つきで履歴に出る");
  await page.click('#h-filter button[data-v="husband"]');
  list = await entries(page);
  check(list.length === 1 && list[0].includes("夫の記録"), "履歴を「夫」だけに絞り込める");
  await page.click('#h-filter button[data-v="wife"]');
  list = await entries(page);
  check(list.length === 1 && list[0].includes("編集後のメモ"), "履歴を「妻」だけに絞り込める");
  await page.click('#h-filter button[data-v="all"]');
  await tab(page, "record");
  check(await page.$eval('#f-who button[data-v="husband"]', (b) => b.classList.contains("sel")), "次の記録では直前に選んだ人（夫）が選ばれている");
  check((await page.textContent("#f-mood-title")).includes("夫の機嫌"), "見出しが「夫の機嫌は？」になる");
  await tab(page, "insight");
  check((await page.textContent(".legend")).includes("妻") && (await page.textContent(".legend")).includes("夫"), "傾向の「ふたり」表示で妻と夫の線が出る");
  check((await page.$$("#insights circle")).length >= 2, "推移グラフに点が描かれる");
  await page.click('#i-filter button[data-v="husband"]');
  check((await page.textContent("#insights")).includes("仕事"), "傾向を「夫」だけに絞ると、夫のきっかけが出る");
  await tab(page, "history");
  const hidx = (await entries(page)).findIndex((t) => t.includes("夫の記録"));
  await page.locator("#list .edit").nth(hidx).click();
  check(await page.$eval('#f-who button[data-v="husband"]', (b) => b.classList.contains("sel")), "夫の記録を編集すると「夫」が選ばれている");
  await page.click("#edit-cancel");
  await page.locator("#list .del").nth(hidx).click();
  await page.locator("#list .del.armed").click();

  // 削除（2回タップ）
  await page.click("#list .del");
  check((await entries(page)).length === 1, "削除は1回目のタップでは消えない");
  await page.click("#list .del.armed");
  check((await entries(page)).length === 0, "2回目のタップで削除される");

  // リマインダー: 時刻を 00:00 にすると、記録がない今日はお知らせが出る
  await tab(page, "settings");
  await page.fill("#r-time", "00:00");
  await page.dispatchEvent("#r-time", "change");
  await tab(page, "record");
  check(await page.isVisible("#reminder-banner"), "記録がない日はリマインダーのお知らせが出る");
  await record(page, { mood: 3 });
  check(!(await page.isVisible("#reminder-banner")), "記録するとお知らせが消える");

  await tab(page, "settings");
  const gcal = await page.getAttribute("#r-google", "href");
  check(gcal.includes("calendar.google.com") && gcal.includes("RRULE%3AFREQ%3DDAILY"), "Googleカレンダーの毎日の予定リンクがある");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#r-ics")]);
  const ics = fs.readFileSync(await dl.path(), "utf8");
  check(ics.includes("RRULE:FREQ=DAILY") && ics.includes("BEGIN:VALARM") && /DTSTART:\d{8}T000000/.test(ics), "カレンダー用 .ics に毎日の通知が入っている");

  // PWA
  const manifest = await (await page.request.get(BASE + "manifest.webmanifest")).json();
  check(manifest.display === "standalone" && manifest.icons.some((i) => i.sizes === "512x512"), "manifest がある（standalone・512pxアイコン）");
  await page.waitForFunction(() => navigator.serviceWorker.controller || navigator.serviceWorker.ready.then(() => true), null, { timeout: 10000 });
  await page.reload();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 10000 });
  await page.context().setOffline(true);
  await page.reload();
  check((await page.textContent("h1")) === "きもちメモ", "オフラインでも開ける（service worker）");
  await page.context().setOffline(false);

  check(page.errors.length === 0, `エラーなし ${page.errors.join(" / ")}`);
  await page.context().close();
}

// ------------------------------------------------------------ 2. ふたりで共有
console.log("ふたりで共有モード");
{
  const husband = await newPage({ shared: true });
  // 共有前に端末内で1件記録しておく → 共有開始時にアップロードされる
  await record(husband, { mood: 2, trigger: "仕事", note: "共有前の記録" });
  await tab(husband, "settings");
  await husband.fill("#share-name", "夫");
  check(await husband.isChecked("#share-upload"), "端末内の記録を共有に入れるチェックがある");
  await husband.click("#share-create");
  await husband.waitForSelector("#share-code", { timeout: 15000 });
  const code = (await husband.textContent("#share-code")).trim();
  check(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/.test(code), `共有コードが発行される (${code})`);
  check((await husband.textContent("#mode")).includes("共有中"), "保存先の表示が「共有中」");
  await tab(husband, "history");
  await husband.waitForFunction(() => document.querySelectorAll("#list .entry").length === 1);
  check((await entries(husband))[0].includes("共有前の記録"), "共有前の記録がアップロードされる");

  const wife = await newPage({ shared: true });
  await tab(wife, "settings");
  await wife.fill("#share-name", "妻");
  await wife.fill("#share-join-code", "ZZZZZ-ZZZZZ");
  await wife.click("#share-join");
  await wife.waitForFunction(() => document.getElementById("toast").textContent.includes("見つかりません"), null, { timeout: 15000 });
  check(true, "間違ったコードでは参加できない");

  await wife.fill("#share-join-code", code.toLowerCase());
  await wife.click("#share-join");
  await wife.waitForSelector("#share-code", { timeout: 15000 });
  check((await wife.textContent("#share-code")).trim() === code, "正しいコード（小文字でも可）で参加できる");
  await tab(wife, "history");
  await wife.waitForFunction(() => document.querySelectorAll("#list .entry").length === 1, null, { timeout: 10000 });
  check((await entries(wife))[0].includes("共有前の記録") && (await entries(wife))[0].includes("記録: 夫"), "妻の端末に夫の記録が見える（記録者名つき）");

  // 妻が記録 → 夫に届く
  await record(wife, { who: "husband", mood: 5, action: "ハグ", result: "good", note: "妻からの記録" });
  await tab(husband, "history");
  await husband.waitForFunction(() => document.querySelectorAll("#list .entry").length === 2, null, { timeout: 10000 });
  check((await entries(husband)).some((t) => t.includes("妻からの記録") && t.includes("記録: 妻")), "妻の記録が夫の端末にすぐ届く");
  check((await entries(husband)).some((t) => /^\S+ 夫/.test(t) && t.includes("妻からの記録")), "妻の端末で記録した「夫の気持ち」が、夫として同期される");

  // 夫が妻の記録を編集 → 妻に届く
  const idx = (await entries(husband)).findIndex((t) => t.includes("妻からの記録"));
  await husband.locator("#list .edit").nth(idx).click();
  await husband.fill("#f-note", "夫が編集した");
  await husband.click("#save");
  await tab(wife, "history");
  await wife.waitForFunction(() => document.body.innerText.includes("夫が編集した"), null, { timeout: 10000 });
  check(true, "編集が相手の端末にも反映される");

  // 選択肢の追加も共有される
  await tab(wife, "settings");
  await wife.fill("#s-trigger-new", "義実家");
  await wife.click("#s-trigger-add");
  await tab(husband, "record");
  await husband.waitForSelector('#f-triggers button:text-is("義実家")', { timeout: 10000 });
  check(true, "きっかけの選択肢の追加も共有される");

  // 削除も共有される
  await tab(husband, "history");
  const before = (await entries(husband)).length;
  await husband.click("#list .del"); await husband.click("#list .del.armed");
  await tab(wife, "history");
  await wife.waitForFunction((n) => document.querySelectorAll("#list .entry").length === n - 1, before, { timeout: 10000 });
  check(true, "削除が相手の端末にも反映される");

  // 再起動しても共有のまま
  await wife.reload();
  await tab(wife, "history");
  await wife.waitForFunction(() => document.querySelectorAll("#list .entry").length >= 1, null, { timeout: 10000 });
  check((await wife.textContent("#mode")).includes("共有中"), "アプリを開き直しても共有のまま");

  const errs = [...husband.errors, ...wife.errors].filter((e) => !/permission|PERMISSION_DENIED|NOT_FOUND|not-found|status of 40[034]|共有コードが見つかりません/i.test(e));
  check(errs.length === 0, `エラーなし ${errs.join(" / ")}`);
}

await browser.close();
server.close();
console.log(failures ? `\n${failures} 件失敗` : "\nすべて成功");
process.exit(failures ? 1 : 0);
