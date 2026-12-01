// firestore.rules のテスト: 共有メンバー以外は記録を読み書きできないこと。
import { initializeApp } from "firebase/app";
import { getAuth, connectAuthEmulator, signInAnonymously } from "firebase/auth";
import {
  getFirestore, connectFirestoreEmulator, doc, setDoc, getDoc, getDocs, updateDoc, deleteDoc,
  collection, arrayUnion, arrayRemove,
} from "firebase/firestore";

let n = 0;
async function user() {
  const app = initializeApp({ apiKey: "demo-key", projectId: "demo-kimochi" }, "u" + n++);
  const auth = getAuth(app);
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  const db = getFirestore(app);
  connectFirestoreEmulator(db, "127.0.0.1", 8080);
  await signInAnonymously(auth);
  return { db, uid: auth.currentUser.uid };
}

let failures = 0;
async function expect(label, allowed, fn) {
  let ok;
  try { await fn(); ok = true; } catch (e) { ok = false; }
  const pass = ok === allowed;
  console.log(`${pass ? "  ✓" : "  ✗"} ${label}`);
  if (!pass) failures++;
}

console.log("アクセスルール");
const a = await user(), b = await user(), c = await user(), d = await user(), x = await user();
const CODE = "RULESTEST2";
const fam = (u) => doc(u.db, "families", CODE);
const entry = { date: "2026-12-01T21:00", mood: 3, triggers: [], actions: [], result: "", note: "" };

await expect("自分だけをメンバーにして共有を作れる", true, () => setDoc(fam(a), { members: [a.uid], triggers: [], actions: [] }));
await expect("他人をメンバーに入れて作ることはできない", false, () => setDoc(doc(x.db, "families", "OTHERCODE2"), { members: [x.uid, a.uid], triggers: [], actions: [] }));
await expect("短すぎるコードでは作れない", false, () => setDoc(doc(x.db, "families", "SHORT"), { members: [x.uid], triggers: [], actions: [] }));
await expect("メンバーは記録を書ける", true, () => setDoc(doc(a.db, "families", CODE, "entries", "e1"), entry));
await expect("機嫌が1〜5以外の記録は書けない", false, () => setDoc(doc(a.db, "families", CODE, "entries", "e2"), { ...entry, mood: 9 }));

await expect("非メンバーは共有グループを読めない", false, () => getDoc(fam(x)));
await expect("非メンバーは記録を読めない", false, () => getDocs(collection(x.db, "families", CODE, "entries")));
await expect("非メンバーは記録を書けない", false, () => setDoc(doc(x.db, "families", CODE, "entries", "evil"), entry));
await expect("非メンバーは記録を消せない", false, () => deleteDoc(doc(x.db, "families", CODE, "entries", "e1")));
await expect("非メンバーは選択肢を変えられない", false, () => updateDoc(fam(x), { triggers: ["x"] }));

await expect("コードを知っていれば自分を追加して参加できる", true, () => updateDoc(fam(b), { members: arrayUnion(b.uid) }));
await expect("参加後は記録を読める", true, () => getDocs(collection(b.db, "families", CODE, "entries")));
await expect("メンバーでも他人を追い出せない", false, () => updateDoc(fam(b), { members: arrayRemove(a.uid) }));
await expect("参加ついでに選択肢を書き換えることはできない", false, () => updateDoc(fam(x), { members: arrayUnion(x.uid), triggers: ["x"] }));
await expect("3人目も参加できる", true, () => updateDoc(fam(c), { members: arrayUnion(c.uid) }));
await expect("4人目も参加できる", true, () => updateDoc(fam(d), { members: arrayUnion(d.uid) }));
await expect("5人目は参加できない（上限4人）", false, () => updateDoc(fam(x), { members: arrayUnion(x.uid) }));
await expect("存在しないコードには参加できない", false, () => updateDoc(doc(x.db, "families", "NOSUCHCODE"), { members: arrayUnion(x.uid) }));
await expect("共有グループ自体は誰も削除できない", false, () => deleteDoc(fam(a)));

console.log(failures ? `\n${failures} 件失敗` : "\nすべて成功");
process.exit(failures ? 1 : 0);
