/* global cloudInfo, tradeSrc:writable, editingTrade */ // didefinisikan dengan let di app.js (dimuat lebih dulu, lingkup skrip bersama)
'use strict';
/* Modul ERP: perusahaan bersama (banyak pengguna), penjualan & CRM, pembelian & gudang, akuntansi lanjutan, dan SDM lanjutan.
   Berkas ini dimuat setelah app.js dan memakai fungsi serta data yang sama. */

const APP_VERSION = '71'; // ikut tertulis di nama CACHE sw.js lewat tests/alat/sw-versi.js
const ROLES = {owner: 'Pimpinan', finance: 'Keuangan', sales: 'Penjualan', warehouse: 'Gudang & pembelian', hr: 'SDM', viewer: 'Hanya lihat'};
const ROLE_VIEWS = {sales: ['dashboard', 'transaksi', 'jualbeli', 'erp', 'hutang', 'unggah', 'laporan', 'panduan', 'pengaturan'], warehouse: ['dashboard', 'transaksi', 'jualbeli', 'erp', 'hutang', 'unggah', 'laporan', 'panduan', 'pengaturan'],
  hr: ['dashboard', 'karyawan', 'unggah', 'laporan', 'panduan', 'pengaturan'], viewer: ['dashboard', 'laporan', 'panduan', 'pengaturan']};
const ACC_ASET = {code: '1-401', name: 'Pembelian aset tetap'};
const ACC_AKUM = {code: '1-491', name: 'Akumulasi penyusutan'};
const ACC_DEP = {code: '5-401', name: 'Beban penyusutan'};
const ASSET_GROUPS = {1: ['Kelompok 1 (4 tahun)', 48], 2: ['Kelompok 2 (8 tahun)', 96], 3: ['Kelompok 3 (16 tahun)', 192], 4: ['Kelompok 4 (20 tahun)', 240], 0: ['Lainnya (isi sendiri)', 0]};
const ORDER_KINDS = {quote: {label: 'Penawaran', prefix: 'QT', title: 'PENAWARAN HARGA', side: 'sale', next: 'so', nextLabel: 'Jadikan pesanan'},
  so: {label: 'Pesanan penjualan', prefix: 'SO', title: 'PESANAN PENJUALAN', side: 'sale', invoice: true},
  pr: {label: 'Permintaan pembelian', prefix: 'PR', title: 'PERMINTAAN PEMBELIAN', side: 'purchase', next: 'po', nextLabel: 'Jadikan PO', approval: true},
  po: {label: 'Pesanan pembelian', prefix: 'PO', title: 'PURCHASE ORDER', side: 'purchase', invoice: true, approval: true}};
const ORDER_STATUS = {draft: ['Draf', 'warn'], approved: ['Disetujui', 'in'], cancelled: ['Dibatalkan', 'out']};
const ATT_STATUS = {hadir: 'Hadir', izin: 'Izin', sakit: 'Sakit', cuti: 'Cuti', alpa: 'Tanpa keterangan'};
const LEAVE_TYPES = {tahunan: 'Cuti tahunan', sakit: 'Sakit', melahirkan: 'Melahirkan', penting: 'Alasan penting', lain: 'Lainnya'};
const LEAVE_QUOTA = 12;

function erpDefaults() {
  return {customers: [], orders: [], warehouses: [], transfers: [], centers: [], assets: [], journals: [], budgets: [], attendance: [], leaves: [], kasbons: [],
    salespeople: [], contacts: [], batches: [], recurring: [], recons: [], empdocs: [], reviews: [], shifts: []};
}
// Pembersih per jenis data ERP; obj/optId/oneOf/absNum dari app.js (lihat sanitizeState)
const CLEAN_ERP = {
  accRef(a) { const o = obj(a); return {code: cleanStr(o.code, 20), name: cleanStr(o.name, 120)}; },
  customer(c) { const o = obj(c); return {id: cleanId(o.id), name: cleanStr(o.name, 120), pic: cleanStr(o.pic, 120), phone: cleanStr(o.phone, 40), email: cleanStr(o.email, 120),
  address: cleanStr(o.address, 300), npwp: cleanStr(o.npwp, 30), terms: absNum(o.terms), wapu: o.wapu === true, limit: absNum(o.limit), disc: cleanPct(o.disc, 0)}; },
  order(x) { const o = obj(x); return {id: cleanId(o.id), created: cleanNum(o.created), kind: oneOf(ORDER_KINDS, o.kind, 'quote'), date: cleanDate(o.date), ref: cleanStr(o.ref, 40),
  partyId: optId(o.partyId), lines: list(o.lines).map(cleanLine).filter(l => l.itemId && l.qty > 0), status: oneOf(ORDER_STATUS, o.status, 'draft'),
  approvedBy: cleanStr(o.approvedBy, 60), fromId: optId(o.fromId), due: cleanDate(o.due), note: cleanStr(o.note)}; },
  warehouse(w) { const o = obj(w); return {id: cleanId(o.id), name: cleanStr(o.name, 120), address: cleanStr(o.address, 300)}; },
  transfer(t) { const o = obj(t); return {id: cleanId(o.id), created: cleanNum(o.created), date: cleanDate(o.date), ref: cleanStr(o.ref, 40), fromId: o.fromId ? cleanId(o.fromId) : '', toId: o.toId ? cleanId(o.toId) : '',
  itemId: cleanId(o.itemId), qty: cleanQty(o.qty), desc: cleanStr(o.desc)}; },
  center(c) { const o = obj(c); return {id: cleanId(o.id), code: cleanStr(o.code, 20), name: cleanStr(o.name, 120)}; },
  asset(a) { const o = obj(a); return {id: cleanId(o.id), created: cleanNum(o.created), code: cleanStr(o.code, 30), name: cleanStr(o.name, 120), date: cleanDate(o.date), cost: absNum(o.cost), life: absNum(o.life),
  residual: absNum(o.residual), group: oneOf(ASSET_GROUPS, String(o.group), '0'), opening: o.opening === true}; },
  journal(j) { const o = obj(j); return {id: cleanId(o.id), created: cleanNum(o.created), date: cleanDate(o.date), ref: cleanStr(o.ref, 40), desc: cleanStr(o.desc), dr: CLEAN_ERP.accRef(o.dr), cr: CLEAN_ERP.accRef(o.cr), amount: absNum(o.amount)}; },
  budget(b) { const o = obj(b); return {id: cleanId(o.id), year: cleanStr(o.year, 4), categoryId: cleanId(o.categoryId), amount: absNum(o.amount)}; },
  attendance(a) { const o = obj(a); return {id: cleanId(o.id), empId: cleanId(o.empId), date: cleanDate(o.date), status: oneOf(ATT_STATUS, o.status, 'hadir')}; },
  leave(l) { const o = obj(l); return {id: cleanId(o.id), created: cleanNum(o.created), empId: cleanId(o.empId), type: oneOf(LEAVE_TYPES, o.type, 'tahunan'), date: cleanDate(o.date), to: cleanDate(o.to), days: absNum(o.days),
  status: oneOf(ORDER_STATUS, o.status, 'draft'), approvedBy: cleanStr(o.approvedBy, 60), note: cleanStr(o.note, 300)}; },
  kasbon(k) { const o = obj(k); return {id: cleanId(o.id), created: cleanNum(o.created), empId: cleanId(o.empId), date: cleanDate(o.date), ref: cleanStr(o.ref, 40), amount: absNum(o.amount), accountId: cleanId(o.accountId), note: cleanStr(o.note, 300)}; },
};
function sanitizeErp(d) {
  return {
    ...sanitizeMore(d),
    customers: list(d.customers).map(CLEAN_ERP.customer).filter(c => c.id && c.name),
    orders: list(d.orders).map(CLEAN_ERP.order).filter(o => o.id && o.date),
    warehouses: list(d.warehouses).map(CLEAN_ERP.warehouse).filter(w => w.id && w.name),
    transfers: list(d.transfers).map(CLEAN_ERP.transfer).filter(t => t.id && t.date && t.itemId && t.qty > 0),
    centers: list(d.centers).map(CLEAN_ERP.center).filter(c => c.id && c.name),
    assets: list(d.assets).map(CLEAN_ERP.asset).filter(a => a.id && a.name && a.date),
    journals: list(d.journals).map(CLEAN_ERP.journal).filter(j => j.id && j.date && j.amount > 0 && j.dr.code && j.cr.code),
    budgets: list(d.budgets).map(CLEAN_ERP.budget).filter(b => b.id && b.categoryId),
    attendance: list(d.attendance).map(CLEAN_ERP.attendance).filter(a => a.id && a.empId && a.date),
    leaves: list(d.leaves).map(CLEAN_ERP.leave).filter(l => l.id && l.empId && l.date),
    kasbons: list(d.kasbons).map(CLEAN_ERP.kasbon).filter(k => k.id && k.empId && k.date),
  };
}
function mergeErp(S, L, m) {
  const add = (col, fix = x => x) => { const ids = new Set(S[col].map(x => x.id)); for (const x of L[col]) if (!ids.has(x.id)) S[col].push(fix(x)); };
  const lines = x => ({...x, lines: x.lines.map(l => ({...l, itemId: m.itemMap.get(l.itemId) ?? l.itemId}))});
  ['customers', 'warehouses', 'centers', 'assets', 'journals', 'salespeople', 'contacts', 'recons'].forEach(c => add(c));
  add('batches', b => ({...b, itemId: m.itemMap.get(b.itemId) ?? b.itemId}));
  add('recurring', r => ({...r, categoryId: m.catMap.get(r.categoryId) ?? r.categoryId, accountId: m.accMap.get(r.accountId) ?? r.accountId}));
  ['empdocs', 'reviews', 'shifts'].forEach(c => add(c, x => ({...x, empId: m.empMap.get(x.empId) ?? x.empId})));
  add('orders', o => lines({...o, partyId: o.partyId ? m.venMap.get(o.partyId) ?? o.partyId : null}));
  add('transfers', t => ({...t, itemId: m.itemMap.get(t.itemId) ?? t.itemId}));
  add('budgets', b => ({...b, categoryId: m.catMap.get(b.categoryId) ?? b.categoryId}));
  ['attendance', 'leaves'].forEach(c => add(c, x => ({...x, empId: m.empMap.get(x.empId) ?? x.empId})));
  add('kasbons', k => ({...k, empId: m.empMap.get(k.empId) ?? k.empId, accountId: m.accMap.get(k.accountId) ?? k.accountId}));
}

/* ---------- Perusahaan bersama ----------
   Data dipecah menjadi kelompok per jenis dan bulan. Tiap simpan hanya mengirim data yang berubah, sehingga dua pengguna yang
   mengisi bersamaan tidak saling menimpa. Data karyawan disimpan terpisah dan hanya terbuka untuk peran yang berhak. */
let company = null; // {id, name, role}
const SYNC_COLS = {accounts: 0, categories: 0, items: 0, vendors: 0, customers: 0, warehouses: 0, centers: 0, assets: 0, budgets: 0, salespeople: 0, batches: 0, recurring: 0,
  tx: 1, debts: 1, trades: 1, returns: 1, adjusts: 1, orders: 1, transfers: 1, journals: 1, audit: 1, contacts: 1, recons: 1,
  employees: 2, empdocs: 2, payrolls: 3, attendance: 3, leaves: 3, kasbons: 3, reviews: 3, shifts: 3};
