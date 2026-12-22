'use strict';
/* Unggah massal dari Excel. Template dan file dibaca langsung di peramban tanpa pustaka luar, jadi tidak ada kode pihak ketiga
   yang ikut menyentuh data. Semua baris diperiksa dengan aturan yang sama seperti formulir, lalu disimpan sekaligus: satu baris
   salah berarti tidak ada yang tersimpan, sehingga pembukuan tidak pernah terisi setengah. Berkas ini dimuat setelah erp.js. */

const XL_MAX_FILE = 5 * 2 ** 20, XL_MAX_PART = 40 * 2 ** 20, XL_MAX_ROWS = 2000, XL_TEMPLATE_ROWS = 2000, BUCKET_MAX = 900000;
// Beban PC: membaca dan memeriksa file diberi jeda setiap UG_CHUNK baris agar layar tidak membeku pada file besar
// (2.000 baris: tugas terpanjang ~0,55 detik di PC, lebih lama di HP). Isi dan urutan hasil tidak berubah.
// Rujukan: mdn/content "Long tasks" dan scheduler.yield(); bila belum ada, setTimeout 0.
const UG_CHUNK = 150, ugPause = () => (globalThis.scheduler?.yield ? globalThis.scheduler.yield() : new Promise(r => setTimeout(r, 0)));

/* ---------- ZIP: kerangka file .xlsx ---------- */
const CRC_TABLE = Array.from({length: 256}, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = b => { let c = ~0; for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 255] ^ (c >>> 8); return ~c >>> 0; };
function zipStore(files) {
  const enc = new TextEncoder(), parts = [], central = []; let offset = 0;
  const head = (sig, n) => { const v = new DataView(new ArrayBuffer(n)); v.setUint32(0, sig, true); return v; };
  for (const [name, text] of files) {
    const nm = enc.encode(name), data = text instanceof Uint8Array ? text : enc.encode(text), crc = crc32(data);
    const common = (v, p) => { v.setUint16(p, 20, true); v.setUint16(p + 2, 0x0800, true); v.setUint16(p + 4, 0, true); v.setUint16(p + 6, 0, true); v.setUint16(p + 8, 0x5A21, true); v.setUint32(p + 10, crc, true); v.setUint32(p + 14, data.length, true); v.setUint32(p + 18, data.length, true); v.setUint16(p + 22, nm.length, true); };
    const l = head(0x04034b50, 30); common(l, 4);
    const c = head(0x02014b50, 46); c.setUint16(4, 20, true); common(c, 6); c.setUint32(42, offset, true);
    parts.push(new Uint8Array(l.buffer), nm, data); central.push(new Uint8Array(c.buffer), nm);
    offset += 30 + nm.length + data.length;
  }
  const size = central.reduce((s, x) => s + x.length, 0), e = head(0x06054b50, 22);
  e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, size, true); e.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(e.buffer)], out = new Uint8Array(all.reduce((s, x) => s + x.length, 0));
  let p = 0; for (const x of all) { out.set(x, p); p += x.length; }
  return out;
}
async function inflate(bytes) {
  const r = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(), out = []; let n = 0;
  for (;;) {
    let step; try { step = await r.read(); } catch { throw new Error('File rusak dan tidak bisa dibaca. Simpan ulang dari Excel, lalu unggah lagi.'); }
    const {done, value} = step; if (done) break;
    n += value.length;
    if (n > XL_MAX_PART) { await r.cancel(); throw new Error('Isi file terlalu besar.'); }
    out.push(value);
  }
  const all = new Uint8Array(n); let p = 0; for (const x of out) { all.set(x, p); p += x.length; }
  return all;
}
function zipOpen(buf) {
  const v = new DataView(buf), u8 = new Uint8Array(buf), bad = () => new Error('File bukan Excel .xlsx yang utuh.');
  let e = buf.byteLength - 22; while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw bad();
  const map = new Map(), dec = new TextDecoder(); let p = v.getUint32(e + 16, true);
  for (let i = 0, n = v.getUint16(e + 10, true); i < n; i++) {
    if (p + 46 > buf.byteLength || v.getUint32(p, true) !== 0x02014b50) throw bad();
    const nl = v.getUint16(p + 28, true), xl = v.getUint16(p + 30, true), cl = v.getUint16(p + 32, true);
    map.set(dec.decode(u8.subarray(p + 46, p + 46 + nl)), {method: v.getUint16(p + 10, true), crc: v.getUint32(p + 16, true), size: v.getUint32(p + 20, true), usize: v.getUint32(p + 24, true), at: v.getUint32(p + 42, true)});
    p += 46 + nl + xl + cl;
  }
  // Setiap bagian dicocokkan dengan CRC32 bawaan ZIP: file yang rusak sebagian ditolak, bukan dibaca dengan angka yang berubah diam-diam
  return async name => {
    const f = map.get(name); if (!f) return null;
    if (f.at + 30 > buf.byteLength || v.getUint32(f.at, true) !== 0x04034b50 || ![0, 8].includes(f.method)) throw bad();
    const s = f.at + 30 + v.getUint16(f.at + 26, true) + v.getUint16(f.at + 28, true);
    if (s + f.size > buf.byteLength || f.usize > XL_MAX_PART) throw bad();
    const raw = u8.subarray(s, s + f.size), data = f.method === 8 ? await inflate(raw) : raw;
    if (data.length !== f.usize || crc32(data) !== f.crc) throw new Error('File rusak (isi tidak cocok dengan tanda pengamannya). Simpan ulang dari Excel, lalu unggah lagi.');
    return dec.decode(data);
  };
}

/* ---------- Membaca lembar kerja ---------- */
const xmlDoc = s => {
  if (/<!DOCTYPE|<!ENTITY/i.test(s)) throw new Error('File berisi struktur yang tidak diizinkan.'); // Excel tidak pernah memakainya; mencegah bom entitas XML
  const d = new DOMParser().parseFromString(s, 'application/xml');
  if (d.getElementsByTagName('parsererror').length) throw new Error('Isi file rusak dan tidak bisa dibaca.');
  return d;
};
const byTag = (el, t) => [...el.getElementsByTagNameNS('*', t)];
const colIndex = ref => { let n = 0; for (const ch of ref) { const c = ch.charCodeAt(0); if (c < 65 || c > 90) break; n = n * 26 + c - 64; } return n - 1; };
// Pembaca XLSX dan pemeriksa impor dipecah per langkah (urutan baca dan urutan pesan galat sama dengan sebelumnya)
const XL = {
  plain: si => byTag(si, 't').filter(t => t.parentNode.localName !== 'rPh').map(t => t.textContent).join(''),
  async sheetPath(part, pick) {
    const rid = [...pick.attributes].find(a => a.localName === 'id')?.value, rels = xmlDoc(await part('xl/_rels/workbook.xml.rels') || '<r/>');
    const target = byTag(rels, 'Relationship').find(r => r.getAttribute('Id') === rid)?.getAttribute('Target') || 'worksheets/sheet1.xml';
    return target.startsWith('/') ? target.slice(1) : 'xl/' + target;
  },
  async open(buf) {
    const part = zipOpen(buf), wbText = await part('xl/workbook.xml'); if (!wbText) throw new Error('File bukan Excel .xlsx yang utuh.');
    const wb = xmlDoc(wbText), sheets = byTag(wb, 'sheet'), pick = sheets.find(s => s.getAttribute('name')?.toLowerCase() === 'data') || sheets[0];
    if (!pick) throw new Error('Tidak ada lembar kerja di dalam file.');
    const date1904 = ['1', 'true'].includes(byTag(wb, 'workbookPr')[0]?.getAttribute('date1904'));
    const sheet = await part(await XL.sheetPath(part, pick)); if (!sheet) throw new Error('Lembar kerja tidak terbaca.');
    const sst = await part('xl/sharedStrings.xml');
    return {sheet, date1904, shared: sst ? byTag(xmlDoc(sst), 'si').map(XL.plain) : []};
  },
  value(c, t, raw, shared) {
    if (t === 's') return shared[+raw] ?? '';
    if (t === 'inlineStr') return XL.plain(byTag(c, 'is')[0] || c);
    if (t === 'str') return raw;
    if (t === 'b') return raw === '1';
    if (t === 'e') return '#GALAT';
    return raw === '' ? '' : Number(raw);
  },
  row(row, fallback, shared) {
    const line = +row.getAttribute('r') || fallback, cells = []; let next = 0;
    for (const c of byTag(row, 'c')) {
      const ref = c.getAttribute('r'), i = ref ? colIndex(ref) : next, t = c.getAttribute('t'), raw = byTag(c, 'v')[0]?.textContent ?? ''; next = i + 1;
      if (i < 0 || i > 16383) continue;
      cells[i] = XL.value(c, t, raw, shared);
    }
    return {line, cells};
  },
};
async function readXlsx(buf) {
  const {sheet, date1904, shared} = await XL.open(buf), rows = [];
  for (const [n, row] of byTag(xmlDoc(sheet), 'row').entries()) {
    if (n && n % UG_CHUNK === 0) await ugPause();
    const r = XL.row(row, rows.length + 1, shared);
    if (r.cells.some(x => x !== undefined && String(x).trim() !== '')) rows.push(r);
    if (rows.length > XL_MAX_ROWS + 1) throw new Error(`Paling banyak ${XL_MAX_ROWS.toLocaleString('id-ID')} baris per file. Pecah file menjadi beberapa bagian.`);
  }
  return {rows, date1904};
}
// Pemisah kolom: titik koma bila di baris pertama sama atau lebih banyak dari koma (Excel berbahasa Indonesia)
function csvSep(text) {
  const first = text.split(/\r?\n/, 1)[0];
  return (first.match(/;/g) || []).length >= (first.match(/,/g) || []).length ? ';' : ',';
}
function csvEndRow(P) {
  P.cells.push(P.cell); P.cell = '';
  if (P.cells.some(x => x.trim())) P.rows.push({line: P.line, cells: P.cells});
  P.cells = []; P.line++;
}
// Satu karakter: di dalam kutip ("" = kutip literal) atau di luar (pemisah, baris baru, \r diabaikan); hasil = indeks terakhir yang dipakai
function csvChar(P, text, i) {
  const ch = text[i];
  if (P.q) {
    if (ch !== '"') P.cell += ch;
    else if (text[i + 1] === '"') { P.cell += '"'; return i + 1; }
    else P.q = false;
  } else if (ch === '"') P.q = true;
  else if (ch === P.sep) { P.cells.push(P.cell); P.cell = ''; }
  else if (ch === '\n') csvEndRow(P);
  else if (ch !== '\r') P.cell += ch;
  return i;
}
function readCsv(text) {
  text = text.replace(/^\uFEFF/, '');
  const P = {sep: csvSep(text), rows: [], cell: '', cells: [], q: false, line: 1};
  for (let i = 0; i < text.length; i++) i = csvChar(P, text, i);
  if (P.cell || P.cells.length) csvEndRow(P);
  if (P.rows.length > XL_MAX_ROWS + 1) throw new Error(`Paling banyak ${XL_MAX_ROWS.toLocaleString('id-ID')} baris per file.`);
  return {rows: P.rows, date1904: false};
}

/* ---------- Membaca isi sel sesuai jenis kolom ---------- */
const norm = s => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
const headKey = s => norm(s).replace(/\s*\*$/, '');
const hasDigit = s => /\d/.test(s);
function numberOf(raw, label) {
  if (typeof raw === 'number') return raw;
  const s = String(raw).replace(/rp\.?/ig, '').trim();
  if (!hasDigit(s) || /[a-z]/i.test(s)) throw new Error(`${label} harus berisi angka`);
  if (/^-?\d+\.\d{1,2}$/.test(s)) return Number(s);
  if (/^-?\d{1,3}(,\d{3})+$/.test(s)) return Number(s.replace(/,/g, ''));
  const n = Number(s.replace(/[^\d,-]/g, '').replace(',', '.'));
  if (!Number.isFinite(n)) throw new Error(`${label}: format angka tidak dikenali`);
  return n;
}
function dateOf(raw, label, date1904) {
  let out = '';
  if (typeof raw === 'number') {
    if (raw >= 30000 && raw < 80000) out = new Date(Date.UTC(1899, 11, 30) + (Math.floor(raw) + (date1904 ? 1462 : 0)) * 864e5).toISOString().slice(0, 10);
  } else {
    const s = String(raw).trim(), a = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/), b = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
    if (a) out = `${a[1]}-${a[2].padStart(2, '0')}-${a[3].padStart(2, '0')}`;
    else if (b) out = `${b[3]}-${b[2].padStart(2, '0')}-${b[1].padStart(2, '0')}`;
  }
  out = cleanDate(out);
  if (!out) throw new Error(`${label}: tulis tanggal seperti 31/12/2026`);
  return out;
}
// Isi sel per jenis kolom; jenis lain (teks) dipotong sesuai panjang maksimum
XL.CELL = {
  date: (c, raw, date1904) => dateOf(raw, c.h, date1904),
  money(c, raw) { const n = numberOf(raw, c.h); if (n < 0 && !c.neg) throw new Error(`${c.h} tidak boleh negatif`); return Math.round(n); },
  qty(c, raw) { const n = typeof raw === 'number' ? raw : parseQty(String(raw).replace(/[^\d.,-]/g, '')); if (!(n >= 0) || (typeof raw !== 'number' && !hasDigit(String(raw)))) throw new Error(`${c.h} harus berisi angka`); return cleanQty(n); },
  int(c, raw) { const n = numberOf(raw, c.h); if (n < 0) throw new Error(`${c.h} tidak boleh negatif`); return Math.round(n); },
  pct(c, raw) { const n = typeof raw === 'number' ? raw : parseQty(String(raw).replace('%', '')); if (!(n >= 0 && n <= 100)) throw new Error(`${c.h} harus 0 sampai 100`); return n; },
  bool(c, raw) { const s = norm(raw); if (raw === true || ['ya', 'y', 'true', '1'].includes(s)) return true; if (raw === false || ['tidak', 't', 'n', 'false', '0'].includes(s)) return false; throw new Error(`${c.h} harus Ya atau Tidak`); },
  enum(c, raw) { const s = norm(raw), hit = Object.entries(c.opts).find(([k, v]) => norm(k) === s || norm(v) === s); if (!hit) throw new Error(`${c.h}: "${String(raw).slice(0, 40)}" tidak ada di daftar`); return hit[0]; },
  digits(c, raw) { if (typeof raw === 'number' && String(raw).length >= 15) throw new Error(`${c.h} terbaca sebagai angka sehingga digit terakhir bisa berubah. Format kolomnya sebagai Teks, lalu ketik ulang`); return String(raw).replace(/\s/g, '').slice(0, c.max || 30); },
};
function cellValue(c, raw, date1904) {
  const empty = raw === undefined || raw === null || String(raw).trim() === '';
  if (empty) { if (c.req) throw new Error(`${c.h} wajib diisi`); return ''; }
  if (raw === '#GALAT') throw new Error(`${c.h} berisi rumus yang gagal`);
  const f = Object.hasOwn(XL.CELL, c.t) ? XL.CELL[c.t] : null;
  return f ? f(c, raw, date1904) : String(raw).trim().slice(0, c.max || 120);
}

/* ---------- Pencarian data rujukan ---------- */
const findBy = (list, s, ...keys) => { const n = norm(s), hits = list.filter(x => keys.some(k => norm(x[k]) === n)); return hits.length === 1 ? hits[0] : hits.length ? 'ganda' : null; };
function ref(list, s, label, ...keys) {
  if (!String(s ?? '').trim()) throw new Error(`${label} wajib diisi`);
  const r = findBy(list, s, ...keys);
  if (r === 'ganda') throw new Error(`${label} "${s}" cocok dengan lebih dari satu data. Pakai kode yang unik`);
  if (!r) throw new Error(`${label} "${s}" tidak ditemukan di aplikasi`);
  return r;
}
const accRef = (s, label = 'Akun') => ref(state.accounts, s, label, 'name', 'code');
const itemRef = s => ref(state.items, s, 'Barang', 'code', 'name');
const empRef = s => ref(state.employees, s, 'Karyawan', 'nik', 'name');
const whRef = s => !s || norm(s) === 'gudang utama' ? null : ref(state.warehouses, s, 'Gudang', 'name').id;
const catRef = (s, type) => ref(state.categories.filter(c => (!type || c.type === type) && manualCat(c)), s, 'Kategori', 'code', 'name');
const noLock = d => { if (isLocked(d)) throw new Error(lockMsg()); };

// Data induk: nama menjadi kunci. Data yang sudah ada dilewati, atau diperbarui bila pengguna memintanya
function master(col, ent, blank, check) {
  return (v, x) => {
    const key = norm(v.name); if (x.seen.has(key)) throw new Error(`Nama sama dengan baris ${x.seen.get(key)}`);
    x.seen.set(key, x.line);
    const cur = state[col].find(r => norm(r.name) === key);
    if (cur && !x.update) return {skip: 'Sudah ada, dilewati'};
    const filled = Object.fromEntries(Object.entries(v).filter(([, val]) => val !== ''));
    const rec = {...blank(), ...cur, ...filled}, warn = check?.(rec, cur, x) || '';
    return {label: v.name, mode: cur ? 'ubah' : 'baru', warn, apply() {
      if (cur) { Object.assign(cur, rec); log('ubah', ent, cur.id, rec.name); }
      else { const r = {...rec, id: uid()}; state[col].push(r); log('tambah', ent, r.id, rec.name); }
    }};
  };
}

