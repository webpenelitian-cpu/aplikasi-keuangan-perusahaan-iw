// Login (Google atau username + kata sandi) dan penyimpanan data di Firebase.
// SDK Firebase dimuat saat dibutuhkan; bila gagal (offline), aplikasi tetap jalan dengan data di perangkat.
import config, {appCheckKey} from './firebase-config.js';

const SDK = 'https://www.gstatic.com/firebasejs/10.12.2';
const CHUNK = 800000; // batas 1 MB per dokumen Firestore
export const USERNAME_RE = /^[a-z0-9._-]{3,30}$/;
// Akun username dibuat dengan alamat email fiktif di domain .invalid (RFC 2606) yang tak pernah bisa menerima email,
// sehingga tidak ada pihak luar yang bisa mengambil alih akun lewat "lupa kata sandi".
const emailOf = u => `${u}@pengguna.invalid`;
const err = (code, msg = code) => Object.assign(new Error(msg), {code});

let A, F, auth, db, user = null, app = null, acMod = null, acStarted = false;

// App Check hanya di situs terbit. Di komputer pengembang (localhost) kunci reCAPTCHA memang tidak berlaku dan
// server Firebase juga menolak alamat itu, jadi App Check dilewati agar uji tidak dipenuhi galat reCAPTCHA.
// Pengecualian: uji App Check lokal memasang token debug (self.FIREBASE_APPCHECK_DEBUG_TOKEN) yang terdaftar di proyek uji.
const appCheckOn = !!appCheckKey && (!/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) || !!self.FIREBASE_APPCHECK_DEBUG_TOKEN);
export const enabled = () => !!(config.apiKey && config.projectId && config.authDomain && config.appId);

// App Check malas: reCAPTCHA (berat, ±1,6 dtk kerja CPU) baru dimuat tepat sebelum permintaan pertama ke server yang
// membutuhkannya. Pengunjung yang belum masuk tidak membayar biayanya. Pemanggilannya sinkron, jadi bisa dipakai di awal
// klik tombol masuk tanpa memutus gestur pengguna (popup Google tetap diizinkan). Auth dan Firestore mengambil token
// App Check per permintaan, sehingga pendaftaran yang terlambat tetap ikut terbawa (diuji di tests/alat/uji-appcheck.js).
// Rujukan: firebase/firebase-js-sdk packages/app-check/src/api.ts (initializeAppCheck), packages/auth/src/core/auth/auth_impl.ts
// (_getAppCheckToken), packages/firestore/src/api/credentials.ts (FirebaseAppCheckTokenProvider.onInit).
function startAppCheck() {
  if (!acMod || acStarted) return;
  acStarted = true;
  acMod.initializeAppCheck(app, {provider: new acMod.ReCaptchaEnterpriseProvider(appCheckKey), isTokenAutoRefreshEnabled: true});
}
// Alihan login Google yang belum selesai: getRedirectResult akan langsung menghubungi server Auth
export const redirectPending = () => { try { return Object.keys(sessionStorage).some(k => k.startsWith('firebase:pendingRedirect')); } catch { return false; } };

// opts.appCheckNow: perangkat ini pernah masuk akun, jadi Auth akan memeriksa sesi tersimpan ke server sejak awal
export async function init(opts = {}) {
  if (!enabled()) return {enabled: false};
  try {
    const [appMod, authMod, fsMod, ac] = await Promise.all([
      import(`${SDK}/firebase-app.js`), import(`${SDK}/firebase-auth.js`), import(`${SDK}/firebase-firestore.js`),
      appCheckOn ? import(`${SDK}/firebase-app-check.js`) : null]);
    A = authMod; F = fsMod; acMod = ac;
    app = appMod.initializeApp(config);
    // App Check: tiap permintaan ke server membawa bukti bahwa asalnya aplikasi ini (reCAPTCHA Enterprise, tanpa teka-teki)
    if (opts.appCheckNow || redirectPending()) startAppCheck();
    auth = A.getAuth(app);
    auth.languageCode = 'id';
    // Salinan data di perangkat: aplikasi tetap bisa dipakai offline dan kuota baca server lebih hemat
    try { db = F.initializeFirestore(app, {localCache: F.persistentLocalCache({tabManager: F.persistentMultipleTabManager()})}); }
    catch { db = F.getFirestore(app); }
    try { await A.getRedirectResult(auth); } catch { /* hasil login alihan tidak ada/gagal: tombol masuk tetap tersedia */ }
    user = await new Promise(res => { const off = A.onAuthStateChanged(auth, u => { off(); res(u); }); });
    if (user) startAppCheck(); // semua akses Firestore terjadi setelah ada pengguna
    return {enabled: true, online: true, user};
  } catch (error) {
    return {enabled: true, online: false, user: null, error};
  }
}