const SETTING_KEYS = ['company', 'hr', 'tax', 'lockedUntil', 'lastBackup'];
const hash = s => { let h = 5381; for (let i = 0; i < s.length; i++) h = (h * 33 ^ s.charCodeAt(i)) >>> 0; return h.toString(36); };
const shardOf = id => hash(id).charCodeAt(0) % 4;
// Data keuangan internal disimpan terpisah: server hanya membukanya untuk pimpinan, keuangan, dan hanya-lihat
const FIN_COLS = new Set(['journals', 'assets', 'budgets', 'recons', 'recurring']);
// Peran terbatas (penjualan, gudang, SDM) hanya boleh mengubah catatan buatannya sendiri
const limitedRole = () => !!company && !['owner', 'finance'].includes(company.role);
// Pemilik catatan (jenis/id → uid) diambil dari nama kelompok yang dijaga server, bukan dari isi catatan
let recOwner = new Map();
const bucketMonth = (kind, rec) => kind === 1 || kind === 3 ? String(rec.date || rec.ts || '').slice(0, 7) || 'x' : '';
function bucketOf(col, id, rec) {
  const kind = SYNC_COLS[col], when = bucketMonth(kind, rec);
  // Jejak audit tiap akun punya kelompok sendiri yang memuat uid-nya, jadi penulisnya dibuktikan oleh aturan server
  if (col === 'audit' && rec.u) return {sub: 'buckets', id: `audit~${when}~${rec.u}~${shardOf(id)}`};
  if (kind >= 2) return {sub: 'hrdata', id: `${col}~${when}~${shardOf(id)}`};
  if (FIN_COLS.has(col)) return {sub: 'fin', id: `${col}~${when}~${shardOf(id)}`};
  const by = recOwner.get(col + '/' + id);
  return {sub: 'buckets', id: `${col}~${when}~${by ? by + '~' : ''}${shardOf(id)}`};
}
function flatten(s) {
  const m = new Map(), put = (col, id, rec, b) => m.set(col + '/' + id, {rid: id, rec, json: JSON.stringify(rec), sub: b.sub, bid: b.id});
  for (const col of Object.keys(SYNC_COLS))
    for (const r of s[col] || []) { const id = col === 'audit' ? 'a' + hash(auditKey(r)) + hash(r.ts) : r.id; put(col, id, r, bucketOf(col, id, r)); }
  for (const k of SETTING_KEYS) put('settings', k, {v: s[k]}, {sub: 'buckets', id: 'settings~~0'});
  return m;
}
// remote: kunci `koleksi/kelompok` (buckets, fin, hrdata) → isi kelompok
const SUBS = ['buckets', 'fin', 'hrdata'];
const notReady = () => ({buckets: false, fin: false, hrdata: false});
let bucketStray = 0, shadow = new Map(), remote = new Map(), remoteReady = notReady(), rebuildTimer = null, unwatch = [];
const companyShadow = () => { shadow = flatten(state); };
// Urutan: kelompok bersama dulu, lalu kelompok ber-uid. Catatan ber-id sama di kelompok ber-uid diabaikan,
// sehingga peran terbatas tidak bisa menimpa catatan bersama dengan menyalin id-nya ke kelompok miliknya
const remoteRank = ([key]) => { const [sub, bid] = key.split('/'), p = bid.split('~'); return (p.length === 4 && p[0] !== 'audit' ? 2 : 0) + (sub === 'buckets' && FIN_COLS.has(p[0]) ? 1 : 0); };
function readSettings(d, sub, bid, r) { if (bid === 'settings~~0' && sub === 'buckets') for (const k of SETTING_KEYS) if (r[k]) d[k] = r[k].v; }
// Identitas diambil dari nama kelompok yang dijaga server, bukan dari isi catatan yang ditulis peramban
function readAudit(d, parts, r) {
  const owner = parts[3] === undefined ? undefined : parts[2];
  for (const a of Object.values(r)) { const rest = {...a}; delete rest.u; d.audit.push(owner ? {...rest, u: owner} : rest); }
}
// Data karyawan hanya sah dari hrdata, data keuangan internal dari fin (atau tempat lamanya sebelum dipindah)
const wrongSub = (col, sub) => (SYNC_COLS[col] >= 2) !== (sub === 'hrdata') || (sub === 'fin' && !FIN_COLS.has(col));
// Server hanya bisa mengunci bulan lewat nama kelompok. Catatan bertanggal lain yang diselipkan ke kelompok ini tidak dipakai,
// sehingga bulan yang sudah ditutup tetap aman dari aplikasi yang dimodifikasi
const strayRec = (col, rid, x, month) => x?.id !== rid || ([1, 3].includes(SYNC_COLS[col]) && String(x?.date || x?.ts || '').slice(0, 7) !== month);
function readBucket(d, acc, col, sub, parts, r) {
  const by = sub === 'buckets' && parts.length === 4 ? parts[2] : '';
  for (const [rid, x] of Object.entries(r)) {
    if (strayRec(col, rid, x, parts[1])) { acc.stray++; continue; }
    const k = col + '/' + rid;
    if (acc.seen.has(k)) { if (by) acc.stray++; continue; }
    acc.seen.add(k); if (by) acc.owners.set(k, by);
    d[col].push(x);
  }
}
function emptyCompanyData() {
  const d = {version: DATA_VERSION, audit: [], accounts: [], categories: [], tx: [], debts: [], security: state?.security || {autoLockMin: 5}};
  for (const col of Object.keys(SYNC_COLS)) d[col] ||= [];
  return d;
}
function companyData() {
  const d = emptyCompanyData(), acc = {stray: 0, seen: new Set(), owners: new Map()};
  for (const [key, r] of [...remote].sort((a, b) => remoteRank(a) - remoteRank(b) || a[0].localeCompare(b[0]))) {
    const [sub, bid] = key.split('/'), parts = bid.split('~'), col = parts[0];
    if (col === 'settings') readSettings(d, sub, bid, r);
    else if (col === 'audit') readAudit(d, parts, r);
    else if (!wrongSub(col, sub) && d[col]) readBucket(d, acc, col, sub, parts, r);
  }
  bucketStray = acc.stray; recOwner = acc.owners;
  d.accounts.sort((a, b) => a.code.localeCompare(b.code)); d.categories.sort((a, b) => a.code.localeCompare(b.code));
  d.audit.sort((a, b) => a.ts.localeCompare(b.ts));
  return d;
}
// Catatan baru dari peran terbatas disimpan di kelompok ber-uid miliknya
function claimNewRecords() {
  if (!limitedRole() || !cloudUser) return;
  for (const [k, e] of flatten(state)) if (!shadow.has(k) && !recOwner.has(k) && e.sub === 'buckets' && !/^(audit|settings)$/.test(k.split('/')[0])) recOwner.set(k, cloudUser.uid);
}
// Kelompok yang berubah dibanding salinan terakhir yang dikirim (shadow)
function changedGroups(now) {
  const groups = new Map();
  const group = e => { const k = e.sub + '|' + e.bid; if (!groups.has(k)) groups.set(k, {sub: e.sub, bid: e.bid, set: {}, del: []}); return groups.get(k); };
  for (const [k, e] of now) {
    const old = shadow.get(k);
    if (old && old.bid === e.bid && old.json === e.json) continue;
    group(e).set[e.rid] = JSON.parse(e.json); // lewat JSON: Firestore menolak nilai undefined
    // data yang pindah kelompok (mis. tanggal berubah) dihapus dari kelompok lama
    if (old && old.bid !== e.bid) group(old).del.push(old.rid);
  }
  for (const [k, o] of shadow) if (!now.has(k)) group(o).del.push(o.rid);
  return groups;
}
const foreignGroup = g => { const p = g.bid.split('~'); return g.sub === 'buckets' && p[0] !== 'audit' && g.bid !== 'settings~~0' && !(p.length === 4 && p[2] === cloudUser?.uid); };
// Peran terbatas: perubahan atas catatan orang lain tidak dikirim (server pasti menolak); tampilan dikembalikan ke data server
function dropForeign(groups) {
  if (!limitedRole()) return;
  let blocked = 0;
  for (const [k, g] of groups) if (foreignGroup(g)) { groups.delete(k); blocked++; }
  if (blocked) { toast._plus = ''; toast('Catatan buatan orang lain hanya bisa diubah atau dihapus pimpinan atau keuangan. Perubahan itu dibatalkan.'); setTimeout(companyRebuild, 0); }
}
function persistDone(res) {
  const bad = res.find(r => r.status === 'rejected');
  if (bad) {
    const code = bad.reason?.code || bad.reason?.message || 'tidak diketahui';
    setSync('Gagal menyimpan ke server: ' + code);
    toast(code === 'permission-denied' ? 'Sebagian perubahan ditolak server: peran Anda tidak mengizinkannya, atau bulannya sudah ditutup buku (misalnya isian offline yang terkirim setelah tutup buku). Periksa kembali data tersebut.' : 'Gagal menyimpan ke server: ' + code);
    companyRebuild();
  } else setSync('Tersimpan di server · ' + new Date().toLocaleTimeString('id-ID', {hour: '2-digit', minute: '2-digit'}));
}
function companyPersist() {
  if (company.lihat) return DLG.lihatTahan();
  claimNewRecords();
  const now = flatten(state), groups = changedGroups(now);
  shadow = now;
  dropForeign(groups);
  if (!groups.size) return Promise.resolve();
  setSync(navigator.onLine ? 'Menyimpan ke server…' : 'Offline: tersimpan di perangkat, dikirim otomatis saat online.');
  const writes = [...groups.values()].map(async g => Cloud.writeBucket(company.id, g.sub, g.bid, g.set, g.del));
  return Promise.allSettled(writes).then(persistDone);
}
function companyRebuild() {
  // Data dari pengguna lain ditunda selama formulir terbuka agar isian tidak hilang, lalu dicoba lagi
  clearTimeout(rebuildTimer);
  if (document.querySelector('dialog[open]')) { rebuildTimer = setTimeout(companyRebuild, 1000); return; }
  try { state = sanitizeState(companyData()); } catch { return; }
  companyShadow(); migrate(); memo = null; renderAll();
}
// bucketsFromCache: data pertama yang terbaca berasal dari salinan di perangkat (offline), bukan dari server
let bucketsFromCache = false;
function companyWatch() {
  return new Promise(resolve => {
    const done = () => { if (SUBS.every(x => remoteReady[x])) resolve(); };
    // Tanpa internet, salinan perangkat yang kosong kadang baru dilaporkan setelah beberapa detik; jangan menunggu selamanya
    setTimeout(() => { if (!remoteReady.buckets) bucketsFromCache = true; SUBS.forEach(x => { remoteReady[x] = true; }); resolve(); }, 15000);
    const apply = (sub, changes, fromCache) => {
      for (const c of changes) { if (c.removed) remote.delete(sub + '/' + c.id); else remote.set(sub + '/' + c.id, c.r); }
      const first = !remoteReady[sub]; remoteReady[sub] = true;
      if (sub === 'buckets') bucketsFromCache = !!fromCache;
      if (first) done(); else if (state) companyRebuild();
    };
    // Ditolak setelah berjalan berarti akses dicabut: muat ulang agar data tidak terus tampil
    unwatch.push(Cloud.watchBuckets(company.id, 'buckets', (c, fc) => apply('buckets', c, fc), () => { if (remoteReady.buckets) return location.reload(); remoteReady.buckets = 'ditolak'; done(); }));
    // Koleksi yang tidak dibuka untuk peran ini (fin, hrdata) ditolak server: dianggap kosong
    for (const sub of ['fin', 'hrdata']) unwatch.push(Cloud.watchBuckets(company.id, sub, (c, fc) => apply(sub, c, fc), () => { remoteReady[sub] = true; done(); }));
  });
}
// Perusahaan terakhir yang dibuka di perangkat ini, agar tetap bisa dibuka saat offline. Hanya penanda; hak akses tetap diperiksa server.
const coMemoKey = () => KEY + ':co-of:' + cloudUser.uid;
// Server tidak terjangkau dan salinan perangkat belum lengkap: pakai perusahaan terakhir yang dibuka di perangkat ini
function companyFromMemo() {
  let m = null; try { m = JSON.parse(localStorage.getItem(coMemoKey())); } catch { /* penyimpanan peramban tidak tersedia (mode privat/kuota penuh): lanjut tanpa menyimpan */ }
  if (!m?.id || !ROLES[m.role]) return null;
  return {cid: m.id, member: {active: true, role: m.role}, co: {name: m.name}};
}
// Perusahaan akun ini menurut server: {cid, member, co}; null = server tak terjangkau dan tidak ada penanda yang sah
async function companyLookup() {
  try {
    const cid = await Cloud.getCompanyId();
    let member = null, co = null;
    if (cid) { member = await Cloud.getMember(cid); co = await Cloud.getCompany(cid); }
    return {cid, member, co};
  } catch { return companyFromMemo(); }
}
const coName = co => co?.name || '';
function rememberCompany(cid, member, co) {
  try { localStorage.setItem(coMemoKey(), JSON.stringify({id: cid, role: member.role, name: coName(co)})); } catch { /* penyimpanan peramban tidak tersedia (mode privat/kuota penuh): lanjut tanpa menyimpan */ }
}
async function openCompany() {
  const found = await companyLookup();
  if (!found) return false;
  const {cid, member, co} = found;
  if (!cid || !member?.active) { localStorage.removeItem(coMemoKey()); return false; }
  rememberCompany(cid, member, co);
  company = {id: cid, name: coName(co), role: member.role};
  storeKey = KEY + ':co:' + cid;
  localStorage.removeItem(storeKey); // versi lama menyimpan salinan tanpa enkripsi di sini
  if (await DLG.lihatBuka()) return true;
  await companyWatch();
  unwatch.push(Cloud.watchMember(cid, m => { if (!m?.active || m.role !== company.role) location.reload(); }));
  return companyOpenData(member);
}
// Penanda perusahaan yang sengaja tidak diisi (companyStop): tanpa internet, data pribadi tetap bisa dibuka
const coStopKey = () => KEY + ':co-tahan:' + cloudUser.uid;
// Perusahaan baru tidak diisi: sebabnya ditampilkan, lalu data pribadi dibuka seperti biasa. Tidak ada yang diunggah;
// perusahaannya tetap kosong, dan hal yang sama diperiksa lagi tiap kali aplikasi dibuka
function companyStop(text) {
  try { localStorage.setItem(coStopKey(), company.id); } catch { /* penyimpanan penuh: tanpa internet nanti menunggu koneksi */ }
  unwatch.forEach(f => f()); unwatch = []; company = null; remote = new Map(); remoteReady = notReady();
  localStorage.removeItem(coMemoKey()); storeKey = KEY + ':' + cloudUser.uid;
  if (text) alert(text + ' Data pribadi dibuka seperti biasa.');
  return false;
}
Object.assign(DLG, {
  // Kelompok yang bisa ada di perusahaan yang belum diisi: versi lama menulis kategori bawaan dari peran selain pimpinan
  coIsi: list => list.some(b => b.n > 0 && !['categories', 'audit'].includes(b.id.split('~')[0])),
  // fin dan hrdata tertutup untuk sebagian peran; hanya pimpinan yang mengisi, jadi hanya ia yang perlu memeriksanya
  coSubs: () => company.role === 'owner' ? SUBS : ['buckets'],
  // true = server memastikan belum ada catatan usaha; false = sudah berisi; null = tidak terjawab
  async coKosong() {
    try { return !DLG.coIsi(await Cloud.serverBuckets(company.id, DLG.coSubs())); } catch { return null; }
  },
  // Data pribadi bisa terbuka selagi akun ini masih anggota perusahaan (companyStop). Membuat atau bergabung ke perusahaan lain,
  // atau menghapus akun, akan melepasnya dari perusahaan itu tanpa jalan kembali
  async coBebas(tolak = 'Akun ini masih terhubung ke perusahaan bersama. Muat ulang aplikasi untuk membukanya.') {
    let ada = null;
    try { const cid = await Cloud.getCompanyId(true); ada = !!cid && !!(await Cloud.getMember(cid, true))?.active; } catch { /* ada tetap null */ }
    if (ada !== false) toast(ada ? tolak : 'Keanggotaan perusahaan belum bisa diperiksa. Coba lagi saat tersambung internet.');
    return ada === false;
  },
  coMuat: () => location.reload(),
  // Dialog berhenti: 'lagi' atau 'pribadi' (juga lewat Esc). muatSaja: data pribadi tidak ditawarkan
  coTanya: (text, muatSaja, cadangan, judul = 'Perusahaan belum bisa dibuka') => new Promise(resolve => {
    const pilih = v => { dlg.close(); dlg.remove(); resolve(v); };
    const dlg = el('dialog', {id: 'coStop', 'aria-labelledby': 'coStopT'}, el('h3', {id: 'coStopT', style: 'margin-top:0'}, judul), el('p', null, text), muatSaja ? null : el('p', {class: 'muted'}, 'Isian di data pribadi tidak masuk ke perusahaan.'),
      el('div', {class: 'actions'}, muatSaja ? null : el('button', {type: 'button', class: 'btn', id: 'coStopP'}, 'Buka data pribadi'), cadangan ? el('button', {type: 'button', class: 'btn', id: 'coStopU'}, 'Unduh cadangan') : null, el('button', {type: 'button', class: 'btn primary', id: 'coStopL'}, judul === 'Perusahaan belum bisa dibuka' ? 'Coba lagi' : 'Buka perusahaan')));
    document.body.append(dlg);
    $('coStopL').onclick = () => pilih('lagi');
    if (cadangan) $('coStopU').onclick = () => DLG.coUnduh(cadangan);
    if (!muatSaja) $('coStopP').onclick = () => pilih('pribadi');
    dlg.oncancel = e => { e.preventDefault(); pilih(muatSaja ? 'lagi' : 'pribadi'); };
    dlg.showModal();
  }),
  // Tidak ada yang ditulis; Coba lagi memuat ulang halaman supaya pantauan data perusahaan dimulai dari awal
  async coUlang(text, cadangan) {
    if (await DLG.coTanya(text + ' Tidak ada yang diubah.', false, cadangan) !== 'lagi') return companyStop('');
    DLG.coMuat();
    return true;
  },
  // Sebelum data pribadi disalin: 'salin' atau 'pribadi' (juga lewat Esc). Mengunduh cadangan kembali ke dialog ini
  coTawar: data => new Promise(resolve => {
    const pilih = v => { dlg.close(); dlg.remove(); resolve(v); };
    const dlg = el('dialog', {id: 'coTawar', 'aria-labelledby': 'coTawarT'}, el('h3', {id: 'coTawarT', style: 'margin-top:0'}, 'Salin data pribadi ke perusahaan'),
      el('p', null, 'Tutup dulu aplikasi di perangkat lain. Isian yang dibuat di sana sesudah ini tetap di data pribadi dan tidak masuk ke perusahaan.'), el('p', null, 'Sebaiknya unduh cadangan dulu. Data pribadi Anda sendiri tidak dihapus.'),
      el('div', {class: 'actions'}, el('button', {type: 'button', class: 'btn', id: 'coTawarP'}, 'Buka data pribadi'), el('button', {type: 'button', class: 'btn', id: 'coTawarU'}, 'Unduh cadangan'), el('button', {type: 'button', class: 'btn primary', id: 'coTawarS'}, 'Salin ke perusahaan')));
    document.body.append(dlg);
    $('coTawarP').onclick = () => pilih('pribadi');
    $('coTawarS').onclick = () => pilih('salin');
    $('coTawarU').onclick = () => DLG.coUnduh(data);
    dlg.oncancel = e => { e.preventDefault(); pilih('pribadi'); };
    dlg.showModal();
  }),
  coUnduh: async data => { if (await DLG.backupTulis(data, true, 'pribadi-')) toast('Cadangan diunduh'); },
  CO_MAKS: 8 * 1024 * 1024, // satu kiriman Firestore paling besar 10 MiB
  // Kiriman + taksiran indeks. Diukur di proyek uji 23-12-2026: 35,5 MB (3.557 transaksi) diterima, 37,5 MB (3.763) ditolak; dipakai 80%-nya
  CO_MAKS_INDEKS: 28e6,
  // Seluruh isi data awal per kelompok server. Jejak audit milik uid lain (dari backup perusahaan) masuk kelompok tanpa uid,
  // karena aturan server menolak kelompok uid orang lain; nama pencatatnya tetap ada
  coAwal(d) {
    const semula = [state, recOwner], groups = new Map();
    try {
      state = sanitizeState(d); recOwner = new Map(); migrate();
      for (const a of state.audit) if (a.u !== cloudUser.uid) delete a.u;
      for (const e of flatten(state).values()) {
        const k = e.sub + '|' + e.bid;
        if (!groups.has(k)) groups.set(k, {sub: e.sub, bid: e.bid, set: {}});
        groups.get(k).set[e.rid] = JSON.parse(e.json);
      }
    } finally { [state, recOwner] = semula; }
    return [...groups.values()];
  },
  // Taksiran atas ukuran kiriman Firestore (protobuf): isi, nama dan panjang tiap nilai, nama dokumen, dan daftar isian yang ditulis
  coBit: s => new TextEncoder().encode(s).length,
  coNilai: x => typeof x === 'string' ? DLG.coBit(x) + 8 : Array.isArray(x) ? x.reduce((n, y) => n + DLG.coNilai(y) + 8, 8) : x && typeof x === 'object' ? Object.entries(x).reduce((n, [k, y]) => n + DLG.coBit(k) + DLG.coNilai(y) + 12, 32) : 12,
  coBesar: isi => isi.reduce((n, g) => n + 300 + DLG.coNilai(g.set) + Object.keys(g.set).reduce((m, k) => m + DLG.coBit(k) + 12, 0), 0),
  // Taksiran atas entri indeks otomatis, yang ikut dihitung server: tiap nilai (juga map dan array utuh) naik dan turun, ditambah satu per isi array.
  // Satu entri = nama dokumen + nama induknya + nama isian + nilai (paling banyak 1.500 byte) + 32
  coIndeks(isi) {
    const jalan = (dasar, nama, x) => {
      const satu = y => dasar + nama + Math.min(1500, DLG.coNilai(y));
      if (Array.isArray(x)) return 2 * satu(x) + x.reduce((n, y) => n + satu(y), 0);
      return 2 * satu(x) + (x && typeof x === 'object' ? Object.entries(x).reduce((n, [k, y]) => n + jalan(dasar, nama + DLG.coBit(k) + 1, y), 0) : 0);
    }, induk = DLG.coBit('companies' + company.id) + 18;
    return isi.reduce((n, g) => n + jalan(2 * induk + DLG.coBit(g.sub + g.bid) + 34, 2, g.set), 0);
  },
  // Sesudah tersalin: adakah catatan di server yang bukan dari kiriman ini? null = tidak terbaca
  async coAsing(isi) {
    const n = new Map(isi.map(g => [g.bid, Object.keys(g.set).length]));
    try { return (await Cloud.serverBuckets(company.id, DLG.coSubs())).some(d => DLG.coIsi([d]) && d.n !== n.get(d.id)); } catch { return null; }
  },
  // Kode galat yang memastikan tidak ada yang tertulis; selain ini kiriman mungkin saja sampai
  CO_TOLAK: {'permission-denied': 'Server menolak data awal perusahaan.', 'invalid-argument': 'Server menolak data awal perusahaan. Kemungkinan datanya terlalu besar untuk disalin sekaligus.', conflict: 'Data pribadi Anda baru saja berubah dari perangkat lain.',
    'too-big': 'Data pribadi Anda berisi {n} transaksi beserta jejak auditnya, terlalu banyak untuk disalin sekaligus ke perusahaan. Data pribadi tetap bisa dipakai.'},
  // Mengirim data awal sebelum perusahaan dibuka, lalu memuat ulang halaman supaya yang tampil adalah isi server
  async coKirim({d, base}) {
    let isi;
    try {
      isi = DLG.coAwal(d);
      const besar = DLG.coBesar(isi);
      if (besar > DLG.CO_MAKS || besar + DLG.coIndeks(isi) > DLG.CO_MAKS_INDEKS || isi.some(g => DLG.coBesar([g]) > 1e6)) throw Object.assign(new Error('too-big'), {code: 'too-big'});
      $('authMsg').textContent = 'Menyalin data ke perusahaan. Jangan tutup aplikasi…';
      await Promise.race([Cloud.seedCompany(company.id, isi, base), new Promise((_, gagal) => { setTimeout(() => gagal(new Error('tanpa-jawaban')), 9e4); })]);
      if (await DLG.coAsing(isi)) await DLG.coTanya('Data pribadi sudah tersalin, tetapi perangkat lain menulis ke perusahaan ini pada saat yang sama. Tidak ada yang dihapus atau digabungkan. Unduh cadangan data pribadi, lalu periksa isi perusahaan sebelum mulai mencatat.', true, d, 'Perusahaan berisi catatan lain');
    } catch (e) {
      if (Object.hasOwn(DLG.CO_TOLAK, e?.code)) return DLG.coUlang(DLG.CO_TOLAK[e.code].replace('{n}', d.tx.length.toLocaleString('id-ID')), ['too-big', 'invalid-argument'].includes(e.code) ? d : null);
      // Kiriman sendiri yang jawabannya hilang cukup dimuat ulang; catatan lain berarti data pribadi memang tidak masuk
      if (e?.code === 'co-filled') { if (await DLG.coAsing(isi)) await DLG.coTanya('Data pribadi kemungkinan TIDAK tersalin, karena perangkat lain sudah lebih dulu menulis ke perusahaan ini. Data pribadi tidak diubah. Unduh cadangan data pribadi, lalu periksa isi perusahaan.', true, d, 'Perusahaan berisi catatan lain'); }
      else await DLG.coTanya('Belum ada kepastian dari server apakah data sudah tersalin ke perusahaan. Data pribadi Anda tidak berubah. Sambungkan internet, lalu coba lagi.', true);
    }
    DLG.coMuat();
    return true;
  },
});
// "Lihat data pribadi": data pribadi dibuka hanya lihat selagi akun memakai perusahaan. Tidak ada pantauan, dan dua lapis penolak
// tulisan: companyPersist (lihatTahan) dan semua fungsi Cloud di luar LIHAT_CLOUD
Object.assign(DLG, {
  LIHAT_KEY: KEY + ':lihat',
  LIHAT_TIM: 'Data pribadi hanya bisa dilihat. Kembali ke perusahaan untuk mengisi.',
  LIHAT_CLOUD: ['enabled', 'redirectPending', 'getUsername', 'getCompanyId', 'getMember', 'getCompany', 'flush', 'signOut'],
  LIHAT_AKSI: ['openTx', 'openPay', 'openDebt', 'moreTx', 'print', 'reportCsv', 'backup', 'goAccount', 'goDebts', 'logout', 'moreTrade', 'openTrade', 'openItem', 'openVendor', 'openEmp', 'openPayRun', 'printSlip', 'printLabel',
    'erpTab', 'reconPeriksa', 'moreRecon', 'openOrder', 'openLeave', 'openKasbon', 'openDoc', 'openRev', 'formEdit', 'dJump', 'logMore', 'pdTab', 'lihatKembali'],
  lihatTolak: a => !!company?.lihat && !DLG.LIHAT_AKSI.includes(a),
  lihatLupa: () => { try { sessionStorage.removeItem(DLG.LIHAT_KEY); } catch { /* penyimpanan peramban tidak tersedia: penandanya juga tidak pernah ada */ } },
  // Menu yang boleh dibuka; undefined = semua
  menuPeran: () => company?.lihat ? undefined : ROLE_VIEWS[company?.role],
  // Data pribadi yang akan ditampilkan {d, catatan}, atau {tolak} berisi sebabnya
  async lihatData() {
    const own = KEY + ':' + cloudUser.uid, gagal = {tolak: 'Data pribadi belum bisa dibaca. Coba lagi saat tersambung internet.'};
    try {
      let d = null, catatan = '';
      if (JSON.parse(localStorage.getItem(own + '-meta'))?.dirty) { d = await personalOpen(JSON.parse(localStorage.getItem(own))); catatan = ' Termasuk isian di perangkat ini yang belum terkirim ke server.'; }
      else {
        const p = await personalData();
        if (p && p.base === null) return {tolak: 'Belum ada data pribadi yang tersimpan di akun ini.'};
        d = p?.d;
      }
      if (+d?.version > DATA_VERSION) return {tolak: 'Data pribadi dibuat oleh versi aplikasi yang lebih baru. Perbarui aplikasi dulu.'};
      return d && sanitizeState(d).accounts.length ? {d, catatan} : gagal;
    } catch { return gagal; }
  },
  async lihatBuka() {
    let tanda = null; try { tanda = sessionStorage.getItem(DLG.LIHAT_KEY); } catch { /* penyimpanan peramban tidak tersedia: perusahaan dibuka biasa */ }
    const r = tanda === cloudUser.uid ? await DLG.lihatData() : null;
    if (!r?.d) { DLG.lihatLupa(); if (r) alert(r.tolak); return false; }
    company = {...company, role: 'viewer', lihat: true, lihatCatatan: r.catatan};
    storeKey = DLG.LIHAT_KEY;
    Cloud = Object.fromEntries(Object.entries(Cloud).map(([k, f]) => [k, typeof f !== 'function' || DLG.LIHAT_CLOUD.includes(k) ? f : async () => { throw new Error(DLG.LIHAT_TIM); }]));
    start(r.d);
    setSync('Data pribadi, hanya lihat');
    DLG.lihatPita();
    return true;
  },
  // Dipanggil pertama kali oleh start(), sesudah data disesuaikan: itulah isi yang dipertahankan
  lihatTahan() {
    const kini = JSON.stringify(state);
    company.isi ??= kini;
    if (kini !== company.isi) {
      state = JSON.parse(company.isi); memo = null;
      setTimeout(() => toast(DLG.LIHAT_TIM), 0); // sesudah pesan "tersimpan" dari formulirnya
    }
    return Promise.resolve();
  },
  lihatPita() {
    $('lihatPita')?.remove();
    if (company?.lihat) document.querySelector('main').prepend(el('div', {id: 'lihatPita', class: 'notice no-print', role: 'status'}, el('b', null, 'Data pribadi, hanya lihat.'), company.lihatCatatan + ' ', el('button', {class: 'btn sm primary', 'data-act': 'lihatKembali'}, 'Kembali ke perusahaan')));
  },
});
// SATU-SATUNYA jalan menulis data awal perusahaan: pimpinan, dan server memastikan perusahaannya kosong tepat sebelum diisi.
// Hasil: nilai kembali companyOpenData; perusahaannya sendiri dibuka sesudah halaman dimuat ulang
async function companySeed(member) {
  if (member.role !== 'owner') return DLG.coUlang('Perusahaan ini belum selesai diisi oleh pimpinannya. Minta pimpinan membuka aplikasi lebih dulu, lalu coba lagi.');
  for (;;) {
    const p = await personalData(), tolak = p && DLG.ptrSalin(p.d);
    if (tolak) return companyStop(tolak);
    if (+p?.d.version > DATA_VERSION) return companyStop('Data pribadi dibuat oleh versi aplikasi yang lebih baru. Perbarui aplikasi dulu.');
    // Data yang berubah selagi dialog terbuka diketahui dari capnya, di dalam transaksi pengiriman
    if (p && p.base !== null && await DLG.coTawar(p.d) !== 'salin') return companyStop('');
    if (p) return await DLG.coKosong() ? DLG.coKirim(p) : DLG.coUlang('Data perusahaan di server belum bisa dipastikan.');
    if (await DLG.coTanya('Data pribadi Anda belum bisa dibaca, jadi perusahaan belum diisi. Tidak ada yang berubah. Coba lagi, atau buka data pribadi dulu supaya isiannya tersinkron.') !== 'lagi') return companyStop('');
  }
}
async function companyOpenData(member) {
  const ditahan = localStorage.getItem(coStopKey()) === company.id && !!localStorage.getItem(KEY + ':' + cloudUser.uid);
  if (remoteReady.buckets === 'ditolak') return DLG.coUlang('Data perusahaan ditolak server.');
  const kosong = !companyData().accounts.length && await DLG.coKosong();
  const data = companyData(); // sesudah menunggu: cuplikan server bisa datang selagi bertanya
  const awal = !DLG.coIsi([...remote].filter(([k]) => DLG.coSubs().includes(k.split('/')[0])).map(([k, r]) => ({id: k.split('/')[1], n: Object.keys(r).length})));
  if (bucketsFromCache && kosong === null) {
    // Offline dan data perusahaan belum pernah tersimpan di perangkat ini. Membuka data kosong berisiko menimpa
    // akun kas di server saat kembali online, jadi aplikasi menunggu koneksi.
    unwatch.forEach(f => f()); unwatch = []; company = null; remote = new Map(); remoteReady = notReady();
    if (ditahan) { localStorage.removeItem(coMemoKey()); storeKey = KEY + ':' + cloudUser.uid; return false; }
    return 'offline-kosong';
  }
  setSync(!navigator.onLine ? 'Offline: memakai salinan di perangkat. Perubahan dikirim otomatis saat online.' : 'Tersinkron dengan server perusahaan');
  // Perusahaan masih kosong: pimpinan mengisinya dari data pribadi di server, yang tidak pernah dihapus
  if (awal) return kosong ? companySeed(member) : DLG.coUlang('Data perusahaan di server belum bisa dibaca.');
  // Pimpinan masih mengirim isinya: peran lain menunggu, supaya tidak menulis kategori bawaan yang nanti kembar
  if (member.role !== 'owner' && !data.categories.length) return companySeed(member);
  localStorage.removeItem(coStopKey());
  start(data);
  moveFinData();
  return true;
}
// Pindahan sekali jalan: data keuangan internal versi lama (di koleksi bersama) dipindah ke koleksi fin yang tertutup.
// Hanya pimpinan dan keuangan; bulan yang sudah ditutup buku hanya bisa dipindah pimpinan.
async function moveFinData() {
  if (!company || limitedRole() || !navigator.onLine) return;
  for (const [key, r] of [...remote]) {
    const [sub, bid] = key.split('/'), ids = Object.keys(r || {});
    if (sub !== 'buckets' || !FIN_COLS.has(bid.split('~')[0]) || !ids.length) continue;
    try { await Cloud.writeBucket(company.id, 'fin', bid, r, []); await Cloud.writeBucket(company.id, 'buckets', bid, {}, ids); } catch { /* pindahan diulang otomatis saat dibuka lagi; tulis fin dulu, baru hapus yang lama */ }
  }
}
// Data pribadi terbaru dari server {d, base: capnya}, atau null bila tidak terbaca (gagal, hanya salinan perangkat, rusak, sandi dibatalkan).
// Data bawaan hanya bila server memastikan belum pernah ada isinya dan perangkat ini juga tidak punya
async function personalData() {
  try {
    const own = KEY + ':' + cloudUser.uid;
    if (JSON.parse(localStorage.getItem(own + '-meta'))?.dirty) return null; // ada isian yang belum terkirim: buka dan kirim dulu
    const r = await Cloud.pull();
    if (!r) return !localStorage.getItem(own) && await Cloud.neverSaved() ? {d: defaultState(), base: null} : null;
    const d = r.fromCache ? null : await personalOpen(JSON.parse(r.payload));
    return d && sanitizeState(d).accounts.length ? {d, base: r.updatedAt} : null;
  } catch { return null; }
}
async function personalOpen(d) {
  while (isEnvelope(d)) {
    const pw = await askPassword({title: 'Kata sandi data pribadi', hint: 'Data pribadi Anda terenkripsi. Masukkan kata sandinya agar bisa disalin ke perusahaan.'});
    if (pw === null) return null;
    try { d = await unseal(await deriveKey(pw, fromB64(d.salt), envIter(d)), d); } catch { toast('Kata sandi salah'); }
  }
  return d;
}
function applyRole() {
  const role = company?.role || 'owner', views = DLG.menuPeran(), lihat = !!company?.lihat;
  document.body.dataset.role = role;
  document.querySelectorAll('nav button').forEach(b => { b.hidden = !!views && !views.includes(b.dataset.view); });
  document.querySelectorAll('#view-pengaturan .card').forEach((c, i) => { c.hidden = i > 0 && !['owner', 'finance'].includes(role) && !(lihat && c.contains($('btnBackup'))); });
  $('btnWipe').hidden = role !== 'owner';
  $('fileRestore').parentElement.hidden = role !== 'owner';
  $('btnGoUnggah').hidden = role === 'viewer';
  // Laporan yang tampil mengikuti peran
  const reports = !lihat && REPORT_ROLES[role];
  if (reports) {
    [...$('rType').options].forEach(o => { if (!reports.includes(o.value)) o.remove(); });
    [...$('rType').querySelectorAll('optgroup')].forEach(g => { if (!g.children.length) g.remove(); });
  }
  showView(currentView);
  if (views && !views.includes(currentView)) showView('dashboard');
}
const canApprove = () => ['owner', 'finance'].includes(company?.role || 'owner');
const whoAmI = () => cloudInfo?.username ? '@' + cloudInfo.username : 'Pimpinan';
function companyBoxEl() {
  if (!company) return el('div', {class: 'notice', style: 'margin-bottom:10px'}, el('b', null, 'Perusahaan bersama:'), ' belum aktif. Buat perusahaan agar karyawan bisa masuk dengan akun masing-masing, atau gabung dengan kode undangan.',
    el('div', {style: 'display:flex;gap:8px;flex-wrap:wrap;margin-top:8px'}, el('button', {class: 'btn sm primary', 'data-act': 'createCompany'}, 'Buat perusahaan'), el('button', {class: 'btn sm', 'data-act': 'joinCompany'}, 'Gabung dengan kode')));
  if (company.lihat) return el('div', {class: 'notice', style: 'margin-bottom:10px'}, el('b', null, company.name), ' · Anda sedang melihat data pribadi.');
  const owner = company.role === 'owner';
  return el('div', {class: 'notice ok', style: 'margin-bottom:10px'}, el('b', null, company.name), ' · peran Anda: ' + (ROLES[company.role] || company.role),
    el('div', {id: 'memberBox', class: 'muted', style: 'margin-top:6px'}, owner ? el('button', {class: 'btn sm', 'data-act': 'loadMembers'}, 'Kelola anggota') : el('button', {class: 'btn sm danger', 'data-act': 'leaveCompany'}, 'Keluar dari perusahaan')),
    el('div', {style: 'margin-top:8px'}, el('button', {class: 'btn sm', 'data-act': 'lihatPribadi'}, 'Lihat data pribadi')));
}
const myUsername = () => cloudInfo?.username || '';
// Pesan galat server: kode yang dikenal punya pesan khusus, selain itu awalan + kode/pesan asli
const cloudErrMsg = (e, code, special, prefix) => e?.code === code ? special : prefix + (e?.code || e?.message);
Object.assign(ACTIONS, {
  createCompany: async () => {
    if (DLG.ptrAda(state)) return toast(DLG.PTR_TIM);
    const name = prompt('Nama perusahaan:', state.company.name); if (!name?.trim()) return;
    if (!confirm('Seluruh data di akun ini akan disalin ke perusahaan bersama. Anggota dapat melihat data sesuai perannya, dan kata sandi enkripsi perangkat tidak dipakai lagi untuk data ini. Salinan pribadi tetap tersimpan. Lanjutkan?')) return;
    try {
      await saving; if (dirty) await pushNow();
      if (dirty) return toast('Ada isian yang belum tersimpan di server. Selesaikan dulu di Atur → Akun, lalu ulangi.');
      if (DLG.ptrAda(state)) return toast(DLG.PTR_TIM); // bisa datang dari perangkat lain selagi isian didorong
      if (!await DLG.coBebas()) return;
      await Cloud.createCompany(name.trim().slice(0, 120), myUsername());
      toast('Perusahaan dibuat. Memuat ulang…'); setTimeout(() => location.reload(), 1000); // data disalin saat aplikasi terbuka kembali
    } catch (e) { toast(cloudErrMsg(e, 'permission-denied', 'Ditolak server: aturan Firestore terbaru belum dipasang.', 'Gagal membuat perusahaan: ')); }
  },
  lihatPribadi: () => { try { sessionStorage.setItem(DLG.LIHAT_KEY, cloudUser.uid); } catch { return toast('Penyimpanan peramban tidak tersedia, jadi data pribadi belum bisa dibuka di sini.'); } DLG.coMuat(); },
  lihatKembali: () => { DLG.lihatLupa(); DLG.coMuat(); },
  joinCompany: async () => {
    const code = prompt('Masukkan kode undangan:'); if (!code?.trim()) return;
    await saving; if (dirty) await pushNow();
    if (dirty) return toast('Ada isian yang belum tersimpan di server. Selesaikan dulu di Atur → Akun, lalu ulangi.');
    if (!await DLG.coBebas()) return;
    try { await Cloud.joinCompany(code.trim().toLowerCase(), myUsername()); location.reload(); }
    catch (e) { toast(cloudErrMsg(e, 'invite-invalid', 'Kode undangan tidak berlaku.', 'Gagal bergabung: ')); }
  },
  leaveCompany: async () => { if (confirm('Keluar dari perusahaan ini?')) { await Cloud.leaveCompany(company.id); localStorage.removeItem(storeKey); location.reload(); } },
  loadMembers: async () => {
    const ms = await Cloud.listMembers(company.id);
    const opts = cur => Object.entries(ROLES).filter(([k]) => k !== 'owner').map(([k, v]) => el('option', {value: k, selected: k === cur}, v));
    $('memberBox').replaceChildren(el('table', null, el('tbody', null, ms.map(m => el('tr', null, el('td', null, '@' + m.name), el('td', null, m.role === 'owner' ? 'Pimpinan' : el('select', {'data-member': m.uid, 'aria-label': 'Peran'}, opts(m.role))),
      el('td', {class: 'num'}, m.role === 'owner' ? null : el('button', {class: 'btn sm danger', 'data-act': 'removeMember', 'data-id': m.uid}, 'Keluarkan')))))),
      el('div', {style: 'display:flex;gap:8px;flex-wrap:wrap;margin-top:8px'}, el('select', {id: 'invRole', 'aria-label': 'Peran undangan'}, opts('sales')), el('button', {class: 'btn sm primary', 'data-act': 'makeInvite'}, 'Buat kode undangan')), el('div', {id: 'invOut'}));
  },
  makeInvite: async () => {
    const code = await Cloud.createInvite(company.id, $('invRole').value);
    $('invOut').replaceChildren(el('p', null, 'Kode (berlaku 7 hari, sekali pakai): ', el('b', {style: 'user-select:all'}, code)));
  },
  removeMember: async id => { if (confirm('Keluarkan anggota ini?')) { await Cloud.removeMember(company.id, id); ACTIONS.loadMembers(); } },
});
document.addEventListener('change', async e => {
  const uid = e.target.dataset?.member; if (!uid) return;
  await Cloud.setMember(company.id, uid, {role: e.target.value}); toast('Peran diperbarui');
});