// Jual/beli: satu No. Bukti bisa terdiri atas beberapa baris barang
function tradeRow(kind) {
  return (v, x) => {
    const it = itemRef(v.item), g = x.groups.get(norm(v.ref));
    if (!(v.qty > 0)) throw new Error('Jumlah harus lebih dari 0');
    const party = kind === 'sale' ? v.party : ref(state.vendors, v.party, 'Vendor', 'name').name;
    if (g && (g.v.date !== v.date || norm(g.v.party) !== norm(party))) throw new Error(`No. bukti ${v.ref} sudah dipakai baris ${g.line} dengan tanggal atau pihak berbeda`);
    const price = v.price !== '' ? v.price : kind === 'sale' ? custPrice(it.price, v.party) : 0;
    if (!(price > 0)) throw new Error('Isi harga satuan');
    const line = {itemId: it.id, qty: v.qty, price};
    if (g) { g.lines.push(line); return {label: `${v.ref} · ${it.name}`, mode: 'baru'}; }
    const row = {label: `${v.ref} · ${it.name}`, mode: 'baru'};
    x.groups.set(norm(v.ref), {v, line: x.line, lines: [line], row});
    return row;
  };
}
Object.assign(XL, {
  tradeOpen(v) {
    noLock(v.date);
    if (state.trades.some(t => t.ref === v.ref) || state.tx.some(t => t.ref === v.ref)) throw new Error(`No. bukti ${v.ref} sudah dipakai`);
  },
  tradeAcc(v, sale) {
    const credit = v.pay === 'credit', acc = credit ? null : accRef(v.account || '', 'Akun kas/bank');
    if (credit && sale && !v.party) throw new Error('Isi pelanggan untuk penjualan kredit');
    return {credit, acc};
  },
  tradeDue(v, sale, cust, credit) {
    const terms = sale ? cust?.terms : findBy(state.vendors, v.party, 'name')?.terms;
    const due = !credit ? '' : v.due || (terms ? days(v.date, terms) : '');
    if (due && due < v.date) throw new Error('Jatuh tempo tidak boleh sebelum tanggal');
    return due;
  },
  // Dokumen jual/beli dirakit per kelompok kunci; urutan kunci dan urutan pemanggilan (uid, rujukan yang bisa gagal) tetap
  tradeHead: (kind, v, g, sale, credit, n) => ({id: uid(), created: Date.now() + n, kind, date: v.date, ref: v.ref, lines: g.lines, discount: v.discount || 0, extra: sale ? 0 : v.extra || 0, pay: credit ? 'credit' : 'cash'}),
  tradeParty: (v, sale, acc, due) => ({vendorId: sale ? null : findBy(state.vendors, v.party, 'name').id, party: sale ? v.party : '', accountId: acc?.id || null, due, desc: v.desc, srcId: null, whId: whRef(v.wh),
    salesId: sale && v.sales ? ref(state.salespeople, v.sales, 'Tenaga penjual', 'name').id : null}),
  tradeWapu: (v, sale, cust) => ({wapu: sale && (v.wapu === '' ? !!cust?.wapu : v.wapu), wapuKind: 'other', cut: sale && (v.cut === '' ? (v.wapu === '' ? !!cust?.wapu : v.wapu) : v.cut)}),
  tradeTail: (v, sale, cust) => ({fpNo: v.fpNo, fpDate: v.fpDate, poNo: sale ? v.poNo : '', custAddr: cust?.address || '', custNpwp: cust?.npwp || ''}),
  tradeLimit(d, g, cust, pending) {
    const used = custOpen(cust.name) + (pending.get(cust.name) || 0) + tradePay(d); pending.set(cust.name, used - custOpen(cust.name));
    if (used > cust.limit) { const m = `Melebihi batas kredit ${cust.name}: ${rp(cust.limit)}`; if (!canApprove()) throw new Error(m + '. Perlu persetujuan pimpinan atau keuangan'); g.row.warn = m; }
  },
  // Harga beli perantara (kosong = jasa sendiri, diperingatkan di bagan akun GMJ)
  tradeCost(d, v, g) {
    if (v.cost) d.cost = v.cost;
    const err = d.cost ? DLG.costError(d) : '';
    if (err) throw new Error(err);
    if (DLG.ptrPerlu(d)) throw new Error('Invoice perantara pertama harus dibuat lewat Jual/Beli, supaya perangkat yang masih versi lama terlihat dulu');
    if (DLG.costWarn(d)) g.row.warn = DLG.costWarn(d);
  },
  tradeOne(kind, g, cust, cands, pending) {
    const v = g.v, sale = kind === 'sale';
    XL.tradeOpen(v);
    const {credit, acc} = XL.tradeAcc(v, sale);
    const due = XL.tradeDue(v, sale, cust, credit);
    const d = {...XL.tradeHead(kind, v, g, sale, credit, cands.length), ...XL.tradeParty(v, sale, acc, due), ...XL.tradeWapu(v, sale, cust), ...XL.tradeTail(v, sale, cust)};
    Object.assign(d, taxCalc(d));
    if (sale) XL.tradeCost(d, v, g);
    if (tradeTotal(d) <= 0 || tradePay(d) <= 0) throw new Error('Total harus lebih dari 0');
    if (sale && credit && cust?.limit) XL.tradeLimit(d, g, cust, pending);
    cands.push(d);
    g.row.doc = true;
    g.row.apply = () => { state.trades.push(d); postTrade(d); log('tambah', 'jual beli', d.id, tradeSummary(d)); };
  },
  tradeStock(x, cands) {
    const before = M().stock.neg, r = stockCalc([...state.trades, ...cands]), neg = [...r.neg].filter(id => !before.has(id));
    if (neg.length) for (const g of x.groups.values()) { const hit = g.lines.find(l => neg.includes(l.itemId)); if (hit) { g.row.err = `Stok tidak cukup: ${itemOf(hit.itemId)?.name}`; delete g.row.apply; } }
  },
});
function tradeFinish(kind) {
  return x => {
    const cands = [], pending = new Map();
    for (const g of x.groups.values()) {
      const cust = kind === 'sale' ? custByName(g.v.party) : null;
      try { XL.tradeOne(kind, g, cust, cands, pending); } catch (e) { g.row.err = e.message; }
    }
    XL.tradeStock(x, cands);
  };
}

/* ---------- Template per jenis data ---------- */
const C = (k, h, t = 'text', o = {}) => ({k, h, t, ...o}), R = (k, h, t = 'text', o = {}) => C(k, h, t, {...o, req: true});
const asList = (arr, key = 'name') => () => arr().map(x => x[key]).filter(Boolean);
const LISTS = {akun: asList(() => state.accounts), barang: () => state.items.map(i => i.code || i.name), vendor: asList(() => state.vendors), pelanggan: asList(() => state.customers), karyawan: asList(() => state.employees), penjual: asList(() => state.salespeople),
  gudang: () => ['Gudang utama', ...state.warehouses.map(w => w.name)], kategori: () => state.categories.filter(c => manualCat(c)).map(c => c.code), kodeAkun: () => chartList().map(c => c.id)};
