// データの保存先。
// LocalStore  … この端末のブラウザ内（localStorage）だけに保存
// SharedStore … Firebase（Firestore）に保存し、同じ「共有コード」の端末どうしで同期
// どちらも同じメソッドを持つので、画面側は保存先を意識しなくてよい。

export const DEFAULTS = {
  triggers: ["寝不足", "疲れ", "仕事", "家事", "育児", "体調", "生理周期", "空腹", "相手の言動", "約束を忘れた", "人間関係", "天気", "不明"],
  actions: ["話を聴いた", "謝った", "家事をした", "そっとしておいた", "ねぎらった", "ハグ", "甘いものを買った", "休ませた", "外食に誘った"],
};

const LS_KEY = "kimochi-memo-v1";
const ENTRY_FIELDS = ["who", "date", "mood", "triggers", "actions", "result", "note", "sample", "by", "byName", "createdAt", "updatedAt"];

export function lsGet(k) {
  try { return localStorage.getItem(k); } catch (e) { return null; }
}
export function lsSet(k, v) {
  try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); return true; } catch (e) { return false; }
}

const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

// Firestore は undefined を受け付けないので、既知の項目だけを取り出す
function clean(e) {
  const out = {};
  for (const k of ENTRY_FIELDS) if (e[k] !== undefined) out[k] = e[k];
  if (!out.sample) delete out.sample;
  return out;
}

class Emitter {
  constructor() { this.listeners = new Set(); }
  subscribe(fn) { this.listeners.add(fn); fn(this.data); return () => this.listeners.delete(fn); }
  emit() { this.listeners.forEach((fn) => fn(this.data)); }
}

// ---------------------------------------------------------------- local
export class LocalStore extends Emitter {
  constructor() {
    super();
    this.mode = "local";
    this.data = LocalStore.read();
  }
  static read() {
    try {
      const d = JSON.parse(lsGet(LS_KEY));
      if (d && Array.isArray(d.entries)) {
        return { entries: d.entries, triggers: d.triggers || [...DEFAULTS.triggers], actions: d.actions || [...DEFAULTS.actions] };
      }
    } catch (e) {}
    return { entries: [], triggers: [...DEFAULTS.triggers], actions: [...DEFAULTS.actions] };
  }
  save() {
    if (!lsSet(LS_KEY, JSON.stringify(this.data))) throw new Error("この端末に保存できませんでした");
    this.emit();
  }
  async add(e) { this.data.entries.push({ ...clean(e), id: newId(), createdAt: Date.now() }); this.save(); }
  async addMany(list) { list.forEach((e) => this.data.entries.push({ ...clean(e), id: newId(), createdAt: Date.now() })); this.save(); }
  async update(id, patch) {
    const i = this.data.entries.findIndex((x) => x.id === id);
    if (i < 0) throw new Error("記録が見つかりません");
    this.data.entries[i] = { ...this.data.entries[i], ...clean(patch), updatedAt: Date.now() };
    if (!patch.sample) delete this.data.entries[i].sample;
    this.save();
  }
  async remove(id) { this.data.entries = this.data.entries.filter((e) => e.id !== id); this.save(); }
  async removeMany(ids) { const s = new Set(ids); this.data.entries = this.data.entries.filter((e) => !s.has(e.id)); this.save(); }
  async setOptions(kind, list) { this.data[kind] = list; this.save(); }
  async replaceAll(d) {
    this.data = {
      entries: d.entries.map((e) => ({ ...clean(e), id: e.id || newId() })),
      triggers: d.triggers || [...DEFAULTS.triggers],
      actions: d.actions || [...DEFAULTS.actions],
    };
    this.save();
  }
  close() {}
}

// ---------------------------------------------------------------- firebase
const SDK = "https://www.gstatic.com/firebasejs/11.10.0/";
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 紛らわしい 0/O, 1/I は除外
let fbPromise = null;

export function loadFirebase(config, { emulator = false } = {}) {
  if (!fbPromise) {
    fbPromise = (async () => {
      const [appM, authM, fs] = await Promise.all([
        import(SDK + "firebase-app.js"),
        import(SDK + "firebase-auth.js"),
        import(SDK + "firebase-firestore.js"),
      ]);
      const app = appM.initializeApp(config);
      const auth = authM.getAuth(app);
      let db;
      try {
        db = fs.initializeFirestore(app, { localCache: fs.persistentLocalCache({ tabManager: fs.persistentMultipleTabManager() }) });
      } catch (e) {
        db = fs.getFirestore(app);
      }
      if (emulator) {
        authM.connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
        fs.connectFirestoreEmulator(db, "127.0.0.1", 8080);
      }
      await auth.authStateReady();
      if (!auth.currentUser) await authM.signInAnonymously(auth);
      return { fs, db, auth, uid: auth.currentUser.uid };
    })().catch((e) => { fbPromise = null; throw e; });
  }
  return fbPromise;
}