/* ---------- Halaman ERP ---------- */
const ERP_TABS = {customers: ['Pelanggan', ['sales']], quote: ['Penawaran', ['sales']], so: ['Pesanan jual', ['sales']], pr: ['Permintaan beli', ['warehouse']], po: ['PO', ['warehouse']],
  wh: ['Gudang', ['warehouse']], assets: ['Aset', []], journals: ['Jurnal', []], budgets: ['Anggaran', []], centers: ['Pusat biaya', []]};
let erpTab = 'customers', ordEditing = null, ordKind = 'quote', ordLines = [], formKey = '', formRec = null;
const erpTabs = () => { const r = company?.lihat ? 'owner' : company?.role || 'owner'; return Object.entries(ERP_TABS).filter(([, v]) => ['owner', 'finance'].includes(r) || v[1].includes(r)); };
const custOf = id => state.customers.find(c => c.id === id);
const partyName = o => (ORDER_KINDS[o.kind].side === 'sale' ? custOf(o.partyId) : vendorOf(o.partyId))?.name || '—';
function orderRemain(o) {
  const done = new Map();
  for (const t of state.trades) if (t.srcId === o.id) for (const l of t.lines) done.set(l.itemId, (done.get(l.itemId) || 0) + l.qty);
  return o.lines.map(l => { const d = done.get(l.itemId) || 0, take = Math.min(d, l.qty); done.set(l.itemId, d - take); return {...l, qty: Math.round((l.qty - take) * 1000) / 1000}; }).filter(l => l.qty > 0);
}
const orderTotal = o => Math.round(o.lines.reduce((s, l) => s + l.qty * l.price, 0));
const orderNext = o => state.orders.some(x => x.fromId === o.id && x.status !== 'cancelled');
function orderBadge(o) {
  if (o.status === 'cancelled') return ['Dibatalkan', 'out'];
  const k = ORDER_KINDS[o.kind];
  if (k.invoice && o.status === 'approved' && !orderRemain(o).length) return ['Selesai', 'in'];
  if (k.next && orderNext(o)) return ['Dilanjutkan', 'in'];
  return ORDER_STATUS[o.status];
}
function renderErp() {
  const tabs = erpTabs(); if (!tabs.some(([k]) => k === erpTab) && tabs[0]) erpTab = tabs[0][0];
  $('erpTabs').replaceChildren(...tabs.map(([k, v]) => el('button', {type: 'button', 'data-act': 'erpTab', 'data-id': k, class: k === erpTab ? 'on' : '', 'aria-pressed': String(k === erpTab)}, v[0])));
  // Pembantu tabel DOM: sel berisi teks/simpul, tidak pernah HTML mentah
  const box = $('erpBody'), table = (head, rows, empty) => el('div', {class: 'table-wrap'}, el('table', {class: 'rtable'}, el('thead', null, el('tr', null, head.map(h => el('th', null, h)), el('th', {class: 'no-print'}))),
    el('tbody', null, rows.length ? rows : el('tr', null, el('td', {colspan: head.length + 1, class: 'empty', 'data-label': ''}, empty)))));
  const td = (l, v, c = '') => el('td', {'data-label': l, class: c}, v), open = (act, id, t = 'Buka') => el('td', {'data-label': '', class: 'no-print num'}, el('button', {class: 'btn sm', 'data-act': act, 'data-id': id}, t));
  const add = (label, key) => el('div', {class: 'toolbar'}, el('button', {class: 'btn primary', 'data-act': key}, label));
  const h3 = t => el('h3', {style: 'font-size:14px;margin:16px 0 8px'}, t);
  if (renderErpMore(box, table, td, open, add, h3)) return;
  if (ORDER_KINDS[erpTab]) {
    const k = ORDER_KINDS[erpTab], rows = sorted(state.orders.filter(o => o.kind === erpTab));
    box.replaceChildren(add('+ ' + k.label, 'newOrder'), table(['Tanggal', 'No.', 'Pihak', 'Nilai', 'Status'], rows.map(o => { const b = orderBadge(o); return el('tr', null, td('Tanggal', fmtDate(o.date)), td('No.', o.ref), td('Pihak', partyName(o)), td('Nilai', rp(orderTotal(o)), 'num'), td('Status', el('span', {class: 'badge ' + b[1]}, b[0])), open('openOrder', o.id)); }), 'Belum ada dokumen.'));
  } else if (erpTab === 'customers') {
    box.replaceChildren(add('+ Pelanggan', 'formNew'), table(['Nama', 'Kontak', 'Piutang'], state.customers.slice().sort((a, b) => a.name.localeCompare(b.name)).map(c => {
      const open_ = state.debts.filter(d => d.kind === 'piutang' && d.party === c.name).reduce((s, d) => s + Math.max(0, remainOf(d)), 0);
      return el('tr', null, td('Nama', [el('b', null, c.name), c.wapu ? [' ', el('span', {class: 'badge warn'}, 'WAPU')] : null]), td('Kontak', [c.pic, c.phone].filter(Boolean).join(' · ')), td('Piutang', rp(open_), 'num'), open('formEdit', c.id, 'Ubah')); }), 'Belum ada pelanggan.'));
  } else if (erpTab === 'wh') {
    const st = whStock(), names = [{id: '', name: 'Gudang utama'}, ...state.warehouses];
    const rows = state.items.filter(i => i.kind === 'barang').map(i => el('tr', null, td('Barang', i.name), names.map(w => td(w.name, fmtQty(st.get(w.id)?.get(i.id) || 0), 'num')), el('td', {class: 'no-print'})));
    box.replaceChildren(el('div', {class: 'toolbar'}, el('button', {class: 'btn primary', 'data-act': 'formNew'}, '+ Gudang'), ' ', el('button', {class: 'btn', 'data-act': 'newTransfer'}, 'Pindah stok')), table(['Barang', ...names.map(w => w.name)], rows, 'Belum ada barang.'),
      h3('Daftar gudang'), table(['Nama', 'Alamat'], state.warehouses.map(w => el('tr', null, td('Nama', w.name), td('Alamat', w.address), open('formEdit', w.id, 'Ubah'))), 'Baru ada gudang utama.'),
      h3('Riwayat pindah stok'), table(['Tanggal', 'No.', 'Barang', 'Jumlah', 'Rute'], sorted(state.transfers).map(t => el('tr', null, td('Tanggal', fmtDate(t.date)), td('No.', t.ref), td('Barang', itemOf(t.itemId)?.name), td('Jumlah', fmtQty(t.qty), 'num'), td('Rute', whName(t.fromId) + ' → ' + whName(t.toId)), open('delTransfer', t.id, 'Hapus'))), 'Belum ada.'));
  } else if (erpTab === 'assets') {
    const upTo = lastDayOf(addMonths(today().slice(0, 7), -1));
    box.replaceChildren(add('+ Aset', 'formNew'), table(['Aset', 'Tanggal', 'Harga perolehan', 'Akum. susut', 'Nilai buku'], state.assets.map(a => { const d = depTo(a, upTo); return el('tr', null, td('Aset', el('b', null, a.name)), td('Tanggal', fmtDate(a.date)), td('Harga perolehan', rp(a.cost), 'num'), td('Akum. susut', rp(d), 'num'), td('Nilai buku', rp(a.cost - d), 'num'), open('formEdit', a.id, 'Ubah')); }), 'Belum ada aset tetap.'));
  } else if (erpTab === 'journals') {
    box.replaceChildren(add('+ Jurnal', 'formNew'), table(['Tanggal', 'No.', 'Debit', 'Kredit', 'Jumlah'], sorted(state.journals).map(j => el('tr', null, td('Tanggal', fmtDate(j.date)), td('No.', j.ref), td('Debit', accEl(j.dr)), td('Kredit', accEl(j.cr)), td('Jumlah', rp(j.amount), 'num'), open('formEdit', j.id, 'Ubah'))), 'Belum ada jurnal manual.'));
  } else if (erpTab === 'budgets') {
    box.replaceChildren(add('+ Anggaran', 'formNew'), table(['Tahun', 'Kategori', 'Anggaran', 'Realisasi'], state.budgets.map(b => el('tr', null, td('Tahun', b.year), td('Kategori', catLabelEl(b.categoryId)), td('Anggaran', rp(b.amount), 'num'), td('Realisasi', rp(actualOf(b)), 'num'), open('formEdit', b.id, 'Ubah'))), 'Belum ada anggaran.'));
  } else {
    box.replaceChildren(add('+ Pusat biaya', 'formNew'), table(['Kode', 'Nama'], state.centers.map(c => el('tr', null, td('Kode', c.code), td('Nama', c.name), open('formEdit', c.id, 'Ubah'))), 'Belum ada cabang atau proyek.'));
  }
}

/* Formulir umum untuk data induk */
const money = (k, label) => ({k, label, type: 'money'}), text = (k, label, req) => ({k, label, type: 'text', req}), date_ = (k, label) => ({k, label, type: 'date', req: true});
const chartList = () => {
  const skip = new Set(['1-201', '2-101', ACC_PERSEDIAAN.code, ...state.accounts.map(a => a.code)]), m = new Map();
  for (const c of state.categories) if (!skip.has(c.code)) m.set(c.code, c.name);
  for (const a of [ACC_DEP, ACC_AKUM, ACC_OPENING, ACC_PPN_IN, ACC_KREDIT_PPH, ACC_SELISIH]) if (!m.has(a.code)) m.set(a.code, a.name);
  return [...m.entries()].sort().map(([code, name]) => ({id: code, name: code + ' · ' + name}));
};
const FORMS = {
  customers: {col: 'customers', title: 'Pelanggan', fields: [text('name', 'Nama', true), text('pic', 'Kontak (PIC)'), text('phone', 'Telepon'), text('email', 'Email'), text('npwp', 'NPWP'), {k: 'terms', label: 'Tempo (hari)', type: 'int'}, money('limit', 'Batas kredit (Rp, 0 = tanpa batas)'), {k: 'disc', label: 'Diskon harga pelanggan (%)', type: 'qty'}, {k: 'address', label: 'Alamat', type: 'area'}, {k: 'wapu', label: 'Pelanggan WAPU', type: 'check'}]},
  wh: {col: 'warehouses', title: 'Gudang', fields: [text('name', 'Nama gudang', true), {k: 'address', label: 'Alamat', type: 'area'}],
    used: r => state.trades.some(t => t.whId === r.id) || state.transfers.some(t => t.fromId === r.id || t.toId === r.id)},
  centers: {col: 'centers', title: 'Pusat biaya', fields: [text('code', 'Kode'), text('name', 'Nama cabang/proyek', true)], used: r => state.tx.some(t => t.centerId === r.id)},
  assets: {col: 'assets', title: 'Aset tetap', dated: true, fields: [text('name', 'Nama aset', true), text('code', 'Kode'), date_('date', 'Tanggal perolehan'), money('cost', 'Harga perolehan (Rp)'),
    {k: 'group', label: 'Kelompok masa manfaat', type: 'select', opts: () => Object.entries(ASSET_GROUPS).map(([id, v]) => ({id, name: v[0]}))}, {k: 'life', label: 'Masa manfaat (bulan), untuk kelompok Lainnya', type: 'int'}, money('residual', 'Nilai sisa (Rp)'),
    {k: 'opening', label: 'Aset lama (belum tercatat lewat Transaksi kategori aset)', type: 'check'}],
    prep: d => { const g = ASSET_GROUPS[d.group]; if (g?.[1]) d.life = g[1]; return d.cost > 0 && d.life > 0 && d.residual < d.cost ? '' : 'Isi harga, masa manfaat, dan nilai sisa yang wajar'; }},
  journals: {col: 'journals', title: 'Jurnal manual', dated: true, fields: [date_('date', 'Tanggal'), text('ref', 'No. bukti', true), {k: 'drCode', label: 'Akun debit', type: 'select', opts: chartList}, {k: 'crCode', label: 'Akun kredit', type: 'select', opts: chartList}, money('amount', 'Jumlah (Rp)'), {k: 'desc', label: 'Uraian', type: 'area'}],
    load: r => ({...r, drCode: r.dr?.code, crCode: r.cr?.code}),
    prep: d => { const name = c => chartList().find(x => x.id === c)?.name.split(' · ')[1] || c; if (d.drCode === d.crCode) return 'Akun debit dan kredit harus berbeda'; if (!(d.amount > 0)) return 'Isi jumlah'; d.dr = {code: d.drCode, name: name(d.drCode)}; d.cr = {code: d.crCode, name: name(d.crCode)}; delete d.drCode; delete d.crCode; return ''; }},
  budgets: {col: 'budgets', title: 'Anggaran tahunan', fields: [{k: 'year', label: 'Tahun', type: 'text', req: true}, {k: 'categoryId', label: 'Kategori', type: 'select', opts: () => state.categories.filter(c => c.lr !== false)}, money('amount', 'Anggaran (Rp)')],
    prep: d => /^\d{4}$/.test(d.year) ? '' : 'Tahun harus 4 angka'},
  transfers: {col: 'transfers', title: 'Pindah stok', dated: true, fields: [date_('date', 'Tanggal'), text('ref', 'No. bukti', true), {k: 'itemId', label: 'Barang', type: 'select', opts: () => state.items.filter(i => i.kind === 'barang')},
    {k: 'fromId', label: 'Dari gudang', type: 'select', opts: () => [{id: '', name: 'Gudang utama'}, ...state.warehouses]}, {k: 'toId', label: 'Ke gudang', type: 'select', opts: () => [{id: '', name: 'Gudang utama'}, ...state.warehouses]}, {k: 'qty', label: 'Jumlah', type: 'qty'}, {k: 'desc', label: 'Keterangan', type: 'area'}],
    prep: d => { if (d.fromId === d.toId) return 'Gudang asal dan tujuan harus berbeda'; if (!(d.qty > 0)) return 'Isi jumlah'; return d.qty > (whStock().get(d.fromId)?.get(d.itemId) || 0) + 1e-9 ? 'Stok di gudang asal tidak cukup' : ''; }},
  leaves: {col: 'leaves', title: 'Cuti / izin', dated: true, fields: [{k: 'empId', label: 'Karyawan', type: 'select', opts: () => state.employees}, {k: 'type', label: 'Jenis', type: 'select', opts: () => Object.entries(LEAVE_TYPES).map(([id, name]) => ({id, name}))}, date_('date', 'Mulai'), date_('to', 'Sampai'), {k: 'note', label: 'Keterangan', type: 'area'}],
    prep: d => { if (d.to < d.date) return 'Tanggal selesai tidak boleh sebelum mulai'; d.days = workDaysBetween(d.date, d.to); d.status ||= 'draft'; return ''; }},
  kasbons: {col: 'kasbons', title: 'Kasbon', dated: true, fields: [{k: 'empId', label: 'Karyawan', type: 'select', opts: () => state.employees}, date_('date', 'Tanggal'), text('ref', 'No. bukti', true), money('amount', 'Jumlah (Rp)'), {k: 'accountId', label: 'Dibayar dari akun', type: 'select', opts: () => state.accounts}, {k: 'note', label: 'Keterangan', type: 'area'}],
    prep: d => d.amount > 0 ? '' : 'Isi jumlah',
    after: k => { const t = state.tx.find(x => x.kasbonId === k.id), data = {type: 'out', date: k.date, ref: k.ref, amount: k.amount, accountId: k.accountId, categoryId: sysCat(ACC_KASBON.code)?.id, toAccountId: null, desc: `Kasbon ${k.ref}`, kasbonId: k.id}; if (t) DLG.txUbah(t, data); else state.tx.push({id: uid(), created: Date.now(), ...data}); },
    gone: k => DLG.txHapus(x => x.kasbonId === k.id)},
};
const formKeyOf = () => ({wh: 'wh', customers: 'customers', centers: 'centers', assets: 'assets', journals: 'journals', budgets: 'budgets', contacts: 'contacts', salespeople: 'salespeople', batches: 'batches', recurring: 'recurring'}[erpTab]);
function openForm(key, id) {
  formKey = key; const f = FORMS[key];
  formRec = id ? state[f.col].find(x => x.id === id) : null;
  const v = formRec ? (f.load ? f.load(formRec) : formRec) : {date: today(), to: today(), year: today().slice(0, 4), active: true};
  const locked = f.dated && formRec && isLocked(formRec.date);
  $('efTitle').textContent = (formRec ? 'Ubah ' : 'Tambah ') + f.title;
  $('efFields').replaceChildren(...f.fields.map(x => efField(x, v)));
  efLock(locked);
  $('efDialog').showModal();
}
// Satu isian formulir ERP sesuai jenisnya: centang, teks panjang, pilihan, atau masukan satu baris (uang/tanggal/teks/angka)
function efField(x, v) {
  const val = v[x.k] ?? '', id_ = 'ef-' + x.k;
  if (x.type === 'check') return el('label', {class: 'check wide'}, el('input', {type: 'checkbox', id: id_, checked: !!val}), x.label);
  if (x.type === 'area') return el('label', {class: 'f wide'}, x.label, el('textarea', {id: id_, rows: 2, maxlength: 300}, String(val)));
  if (x.type === 'select') return el('label', {class: 'f'}, x.label, el('select', {id: id_}, x.opts().map(o => el('option', {value: o.id, selected: String(o.id) === String(val)}, o.name))));
  return efInput(x, id_, val);
}
function efInput(x, id_, val) {
  const shown = x.type === 'money' ? (val ? Number(val).toLocaleString('id-ID') : '') : val;
  return el('label', {class: 'f'}, x.label, el('input', {id: id_, type: x.type === 'date' ? 'date' : 'text', inputmode: x.type === 'text' || x.type === 'date' ? 'text' : 'decimal', value: shown, 'data-money': x.type === 'money' ? '1' : null}));
}
// Periode yang sudah ditutup buku: isian hanya bisa dilihat
function efLock(locked) {
  $('efForm').querySelectorAll('.bd input, .bd select, .bd textarea').forEach(x => x.disabled = !!locked);
  $('efNote').textContent = locked ? lockMsg() : '';
  $('btnEfSave').style.display = locked ? 'none' : '';
  $('btnEfDel').style.display = formRec && !locked ? '' : 'none';
}
$('efFields').addEventListener('input', e => { if (e.target.dataset.money) { const n = parseMoney(e.target.value); e.target.value = n ? n.toLocaleString('id-ID') : ''; } });
$('btnEfCancel').onclick = () => $('efDialog').close();
// Catatan buatan anggota lain: peran terbatas tidak boleh mengubahnya
DLG.milikOrangLain = k => limitedRole() && shadow.has(k) && recOwner.get(k) !== cloudUser?.uid;
// Isian formulir ERP: dibaca per kolom, diperiksa, lalu disimpan (urutan pemeriksaan sama dengan sebelumnya)
Object.assign(DLG, {
  efValue(x, el) {
    if (x.type === 'check') return el.checked;
    if (x.type === 'money') return parseMoney(el.value);
    if (x.type === 'int') return Math.abs(parseInt(el.value) || 0);
    return x.type === 'qty' ? parseQty(el.value) : el.value.trim();
  },
  efFieldError(x, v) {
    if ((x.req || (x.type === 'date' && !x.opt)) && !v) return 'Isi ' + x.label.toLowerCase();
    if (x.type === 'date' && v && !cleanDate(v)) return 'Tanggal tidak valid';
    return '';
  },
  efRead(f) {
    const d = {};
    for (const x of f.fields) {
      d[x.k] = DLG.efValue(x, $('ef-' + x.k));
      const err = DLG.efFieldError(x, d[x.k]);
      if (err) return {d, err};
    }
    return {d, err: ''};
  },
  efLockError: (f, d) => (f.dated && (isLocked(d.date) || (formRec && isLocked(formRec.date))) ? lockMsg() : ''),
  efRecordError(f, d) {
    if (formRec && f.prep === FORMS.transfers.prep) d.qty ||= formRec.qty;
    const err = f.prep?.(d); if (err) return err;
    if (d.ref && state[f.col].some(x => x !== formRec && x.ref === d.ref)) return `No. bukti ${d.ref} sudah dipakai`;
    return '';
  },
  efStore(f, d) {
    if (formRec) { Object.assign(formRec, d); log('ubah', f.col, formRec.id, d.name || d.ref || d.date || f.title); }
    else { formRec = {id: uid(), created: Date.now(), ...d}; state[f.col].push(formRec); log('tambah', f.col, formRec.id, d.name || d.ref || d.date || f.title); }
  },
});
$('efForm').onsubmit = e => {
  const fail = m => { e.preventDefault(); toast(m); }, f = FORMS[formKey];
  const {d, err} = DLG.efRead(f);
  if (err) return fail(err);
  const bad = DLG.efLockError(f, d) || DLG.efRecordError(f, d);
  if (bad) return fail(bad);
  DLG.efStore(f, d);
  f.after?.(formRec);
  save(); toast('Tersimpan');
};
$('btnEfDel').onclick = () => {
  const f = FORMS[formKey], r = formRec; if (!r) return;
  if (f.dated && isLocked(r.date)) return toast(lockMsg());
  if (f.used?.(r)) return toast('Data ini sudah dipakai, tidak bisa dihapus');
  const reason = askReason('menghapus ' + f.title.toLowerCase()); if (!reason) return;
  log('hapus', f.col, r.id, `${r.name || r.ref || r.date} · alasan: ${reason}`);
  f.gone?.(r);
  state[f.col] = state[f.col].filter(x => x !== r);
  $('efDialog').close(); save(); toast('Dihapus (tercatat di jejak audit)');
};