export async function signInGoogle() {
  const p = new A.GoogleAuthProvider();
  p.setCustomParameters({prompt: 'select_account'});
  startAppCheck();
  try { user = (await A.signInWithPopup(auth, p)).user; return user; }
  catch (e) {
    // Popup diblokir (mis. di aplikasi terpasang iOS) → pakai alihan halaman
    if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment', 'auth/cancelled-popup-request'].includes(e.code)) {
      await A.signInWithRedirect(auth, p); return null;
    }
    throw e;
  }
}

export async function signInUsername(username, pw) {
  startAppCheck();
  user = (await A.signInWithEmailAndPassword(auth, emailOf(username), pw)).user;
  return user;
}

export async function registerUsername(username, pw) {
  startAppCheck();
  const cred = await A.createUserWithEmailAndPassword(auth, emailOf(username), pw);
  user = cred.user;
  try { await claimUsername(username); }
  catch (e) { await A.deleteUser(cred.user).catch(() => {}); user = null; throw e; }
  return user;
}

// Username unik dicatat di koleksi usernames/{username}; aturan server menolak bila sudah dimiliki orang lain
export async function claimUsername(username) {
  if (!USERNAME_RE.test(username)) throw err('username-invalid');
  await F.runTransaction(db, async tx => {
    const ref = F.doc(db, 'usernames', username);
    const snap = await tx.get(ref);
    if (snap.exists() && snap.data().uid !== user.uid) throw err('username-taken');
    if (!snap.exists()) tx.set(ref, {uid: user.uid});
    tx.set(F.doc(db, 'users', user.uid), {username, createdAt: F.serverTimestamp()}, {merge: true});
  });
}

export async function getUsername() {
  const snap = await F.getDoc(F.doc(db, 'users', user.uid));
  return snap.exists() ? snap.data().username || null : null;
}

export const currentUser = () => user;

const dataDoc = id => F.doc(db, 'users', user.uid, 'data', id);

export async function pull() {
  const meta = await F.getDoc(dataDoc('meta'));
  if (!meta.exists()) return null;
  const m = meta.data();
  const parts = await Promise.all(Array.from({length: m.chunks}, (_, i) => F.getDoc(dataDoc('c' + i))));
  // fromCache: server tidak terjangkau dan isinya hanya salinan lama di perangkat
  return {payload: parts.map(p => p.data()?.s || '').join(''), updatedAt: m.updatedAt, deviceId: m.deviceId, fromCache: [meta, ...parts].some(p => p.metadata.fromCache)};
}

// Bentrok: server sudah berubah sejak versi yang menjadi dasar isi perangkat (`base`). Pengecualian hanya untuk tulisan
// perangkat ini sendiri yang sampai di server tetapi jawabannya hilang (`sent`: cap kiriman yang pernah dicoba).
export const clash = (cur, w) => !!cur && cur.updatedAt !== w.base && !(cur.deviceId === w.deviceId && w.sent.includes(cur.updatedAt));
// Penanda di meta: kemampuan yang dibutuhkan untuk membaca isinya (2 = tanda Cocok per rekening atau harga beli perantara). Aturan server menolak penanda yang
// lebih rendah dari penulis terakhir (P-0348 B), jadi penanda server yang dipahami klien ini tidak pernah diturunkan
export const PROTO = 2;
export const penanda = (cur, butuh = 1) => Math.max(butuh, Number.isInteger(cur?.proto) && cur.proto <= PROTO ? cur.proto : 0);

// Simpan ke server secara atomik; bila bentrok, penyimpanan ditolak agar perubahan perangkat lain tidak tertimpa
export async function push(payload, updatedAt, deviceId, base, sent, butuh) {
  const n = Math.max(1, Math.ceil(payload.length / CHUNK));
  await F.runTransaction(db, async tx => {
    const snap = await tx.get(dataDoc('meta'));
    const cur = snap.exists() ? snap.data() : null;
    if (clash(cur, {deviceId, base, sent})) throw err('conflict');
    for (let i = 0; i < n; i++) tx.set(dataDoc('c' + i), {s: payload.slice(i * CHUNK, (i + 1) * CHUNK)});
    for (let i = n; i < (cur?.chunks || 0); i++) tx.delete(dataDoc('c' + i));
    tx.set(dataDoc('meta'), {chunks: n, updatedAt, deviceId, encrypted: payload.startsWith('{"enc":1'), proto: penanda(cur, butuh)});
  });
}