const PAY = {cash: 'Tunai', credit: 'Kredit'}, TXT = {in: 'Pemasukan', out: 'Pengeluaran', transfer: 'Mutasi'}, DEBT = {piutang: 'Piutang', utang: 'Utang'}, ITEM_KIND = {barang: 'Barang', jasa: 'Jasa'}, GENDER = {L: 'Laki-laki', P: 'Perempuan'}, TAXBY = {karyawan: 'Karyawan', perusahaan: 'Perusahaan'};
const labelOf = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v?.label ?? v]));
const TRADE_TAIL = [C('wh', 'Gudang', 'text', {list: 'gudang', ex: 'Gudang utama', note: 'Kosongkan untuk gudang utama.'}), C('fpNo', 'No. Faktur Pajak', 'text', {max: 40}), C('fpDate', 'Tanggal Faktur Pajak', 'date'), C('desc', 'Keterangan', 'text', {max: 500})];
// Validasi impor: kode barang unik (di file dan di data), tanggal kontrak PKWT, nomor bukti kas unik
function itemCodeCheck(r, cur, x) {
  if (!r.code) return;
  const k = norm(r.code);
  if (x.codes.has(k)) throw new Error(`Kode ${r.code} sama dengan baris ${x.codes.get(k)}`);
  x.codes.set(k, x.line);
  if (state.items.some(i => i !== cur && norm(i.code) === k)) throw new Error(`Kode ${r.code} sudah dipakai barang lain`);
}
function pkwtCheck(r) {
  if (r.status !== 'pkwt') { r.endDate = ''; return; }
  if (!r.endDate) throw new Error('Isi tanggal berakhir kontrak (PKWT)');
  if (r.endDate <= r.joinDate) throw new Error('Tanggal berakhir harus setelah tanggal mulai');
  if (DLG.pkwtOver(r.joinDate, r.endDate)) throw new Error('PKWT paling lama 4 tahun: 2 tahun dan paling banyak 2 kali perpanjangan masing-masing 1 tahun (UU 27/2026 Pasal 82 ayat (2))');
}
Object.assign(XL, {
  txKunci: t => JSON.stringify([t.date, t.type, t.accountId, t.toAccountId || null, t.categoryId || null, t.amount, norm(t.desc)]),
  // Baris tanpa No. Bukti yang isinya sama dengan catatan yang ada atau baris lain di berkas: ditandai saja, karena dua transaksi kembar bisa sah
  txKembar(t, v, x) {
    x.kembar ||= new Map(state.tx.map(y => [XL.txKunci(y), 0]));
    const k = XL.txKunci(t), baris = x.kembar.get(k); if (baris === undefined) x.kembar.set(k, x.line);
    if (v.ref || baris === undefined) return '';
    return baris ? `Isinya sama dengan baris ${baris} di file ini. Tetap disimpan; periksa apakah tercatat dua kali.` : 'Mungkin sudah ada di aplikasi (tanggal, akun, jumlah, dan uraian sama). Tetap disimpan; hapus baris ini dari file bila ganda.';
  },
});
function txRefCheck(v, x) {
  if (!v.ref) return;
  const k = norm(v.ref);
  if (x.refs.has(k)) throw new Error(`No. bukti sama dengan baris ${x.refs.get(k)}`);
  x.refs.set(k, x.line);
  if (state.tx.some(t => t.ref === v.ref)) throw new Error(`No. bukti ${v.ref} sudah dipakai`);
}
Object.assign(XL, {
  // Stok buku opname dihitung sekali per tanggal (atau sekali per gudang), bukan per baris
  opPrime(v, x) {
    x.stockAt ||= new Map();
    if (state.warehouses.length) x.whs ||= whStock(); else if (!x.stockAt.has(v.date)) x.stockAt.set(v.date, stockAsOf(v.date));
  },
  opBook: (v, x, whId, it) => (x.whs ? x.whs.get(whId || '')?.get(it.id) || 0 : x.stockAt.get(v.date).get(it.id)?.qty || 0),
  opWarn: diff => (diff ? `Selisih ${diff > 0 ? '+' : ''}${fmtQty(diff)}` : ''),
});
const UNGGAH = {
  customers: {title: 'Pelanggan', group: 'Penjualan', roles: ['sales'], update: true, desc: 'Daftar pelanggan, kontak, tempo, dan batas kredit.',
    cols: [R('name', 'Nama Pelanggan', 'text', {ex: 'PT Maju Bersama'}), C('pic', 'Kontak PIC', 'text', {ex: 'Budi'}), C('phone', 'Telepon', 'digits', {max: 40, ex: '08xxxxxxxxxx'}), C('email', 'Email', 'text', {ex: 'beli@contoh.co.id'}), C('npwp', 'NPWP', 'digits', {ex: '16 angka tanpa titik'}),
      C('terms', 'Tempo (hari)', 'int', {ex: 30}), C('limit', 'Batas Kredit (Rp)', 'money', {ex: 50000000, note: '0 atau kosong berarti tanpa batas.'}), C('disc', 'Diskon Harga (%)', 'pct', {ex: 5}), C('address', 'Alamat', 'text', {max: 300, ex: 'Jl. Merdeka 1'}), C('wapu', 'WAPU', 'bool', {ex: 'Tidak'})],
    row: master('customers', 'pelanggan', () => ({name: '', pic: '', phone: '', email: '', address: '', npwp: '', terms: 0, wapu: false, limit: 0, disc: 0}))},
  sale: {title: 'Penjualan', group: 'Penjualan', roles: ['sales'], desc: 'Faktur penjualan. Satu baris satu barang; baris dengan No. Bukti sama menjadi satu faktur.',
    cols: [R('date', 'Tanggal', 'date', {ex: '31/10/2026'}), R('ref', 'No. Bukti', 'text', {max: 40, ex: 'INV-2610-001', note: 'Sama untuk semua barang dalam satu faktur.'}), C('party', 'Pelanggan', 'text', {list: 'pelanggan', ex: 'PT Maju Bersama', note: 'Wajib untuk penjualan kredit.'}), R('item', 'Kode Barang', 'text', {list: 'barang', ex: 'BRG-001', note: 'Kode atau nama barang yang sudah ada di aplikasi.'}),
      R('qty', 'Jumlah', 'qty', {ex: 2}), C('price', 'Harga Satuan (Rp)', 'money', {ex: 150000, note: 'Kosong berarti harga barang setelah diskon pelanggan.'}), C('discount', 'Diskon Faktur (Rp)', 'money', {ex: 0, note: 'Dibaca dari baris pertama faktur.'}), R('pay', 'Cara Bayar', 'enum', {opts: PAY, ex: 'Kredit'}), C('account', 'Akun Kas/Bank', 'text', {list: 'akun', ex: '', note: 'Wajib bila tunai.'}), C('due', 'Jatuh Tempo', 'date', {ex: '30/11/2026', note: 'Kosong berarti mengikuti tempo pelanggan.'}),
      C('sales', 'Tenaga Penjual', 'text', {list: 'penjual'}), C('wapu', 'WAPU', 'bool', {ex: 'Tidak', note: 'Kosong berarti mengikuti data pelanggan.'}), C('cut', 'Dipotong PPh', 'bool', {note: 'Kosong berarti mengikuti status WAPU.'}), C('poNo', 'No. PO Pelanggan', 'text', {max: 60}), ...TRADE_TAIL,
      C('cost', 'Harga Beli Perantara (Rp)', 'money', {note: 'Hanya untuk jasa yang uangnya diteruskan ke pemasok: jumlah harga beli satu faktur. Dibaca dari baris pertama faktur.'})],
    row: tradeRow('sale'), finish: tradeFinish('sale')},
  contacts: {title: 'Riwayat kontak', group: 'Penjualan', roles: ['sales'], desc: 'Catatan kunjungan, telepon, dan tindak lanjut pelanggan.',
    cols: [R('customer', 'Pelanggan', 'text', {list: 'pelanggan', ex: 'PT Maju Bersama'}), R('date', 'Tanggal', 'date', {ex: '31/10/2026'}), C('channel', 'Cara', 'text', {max: 60, ex: 'Kunjungan'}), C('next', 'Tindak Lanjut', 'date', {ex: '07/11/2026'}), C('note', 'Catatan', 'text', {max: 300, ex: 'Minta penawaran baru'})],
    row: v => { const c = ref(state.customers, v.customer, 'Pelanggan', 'name'); noLock(v.date); return {label: `${c.name} · ${v.date}`, mode: 'baru', apply() { const r = {id: uid(), created: Date.now(), customerId: c.id, date: v.date, channel: v.channel, next: v.next, note: v.note}; state.contacts.push(r); log('tambah', 'contacts', r.id, `${c.name} · ${v.date}`); }}; }},
  items: {title: 'Barang & jasa', group: 'Gudang', roles: ['warehouse'], update: true, desc: 'Daftar barang dan jasa, harga jual, batas stok, dan stok awal.',
    cols: [C('code', 'Kode', 'text', {max: 30, ex: 'BRG-001'}), R('name', 'Nama Barang/Jasa', 'text', {ex: 'Semen 50 kg'}), R('kind', 'Jenis', 'enum', {opts: ITEM_KIND, ex: 'Barang'}), C('taxType', 'Jenis Pajak', 'enum', {opts: labelOf(TAX_TYPES), ex: TAX_TYPES.bkp.label, note: 'Kosong berarti barang atau jasa umum kena PPN.'}), C('unit', 'Satuan', 'text', {max: 20, ex: 'sak'}), C('price', 'Harga Jual (Rp)', 'money', {ex: 75000}),
      C('minQty', 'Stok Minimum', 'qty', {ex: 10}), C('leadDays', 'Waktu Pesan (hari)', 'int', {ex: 7}), C('openQty', 'Stok Awal', 'qty', {ex: 100, note: 'Hanya dibaca untuk barang baru.'}), C('openCost', 'HPP Awal per Satuan (Rp)', 'money', {ex: 60000, note: 'Hanya dibaca untuk barang baru.'})],
    row: master('items', 'barang', () => ({name: '', code: '', kind: 'barang', taxType: '', unit: '', price: 0, minQty: 0, leadDays: 0, openQty: 0, openCost: 0}), (r, cur, x) => {
      r.taxType ||= r.kind === 'jasa' ? 'jasa' : 'bkp';
      if (TAX_TYPES[r.taxType].kind !== r.kind) throw new Error('Jenis pajak tidak sesuai dengan jenis barang/jasa');
      itemCodeCheck(r, cur, x);
      if (r.kind === 'jasa') r.openQty = r.openCost = 0;
      if (cur) { r.openQty = cur.openQty; r.openCost = cur.openCost; } else if (state.lockedUntil && r.openQty) throw new Error('Stok awal tidak bisa diisi setelah tutup buku; catat sebagai pembelian');
    })},
  vendors: {title: 'Vendor', group: 'Gudang', roles: ['warehouse'], update: true, desc: 'Daftar pemasok beserta status pajak dan rekeningnya.',
    cols: [R('name', 'Nama Vendor', 'text', {ex: 'CV Sumber Jaya'}), C('pic', 'Kontak PIC', 'text', {ex: 'Sari'}), C('phone', 'Telepon', 'digits', {max: 40, ex: '08xxxxxxxxxx'}), C('email', 'Email'), C('address', 'Alamat', 'text', {max: 300}), C('npwp', 'NPWP', 'digits', {ex: '16 angka tanpa titik'}), C('bank', 'Rekening Bank', 'text', {ex: 'Nama bank + nomor rekening'}), C('terms', 'Tempo (hari)', 'int', {ex: 14}), C('pkp', 'PKP', 'bool', {ex: 'Ya'}), C('wapu', 'Kita Pungut sebagai WAPU', 'bool', {ex: 'Tidak'}), C('noPph', 'Bebas Potong PPh', 'bool', {ex: 'Tidak'}), C('note', 'Catatan', 'text', {max: 300})],
    row: master('vendors', 'vendor', () => ({name: '', pic: '', phone: '', email: '', address: '', npwp: '', bank: '', terms: 0, note: '', pkp: false, wapu: false, noPph: false}))},
  purchase: {title: 'Pembelian', group: 'Gudang', roles: ['warehouse'], desc: 'Faktur pembelian. Satu baris satu barang; baris dengan No. Bukti sama menjadi satu faktur.',
    cols: [R('date', 'Tanggal', 'date', {ex: '31/10/2026'}), R('ref', 'No. Bukti', 'text', {max: 40, ex: 'BELI-2610-001'}), R('party', 'Vendor', 'text', {list: 'vendor', ex: 'CV Sumber Jaya'}), R('item', 'Kode Barang', 'text', {list: 'barang', ex: 'BRG-001'}), R('qty', 'Jumlah', 'qty', {ex: 50}), R('price', 'Harga Satuan (Rp)', 'money', {ex: 60000}), C('discount', 'Diskon Faktur (Rp)', 'money', {ex: 0}), C('extra', 'Ongkos (Rp)', 'money', {ex: 0}), R('pay', 'Cara Bayar', 'enum', {opts: PAY, ex: 'Kredit'}), C('account', 'Akun Kas/Bank', 'text', {list: 'akun', note: 'Wajib bila tunai.'}), C('due', 'Jatuh Tempo', 'date', {ex: '14/11/2026'}), ...TRADE_TAIL],
    row: tradeRow('purchase'), finish: tradeFinish('purchase')},
  opname: {title: 'Stok opname', group: 'Gudang', roles: ['warehouse'], desc: 'Hasil hitung fisik. Baris dengan No. Bukti sama menjadi satu dokumen opname.',
    cols: [R('date', 'Tanggal', 'date', {ex: '31/10/2026'}), R('ref', 'No. Bukti', 'text', {max: 40, ex: 'OP-2610-001'}), R('item', 'Kode Barang', 'text', {list: 'barang', ex: 'BRG-001'}), C('wh', 'Gudang', 'text', {list: 'gudang', ex: 'Gudang utama'}), R('counted', 'Hitungan Fisik', 'qty', {ex: 98}), C('desc', 'Keterangan', 'text', {max: 500})],
    row(v, x) {
      const it = itemRef(v.item); if (it.kind !== 'barang') throw new Error(`${it.name} bukan barang`);
      const k = norm(v.ref), g = x.groups.get(k), whId = whRef(v.wh);
      if (g && (g.v.date !== v.date || g.whId !== whId)) throw new Error(`No. bukti ${v.ref} sudah dipakai baris ${g.line} dengan tanggal atau gudang berbeda`);
      if (g?.lines.some(l => l.itemId === it.id)) throw new Error(`${it.name} tertulis dua kali di dokumen ini`);
      XL.opPrime(v, x);
      const book = XL.opBook(v, x, whId, it);
      const line = {itemId: it.id, counted: v.counted, diff: Math.round((v.counted - book) * 1000) / 1000}, row = {label: `${v.ref} · ${it.name}`, mode: 'baru', warn: XL.opWarn(line.diff)};
      if (g) g.lines.push(line); else x.groups.set(k, {v, whId, line: x.line, lines: [line], row});
      return row;
    },
    finish(x) {
      const cands = [];
      for (const g of x.groups.values()) {
        try {
          noLock(g.v.date); if (state.adjusts.some(a => a.ref === g.v.ref)) throw new Error(`No. bukti ${g.v.ref} sudah dipakai`);
          const a = {id: uid(), created: Date.now() + cands.length, date: g.v.date, ref: g.v.ref, desc: g.v.desc, lines: g.lines, whId: g.whId};
          if (stockCalc(state.trades, state.items, state.returns, [...state.adjusts, ...cands, a]).neg.size > M().stock.neg.size) throw new Error('Stok jadi minus karena ada penjualan setelah tanggal ini');
          cands.push(a); g.row.doc = true;
          g.row.apply = () => { state.adjusts.push(a); log('tambah', 'opname', a.id, `${a.ref} · ${a.date} · ${a.lines.length} barang`); };
        } catch (e) { g.row.err = e.message; }
      }
    }},
  batches: {title: 'Batch barang', group: 'Gudang', roles: ['warehouse'], desc: 'Nomor batch dan tanggal kedaluwarsa barang.',
    cols: [R('item', 'Kode Barang', 'text', {list: 'barang', ex: 'BRG-001'}), R('batch', 'No. Batch', 'text', {max: 40, ex: 'B2610'}), C('exp', 'Kedaluwarsa', 'date', {ex: '31/12/2027'}), R('qty', 'Jumlah', 'qty', {ex: 25}), C('note', 'Keterangan', 'text', {max: 300})],
    row: v => { const it = itemRef(v.item); if (state.batches.some(b => b.itemId === it.id && norm(b.batch) === norm(v.batch))) return {skip: 'Sudah ada, dilewati'}; return {label: `${it.name} · ${v.batch}`, mode: 'baru', apply() { const r = {id: uid(), itemId: it.id, batch: v.batch, exp: v.exp, qty: v.qty, note: v.note}; state.batches.push(r); log('tambah', 'batches', r.id, `${it.name} · ${v.batch}`); }}; }},
  employees: {title: 'Karyawan', group: 'SDM', roles: ['hr'], update: true, desc: 'Data karyawan, status kerja, upah, PTKP, dan kepesertaan BPJS.',
    cols: [R('name', 'Nama Karyawan', 'text', {ex: 'Andi Saputra'}), C('nik', 'NIK', 'digits', {max: 20, ex: 'xxxxxxxxxxxxxxxx', note: '16 angka.'}), C('npwp', 'NPWP', 'digits'), C('title', 'Jabatan', 'text', {ex: 'Staf Gudang'}), R('gender', 'Jenis Kelamin', 'enum', {opts: GENDER, ex: 'Laki-laki'}), R('status', 'Status', 'enum', {opts: EMP_STATUS, ex: EMP_STATUS.pkwtt}), R('joinDate', 'Tanggal Mulai', 'date', {ex: '02/01/2025'}), C('endDate', 'Tanggal Berakhir', 'date', {note: 'Wajib untuk PKWT.'}), C('exitDate', 'Tanggal Keluar', 'date'),
      R('ptkp', 'PTKP', 'enum', {opts: Object.fromEntries(Object.keys(PTKP).map(k => [k, k])), ex: 'TK/0'}), R('wage', 'Upah (Rp)', 'money', {ex: 3500000, note: 'Harian lepas: upah per hari.'}), C('allow', 'Tunjangan Tetap (Rp)', 'money', {ex: 0}), C('taxBy', 'PPh 21 Ditanggung', 'enum', {opts: TAXBY, ex: 'Karyawan'}), C('bpjsTk', 'Ikut BPJS Ketenagakerjaan', 'bool', {ex: 'Ya'}), C('bpjsKes', 'Ikut BPJS Kesehatan', 'bool', {ex: 'Ya'}), C('bpjsTkNo', 'No. BPJS Ketenagakerjaan', 'digits'), C('bpjsKesNo', 'No. BPJS Kesehatan', 'digits'), C('bank', 'Rekening Bank')],
    row: master('employees', 'karyawan', () => ({created: Date.now(), name: '', nik: '', npwp: '', title: '', gender: 'L', status: 'pkwtt', joinDate: '', endDate: '', exitDate: '', ptkp: 'TK/0', wage: 0, allow: 0, taxBy: 'karyawan', bpjsTk: true, bpjsKes: true, bpjsTkNo: '', bpjsKesNo: '', bank: ''}), r => {
      if (r.nik && !/^\d{16}$/.test(r.nik)) throw new Error('NIK harus 16 angka');
      if (!(r.wage > 0)) throw new Error('Isi upah');
      pkwtCheck(r);
      if (r.exitDate && r.exitDate < r.joinDate) throw new Error('Tanggal keluar tidak boleh sebelum tanggal mulai');
      return belowMin(r) || belowFloor(r) ? 'Upah di bawah batas di tab Aturan' : '';
    })},
  attendance: {title: 'Absensi', group: 'SDM', roles: ['hr'], update: true, desc: 'Kehadiran harian karyawan.',
    cols: [R('date', 'Tanggal', 'date', {ex: '31/10/2026'}), R('emp', 'Karyawan', 'text', {list: 'karyawan', ex: 'Andi Saputra', note: 'Nama atau NIK.'}), R('status', 'Status', 'enum', {opts: ATT_STATUS, ex: 'Hadir'})],
    row(v, x) {
      const e = empRef(v.emp), k = e.id + v.date; noLock(v.date);
      if (x.seen.has(k)) throw new Error(`Sama dengan baris ${x.seen.get(k)}`); x.seen.set(k, x.line);
      const cur = state.attendance.find(a => a.empId === e.id && a.date === v.date); if (cur && !x.update) return {skip: 'Sudah ada, dilewati'};
      return {label: `${e.name} · ${v.date}`, mode: cur ? 'ubah' : 'baru', apply() { if (cur) cur.status = v.status; else state.attendance.push({id: 'at' + hash(e.id + v.date) + shardOf(v.date), empId: e.id, date: v.date, status: v.status}); }};
    }},
  leaves: {title: 'Cuti & izin', group: 'SDM', roles: ['hr'], desc: 'Pengajuan cuti. Tersimpan sebagai draf sampai disetujui.',
    cols: [R('emp', 'Karyawan', 'text', {list: 'karyawan', ex: 'Andi Saputra', note: 'Nama atau NIK.'}), R('type', 'Jenis', 'enum', {opts: LEAVE_TYPES, ex: LEAVE_TYPES.tahunan}), R('date', 'Mulai', 'date', {ex: '03/11/2026'}), R('to', 'Sampai', 'date', {ex: '04/11/2026'}), C('note', 'Keterangan', 'text', {max: 300})],
    row: v => { const e = empRef(v.emp); noLock(v.date); if (v.to < v.date) throw new Error('Tanggal selesai tidak boleh sebelum mulai'); if (state.leaves.some(l => l.empId === e.id && l.date === v.date)) return {skip: 'Sudah ada, dilewati'}; return {label: `${e.name} · ${v.date}`, mode: 'baru', apply() { const r = {id: uid(), created: Date.now(), empId: e.id, type: v.type, date: v.date, to: v.to, days: workDaysBetween(v.date, v.to), status: 'draft', approvedBy: '', note: v.note}; state.leaves.push(r); log('tambah', 'leaves', r.id, v.date); }}; }},
  kasbons: {title: 'Kasbon', group: 'SDM', roles: ['hr'], desc: 'Pinjaman karyawan. Ikut tercatat sebagai pengeluaran kas.',
    cols: [R('date', 'Tanggal', 'date', {ex: '31/10/2026'}), R('ref', 'No. Bukti', 'text', {max: 40, ex: 'KB-2610-001'}), R('emp', 'Karyawan', 'text', {list: 'karyawan', ex: 'Andi Saputra', note: 'Nama atau NIK.'}), R('amount', 'Jumlah (Rp)', 'money', {ex: 500000}), R('account', 'Dibayar dari Akun', 'text', {list: 'akun', ex: 'Kas'}), C('note', 'Keterangan', 'text', {max: 300})],
    row(v, x) {
      const e = empRef(v.emp), a = accRef(v.account), k = norm(v.ref); noLock(v.date);
      if (!(v.amount > 0)) throw new Error('Isi jumlah');
      if (x.seen.has(k)) throw new Error(`No. bukti sama dengan baris ${x.seen.get(k)}`); x.seen.set(k, x.line);
      if (state.kasbons.some(r => r.ref === v.ref) || state.tx.some(t => t.ref === v.ref)) throw new Error(`No. bukti ${v.ref} sudah dipakai`);
      return {label: `${v.ref} · ${e.name}`, mode: 'baru', apply() { const r = {id: uid(), created: Date.now(), empId: e.id, date: v.date, ref: v.ref, amount: v.amount, accountId: a.id, note: v.note}; state.kasbons.push(r); FORMS.kasbons.after(r); log('tambah', 'kasbons', r.id, v.ref); }};
    }},
  accounts: {title: 'Akun kas & bank', group: 'Keuangan', roles: [], update: true, desc: 'Akun kas, bank, dan saldo awalnya.',
    cols: [C('code', 'Kode', 'text', {max: 20, ex: '1-103'}), R('name', 'Nama Akun', 'text', {ex: 'Bank BSI'}), C('opening', 'Saldo Awal (Rp)', 'money', {neg: true, ex: 10000000})],
    row: master('accounts', 'akun', () => ({code: '', name: '', opening: 0}), (r, cur) => { if (state.lockedUntil && r.opening !== (cur?.opening || 0)) throw new Error('Saldo awal tidak bisa diisi setelah tutup buku; catat sebagai transaksi setoran'); })},
  tx: {title: 'Transaksi kas', group: 'Keuangan', roles: [], desc: 'Pemasukan, pengeluaran, dan mutasi antarakun.',
    cols: [R('date', 'Tanggal', 'date', {ex: '31/10/2026'}), C('ref', 'No. Bukti', 'text', {max: 40, ex: 'BKK-2610-001', note: 'Kosong berarti dibuat otomatis.'}), R('type', 'Jenis', 'enum', {opts: TXT, ex: 'Pengeluaran'}), R('account', 'Akun', 'text', {list: 'akun', ex: 'Kas'}), C('to', 'Akun Tujuan', 'text', {list: 'akun', note: 'Wajib untuk mutasi.'}), C('cat', 'Kategori', 'text', {list: 'kategori', ex: '5-301', note: 'Kode atau nama kategori. Wajib selain mutasi.'}), R('amount', 'Jumlah (Rp)', 'money', {ex: 1500000}), C('desc', 'Uraian', 'text', {max: 500, ex: 'Sewa kantor Oktober'}), C('center', 'Pusat Biaya', 'text')],
    row(v, x) {
      noLock(v.date); if (!(v.amount > 0)) throw new Error('Jumlah harus lebih dari 0');
      const a = accRef(v.account), to = v.type === 'transfer' ? accRef(v.to, 'Akun tujuan') : null, cat = v.type === 'transfer' ? null : catRef(v.cat, v.type);
      if (to?.id === a.id) throw new Error('Akun asal dan tujuan harus berbeda');
      const center = v.center ? ref(state.centers, v.center, 'Pusat biaya', 'code', 'name') : null;
      txRefCheck(v, x);
      const isi = {type: v.type, date: v.date, amount: v.amount, accountId: a.id, desc: v.desc, categoryId: cat?.id || null, toAccountId: to?.id || null}, warn = XL.txKembar(isi, v, x);
      return {label: `${v.ref || 'Otomatis'} · ${rp(v.amount)}`, mode: 'baru', ...(warn && {warn, kembar: true}), apply() {
        let r = v.ref;
        if (!r) { const base = nextRef(v.type, v.date), pre = base.slice(0, base.lastIndexOf('-') + 1); let n = parseInt(base.slice(pre.length)); r = base; while (x.refs.has(norm(r))) r = pre + String(++n).padStart(3, '0'); }
        const {type, date, ...lain} = isi, t = {id: uid(), created: Date.now(), type, date, ref: r, ...lain}; if (center) t.centerId = center.id;
        state.tx.push(t); log('tambah', 'transaksi', t.id, txSummary(t));
      }};
    }},
  debts: {title: 'Piutang & utang', group: 'Keuangan', roles: [], desc: 'Tagihan dan kewajiban yang belum lunas, termasuk saldo lama.',
    cols: [R('kind', 'Jenis', 'enum', {opts: DEBT, ex: 'Piutang'}), R('party', 'Pihak', 'text', {ex: 'PT Maju Bersama'}), C('ref', 'No. Faktur', 'text', {max: 40, ex: 'INV-001'}), R('date', 'Tanggal', 'date', {ex: '01/10/2026'}), C('due', 'Jatuh Tempo', 'date', {ex: '31/10/2026'}), R('amount', 'Nilai (Rp)', 'money', {ex: 2500000}), R('cat', 'Kategori', 'text', {list: 'kategori', ex: '4-101'}), C('desc', 'Uraian', 'text', {max: 500})],
    row: v => { noLock(v.date); if (!(v.amount > 0)) throw new Error('Nilai harus lebih dari 0'); if (v.due && v.due < v.date) throw new Error('Jatuh tempo tidak boleh sebelum tanggal'); const c = catRef(v.cat, v.kind === 'piutang' ? 'in' : 'out'); if (v.ref && state.debts.some(d => d.kind === v.kind && d.ref === v.ref)) throw new Error(`No. faktur ${v.ref} sudah ada`); return {label: `${v.party} · ${rp(v.amount)}`, mode: 'baru', apply() { const d = {id: uid(), created: Date.now(), kind: v.kind, party: v.party, ref: v.ref, date: v.date, due: v.due, amount: v.amount, categoryId: c.id, desc: v.desc}; state.debts.push(d); log('tambah', v.kind, d.id, debtSummary(d)); }}; }},
  assets: {title: 'Aset tetap', group: 'Keuangan', roles: [], update: true, desc: 'Daftar aset tetap dan dasar penyusutannya.',
    cols: [R('name', 'Nama Aset', 'text', {ex: 'Mobil Operasional'}), C('code', 'Kode', 'text', {max: 30}), R('date', 'Tanggal Perolehan', 'date', {ex: '15/01/2025'}), R('cost', 'Harga Perolehan (Rp)', 'money', {ex: 200000000}), R('group', 'Kelompok', 'enum', {opts: labelOf(ASSET_GROUPS), ex: ASSET_GROUPS[2][0]}), C('life', 'Masa Manfaat (bulan)', 'int', {note: 'Wajib untuk kelompok Lainnya.'}), C('residual', 'Nilai Sisa (Rp)', 'money', {ex: 0}), C('opening', 'Aset Lama', 'bool', {ex: 'Ya', note: 'Ya bila belum tercatat lewat transaksi kategori aset.'})],
    row: master('assets', 'assets', () => ({created: Date.now(), name: '', code: '', date: '', cost: 0, life: 0, residual: 0, group: '0', opening: false}), (r, cur) => { noLock(r.date); if (cur) noLock(cur.date); const e = FORMS.assets.prep(r); if (e) throw new Error(e); })},
  journals: {title: 'Jurnal manual', group: 'Keuangan', roles: [], desc: 'Jurnal penyesuaian dengan akun debit dan kredit.',
    cols: [R('date', 'Tanggal', 'date', {ex: '31/10/2026'}), R('ref', 'No. Bukti', 'text', {max: 40, ex: 'JM-2610-001'}), R('drCode', 'Akun Debit', 'text', {list: 'kodeAkun', ex: '5-901'}), R('crCode', 'Akun Kredit', 'text', {list: 'kodeAkun', ex: '5-305'}), R('amount', 'Jumlah (Rp)', 'money', {ex: 100000}), C('desc', 'Uraian', 'text', {max: 500})],
    row(v, x) {
      noLock(v.date); const k = norm(v.ref), list = chartList();
      if (x.seen.has(k)) throw new Error(`No. bukti sama dengan baris ${x.seen.get(k)}`); x.seen.set(k, x.line);
      if (state.journals.some(j => j.ref === v.ref)) throw new Error(`No. bukti ${v.ref} sudah dipakai`);
      for (const c of [v.drCode, v.crCode]) if (!list.some(a => a.id === c)) throw new Error(`Kode akun ${c} tidak ada di daftar`);
      const d = {date: v.date, ref: v.ref, drCode: v.drCode, crCode: v.crCode, amount: v.amount, desc: v.desc}, e = FORMS.journals.prep(d); if (e) throw new Error(e);
      return {label: `${v.ref} · ${rp(v.amount)}`, mode: 'baru', apply() { const r = {id: uid(), created: Date.now(), ...d}; state.journals.push(r); log('tambah', 'journals', r.id, v.ref); }};
    }},
  budgets: {title: 'Anggaran', group: 'Keuangan', roles: [], update: true, desc: 'Anggaran tahunan per kategori.',
    cols: [R('year', 'Tahun', 'int', {ex: 2026}), R('cat', 'Kategori', 'text', {list: 'kategori', ex: '5-301'}), R('amount', 'Anggaran (Rp)', 'money', {ex: 60000000})],
    row(v, x) {
      const y = String(v.year); if (!/^\d{4}$/.test(y)) throw new Error('Tahun harus 4 angka');
      const c = catRef(v.cat), k = y + c.id; if (c.lr === false) throw new Error(`Kategori ${c.name} bukan pendapatan atau beban, jadi tidak bisa dianggarkan`); if (x.seen.has(k)) throw new Error(`Sama dengan baris ${x.seen.get(k)}`); x.seen.set(k, x.line);
      const cur = state.budgets.find(b => b.year === y && b.categoryId === c.id); if (cur && !x.update) return {skip: 'Sudah ada, dilewati'};
      return {label: `${y} · ${c.name}`, mode: cur ? 'ubah' : 'baru', apply() { if (cur) cur.amount = v.amount; else state.budgets.push({id: uid(), year: y, categoryId: c.id, amount: v.amount}); log(cur ? 'ubah' : 'tambah', 'budgets', cur?.id || '', `${y} · ${c.name}`); }};
    }},
};
const ugAllowed = key => { const r = company?.role || 'owner'; return ['owner', 'finance'].includes(r) || UNGGAH[key].roles.includes(r); };
const ugKinds = () => Object.keys(UNGGAH).filter(ugAllowed);