/* Dokumen penawaran, pesanan, permintaan, dan PO */
const refOrder = (kind, date) => nextCode(ORDER_KINDS[kind].prefix, date, state.orders.map(o => o.ref));
function renderOrdLines() {
  const opts = () => state.items.map(i => el('option', {value: i.id}, i.name));
  $('oLines').replaceChildren(...ordLines.map((l, n) => el('div', {class: 'tline', 'data-n': n}, el('select', {class: 'tl-item', 'aria-label': 'Barang'}, el('option', {value: ''}, 'Pilih…'), opts()),
    el('input', {class: 'tl-qty', inputmode: 'decimal', 'aria-label': 'Jumlah', placeholder: 'Jumlah', value: l.qty ? String(l.qty).replace('.', ',') : ''}), el('input', {class: 'tl-price', inputmode: 'numeric', 'aria-label': 'Harga', placeholder: 'Harga', value: l.price ? l.price.toLocaleString('id-ID') : ''}),
    el('button', {type: 'button', class: 'btn sm danger', 'data-act': 'delOrdLine', 'data-id': n, 'aria-label': 'Hapus baris'}, '✕'))));
  $('oLines').querySelectorAll('.tline').forEach((r, n) => { r.querySelector('.tl-item').value = ordLines[n].itemId || ''; });
  $('oTotal').replaceChildren('Total ', el('b', null, rp(ordLines.reduce((s, l) => s + l.qty * l.price, 0))));
}
$('oLines').addEventListener('input', e => {
  const row = e.target.closest('.tline'); if (!row) return;
  const l = ordLines[+row.dataset.n];
  if (e.target.classList.contains('tl-item')) { l.itemId = e.target.value; if (!l.price) { l.price = itemOf(l.itemId)?.price || 0; row.querySelector('.tl-price').value = l.price ? l.price.toLocaleString('id-ID') : ''; } }
  else if (e.target.classList.contains('tl-qty')) l.qty = parseQty(e.target.value);
  else { l.price = parseMoney(e.target.value); e.target.value = l.price ? l.price.toLocaleString('id-ID') : ''; }
  $('oTotal').replaceChildren('Total ', el('b', null, rp(ordLines.reduce((s, x) => s + x.qty * x.price, 0))));
});
$('btnOAddLine').onclick = () => { ordLines.push({itemId: '', qty: 1, price: 0}); renderOrdLines(); };
Object.assign(DLG, {
  ordHead(o, k) {
    $('oTitle').textContent = k.label + (ordEditing ? ' ' + o.ref : ' baru');
    $('oDate').value = o.date; $('oDue').value = o.due || ''; $('oNote').value = o.note || '';
    $('oRef').value = o.ref || refOrder(o.kind, o.date);
    $('oPartyLabel').textContent = k.side === 'sale' ? 'Pelanggan' : 'Vendor';
    fillSelect($('oParty'), k.side === 'sale' ? state.customers : state.vendors, 'Pilih…', x => x.name);
    $('oParty').value = o.partyId || '';
  },
  ordFlowButtons(o, k, st) {
    $('btnOApprove').style.display = st === 'draft' && (!k.approval || canApprove()) ? '' : 'none';
    $('btnOApprove').textContent = k.approval ? 'Setujui' : 'Konfirmasi';
    $('btnONext').style.display = st === 'approved' && k.next && !orderNext(o) ? '' : 'none'; $('btnONext').textContent = k.nextLabel || '';
  },
  ordDocButtons(o, k, st) {
    const rem = st === 'approved' && k.invoice ? orderRemain(o) : [];
    $('btnOInv').style.display = rem.length ? '' : 'none'; $('btnOInv').textContent = k.side === 'sale' ? 'Buat invoice' : 'Terima barang';
    $('btnODeliv').style.display = st === 'approved' && o.kind === 'so' ? '' : 'none';
    $('btnOPrint').style.display = ordEditing ? '' : 'none';
  },
  ordCancelButton(o, st) {
    $('btnOCancel').style.display = st && st !== 'cancelled' && !state.trades.some(t => t.srcId === o.id) && !orderNext(o) ? '' : 'none';
  },
});
function openOrder(id, seed) {
  ordEditing = id ? state.orders.find(o => o.id === id) : null;
  const o = ordEditing || seed || {kind: erpTab, date: today(), status: 'draft', lines: []}, k = ORDER_KINDS[o.kind];
  ordKind = o.kind; ordLines = o.lines.length ? o.lines.map(l => ({...l})) : [{itemId: '', qty: 1, price: 0}];
  DLG.ordHead(o, k);
  const fixed = ordEditing && (o.status !== 'draft' || isLocked(o.date));
  $('oForm').querySelectorAll('.bd input, .bd select, .bd textarea, .bd button').forEach(x => x.disabled = !!fixed);
  renderOrdLines();
  $('oForm').querySelectorAll('#oLines input, #oLines select, #oLines button').forEach(x => x.disabled = !!fixed);
  const st = ordEditing && o.status;
  $('btnOSave').style.display = fixed ? 'none' : '';
  DLG.ordFlowButtons(o, k, st);
  DLG.ordDocButtons(o, k, st);
  DLG.ordCancelButton(o, st);
  $('oDialog').showModal();
}
$('btnOClose').onclick = () => $('oDialog').close();
$('oDate').onchange = () => { if (!ordEditing) $('oRef').value = refOrder(ordKind, $('oDate').value || today()); };
$('oForm').onsubmit = e => {
  const fail = m => { e.preventDefault(); toast(m); };
  const date = $('oDate').value, ref = $('oRef').value.trim().slice(0, 40), lines = ordLines.filter(l => l.itemId && l.qty > 0).map(l => ({...l}));
  if (!cleanDate(date)) return fail('Isi tanggal');
  if (isLocked(date)) return fail(lockMsg());
  if (!ref) return fail('No. dokumen wajib diisi');
  if (state.orders.some(o => o !== ordEditing && o.ref === ref)) return fail(`No. ${ref} sudah dipakai`);
  if (!lines.length) return fail('Tambahkan minimal satu barang');
  if (!$('oParty').value && ordKind !== 'pr') return fail('Pilih ' + $('oPartyLabel').textContent.toLowerCase());
  const data = {kind: ordKind, date, ref, lines, partyId: $('oParty').value || null, due: $('oDue').value, note: $('oNote').value.trim().slice(0, 500)};
  if (ordEditing) { Object.assign(ordEditing, data); log('ubah', 'dokumen', ordEditing.id, `${ref} · ${rp(orderTotal(ordEditing))}`); }
  else { const o = {id: uid(), created: Date.now(), status: 'draft', approvedBy: '', fromId: orderSeedFrom, ...data}; state.orders.push(o); log('tambah', 'dokumen', o.id, `${ref} · ${rp(orderTotal(o))}`); }
  orderSeedFrom = null; save(); toast('Dokumen tersimpan · ' + ref);
};
let orderSeedFrom = null;
$('btnOApprove').onclick = () => { const o = ordEditing; if (!o) return; if (ORDER_KINDS[o.kind].approval && !canApprove()) return toast('Perlu persetujuan pimpinan atau keuangan'); o.status = 'approved'; o.approvedBy = whoAmI(); log('setuju', 'dokumen', o.id, `${o.ref} oleh ${o.approvedBy}`); $('oDialog').close(); save(); };
$('btnOCancel').onclick = () => { const o = ordEditing; if (!o) return; const r = askReason('membatalkan dokumen'); if (!r) return; o.status = 'cancelled'; log('batal', 'dokumen', o.id, `${o.ref} · alasan: ${r}`); $('oDialog').close(); save(); };
$('btnONext').onclick = () => { const o = ordEditing; if (!o) return; const next = ORDER_KINDS[o.kind].next, date = today(); $('oDialog').close(); orderSeedFrom = o.id; erpTab = next; renderErp(); openOrder(null, {kind: next, date, status: 'draft', partyId: o.partyId, note: o.note, lines: o.lines}); };
$('btnOInv').onclick = () => {
  const o = ordEditing; if (!o) return; const sale = ORDER_KINDS[o.kind].side === 'sale', c = custOf(o.partyId); $('oDialog').close();
  tradeSrc = {srcId: o.id, ref: o.ref, lines: orderRemain(o), party: sale ? c?.name : '', addr: c?.address, npwp: c?.npwp, vendorId: sale ? '' : o.partyId};
  goView('jualbeli'); openTrade(null, sale ? 'sale' : 'purchase');
};
// Surat jalan mencetak sisa yang belum dikirim (bila ada); dokumen lain mencetak semua baris
const orderPrintLines = (o, delivery) => delivery && orderRemain(o).length ? orderRemain(o) : o.lines;
const orderParty = (k, p) => el('div', null, el('div', {class: 'inv-lbl'}, k.side === 'sale' ? 'Kepada' : 'Vendor'), el('b', null, p?.name || '—'), p?.address ? [el('br'), p.address] : null);
// Tanggal, masa berlaku (penawaran) atau tanggal diperlukan, dan penyetuju
const orderKv = (o, kvRow) => [kvRow('Tanggal', fmtDate(o.date)), o.due ? kvRow(o.kind === 'quote' ? 'Berlaku s.d.' : 'Tanggal diperlukan', fmtDate(o.due)) : null, o.approvedBy ? kvRow('Disetujui', o.approvedBy) : null];
function printOrder(o, delivery) {
  const k = ORDER_KINDS[o.kind], c = state.company, p = k.side === 'sale' ? custOf(o.partyId) : vendorOf(o.partyId), lines = orderPrintLines(o, delivery);
  const kvRow = (a, b) => el('tr', null, el('td', null, a), el('td', null, b)), ttd = t => el('div', null, t, el('div', {class: 'sp'}), '(..............)');
  $('printArea').replaceChildren(el('div', {class: 'inv'}, el('div', {class: 'inv-top'}, el('div', {class: 'inv-co'}, logoEl(56), el('div', null, el('b', null, c.name || 'Nama Perusahaan'), c.address)),
    el('div', {class: 'inv-title'}, el('h1', {style: 'font-size:22px'}, delivery ? 'SURAT JALAN' : k.title), el('div', null, el('b', null, o.ref)))),
    el('div', {class: 'inv-meta'}, orderParty(k, p), tblC('inv-kv', ...orderKv(o, kvRow))),
    el('table', {class: 'lines'}, el('thead', null, el('tr', null, el('th', null, 'No'), el('th', null, 'Deskripsi'), el('th', {class: 'num'}, 'Jumlah'), delivery ? null : [el('th', {class: 'num'}, 'Harga'), el('th', {class: 'num'}, 'Subtotal')])),
      el('tbody', null, lines.map((l, n) => el('tr', null, el('td', null, n + 1), el('td', null, itemOf(l.itemId)?.name), el('td', {class: 'num'}, `${fmtQty(l.qty)} ${itemOf(l.itemId)?.unit ?? ''}`), delivery ? null : [el('td', {class: 'num'}, rp(l.price)), el('td', {class: 'num'}, rp(l.qty * l.price))])))),
    delivery ? null : el('div', {class: 'inv-bottom'}, el('div'), tblC('inv-sum', el('tr', {class: 'grand'}, el('td', null, 'Total'), el('td', null, rp(orderTotal(o)))))),
    o.note ? el('p', null, o.note) : null, el('div', {class: 'sign three'}, ttd('Dibuat'), ttd(delivery ? 'Pengirim' : 'Disetujui'), ttd(delivery ? 'Penerima' : 'Mengetahui'))));
  document.body.classList.add('print-voucher'); window.print();
}
$('btnOPrint').onclick = () => { if (ordEditing) printOrder(ordEditing); };
$('btnODeliv').onclick = () => { if (ordEditing) printOrder(ordEditing, true); };
['efForm', 'oForm'].forEach(id => $(id).addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('input, select')) e.preventDefault(); }));

/* Gudang: jumlah per lokasi; nilai persediaan tetap dihitung untuk seluruh perusahaan */
const whName = id => id ? state.warehouses.find(w => w.id === id)?.name || '(terhapus)' : 'Gudang utama';
// Stok per gudang ('' = gudang utama/tanpa gudang): m = gudang -> (barang -> jumlah)
function whPut(m, wh, item, q) { const k = wh || ''; if (!m.has(k)) m.set(k, new Map()); m.get(k).set(item, Math.round(((m.get(k).get(item) || 0) + q) * 1000) / 1000); }
const whStocked = id => itemOf(id)?.kind === 'barang';
// Jual/beli dan retur memindahkan barang stok di gudang transaksinya (retur memakai gudang transaksi asal)
function whTradeMoves(m) {
  for (const t of state.trades) for (const l of t.lines) if (whStocked(l.itemId)) whPut(m, t.whId, l.itemId, t.kind === 'purchase' ? l.qty : -l.qty);
  for (const r of state.returns) { const o = state.trades.find(t => t.id === r.origId); for (const l of r.lines) if (whStocked(l.itemId)) whPut(m, o?.whId, l.itemId, r.kind === 'sale' ? l.qty : -l.qty); }
}
function whStock() {
  const m = new Map();
  state.items.forEach(i => { if (i.kind === 'barang') whPut(m, '', i.id, i.openQty); });
  whTradeMoves(m);
  for (const a of state.adjusts) for (const l of a.lines) whPut(m, a.whId, l.itemId, l.diff);
  for (const t of state.transfers) { whPut(m, t.fromId, t.itemId, -t.qty); whPut(m, t.toId, t.itemId, t.qty); }
  return m;
}

/* Aset tetap: garis lurus, mulai bulan perolehan */
function depMonths(a, upTo) {
  const m = (+upTo.slice(0, 4) - +a.date.slice(0, 4)) * 12 + +upTo.slice(5, 7) - +a.date.slice(5, 7) + 1;
  return Math.max(0, Math.min(m, a.life));
}
const depAt = (a, n) => Math.round((a.cost - a.residual) * n / (a.life || 1));
const depTo = (a, upTo) => depAt(a, depMonths(a, upTo));
function erpJournal(add) {
  state.assets.forEach(a => { if (a.opening) add('', 'SA', 'Aset ' + a.name, ACC_ASET, ACC_OPENING, a.cost, 'saldo'); });
  state.journals.forEach(j => add(j.date, j.ref, j.desc || 'Jurnal manual', j.dr, j.cr, j.amount, 'manual'));
  const now = today().slice(0, 7), per = new Map();
  for (const a of state.assets) {
    if (!a.life) continue;
    for (let ym = a.date.slice(0, 7), n = 1; ym < now && n <= a.life; ym = addMonths(ym, 1), n++) per.set(ym, (per.get(ym) || 0) + depAt(a, n) - depAt(a, n - 1));
  }
  for (const [ym, v] of per) add(lastDayOf(ym), 'DEP-' + ym.slice(2, 4) + ym.slice(5), 'Penyusutan ' + ymLabel(ym), ACC_DEP, ACC_AKUM, v, 'susut');
}
function actualOf(b) {
  const c = catOf(b.categoryId); if (!c) return 0;
  let v = 0;
  for (const e of M().journal) if (e.date.startsWith(b.year)) { if (e.dr.code === c.code) v += c.type === 'out' ? e.amt : -e.amt; if (e.cr.code === c.code) v += c.type === 'in' ? e.amt : -e.amt; }
  return v;
}