// Daftar perangkat akun: c99 tidak pernah dipakai potongan data (paling banyak c49) dan tidak ditimpa versi lama. Menulisnya tidak
// menyentuh meta, jadi sinkron tidak terbangun. Transaksi dipakai karena langsung gagal saat offline, tidak mengantre.
async function devSet(data) {
  await F.runTransaction(db, async tx => { tx.set(dataDoc('c99'), {s: '', ...data}, {merge: true}); });
}
export async function devices() {
  const [list, meta] = await Promise.all(['c99', 'meta'].map(id => F.getDocFromServer(dataDoc(id))));
  const {d, x} = list.data() || {}, m = meta.data();
  return {d: Object.fromEntries(Object.entries(d || {}).map(([k, e]) => [k, {...e, t: e?.t?.toMillis?.()}])), x: x || {},
    last: m ? {k: String(m.deviceId).slice(0, 6), t: m.updatedAt, old: !('proto' in m)} : null};
}
export const seenDevice = (k, v, n) => devSet({d: {[k]: {v, n, t: F.serverTimestamp()}}, x: {[k]: F.deleteField()}});
export const hideDevice = (k, a) => devSet({d: {[k]: F.deleteField()}, x: {[k]: a}});
export const showDevice = k => devSet({x: {[k]: F.deleteField()}});

export async function wipe() {
  const snap = await F.getDoc(dataDoc('meta'));
  const batch = F.writeBatch(db);
  for (let i = 0; i < Math.max(snap.exists() ? snap.data().chunks : 0, 1); i++) batch.delete(dataDoc('c' + i));
  batch.delete(dataDoc('meta'));
  batch.delete(dataDoc('c99'));
  await batch.commit();
}

// Hapus akun: data keuangan, username, profil, lalu akun login (wajib login ulang < 5 menit terakhir)
export async function deleteAccount(username) {
  const last = Date.parse(user?.metadata?.lastSignInTime || 0);
  if (!last || Date.now() - last > 5 * 60 * 1000) throw err('recent-login');
  await wipe();
  if (username) await F.deleteDoc(F.doc(db, 'usernames', username)).catch(() => {});
  await F.deleteDoc(F.doc(db, 'users', user.uid)).catch(() => {});
  await A.deleteUser(user);
  user = null;
}

export function watch(cb) {
  return F.onSnapshot(dataDoc('meta'), snap => { if (snap.exists() && !snap.metadata.hasPendingWrites) cb(snap.data()); }, () => {});
}

// Menunggu perubahan yang masih antre terkirim ke server; false bila belum selesai dalam 8 detik
export function flush() {
  return Promise.race([F.waitForPendingWrites(db).then(() => true), new Promise(r => setTimeout(() => r(false), 8000))]);
}

export async function signOut() {
  await A.signOut(auth); user = null;
  // Salinan data perusahaan di perangkat ikut dihapus saat keluar
  try { await F.terminate(db); await F.clearIndexedDbPersistence(db); } catch { /* pembersihan cache lokal sebisanya saat keluar */ }
}

/* ---------- Perusahaan bersama: anggota, peran, undangan, data per kelompok ---------- */
const coDoc = (cid, ...p) => F.doc(db, 'companies', cid, ...p);

// server = true: hanya jawaban server, gagal bila tidak tersambung
const readDoc = (ref, server) => server ? F.getDocFromServer(ref) : F.getDoc(ref);
export async function getCompanyId(server) {
  const snap = await readDoc(F.doc(db, 'users', user.uid), server);
  return snap.exists() ? snap.data().companyId || null : null;
}
export async function getCompany(cid) { const s = await F.getDoc(coDoc(cid)); return s.exists() ? s.data() : null; }
export async function getMember(cid, server) { const s = await readDoc(coDoc(cid, 'members', user.uid), server); return s.exists() ? s.data() : null; }

