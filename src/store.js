// Data layer. Two backends with the same interface:
//   cloud: Firebase (shared, real time), used when firebase-config.js is filled in
//   demo:  this device only, used until Firebase is set up
import seedFile from "./seed.json";

// The published site carries the starting reviews locked with the access key, so they are not
// readable from the public files. The preview build carries them in the open.
const seed = seedFile.locked ? { lists: [], drinks: [] } : seedFile;
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function unlockSeed(key) {
  if (!seedFile.locked) return seedFile;
  if (!key) throw new Error("no-key");
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(key), "PBKDF2", false, ["deriveKey"]);
  const aes = await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: fromB64(seedFile.salt), iterations: seedFile.rounds, hash: "SHA-256" },
    base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64(seedFile.iv) }, aes, fromB64(seedFile.locked));
  return JSON.parse(new TextDecoder().decode(plain));
}

const cfg = window.FIREBASE_CONFIG || null;
const emulator = window.FIREBASE_EMULATOR || null;

export const mode = cfg ? "cloud" : "demo";

export function newId() {
  const a = "abcdefghijklmnopqrstuvwxyz0123456789";
  let s = "";
  for (const n of crypto.getRandomValues(new Uint8Array(16))) s += a[n % a.length];
  return s;
}

function seedDrinkDoc(d) {
  const { id, ...rest } = d;
  return { ...rest, createdAt: Date.parse(d.reviews.r1.date) };
}

// ---------------------------------------------------------------- demo
function demoStore() {
  const KEY = "drink-tracker-demo-v2";
  let data;
  try { data = JSON.parse(localStorage.getItem(KEY)); } catch (e) { data = null; }
  if (!data) {
    data = { lists: {}, drinks: {} };
    for (const l of seed.lists) { const { id, ...r } = l; data.lists[id] = r; }
    for (const d of seed.drinks) data.drinks[d.id] = seedDrinkDoc(d);
  }
  const photos = {}; // full-size photos are only kept while the preview is open
  let listener = null;
  const emit = () => {
    try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) { /* private mode */ }
    if (listener) listener(snapshot());
  };
  const snapshot = () => ({
    ready: true,
    lists: Object.entries(data.lists).map(([id, l]) => ({ id, ...l })),
    drinks: Object.entries(data.drinks).map(([id, d]) => ({ id, ...d })),
  });
  return {
    onAuth(cb) { cb({ email: "demo" }); },
    async signIn() {},
    async signOut() {},
    subscribe(cb) { listener = cb; cb(snapshot()); },
    async saveDrink(id, fields) { data.drinks[id] = { ...(data.drinks[id] || { reviews: {} }), ...fields }; emit(); },
    async deleteDrink(id, pids) { for (const p of pids || []) delete photos[p]; delete data.drinks[id]; emit(); },
    async addPhoto(drinkId, pid, meta, full) {
      photos[pid] = full;
      data.drinks[drinkId].photos = { ...(data.drinks[drinkId].photos || {}), [pid]: meta };
      emit();
    },
    async getPhoto(pid) { return photos[pid] || null; },
    async deletePhoto(drinkId, pid) { delete photos[pid]; delete data.drinks[drinkId].photos[pid]; emit(); },
    async setReview(drinkId, rid, review) { data.drinks[drinkId].reviews[rid] = review; emit(); },
    async deleteReview(drinkId, rid) { delete data.drinks[drinkId].reviews[rid]; emit(); },
    async saveList(id, fields) { data.lists[id] = { ...(data.lists[id] || {}), ...fields }; emit(); },
    async importSeed() {},
  };
}