/* SDM lanjutan */
function workDaysBetween(a, b) {
  let n = 0; const six = state.hr.workDays === 6;
  for (let d = new Date(a + 'T00:00:00'), e = new Date(b + 'T00:00:00'); d <= e; d.setDate(d.getDate() + 1)) { const w = d.getDay(); if (w !== 0 && (six || w !== 6)) n++; }
  return n;
}
const leaveUsed = (empId, y) => state.leaves.filter(l => l.empId === empId && l.type === 'tahunan' && l.status === 'approved' && l.date.startsWith(y)).reduce((s, l) => s + l.days, 0);
const kasbonLeft = empId => state.kasbons.filter(k => k.empId === empId).reduce((s, k) => s + k.amount, 0) - state.payrolls.reduce((s, p) => s + p.lines.filter(l => l.empId === empId).reduce((x, l) => x + l.deduct, 0), 0);
let attDate = '';
function renderHrExtra() {
  const y = today().slice(0, 4);
  if (hrTab === 'att') {
    attDate ||= today(); $('attDate').value = attDate;
    const rows = state.employees.filter(e => empActive(e, attDate.slice(0, 7))).sort((a, b) => a.name.localeCompare(b.name));
    $('attBody').replaceChildren(...(rows.length ? rows.map(e => { const a = state.attendance.find(x => x.empId === e.id && x.date === attDate); return el('tr', null, el('td', {'data-label': 'Nama'}, el('b', null, e.name)),
      el('td', {'data-label': 'Kehadiran'}, el('select', {'data-att': e.id, 'aria-label': 'Kehadiran'}, el('option', {value: ''}, 'Belum diisi'), Object.entries(ATT_STATUS).map(([k, v]) => el('option', {value: k, selected: a?.status === k}, v))))); })
      : [emptyRow(2, 'Belum ada karyawan aktif.')]));
  } else if (hrTab === 'leave') {
    $('leaveBody').replaceChildren(...(state.leaves.length ? sorted(state.leaves).map(l => { const b = ORDER_STATUS[l.status]; return el('tr', null, el('td', {'data-label': 'Nama'}, el('b', null, empOf(l.empId)?.name)), el('td', {'data-label': 'Jenis'}, LEAVE_TYPES[l.type]),
      el('td', {'data-label': 'Tanggal'}, `${fmtDate(l.date)} s.d. ${fmtDate(l.to)}`), el('td', {'data-label': 'Hari', class: 'num'}, l.days), el('td', {'data-label': `Sisa cuti ${y}`, class: 'num'}, LEAVE_QUOTA - leaveUsed(l.empId, y)), el('td', {'data-label': 'Status'}, el('span', {class: 'badge ' + b[1]}, b[0])),
      el('td', {'data-label': '', class: 'no-print num', style: 'white-space:nowrap'}, l.status === 'draft' ? [el('button', {class: 'btn sm primary', 'data-act': 'approveLeave', 'data-id': l.id}, 'Setujui'), ' '] : null, el('button', {class: 'btn sm', 'data-act': 'openLeave', 'data-id': l.id}, 'Ubah'))); })
      : [emptyRow(7, 'Belum ada pengajuan.')]));
  } else {
    $('kasBody').replaceChildren(...(state.kasbons.length ? sorted(state.kasbons).map(k => el('tr', null, el('td', {'data-label': 'Tanggal'}, fmtDate(k.date)), el('td', {'data-label': 'No.'}, k.ref), el('td', {'data-label': 'Nama'}, el('b', null, empOf(k.empId)?.name)),
      el('td', {'data-label': 'Jumlah', class: 'num'}, rp(k.amount)), el('td', {'data-label': 'Sisa kasbon karyawan', class: 'num'}, rp(Math.max(0, kasbonLeft(k.empId)))), el('td', {'data-label': '', class: 'no-print num'}, el('button', {class: 'btn sm', 'data-act': 'openKasbon', 'data-id': k.id}, 'Ubah'))))
      : [emptyRow(6, 'Belum ada kasbon.')]));
  }
}
$('attDate').oninput = () => { attDate = cleanDate($('attDate').value) || today(); renderHrExtra(); };
document.addEventListener('change', e => {
  const empId = e.target.dataset?.att; if (!empId) return;
  const id = 'at' + hash(empId + attDate) + shardOf(attDate), cur = state.attendance.find(x => x.empId === empId && x.date === attDate);
  if (!e.target.value) state.attendance = state.attendance.filter(x => x !== cur);
  else if (cur) cur.status = e.target.value;
  else state.attendance.push({id, empId, date: attDate, status: e.target.value});
  log('ubah', 'absensi', id, `Absensi ${attDate}`); // tanpa nama dan status: jejak audit terbaca semua anggota, sedangkan kehadiran dan sakit adalah data SDM
  persist();
});
$('btnNewLeave').onclick = () => { if (!state.employees.length) return toast('Tambahkan data karyawan dulu'); openForm('leaves'); };
$('btnNewKasbon').onclick = () => { if (!state.employees.length) return toast('Tambahkan data karyawan dulu'); openForm('kasbons'); $('ef-ref').value = nextCode('KB', today(), state.kasbons.map(k => k.ref)); };
// Harian lepas: hari kerja diisi dari absensi; kasbon yang tersisa diingatkan
function erpRunPrefill(ym) {
  $('runRows').querySelectorAll('.prow').forEach(row => {
    const id = row.dataset.id, days = state.attendance.filter(a => a.empId === id && a.status === 'hadir' && a.date.startsWith(ym)).length, left = kasbonLeft(id);
    const d = row.querySelector('input[data-k="days"]'); if (d && days) d.value = String(days);
    const k = row.querySelector('input[data-k="deduct"]'); if (k && left > 0) k.placeholder = 'Sisa kasbon ' + left.toLocaleString('id-ID');
  });
}
function erpObligations() {
  const out = [], now = today(), mine = canApprove();
  const wait = state.orders.filter(o => o.status === 'draft' && ORDER_KINDS[o.kind].approval);
  if (wait.length && mine) out.push(['warn', `${wait.length} permintaan/PO menunggu persetujuan: ${wait.slice(0, 4).map(o => txt(o.ref)).join(', ')}.`]);
  const lv = state.leaves.filter(l => l.status === 'draft');
  if (lv.length) out.push(['warn', `${lv.length} pengajuan cuti menunggu persetujuan.`]);
  const old = state.orders.filter(o => o.kind === 'quote' && o.status !== 'cancelled' && o.due && o.due < now && !orderNext(o));
  if (old.length) out.push(['warn', `${old.length} penawaran sudah lewat masa berlaku.`]);
  out.push(...moreObligations());
  return out;
}
// Laporan ERP: satu fungsi per jenis
const ERP_REPORTS = {
  aset(from, to) {
    const asOf = to || today(), td = v => el('td', null, v), n = v => el('td', {class: 'num'}, v);
    const last = lastDayOf(addMonths(today().slice(0, 7), -1)), end = asOf < last ? asOf : last; let c = 0, d = 0;
    const rows = state.assets.filter(a => a.date <= asOf).map(a => { const x = depTo(a, end); c += a.cost; d += x; return el('tr', null, td(a.code), td(a.name), td(fmtDate(a.date)), n(a.life), n(rp(a.cost)), n(rp(x)), n(rp(a.cost - x))); });
    return [kopEl('Daftar Aset Tetap', 'Per ' + fmtDate(asOf)), tbl(thead(th('Kode'), th('Aset'), th('Perolehan'), th('Bulan', 1), th('Harga', 1), th('Akum. susut', 1), th('Nilai buku', 1)), rows,
      el('tr', {class: 'total'}, el('td', {colspan: 4}, 'Total'), n(rp(c)), n(rp(d)), n(rp(c - d)))), pMuted('Metode garis lurus, mulai bulan perolehan. Penyusutan fiskal dapat berbeda; sesuaikan saat SPT Tahunan.'), signEl()];
  },
  anggaran(from, to) {
    const asOf = to || today(), td = v => el('td', null, v), n = v => el('td', {class: 'num'}, v);
    const y = asOf.slice(0, 4), list_ = state.budgets.filter(b => b.year === y);
    return [kopEl('Anggaran dan Realisasi', 'Tahun ' + y), tbl(thead(th('Kategori'), th('Anggaran', 1), th('Realisasi', 1), th('Selisih', 1), th('%', 1)),
      list_.length ? list_.map(b => { const a = actualOf(b); return el('tr', null, td(catLabelEl(b.categoryId)), n(rp(b.amount)), n(rp(a)), n(rp(b.amount - a)), n(b.amount ? pct(a / b.amount * 100) : '—')); }) : el('tr', null, el('td', {colspan: 5, class: 'muted'}, 'Belum ada anggaran tahun ini.'))), signEl()];
  },
  aruskas(from, to, period) {
    const td = v => el('td', null, v), n = v => el('td', {class: 'num'}, v);
    const G = {op: ['Aktivitas operasi', 0, 0], inv: ['Aktivitas investasi', 0, 0], fin: ['Aktivitas pendanaan', 0, 0]};
    const grp = t => { const code = (t.debtId ? '' : catOf(t.categoryId)?.code) || ''; return /^1-4/.test(code) ? 'inv' : /^(3-|2-20)/.test(code) ? 'fin' : 'op'; };
    for (const t of state.tx) if (t.type !== 'transfer' && inRange(t.date, from, to)) G[grp(t)][t.type === 'in' ? 1 : 2] += t.amount;
    const net = Object.values(G).reduce((s, g) => s + g[1] - g[2], 0);
    return [kopEl('Laporan Arus Kas', period), tbl(thead(th(''), th('Masuk', 1), th('Keluar', 1), th('Bersih', 1)), Object.values(G).map(g => el('tr', null, td(g[0]), n(rp(g[1])), n(rp(g[2])), n(rp(g[1] - g[2])))),
      el('tr', {class: 'total'}, el('td', {colspan: 3}, 'Kenaikan (penurunan) kas'), n(rp(net)))), signEl()];
  },
  pusat(from, to, period) {
    const td = v => el('td', null, v), n = v => el('td', {class: 'num'}, v);
    const m = new Map();
    for (const t of state.tx) if (t.type !== 'transfer' && inRange(t.date, from, to)) { const r = m.get(t.centerId || '') || [0, 0]; r[t.type === 'in' ? 0 : 1] += t.amount; m.set(t.centerId || '', r); }
    return [kopEl('Kas per Cabang/Proyek', period), tbl(thead(th('Pusat biaya'), th('Masuk', 1), th('Keluar', 1), th('Bersih', 1)), [...m.entries()].map(([id, r]) => el('tr', null, td(state.centers.find(c => c.id === id)?.name || 'Tanpa pusat biaya'), n(rp(r[0])), n(rp(r[1])), n(rp(r[0] - r[1]))))), signEl()];
  },
  absensi(from, to, period) {
    const asOf = to || today(), td = v => el('td', null, v), n = v => el('td', {class: 'num'}, v);
    return [kopEl('Rekap Kehadiran', period), tbl(thead(th('Nama'), Object.values(ATT_STATUS).map(v => th(v, 1)), th('Cuti terpakai ' + asOf.slice(0, 4), 1)),
      state.employees.map(e => el('tr', null, td(e.name), Object.keys(ATT_STATUS).map(k => n(state.attendance.filter(a => a.empId === e.id && a.status === k && inRange(a.date, from, to)).length)), n(leaveUsed(e.id, asOf.slice(0, 4)))))), signEl()];
  },
};
function erpReport(type, from, to, period) {
  return Object.hasOwn(ERP_REPORTS, type) ? ERP_REPORTS[type](from, to, period) : '';
}
Object.assign(ACTIONS, {
  erpTab: k => { erpTab = k; DLG.reconMulai(); renderErp(); },
  reconPeriksa: id => { const t = state.tx.find(x => x.id === id); if (t) DLG.reconTulis(t, 'c', 'Sudah diperiksa'); },
  moreRecon: () => { DLG.reconBatas += 200; renderErp(); },
  goDebts: () => goView('hutang'),
  newOrder: () => { orderSeedFrom = null; openOrder(); }, openOrder: id => openOrder(id),
  delOrdLine: n => { ordLines.splice(+n, 1); if (!ordLines.length) ordLines.push({itemId: '', qty: 1, price: 0}); renderOrdLines(); },
  formNew: () => openForm(formKeyOf()), formEdit: id => openForm(formKeyOf(), id),
  newTransfer: () => { if (!state.warehouses.length) return toast('Tambahkan gudang dulu'); openForm('transfers'); $('ef-ref').value = nextCode('MG', today(), state.transfers.map(t => t.ref)); },
  delTransfer: id => { const t = state.transfers.find(x => x.id === id); if (!t) return; if (isLocked(t.date)) return toast(lockMsg()); const r = askReason('menghapus pindah stok'); if (!r) return; log('hapus', 'transfers', id, `${t.ref} · alasan: ${r}`); state.transfers = state.transfers.filter(x => x !== t); save(); },
  openLeave: id => openForm('leaves', id), openKasbon: id => openForm('kasbons', id),
  approveLeave: id => {
    const l = state.leaves.find(x => x.id === id); if (!l) return;
    const y = l.date.slice(0, 4);
    if (l.type === 'tahunan' && leaveUsed(l.empId, y) + l.days > LEAVE_QUOTA && !confirm('Melebihi 12 hari cuti tahunan. Tetap setujui?')) return;
    l.status = 'approved'; l.approvedBy = whoAmI();
    for (let d = new Date(l.date + 'T00:00:00'), e = new Date(l.to + 'T00:00:00'); d <= e; d.setDate(d.getDate() + 1)) {
      const date = new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10), cur = state.attendance.find(a => a.empId === l.empId && a.date === date);
      if (cur) cur.status = 'cuti'; else state.attendance.push({id: 'at' + hash(l.empId + date) + shardOf(date), empId: l.empId, date, status: 'cuti'});
    }
    log('setuju', 'cuti', l.id, `${l.date} s.d. ${l.to}`); save();
  },
});

/* Dasbor standar, hanya rekap tanpa tombol kerja. Semua peran memakai susunan yang sama: judul, KPI, perlu tindakan, tren, lalu rincian.
   Isinya mengikuti bidang masing-masing, dengan rumus KPI yang lazim dipakai tiap fungsi. */