export async function createCompany(name, memberName) {
  const ref = F.doc(F.collection(db, 'companies'));
  const b = F.writeBatch(db);
  b.set(ref, {name, ownerUid: user.uid, createdAt: F.serverTimestamp()});
  b.set(F.doc(ref, 'members', user.uid), {role: 'owner', name: memberName, active: true});
  b.set(F.doc(db, 'users', user.uid), {companyId: ref.id}, {merge: true});
  await b.commit();
  return ref.id;
}
export async function createInvite(cid, role) {
  const code = Array.from(crypto.getRandomValues(new Uint8Array(15)), x => x.toString(16).padStart(2, '0')).join('');
  await F.setDoc(F.doc(db, 'invites', code), {cid, role, expires: Date.now() + 7 * 864e5, by: user.uid});
  return code;
}
export async function joinCompany(code, memberName) {
  const inv = await F.getDoc(F.doc(db, 'invites', code));
  if (!inv.exists() || inv.data().expires < Date.now()) throw err('invite-invalid');
  const {cid, role} = inv.data();
  const b = F.writeBatch(db);
  b.set(coDoc(cid, 'members', user.uid), {role, name: memberName, active: true, invite: code});
  b.delete(F.doc(db, 'invites', code));
  b.set(F.doc(db, 'users', user.uid), {companyId: cid}, {merge: true});
  await b.commit();
  return cid;
}
export async function listMembers(cid) {
  const s = await F.getDocs(F.collection(db, 'companies', cid, 'members'));
  return s.docs.map(d => ({uid: d.id, ...d.data()}));
}
export function watchMember(cid, cb) {
  // Saat offline, dokumen yang belum pernah tersimpan di perangkat bukan berarti keanggotaan dicabut
  return F.onSnapshot(coDoc(cid, 'members', user.uid), s => { if (!s.exists() && s.metadata.fromCache) return; cb(s.exists() ? s.data() : null); }, () => cb(null));
}
export const setMember = (cid, uid, data) => F.updateDoc(coDoc(cid, 'members', uid), data);
export const removeMember = (cid, uid) => F.deleteDoc(coDoc(cid, 'members', uid));
export async function leaveCompany(cid) {
  const b = F.writeBatch(db);
  b.delete(coDoc(cid, 'members', user.uid));
  b.set(F.doc(db, 'users', user.uid), {companyId: F.deleteField()}, {merge: true});
  await b.commit();
}
// Memantau satu koleksi data; cb menerima perubahan dokumen, onDenied bila peran tidak boleh membukanya
export function watchBuckets(cid, sub, cb, onDenied) {
  return F.onSnapshot(F.collection(db, 'companies', cid, sub), snap => {
    cb(snap.docChanges().map(c => ({id: c.doc.id, removed: c.type === 'removed', r: c.doc.data().r || {}})), snap.metadata.fromCache);
  }, onDenied);
}
// Jawaban server, bukan salinan perangkat; gagal = galat. [{id, n}] = kelompok dan banyaknya catatan
export async function serverBuckets(cid, subs) {
  const s = await Promise.all(subs.map(sub => F.getDocsFromServer(F.collection(db, 'companies', cid, sub))));
  if (s.some(x => x.metadata.hasPendingWrites)) throw err('pending'); // tercampur tulisan perangkat ini yang belum sampai: bukan bukti isi server
  return s.flatMap(x => x.docs.map(d => ({id: d.id, n: Object.keys(d.data().r || {}).length})));
}
// Isi awal perusahaan dalam SATU transaksi: server berisi semuanya atau tidak sama sekali, dan saat luring langsung gagal tanpa antrean
// yang bisa menimpa perusahaan belakangan. base = cap data pribadi yang disalin (null = belum pernah ada)
export async function seedCompany(cid, groups, base) {
  // Yang harus kosong: dokumen inti dan setiap dokumen yang akan ditulis, kecuali kategori dan audit (lihat DLG.coIsi)
  const inti = [...new Set([...['settings~~0', 'accounts~~0', 'accounts~~1', 'accounts~~2', 'accounts~~3'].map(id => 'buckets/' + id), ...groups.filter(g => !/^(categories|audit)~/.test(g.bid)).map(g => g.sub + '/' + g.bid)])].map(k => coDoc(cid, ...k.split('/')));
  await F.runTransaction(db, async tx => {
    const [meta, ...isi] = await Promise.all([dataDoc('meta'), ...inti].map(ref => tx.get(ref)));
    if (isi.some(s => Object.keys(s.data()?.r || {}).length)) throw err('co-filled');
    if ((meta.data()?.updatedAt ?? null) !== base) throw err('conflict');
    // Kategori yang sudah ada di server tidak ditimpa
    const kat = groups.filter(g => g.bid.startsWith('categories~')), ada = await Promise.all(kat.map(g => tx.get(coDoc(cid, g.sub, g.bid)))), punya = new Map(kat.map((g, i) => [g, ada[i].data()?.r || {}]));
    for (const g of groups) {
      const k = Object.keys(g.set).filter(x => !Object.hasOwn(punya.get(g) || {}, x));
      if (k.length) tx.set(coDoc(cid, g.sub, g.bid), {r: Object.fromEntries(k.map(x => [x, g.set[x]]))}, {mergeFields: k.map(x => new F.FieldPath('r', x))});
    }
  });
}
export const neverSaved = async () => !(await F.getDocFromServer(dataDoc('meta'))).exists();
// Satu kelompok = satu penulisan; hanya data yang berubah yang ditimpa, jadi dua pengguna tidak saling menghapus
export function writeBucket(cid, sub, id, set, del) {
  const data = {r: {...set}}, paths = Object.keys(set).map(k => new F.FieldPath('r', k));
  for (const k of del) { data.r[k] = F.deleteField(); paths.push(new F.FieldPath('r', k)); }
  return F.setDoc(F.doc(db, 'companies', cid, sub, id), data, {mergeFields: paths});
}