/* ---------- Menyusun file template ---------- */
const xe = s => String(s ?? '').replace(/[^\t\n\r\x20-퟿-�]/g, '').replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
const colName = i => { let s = ''; for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + (i - 1) % 26) + s; return s; };
const xCell = (ref_, v, s = 0) => typeof v === 'number' ? `<c r="${ref_}" s="${s}"><v>${v}</v></c>` : v === '' || v === undefined ? `<c r="${ref_}" s="${s}"/>` : `<c r="${ref_}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${xe(v)}</t></is></c>`;
const xRow = (n, cells, s) => `<row r="${n}">${cells.map((v, i) => xCell(colName(i) + n, v, typeof s === 'function' ? s(i) : s)).join('')}</row>`;
const XS = {head: 1, headReq: 2, text: 3, date: 4, money: 5, qty: 6, title: 7, wrap: 8, tableHead: 9};
const colStyle = c => c.t === 'date' ? XS.date : c.t === 'money' ? XS.money : ['qty', 'pct', 'int'].includes(c.t) ? XS.qty : XS.text;
const colFormat = c => ({date: 'Tanggal, contoh 31/12/2026', money: 'Angka tanpa titik atau Rp', int: 'Angka bulat', qty: 'Angka', pct: 'Angka 0 sampai 100', bool: 'Ya atau Tidak', enum: 'Pilih dari daftar', digits: 'Teks angka'}[c.t] || (c.list ? 'Pilih dari daftar atau ketik' : 'Teks'));
const XL_STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/></numFmts>
<fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FF1F2937"/><name val="Calibri"/></font><font><b/><sz val="15"/><color rgb="FF14304A"/><name val="Calibri"/></font></fonts>
<fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF14304A"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF5B700"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE5E7EB"/></patternFill></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFD1D5DB"/></left><right style="thin"><color rgb="FFD1D5DB"/></right><top style="thin"><color rgb="FFD1D5DB"/></top><bottom style="thin"><color rgb="FFD1D5DB"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="10"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="0" fontId="2" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/></cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
function templateFiles(key) {
  const s = UNGGAH[key], X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>', NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
  const lists = [], validations = [];
  s.cols.forEach((c, i) => {
    const vals = c.t === 'bool' ? ['Ya', 'Tidak'] : c.t === 'enum' ? Object.values(c.opts) : c.list ? LISTS[c.list]() : null;
    if (!vals?.length) return;
    lists.push([c.h, vals]);
    const col = colName(lists.length - 1), range = `${colName(i)}2:${colName(i)}${XL_TEMPLATE_ROWS + 1}`, strict = c.t === 'bool' || c.t === 'enum' ? 1 : 0;
    validations.push(`<dataValidation type="list" allowBlank="1" showErrorMessage="${strict}" errorTitle="Pilihan tidak ada" error="Pilih salah satu dari daftar." sqref="${range}"><formula1>Daftar!$${col}$2:$${col}$${vals.length + 1}</formula1></dataValidation>`);
  });
  const data = `${X}<worksheet ${NS}><sheetViews><sheetView workbookViewId="0" tabSelected="1"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>
<cols>${s.cols.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.max(14, Math.min(34, c.h.length + 5))}" style="${colStyle(c)}" customWidth="1"/>`).join('')}</cols>
<sheetData><row r="1" ht="32" customHeight="1">${s.cols.map((c, i) => xCell(colName(i) + 1, c.h + (c.req ? ' *' : ''), c.req ? XS.headReq : XS.head)).join('')}</row></sheetData>${validations.length ? `<dataValidations count="${validations.length}">${validations.join('')}</dataValidations>` : ''}</worksheet>`;
  const guide = [xRow(1, [`Template ${s.title}`], XS.title), xRow(2, [s.desc]),
    xRow(3, [`Isi lembar Data mulai baris 2. Kolom kuning bertanda * wajib diisi. Jangan mengubah judul kolom. Paling banyak ${XL_MAX_ROWS.toLocaleString('id-ID')} baris per file.`]),
    xRow(5, ['Kolom', 'Wajib', 'Cara mengisi', 'Keterangan', 'Contoh'], XS.tableHead),
    ...s.cols.map((c, i) => xRow(6 + i, [c.h, c.req ? 'Wajib' : 'Boleh kosong', colFormat(c), c.note || '', c.ex ?? ''], XS.wrap))].join('');
  const sheet2 = `${X}<worksheet ${NS}><sheetFormatPr defaultRowHeight="15"/><cols><col min="1" max="1" width="30" customWidth="1"/><col min="2" max="2" width="14" customWidth="1"/><col min="3" max="3" width="28" customWidth="1"/><col min="4" max="4" width="52" customWidth="1"/><col min="5" max="5" width="26" customWidth="1"/></cols><sheetData>${guide}</sheetData></worksheet>`;
  const depth = Math.max(0, ...lists.map(l => l[1].length)), rows = [lists.length ? xRow(1, lists.map(l => l[0]), XS.tableHead) : ''];
  for (let r = 0; r < depth; r++) rows.push(`<row r="${r + 2}">${lists.map((l, i) => r < l[1].length ? xCell(colName(i) + (r + 2), l[1][r]) : '').join('')}</row>`);
  const sheet3 = `${X}<worksheet ${NS}><sheetFormatPr defaultRowHeight="15"/>${lists.length ? `<cols><col min="1" max="${lists.length}" width="28" customWidth="1"/></cols>` : ''}<sheetData>${rows.join('')}</sheetData></worksheet>`;
  const R_ = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', P = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
  return [['[Content_Types].xml', `${X}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${P}.sheet.main+xml"/>${[1, 2, 3].map(n => `<Override PartName="/xl/worksheets/sheet${n}.xml" ContentType="${P}.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="${P}.styles+xml"/></Types>`],
    ['_rels/.rels', `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R_}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${X}<workbook ${NS} xmlns:r="${R_}"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/><sheet name="Petunjuk" sheetId="2" r:id="rId2"/><sheet name="Daftar" sheetId="3" r:id="rId3"/></sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${[1, 2, 3].map(n => `<Relationship Id="rId${n}" Type="${R_}/worksheet" Target="worksheets/sheet${n}.xml"/>`).join('')}<Relationship Id="rId4" Type="${R_}/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', XL_STYLES], ['xl/worksheets/sheet1.xml', data], ['xl/worksheets/sheet2.xml', sheet2], ['xl/worksheets/sheet3.xml', sheet3]];
}
const templateBytes = key => zipStore(templateFiles(key));

/* ---------- Ekspor paket SPJ ke Excel ----------
   Teks sama dengan cetakan; lembar surat merujuk ke lembar Data. Jumlah baris mengikuti invoice dan penumpang. */