export function normalizeCode(code) {
  return String(code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}
export function formatCode(code) {
  return code.replace(/(.{5})(?=.)/, "$1-");
}

function genCode() {
  const buf = new Uint8Array(10);
  crypto.getRandomValues(buf);
  return [...buf].map((b) => CODE_CHARS[b % CODE_CHARS.length]).join("");
}

export async function createFamily(fb, { triggers, actions }) {
  const { fs, db, uid } = fb;
  const code = genCode();
  await fs.setDoc(fs.doc(db, "families", code), { members: [uid], triggers, actions, createdAt: fs.serverTimestamp() });
  return code;
}

export async function joinFamily(fb, rawCode) {
  const { fs, db, uid } = fb;
  const code = normalizeCode(rawCode);
  if (code.length !== 10) throw new Error("共有コードは10文字です");
  try {
    await fs.updateDoc(fs.doc(db, "families", code), { members: fs.arrayUnion(uid) });
  } catch (e) {
    if (e.code === "not-found" || e.code === "permission-denied") throw new Error("共有コードが見つかりません。入力を確かめてください");
    throw e;
  }
  return code;
}

export class SharedStore extends Emitter {
  constructor(fb, code, { name = "", onError } = {}) {
    super();
    this.mode = "shared";
    this.fb = fb;
    this.code = code;
    this.name = name;
    this.memberCount = 0;
    this.data = { entries: [], triggers: [...DEFAULTS.triggers], actions: [...DEFAULTS.actions] };
    const { fs, db } = fb;
    this.famRef = fs.doc(db, "families", code);
    this.col = fs.collection(this.famRef, "entries");
    const fail = (err) => onError && onError(err);
    this.unsubs = [
      fs.onSnapshot(this.famRef, (s) => {
        if (!s.exists()) return;
        const d = s.data();
        this.data = { ...this.data, triggers: d.triggers || [], actions: d.actions || [] };
        this.memberCount = (d.members || []).length;
        this.emit();
      }, fail),
      fs.onSnapshot(this.col, (s) => {
        this.data = { ...this.data, entries: s.docs.map((d) => ({ ...d.data(), id: d.id })) };
        this.emit();
      }, fail),
    ];
  }
  // 書き込みはまず端末内に反映され（オフラインでも可）、通信できたときにサーバーへ送られる。
  // そのため await せずに呼んでもよい。
  async add(e) {
    const { fs } = this.fb;
    await fs.setDoc(fs.doc(this.col), { ...clean(e), by: this.fb.uid, byName: this.name, createdAt: Date.now() });
  }
  async addMany(list) {
    const { fs, db } = this.fb;
    for (let i = 0; i < list.length; i += 400) {
      const batch = fs.writeBatch(db);
      list.slice(i, i + 400).forEach((e) => batch.set(fs.doc(this.col), { by: this.fb.uid, byName: this.name, createdAt: Date.now(), ...clean(e) }));
      await batch.commit();
    }
  }
  async update(id, patch) {
    const { fs } = this.fb;
    const p = { ...clean(patch), updatedAt: Date.now() };
    if (!patch.sample) p.sample = fs.deleteField();
    await fs.updateDoc(fs.doc(this.col, id), p);
  }
  async remove(id) {
    const { fs } = this.fb;
    await fs.deleteDoc(fs.doc(this.col, id));
  }
  async removeMany(ids) {
    const { fs, db } = this.fb;
    for (let i = 0; i < ids.length; i += 400) {
      const batch = fs.writeBatch(db);
      ids.slice(i, i + 400).forEach((id) => batch.delete(fs.doc(this.col, id)));
      await batch.commit();
    }
  }
  async setOptions(kind, list) {
    const { fs } = this.fb;
    await fs.updateDoc(this.famRef, { [kind]: list });
  }
  async replaceAll(d) {
    await this.removeMany(this.data.entries.map((e) => e.id));
    await this.addMany(d.entries);
    const { fs } = this.fb;
    await fs.updateDoc(this.famRef, { triggers: d.triggers || [...DEFAULTS.triggers], actions: d.actions || [...DEFAULTS.actions] });
  }
  close() { this.unsubs.forEach((u) => u()); }
}