const REPORT_ROLES = {sales: ['jual', 'umur', 'komisi'], warehouse: ['stok', 'beli'], hr: ['upah', 'bpjs', 'pph21', 'sdm', 'absensi']};
const longDate = () => new Date().toLocaleDateString('id-ID', {weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'});
const num1 = n => String(Math.round(n * 10) / 10).replace('.', ',');
const shortRp = n => { const a = Math.abs(n); return (n < 0 ? '−' : '') + (a >= 1e9 ? num1(a / 1e9) + ' M' : a >= 1e6 ? num1(a / 1e6) + ' jt' : a >= 1e3 ? Math.round(a / 1e3) + ' rb' : String(Math.round(a))); };
const B = t => el('b', null, t), I_ = t => el('i', null, t);
const panel = (title, rows, empty) => el('div', {class: 'card'}, el('h3', null, title), rows.length ? el('table', {class: 'dt'}, el('tbody', null, rows)) : el('div', {class: 'muted'}, empty));
const tr = (...c) => el('tr', null, c.map((x, i) => el('td', i && i === c.length - 1 ? {class: 'num'} : null, x)));
const pill = (t, cls) => el('span', {class: 'badge ' + cls}, t);
const txt = v => String(v ?? ''); // teks polos (pengganti esc() di pesan dasbor yang kini simpul teks)
const days = (date, n) => { const d = new Date(date + 'T00:00:00'); d.setDate(d.getDate() + n); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
const last6 = () => Array.from({length: 6}, (_, i) => addMonths(today().slice(0, 7), i - 5));
const sameDayPrev = () => { const now = today(), ym = addMonths(now.slice(0, 7), -1), end = lastDayOf(ym), d = ym + now.slice(7); return d > end ? end : d; };
function salesIn(from, to) {
  const st = M().stock, list_ = state.trades.filter(t => t.kind === 'sale' && inRange(t.date, from, to)), rets = state.returns.filter(r => r.kind === 'sale' && inRange(r.date, from, to));
  return {n: list_.length, rev: list_.reduce((s, t) => s + DLG.ptrNet(t), 0) - rets.reduce((s, r) => s + DLG.ptrRetNet(r), 0),
    gross: list_.reduce((s, t) => s + tradeTotal(t), 0) - rets.reduce((s, r) => s + r.dpp, 0), // harga penuh, pembanding piutang
    hpp: list_.reduce((s, t) => s + (st.cogs.get(t.id) || 0), 0) - rets.reduce((s, r) => s + (st.rcost.get(r.id) || 0), 0)};
}
function delta(now, prev) {
  if (!prev) return now ? 'Belum ada pembanding bulan lalu' : '';
  const p = (now - prev) / Math.abs(prev) * 100;
  return `${p >= 0 ? '▲' : '▼'} ${num1(Math.abs(p))}% dari periode sama bulan lalu`;
}
const openOrders = kind => state.orders.filter(o => o.kind === kind && o.status === 'approved' && orderRemain(o).length);
const dueSoon = (kind, n) => state.debts.filter(d => d.kind === kind && remainOf(d) > 0 && d.due && daysBetween(today(), d.due) <= n).sort((a, b) => a.due.localeCompare(b.due));
const debtRow = d => tr(txt(d.party), d.due < today() ? pill(`Telat ${daysBetween(d.due, today())} hari`, 'out') : fmtDate(d.due), rp(remainOf(d)));
function aging(kind) {
  const b = [['Belum jatuh tempo', 0], ['1–30 hari', 0], ['31–60 hari', 0], ['61–90 hari', 0], ['Lebih 90 hari', 0]], now = today();
  for (const d of state.debts) {
    if (d.kind !== kind || remainOf(d) <= 0) continue;
    const n = d.due && d.due < now ? daysBetween(d.due, now) : 0;
    b[n === 0 ? 0 : n <= 30 ? 1 : n <= 60 ? 2 : n <= 90 ? 3 : 4][1] += remainOf(d);
  }
  return b;
}
const meterRows = (rows, fmt = rp) => { const max = Math.max(1, ...rows.map(r => r[1])); return rows.map(([l, v]) => el('tr', null, el('td', {colspan: 2}, el('div', {class: 'cat-row'}, el('span', null, l), el('span', null, fmt(v))), el('div', {class: 'meter'}, el('span', {class: 'm1', style: `width:${Math.max(0, v / max * 100)}%`}))))); };
function trend(title, series, fmt = shortRp) {
  const months = last6(), max = Math.max(1, ...series.flatMap(s => s.vals));
  const legend = series.length > 1 ? el('div', {class: 'legend'}, series.map((s, i) => el('span', null, el('i', {class: 'k' + (i + 1)}), s.name))) : null;
  const now = series.flatMap((s, i) => [i ? ' · ' : '', `${s.name}: `, el('b', null, fmt(s.vals[5]))]);
  return el('div', {class: 'card'}, el('div', {style: 'display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap'}, el('h3', null, title), legend),
    el('div', {class: 'bars', style: 'height:150px'}, months.map((ym, i) => el('div', {class: 'bar-group', title: `${ymLabel(ym)}: ${series.map(s => `${s.name} ${rp(s.vals[i])}`).join(', ')}`},
      el('div', {class: 'bar-pair'}, series.map((s, k) => el('div', {class: 'bar k' + (k + 1), style: `height:${Math.max(0, s.vals[i]) / max * 100}%`}))), el('div', {class: 'bar-label'}, MONTHS[+ym.slice(5) - 1])))),
    el('div', {class: 'muted', style: 'font-size:12px;margin-top:6px'}, 'Bulan ini · ', now));
}
function dashPage({title, sub, alerts = [], kpis, chart, side, panels = []}) {
  const who = `${cloudInfo?.username ? '@' + cloudInfo.username + ' · ' : ''}${ROLES[company?.role || 'owner'] ?? ''}`;
  return frag(el('div', {class: 'dash-head'}, el('div', null, el('h2', null, title), el('p', {class: 'muted'}, sub)), el('div', {class: 'muted dash-who'}, who, el('br'), longDate())),
    el('div', {class: 'grid cards kpi'}, kpis.map(statCardEl)),
    el('div', {class: 'card', style: 'margin-top:16px'}, el('h3', null, 'Perlu tindakan'), alerts.length ? alerts.map(([lvl, msg]) => el('div', {class: 'ob ' + lvl}, el('span', {class: 'dot'}), el('div', null, msg))) : el('div', {class: 'muted'}, 'Tidak ada yang perlu ditindaklanjuti saat ini.')),
    el('div', {class: 'grid two', style: 'margin-top:16px'}, chart, side),
    panels.length ? el('div', {class: 'grid dash-panels'}, panels) : null);
}

// Peringatan dasbor penjualan: piutang lewat tempo, pesanan tertunda, penawaran hampir berakhir, tindak lanjut, batas kredit
function salesAlerts(ar, so, backlog, expiring, followUp, overLimit) {
  return [
    ...(ar.no ? [['bad', [`${ar.no} tagihan lewat jatuh tempo senilai `, B(rp(ar.overdue)), '. Lakukan penagihan.']]] : []),
    ...(so.length ? [['warn', `${so.length} pesanan belum selesai dikirim atau ditagih, senilai ${rp(backlog)}.`]] : []),
    ...(expiring.length ? [['warn', `${expiring.length} penawaran berakhir dalam 7 hari: ${expiring.slice(0, 3).map(o => txt(o.ref)).join(', ')}. Tindak lanjuti ke pelanggan.`]] : []),
    ...(followUp.length ? [['warn', `${followUp.length} pelanggan perlu ditindaklanjuti hari ini.`]] : []),
    ...(overLimit.length ? [['bad', `Piutang melebihi batas kredit: ${overLimit.slice(0, 3).map(c => txt(c.name)).join(', ')}.`]] : []),
  ];
}
function salesDash() {
  const now = today(), ym = now.slice(0, 7), m = salesIn(ym + '-01', now), p = salesIn(addMonths(ym, -1) + '-01', sameDayPrev());
  const target = state.budgets.filter(b => b.year === now.slice(0, 4) && ['4-101', '4-102'].includes(catOf(b.categoryId)?.code)).reduce((s, b) => s + b.amount, 0) / 12;
  const q90 = state.orders.filter(o => o.kind === 'quote' && o.status !== 'draft' && o.date >= days(now, -90)), won = q90.filter(orderNext).length;
  const so = openOrders('so'), backlog = so.reduce((s, o) => s + orderRemain(o).reduce((x, l) => x + l.qty * l.price, 0), 0);
  const ar = debtTotals('piutang'), rev90 = salesIn(days(now, -90), now).gross, dso = rev90 > 0 ? ar.open / (rev90 / 90) : 0;
  const expiring = state.orders.filter(o => o.kind === 'quote' && o.status !== 'cancelled' && o.due && o.due <= days(now, 7) && !orderNext(o));
  const prod = new Map(), cust = new Map();
  state.trades.forEach(t => {
    if (t.kind !== 'sale' || !t.date.startsWith(ym)) return;
    cust.set(partyOf(t), (cust.get(partyOf(t)) || 0) + tradeTotal(t));
    t.lines.forEach(l => { const r = prod.get(l.itemId) || 0; prod.set(l.itemId, r + l.qty * l.price); });
  });
  const top = map => [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  const followUp = state.contacts.filter(c => c.next && c.next <= now && !state.contacts.some(x => x.customerId === c.customerId && x.date > c.date));
  const overLimit = state.customers.filter(c => c.limit && custOpen(c.name) > c.limit);
  const alerts = salesAlerts(ar, so, backlog, expiring, followUp, overLimit);
  return dashPage({title: 'Dasbor Penjualan', sub: 'Pencapaian penjualan, peluang, dan penagihan.', alerts,
    kpis: [[`Penjualan ${MONTHS[+ym.slice(5) - 1]}`, rp(m.rev), '', delta(m.rev, p.rev)], ['Pencapaian target', target ? pct(m.rev / target * 100) : '—', '', target ? `Target ${rp(target)} sebulan` : 'Isi anggaran pendapatan di ERP'],
      ['Nilai rata-rata invoice', rp(m.n ? m.rev / m.n : 0), '', `${m.n} invoice`], ['Konversi penawaran', q90.length ? pct(won / q90.length * 100) : '—', '', `${won} dari ${q90.length} penawaran, 90 hari`],
      ['Pesanan belum selesai', rp(backlog), '', `${so.length} pesanan`], ['Umur piutang rata-rata', rev90 > 0 ? Math.round(dso) + ' hari' : '—', '', `Piutang ${rp(ar.open)}`]],
    chart: trend('Tren penjualan 6 bulan', [{name: 'Penjualan', vals: last6().map(x => salesIn(x + '-01', lastDayOf(x)).rev)}]),
    side: panel('Umur piutang', meterRows(aging('piutang')), ''),
    panels: [panel('Produk terlaris bulan ini (harga jual)', top(prod).map(([id, v]) => tr(txt(itemOf(id)?.name), rp(v))), 'Belum ada penjualan.'), panel('Pelanggan terbesar bulan ini (harga jual)', top(cust).map(([c, v]) => tr(txt(c), rp(v))), 'Belum ada penjualan.'),
      panel('Pesanan perlu diproses', so.slice(0, 6).map(o => tr(txt(o.ref), txt(partyName(o)))), 'Semua pesanan selesai.'), panel('Tagihan perlu diikuti', dueSoon('piutang', 7).slice(0, 6).map(debtRow), 'Tidak ada tagihan mendesak.'),
      panel('Kinerja tenaga penjual', state.salespeople.slice(0, 6).map(s => { const v = salesBy(s.id, ym); return tr(txt(s.name), s.target ? pct(v / s.target * 100) + ' dari target' : '—', rp(v)); }), 'Isi tenaga penjual di ERP.'),
      panel('Tindak lanjut pelanggan', followUp.slice(0, 6).map(c => tr(txt(custOf(c.customerId)?.name), fmtDate(c.next), txt(c.channel))), 'Tidak ada tindak lanjut jatuh tempo.')]});
}

// Dasbor gudang: hitungan opname, peringatan, dan KPI (isi sama dengan sebelumnya)
Object.assign(DLG, {
  whCounts(now) {
    const lastCount = new Map(); let counted = 0, match = 0, shrink = 0;
    for (const a of state.adjusts) for (const l of a.lines) {
      if ((lastCount.get(l.itemId) || '') < a.date) lastCount.set(l.itemId, a.date);
      if (a.date >= days(now, -90)) { counted++; if (!l.diff) match++; }
    }
    for (const a of state.adjusts) if (a.date.startsWith(now.slice(0, 4))) shrink += Math.min(0, M().stock.adj.get(a.id) || 0);
    return {lastCount, counted, match, shrink};
  },
  whAlerts({out, low, uncounted, draft, expired, soon}) {
    return [
      ...(out.length ? [['bad', `${out.length} barang habis: ${out.slice(0, 4).map(i => txt(i.name)).join(', ')}.`]] : []),
      ...(low.length ? [['warn', `${low.length} barang di bawah batas minimum: ${low.slice(0, 4).map(i => txt(i.name)).join(', ')}. Ajukan pembelian.`]] : []),
      ...(uncounted.length ? [['warn', `${uncounted.length} barang belum diopname 30 hari terakhir.`]] : []),
      ...(draft.length ? [['warn', `${draft.length} permintaan/PO menunggu persetujuan.`]] : []),
      ...(expired.length ? [['bad', `${expired.length} batch sudah kedaluwarsa.`]] : []),
      ...(soon.length ? [['warn', `${soon.length} batch kedaluwarsa dalam 60 hari.`]] : []),
    ];
  },
  whKpis({value, goods, out, low, counted, match, covered, shrink, turn}) {
    return [['Nilai persediaan', rp(value), '', `${goods.length} jenis barang`], ['Stok habis / menipis', `${out.length} / ${low.length}`, out.length ? 'out' : ''], ['Akurasi opname', counted ? pct(match / counted * 100) : '—', '', counted ? `${match} dari ${counted} hitungan cocok, 90 hari` : 'Belum ada opname'],
      ['Cakupan opname', goods.length ? pct(covered / goods.length * 100) : '—', '', `${covered} dari ${goods.length} barang, 30 hari`], ['Selisih opname tahun ini', rp(-shrink), shrink ? 'out' : '', 'Nilai kekurangan barang'], ['Perputaran stok', turn ? num1(turn) + '×' : '—', '', turn ? `Sekitar ${Math.round(365 / turn)} hari tersimpan` : 'HPP 12 bulan ÷ nilai stok']];
  },
});
function warehouseDash() {
  const now = today(), st = M().stock.stock, goods = state.items.filter(i => i.kind === 'barang');
  const status = i => { const q = st.get(i.id)?.qty || 0; return q <= 0 ? 0 : i.minQty && q <= i.minQty ? 1 : 2; };
  const out = goods.filter(i => status(i) === 0), low = goods.filter(i => status(i) === 1);
  // Opname: akurasi = barang yang cocok dibanding barang yang dihitung; cakupan = barang yang dihitung 30 hari terakhir
  const {lastCount, counted, match, shrink} = DLG.whCounts(now);
  const covered = goods.filter(i => (lastCount.get(i.id) || '') >= days(now, -30)).length, uncounted = goods.filter(i => (lastCount.get(i.id) || '') < days(now, -30));
  const yearAgo = days(now, -365), cost = salesIn(yearAgo, now).hpp, value = stockValue(), turn = value > 0 ? cost / value : 0;
  const lastSale = new Map(); state.trades.forEach(t => { if (t.kind === 'sale') t.lines.forEach(l => { if ((lastSale.get(l.itemId) || '') < t.date) lastSale.set(l.itemId, t.date); }); });
  const dead = goods.filter(i => (st.get(i.id)?.qty || 0) > 0 && (lastSale.get(i.id) || '') < days(now, -90));
  const po = openOrders('po'), draft = state.orders.filter(o => ['pr', 'po'].includes(o.kind) && o.status === 'draft');
  const expired = state.batches.filter(b => b.exp && b.exp < now), soon = state.batches.filter(b => b.exp && b.exp >= now && b.exp <= days(now, 60));
  const label = st_ => [() => pill('Habis', 'out'), () => pill('Menipis', 'warn'), () => pill('Aman', 'in')][st_](); // simpul baru per baris
  const stockRows = goods.slice().sort((a, b) => status(a) - status(b) || a.name.localeCompare(b.name)).slice(0, 8).map(i => tr(txt(i.name), `${fmtQty(st.get(i.id)?.qty || 0)} ${txt(i.unit)}`, label(status(i))));
  const alerts = DLG.whAlerts({out, low, uncounted, draft, expired, soon});
  const moved = dir => last6().map(ym => { let q = 0; for (const t of state.trades) if (t.date.startsWith(ym) && t.kind === dir) for (const l of t.lines) if (itemOf(l.itemId)?.kind === 'barang') q += l.qty; return q; });
  return dashPage({title: 'Dasbor Gudang', sub: 'Ketersediaan stok, ketepatan stok opname, dan barang masuk.', alerts,
    kpis: DLG.whKpis({value, goods, out, low, counted, match, covered, shrink, turn}),
    chart: trend('Barang masuk dan keluar 6 bulan', [{name: 'Masuk', vals: moved('purchase')}, {name: 'Keluar', vals: moved('sale')}], fmtQty),
    side: panel('Stok barang', stockRows, 'Belum ada barang.'),
    panels: [panel('Riwayat stok opname', sorted(state.adjusts).slice(0, 6).map(a => tr(fmtDate(a.date), `${a.lines.length} barang, ${a.lines.filter(l => l.diff).length} selisih`, rp(M().stock.adj.get(a.id) || 0))), 'Belum ada stok opname.'),
      panel('Jadwal opname berikutnya', uncounted.sort((a, b) => (lastCount.get(a.id) || '').localeCompare(lastCount.get(b.id) || '')).slice(0, 6).map(i => tr(txt(i.name), lastCount.has(i.id) ? 'Terakhir ' + fmtDate(lastCount.get(i.id)) : 'Belum pernah')), 'Semua barang sudah dihitung 30 hari terakhir.'),
      panel('Stok lambat bergerak', dead.slice(0, 6).map(i => tr(txt(i.name), `${fmtQty(st.get(i.id).qty)} ${txt(i.unit)}`, lastSale.has(i.id) ? fmtDate(lastSale.get(i.id)) : 'Belum terjual')), 'Tidak ada barang tanpa penjualan 90 hari.'),
      panel('Barang akan datang', po.slice(0, 6).map(o => tr(txt(o.ref), txt(partyName(o)))), 'Tidak ada PO terbuka.'),
      panel('Saran pesan ulang', reorderList().slice(0, 6).map(r => tr(txt(r.i.name), `tersedia ${fmtQty(r.have)}, titik ${fmtQty(r.point)}`, `pesan ${fmtQty(r.qty)}`)), 'Stok masih di atas titik pesan ulang.'),
      panel('Segera kedaluwarsa', [...expired, ...soon].slice(0, 6).map(b => tr(txt(itemOf(b.itemId)?.name), txt(b.batch), fmtDate(b.exp))), 'Tidak ada batch mendekati kedaluwarsa.')]});
}

// Peringatan dasbor SDM: gaji bulan lalu, upah di bawah batas, kontrak/dokumen berakhir, cuti menunggu, absensi hari ini
function hrAlerts({paid, act, prev, under, ending, wait, todayAtt, umpMissing, docs}) {
  return [
    ...(!paid && act.length ? [['bad', `Gaji ${ymLabel(prev)} belum diproses.`]] : []),
    ...(under.length ? [['bad', `${under.length} karyawan bergaji di bawah batas yang diatur.`]] : []),
    ...(ending.length ? [['warn', `${ending.length} kontrak berakhir dalam 30 hari.`]] : []),
    ...(wait.length ? [['warn', `${wait.length} pengajuan cuti menunggu persetujuan.`]] : []),
    ...(act.length > todayAtt.length ? [['warn', `Absensi hari ini belum diisi untuk ${act.length - todayAtt.length} karyawan.`]] : []),
    ...(umpMissing ? [['warn', 'Isi nilai UMP/UMK di Karyawan → Aturan.']] : []),
    ...(docs.length ? [['warn', `${docs.length} dokumen karyawan berakhir dalam 30 hari.`]] : []),
  ];
}
function hrDash() {
  const now = today(), ym = now.slice(0, 7), prev = addMonths(ym, -1), act = state.employees.filter(e => empActive(e, ym)), hr = state.hr;
  const monthAtt = state.attendance.filter(a => a.date.startsWith(ym)), hadir = monthAtt.filter(a => a.status === 'hadir').length, absent = monthAtt.filter(a => ['alpa', 'sakit', 'izin'].includes(a.status)).length;
  const todayAtt = state.attendance.filter(a => a.date === now), wait = state.leaves.filter(l => l.status === 'draft');
  const ending = act.filter(e => e.status === 'pkwt' && e.endDate && daysBetween(now, e.endDate) <= 30).sort((a, b) => a.endDate.localeCompare(b.endDate));
  const exits = state.employees.filter(e => e.exitDate && e.exitDate >= days(now, -365) && e.exitDate <= now).length, turnover = act.length + exits ? exits / (act.length + exits / 2) * 100 : 0;
  const cost = x => state.payrolls.filter(p => p.period === x).reduce((s, p) => { const t = paySum(p); return s + t.net + t.pph + t.ee + t.deduct + t.co; }, 0);
  const paid = state.payrolls.some(p => p.period === prev), under = act.filter(e => belowMin(e) || belowFloor(e));
  const docs = state.empdocs.filter(x => x.exp && x.exp <= days(now, 30)), shiftNow = state.shifts.filter(s => s.date === now);
  const lastScore = act.map(e => [e, sorted(state.reviews.filter(r => r.empId === e.id))[0]]).filter(x => x[1]);
  const alerts = hrAlerts({paid, act, prev, under, ending, wait, todayAtt, umpMissing: !hr.ump && act.length, docs});
  const n = f => act.filter(f).length;
  return dashPage({title: 'Dasbor SDM', sub: 'Tenaga kerja, kehadiran, kontrak, dan biaya gaji.', alerts,
    kpis: [['Karyawan aktif', String(act.length), '', `${n(e => e.status === 'pkwtt')} tetap · ${n(e => e.status === 'pkwt')} kontrak · ${n(e => e.status === 'harian')} harian`], ['Tingkat kehadiran', monthAtt.length ? pct(hadir / monthAtt.length * 100) : '—', '', 'Bulan ini, dari absensi terisi'],
      ['Tingkat absen', monthAtt.length ? pct(absent / monthAtt.length * 100) : '—', absent ? 'out' : '', 'Sakit, izin, tanpa keterangan'], ['Turnover 12 bulan', pct(turnover), '', `${exits} karyawan keluar`], [`Biaya gaji ${MONTHS[+prev.slice(5) - 1]}`, rp(cost(prev)), '', 'Termasuk BPJS perusahaan'], ['Kontrak berakhir', String(ending.length), ending.length ? 'out' : '', 'Dalam 30 hari']],
    chart: trend('Biaya gaji 6 bulan', [{name: 'Biaya gaji', vals: last6().map(cost)}]),
    side: panel('Komposisi karyawan', meterRows([['Tetap (PKWTT)', n(e => e.status === 'pkwtt')], ['Kontrak (PKWT)', n(e => e.status === 'pkwt')], ['Harian lepas', n(e => e.status === 'harian')], ['Laki-laki', n(e => e.gender === 'L')], ['Perempuan', n(e => e.gender === 'P')]], String), 'Belum ada karyawan.'),
    panels: [panel('Pengajuan cuti', wait.slice(0, 6).map(l => tr(txt(empOf(l.empId)?.name), `${fmtDate(l.date)} · ${l.days} hari`)), 'Tidak ada pengajuan.'),
      panel('Kontrak akan berakhir', ending.slice(0, 6).map(e => tr(txt(e.name), fmtDate(e.endDate), `${daysBetween(now, e.endDate)} hari`)), 'Tidak ada kontrak yang segera berakhir.'),
      panel('Tidak masuk hari ini', todayAtt.filter(a => a.status !== 'hadir').slice(0, 6).map(a => tr(txt(empOf(a.empId)?.name), ATT_STATUS[a.status])), 'Belum ada catatan.'),
      panel('Jadwal hari ini', shiftNow.slice(0, 8).map(s => tr(txt(empOf(s.empId)?.name), SHIFTS[s.shift])), 'Belum ada jadwal shift.'),
      panel('Dokumen akan berakhir', docs.slice(0, 6).map(x => tr(txt(empOf(x.empId)?.name), DOC_TYPES[x.type], fmtDate(x.exp))), 'Tidak ada dokumen yang segera berakhir.'),
      panel('Penilaian terakhir', lastScore.slice(0, 6).map(([e, r]) => tr(txt(e.name), fmtDate(r.date), r.score + '/5')), 'Belum ada penilaian kinerja.')]});
}

// Kas masuk dan keluar per bulan, serta daya tahan kas dari rata-rata pengeluaran 3 bulan terakhir
const cashOf = (ym, type) => state.tx.reduce((s, t) => t.type === type && t.date.startsWith(ym) ? s + t.amount : s, 0);
const runway = () => { const ym = today().slice(0, 7), out = [1, 2, 3].reduce((s, i) => s + cashOf(addMonths(ym, -i), 'out'), 0) / 3; return out > 0 ? totalBalance() / out : 0; };
const expenses = () => lrData(today().slice(0, 4) + '-01-01', today().slice(0, 4) + '-12-31').opex.slice().sort((a, b) => b.v - a.v).slice(0, 5).map(r => tr(r.mk(), rp(r.v)));
const balances = () => [...state.accounts.map(a => tr(accLabelEl(a), rp(balance(a.id)))), tr(B('Total'), B(rp(totalBalance())))];
function financeDash() {
  const now = today(), ym = now.slice(0, 7), ar = debtTotals('piutang'), ap = debtTotals('utang');
  const tax = [ACC_PPH21, ACC_BPJS, ACC_PPN, ACC_PPN_WAPU, ACC_PPH_POT].reduce((s, a) => s + Math.max(0, journalBal(a)), 0);
  const curA = totalBalance() + ar.open + stockValue(), curL = ap.open + tax, rv = runway(), rev90 = salesIn(days(now, -90), now).gross;
  const buy90 = state.trades.filter(t => t.kind === 'purchase' && t.date >= days(now, -90)).reduce((s, t) => s + tradeTotal(t), 0), inM = cashOf(ym, 'in'), outM = cashOf(ym, 'out');
  return dashPage({title: 'Dasbor Keuangan', sub: 'Likuiditas, tagihan, dan kewajiban pajak.', alerts: [...integrityIssues(), ...obligations().filter(o => o[0] !== 'ok')],
    kpis: [['Kas & bank', rp(totalBalance()), '', `Daya tahan ${rv ? num1(rv) + ' bulan' : '—'}`], ['Arus kas bulan ini', rp(inM - outM), inM - outM >= 0 ? 'in' : 'out', `Masuk ${shortRp(inM)} · keluar ${shortRp(outM)}`], ['Rasio lancar', curL ? num1(curA / curL) + '×' : '—', '', 'Aset lancar ÷ utang lancar'],
      ['Umur piutang', rev90 > 0 ? Math.round(ar.open / (rev90 / 90)) + ' hari' : '—', '', `Piutang ${rp(ar.open)}`], ['Umur utang', buy90 > 0 ? Math.round(ap.open / (buy90 / 90)) + ' hari' : '—', '', `Utang ${rp(ap.open)}`], ['Pajak & BPJS belum disetor', rp(tax), tax ? 'out' : '']],
    chart: trend('Kas masuk dan keluar 6 bulan', [{name: 'Masuk', vals: last6().map(x => cashOf(x, 'in'))}, {name: 'Keluar', vals: last6().map(x => cashOf(x, 'out'))}]),
    side: panel('Saldo per akun', balances(), 'Belum ada akun.'),
    panels: [panel('Umur piutang', meterRows(aging('piutang')), ''), panel('Umur utang', meterRows(aging('utang')), ''), panel('Beban terbesar tahun ini', expenses(), 'Belum ada beban.'), panel('Utang jatuh tempo 7 hari', dueSoon('utang', 7).slice(0, 6).map(debtRow), 'Tidak ada utang mendesak.'),
      panel('Kalender pajak', taxCalendar().map(([n, d, v]) => tr(txt(n), fmtDate(d), v ? rp(v) : '')), ''),
      panel('Rekonsiliasi terakhir', sorted(state.recons).slice(0, 4).map(r => tr(txt(accName(r.accountId)), fmtDate(r.date), r.diff ? pill('Selisih ' + rp(r.diff), 'out') : pill('Cocok', 'in'))), 'Belum ada rekonsiliasi bank.')]});
}
// Pemeriksaan kesehatan data: tanpa kode server, dua pengguna bersamaan bisa menghasilkan nomor ganda atau stok minus
function integrityIssues() {
  const out = [], seen = new Set(), dup = new Set();
  if (bucketStray) out.push(['bad', `${bucketStray} catatan di server diabaikan karena tanggalnya tidak sesuai dengan bulan penyimpanannya. Ini bisa berarti ada pengubahan di luar aplikasi; periksa Log aktivitas.`]);
  for (const t of state.trades) { if (seen.has(t.ref)) dup.add(t.ref); seen.add(t.ref); }
  if (dup.size) out.push(['bad', `No. bukti ganda di Jual/Beli: ${[...dup].slice(0, 4).map(esc).join(', ')}. Periksa dan ubah salah satunya.`]);
  const neg = [...M().stock.stock].filter(([, s]) => s.qty < 0).map(([id]) => itemOf(id)?.name);
  if (neg.length) out.push(['bad', `Stok minus: ${neg.slice(0, 4).map(esc).join(', ')}. Periksa penjualan yang terinput bersamaan, lalu lakukan stok opname.`]);
  const diff = neracaData('2100-12-31').diff;
  if (diff) out.push(['bad', `Neraca tidak seimbang sebesar ${rp(diff)}. Periksa kode akun kategori.`]);
  const linked = new Set([...state.tx.map(t => t.tradeId), ...state.debts.map(d => d.tradeId)]), lost = state.trades.filter(t => !linked.has(t.id));
  if (lost.length) out.push(['bad', `${lost.length} jual/beli tidak punya catatan kas atau piutang/utang: ${lost.slice(0, 3).map(t => txt(t.ref)).join(', ')}.`]);
  return out;
}
// Panel pimpinan: target pendapatan setahun dan perbandingan dengan periode sama tahun lalu
function targetRows(y, target, L, ytd, lastYtd) {
  return [tr('Target pendapatan ' + y, target ? rp(target) : 'Belum diisi'), tr('Tercapai', target ? pct(L.ti / target * 100) : '—'), tr('Pendapatan sampai hari ini', rp(ytd.ti)),
    tr('Periode sama tahun lalu', rp(lastYtd.ti)), tr('Perubahan', lastYtd.ti ? pct((ytd.ti - lastYtd.ti) / lastYtd.ti * 100) : '—')];
}
function ownerDash() {
  const now = today(), ym = now.slice(0, 7), y = now.slice(0, 4), m = salesIn(ym + '-01', now), p = salesIn(addMonths(ym, -1) + '-01', sameDayPrev()), L = lrData(y + '-01-01', y + '-12-31'), ar = debtTotals('piutang'), rv = runway();
  const waitPO = state.orders.filter(o => o.status === 'draft' && ORDER_KINDS[o.kind].approval), waitLv = state.leaves.filter(l => l.status === 'draft');
  const decide = [...waitPO.slice(0, 5).map(o => tr(txt(o.ref), txt(ORDER_KINDS[o.kind].label))), ...waitLv.slice(0, 5).map(l => tr(txt(empOf(l.empId)?.name), `Cuti ${l.days} hari`))];
  const lrMonth = last6().map(x => lrData(x + '-01', lastDayOf(x))), target = targetYear(), ly = String(+y - 1);
  const ytd = lrData(y + '-01-01', now), lastYtd = lrData(ly + '-01-01', ly + now.slice(4));
  const act = state.employees.filter(e => empActive(e, ym)).length;
  return dashPage({title: company?.role === 'viewer' && !company.lihat ? 'Ringkasan Perusahaan' : 'Dasbor Pimpinan', sub: 'Kinerja, likuiditas, dan hal yang menunggu keputusan.', alerts: [...integrityIssues(), ...obligations().filter(o => o[0] !== 'ok')],
    kpis: [[`Penjualan ${MONTHS[+ym.slice(5) - 1]}`, rp(m.rev), '', delta(m.rev, p.rev)], ['Margin kotor', m.rev ? pct((m.rev - m.hpp) / m.rev * 100) : '—', '', `Laba kotor ${rp(m.rev - m.hpp)}`], [`Laba bersih ${y}`, rp(L.net), L.net >= 0 ? 'in' : 'out', L.ti ? 'Margin ' + pct(L.net / L.ti * 100) : ''],
      ['Kas & bank', rp(totalBalance()), '', `Daya tahan ${rv ? num1(rv) + ' bulan' : '—'}`], ['Piutang lewat tempo', rp(ar.overdue), ar.overdue ? 'out' : '', `${ar.no} tagihan`], ['Menunggu keputusan', String(waitPO.length + waitLv.length), waitPO.length + waitLv.length ? 'out' : '', `${act} karyawan aktif`]],
    chart: trend('Pendapatan dan beban 6 bulan', [{name: 'Pendapatan', vals: lrMonth.map(l => l.ti)}, {name: 'Beban', vals: lrMonth.map(l => l.to)}]),
    side: panel('Menunggu keputusan', decide, 'Tidak ada yang menunggu persetujuan.'),
    panels: [panel('Target dan tahun lalu', targetRows(y, target, L, ytd, lastYtd), ''),
      panel('Proyeksi kas 3 bulan', cashForecast().map(([m, v]) => tr(m, rp(v))), ''), panel('Saldo per akun', balances(), 'Belum ada akun.'), panel('Beban terbesar tahun ini', expenses(), 'Belum ada beban.'), panel('Umur piutang', meterRows(aging('piutang')), '')]});
}
// Akun pimpinan melihat semua dasbor dalam satu halaman, dipisah per bagian dan bisa dilompati lewat menu di atas
const DASH_PARTS = [['Pimpinan', ownerDash], ['Keuangan', financeDash], ['Penjualan', salesDash], ['Gudang', warehouseDash], ['SDM', hrDash], ['Log aktivitas', logDash]];

/* Log aktivitas: seluruh jejak audit yang tersimpan di server, bisa disaring per akun. Hanya tampil di akun pimpinan.
   Rule server membuat catatan ini tidak bisa diubah atau dihapus. */
const LOG_PAGE = 100, LOG_ACTS = {tambah: ['Tambah', 'in'], ubah: ['Ubah', 'tr'], hapus: ['Hapus', 'out'], unggah: ['Unggah', 'tr'], tutup: ['Tutup buku', 'warn'], buka: ['Buka buku', 'out'], setuju: ['Setujui', 'in']};
const logAcc = a => { const m = a.u && logMembers?.find(x => x.uid === a.u); return m ? '@' + m.name : String(a.by || '').split('/')[0] || 'tidak dikenal'; };
const LOG_ENTS = {contacts: 'riwayat kontak', batches: 'batch', leaves: 'cuti', kasbons: 'kasbon', assets: 'aset', journals: 'jurnal', budgets: 'anggaran', centers: 'pusat biaya', warehouses: 'gudang', transfers: 'pindah stok', customers: 'pelanggan', salespeople: 'tenaga penjual', recurring: 'tagihan berulang', empdocs: 'dokumen karyawan', reviews: 'penilaian'};
const logEnt = e => LOG_ENTS[e] || e;
const logDevice = a => String(a.by || '').split('/')[1] || '';
const logF = {who: '', act: '', ent: '', from: '', to: '', q: '', limit: LOG_PAGE};
let logMembers = null, logMembersFor = '';
function logLoadMembers() {
  if (!company || logMembersFor === company.id) return;
  logMembersFor = company.id;
  Cloud.listMembers(company.id).then(m => { logMembers = m; if ($('logAccounts')) renderRoleDash(); }).catch(() => {});
}
function logRows() {
  const q = norm(logF.q);
  return state.audit.filter(a => (!logF.who || logAcc(a) === logF.who) && (!logF.act || a.act === logF.act) && (!logF.ent || a.ent === logF.ent) && inRange(a.ts.slice(0, 10), logF.from, logF.to)
    && (!q || norm(a.info).includes(q) || norm(a.ent).includes(q))).reverse();
}
const logTime = ts => { const d = new Date(ts); return Number.isNaN(+d) ? ts : d.toLocaleString('id-ID', {day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'}); };
function logAccounts() {
  const now = today(), since = days(now, -30), m = new Map();
  (logMembers || []).forEach(x => m.set('@' + x.name, {role: ROLES[x.role] || x.role, n: 0, day: 0, last: null}));
  for (const a of state.audit) {
    const k = logAcc(a); if (!m.has(k)) m.set(k, {role: '—', n: 0, day: 0, last: null});
    const r = m.get(k), d = a.ts.slice(0, 10); if (d >= since) r.n++; if (d === now) r.day++; r.last = a;
  }
  return [...m.entries()].sort((a, b) => (b[1].last?.ts || '').localeCompare(a[1].last?.ts || ''));
}
function logRender() {
  const rows = logRows(), shown = rows.slice(0, logF.limit), acts = logAccounts();
  $('logAccounts').replaceChildren(el('table', {class: 'rtable'}, el('thead', null, el('tr', null, el('th', null, 'Akun'), el('th', null, 'Peran'), el('th', {class: 'num'}, 'Hari ini'), el('th', {class: 'num'}, '30 hari'), el('th', null, 'Terakhir mengisi'), el('th', null, 'Kegiatan terakhir'))),
    el('tbody', null, acts.length ? acts.map(([k, r]) => el('tr', null, el('td', {'data-label': 'Akun'}, el('b', null, k)), el('td', {'data-label': 'Peran'}, r.role), el('td', {'data-label': 'Hari ini', class: 'num'}, r.day), el('td', {'data-label': '30 hari', class: 'num'}, r.n),
      el('td', {'data-label': 'Terakhir mengisi'}, r.last ? logTime(r.last.ts) : 'Belum ada'), el('td', {'data-label': 'Kegiatan terakhir'}, r.last ? `${r.last.act} ${logEnt(r.last.ent)}` : '—'))) : emptyRow(6, 'Belum ada aktivitas.'))));
  $('logCount').textContent = `${rows.length.toLocaleString('id-ID')} catatan cocok dari ${state.audit.length.toLocaleString('id-ID')}`;
  const body = document.createDocumentFragment(); // catatan audit bisa ribuan: dirakit di luar dokumen, dipasang sekali
  for (const a of shown) { const b = LOG_ACTS[a.act] || [a.act, 'warn']; body.append(el('tr', null, el('td', {'data-label': 'Waktu', style: 'white-space:nowrap'}, logTime(a.ts)), el('td', {'data-label': 'Akun'}, el('b', null, logAcc(a))), el('td', {'data-label': 'Aksi'}, el('span', {class: 'badge ' + b[1]}, b[0])),
    el('td', {'data-label': 'Data'}, logEnt(a.ent)), el('td', {'data-label': 'Rincian', class: 'log-info'}, a.info), el('td', {'data-label': 'Perangkat', class: 'muted'}, logDevice(a)))); }
  $('logBody').replaceChildren(shown.length ? body : emptyRow(6, 'Tidak ada catatan yang cocok.'));
  $('logMore').hidden = rows.length <= shown.length;
}
function logDash() {
  const now = today(), wk = days(now, -7), todays = state.audit.filter(a => a.ts.startsWith(now)), week = state.audit.filter(a => a.ts.slice(0, 10) >= wk);
  const opt = (vals, cur, label) => [el('option', {value: ''}, label), ...vals.map(([v, t]) => el('option', {value: v, selected: v === cur}, t))];
  const uniq = f => [...new Set(state.audit.map(f))].sort();
  queueMicrotask(() => { if ($('logBody')) { logRender(); logLoadMembers(); } });
  const pilih = (k, label, vals, all) => el('label', {class: 'f'}, label, el('select', {'data-log': k}, opt(vals, logF[k], all)));
  return frag(el('div', {class: 'dash-head'}, el('div', null, el('h2', null, 'Log Aktivitas Server'), el('p', {class: 'muted'}, 'Riwayat input semua akun. Catatan tersimpan di server dan tidak bisa diubah atau dihapus.'))),
    el('div', {class: 'grid cards'}, [['Aktivitas hari ini', todays.length.toLocaleString('id-ID'), '', `${new Set(todays.map(logAcc)).size} akun aktif`], ['Aktivitas 7 hari', week.length.toLocaleString('id-ID'), '', `${new Set(week.map(logAcc)).size} akun aktif`], ['Perubahan dan hapus 7 hari', String(week.filter(a => ['ubah', 'hapus', 'buka'].includes(a.act)).length), '', 'Perlu dicermati'], ['Total catatan', state.audit.length.toLocaleString('id-ID'), '', state.audit[0] ? 'Sejak ' + fmtDate(state.audit[0].ts.slice(0, 10)) : '']].map(statCardEl)),
    el('div', {class: 'card', style: 'margin-top:16px'}, el('h3', null, 'Ringkasan per akun'), el('div', {class: 'table-wrap', id: 'logAccounts'})),
    el('div', {class: 'card', style: 'margin-top:16px'}, el('h3', null, 'Riwayat input'),
      el('div', {class: 'toolbar', id: 'logFilter'},
        pilih('who', 'Akun', uniq(logAcc).map(v => [v, v]), 'Semua akun'),
        pilih('act', 'Aksi', uniq(a => a.act).map(v => [v, LOG_ACTS[v]?.[0] || v]), 'Semua aksi'),
        pilih('ent', 'Data', uniq(a => a.ent).map(v => [v, logEnt(v)]), 'Semua data'),
        el('label', {class: 'f'}, 'Dari', el('input', {type: 'date', 'data-log': 'from', value: logF.from})),
        el('label', {class: 'f'}, 'Sampai', el('input', {type: 'date', 'data-log': 'to', value: logF.to})),
        el('label', {class: 'f', style: 'flex:1;min-width:160px'}, 'Cari', el('input', {type: 'search', 'data-log': 'q', value: logF.q, placeholder: 'No. bukti, nama, nilai'}))),
      el('p', {class: 'muted', id: 'logCount', style: 'font-size:12px;margin:0 0 8px'}),
      el('div', {class: 'table-wrap'}, el('table', {class: 'rtable'}, el('thead', null, el('tr', null, ['Waktu', 'Akun', 'Aksi', 'Data', 'Rincian', 'Perangkat'].map(h => el('th', null, h)))), el('tbody', {id: 'logBody'}))),
      el('div', {style: 'text-align:center;margin-top:10px'}, el('button', {type: 'button', class: 'btn sm', id: 'logMore', 'data-act': 'logMore', hidden: true}, 'Tampilkan lebih banyak'))));
}
document.addEventListener('input', e => { const k = e.target.dataset?.log; if (!k) return; logF[k] = e.target.value; logF.limit = LOG_PAGE; logRender(); });
function allDash() {
  return frag(el('p', {class: 'muted', style: 'margin:0'}, `Halaman ini memuat ${DASH_PARTS.length} dasbor. Pilih bagian atau gulir ke bawah.`),
    el('nav', {class: 'dash-jump', 'aria-label': 'Bagian dasbor'}, DASH_PARTS.map(([name], i) => el('button', {type: 'button', class: 'btn sm', 'data-act': 'dJump', 'data-id': i}, name))),
    DASH_PARTS.map(([name, fn], i) => { try { return el('section', {class: 'dash-sec', id: 'dash-' + i}, fn()); } catch (e) { return el('section', {class: 'dash-sec', id: 'dash-' + i}, el('div', {class: 'notice'}, `Dasbor ${name} gagal dimuat: ${e?.message ?? ''}`)); } }));
}
function renderRoleDash() {
  const role = company?.role || 'owner';
  $('financeDash').hidden = true;
  $('roleDash').replaceChildren(role === 'owner' ? allDash() : ({sales: salesDash, warehouse: warehouseDash, hr: hrDash, finance: financeDash}[role] || ownerDash)(),
    el('p', {class: 'muted', style: 'font-size:11px;text-align:center;margin-top:20px'}, `Versi ${APP_VERSION} · peran ${ROLES[role] ?? ''}`));
  const jump = $('roleDash').querySelector('.dash-jump');
  if (jump) jump.style.top = document.querySelector('header').offsetHeight + 'px'; // tetap terlihat di bawah kepala halaman
  return true;
}
Object.assign(ACTIONS, {dJump: i => $('dash-' + i)?.scrollIntoView({block: 'start'}), logMore: () => { logF.limit += LOG_PAGE; logRender(); }});

/* ---------- Pelengkap tiap bidang ---------- */
const SHIFTS = {pagi: 'Pagi', siang: 'Siang', malam: 'Malam', libur: 'Libur'};
const DOC_TYPES = {kontrak: 'Perjanjian kerja', ktp: 'KTP', sertifikat: 'Sertifikat', sim: 'SIM', lain: 'Lainnya'};
const opt = o => Object.entries(o).map(([id, name]) => ({id, name}));
Object.assign(ERP_TABS, {contacts: ['Riwayat kontak', ['sales']], salespeople: ['Tenaga penjual', []], batches: ['Batch', ['warehouse']], recurring: ['Berulang', []], recon: ['Rekonsiliasi', []]});
Object.assign(FORMS, {
  contacts: {col: 'contacts', title: 'Riwayat kontak', dated: true, fields: [{k: 'customerId', label: 'Pelanggan', type: 'select', opts: () => state.customers}, date_('date', 'Tanggal'), text('channel', 'Cara (telepon, kunjungan, WA)'), {k: 'next', label: 'Tindak lanjut berikutnya', type: 'date', opt: true}, {k: 'note', label: 'Catatan', type: 'area'}]},
  salespeople: {col: 'salespeople', title: 'Tenaga penjual', fields: [text('name', 'Nama', true), money('target', 'Target per bulan (Rp)'), {k: 'rate', label: 'Komisi (%)', type: 'qty'}], used: r => state.trades.some(t => t.salesId === r.id)},
  batches: {col: 'batches', title: 'Batch barang', fields: [{k: 'itemId', label: 'Barang', type: 'select', opts: () => state.items.filter(i => i.kind === 'barang')}, text('batch', 'No. batch', true), {k: 'exp', label: 'Kedaluwarsa', type: 'date', opt: true}, {k: 'qty', label: 'Jumlah', type: 'qty'}, {k: 'note', label: 'Keterangan', type: 'area'}]},
  recurring: {col: 'recurring', title: 'Tagihan berulang', fields: [text('name', 'Nama', true), {k: 'categoryId', label: 'Kategori', type: 'select', opts: () => state.categories.filter(c => c.type === 'out' && manualCat(c))}, {k: 'accountId', label: 'Dibayar dari akun', type: 'select', opts: () => state.accounts}, money('amount', 'Jumlah (Rp)'), {k: 'day', label: 'Tanggal jatuh tempo (1-28)', type: 'int'}, {k: 'active', label: 'Aktif', type: 'check'}],
    prep: d => d.amount > 0 && d.day >= 1 && d.day <= 28 ? '' : 'Isi jumlah dan tanggal 1 sampai 28'},
  empdocs: {col: 'empdocs', title: 'Dokumen karyawan', fields: [{k: 'empId', label: 'Karyawan', type: 'select', opts: () => state.employees}, {k: 'type', label: 'Jenis', type: 'select', opts: () => opt(DOC_TYPES)}, text('no', 'Nomor dokumen'), {k: 'exp', label: 'Berlaku sampai', type: 'date', opt: true}, {k: 'note', label: 'Keterangan', type: 'area'}]},
  reviews: {col: 'reviews', title: 'Penilaian kinerja', dated: true, fields: [{k: 'empId', label: 'Karyawan', type: 'select', opts: () => state.employees}, date_('date', 'Tanggal penilaian'), {k: 'score', label: 'Nilai (1-5)', type: 'int'}, {k: 'note', label: 'Catatan', type: 'area'}], prep: d => d.score >= 1 && d.score <= 5 ? '' : 'Nilai harus 1 sampai 5'},
});
// Data tambahan disimpan seperti data ERP lain
function sanitizeMore(d) {
  const num = v => Math.abs(cleanNum(v));
  return {
    salespeople: list(d.salespeople).map(s => ({id: cleanId(s?.id), name: cleanStr(s?.name, 120), target: num(s?.target), rate: cleanPct(s?.rate, 0)})).filter(s => s.id && s.name),
    contacts: list(d.contacts).map(c => ({id: cleanId(c?.id), created: cleanNum(c?.created), customerId: cleanId(c?.customerId), date: cleanDate(c?.date), channel: cleanStr(c?.channel, 60), next: cleanDate(c?.next), note: cleanStr(c?.note, 300)})).filter(c => c.id && c.date),
    batches: list(d.batches).map(b => ({id: cleanId(b?.id), itemId: cleanId(b?.itemId), batch: cleanStr(b?.batch, 40), exp: cleanDate(b?.exp), qty: cleanQty(b?.qty), note: cleanStr(b?.note, 300)})).filter(b => b.id && b.itemId),
    recurring: list(d.recurring).map(r => ({id: cleanId(r?.id), name: cleanStr(r?.name, 120), categoryId: cleanId(r?.categoryId), accountId: cleanId(r?.accountId), amount: num(r?.amount), day: Math.min(28, Math.max(1, num(r?.day))), active: r?.active !== false, lastYm: cleanStr(r?.lastYm, 7)})).filter(r => r.id && r.name),
    recons: list(d.recons).map(r => ({id: cleanId(r?.id), created: cleanNum(r?.created), date: cleanDate(r?.date), accountId: cleanId(r?.accountId), stmt: cleanNum(r?.stmt), book: cleanNum(r?.book), diff: cleanNum(r?.diff)})).filter(r => r.id && r.date),
    empdocs: list(d.empdocs).map(x => ({id: cleanId(x?.id), empId: cleanId(x?.empId), type: Object.hasOwn(DOC_TYPES, x?.type) ? x.type : 'lain', no: cleanStr(x?.no, 60), exp: cleanDate(x?.exp), note: cleanStr(x?.note, 300)})).filter(x => x.id && x.empId),
    reviews: list(d.reviews).map(x => ({id: cleanId(x?.id), created: cleanNum(x?.created), empId: cleanId(x?.empId), date: cleanDate(x?.date), score: Math.min(5, Math.max(1, num(x?.score))), note: cleanStr(x?.note, 300)})).filter(x => x.id && x.empId && x.date),
    shifts: list(d.shifts).map(x => ({id: cleanId(x?.id), empId: cleanId(x?.empId), date: cleanDate(x?.date), shift: Object.hasOwn(SHIFTS, x?.shift) ? x.shift : 'pagi'})).filter(x => x.id && x.empId && x.date),
  };
}

/* Tab ERP tambahan */
let reconAcc = '';
Object.assign(DLG, {
  reconBatas: 200, // baris yang ditampilkan
  reconAwal: new Map(), // id -> tanda Cocok sebelum diubah di tampilan ini, supaya baris yang baru dicentang tidak berpindah
  reconMulai() { DLG.reconBatas = 200; DLG.reconAwal.clear(); },
  // Yang belum cocok tampil dulu, lalu tanda lama yang perlu diperiksa ulang; urutan tanggal di dalam kelompok tetap
  reconUrut(rows) { const sisi = t => DLG.reconAwal.get(t.id) ?? DLG.reconSisi(t, reconAcc); return ['', 'l', 'c'].flatMap(s => rows.filter(t => sisi(t) === s)); },
  reconSisa: n => n > DLG.reconBatas && el('p', {class: 'muted', style: 'text-align:center'}, `Ditampilkan ${DLG.reconBatas} dari ${n} transaksi. `, el('button', {class: 'btn', 'data-act': 'moreRecon'}, `Tampilkan ${Math.min(200, n - DLG.reconBatas)} berikutnya`)),
  reconCentang(kotak) {
    const t = state.tx.find(x => x.id === kotak.dataset.clr); if (!t) return;
    if (!DLG.reconTulis(t, kotak.checked ? 'c' : '', kotak.checked ? 'Cocok' : 'Batal cocok')) kotak.checked = !!DLG.reconSisi(t, reconAcc);
  },
  // Tanda Cocok di rekening yang sedang dibuka; false bila bulannya sudah tutup buku
  reconTulis(t, v, kata) {
    if (isLocked(t.date)) { toast(`${ymLabel(t.date.slice(0, 7))} sudah tutup buku; tanda Cocok tidak bisa diubah. Pimpinan bisa membuka periode di Atur, kartu Tutup Buku & Jejak Audit.`); return false; }
    const versi = DLG.versi(state), sisi = DLG.reconSisi(t, reconAcc);
    if (!DLG.reconAwal.has(t.id)) DLG.reconAwal.set(t.id, sisi);
    DLG.reconSetel(t, reconAcc, v);
    log('ubah', 'rekonsiliasi', t.id, `${kata} di ${accName(reconAcc)} · ${txSummary(t)}`);
    save();
    if (DLG.versi(state) > versi) saving.then(() => alert('Tanda Cocok pada mutasi sekarang dicatat untuk tiap rekening. Muat ulang aplikasi ini di semua perangkat, termasuk milik anggota tim. Perangkat dengan versi lama bisa menghapus tanda per rekening.' + (company ? '' : REMOTE.v5().length ? ' Cadangan data sebelumnya bisa diunduh di Atur, kartu Backup & Pulihkan. Unduh sekarang bila diperlukan: cadangan itu dihapus saat Anda keluar dari akun, termasuk keluar otomatis setelah 1 jam.' : ' Cadangan otomatis tidak muat di perangkat ini; unduh backup di Atur.')));
    return true;
  },
  // Mutasi yang menurut jejak audit sudah dicocokkan di rekening ini tetapi tandanya tidak ada lagi (dihapus versi lama aplikasi)
  reconHilang(rows) {
    const cari = new Set(rows.filter(t => t.type === 'transfer' && !DLG.reconSisi(t, reconAcc)).map(t => t.id)), hilang = new Set(), nama = accName(reconAcc);
    for (const a of cari.size ? state.audit : []) {
      if (a.ent !== 'rekonsiliasi' || !cari.has(a.id)) continue;
      if (['Cocok', 'Sudah diperiksa'].some(k => a.info.startsWith(`${k} di ${nama} · `))) hilang.add(a.id);
      else if (a.info.startsWith(`Batal cocok di ${nama} · `) || (a.info.startsWith('Tanda Cocok gugur di ') && ` dan ${a.info.split(' karena ')[0].replace('Tanda Cocok gugur di ', '')} dan `.includes(` dan ${nama} dan `))) hilang.delete(a.id);
    }
    return hilang;
  },
  reconLencana(t, hilang) {
    if (DLG.reconSisi(t, reconAcc) === 'l') return [el('span', {class: 'badge warn', title: 'Dulu satu tanda berlaku untuk kedua rekening. Cocokkan dengan rekening koran rekening ini.'}, 'Tanda lama'), ' ', el('button', {class: 'btn sm', 'data-act': 'reconPeriksa', 'data-id': t.id}, 'Sudah diperiksa')];
    return hilang.has(t.id) ? el('span', {class: 'badge warn', title: 'Pernah dicocokkan di rekening ini, tetapi tandanya terhapus, biasanya oleh perangkat dengan versi lama. Periksa lagi.'}, 'Tanda hilang') : null;
  },
});
// Rekonsiliasi bank: transaksi yang sudah cocok dengan rekening koran, saldo cocok, dan riwayatnya
function reconView(go, table, td, h3) {
  reconAcc = state.accounts.some(a => a.id === reconAcc) ? reconAcc : state.accounts[0]?.id || '';
  const a = state.accounts.find(x => x.id === reconAcc), rows = sorted(state.tx.filter(t => effect(t, reconAcc) !== 0));
  const cocok = (a?.opening || 0) + rows.reduce((s, t) => s + (DLG.reconSisi(t, reconAcc) ? effect(t, reconAcc) : 0), 0), open_ = rows.filter(t => !DLG.reconSisi(t, reconAcc)), hilang = DLG.reconHilang(rows);
  return go(el('div', {class: 'toolbar'}, el('label', {class: 'f'}, 'Akun', el('select', {id: 'reconAcc'}, state.accounts.map(x => el('option', {value: x.id, selected: x.id === reconAcc}, x.name)))),
    el('label', {class: 'f'}, 'Saldo rekening koran (Rp)', el('input', {id: 'reconStmt', inputmode: 'numeric'})), el('button', {class: 'btn primary', 'data-act': 'saveRecon'}, 'Simpan rekonsiliasi')),
    el('div', {class: 'tsum', id: 'reconSum', 'data-book': cocok, 'data-lama': rows.filter(t => DLG.reconSisi(t, reconAcc) === 'l').length, style: 'margin-bottom:12px'}, 'Saldo buku yang sudah cocok ', el('b', null, rp(cocok)), ' · Saldo buku keseluruhan ', el('b', null, rp(balance(reconAcc))), ` · ${open_.length} transaksi belum dicocokkan`),
    table(['Cocok', 'Tanggal', 'No. bukti', 'Uraian', 'Jumlah'], DLG.reconUrut(rows).slice(0, DLG.reconBatas).map(t => el('tr', null, td('Cocok', el('input', {type: 'checkbox', 'data-clr': t.id, checked: !!DLG.reconSisi(t, reconAcc), 'aria-label': 'Cocok dengan rekening koran'})), td('Tanggal', fmtDate(t.date)), td('No. bukti', t.ref), td('Uraian', t.desc), td('Jumlah', rp(effect(t, reconAcc)), 'num'), el('td', {class: 'no-print'}, DLG.reconLencana(t, hilang)))), 'Belum ada transaksi di akun ini.'),
    DLG.reconSisa(rows.length) || '', h3('Riwayat rekonsiliasi'), table(['Tanggal', 'Akun', 'Rekening koran', 'Saldo cocok', 'Selisih'], sorted(state.recons).slice(0, 12).map(r => el('tr', null, td('Tanggal', fmtDate(r.date)), td('Akun', accName(r.accountId)), td('Rekening koran', rp(r.stmt), 'num'), td('Saldo cocok', rp(r.book), 'num'), td('Selisih', rp(r.diff), 'num ' + (r.diff ? 'out' : '')), el('td', {class: 'no-print'}))), 'Belum ada rekonsiliasi.'));
}
function renderErpMore(box, table, td, open, add, h3) {
  const go = (...nodes) => { box.replaceChildren(...nodes); return true; };
  if (erpTab === 'contacts') return go(add('+ Kontak', 'formNew'), table(['Tanggal', 'Pelanggan', 'Catatan', 'Tindak lanjut'], sorted(state.contacts).map(c => el('tr', null, td('Tanggal', fmtDate(c.date)), td('Pelanggan', custOf(c.customerId)?.name), td('Catatan', [c.channel, c.note].filter(Boolean).join(' · ')), td('Tindak lanjut', c.next ? fmtDate(c.next) : '—'), open('formEdit', c.id, 'Ubah'))), 'Belum ada riwayat kontak.'));
  if (erpTab === 'salespeople') { const ym = today().slice(0, 7); return go(add('+ Tenaga penjual', 'formNew'), table(['Nama', 'Target', 'Penjualan bulan ini', 'Komisi'], state.salespeople.map(s => { const v = salesBy(s.id, ym); return el('tr', null, td('Nama', el('b', null, s.name)), td('Target', rp(s.target), 'num'), td('Penjualan bulan ini', rp(v), 'num'), td('Komisi', rp(v * s.rate / 100), 'num'), open('formEdit', s.id, 'Ubah')); }), 'Belum ada tenaga penjual.')); }
  if (erpTab === 'batches') return go(add('+ Batch', 'formNew'), table(['Barang', 'No. batch', 'Kedaluwarsa', 'Jumlah'], state.batches.slice().sort((a, b) => (a.exp || '9').localeCompare(b.exp || '9')).map(b => el('tr', null, td('Barang', itemOf(b.itemId)?.name), td('No. batch', b.batch), td('Kedaluwarsa', b.exp ? fmtDate(b.exp) : '—', b.exp && b.exp < today() ? 'out' : ''), td('Jumlah', fmtQty(b.qty), 'num'), open('formEdit', b.id, 'Ubah'))), 'Belum ada batch. Keluarkan barang yang kedaluwarsanya paling dekat lebih dulu.'));
  if (erpTab === 'recurring') { const ym = today().slice(0, 7); return go(add('+ Tagihan berulang', 'formNew'), table(['Nama', 'Jatuh tempo', 'Jumlah', 'Bulan ini'], state.recurring.map(r => el('tr', null, td('Nama', [el('b', null, r.name), r.active ? null : [' ', el('span', {class: 'badge warn'}, 'Nonaktif')]]), td('Jatuh tempo', 'Tanggal ' + r.day), td('Jumlah', rp(r.amount), 'num'), td('Bulan ini', r.lastYm === ym ? el('span', {class: 'badge in'}, 'Tercatat') : el('button', {class: 'btn sm primary', 'data-act': 'postRecurring', 'data-id': r.id}, 'Catat')), open('formEdit', r.id, 'Ubah'))), 'Belum ada tagihan berulang.')); }
  if (erpTab === 'recon') return reconView(go, table, td, h3);
  if (erpTab === 'pr' && reorderList().length) { queueMicrotask(() => { const t = box.querySelector('.toolbar'); if (t) t.append(' ', el('button', {class: 'btn', 'data-act': 'prFromReorder'}, `Buat dari saran pesan ulang (${reorderList().length})`)); }); }
  return false;
}
document.addEventListener('change', e => {
  if (e.target.id === 'reconAcc') { reconAcc = e.target.value; DLG.reconMulai(); return renderErp(); }
  if (e.target.dataset?.clr) DLG.reconCentang(e.target);
});
document.addEventListener('input', e => { if (e.target.id !== 'reconStmt') return; const n = parseNum(e.target.value); e.target.value = n ? n.toLocaleString('id-ID') : ''; const sum = $('reconSum'), b = +sum.dataset.book, d = n - b; sum.querySelector('[data-selisih]')?.remove(); sum.append(el('span', {'data-selisih': ''}, ' · Selisih ', el('b', {class: d ? 'out' : 'in'}, rp(d)))); });

/* Penjualan: tenaga penjual, batas kredit, harga pelanggan */
const salesBy = (id, ym) => state.trades.reduce((s, t) => t.kind === 'sale' && t.salesId === id && t.date.startsWith(ym) ? s + DLG.ptrNet(t) : s, 0);
const custByName = name => state.customers.find(c => c.name === String(name).trim());
const custOpen = name => state.debts.reduce((s, d) => d.kind === 'piutang' && d.party === name ? s + Math.max(0, remainOf(d)) : s, 0);
const custPrice = (itemPrice, name) => Math.round(itemPrice * (1 - (custByName(name)?.disc || 0) / 100));
function creditProblem(d) {
  const c = custByName(d.party);
  if (d.kind !== 'sale' || d.pay !== 'credit' || !c?.limit) return '';
  const used = custOpen(c.name) - (editingTrade ? Math.max(0, remainOf(tradeDebt(editingTrade) || {amount: 0, id: ''})) : 0), total = used + tradePay(d);
  return total > c.limit ? `Melebihi batas kredit ${c.name}: ${rp(c.limit)} (piutang menjadi ${rp(total)})` : '';
}

/* Gudang: barcode dan saran pesan ulang */
const C39 = {0: 'nnnwwnwnn', 1: 'wnnwnnnnw', 2: 'nnwwnnnnw', 3: 'wnwwnnnnn', 4: 'nnnwwnnnw', 5: 'wnnwwnnnn', 6: 'nnwwwnnnn', 7: 'nnnwnnwnw', 8: 'wnnwnnwnn', 9: 'nnwwnnwnn', A: 'wnnnnwnnw', B: 'nnwnnwnnw', C: 'wnwnnwnnn', D: 'nnnnwwnnw', E: 'wnnnwwnnn', F: 'nnwnwwnnn', G: 'nnnnnwwnw', H: 'wnnnnwwnn', I: 'nnwnnwwnn', J: 'nnnnwwwnn', K: 'wnnnnnnww', L: 'nnwnnnnww', M: 'wnwnnnnwn', N: 'nnnnwnnww', O: 'wnnnwnnwn', P: 'nnwnwnnwn', Q: 'nnnnnnwww', R: 'wnnnnnwwn', S: 'nnwnnnwwn', T: 'nnnnwnwwn', U: 'wwnnnnnnw', V: 'nwwnnnnnw', W: 'wwwnnnnnn', X: 'nwnnwnnnw', Y: 'wwnnwnnnn', Z: 'nwwnwnnnn', '-': 'nwnnnnwnw', '.': 'wwnnnnwnn', ' ': 'nwwnnnwnn', '*': 'nwnnwnwnn'};
// Barcode Code 39 sebagai SVG yang dibangun lewat createElementNS (mdn/content: files/en-us/web/api/document/createelementns)
function barcodeSvg(code) {
  const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg');
  let x = 0;
  for (const ch of `*${code}*`) {
    [...(C39[ch] || C39['-'])].forEach((p, i) => { const w = p === 'w' ? 3 : 1; if (i % 2 === 0) { const r = document.createElementNS(NS, 'rect'); for (const [k, v] of [['x', x], ['y', 0], ['width', w], ['height', 50]]) r.setAttribute(k, String(v)); svg.append(r); } x += w; });
    x += 1;
  }
  for (const [k, v] of [['viewBox', `0 0 ${x} 50`], ['width', Math.min(320, x * 1.4)], ['height', 60], ['role', 'img'], ['aria-label', 'Barcode ' + code], ['style', 'background:#fff'], ['fill', '#000']]) svg.setAttribute(k, String(v));
  return svg;
}
function printLabel(id) {
  const i = itemOf(id); if (!i) return;
  if (!i.code) return toast('Isi kode barang dulu');
  $('printArea').replaceChildren(el('div', {style: 'padding:12px;color:#000;background:#fff'}, el('b', null, i.name), el('div', null, barcodeSvg(i.code.toUpperCase())), el('div', null, `${i.code} · ${rp(i.price)}`)));
  document.body.classList.add('print-voucher'); window.print();
}
function reorderList() {
  const st = M().stock.stock, since = days(today(), -90), sold = new Map();
  for (const t of state.trades) if (t.kind === 'sale' && t.date >= since) for (const l of t.lines) sold.set(l.itemId, (sold.get(l.itemId) || 0) + l.qty);
  const coming = new Map(); for (const o of openOrders('po')) for (const l of orderRemain(o)) coming.set(l.itemId, (coming.get(l.itemId) || 0) + l.qty);
  return state.items.filter(i => i.kind === 'barang').map(i => {
    const daily = (sold.get(i.id) || 0) / 90, lead = i.leadDays || 7, point = Math.ceil(daily * lead + i.minQty), have = (st.get(i.id)?.qty || 0) + (coming.get(i.id) || 0);
    return {i, point, have, qty: Math.max(Math.ceil(daily * 30), point - have)};
  }).filter(r => r.point > 0 && r.have <= r.point).sort((a, b) => a.have - b.have);
}

/* SDM: jadwal shift */
let shiftWeek = '';
function weekDates() {
  shiftWeek ||= today();
  const d = new Date(shiftWeek + 'T00:00:00'), mon = days(shiftWeek, -((d.getDay() + 6) % 7));
  return Array.from({length: 7}, (_, i) => days(mon, i));
}
function renderHrMore() {
  if (hrTab === 'doc') {
    $('docBody').replaceChildren(...(state.empdocs.length ? state.empdocs.slice().sort((a, b) => (a.exp || '9').localeCompare(b.exp || '9')).map(x => el('tr', null, el('td', {'data-label': 'Nama'}, el('b', null, empOf(x.empId)?.name)), el('td', {'data-label': 'Dokumen'}, `${DOC_TYPES[x.type]} ${x.no ?? ''}`),
      el('td', {'data-label': 'Berlaku s.d.', class: x.exp && x.exp < days(today(), 30) ? 'out' : ''}, x.exp ? fmtDate(x.exp) : 'Tanpa batas'), el('td', {'data-label': '', class: 'no-print num'}, el('button', {class: 'btn sm', 'data-act': 'openDoc', 'data-id': x.id}, 'Ubah'))))
      : [emptyRow(4, 'Belum ada dokumen.')]));
  } else if (hrTab === 'rev') {
    $('revBody').replaceChildren(...(state.reviews.length ? sorted(state.reviews).map(x => el('tr', null, el('td', {'data-label': 'Tanggal'}, fmtDate(x.date)), el('td', {'data-label': 'Nama'}, el('b', null, empOf(x.empId)?.name)), el('td', {'data-label': 'Nilai', class: 'num'}, `${x.score}/5`),
      el('td', {'data-label': 'Catatan'}, x.note), el('td', {'data-label': '', class: 'no-print num'}, el('button', {class: 'btn sm', 'data-act': 'openRev', 'data-id': x.id}, 'Ubah'))))
      : [emptyRow(5, 'Belum ada penilaian.')]));
  } else if (hrTab === 'shift') {
    const w = weekDates(); $('shiftDate').value = shiftWeek;
    $('shiftHead').replaceChildren(el('tr', null, el('th', null, 'Nama'), w.map(d => el('th', null, `${d.slice(8)}/${d.slice(5, 7)}`))));
    const act = state.employees.filter(e => empActive(e, today().slice(0, 7)));
    $('shiftBody').replaceChildren(...(act.length ? act.map(e => el('tr', null, el('td', null, el('b', null, e.name)), w.map(d => { const s = state.shifts.find(x => x.empId === e.id && x.date === d); return el('td', null, el('select', {'data-shift': e.id, 'data-date': d, 'aria-label': 'Shift ' + d}, el('option', {value: ''}, '—'), Object.entries(SHIFTS).map(([k, v]) => el('option', {value: k, selected: s?.shift === k}, v)))); })))
      : [el('tr', null, el('td', {class: 'empty'}, 'Belum ada karyawan aktif.'))]));
  }
}
$('shiftDate').oninput = () => { shiftWeek = cleanDate($('shiftDate').value) || today(); renderHrMore(); };
document.addEventListener('change', e => {
  const empId = e.target.dataset?.shift; if (!empId) return;
  const date = e.target.dataset.date, cur = state.shifts.find(x => x.empId === empId && x.date === date);
  if (!e.target.value) state.shifts = state.shifts.filter(x => x !== cur);
  else if (cur) cur.shift = e.target.value;
  else state.shifts.push({id: 'sh' + hash(empId + date) + shardOf(date), empId, date, shift: e.target.value});
  persist();
});
$('btnNewDoc').onclick = () => { if (!state.employees.length) return toast('Tambahkan data karyawan dulu'); openForm('empdocs'); };
$('btnNewRev').onclick = () => { if (!state.employees.length) return toast('Tambahkan data karyawan dulu'); openForm('reviews'); };

/* Pimpinan dan keuangan */
function cashForecast() {
  const ym = today().slice(0, 7), base = [1, 2, 3].reduce((s, i) => s + cashOf(addMonths(ym, -i), 'in') - cashOf(addMonths(ym, -i), 'out'), 0) / 3;
  const rec = state.recurring.filter(r => r.active).reduce((s, r) => s + r.amount, 0); let cash = totalBalance();
  return [1, 2, 3].map(i => {
    const m = addMonths(ym, i), inn = state.debts.reduce((s, d) => d.kind === 'piutang' && d.due?.startsWith(m) ? s + Math.max(0, remainOf(d)) : s, 0), out = state.debts.reduce((s, d) => d.kind === 'utang' && d.due?.startsWith(m) ? s + Math.max(0, remainOf(d)) : s, 0);
    cash += base + inn - out - (base ? 0 : rec);
    return [ymLabel(m), Math.round(cash)];
  });
}
function targetYear() {
  const y = today().slice(0, 4);
  return state.budgets.filter(b => b.year === y && ['4-101', '4-102'].includes(catOf(b.categoryId)?.code)).reduce((s, b) => s + b.amount, 0);
}
function taxCalendar() {
  const now = today(), ym = now.slice(0, 7), next = addMonths(ym, 1), day15 = now.slice(8) <= '15' ? ym + '-15' : next + '-15', endM = lastDayOf(ym), day20 = now.slice(8) <= '20' ? ym + '-20' : next + '-20';
  const rows = [['Setor PPh 21 dan PPh potput', day15, Math.max(0, journalBal(ACC_PPH21)) + Math.max(0, journalBal(ACC_PPH_POT))], ['Lapor SPT Masa PPh 21/26', day20, 0], ['Setor PPh final UMKM', day15, 0]];
  if (state.tax.pkp) rows.push(['Setor dan lapor SPT Masa PPN', endM, Math.max(0, journalBal(ACC_PPN))]);
  if (journalBal(ACC_BPJS) > 0) rows.push(['Bayar iuran BPJS', day15, journalBal(ACC_BPJS)]);
  return rows.sort((a, b) => a[1].localeCompare(b[1]));
}
function moreObligations() {
  const out = [], now = today(), ym = now.slice(0, 7), role = company?.role || 'owner';
  if (['owner', 'finance'].includes(role)) {
    const due = state.recurring.filter(r => r.active && r.lastYm !== ym && +now.slice(8) >= r.day - 3);
    if (due.length) out.push(['warn', `${due.length} tagihan berulang belum dicatat bulan ini: ${due.slice(0, 3).map(r => txt(r.name)).join(', ')}.`]);
  }
  return out;
}
Object.assign(ACTIONS, {
  printLabel,
  openDoc: id => openForm('empdocs', id), openRev: id => openForm('reviews', id),
  postRecurring: id => {
    const r = state.recurring.find(x => x.id === id), d = today(); if (!r) return;
    if (isLocked(d)) return toast(lockMsg());
    const t = {id: uid(), created: Date.now(), type: 'out', date: d, ref: nextRef('out', d), amount: r.amount, accountId: r.accountId, categoryId: r.categoryId, toAccountId: null, desc: r.name};
    state.tx.push(t); r.lastYm = d.slice(0, 7); log('tambah', 'transaksi', t.id, txSummary(t)); save(); toast('Tercatat · ' + t.ref);
  },
  saveRecon: () => {
    const stmt = parseNum($('reconStmt').value), book = +$('reconSum').dataset.book;
    if (!$('reconStmt').value) return toast('Isi saldo rekening koran');
    const r = {id: uid(), created: Date.now(), date: today(), accountId: reconAcc, stmt, book, diff: stmt - book};
    const lama = +$('reconSum').dataset.lama;
    if (lama) toast._plus = `Ada ${lama} tanda lama yang belum diperiksa ulang`;
    state.recons.push(r); log('tambah', 'rekonsiliasi', r.id, `${accName(reconAcc)} · koran ${rp(stmt)} · selisih ${rp(r.diff)}`); save(); toast(r.diff ? 'Tersimpan, masih ada selisih ' + rp(r.diff) : 'Rekonsiliasi cocok');
  },
  prFromReorder: () => {
    const lines = reorderList().map(r => ({itemId: r.i.id, qty: r.qty, price: M().stock.stock.get(r.i.id)?.qty ? Math.round(M().stock.stock.get(r.i.id).value / M().stock.stock.get(r.i.id).qty) : r.i.openCost}));
    orderSeedFrom = null; openOrder(null, {kind: 'pr', date: today(), status: 'draft', partyId: null, note: 'Dibuat dari saran pesan ulang', lines});
  },
});
// Laporan tambahan: satu fungsi per jenis
const MORE_REPORTS = {
  komisi(from, to, period) {
    const td = v => el('td', null, v), n = v => el('td', {class: 'num'}, v);
    const rows = state.salespeople.map(s => { const v = state.trades.reduce((x, t) => t.kind === 'sale' && t.salesId === s.id && inRange(t.date, from, to) ? x + DLG.ptrNet(t) : x, 0); return [s, v]; });
    return [kopEl('Penjualan dan Komisi', period), tbl(thead(th('Nama'), th('Penjualan', 1), th('Komisi %', 1), th('Komisi', 1)),
      rows.length ? rows.map(([s, v]) => el('tr', null, td(s.name), n(rp(v)), n(`${String(s.rate).replace('.', ',')}%`), n(rp(v * s.rate / 100)))) : el('tr', null, el('td', {colspan: 4, class: 'muted'}, 'Belum ada tenaga penjual.')),
      el('tr', {class: 'total'}, td('Total'), n(rp(rows.reduce((s, r) => s + r[1], 0))), td(), n(rp(rows.reduce((s, r) => s + r[1] * r[0].rate / 100, 0))))), signEl()];
  },
  pph21(from, to) {
    const td = v => el('td', null, v), n = v => el('td', {class: 'num'}, v);
    const y = (to || today()).slice(0, 4), m = new Map();
    for (const p of state.payrolls) if (p.period.startsWith(y)) for (const l of p.lines) { const r = m.get(l.empId) || {name: l.name, ptkp: l.ptkp, n: 0, bruto: 0, iur: 0, pph: 0}; r.n++; r.bruto += l.bruto; r.iur += l.ee.jht + l.ee.jp; r.pph += l.pph; r.name = l.name; m.set(l.empId, r); }
    const rows = [...m.values()];
    return [kopEl('Rekap Penghasilan dan PPh 21 Setahun', 'Tahun ' + y), tbl(thead(th('Nama'), th('PTKP'), th('Bulan', 1), th('Bruto', 1), th('Iuran JHT/JP', 1), th('PPh 21', 1)),
      rows.length ? rows.map(r => el('tr', null, td(r.name), td(r.ptkp), n(r.n), n(rp(r.bruto)), n(rp(r.iur)), n(rp(r.pph)))) : el('tr', null, el('td', {colspan: 6, class: 'muted'}, 'Belum ada penggajian tahun ini.'))),
      pMuted('Bahan penyusunan bukti potong. Bukti potong resmi tetap diterbitkan lewat Coretax.'), signEl()];
  },
  ringkasan(from, to) {
    const td = v => el('td', null, v), n = v => el('td', {class: 'num'}, v);
    const y = (to || today()).slice(0, 4), prev = String(+y - 1), months = Array.from({length: 12}, (_, i) => `${y}-${String(i + 1).padStart(2, '0')}`);
    const rows = months.map(ym => { const l = lrData(ym + '-01', lastDayOf(ym)), p = lrData(prev + ym.slice(4) + '-01', lastDayOf(prev + ym.slice(4))); return {ym, l, p, cash: cashOf(ym, 'in') - cashOf(ym, 'out')}; });
    const sum = f => rows.reduce((s, r) => s + f(r), 0);
    return [kopEl('Ringkasan Bulanan', 'Tahun ' + y), tbl(thead(th('Bulan'), th('Pendapatan', 1), th('Tahun lalu', 1), th('Laba kotor', 1), th('Laba bersih', 1), th('Arus kas', 1)),
      rows.map(r => el('tr', null, td(ymLabel(r.ym)), n(rp(r.l.ti)), n(rp(r.p.ti)), n(rp(r.l.ti - r.l.hpp)), n(rp(r.l.net)), n(rp(r.cash)))),
      el('tr', {class: 'total'}, td('Total'), n(rp(sum(r => r.l.ti))), n(rp(sum(r => r.p.ti))), n(rp(sum(r => r.l.ti - r.l.hpp))), n(rp(sum(r => r.l.net))), n(rp(sum(r => r.cash))))), signEl()];
  },
};
function moreReport(type, from, to, period) {
  return Object.hasOwn(MORE_REPORTS, type) ? MORE_REPORTS[type](from, to, period) : '';
}