Object.assign(XL, {
  // Satu sel: angka, teks (inlineStr, jadi "=..." tetap teks), rumus {f, v} beserta hasilnya, atau {bagian}: potongan teks bergaya sendiri
  sel(ref, v, s) {
    if (v?.bagian) return `<c r="${ref}" s="${s}" t="inlineStr"><is>${v.bagian.map(({teks, g}) => `<r><rPr>${g.b ? '<b/>' : ''}${g.i ? '<i/>' : ''}<sz val="${g.sz}"/><color rgb="FF${g.warna}"/><rFont val="${g.huruf || 'Segoe UI'}"/></rPr><t xml:space="preserve">${xe(teks)}</t></r>`).join('')}</is></c>`;
    if (v?.f) return typeof v.v === 'number' ? `<c r="${ref}" s="${s}"><f>${xe(v.f)}</f><v>${v.v}</v></c>` : `<c r="${ref}" s="${s}" t="str"><f>${xe(v.f)}</f><v>${xe(v.v)}</v></c>`;
    if (v === '' || v == null) return `<c r="${ref}" s="${s}"/>`;
    return typeof v === 'number' ? `<c r="${ref}" s="${s}"><v>${v}</v></c>` : `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${xe(v)}</t></is></c>`;
  },
  // Perkiraan lebar teks: huruf kapital lebih lebar, tanda baca dan huruf tipis lebih sempit
  lebar: t => Array.from(t).reduce((x, c) => x + (/[\s.,:;·'()ijlIJ-]/.test(c) ? 0.55 : /[MW%]/.test(c) ? 1.6 : /\p{Lu}/u.test(c) ? 1.27 : 1), 0),
  // Jumlah baris setelah pemenggalan per kata (spasi tak terputus tidak dipenggal)
  baris(t, muat) {
    let n = 1, isi = 0;
    for (const kata of t.split(' ')) {
      const w = XL.lebar(kata);
      if (isi && isi + 0.55 + w > muat) { n++; isi = 0; }
      n += Math.max(0, Math.ceil(w / muat) - 1); isi += (isi ? 0.55 : 0) + w;
    }
    return n;
  },
  // Buku kerja kecil: gaya didaftarkan saat dipakai
  buku() {
    const fonts = [], fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'], borders = [], xfs = [];
    const id = (list, x) => { const i = list.indexOf(x); return i < 0 ? list.push(x) - 1 : i; };
    const gaya = (g = {}) => {
      const sisi = n => (g[n] ? `<${n} style="${g[n][0]}"><color rgb="FF${g[n][1]}"/></${n}>` : `<${n}/>`);
      const f = id(fonts, `<font>${g.b ? '<b/>' : ''}${g.i ? '<i/>' : ''}${g.u ? '<u/>' : ''}<sz val="${g.sz || 10}"/><color rgb="FF${g.warna || '222222'}"/><name val="${g.huruf || 'Segoe UI'}"/></font>`);
      const l = g.isi ? id(fills, `<fill><patternFill patternType="solid"><fgColor rgb="FF${g.isi}"/></patternFill></fill>`) : 0;
      const b = id(borders, `<border>${['left', 'right', 'top', 'bottom'].map(sisi).join('')}<diagonal/></border>`);
      return id(xfs, `<xf numFmtId="${g.fmt || 0}" fontId="${f}" fillId="${l}" borderId="${b}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="${g.rata || 'left'}" vertical="${g.tegak || 'top'}" ${g.lurus ? '' : 'wrapText="1"'}${g.indent ? ` indent="${g.indent}"` : ''}/></xf>`);
    };
    gaya({sz: 11}); // huruf dasar buku: Segoe UI 11 membuat ukuran cetak Excel mendekati 1:1
    const daftar = (tag, xs) => `<${tag} count="${xs.length}">${xs.join('')}</${tag}>`;
    return {gaya, lembar: [], styles: () => '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
      + '<numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;Rp&quot;#,##0;&quot;− Rp&quot;#,##0"/></numFmts>' + daftar('fonts', fonts) + daftar('fills', fills) + daftar('borders', borders)
      + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' + daftar('cellXfs', xfs)
      + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'};
  },
  // Satu lembar: isi(baris, kolomAwal, kolomAkhir, nilai, gaya); tinggi baris dihitung dari panjang teks
  lembar(buku, name, cols, opsi = {}) {
    const rows = [], merges = [], gambar = [];
    const s = {name, cols, rows, merges, gambar, ...opsi,
      isi(r, a, b, v, g) {
        const n = buku.gaya(g), row = rows[r] ||= {sel: [], ht: 0}, teks = String((v?.f ? v.v : v) ?? '');
        for (let c = a; c <= b; c++) row.sel[c] = XL.sel(colName(c) + r, c === a ? v : '', n);
        if (b > a) merges.push(`${colName(a)}${r}:${colName(b)}${r}`);
        const sz = g?.sz || 10, muat = Math.max(1, cols.slice(a, b + 1).reduce((x, y) => x + y, 0) * 9.9 / sz * (g?.b ? 0.92 : 1));
        const baris = teks.split('\n').reduce((x, y) => x + XL.baris(y, muat), 0);
        row.ht = Math.max(row.ht, g?.min || 0, Math.min(409, baris * (Math.ceil(sz * 1.774) + 0.5) * 0.75 + 2.5));
      },
      tinggi(r, ht) { (rows[r] ||= {sel: [], ht: 0}).ht = ht; }};
    buku.lembar.push(s);
    return s;
  },
  // Surat tegak muat satu halaman selama skalanya masih terbaca (≥ 80%: 980 pt); lebih panjang dari itu ditambah halaman
  lembarXml(s, i) {
    const hal = s.mendatar ? 0 : Math.max(1, Math.ceil(s.rows.reduce((x, y) => x + y.ht, 0) / 980));
    const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet ${NS}>${s.tata ? '' : '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>'}`
      + `<dimension ref="A1:${colName(s.cols.length - 1)}${s.rows.length - 1}"/><sheetViews><sheetView showGridLines="0"${i ? '' : ' tabSelected="1"'} workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/>`
      + `<cols>${s.cols.map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${w * 7 / 8}" customWidth="1"/>`).join('')}</cols>`
      + `<sheetData>${s.rows.map((x, r) => `<row r="${r}" ht="${x.ht.toFixed(2)}" customHeight="1">${x.sel.join('')}</row>`).join('')}</sheetData>`
      + (s.merges.length ? `<mergeCells count="${s.merges.length}">${s.merges.map(m => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : '')
      + (s.tata ? '<pageMargins left="0.245" right="0" top="0.25" bottom="0.1" header="0" footer="0"/><pageSetup paperSize="9" scale="100" orientation="portrait"/>' + (s.pisah.length ? `<rowBreaks count="${s.pisah.length}" manualBreakCount="${s.pisah.length}">${s.pisah.map(r => `<brk id="${r}" max="16383" man="1"/>`).join('')}</rowBreaks>` : '')
        : `<printOptions horizontalCentered="1"/><pageMargins left="0.4" right="0.4" top="0.4" bottom="0.4" header="0.2" footer="0.2"/><pageSetup paperSize="9" fitToWidth="1" fitToHeight="${hal}" orientation="${s.mendatar ? 'landscape' : 'portrait'}"/>`)
      + `${s.gambar.length ? '<drawing r:id="rId1"/>' : ''}</worksheet>`;
  },
  // Gambar {png, alt, r, c, dx, dy, w, h} dalam piksel, ditambatkan ke satu sel
  gambarXml(s) {
    const px = v => Math.round(v * 9525);
    const pic = (g, i) => `<xdr:oneCellAnchor><xdr:from><xdr:col>${g.c}</xdr:col><xdr:colOff>${px(g.dx)}</xdr:colOff><xdr:row>${g.r - 1}</xdr:row><xdr:rowOff>${px(g.dy)}</xdr:rowOff></xdr:from><xdr:ext cx="${px(g.w)}" cy="${px(g.h)}"/>`
      + `<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${i + 2}" name="${xe(g.alt)}" descr="${xe(g.alt)}"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId${i + 1}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>`
      + `<xdr:spPr><a:xfrm${g.putar ? ` rot="${Math.round(((g.putar % 360) + 360) % 360 * 60000)}"` : ''}><a:off x="0" y="0"/><a:ext cx="${px(g.w)}" cy="${px(g.h)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor>`;
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
      + s.gambar.map(pic).join('') + '</xdr:wsDr>';
  },
  // Berkas .xlsx utuh; gambar yang sama disimpan sekali
  bukuBytes(buku) {
    const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>', R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', P = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
    const rels = xs => `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${xs.map(([t, target], i) => `<Relationship Id="rId${i + 1}" Type="${R}/${t}" Target="${target}"/>`).join('')}</Relationships>`;
    const bagian = (path, jenis) => `<Override PartName="/xl/${path}" ContentType="${jenis}"/>`;
    const L = buku.lembar, media = [...new Set(L.flatMap(s => s.gambar.map(g => g.png)))], berGambar = L.filter(s => s.gambar.length);
    return zipStore([
      ['[Content_Types].xml', `${X}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>`
        + bagian('workbook.xml', P + '.sheet.main+xml') + L.map((s, i) => bagian(`worksheets/sheet${i + 1}.xml`, P + '.worksheet+xml')).join('')
        + berGambar.map((s, i) => bagian(`drawings/drawing${i + 1}.xml`, 'application/vnd.openxmlformats-officedocument.drawing+xml')).join('') + bagian('styles.xml', P + '.styles+xml') + '</Types>'],
      ['_rels/.rels', rels([['officeDocument', 'xl/workbook.xml']])],
      ['xl/workbook.xml', `${X}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${R}"><sheets>${L.map((s, i) => `<sheet name="${xe(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>`
        + `<definedNames>${L.map((s, i) => `<definedName name="_xlnm.Print_Area" localSheetId="${i}">'${xe(s.name)}'!$A$1:$${colName(s.cols.length - 1)}$${s.rows.length - 1}</definedName>`).join('')}</definedNames></workbook>`],
      ['xl/_rels/workbook.xml.rels', rels([...L.map((s, i) => ['worksheet', `worksheets/sheet${i + 1}.xml`]), ['styles', 'styles.xml']])],
      ['xl/styles.xml', buku.styles()],
      ...L.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, XL.lembarXml(s, i)]),
      ...berGambar.flatMap((s, i) => [
        [`xl/worksheets/_rels/sheet${L.indexOf(s) + 1}.xml.rels`, rels([['drawing', `../drawings/drawing${i + 1}.xml`]])],
        [`xl/drawings/drawing${i + 1}.xml`, XL.gambarXml(s)],
        [`xl/drawings/_rels/drawing${i + 1}.xml.rels`, rels(s.gambar.map(g => ['image', `../media/image${media.indexOf(g.png) + 1}.png`]))]]),
      ...media.map((m, i) => [`xl/media/image${i + 1}.png`, m])]);
  },
  // Gambar profil (PNG/JPEG/WebP) menjadi PNG, supaya terbuka di semua versi Excel
  async png(src) {
    if (!LOGO_RE.test(src || '')) return null;
    const img = new Image(); img.src = src; await img.decode();
    const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; c.getContext('2d').drawImage(img, 0, 0);
    const blob = await new Promise(ok => { c.toBlob(ok, 'image/png'); });
    return {png: new Uint8Array(await blob.arrayBuffer()), rasio: c.width / c.height};
  },
});
// Isi lembar paket SPJ (P-0326)
Object.assign(XL, {
  SPJ_GAYA: {
    kecil: {sz: 8.5, warna: '666666'}, isi: {sz: 10}, tebal: {sz: 10, b: 1}, thData: {sz: 9, b: 1, warna: '142E70', bottom: ['medium', '142E70']},
    kuning: {sz: 10, isi: 'FFF7D6', bottom: ['thin', 'D9D9D9']}, tetap: {sz: 10, isi: 'F2F2F2', bottom: ['thin', 'D9D9D9']},
  },
  // Rujukan ke lembar Data; sel kosong tetap kosong (bukan 0)
  spjRef: (sel, v) => (typeof v === 'number' ? {f: `Data!${sel}`, v} : {f: `IF(Data!${sel}="","",Data!${sel})`, v: v || ''}),
  // Lembar Data: isian surat, tabel invoice, tabel penumpang. Mengembalikan alamat selnya
  spjData(buku, rows, h, total, lunas) {
    const G = XL.SPJ_GAYA, s = XL.lembar(buku, 'Data', [2, 38, 34, 20, 18, 16, 14, 26, 14, 24, 12, 24, 24], {mendatar: true}), at = {}, tgl = v => (v ? DLG.spjTgl(v) : '');
    s.isi(1, 1, 12, 'DATA PAKET SPJ', {sz: 14, b: 1, warna: '142E70'});
    s.isi(2, 1, 12, 'Sel kuning boleh diubah; lembar lain mengikuti. Sel abu-abu berasal dari invoice di aplikasi: ubah di aplikasi lalu unduh lagi.', G.kecil);
    let r = 4;
    const f = (k, label, v, g = G.kuning) => { s.isi(r, 1, 1, label, G.isi); s.isi(r, 2, 4, v, g); at[k] = {sel: `$C$${r}`, v}; r++; };
    f('no', 'No. SPJ', h.no, G.tetap); f('kwt', 'No. kuitansi', h.no && lunas ? h.no.replace('SPJ', 'KWT') : '', G.tetap); f('date', 'Tanggal SPJ / kuitansi', tgl(h.date));
    f('to', 'Kepada (instansi)', h.to); f('addr', 'Alamat', h.addr); f('person', 'Pelaksana', h.person); f('nip', 'NIP/NIK', h.nip); f('dest', 'Tujuan perjalanan dinas', h.dest);
    f('range', 'Tanggal berangkat – kembali', DLG.spjRentang(h)); f('basis', 'Dasar (Surat Tugas/SPT No. & tgl)', h.basis);
    f('from', 'Telah terima dari (kuitansi)', h.to || rows[0].t.party); f('forText', 'Untuk pembayaran (kuitansi)', DLG.spjUntuk(rows, h)); f('place', 'Tempat terbit kuitansi', h.place);
    f('refs', 'No. invoice', DLG.spjRefs(rows), G.tetap); f('status', 'Status', lunas ? 'LUNAS' : 'BELUM LUNAS', G.tetap); f('kata', 'Terbilang', DLG.spjKata(total), G.tetap);
    r++;
    const K = [['ref', 'No. invoice'], ['flight', 'Penerbangan / uraian'], ['date', 'Tanggal invoice'], ['pax', 'Penumpang'], ['due', 'Total (Rp)'], ['code', 'Kode booking'], ['air', 'Maskapai · nomor'], ['dep', 'Jam berangkat'], ['org', 'Kota asal'], ['arr', 'Jam tiba'], ['des', 'Kota tujuan'], ['bag', 'Fasilitas / bagasi']], tetap = {ref: 1, date: 1, pax: 1, due: 1, air: 1};
    K.forEach(([, x], c) => s.isi(r, c + 1, c + 1, x, G.thData));
    const awal = ++r;
    at.inv = rows.map(({t, x}) => {
      const o = {...x, ref: t.ref, flight: x.flight || DLG.spjPos(t)[0] || '', date: DLG.spjTgl(t.date), due: DLG.invNums(t).due};
      const sel = K.map(([k], c) => { s.isi(r, c + 1, c + 1, o[k] || '', k === 'due' ? {...G.tetap, fmt: 3, rata: 'right'} : tetap[k] || (k === 'flight' && !x.flight) ? G.tetap : G.kuning); return [k, {sel: `$${colName(c + 1)}$${r}`, v: o[k] || ''}]; });
      r++;
      return Object.fromEntries(sel);
    });
    s.isi(r, 1, 4, 'Total', G.tebal);
    s.isi(r, 5, 5, {f: `SUM(F${awal}:F${r - 1})`, v: total}, {...G.tebal, fmt: 3, rata: 'right'});
    at.total = {sel: `$F$${r}`, v: total};
    r += 2;
    ['No. invoice', 'Nama penumpang', 'No. e-tiket'].forEach((x, c) => s.isi(r, c + 1, c + 1, x, G.thData));
    r++;
    at.pax = rows.map(({t, x}) => {
      const nama = DLG.spjNames(x.names || ''), tiket = DLG.spjNames(x.tickets || '', /[,;\n]+/);
      return Array.from({length: Math.max(nama.length, tiket.length)}, (_, i) => {
        s.isi(r, 1, 1, t.ref, G.tetap); s.isi(r, 2, 2, nama[i], G.kuning); s.isi(r, 3, 3, tiket[i], G.kuning);
        return {nama: {sel: `$C$${r}`, v: nama[i] || ''}, tiket: {sel: `$D$${r++}`, v: tiket[i] || ''}};
      });
    });
    return at;
  },
  // Beberapa sel Data dalam satu sel; sel yang kosong dilewati bersama pemisahnya. utuh: spasi dalam nama tak terputus
  spjGabung(xs, pisah, utuh) {
    const P = pisah === '\n' ? 'CHAR(10)' : `"${pisah}"`, isi = p => (utuh ? `SUBSTITUTE(Data!${p.sel}," ","\u00a0")` : 'Data!' + p.sel);
    return {f: `MID(${xs.map(p => `IF(Data!${p.sel}="","",${P}&${isi(p)})`).join('&')},${pisah.length + 1},9999)`, v: xs.map(p => (utuh ? p.v.replace(/ /g, '\u00a0') : p.v)).filter(Boolean).join(pisah)};
  },
  // ----- Lembar surat dibaca dari tata letak cetakan, jadi posisi, huruf, dan garisnya sama -----
  // Jarak (px) dari tepi atas / bawah sel ke garis dasar huruf menurut ukuran huruf (pt); diukur dari cetakan Excel
  HURUF: {8: [12.6, 5.3], 8.5: [12.9, 5.5], 8.8: [14.2, 5.8], 9: [14.6, 6.2], 9.5: [14.4, 6.7], 10: [15.4, 7.2], 10.5: [16, 7.6], 11: [16.1, 8], 12: [18, 8.1], 12.5: [18.4, 8.6], 18: [26.7, 11.2], 22: [33.1, 13.4], 24: [35.2, 14.5]},
  hex: w => (w.match(/[\d.]+/g) || []).slice(0, 3).map(x => (+x).toString(16).padStart(2, '0')).join('').toUpperCase(),
  tampakWarna: w => !/, 0\)$|transparent/.test(w),
  // Halaman cetak disusun di bingkai tersembunyi dengan gaya cetak yang sama
  async bingkai(hal) {
    const f = el('iframe', {title: 'Tata letak SPJ', srcdoc: '<!DOCTYPE html>', 'aria-hidden': 'true', tabindex: '-1', style: 'position:fixed;left:-9999px;top:0;width:900px;height:1200px;border:0;visibility:hidden'});
    await new Promise(ok => { f.onload = ok; document.body.append(f); }); // <!DOCTYPE html>: tanpa mode lama peramban
    const d = f.contentDocument, gaya = d.createElement('style'), isi = d.createElement('div');
    gaya.textContent = [...document.querySelectorAll('style[media=print]')].map(x => x.textContent.replace(/@media print/g, '@media all')).join('') + 'html,body{margin:0;background:none}.spj{text-rendering:geometricPrecision;width:793.7px}.spj-hal{position:absolute;left:68px;top:37px}.spj-in{left:68.03px;top:68.03px;width:657.64px!important}.spj-tf{left:0;top:0;width:793.7px!important}';
    d.head.append(gaya); isi.className = 'spj'; isi.append(...hal); d.body.append(isi);
    await Promise.all([...d.images].map(x => x.decode().catch(() => {})));
    return f;
  },
  // Potongan teks per baris layar dari satu simpul teks
  tataTeks(n, T) {
    const p = n.parentElement, C = p.ownerDocument.defaultView.getComputedStyle(p), px = parseFloat(C.fontSize), arial = /^Arial/.test(C.fontFamily), W = p.ownerDocument.createRange(), hasil = [];
    let akhir = null;
    for (const m of n.data.matchAll(/[^\s\u00a0]+[ \u00a0]*/g)) {
      W.setStart(n, m.index); W.setEnd(n, m.index + m[0].trimEnd().length);
      const r = W.getClientRects()[0]; if (!r) continue;
      const kata = C.textTransform === 'uppercase' ? m[0].toUpperCase() : m[0];
      if (akhir && Math.abs(akhir.top - r.top) < 2) { akhir.teks += kata; akhir.kata.push([kata, r.left]); akhir.x1 = r.right; continue; }
      akhir = {teks: kata, kata: [[kata, r.left]], top: r.top, x0: r.left, x1: r.right, b: Math.round(r.top + Math.round(px * (arial ? 0.905 : 1.079)))}; hasil.push(akhir);
    }
    const w = +C.fontWeight, g = {sz: Math.round(px * 7.5) / 10, warna: XL.hex(C.color), b: w > 600 ? 1 : 0, i: C.fontStyle === 'italic' ? 1 : 0, huruf: arial ? 'Arial' : w === 600 ? 'Segoe UI Semibold' : '', u: p.closest('.spj-nama') ? 1 : 0}, renggang = parseFloat(C.letterSpacing) || 0;
    hasil.forEach(x => T.teks.push({...x, g, p, renggang}));
  },
  // Garis tepi dan warna latar satu elemen; garis tegak utuh digambar sebagai kolom berwarna, karena Excel kerap tidak mencetak garis tepi tegak di samping kolom sempit
  tataKotak(e, C, T) {
    const r = e.getBoundingClientRect(), k = {x0: Math.round(r.left), x1: Math.round(r.right), y0: Math.round(r.top), y1: Math.round(r.bottom)}, lipat = C.borderCollapse === 'collapse' && /^T[DH]$/.test(e.tagName);
    if (XL.tampakWarna(C.backgroundColor)) T.isi.push({...k, warna: XL.hex(C.backgroundColor)});
    for (const s of ['Top', 'Right', 'Bottom', 'Left']) {
      const w = parseFloat(C[`border${s}Width`]), jenis = C[`border${s}Style`], warna = XL.hex(C[`border${s}Color`]);
      if (!w || jenis === 'none') continue;
      const tepi = {Top: 'y0', Bottom: 'y1', Left: 'x0', Right: 'x1'}[s], di = Math.round(k[tepi] - (/^[BR]/.test(s) && !lipat ? w : 0));
      if (/^[LR]/.test(s) && jenis === 'solid') T.isi.push({...k, x0: di, x1: di + Math.max(1, Math.round(w)), warna, tegak: true});
      else T.garis.push({...k, x1: k.x1 - (jenis === 'solid' ? 0 : 1), datar: /^[TB]/.test(s), di, gaya: jenis === 'solid' ? (w >= 2 ? 'medium' : 'thin') : jenis, warna});
    }
  },
  tataGambar(e, C, T) {
    const r = e.getBoundingClientRect(), k = Math.min(e.offsetWidth / e.naturalWidth, e.offsetHeight / e.naturalHeight), w = e.naturalWidth * k, h = e.naturalHeight * k, putar = +(e.className === 'inv2-stempel' && -8);
    T.gambar.push({src: e.src, alt: e.alt, w, h, putar, x: (r.left + r.right - w) / 2, y: (r.top + r.bottom - h) / 2, z: +C.zIndex || 0});
  },
  tata(hal) {
    const T = {teks: [], garis: [], isi: [], gambar: [], utuh: []}, W = hal.ownerDocument.defaultView;
    for (const e of [hal, ...hal.querySelectorAll('*')]) {
      const C = W.getComputedStyle(e);
      if (e.tagName === 'IMG') XL.tataGambar(e, C, T); else XL.tataKotak(e, C, T);
      if (/avoid/.test(C.breakInside)) { const r = e.getBoundingClientRect(); T.utuh.push({y0: r.top, y1: r.bottom}); }
      if (e.className === 'spj-tfj') { const r = e.getBoundingClientRect(); T.garis.push({x0: Math.round(r.left), x1: Math.round(r.right), datar: true, di: Math.round(r.bottom) - 1, gaya: 'thin', warna: 'C7962B'}); } // garis judul bukti transfer (::after)
      if (e.tagName === 'LI') { const r = e.getBoundingClientRect(); T.teks.push({teks: '•', kata: [['•', 0]], x0: r.left - 15.5, x1: r.left - 11, b: Math.round(r.top + 14), g: {sz: 8.8, warna: '444444'}, p: e}); }
      // Isian kosong tetap punya sel supaya terisi dari lembar Data
      if (e.dataset.isi && !e.textContent.trim()) { const r = e.getBoundingClientRect(); T.teks.push({teks: '', kata: [], x0: r.left, x1: r.left + 9, b: Math.round(r.bottom) - 7, g: {sz: 10, warna: XL.hex(C.color)}, p: e}); }
    }
    // Urutan dokumen, supaya potongan bergaya campur di satu baris tetap berurutan
    const jalan = hal.ownerDocument.createTreeWalker(hal, 4); while (jalan.nextNode()) XL.tataTeks(jalan.currentNode, T);
    T.gambar.sort((a, b) => a.z - b.z);
    T.y1 = Math.ceil(Math.max(...T.teks.map(x => x.b + 9), ...T.isi.map(k => k.y1), ...T.gambar.map(k => k.y + k.h)));
    return T;
  },
  // Potongan yang bersambung di baris yang sama menjadi satu sel; isian Data yang berbaris-baris menjadi satu sel
  tataSel(T) {
    const sel = [], W = T.teks[0]?.p.ownerDocument.defaultView;
    for (const x of T.teks) {
      const isi = x.p.closest('[data-isi]'), a = sel[sel.length - 1], g = x.g;
      if (isi && a?.isi === isi) { a.x1 = Math.max(a.x1, x.x1); a.bawah = x.b; a.bagian.push(x); continue; }
      if (a && !isi && !x.p.dataset.pisah && Math.abs(a.b - x.b) < 2 && x.x0 >= a.x1 - 1 && x.x0 - a.x1 < 6) { if (x.x0 - a.x1 > 1.5 && !/\s$/.test(a.bagian[a.bagian.length - 1].teks)) { const k = a.bagian[a.bagian.length - 1]; k.teks += ' '; k.kata[k.kata.length - 1][0] += ' '; } a.bagian.push(x); a.x1 = x.x1; a.g = a.g.sz < g.sz ? g : a.g; continue; }
      let blok = x.p; while (/^inline$/.test(W.getComputedStyle(blok).display)) blok = blok.parentElement;
      const C = W.getComputedStyle(blok), r = blok.getBoundingClientRect(), rata = {center: 'center', right: 'right', end: 'right'}[C.textAlign] || 'left';
      sel.push({isi, b: x.b, bawah: x.b, x0: x.x0, x1: x.x1, g, rata, r0: r.left, r1: r.right, bagian: [x], inv: x.p.closest('[data-inv]')?.dataset.inv});
    }
    return sel;
  },
  // Batas kolom/baris: nilai yang berjarak ≤ dekat (px) dari batas yang ada memakai batas itu
  batas(xs, garis = []) {
    const B = xs.sort((a, b) => a - b).reduce((o, x) => { if (!o.length || x - o[o.length - 1] >= 1) o.push(x); return o; }, []);
    const XY = {B, taruh(v, dekat = 0.6) {
      const i = B.findIndex(x => Math.abs(x - v) <= dekat); if (i >= 0) return B[i];
      const mepet = garis.find(x => Math.abs(x - Math.round(v)) < 1.5), n = mepet === undefined ? Math.round(v) : mepet + (v > mepet ? 2 : -2);
      if (B.includes(n)) return n;
      const j = B.findIndex(x => x > n); if (j < 0) B.push(n); else B.splice(j, 0, n);
      return n;
    }, no: v => XY.B.reduce((n, x, i) => (Math.abs(x - v) < Math.abs(XY.B[n] - v) ? i : n), 0)};
    return XY;
  },
  // Tepi atas dan perataan tegak satu sel; bila ada garis di antara tepi atas dan huruf, dipakai perataan bawah atau tengah
  tataTegak(c, Y, tetap) {
    const px = c.g.sz * 4 / 3, [a, d] = XL.HURUF[c.g.sz] || [px * 1.07, px * 0.5], arial = c.g.huruf === 'Arial' ? px * 0.14 : 0, atas = c.b - a + arial - (n => (n > 1 ? n - 0.4 : 0))(new Set(c.bagian.map(x => x.b)).size); // sel berbaris-baris: jarak baris Excel ±2px lebih besar, dibagi rata
    const kena = tetap.filter(k => k.x0 < c.x1 && k.x1 > c.x0).map(k => k.y), halang = Math.max(...kena.filter(y => y > atas + 1.5 && y < c.b)), alas = Math.min(...kena.filter(y => y >= c.bawah + 1));
    if (halang < 0) return Object.assign(c, {y0: Y.taruh(atas), alas, tegak: 'top', perlu: c.bawah + px * 0.24});
    if (alas < c.b + d - 1) return Object.assign(c, {y0: halang, alas, tegak: 'center', perlu: alas});
    return Object.assign(c, {y0: halang, y1: Y.taruh(c.b + d), tegak: 'bottom', perlu: c.b + d - 1});
  },
  tataDatar(c, X, sel, T) {
    const px = c.g.sz * 4 / 3, kiri = c.x0 - 1 + (c.v?.bagian ? (c.bagian[0].g.i ? -0.3 : 0.3) : c.isi ? 0.2 : c.v?.f ? -0.4 : 0) - px * 0.136, kanan = c.x1 - (c.bagian[c.bagian.length - 1].renggang || 0) + 0.3 + px * 0.14, sebaris = sel.filter(o => o !== c && o.y0 < c.y1 && o.y1 > c.y0);
    // Garis tegak dan tepi kotak di baris yang sama tidak boleh tertutup sel ini
    const tepi = [...T.garis.filter(k => !k.datar).map(k => ({...k, x: k.di})), ...T.isi.flatMap(k => [{...k, x: k.x0}, {...k, x: k.x1}])].filter(k => k.y0 < c.y1 && k.y1 > c.y0).map(k => k.x);
    if (c.rata === 'center') return Object.assign(c, {c0: X.taruh(Math.max(c.r0, ...tepi.filter(x => x <= c.x0))), c1: X.taruh(Math.min(c.r1, ...tepi.filter(x => x >= c.x1)))});
    if (c.rata === 'left') {
      const batas = Math.min(...sebaris.filter(o => o.x0 > c.x1).map(o => o.x0 - 2.5 - o.g.sz * 0.18), c.isi ? c.r1 : 760, ...tepi.filter(x => x >= c.x1 - 1)), c0 = X.taruh(kiri), ada = X.B.filter(x => x <= batas + 0.5 && x >= kanan).pop();
      return Object.assign(c, {c0, c1: ada ?? X.taruh(Math.max(c0 + 2, Math.min(batas, kanan + 4)))});
    }
    const batas = Math.max(...sebaris.filter(o => o.x1 < c.x0).map(o => o.x1 + 2), 24, ...tepi.filter(x => x <= c.x0 + 1)), c1 = X.taruh(kanan), ada = X.B.find(x => x >= batas - 0.5 && x <= c.x0 - 3);
    return Object.assign(c, {c1, c0: ada ?? X.taruh(Math.min(c1 - 2, Math.max(batas, c.x0 - 6)))});
  },
  // Nilai satu sel: rujukan ke lembar Data bila isinya berasal dari sana, angka bila rupiah, selain itu teks atau teks bergaya campur
  tataNilai(c, cari) {
    const ujung = c.bagian.length - 1, B = c.bagian.map((x, i) => ({teks: i === ujung ? x.teks.trimEnd() : x.teks, g: x.g})), teks = B.map(x => x.teks).join(''), sama = B.every(x => JSON.stringify(x.g) === JSON.stringify(B[0].g));
    if (c.isi) return cari.isi(c.isi.dataset.isi);
    const pas = c.b === c.bawah && !/^[\d.]+$/.test(teks) ? XL.tataKata(c) : null;
    if (!sama) return {bagian: pas || B};
    const rujuk = cari.teks(teks, c.inv, !!c.bagian[0].p.closest('.spj-in')); if (rujuk) return rujuk;
    const m = teks.match(/^(− )?Rp([\d.]+)$/);
    return m && c.rata === 'right' ? (m[1] ? -1 : 1) * m[2].replace(/\./g, '') : pas ? {bagian: pas} : teks;
  },
  // Excel tidak punya jarak antarhuruf dan membulatkan ukuran huruf ke titik cetak. Selisihnya ditaruh di spasi antarkata, jadi letak tiap kata tetap sama.
  // null bila selisihnya di bawah 1px, supaya teksnya tetap biasa
  tataKata(c) {
    const K = c.bagian.flatMap(x => x.kata.map(([teks, x0]) => ({teks, x0, g: x.g}))), hasil = [], L = (XL.kanvas ||= document.createElement('canvas').getContext('2d'));
    const lebar = (teks, g, sz = g.sz) => { L.font = `${g.i ? 'italic ' : ''}${/Semi/.test(g.huruf) ? 600 : g.b ? 700 : 400} 100px ${g.huruf === 'Arial' ? 'Arial' : '"Segoe UI"'}`; L.fontKerning = 'none'; return L.measureText(teks).width * Math.round(sz * 600 / 72) / 625; };
    const taruh = (teks, g) => { const a = hasil[hasil.length - 1]; if (a?.g === g) a.teks += teks; else hasil.push({teks, g}); };
    let sisa = 0, perlu = false;
    K.forEach((k, i) => {
      const isi = k.teks.trimEnd(), next = K[i + 1]; if (!next || isi === k.teks) { taruh(next ? k.teks : isi, k.g); return; }
      sisa += next.x0 - k.x0 - lebar(k.teks, k.g);
      if (k.g.i && !next.g.i) sisa -= k.g.sz * 0.29; // Excel memberi jarak ±0,22 em setiap kali potongan miring berakhir
      if (Math.abs(sisa) < 0.5 || (k.g.i && next.g.i)) { taruh(k.teks, k.g); return; }
      perlu ||= Math.abs(sisa) >= 0.5;
      const spasi = lebar(' ', k.g), mau = sisa < 0 ? spasi + sisa : sisa, n = Math.max(1, Math.ceil(mau / spasi)), sz = Math.max(1, Math.round(mau / n / spasi * k.g.sz * 4) / 4), kecil = {...k.g, i: 0, sz};
      taruh(sisa < 0 ? isi : k.teks, k.g); taruh(' '.repeat(n), kecil);
      sisa = mau - n * lebar(' ', kecil);
    });
    return perlu ? hasil : null;
  },
  // Satu halaman cetak menjadi satu lembar
  susun(buku, name, T, cari, png) {
    const tetap = [...T.garis.filter(k => k.datar).map(k => ({...k, y: k.di})), ...T.isi.flatMap(k => [{...k, y: k.y0}, {...k, y: k.y1}])];
    const X = XL.batas([24, ...T.garis.flatMap(g => (g.datar ? [g.x0, g.x1] : [g.di])), ...T.isi.flatMap(k => [k.x0, k.x1]), ...T.gambar.map(k => Math.ceil(k.x + k.w))], [...T.garis.filter(k => !k.datar), ...T.isi.filter(k => k.tegak)].flatMap(k => [k.di ?? k.x0, k.x1])), Y = XL.batas([24, T.y1, ...tetap.map(k => k.y)]), sel = XL.tataSel(T);
    sel.forEach(c => XL.tataTegak(c, Y, tetap));
    const bawah = c => Math.min(...sel.filter(o => o.y0 > c.y0 && o.b > c.bawah + 2 && o.x0 < c.x1 && o.x1 > c.x0).map(o => o.y0)); // sel berikutnya di bawahnya
    sel.forEach(c => { c.y1 = Math.min(c.y1 || Math.min(c.alas, Y.B.find(y => y >= c.perlu) || T.y1), bawah(c)); });
    cari.lembarBaru();
    sel.forEach(c => { c.v = XL.tataNilai(c, cari); if (c.v?.bagian && c.rata === 'center') c.rata = 'left'; XL.tataDatar(c, X, sel, T); });
    Y.B = Y.B.flatMap((y, i, B) => { if (!i) return y; const n = Math.ceil((y - B[i - 1]) / 540); return Array.from({length: n}, (_, k) => Math.round(y - (n - 1 - k) * (y - B[i - 1]) / n)); }); // batas Excel 409 pt per baris
    const nc = X.B.length - 1, nr = Y.B.length - 1, petak = Array.from({length: nr}, () => []), merges = [], pakai = new Set(), at = (r, k) => (petak[r][k] ||= {g: {}});
    T.isi.forEach(k => { for (let r = Y.no(k.y0); r < Y.no(k.y1); r++) for (let q = X.no(k.x0); q < X.no(k.x1); q++) at(r, q).g.isi = k.warna; });
    T.garis.forEach(k => XL.tataGaris(k, X, Y, at, nr, nc));
    sel.forEach(c => {
      const r0 = Y.no(c.y0), r1 = Math.max(r0 + 1, Y.no(c.y1)); let a = X.no(c.c0), b = Math.max(a + 1, X.no(c.c1));
      const bebas = (p, q) => { for (let r = r0; r < r1; r++) for (let k = p; k < q; k++) if (pakai.has(r * 1000 + k)) return false; return true; };
      while (b - a > 1 && !bebas(a, b)) { if (c.rata === 'left') b--; else a++; }
      if (!bebas(a, b) && c.bagian[0].teks.trim() === '→') return; // hiasan rute: mengalah pada nama kota yang panjang
      if (!bebas(a, b)) throw new Error(`isi "${c.bagian[0].teks.slice(0, 40) || c.isi.dataset.isi}" di lembar ${name} tidak mendapat tempat; persingkat atau beri spasi.`);
      const {v} = c, g = {...c.g, rata: c.rata, tegak: c.tegak, lurus: !c.isi, fmt: typeof (v?.f ? v.v : v) === 'number' ? (/^Rp|^− Rp/.test(c.bagian[0].teks) ? 164 : 3) : 0};
      for (let r = r0; r < r1; r++) for (let k = a; k < b; k++) { pakai.add(r * 1000 + k); const o = at(r, k); o.g = {...g, ...o.g}; if (r === r0 && k === a) o.v = v; }
      if (r1 - r0 > 1 || b - a > 1) merges.push(`${colName(a)}${r0 + 1}:${colName(b - 1)}${r1}`);
    });
    // Excel membulatkan tiap baris dan kolom ke titik cetak (600 dpi); ukurannya dipilih kumulatif supaya selisih tidak menumpuk
    const pas = (B, titik) => { let x = 24; return B.slice(1).map((v, i) => { const w = v - B[i] <= 1 ? 1 : Math.max(1, Math.round(v - x)); x += titik(w) / 6.25; return w; }); };
    const tinggi = pas(Y.B, w => Math.floor(w * 6.27625 + 0.08)), lebar = pas(X.B, w => Math.round(w * 6.25)), rows = [];
    petak.forEach((k, r) => { rows[r + 1] = {ht: tinggi[r] * 0.75, sel: Array.from(k, (o, q) => (o ? XL.sel(colName(q) + (r + 1), o.v, buku.gaya(o.g)) : ''))}; });
    const gambar = T.gambar.map(g => { const k = X.B.filter(x => x <= g.x).length - 1, r = Y.B.filter(v => v <= g.y).length - 1; return {...g, png: png.get(g.src), c: k, r: r + 1, dx: g.x - X.B[k], dy: g.y - Y.B[r]}; }).filter(g => g.png);
    buku.lembar.push({name, tata: true, pisah: XL.tataHalaman(T, Y, sel), cols: lebar.map(w => w / 7), rows, merges, gambar});
  },
  // Pemisah halaman: tidak memotong sel, dan blok yang utuh di cetakan (baris tabel, catatan, tanda tangan) tetap utuh
  tataHalaman(T, Y, sel) {
    const H = 1080, hasil = [], potong = (y, xs) => xs.some(k => k.y0 < y - 1 && k.y1 > y + 1), blok = T.utuh.filter(k => k.y1 - k.y0 < H);
    for (let awal = 24; T.y1 - awal > H;) {
      const muat = Y.B.filter(y => y > awal && y <= awal + H), y = muat.findLast(v => !potong(v, blok) && !potong(v, sel)) ?? muat.findLast(v => !potong(v, sel)) ?? muat.pop();
      if (!y) break;
      hasil.push(Y.no(y)); awal = y;
    }
    return hasil;
  },
  tataGaris(k, X, Y, at, nr, nc) {
    const gaya = [k.gaya, k.warna];
    if (k.datar) { const r = Y.no(k.di); for (let q = X.no(k.x0); q < X.no(k.x1); q++) if (r) at(r - 1, q).g.bottom = gaya; else at(r, q).g.top = gaya; return; }
    const q = X.no(k.di); for (let r = Y.no(k.y0); r < nr && Y.B[r] < k.y1 - 1; r++) { if (q < nc) at(r, q).g.left = gaya; if (q) at(r, q - 1).g.right = gaya; }
  },
  // Pencari sel Data menurut teks yang tercetak
  spjCari(at, rows) {
    const umum = new Map([[at.no, at.no.v], [at.kwt, at.kwt.v], [at.date, at.date.v], [at.refs, at.refs.v], [at.total, DLG.spjRp(at.total.v)]].map(([o, t]) => [t, XL.spjRef(o.sel, o.v)]));
    const inv = at.inv.map((v, i) => {
      const m = new Map(), tambah = (k, o) => m.set(k, [...m.get(k) || [], o]); // nilai kembar: satu daftar, dirujuk berurutan
      ['ref', 'flight', 'date', 'code', 'air', 'dep', 'org', 'arr', 'des', 'bag'].filter(k => v[k].v).forEach(k => tambah(v[k].v, v[k]));
      if (rows[i].x.tickets && DLG.spjTickets(rows[i].x.tickets)[0]?.endsWith(' s.d.')) tambah(DLG.spjTickets(rows[i].x.tickets)[0], {...at.pax[i].map(p => p.tiket).find(p => p.v), akhir: ' s.d.'});
      at.pax[i].forEach(({nama, tiket}) => { if (nama.v) { tambah(nama.v, nama); if (nama.v !== nama.v.toUpperCase()) tambah(nama.v.toUpperCase(), {...nama, besar: 1}); } if (tiket.v) tambah(tiket.v, tiket); });
      return m;
    });
    const satu = (o, teks) => (o.akhir ? {f: `IF(Data!${o.sel}="","",Data!${o.sel}&"${o.akhir}")`, v: teks} : o.besar ? {f: `UPPER(Data!${o.sel})`, v: teks} : XL.spjRef(o.sel, o.v));
    // Di Invoice hanya isian invoice yang dirujuk: nama yang ditagih bisa kebetulan sama dengan nama penumpang
    let ke = new Map(); // urutan kemunculan teks di satu lembar
    const ambil = (m, s, i) => { const k = i + '|' + s, n = ke.get(k) || 0, xs = m.get(s); ke.set(k, n + 1); return xs[Math.min(n, xs.length - 1)]; };
    const teks = (s, i, invoice) => {
      const m = invoice ? new Map([...inv[i]].map(([k, xs]) => [k, xs.filter(o => [at.inv[i].ref, at.inv[i].date, at.inv[i].code].includes(o))]).filter(([, xs]) => xs.length)) : inv[i], ekor = s.endsWith(' ·') ? ' ·' : '', xs = s.slice(0, s.length - ekor.length).split(' · ');
      if (m?.has(s)) return satu(ambil(m, s, i), s);
      if (m && /^[\d.]+$/.test(s) && s === NUM_ID.format(at.inv[i].due.v)) return {f: 'Data!' + at.inv[i].due.sel, v: at.inv[i].due.v};
      if (m && (ekor || xs.length > 1) && xs.every(x => m.has(x) && !m.get(x)[0].besar)) { const o = XL.spjGabung(xs.map(x => ambil(m, x, i)), ' · '); return ekor ? {f: `${o.f}&"${ekor}"`, v: o.v + ekor} : o; }
      return invoice ? undefined : umum.get(s);
    };
    return {teks, lembarBaru: () => { ke = new Map(); }, isi: k => (k === 'terbit' ? {f: `IF(Data!${at.place.sel}="","",Data!${at.place.sel}&", ")&Data!${at.date.sel}`, v: [at.place.v, at.date.v].filter(Boolean).join(', ')} : XL.spjRef(at[k].sel, at[k].v))};
  },
  spjPetunjuk(buku, lunas) {
    const G = XL.SPJ_GAYA, s = XL.lembar(buku, 'Petunjuk', [2, 24, 72]);
    let r = 1;
    s.isi(r, 1, 2, 'PETUNJUK PAKET SPJ', {sz: 14, b: 1, warna: '142E70'}); r += 2;
    for (const [k, v] of [
      ['Data', 'Satu-satunya tempat mengisi. Sel kuning boleh diubah; SPJ, Kuitansi, dan E-tiket mengikutinya. Sel abu-abu berasal dari invoice di aplikasi. Tulisan yang gayanya campur (maskapai di E-tiket, catatan) dan nama berketerangan umur di E-tiket tidak ikut berubah: ubah di aplikasi lalu unduh lagi. Bila isian baru lebih panjang dan terpotong, tinggikan barisnya.'],
      ['SPJ', 'Surat Pertanggungjawaban Biaya Perjalanan Dinas. Satu baris untuk satu invoice; semua invoice dan penumpang yang dipilih ikut tercantum. Bila kolom maskapai/penerbangan diisi, perihal tidak dicetak; bila nama penumpang juga diisi, rincian pos tiket tunggal cukup ada di Invoice.'],
      ['Kuitansi', lunas ? 'Tanpa tanda tangan dan stempel. Tempel meterai Rp10.000 di kotaknya, lalu tanda tangan melintasi meterai dan kertas.' : 'Tidak dibuat karena masih ada invoice yang belum lunas.'],
      ['Invoice', 'Satu lembar per invoice, isinya sama dengan invoice di aplikasi, kecuali kode QR. Untuk mengubah rincian atau jumlah, ubah di aplikasi lalu unduh lagi.'],
      ['E-tiket', 'Ringkasan per invoice dari rincian yang diisi di aplikasi. Yang belum diisi tidak ditampilkan; cocokkan dengan e-tiket maskapai.'],
      ['Bukti transfer', 'Lembarnya ada bila gambarnya dipilih saat membuat paket; bila tidak, lampirkan sendiri. Penerima transfer = nama pemilik rekening tujuan yang tertulis di bukti transfer; cocokkan dengan rekening di Invoice.'],
      ['Slogan', 'Baris paling bawah setiap surat mengikuti slogan dan bidang usaha di menu Atur.'],
      ['Terbilang', 'Ditulis aplikasi menurut total invoice, jadi tidak berubah bila angka diubah di Excel.'],
      ['Mencetak', 'Ctrl+P, pilih "Cetak Seluruh Buku Kerja", kertas A4, skala 100%. Tata letaknya diatur untuk Excel di Windows; di program lain letaknya bisa sedikit bergeser. Dibanding cetakan aplikasi, letak tulisan bisa berbeda sampai sekitar 0,6 mm dan jarak antarhuruf judul lebih rapat; untuk dokumen resmi, cetak PDF dari aplikasi. Lembar Petunjuk dan Data tidak perlu dilampirkan.']]) { s.isi(r, 1, 1, k, G.tebal); s.isi(r++, 2, 2, v, {...G.isi, bottom: ['thin', 'E0E0E0']}); }
  },
  async spjBuku(rows, h, total, lunas) {
    const buku = XL.buku(), hal = DLG.spjHalaman(rows, h, total, lunas), png = new Map(), n = {};
    XL.spjPetunjuk(buku, lunas);
    const cari = XL.spjCari(XL.spjData(buku, rows, h, total, lunas), rows), nama = x => { const k = x.dataset.lembar; n[k] = (n[k] || 0) + 1; return /^(SPJ|Kuitansi)$/.test(k) ? k : `${k} ${n[k]}`; };
    for (const x of hal.flatMap(p => [...p.querySelectorAll('img')])) if (!png.has(x.src)) png.set(x.src, (await XL.png(x.src))?.png);
    const f = await XL.bingkai(hal);
    try { hal.forEach(x => XL.susun(buku, nama(x), XL.tata(x), cari, png)); } finally { f.remove(); }
    return XL.bukuBytes(buku);
  },
});

/* ---------- Isian SPJ dari berkas (P-0331) ----------
   E-tiket PDF, buku Excel/CSV "Data" SPJ, atau teks tempel menjadi USULAN isian; semuanya dibaca di perangkat ini.
   Yang tidak pasti dikosongkan beserta catatannya, tidak pernah ditebak. */
Object.assign(XL, {
  ISI_MAKS: {berkas: 10, hal: 10, butir: 20000, huruf: 200000, ms: 20000},
  TIK_NO: '(?=[A-Z0-9]?[A-Z])[A-Z0-9]{2} ?\\d{1,4}[A-Z]?',
  // Isian yang berlaku untuk satu penerbangan saja: dikosongkan bila berkas memuat beberapa penerbangan
  TIK_RUAS: ['air', 'cls', 'code', 'dep', 'arr', 'org', 'des', 'orgAp', 'desAp', 'fly', 'land', 'bag', 'tickets'],
  isiJenis(b) {
    const awal = String.fromCharCode(...b.subarray(0, 1024));
    return awal.includes('%PDF-') ? 'pdf' : awal.startsWith('PK\x03\x04') ? 'xlsx' : 'teks';
  },
  // CSV dari Excel bisa UTF-8 atau ANSI Windows; isi biner ditolak
  isiTeks(b) {
    if (b.subarray(0, 4096).includes(0)) throw new Error('Jenis berkas belum didukung. Pilih PDF e-tiket, .xlsx, atau .csv.');
    try { return new TextDecoder('utf-8', {fatal: true}).decode(b); } catch { return new TextDecoder('windows-1252').decode(b); }
  },
  // Baris menurut urutan berkas; celah lebar di satu baris berarti sel lain dan ditandai tab
  pdfGaris(butir) {
    let teks = '', ujung = null;
    for (const x of butir) {
      if (x.str.trim() && ujung !== null && x.transform[4] - ujung > 0.6 * Math.abs(x.height || 10)) teks += '\t';
      teks += x.str;
      if (x.str.trim()) ujung = x.transform[4] + x.width;
      if (x.hasEOL) { teks += '\n'; ujung = null; }
    }
    return teks + '\n';
  },
  // Spasi dirapikan; tab tetap menjadi pemisah sel
  tikGaris: teks => teks.split(/\r?\n/).map(x => x.split('\t').map(y => y.replace(/[\s\u00a0\u0000-\u001f]+/g, ' ').trim()).filter(Boolean).join('\t')).filter(Boolean),
  // Hanya teks yang diambil: tanpa menggambar halaman, tanpa huruf tertanam, tanpa jaringan. Berkas dibaca di Worker sendiri yang dihentikan begitu selesai atau terlalu lama
  async pdfBaris(b) {
    await DLG.loadPdf();
    const L = window.pdfjsLib, M = XL.ISI_MAKS, worker = new L.PDFWorker({verbosity: 0});
    let lambat = 0;
    const waktu = new Promise((_, no) => { lambat = setTimeout(() => no(new Error('PDF terlalu lama dibaca; tempel teksnya saja.')), M.ms); });
    try { return await Promise.race([XL.pdfTeks(L.getDocument({data: b, worker, verbosity: 0, disableFontFace: true, useSystemFonts: false, enableXfa: false, disableAutoFetch: true, disableRange: true, disableStream: true, stopAtErrors: true})), waktu]); }
    catch (e) { if (e.message === DLG.PDF_PUTUS) window.pdfjsLib = undefined; throw e; } // pdf.js tidak mencoba Worker lagi setelah gagal sekali, jadi dimuat ulang
    finally { clearTimeout(lambat); worker.destroy(); }
  },
  async pdfTeks(tugas) {
    const M = XL.ISI_MAKS, tolak = e => { throw new Error(e?.name === 'PasswordException' ? 'PDF dilindungi kata sandi; buka kuncinya dulu.' : /worker/i.test(e?.message) ? DLG.PDF_PUTUS : 'PDF tidak dapat dibuka.', {cause: e}); };
    const doc = await tugas.promise.catch(tolak);
    let teks = '';
    for (let i = 1; i <= Math.min(doc.numPages, M.hal); i++) {
      teks += XL.pdfGaris(await XL.pdfButir(await doc.getPage(i).catch(tolak)).catch(tolak));
      if (teks.length > M.huruf) throw new Error('Isi PDF terlalu besar; tempel teks e-tiketnya saja.');
    }
    const lines = XL.tikGaris(teks);
    if (!lines.length) throw new Error('PDF ini berupa gambar tanpa teks; isi manual atau tempel teksnya.');
    return {lines, catatan: doc.numPages > M.hal ? [`Hanya ${M.hal} halaman pertama yang dibaca.`] : []};
  },
  // Potongan teks satu halaman; berhenti begitu melewati batas, tidak menunggu seluruh halaman
  async pdfButir(hal) {
    const alir = hal.streamTextContent().getReader(), butir = [];
    for (let huruf = 0; ;) {
      const {done, value} = await alir.read(); if (done) return butir;
      butir.push(...value.items.filter(x => x.str !== undefined));
      huruf += value.items.reduce((n, x) => n + (x.str || '').length, 0);
      if (butir.length > XL.ISI_MAKS.butir || huruf > XL.ISI_MAKS.huruf) { alir.cancel(new Error('cukup')).catch(() => {}); return [{str: ' '.repeat(XL.ISI_MAKS.huruf), hasEOL: true}]; }
    }
  },
  // "17 Des 2026", "Kamis, 17 Desember 2026", "17 December 2026", atau 2026-12-17. Angka bergaris miring ditolak: urutan hari dan bulannya tidak pasti
  TIK_BLN: ['jan', 'feb', 'mar', 'apr', 'mei|may', 'jun', 'jul', 'agu|agt|aug', 'sep', 'okt|oct', 'nov', 'des|dec'],
  tikTgl(s) {
    const iso = s.match(/^(\d{4})-(\d\d)-(\d\d)$/), m = s.match(/^(?:[a-z']+,? )?(\d{1,2}) ([a-z]{3,9})\.?,? (\d{4})$/i);
    if (iso) return cleanDate(s);
    const b = m ? XL.TIK_BLN.findIndex((x, i) => new RegExp(`^(${x})$`, 'i').test(m[2]) || XL.TIK_PENUH[i].includes(m[2].toLowerCase())) : -1;
    return b < 0 ? '' : cleanDate(`${m[3]}-${String(b + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`);
  },
  TIK_PENUH: MONTHS_FULL.map((x, i) => [x.toLowerCase(), ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'][i], i === 8 ? 'sept' : '']),
  tikJam(s) {
    const m = s.match(/^([01]?\d|2[0-3])[:.]([0-5]\d)( (?:WIB|WITA|WIT))?$/);
    return m ? `${m[1].padStart(2, '0')}:${m[2]}${m[3] || ''}` : '';
  },
  // Huruf berjarak di PDF terbaca terpisah ("D F I CQ 7"); dirapatkan hanya bila semua potongannya pendek
  tikRapat: s => (s.split(' ').every(x => x.length < 3) ? s.replace(/ /g, '') : s),
  tikSambung: xs => xs.reduce((a, x) => a + (a && !/\S-$/.test(a) ? ' ' : '') + x, ''),
  tikNama: s => /^[\p{L}.,'’/ -]{3,80}$/u.test(s) && /\p{L}{2}/u.test(s),
  // Satu berkas bisa memuat beberapa halaman E-tiket (mis. paket SPJ dua invoice). Judulnya bisa menyatu dengan nama perusahaan di baris yang sama
  tikBaca(baris) {
    const lines = baris.map(x => x.replace(/\t/g, ' ')), awal = lines.flatMap((x, i) => (/E-TIKET$/.test(x.replace(/ /g, '')) ? [i] : [])), dok = awal.map((a, i) => lines.slice(a, awal[i + 1])).filter(b => b.some(x => /^RINCIAN PENERBANGAN/i.test(x)));
    return dok.length ? dok.map(XL.tikSendiri) : [XL.tikUmum(baris)];
  },

  /* E-tiket berformat aplikasi ini */
  tikSendiri(b) {
    const cari = re => b.findIndex(x => re.test(x)), a = cari(/^RINCIAN PENERBANGAN/i), d = cari(/^DETAIL PENUMPANG$/i), p = cari(/^PANDUAN CHECK-IN$/i), akhir = p < 0 ? b.length : p, catatan = [];
    const kepala = b.slice(1, a), ruas = XL.tikJamLepas(b.slice(a + 1, d < 0 ? akhir : d).flatMap(x => x.split(/(?=Kode booking\b)|(?=→)|(?<=→)/)).map(x => x.trim()).filter(Boolean), b.slice(akhir));
    const isi = {trip: XL.tikKepala(kepala, 'Jenis'), stat: XL.tikKepala(kepala, 'Status'), ...XL.tikRuas(ruas, XL.tikTgl(b[a].split(' · ')[1] || ''), catatan), ...XL.tikPnp(d < 0 || p < 0 ? [] : b.slice(d + 1, p), catatan)};
    const n = Math.max(...[/^→$/, /^Kode booking\b/, new RegExp(` · ${XL.TIK_NO}( ·|$)`)].map(re => ruas.filter(x => re.test(x)).length));
    if (n > 1) {
      for (const k of XL.TIK_RUAS) isi[k] = '';
      catatan.splice(0, catatan.length, `Berkas memuat ${n} penerbangan; rincian penerbangan diisi manual.`);
    }
    return {ref: XL.tikKepala(kepala, 'Ref.'), isi, catatan};
  },
  // PDF cetakan aplikasi ini menulis baris jam ("15:40 → 18:40") di ujung halaman; dikembalikan ke depan kota masing-masing bila letaknya pasti
  tikJamLepas(ruas, ekor) {
    const kota = ruas.flatMap((x, i) => (/\([A-Z]{3}\)$/.test(x) ? [i] : [])), jam = ekor.filter(x => x.includes('→')).map(x => x.split('→').map(y => y.trim())), [a, z] = kota;
    if (ruas.includes('→') || kota.length !== 2 || jam.length !== 1 || !jam[0].every(x => !x || XL.tikJam(x))) return ruas;
    return [...ruas.slice(0, a), jam[0][0], ...ruas.slice(a, z), '→', jam[0][1], ...ruas.slice(z)].filter(Boolean);
  },
  // "Jenis Penerbangan Pergi" sebaris atau di baris berikutnya; nilai yang terlipat ke baris lain tidak dipakai
  tikKepala(kepala, label) {
    const i = kepala.findIndex(x => x === label || x.startsWith(label + ' ')); if (i < 0) return '';
    const sebaris = kepala[i].slice(label.length).trim(), lanjut = kepala[i + (sebaris ? 1 : 2)];
    return lanjut && !/^(Jenis|Ref\.|Status)( |$)/.test(lanjut) ? '' : sebaris || kepala[i + 1] || '';
  },
  tikRuas(ruas, tgl, catatan) {
    const k = ruas.indexOf('→'), i = ruas.findIndex(x => x.startsWith('Kode booking')), j = ruas.findIndex(x => XL.tikJam(x)), tanpaJam = j < 0 || (k >= 0 && j > k), sebaris = i < 0 ? '' : ruas[i].slice(12).trim();
    const code = XL.tikRapat(i < 0 ? '' : sebaris || ruas[i + 1] || ''), mulai = i < 0 ? j : i + (sebaris ? 1 : 2), kepala = i >= 0 ? ruas.slice(0, i) : tanpaJam ? [] : ruas.slice(0, j);
    const A = k < 0 || mulai < 0 ? {} : XL.tikTitik(ruas.slice(mulai, k), 'asal', catatan), B = k < 0 ? {} : XL.tikTitik(ruas.slice(k + 1), 'tujuan', catatan);
    if (k < 0 && ruas.length > kepala.length + 2) catatan.push('Jam, kota, dan bandara tidak terbaca pasti; isi manual.');
    const beda = tgl && A.tgl && tgl !== A.tgl;
    if (beda) catatan.push('Tanggal berangkat tertulis berbeda di berkas; isi manual.');
    return {...XL.tikMaskapai(XL.tikSambung(kepala)), code: /^[A-Z0-9]{5,8}$/.test(code) ? code : '', fly: beda ? '' : tgl || A.tgl, land: B.tgl, dep: A.jam, org: A.kota, orgAp: A.bandara, arr: B.jam, des: B.kota, desAp: B.bandara};
  },
  // Rute ("Jakarta–Denpasar", "BTJ – CGK") bukan kelas
  tikKelas: s => (/^(Ekonomi|Economy|Premium|Bisnis|Business|First|Eksekutif|Executive|Utama|Promo)\b[\p{L} ()/]*$/iu.test(s) ? s : ''),
  tikMaskapai(s) {
    const [nama, no, cls, lagi] = s.split(' · ');
    return !lagi && new RegExp(`^${XL.TIK_NO}$`).test(no || '') ? {air: `${nama} · ${no}`, cls: XL.tikKelas(cls || '')} : {air: '', cls: ''};
  },
  // Jam, "Kota (KODE)", lalu "Bandara · Hari, tanggal" (bisa terlipat). Tanpa kota berkode, baris berikutnya tidak pasti kota atau bandara
  tikTitik(xs, sisi, catatan) {
    const jam = XL.tikJam(xs[0] || ''), sisa = jam ? xs.slice(1) : xs, kota = /\([A-Z]{3}\)$/.test(sisa[0] || '') && !/\b(?:Bandara|Bandar Udara|Airport)\b/i.test(sisa[0]) ? sisa[0] : '', ket = XL.tikSambung(kota ? sisa.slice(1) : sisa), p = ket.lastIndexOf(' · ');
    const tgl = XL.tikTgl(p < 0 ? ket : ket.slice(p + 3)), bandara = tgl ? ket.slice(0, Math.max(p, 0)) : ket;
    if (!kota && bandara) catatan.push(`Kota dan bandara ${sisi} tidak terbaca pasti; isi manual.`);
    return {jam, kota, tgl, bandara: kota ? bandara : ''};
  },
  // Tabel penumpang: satu baris saja yang menyimpang membuat nama, tiket, dan keterangannya dikosongkan semua
  tikPnp(xs, catatan) {
    const baris = [];
    for (const x of xs) {
      const n = String(baris.length + 1);
      if (x === n || x.startsWith(n + ' ')) baris.push([x.slice(n.length).trim()].filter(Boolean));
      else baris[baris.length - 1]?.push(x);
    }
    const P = baris.map(XL.tikBarisPnp), kosong = {names: '', tickets: '', paxInfo: '', pax: '', bag: ''};
    if (!P.length) return kosong;
    if (!P.every(Boolean)) { catatan.push('Tabel penumpang tidak terbaca pasti; nama dan nomor tiket diisi manual.'); return kosong; }
    if (!P.every(x => x.tiket)) catatan.push('Lebih dari satu nomor tiket per penumpang; nomor tiket diisi manual.');
    const urut = k => P.map(x => x[k]).join('\n'), usia = P.map(x => x.ket.match(/Dewasa|Anak|Bayi/i)?.[0].toLowerCase());
    return {names: urut('nama'), tickets: P.every(x => x.tiket) ? urut('tiket') : '', paxInfo: P.some(x => x.ket) ? urut('ket') : '', bag: P.every(x => x.bag === P[0].bag) ? P[0].bag : '',
      pax: usia.every(Boolean) ? ['dewasa', 'anak', 'bayi'].map(u => [usia.filter(x => x === u).length, u]).filter(([n]) => n).map(x => x.join(' ')).join(', ') : ''};
  },
  tikBarisPnp(b) {
    const re = new RegExp(`^(.*?)(?:(?:^|\\s)${XL.TIK_NO} ·)?\\s*(\\d{13}[A-Z0-9]{0,4})(?: (.*))?$`), i = b.findIndex(x => re.test(x)); if (i < 0) return null;
    const m = b[i].match(re), depan = [...b.slice(0, i), m[1].trim()].filter(Boolean), [nama = '', ket = ''] = depan, sisa = [m[3], ...b.slice(i + 1)].filter(Boolean);
    const baik = depan.length < 3 && XL.tikNama(nama) && /^((Laki-laki|Perempuan|Dewasa|Anak|Bayi)( · |, |$))*$/i.test(ket), banyak = sisa.some(x => /\d{13}/.test(x)); // beberapa tiket per orang: hanya namanya yang pasti
    return baik ? {nama, ket, tiket: banyak ? '' : m[2], bag: banyak ? '' : XL.tikSambung(sisa)} : null;
  },

  /* E-tiket atau dokumen lain: hanya label yang jelas, dan seluruh nilainya harus berbentuk benar. isi(): null = ditolak, '' = bukan untuk bidang ini.
     Satu nilai yang ditolak atau berbeda membuat bidangnya kosong */
  TIK_LABEL: {
    ref: {re: '(?:No\\.? Invoice|Invoice No\\.?|Ref\\.|No\\.)', bebas: 1, isi: s => (/^[A-Z0-9][A-Z0-9/.-]{3,59}$/i.test(s) && /\d/.test(s) ? s : '')},
    code: {re: '(?:Kode Booking|Booking Code|Booking Ref(?:erence)?|PNR)', bebas: 1, isi(s, titik) { const x = XL.tikRapat(s.replace(/ ?\([^)]*\)$/, '')); return /^(?=.*\d)(?=.*[A-Z])[A-Z0-9]{5,8}$/.test(x) || (titik && /^[A-Z]{6}$/.test(x) && !/^(STATUS|NUMBER|FLIGHT|TICKET|TERBIT|RETURN|DETAIL|ISSUED|AGENCY|AMOUNT|ONLINE|BOOKED|TUJUAN|DURASI|ORIGIN|GARUDA|PROSES|ACTIVE)$/.test(x)) ? x : null; }},
    noTerbang: {re: '(?:No\\.? Penerbangan|Nomor Penerbangan|Flight (?:No\\.?|Number))', bebas: 1, isi: s => (/^(?=[A-Z0-9]?[A-Z])[A-Z0-9]{2}[ -]?\d{1,4}[A-Z]?$/.test(s) ? s : null)},
    maskapai: {re: '(?:Maskapai|Airline)', isi: s => (!/^(Lihat|Sesuai|See)\b|\b(Ekonomi|Economy|Premium|Bisnis|Business|First|Eksekutif|Executive|Promo)$/i.test(s) && /^\p{Lu}[\p{L}\d.&-]*( [\p{Lu}\d&][\p{L}\d.&-]*){0,4}$/u.test(s) ? s : null)},
    cls: {re: '(?:Kelas|Class|Cabin|Kabin)', isi: s => XL.tikKelas(s) || null},
    bag: {re: '(?:Bagasi|(?:Free )?Baggage(?: Allowance)?)', isi: s => (/^\d{1,2} ?(kg|pcs?|koli)( \+ (kabin )?\d{1,2} ?(kg|pcs?))?$/i.test(s) ? s : null)},
    dep: {re: '(?:Berangkat|Keberangkatan|Departure)', isi: s => XL.tikWaktu(s, 2)}, fly: {re: '(?:Berangkat|Keberangkatan|Departure)', isi: s => XL.tikWaktu(s, 1)},
    arr: {re: '(?:Tiba|Kedatangan|Arrival)', isi: s => XL.tikWaktu(s, 2)}, land: {re: '(?:Tiba|Kedatangan|Arrival)', isi: s => XL.tikWaktu(s, 1)},
    org: {re: '(?:Asal|Origin)', isi: s => XL.tikKota(s)}, des: {re: '(?:Tujuan|Destination)', isi: s => XL.tikKota(s)},
  },
  TIK_ORANG: {
    names: {re: '(?:Nama Penumpang|Passenger Name)', isi: s => (XL.tikNama(s) && !/\b(Dewasa|Anak|Bayi|Adult|Child|Infant)$/i.test(s) ? s : null)},
    tickets: {re: '(?:(?:No\\.?|Nomor) (?:E-)?Tiket|(?:E-)?Ticket (?:Number|No\\.?))', bebas: 1, isi: s => s.match(/^(\d{3})[- ]?(\d{10})$/)?.slice(1).join('') || null},
  },
  tikKota: s => (/^\p{L}[\p{L} .,'/-]{1,53} ?\([A-Z]{3}\)$/u.test(s) ? s : null),
  // Seluruh nilai harus berupa tanggal, jam, atau tanggal lalu jam. Sisa lain (PM, +1, rentang, kata) = ditolak
  tikWaktu(s, bagian) {
    const m = s.match(/^((?:[a-z']+,? )?\d{1,2} [a-z]{3,9}\.?,? \d{4}|\d{4}-\d\d-\d\d)?(?:,| -| pukul| jam)? ?(\d{1,2}[:.]\d\d(?: (?:WIB|WITA|WIT))?)?$/i), tgl = m?.[1] ? XL.tikTgl(m[1]) : '', jam = m?.[2] ? XL.tikJam(m[2]) : '';
    return !m || (m[1] && !tgl) || (m[2] && !jam) ? null : [tgl, jam][bagian - 1];
  },
  // Semua nilai sebuah label, urut letaknya: sesudah titik dua, di sel sebelahnya, atau (bebas) di baris berikutnya
  tikNilai(lines, d) {
    const re = new RegExp(`^${d.re}(?: ?(:)|(?= )|$) *(.*)$`, 'i'), S = lines.map(x => x.split('\t'));
    return S.flatMap((sel, i) => sel.flatMap((x, j) => {
      const m = x.match(re); if (!m || (!m[1] && !d.bebas)) return [];
      const bawah = d.bebas && sel.length === 1 && S[i + 1]?.length === 1 ? S[i + 1][0] : '', v = m[2] || sel[j + 1] || bawah, nilai = !v || /\D:|:\D|:$|@/.test(v) || /^([AP]M\b|\+\d)/i.test(sel[j + (m[2] ? 1 : 2)] || '') ? null : d.isi(v, m[1] && m[2]);
      return v && (nilai !== null || m[1] || /\d/.test(v)) ? [{letak: i * 1000 + j, nilai}] : [];
    }));
  },
  // Nama dan nomor tiket hanya diusulkan berpasangan: satu tiket sah tepat sesudah setiap nama, sehingga tidak bisa tertukar antarpenumpang
  tikPasang(lines, catatan) {
    const N = XL.tikNilai(lines, XL.TIK_ORANG.names), T = XL.tikNilai(lines, XL.TIK_ORANG.tickets), urut = [...N.map(x => ({...x, jenis: 'N'})), ...T.map(x => ({...x, jenis: 'T'}))].sort((a, b) => a.letak - b.letak), pola = urut.map(x => x.jenis).join('');
    // Pasangan yang terulang untuk penerbangan berikutnya dihitung sekali; satu nama dengan dua tiket, atau sebaliknya, tidak pasti
    const nama = N.map(x => x.nilai), tiket = T.map(x => x.nilai), P = [...new Set(nama.map((x, i) => `${x}\n${tiket[i]}`))].map(x => x.split('\n')), unik = i => new Set(P.map(x => x[i])).size === P.length;
    const sah = urut.every(x => x.nilai) && (!N.length || (unik(0) && unik(1))) && (/^(NT)+$/.test(pola) || pola === 'TN' || /^T+$/.test(pola));
    if (urut.length && !sah) catatan.push('Pasangan nama dan nomor tiket tidak pasti; isi manual.');
    return sah ? {names: P.map(x => x[0]).join('\n'), tickets: [...new Set(tiket)].join('\n')} : {names: '', tickets: ''};
  },
  tikUmum(lines) {
    const isi = {}, catatan = [], ganda = [], orang = XL.tikPasang(lines, catatan);
    let refs = [];
    for (const [k, d] of Object.entries(XL.TIK_LABEL)) {
      const semua = XL.tikNilai(lines, d), sah = [...new Set(semua.map(x => x.nilai).filter(Boolean))];
      if (k === 'ref') { refs = sah; continue; }
      isi[k] = sah.length === 1 && semua.every(x => x.nilai !== null) ? sah[0] : '';
      if ((sah.length || (k === 'noTerbang' && semua.length)) && !isi[k]) ganda.push(k); // nomor penerbangan yang tidak terbaca bisa berarti dua penerbangan
    }
    const {maskapai, noTerbang, ...x} = isi, rute = noTerbang && x.org && x.des, hasil = {...x, ...orang, air: maskapai && noTerbang ? `${maskapai} · ${noTerbang}` : '', org: rute ? x.org : '', des: rute ? x.des : ''};
    if (ganda.length) catatan.push(`Lebih dari satu nilai atau nilai yang tidak jelas untuk ${ganda.map(k => XL.TIK_SEBUT[k]).join(', ')} di berkas; isi manual.`);
    // Beberapa nomor, waktu, atau kota berarti beberapa penerbangan: rinciannya tidak bisa dipilih
    if (ganda.some(k => !['cls', 'bag', 'maskapai'].includes(k))) for (const k of XL.TIK_RUAS) hasil[k] = '';
    return {refs, isi: hasil, catatan, umum: true};
  },
  TIK_SEBUT: {code: 'kode booking', maskapai: 'maskapai', noTerbang: 'nomor penerbangan', cls: 'kelas', bag: 'bagasi', dep: 'jam berangkat', arr: 'jam tiba', fly: 'tanggal berangkat', land: 'tanggal tiba', org: 'kota asal', des: 'kota tujuan'},

  /* Lembar Data dari "Unduh Excel" SPJ (xlsx atau disimpan sebagai csv) */
  SPJ_LABEL: {'Tanggal SPJ / kuitansi': 'date', 'Kepada (instansi)': 'to', Alamat: 'addr', Pelaksana: 'person', 'NIP/NIK': 'nip', 'Tujuan perjalanan dinas': 'dest', 'Dasar (Surat Tugas/SPT No. & tgl)': 'basis', 'Untuk pembayaran (kuitansi)': 'forText', 'Tempat terbit kuitansi': 'place'},
  SPJ_KOLOM: {'Penerbangan / uraian': 'flight', 'Total (Rp)': 'total', 'Kode booking': 'code', 'Jam berangkat': 'dep', 'Kota asal': 'org', 'Jam tiba': 'arr', 'Kota tujuan': 'des', 'Fasilitas / bagasi': 'bag'},
  spjBalik({rows, date1904}) {
    const S = rows.map(r => Array.from({length: 13}, (_, i) => (r.cells[i] === '#GALAT' ? '' : r.cells[i] ?? ''))), teks = v => String(v).trim(), iJ = S.findIndex(r => teks(r[1]) === 'DATA PAKET SPJ'), iV = S.findIndex(r => teks(r[2]) === 'Penerbangan / uraian'), iP = S.findIndex(r => teks(r[2]) === 'Nama penumpang');
    if (iJ < 0 || iV < iJ || iP < iV) throw new Error('Bukan buku SPJ dari aplikasi ini.');
    const tgl = v => { try { return typeof v === 'number' ? dateOf(v, '', date1904) : XL.tikTgl(teks(v)); } catch { return ''; } }, head = {};
    for (const r of S.slice(iJ, iV)) {
      const k = XL.SPJ_LABEL[teks(r[1])];
      if (k) head[k] = k === 'date' ? tgl(r[2]) : teks(r[2]);
      if (teks(r[1]) === 'Tanggal berangkat – kembali') [head.go, head.back = ''] = typeof r[2] === 'number' ? [tgl(r[2])] : teks(r[2]).split(' – ').map(tgl);
    }
    const inv = S.slice(iV + 1, iP).filter(r => teks(r[1]) && teks(r[1]) !== 'Total').map(r => XL.spjBalikInv(r, S[iV].map(teks), S.slice(iP + 1)));
    // Teks "Untuk pembayaran" yang disusun otomatis tidak diusulkan, supaya tetap mengikuti isian
    if (/^Biaya perjalanan dinas(: .*)? \(/.test(head.forText) && head.forText.endsWith(`(${inv.map(x => x.ref).join(', ')})`)) head.forText = '';
    return [{kepala: true, isi: head, catatan: []}, ...inv];
  },
  // Isi sel sebagai teks; angka ilmiah dari Excel (9,99E+12) sudah kehilangan digit, jadi dianggap kosong
  spjSel: v => (/^\d+([.,]\d+)?E\+\d+$/i.test(String(v).trim()) ? '' : String(v).trim()),
  // Excel menyimpan jam yang diketik sebagai pecahan hari (15:40 = 0,6528)
  spjJam: v => (typeof v === 'number' && v >= 0 && v < 1 ? new Date(Math.round(v * 1440) * 6e4).toISOString().slice(11, 16) : XL.tikJam(String(v).trim())),
  spjTotal(v) {
    const s = String(v).trim();
    return typeof v === 'number' ? v : /^\d+$/.test(s) ? Number(s) : /^\d{1,3}(\.\d{3})+$/.test(s) ? Number(s.replace(/\./g, '')) : null;
  },
  // Satu kolom tabel penumpang. Sel kosong di tengah atau isi yang tidak sah mengosongkan seluruh kolom, supaya nama dan tiket tidak bergeser
  spjKolom(sel, sah) {
    const xs = sel.map(XL.spjSel), n = xs.findLastIndex(Boolean) + 1, pakai = xs.slice(0, n);
    return {isi: pakai.every(x => x && sah(x)) ? pakai.join('\n') : '', ragu: sel.some(x => String(x).trim()) && !(n && pakai.every(x => x && sah(x)))};
  },
  spjBalikInv(r, judul, pnp) {
    const isi = {}, ref = String(r[1]).trim(), catatan = [], milik = pnp.filter(x => String(x[1]).trim() === ref), nama = XL.spjKolom(milik.map(x => x[2]), () => true), tiket = XL.spjKolom(milik.map(x => x[3]), x => /^\d{3}[- ]?\d{10}[A-Z0-9]{0,4}$/.test(x));
    judul.forEach((j, i) => {
      const k = XL.SPJ_KOLOM[j], v = r[i]; if (!k || k === 'total') return;
      isi[k] = k === 'dep' || k === 'arr' ? XL.spjJam(v) : XL.spjSel(v);
      if (!isi[k] && String(v).trim()) catatan.push(`${j} di berkas tidak terbaca pasti; isi manual.`);
    });
    if (nama.ragu || tiket.ragu) catatan.push('Tabel penumpang di berkas tidak lengkap atau nomor tiketnya tidak sah; periksa nama dan nomor tiket.');
    return {ref, total: XL.spjTotal(r[judul.indexOf('Total (Rp)')] ?? ''), isi: {...isi, names: nama.isi, tickets: nama.ragu ? '' : tiket.isi}, catatan};
  },

  // Satu berkas menjadi satu atau beberapa dokumen usulan: {nama, ref, isi, catatan, kepala?, total?, ragu?}
  async isiBerkas(f) {
    if (f.size > XL_MAX_FILE) throw new Error('Berkas lebih dari 5 MB.');
    const b = new Uint8Array(await f.arrayBuffer()), jenis = XL.isiJenis(b), nama = f.name.slice(0, 80);
    if (jenis === 'pdf') {
      const {lines, catatan} = await XL.pdfBaris(b);
      return XL.tikBaca(lines).map(d => ({...d, nama, catatan: [...d.catatan, ...catatan]}));
    }
    if (jenis === 'xlsx') return XL.spjBalik(await readXlsx(b.buffer).catch(e => { throw new Error('Berkas Excel tidak bisa dibaca.', {cause: e}); })).map(d => ({...d, nama}));
    return XL.isiTempel(XL.isiTeks(b)).map(d => ({...d, nama}));
  },
  isiTempel: teks => (teks.slice(0, 200).includes('DATA PAKET SPJ') ? XL.spjBalik(readCsv(teks)) : XL.tikBaca(XL.tikGaris(teks.slice(0, XL.ISI_MAKS.huruf)))),
});

/* ---------- Pemeriksaan isi file ---------- */
// ugCheck (serentak) dan ugCheckAsync (memberi jeda per UG_CHUNK baris) menjalankan langkah yang sama persis
function ugCheck(key, file, update) { const it = ugCheckSteps(key, file, update); let r; while (!(r = it.next()).done); return r.value; }
async function ugCheckAsync(key, file, update) { const it = ugCheckSteps(key, file, update); for (;;) { const r = it.next(); if (r.done) return r.value; await ugPause(); } }
// Judul kolom file -> posisi kolom; kolom wajib yang hilang atau file tanpa baris data = galat fatal
function ugHeadMap(head) {
  const pos = new Map(); head.cells.forEach((h, i) => { if (h !== undefined) pos.set(headKey(h), i); });
  return pos;
}
function ugFatal(s, pos, body) {
  const missing = s.cols.filter(c => c.req && !pos.has(norm(c.h)));
  if (missing.length) return `Kolom ${missing.map(c => c.h).join(', ')} tidak ditemukan. Pastikan memakai template ${s.title}.`;
  if (!body.length) return 'Belum ada baris data di bawah judul kolom.';
  return '';
}
// Satu baris data: nilai per kolom lalu aturan baris template; galat menjadi baris merah berlabel isi pertama baris itu
function ugRowItem(s, pos, r, x, date1904) {
  try {
    const v = {}; for (const c of s.cols) v[c.k] = pos.has(norm(c.h)) ? cellValue(c, r.cells[pos.get(norm(c.h))], date1904) : '';
    return s.row(v, x);
  } catch (e) { return {err: e.message, label: String(r.cells.find(c => c !== undefined && c !== '') ?? '').slice(0, 60)}; }
}
function* ugCheckSteps(key, file, update) {
  const s = UNGGAH[key], [head, ...body] = file.rows, out = {key, items: [], fatal: ''};
  if (!head) { out.fatal = 'File kosong.'; return out; }
  const pos = ugHeadMap(head), fatal = ugFatal(s, pos, body);
  if (fatal) { out.fatal = fatal; return out; }
  const x = {update, seen: new Map(), codes: new Map(), refs: new Map(), groups: new Map(), line: 0};
  for (const [n, r] of body.entries()) {
    if (n && n % UG_CHUNK === 0) yield;
    x.line = r.line;
    const item = ugRowItem(s, pos, r, x, file.date1904);
    item.line = r.line; out.items.push(item);
  }
  if (s.finish && out.items.every(i => !i.err)) s.finish(x);
  out.errors = out.items.filter(i => i.err).length; out.skipped = out.items.filter(i => i.skip).length;
  out.added = out.items.filter(i => !i.err && !i.skip && i.mode === 'baru').length; out.changed = out.items.filter(i => !i.err && !i.skip && i.mode === 'ubah').length;
  out.docs = out.items.filter(i => i.doc).length;
  return out;
}
function ugGuardSize() {
  if (!company) return;
  const size = new Map();
  for (const e of flatten(state).values()) { const k = e.sub + '/' + e.bid; size.set(k, (size.get(k) || 0) + e.json.length + e.rid.length + 8); }
  for (const [k, n] of size) if (n > BUCKET_MAX) throw new Error(`Data kelompok ${k.split('/')[1].split('~')[0]} terlalu besar untuk satu penyimpanan server. Pecah file menjadi bagian lebih kecil.`);
}

/* ---------- Halaman ---------- */
let ugKey = '', ugFile = null, ugName = '', ugPlan = null;
function renderUnggah() {
  const keys = ugKinds(); if (!keys.includes(ugKey)) ugKey = keys[0] || '';
  const groups = [...new Set(keys.map(k => UNGGAH[k].group))];
  $('ugKind').replaceChildren(...groups.map(g => el('optgroup', {label: g}, keys.filter(k => UNGGAH[k].group === g).map(k => el('option', {value: k, selected: k === ugKey}, UNGGAH[k].title)))));
  $('ugList').replaceChildren(...(groups.length ? groups.flatMap(g => [el('h4', {class: 'ug-group'}, g), el('div', {class: 'ug-grid'}, keys.filter(k => UNGGAH[k].group === g).map(k => el('div', {class: 'ug-item'},
    el('div', null, el('b', null, UNGGAH[k].title), el('p', {class: 'muted'}, UNGGAH[k].desc)), el('button', {type: 'button', class: 'btn sm', 'data-act': 'ugTpl', 'data-id': k}, 'Unduh template'))))])
    : [el('div', {class: 'empty'}, 'Akun ini hanya bisa melihat data.')]));
  $('ugForm').hidden = !keys.length;
  const s = UNGGAH[ugKey]; if (!s) return;
  $('ugUpdateWrap').hidden = !s.update;
  $('ugNeed').replaceChildren('Kolom wajib: ', ...s.cols.filter(c => c.req).flatMap((c, i) => [i ? ', ' : '', el('b', null, c.h)]).filter(Boolean), '.');
}
// Satu baris hasil pemeriksaan impor: status (salah/dilewati/diperbarui/baru) dan catatannya
const ugTag = i => i.err ? ['Salah', 'out'] : i.skip ? ['Dilewati', 'warn'] : i.mode === 'ubah' ? ['Diperbarui', 'tr'] : ['Baru', 'in'];
function ugItemRow(i) {
  const t = ugTag(i);
  return el('tr', null, el('td', {'data-label': 'Baris'}, i.line), el('td', {'data-label': 'Status'}, el('span', {class: 'badge ' + t[1]}, t[0])),
    el('td', {'data-label': 'Data'}, i.label), el('td', {'data-label': 'Catatan', class: i.err ? 'out' : ''}, i.err || i.skip || i.warn || ''));
}
function ugShow() {
  const p = ugPlan, box = $('ugResult'); if (!p) { box.replaceChildren(); return; }
  if (p.fatal) { box.replaceChildren(el('div', {class: 'notice'}, p.fatal)); return; }
  const ready = p.added + p.changed, s = UNGGAH[p.key];
  const rows = [...p.items].sort((a, b) => !!b.err - !!a.err || !!b.warn - !!a.warn || a.line - b.line).slice(0, 300);
  const body = document.createDocumentFragment(); // ratusan baris dirakit di luar dokumen, lalu dipasang sekali
  for (const i of rows) body.append(ugItemRow(i));
  box.replaceChildren(
    el('div', {class: 'grid cards'}, statCardEl(['Siap disimpan', ready.toLocaleString('id-ID'), 'in', p.docs ? `${p.docs} dokumen` : `${p.added} baru, ${p.changed} diperbarui`]), statCardEl(['Dilewati', String(p.skipped), '', 'Sudah ada di aplikasi']), statCardEl(['Perlu diperbaiki', String(p.errors), p.errors ? 'out' : '', 'Baris yang salah'])),
    el('div', {class: 'card', style: 'margin-top:12px'},
      el('p', {class: 'muted', style: 'margin-top:0;font-size:12px'}, 'File: ' + ugName),
      p.errors ? el('div', {class: 'notice'}, `Belum ada yang tersimpan. Perbaiki ${p.errors} baris di file, lalu unggah ulang.`) : null,
      el('div', {class: 'toolbar'}, el('button', {type: 'button', class: 'btn primary', 'data-act': 'ugSave', disabled: !!(p.errors || !ready)}, `Simpan ${ready.toLocaleString('id-ID')} data ${s.title.toLowerCase()}`),
        p.errors ? el('button', {type: 'button', class: 'btn', 'data-act': 'ugErrors'}, 'Unduh daftar kesalahan') : null, el('button', {type: 'button', class: 'btn', 'data-act': 'ugReset'}, 'Batal')),
      el('div', {class: 'table-wrap'}, el('table', {class: 'rtable'}, el('thead', null, el('tr', null, ['Baris', 'Status', 'Data', 'Catatan'].map(h => el('th', null, h)))), el('tbody', null, body))),
      p.items.length > rows.length && el('p', {class: 'muted', style: 'font-size:12px'}, `Ditampilkan ${rows.length} dari ${p.items.length} baris; yang bermasalah tampil lebih dulu.`)));
}
// ugSeq: hasil pemeriksaan lama (file/jenis yang sudah diganti) dibuang, tidak menimpa yang baru
let ugSeq = 0;
const ugRunSync = () => { ugSeq++; ugPlan = ugFile ? ugCheck(ugKey, ugFile, $('ugUpdate').checked && !!UNGGAH[ugKey].update) : null; ugShow(); };
async function ugRun() {
  const my = ++ugSeq, key = ugKey, file = ugFile, update = $('ugUpdate').checked && !!UNGGAH[ugKey].update;
  const plan = file ? await ugCheckAsync(key, file, update) : null;
  if (my === ugSeq) { ugPlan = plan; ugShow(); }
}
async function ugOpen(f) {
  if (!f) return;
  const my = ++ugSeq;
  ugPlan = null; ugFile = null; ugName = f.name.slice(0, 80); ugShow();
  const fail = m => { if (my === ugSeq) { ugPlan = {fatal: m}; ugShow(); } };
  if (f.size > XL_MAX_FILE) return fail('File lebih dari 5 MB. Pecah menjadi beberapa file.');
  if (/\.xls$/i.test(f.name)) return fail('Format .xls lama belum didukung. Di Excel pilih Simpan Sebagai, lalu pilih format .xlsx.');
  if (!/\.(xlsx|csv)$/i.test(f.name)) return fail('Pilih file .xlsx atau .csv.');
  try {
    const file = /\.csv$/i.test(f.name) ? readCsv(await f.text()) : await readXlsx(await f.arrayBuffer());
    if (my !== ugSeq) return;
    ugFile = file; await ugRun();
  } catch (e) { fail(e?.message || 'File tidak bisa dibaca.'); }
}
function ugSave() {
  if (!ugPlan || !ugAllowed(ugPlan.key)) return toast('Peran Anda tidak bisa mengunggah data ini');
  ugRunSync(); // diperiksa ulang serentak tepat sebelum disimpan: data tidak bisa berubah di antara pemeriksaan dan penyimpanan
  const p = ugPlan, s = UNGGAH[p.key]; if (p.fatal || p.errors) return toast('Masih ada baris yang perlu diperbaiki');
  const go = p.items.filter(i => i.apply); if (!go.length) return toast('Tidak ada data baru untuk disimpan');
  const n = p.added + p.changed, kembar = go.filter(i => i.kembar).length; if (!confirm(`Simpan ${n.toLocaleString('id-ID')} data ${s.title.toLowerCase()} dari ${ugName}?${kembar ? `\n\nPerhatian: ${kembar} baris mungkin tercatat dua kali (lihat kolom Catatan).` : ''}`)) return;
  const backup = JSON.stringify(state);
  try {
    go.forEach(i => i.apply());
    log('unggah', s.title.toLowerCase(), '', `File ${ugName} · ${p.added} baru · ${p.changed} diperbarui · ${p.skipped} dilewati`);
    ugGuardSize();
  } catch (e) { state = JSON.parse(backup); memo = null; return toast(e?.message || 'Gagal menyimpan; tidak ada data yang berubah'); }
  ugFile = ugPlan = null; $('ugFileInput').value = ''; ugShow();
  save(); toast(`${n.toLocaleString('id-ID')} data ${s.title.toLowerCase()} tersimpan`);
}
Object.assign(ACTIONS, {
  ugTpl: async k => { if (ugAllowed(k)) await download(templateBytes(k), `template-${UNGGAH[k].title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); },
  ugSave,
  ugReset: () => { ugSeq++; ugFile = ugPlan = null; $('ugFileInput').value = ''; ugShow(); },
  ugErrors: () => { if (ugPlan) download(toCsv([['Baris', 'Data', 'Kesalahan'], ...ugPlan.items.filter(i => i.err).map(i => [i.line, i.label || '', i.err])]), `kesalahan-${ugKey}-${today()}.csv`, 'text/csv'); },
});
$('ugKind').onchange = e => { ugKey = e.target.value; renderUnggah(); ugRun(); };
$('ugUpdate').onchange = ugRun;
// Pilihan dikosongkan setelah dibaca, agar file yang sama bisa diunggah ulang setelah diperbaiki
$('ugFileInput').onchange = async e => { const f = e.target.files[0]; await ugOpen(f); e.target.value = ''; };
$('btnUgTpl').onclick = () => ACTIONS.ugTpl(ugKey);
$('btnGoUnggah').onclick = () => goView('unggah');