// ---------------------------------------------------------------- cloud
async function cloudStore() {
  const { initializeApp } = await import("firebase/app");
  const fa = await import("firebase/auth");
  const fs = await import("firebase/firestore");

  const app = initializeApp(cfg);
  const auth = fa.getAuth(app);
  let db;
  if (emulator) {
    db = fs.getFirestore(app);
    fs.connectFirestoreEmulator(db, "127.0.0.1", emulator.firestore);
    fa.connectAuthEmulator(auth, "http://127.0.0.1:" + emulator.auth, { disableWarnings: true });
  } else {
    // Keeps a copy on the phone so the app opens fast and saves made with no signal go up later.
    try {
      db = fs.initializeFirestore(app, { localCache: fs.persistentLocalCache({ tabManager: fs.persistentMultipleTabManager() }) });
    } catch (e) {
      db = fs.getFirestore(app);
    }
  }

  let unsub = [];
  return {
    onAuth(cb) { fa.onAuthStateChanged(auth, (u) => cb(u ? { email: u.email } : null)); },
    async signIn(key) { await fa.signInWithEmailAndPassword(auth, window.TRACKER_EMAIL, key); },
    async signOut() { unsub.forEach((u) => u()); unsub = []; await fa.signOut(auth); },
    subscribe(cb, onError) {
      unsub.forEach((u) => u());
      const state = { lists: null, drinks: null };
      const push = () => {
        if (state.lists && state.drinks) cb({ ready: true, lists: state.lists, drinks: state.drinks });
      };
      // Full-size photos are stored in the drinks collection as "photo_<id>" documents with no listId.
      // Asking only for documents that have a listId keeps them out of the live list, so they are
      // downloaded one at a time when someone opens a photo.
      const source = { lists: fs.collection(db, "lists"), drinks: fs.query(fs.collection(db, "drinks"), fs.where("listId", ">", "")) };
      const watch = (name) => fs.onSnapshot(source[name], (snap) => {
        state[name] = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        push();
      }, onError);
      unsub = [watch("lists"), watch("drinks")];
    },
    async saveDrink(id, fields) { await fs.setDoc(fs.doc(db, "drinks", id), fields, { merge: true }); },
    async deleteDrink(id, pids) {
      const batch = fs.writeBatch(db);
      for (const p of pids || []) batch.delete(fs.doc(db, "drinks", "photo_" + p));
      batch.delete(fs.doc(db, "drinks", id));
      await batch.commit();
    },
    async addPhoto(drinkId, pid, meta, full) {
      const batch = fs.writeBatch(db);
      batch.set(fs.doc(db, "drinks", "photo_" + pid), { drinkId, data: full, at: meta.at });
      batch.update(fs.doc(db, "drinks", drinkId), new fs.FieldPath("photos", pid), meta);
      await batch.commit();
    },
    async getPhoto(pid) {
      const snap = await fs.getDoc(fs.doc(db, "drinks", "photo_" + pid));
      return snap.exists() ? snap.data().data : null;
    },
    async deletePhoto(drinkId, pid) {
      const batch = fs.writeBatch(db);
      batch.delete(fs.doc(db, "drinks", "photo_" + pid));
      batch.update(fs.doc(db, "drinks", drinkId), new fs.FieldPath("photos", pid), fs.deleteField());
      await batch.commit();
    },
    async setReview(drinkId, rid, review) {
      await fs.updateDoc(fs.doc(db, "drinks", drinkId), new fs.FieldPath("reviews", rid), review);
    },
    async deleteReview(drinkId, rid) {
      await fs.updateDoc(fs.doc(db, "drinks", drinkId), new fs.FieldPath("reviews", rid), fs.deleteField());
    },
    async saveList(id, fields) { await fs.setDoc(fs.doc(db, "lists", id), fields, { merge: true }); },
    // One time load of the spreadsheet. Fixed ids, so running it twice cannot make duplicates.
    async importSeed(key) {
      const seed = await unlockSeed(key);
      const batch = fs.writeBatch(db);
      for (const l of seed.lists) { const { id, ...r } = l; batch.set(fs.doc(db, "lists", id), r); }
      for (const d of seed.drinks) batch.set(fs.doc(db, "drinks", d.id), seedDrinkDoc(d));
      await batch.commit();
    },
  };
}

export async function openStore() {
  return mode === "cloud" ? cloudStore() : demoStore();
}
