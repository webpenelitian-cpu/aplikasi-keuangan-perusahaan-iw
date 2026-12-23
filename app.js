'use strict';
/* Aplikasi Keuangan Perusahaan (UMKM)
   Data tersimpan di perangkat (opsional disinkron ke akun di server). Laporan disusun dengan basis akrual
   mengikuti SAK EMKM: Laporan Posisi Keuangan, Laba Rugi, dan Catatan atas Laporan Keuangan. */

const KEY = 'keuangan-perusahaan-v1';            // data mode tanpa akun; mode akun memakai KEY + ':' + uid
const LOCK_KEY = 'keuangan-perusahaan-lock';
const MODE_KEY = 'keuangan-mode';                 // 'lokal' bila pengguna memilih tanpa akun
const LAST_UID_KEY = 'keuangan-last-uid';
const DEVICE_KEY = 'keuangan-device-id';
const VIEW_KEY = 'keuangan-halaman';
const ACTIVE_KEY = 'keuangan-aktif-terakhir';     // waktu terakhir akun dipakai di perangkat ini
const IDLE_NOTE_KEY = 'keuangan-keluar-otomatis';
const IDLE_LOGOUT_MS = 60 * 60 * 1000, IDLE_WARN_MS = 2 * 60 * 1000;
const PBKDF2_ITER = 600000;
const MIN_PW = 8;
const TX_PAGE = 300;
const MONTHS = ['Jan','Feb','Mar','Apr','Mei','Jun','Jul','Agu','Sep','Okt','Nov','Des'];
const MONTHS_FULL = ['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
const TYPE_LABEL = {in:'Pemasukan', out:'Pengeluaran', transfer:'Mutasi'};
// Penomoran bukti kas yang lazim: BKM penerimaan, BKK pengeluaran, BM mutasi antarrekening
const REF_PREFIX = {in:'BKM', out:'BKK', transfer:'BM'};
const LOGO_MAX_PX = 256;
const SIGN_MAX_PX = 480, SIGN_MAX_LEN = 150000; // TTD/stempel invoice: total profil tetap di bawah batas 1 MB dokumen server
const LOGO_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
// Identitas merek PT GM Musara Jaya (publik). Data legal dan kontak (NPWP, NIB, alamat, telepon, email, rekening)
// sengaja TIDAK ditanam di kode: diisi di Atur → Profil perusahaan dan tersimpan privat di akun.
const APP_NAME = 'PT GM Musara Jaya';
const APP_SUB = 'Sistem Keuangan & Operasional';
const APP_SLOGAN = 'Bersatu Melayani, Teguh Menjaga Amanah';
const BRAND_LOGO = 'icons/logo-gmj.png';
// Titipan pelanggan untuk transaksi perantara. Kode 2-110 (bukan 2-103 seperti di dokumen B6) karena 2-101 dan 2-103..2-107
// sudah dipakai akun sistem aplikasi (2-103 = Utang PPh 21).
const TITIPAN = {code: '2-110', in: 'Titipan pelanggan perantara (diterima)', out: 'Titipan pelanggan perantara (diteruskan)'};
const DATA_VERSION = 6; // tertinggi yang dipahami; yang ditulis: DLG.versi. Naikkan bila struktur data berubah; versi lama aplikasi tidak boleh menimpa data yang lebih baru
const STORE_WARN = 3500000; // peringatan sebelum penyimpanan perangkat (sekitar 5 juta karakter) penuh

// Akun sistem untuk jurnal otomatis (double entry)
const ACC_PIUTANG = {code: '1-201', name: 'Piutang usaha'};
const ACC_UTANG = {code: '2-101', name: 'Utang usaha'};
const ACC_OPENING = {code: '3-001', name: 'Ekuitas saldo awal'};
const ACC_PERSEDIAAN = {code: '1-301', name: 'Persediaan barang dagang'};
const ACC_HPP = {code: '5-100', name: 'Harga pokok penjualan'};
const ACC_KASBON = {code: '1-203', name: 'Piutang karyawan (kasbon)'};
const ACC_PPH21 = {code: '2-103', name: 'Utang PPh 21'};
const ACC_BPJS = {code: '2-104', name: 'Utang BPJS'};
const ACC_BEBAN_BPJS = {code: '5-202', name: 'Beban BPJS perusahaan'};
const ACC_PPN_IN = {code: '1-402', name: 'PPN masukan'};
const ACC_KREDIT_PPH = {code: '1-403', name: 'PPh dipotong/dipungut pihak lain'};
const ACC_PPH_POT = {code: '2-105', name: 'Utang PPh potput'};
const ACC_PPN = {code: '2-106', name: 'Utang PPN'};
const ACC_BEBAN_JASA = {code: '5-306', name: 'Beban jasa vendor'};
const ACC_PPN_WAPU = {code: '2-107', name: 'Utang PPN dipungut (WAPU)'};
const ACC_SELISIH = {code: '5-102', name: 'Selisih persediaan'};
// Kategori yang dipakai modul jual beli & penggajian; dibuat otomatis bila belum ada
const SYS_CATS = [
  ['4-101', 'Penjualan', 'in', true], ['4-102', 'Pendapatan jasa', 'in', true], ['5-201', 'Gaji dan BPJS', 'out', true],
  [ACC_PERSEDIAAN.code, ACC_PERSEDIAAN.name, 'out', false], [ACC_KASBON.code, ACC_KASBON.name, 'out', false],
  [ACC_PPH21.code, ACC_PPH21.name, 'out', false], [ACC_BPJS.code, ACC_BPJS.name, 'out', false],
  [ACC_PPN.code, ACC_PPN.name, 'out', false], [ACC_PPN_WAPU.code, ACC_PPN_WAPU.name, 'out', false], [ACC_PPH_POT.code, ACC_PPH_POT.name, 'out', false],
];
// Perlakuan pajak per jenis barang/jasa, berlaku untuk semua bidang usaha.
// pph: 22 dipungut WAPU, 23 dipotong, 23r royalti, 42k/42s PPh final konstruksi/sewa; lux: PPN tanpa DPP nilai lain
const TAX_TYPES = {
  bkp: {label: 'Barang umum kena PPN', ppn: true, pph: '22', kind: 'barang'},
  lux: {label: 'Barang mewah (PPN penuh)', ppn: true, lux: true, pph: '22', kind: 'barang'},
  nonbkp: {label: 'Barang bebas / tidak kena PPN', ppn: false, pph: '22', kind: 'barang'},
  jasa: {label: 'Jasa umum kena PPN', ppn: true, pph: '23', kind: 'jasa'},
  konsultan: {label: 'Jasa konsultan, teknik, manajemen', ppn: true, pph: '23', kind: 'jasa'},
  angkut: {label: 'Jasa angkutan & pengiriman', ppn: true, pph: '23', kind: 'jasa'},
  katering: {label: 'Jasa katering', ppn: true, pph: '23', kind: 'jasa'},
  tenaga: {label: 'Jasa kebersihan, keamanan, tenaga kerja', ppn: true, pph: '23', kind: 'jasa'},
  rawat: {label: 'Jasa perawatan, perbaikan, instalasi', ppn: true, pph: '23', kind: 'jasa'},
  iklan: {label: 'Jasa iklan, desain, IT', ppn: true, pph: '23', kind: 'jasa'},
  nonjkp: {label: 'Jasa tidak kena PPN', ppn: false, pph: '23', kind: 'jasa'},
  sewalain: {label: 'Sewa kendaraan, alat, harta lain', ppn: true, pph: '23', kind: 'jasa'},
  sewa: {label: 'Sewa tanah/bangunan (PPh final)', ppn: true, pph: '42s', kind: 'jasa'},
  kons: {label: 'Jasa konstruksi (PPh final)', ppn: true, pph: '42k', kind: 'jasa'},
  royalti: {label: 'Royalti & lisensi', ppn: true, pph: '23r', kind: 'jasa'},
};
const PPH_LABEL = {22: 'PPh Pasal 22', 23: 'PPh Pasal 23', '23r': 'PPh Pasal 23 royalti', '42k': 'PPh final konstruksi', '42s': 'PPh final sewa'};
// PPN 12% dengan DPP nilai lain 11/12 untuk barang/jasa bukan mewah (PMK 131/2024). Semua tarif bisa diubah di Jual/Beli → Pajak.
const TAX = {pkp: false, skb: false, ppnRate: 12, dppNum: 11, dppDen: 12, pph22: 1.5, pph23: 2, pph23r: 15, pph42k: 1.75, pph42s: 10};

/* Tarif ketenagakerjaan & PPh 21. Angka BPJS, batas upah, dan UMP berubah berkala, sehingga bisa diubah di menu Karyawan → Aturan.
   TER: Lampiran PP 58/2023, [batas atas bruto bulanan dalam juta rupiah, tarif %]. */
const TER = {
  A: [[5.4,0],[5.65,.25],[5.95,.5],[6.3,.75],[6.75,1],[7.5,1.25],[8.55,1.5],[9.65,1.75],[10.05,2],[10.35,2.25],[10.7,2.5],[11.05,3],[11.6,3.5],[12.5,4],[13.75,5],[15.1,6],[16.95,7],[19.75,8],[24.15,9],[26.45,10],[28,11],[30.05,12],[32.4,13],[35.4,14],[39.1,15],[43.85,16],[47.8,17],[51.4,18],[56.3,19],[62.2,20],[68.6,21],[77.5,22],[89,23],[103,24],[125,25],[157,26],[206,27],[337,28],[454,29],[550,30],[695,31],[910,32],[1400,33],[Infinity,34]],
  B: [[6.2,0],[6.5,.25],[6.85,.5],[7.3,.75],[9.2,1],[10.75,1.5],[11.25,2],[11.6,2.5],[12.6,3],[13.6,4],[14.95,5],[16.4,6],[18.45,7],[21.85,8],[26,9],[27.7,10],[29.35,11],[31.45,12],[33.95,13],[37.1,14],[41.1,15],[45.8,16],[49.5,17],[53.8,18],[58.5,19],[64,20],[71,21],[80,22],[93,23],[109,24],[129,25],[163,26],[211,27],[374,28],[459,29],[555,30],[704,31],[957,32],[1405,33],[Infinity,34]],
  C: [[6.6,0],[6.95,.25],[7.35,.5],[7.8,.75],[8.85,1],[9.8,1.25],[10.95,1.5],[11.2,1.75],[12.05,2],[12.95,3],[14.15,4],[15.55,5],[17.05,6],[19.5,7],[22.7,8],[26.6,9],[28.1,10],[30.1,11],[32.6,12],[35.4,13],[38.9,14],[43,15],[47.4,16],[51.2,17],[55.8,18],[60.4,19],[66.7,20],[74.5,21],[83.2,22],[95.6,23],[110,24],[134,25],[169,26],[221,27],[390,28],[463,29],[561,30],[709,31],[965,32],[1419,33],[Infinity,34]],
};
const PTKP = {'TK/0': 54e6, 'TK/1': 58.5e6, 'TK/2': 63e6, 'TK/3': 67.5e6, 'K/0': 58.5e6, 'K/1': 63e6, 'K/2': 67.5e6, 'K/3': 72e6};
const TER_CAT = {'TK/0': 'A', 'TK/1': 'A', 'K/0': 'A', 'TK/2': 'B', 'TK/3': 'B', 'K/1': 'B', 'K/2': 'B', 'K/3': 'C'};
const PASAL17 = [[6e7, 5], [2.5e8, 15], [5e8, 25], [5e9, 30], [Infinity, 35]];
const EMP_STATUS = {pkwtt: 'PKWTT (tetap)', pkwt: 'PKWT (kontrak)', harian: 'Harian lepas'};
// umpMode: 'wajib' = memakai upah minimum; 'kesepakatan' = usaha mikro/kecil, upah menurut kesepakatan (UU 27/2026 Pasal 144: paling rendah 50% upah minimum yang berlaku)
const HR = {umpMode: 'wajib', ump: 0, floor: 0, workDays: 5, jkk: 0.24, jkm: 0.3, jhtCo: 3.7, jhtEe: 2, jpCo: 2, jpEe: 1, kesCo: 4, kesEe: 1,
  jpCap: 11086300, kesCap: 12000000, onJkk: true, onJkm: true, onJht: true, onJp: true, onKes: true};

// Jangka waktu PPh final 0,5% (tahun pajak sejak terdaftar); 0 = tanpa batas tahun.
// PP 20/2026 (berlaku 22 April 2026) menghapus Pasal 59 PP 55/2022: orang pribadi dan perseroan perorangan tidak lagi dibatasi tahun; koperasi 4 tahun
// (Pasal 57 ayat (2) huruf f), dan yang masa lamanya habis 2024-2029 sampai 2029 (Pasal II angka 1 huruf b); CV, firma, dan PT biasa hanya menghabiskan sisa masa lamanya (Pasal II angka 1 huruf e). Naskah dibaca 23-12-2026, jdih.kemenkeu.go.id
const ENTITY = {
  ptp: {label: 'PT Perorangan', years: 0, badan: true},
  pt:  {label: 'PT (persekutuan modal)', years: 3, badan: true},
  cv:  {label: 'CV / Firma / BUMDes', years: 4, badan: true},
  kop: {label: 'Koperasi', years: 4, badan: true},
  op:  {label: 'Usaha orang pribadi', years: 0, badan: false},
};
const OMZET_CAP = 4800000000; // batas peredaran bruto PPh final UMKM per tahun

// Identitas perusahaan diisi sendiri lewat menu Atur dan hanya tersimpan di perangkat/akun.
const PROFILE = {
  name: APP_NAME, tagline: APP_SLOGAN, bizLines: '', logo: '',
  address: '', npwp: '', nib: '', phone: '', email: '',
  preparedName: '', preparedTitle: 'Bagian Keuangan',
  checkedName: '', checkedTitle: 'Pimpinan',
  pphRate: 0.5, entity: 'ptp', taxYear: '', basis: 'akrual', bankInfo: '', invoiceNote: '', nitku: '',
  signImg: '', stampImg: '', // tanda tangan & stempel invoice: hanya di penyimpanan pengguna, tidak pernah di kode/repo
  revGoods: '4-101', revSvc: '4-102',
};

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
// Pemformat angka dan pembanding teks dibuat sekali. Hasilnya sama persis dengan toLocaleString('id-ID') dan
// localeCompare(), tetapi keduanya membuat objek Intl baru di setiap panggilan sehingga lambat di laporan ribuan baris.
const NUM_ID = new Intl.NumberFormat('id-ID'), QTY_ID = new Intl.NumberFormat('id-ID', {maximumFractionDigits: 3});
const cmpText = new Intl.Collator().compare;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
// Pembanding tanggal: bila semua tanggal di daftar berformat ISO (atau kosong), urutan Collator sama persis dengan
// perbandingan string biasa yang jauh lebih cepat; selain itu tetap Collator (hasil urutan identik).
const fastCmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const dateCmpOf = list => list.every(x => x.date === '' || ISO_DATE.test(x.date)) ? fastCmp : cmpText;
const rp = n => (n < 0 ? '−Rp ' : 'Rp ') + NUM_ID.format(Math.abs(Math.round(n)));
const parseNum = s => Math.round(Number(String(s).replace(/[^\d,-]/g, '').replace(',', '.')) || 0);
const parseMoney = s => Math.abs(parseNum(s));
// Jumlah barang: koma atau titik sebagai desimal; "1.000" dibaca seribu
const parseQty = s => { const v = String(s ?? '').trim(); return cleanQty(/,/.test(v) ? v.replace(/\./g, '').replace(',', '.') : /^\d{1,3}(\.\d{3})+$/.test(v) ? v.replace(/\./g, '') : v); };
const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
const fmtDate = d => { if (!d) return 'Saldo awal'; const [y, m, dd] = d.split('-'); return `${dd} ${MONTHS[+m - 1]} ${y}`; };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const $ = id => document.getElementById(id);
// Pembangun DOM aman (pengganti templat innerHTML): teks selalu menjadi simpul teks dan atribut diisi lewat
// setAttribute, jadi data pengguna tidak pernah diurai sebagai HTML (mdn/content: files/en-us/web/api/node/textcontent,
// files/en-us/web/api/element/setattribute; OWASP/CheatSheetSeries: cheatsheets/DOM_based_XSS_Prevention_Cheat_Sheet.md).
// Atribut bernilai null/undefined/false dilewati, true = atribut kosong; anak null/false/'' dilewati, array diratakan.
const kidsOf = (kids, out = []) => { for (const k of kids) { if (k == null || k === false || k === '') continue; if (Array.isArray(k)) kidsOf(k, out); else out.push(k instanceof Node ? k : String(k)); } return out; };
function setAttrs(e, attrs) {
  for (const k in attrs) { const v = attrs[k]; if (v != null && v !== false) e.setAttribute(k, v === true ? '' : String(v)); }
}
// Jalur cepat sel tabel: satu anak teks -> satu simpul teks lewat textContent (DOM sama dengan append, lebih ringan). true = sudah ditangani.
function textKid(e, k) {
  if (typeof k === 'string') { if (k !== '') e.textContent = k; return true; }
  if (typeof k === 'number') { e.textContent = String(k); return true; }
  return false;
}
function el(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  if (attrs) setAttrs(e, attrs);
  if (kids.length === 1 && textKid(e, kids[0])) return e;
  if (kids.length) for (const k of kidsOf(kids)) e.appendChild(typeof k === 'string' ? document.createTextNode(k) : k);
  return e;
}
// Baris tabel besar: prototipe <tr> (atribut sel) dibuat sekali lalu dikloning; sel diisi textContent/append.
// DOM identik dengan el() per sel, tetapi jauh lebih ringan untuk ribuan baris (mdn/content: files/en-us/web/api/node/clonenode).
function rowMaker(...cellAttrs) {
  const proto = el('tr', null, cellAttrs.map(a => el('td', a)));
  return (...vals) => { const r = proto.cloneNode(true); let td = r.firstElementChild; for (let i = 0; i < vals.length; i++, td = td.nextElementSibling) { const v = vals[i]; if (v == null || v === false || v === '') continue; if (typeof v === 'string' || typeof v === 'number') td.textContent = String(v); else td.append(...kidsOf([v])); } return r; };
}
const frag = (...kids) => { const f = document.createDocumentFragment(); f.append(...kidsOf(kids)); return f; };
const emptyRow = (span, text) => el('tr', null, el('td', {colspan: span, class: 'empty', 'data-label': ''}, text));
const moneyInput = el => el.oninput = () => { const n = parseNum(el.value); el.value = n ? n.toLocaleString('id-ID') : ''; };
const daysBetween = (a, b) => Math.round((new Date(b) - new Date(a)) / 864e5);
const inRange = (date, from, to) => (!from || date >= from) && (!to || date <= to);
const debounce = (fn, ms = 200) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const lastDayOf = ym => { const [y, m] = ym.split('-').map(Number); return `${ym}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`; };
const addMonths = (ym, n) => { let [y, m] = ym.split('-').map(Number); m += n; while (m > 12) { m -= 12; y++; } while (m < 1) { m += 12; y--; } return `${y}-${String(m).padStart(2, '0')}`; };
const displayName = () => state.company.name || company?.name || APP_NAME;

// Angka ke kata (untuk bukti kas)
function terbilang(n) {
  const s = ['', 'satu', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh', 'delapan', 'sembilan', 'sepuluh', 'sebelas'];
  const f = x => x < 12 ? s[x] : x < 20 ? f(x - 10) + ' belas' : x < 100 ? f(Math.floor(x / 10)) + ' puluh ' + f(x % 10)
    : x < 200 ? 'seratus ' + f(x - 100) : x < 1000 ? f(Math.floor(x / 100)) + ' ratus ' + f(x % 100)
    : x < 2000 ? 'seribu ' + f(x - 1000) : x < 1e6 ? f(Math.floor(x / 1000)) + ' ribu ' + f(x % 1000)
    : x < 1e9 ? f(Math.floor(x / 1e6)) + ' juta ' + f(x % 1e6) : x < 1e12 ? f(Math.floor(x / 1e9)) + ' miliar ' + f(x % 1e9)
    : f(Math.floor(x / 1e12)) + ' triliun ' + f(x % 1e12);
  const r = (f(Math.floor(Math.abs(n))) || 'nol').replace(/\s+/g, ' ').trim() + ' rupiah';
  return r[0].toUpperCase() + r.slice(1);
}

// Logo unggahan, atau inisial nama perusahaan bila belum ada logo
// Padanan DOM logoHTML (logo diperiksa LOGO_RE: hanya data URL gambar)
function logoEl(size) {
  const c = state.company;
  if (LOGO_RE.test(c.logo)) return el('img', {src: c.logo, width: size, height: size, alt: 'Logo', style: 'object-fit:contain;border-radius:10px;flex:0 0 auto'});
  return el('img', {src: BRAND_LOGO, width: size, height: size, alt: '', style: 'object-fit:contain;flex:0 0 auto'});
}

function defaultState() {
  const cat = (code, name, type, lr = true) => ({id: uid(), code, name, type, lr});
  return ensureCats({
    version: 4,
    company: {...PROFILE},
    security: {autoLockMin: 5},
    lastBackup: '',
    lockedUntil: '',
    audit: [],
    // Akun & kategori umum; ubah, tambah, atau hapus di menu Atur sesuai daftar akun perusahaan
    accounts: [
      {id: 'kas', code: '1-101', name: 'Kas', opening: 0},
      {id: 'bank', code: '1-102', name: 'Bank', opening: 0},
    ],
    categories: [
      cat('4-101', 'Penjualan', 'in'),
      cat('4-102', 'Pendapatan jasa', 'in'),
      cat('4-901', 'Pendapatan lain-lain', 'in'),
      cat('3-101', 'Setoran modal', 'in', false),
      cat('2-201', 'Penerimaan pinjaman', 'in', false),
      cat('5-101', 'Pembelian barang / harga pokok', 'out'),
      cat('5-201', 'Gaji dan BPJS', 'out'),
      cat('5-301', 'Sewa', 'out'),
      cat('5-302', 'Listrik, air & internet', 'out'),
      cat('5-303', 'Transportasi', 'out'),
      cat('5-304', 'ATK & perlengkapan', 'out'),
      cat('5-305', 'Administrasi bank', 'out'),
      cat('5-501', 'PPh final', 'out'),
      cat('5-901', 'Beban lain-lain', 'out'),
      cat('1-401', 'Pembelian aset tetap', 'out', false),
      cat('2-202', 'Pembayaran pokok pinjaman', 'out', false),
      cat('3-102', 'Prive / penarikan pemilik', 'out', false),
    ],
    tx: [],
    debts: [],
    items: [], vendors: [], trades: [], returns: [], adjusts: [], employees: [], payrolls: [],
    hr: {...HR}, tax: {...TAX}, ...erpDefaults(),
  });
}
const isSysCat = c => SYS_CATS.some(([code]) => code === c?.code);
// Pembelian persediaan hanya lewat menu Jual/Beli agar stok dan neraca tetap cocok
const manualCat = (c, keepId) => c.code !== ACC_PERSEDIAAN.code || c.id === keepId;
function ensureCats(s) {
  for (const [code, name, type, lr] of SYS_CATS)
    if (!s.categories.some(c => c.code === code)) s.categories.push({id: uid(), code, name, type, lr});
  return s;
}

/* ---------- Validasi data ----------
   Semua data dari penyimpanan, server, atau file backup dibersihkan dulu: id hanya huruf/angka, tanggal
   berformat baku, angka wajar, teks dibatasi panjangnya. Mencegah file palsu menyisipkan kode. */
const ID_RE = /^[A-Za-z0-9_-]{1,40}$/, DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const cleanStr = (v, max = 500) => String(v ?? '').slice(0, max);
const cleanNum = v => { const n = Number(v); return Number.isFinite(n) ? Math.max(-1e15, Math.min(1e15, Math.round(n))) : 0; };
const cleanId = v => ID_RE.test(String(v ?? '')) ? String(v) : null;
const cleanDate = v => {
  const s = String(v ?? ''); if (!DATE_RE.test(s)) return '';
  const [y, m, d] = s.split('-').map(Number);
  return m >= 1 && m <= 12 && d >= 1 && d <= new Date(y, m, 0).getDate() ? s : '';
};
const cleanQty = v => { const n = Number(v); return Number.isFinite(n) ? Math.max(0, Math.min(1e9, Math.round(n * 1000) / 1000)) : 0; };
const cleanPct = (v, def) => { const n = Number(v); return Number.isFinite(n) && n >= 0 && n <= 100 ? n : def; };
const list = v => Array.isArray(v) ? v : [];
// Objek kosong tanpa prototipe: `obj(x).k` sama persis dengan `x?.k` (undefined bila x null/undefined), tanpa cabang per bidang
const NONE = Object.freeze(Object.create(null));
const obj = v => v ?? NONE;
const optId = v => v ? cleanId(v) : null;           // sama dengan `x?.k ? cleanId(x.k) : null`
const pick = (v, yes, no) => v === yes ? yes : no;  // sama dengan `v === 'a' ? 'a' : 'b'`
const oneOf = (map, v, def) => Object.hasOwn(map, v) ? v : def;
const absNum = v => Math.abs(cleanNum(v));
const absParts = (o, keys) => Object.fromEntries(keys.map(k => [k, absNum(obj(o)[k])]));
// Rujukan pecah fungsi + tabel penanganan: eslint/eslint docs/src/rules/complexity.md ("refactor into smaller functions")
const copyIds = (x, o, keys) => { for (const k of keys) if (cleanId(o[k])) x[k] = o[k]; return x; };

function sanitizeHr(h) {
  h = h && typeof h === 'object' ? h : {};
  const r = {umpMode: h.umpMode === 'kesepakatan' ? 'kesepakatan' : 'wajib', workDays: +h.workDays === 6 ? 6 : 5};
  for (const k of ['ump', 'floor', 'jpCap', 'kesCap']) r[k] = h[k] === undefined ? HR[k] : Math.abs(cleanNum(h[k]));
  for (const k of ['jkk', 'jkm', 'jhtCo', 'jhtEe', 'jpCo', 'jpEe', 'kesCo', 'kesEe']) r[k] = cleanPct(h[k], HR[k]);
  for (const k of ['onJkk', 'onJkm', 'onJht', 'onJp', 'onKes']) r[k] = h[k] !== false;
  return r;
}
function sanitizeTax(h) {
  h = h && typeof h === 'object' ? h : {};
  const r = {pkp: h.pkp === true, skb: h.skb === true};
  for (const k of ['ppnRate', 'pph22', 'pph23', 'pph23r', 'pph42k', 'pph42s']) r[k] = cleanPct(h[k], TAX[k]);
  for (const k of ['dppNum', 'dppDen']) r[k] = +h[k] > 0 && +h[k] <= 1000 ? +h[k] : TAX[k];
  return r;
}
const cleanLine = l => ({itemId: cleanId(l?.itemId), qty: cleanQty(l?.qty), price: Math.abs(cleanNum(l?.price)), ...(cleanStr(l?.note, 300).trim() ? {note: cleanStr(l.note, 300).trim()} : {})});
// Isian SPJ perjalanan dinas (menempel pada invoice penjualan): hanya bidang yang terisi yang disimpan
const spjExtra = v => {
  const o = obj(v), r = {};
  for (const [k, max] of [['no', 20], ['date', 10], ['to', 160], ['addr', 300], ['person', 120], ['nip', 40], ['dest', 160], ['go', 10], ['back', 10], ['basis', 200], ['place', 60], ['forText', 400], ['flight', 200], ['pax', 80], ['names', 4000], ['code', 60], ['tickets', 4000], ['party', 160], ...DLG.SPJ_RINCI.map(x => [x[0], x[2]])]) {
    const v = cleanStr(o?.[k], max).trim();
    if (v) r[k] = v;
  }
  if (o?.sign === true) r.sign = true;
  if (Number.isInteger(o?.n) && o.n > 0) r.n = o.n; // banyaknya invoice dalam SPJ ini
  if (Array.isArray(o?.old) && o.old.length) r.old = o.old.map(x => cleanStr(x, 20)).filter(Boolean).slice(-20);
  if (Array.isArray(o?.att)) r.att = o.att.map(x => cleanStr(x, 30)).filter(Boolean).slice(0, 10);
  return Object.keys(r).length ? r : null;
};
// Isian invoice opsional pada penjualan: hanya disimpan bila diisi, agar catatan lama tetap identik
const invExtra = o => {
  const r = {}, s = cleanStr(o?.subject, 200).trim(), q = cleanStr(o?.qrText, 600).trim();
  if (s) r.subject = s;
  if (q) r.qrText = q;
  if (o?.sign === true) r.sign = true;
  if (absNum(o?.cost) > 0) r.cost = absNum(o.cost); // perantara (P-0368): harga beli yang diteruskan ke pemasok
  const spj = spjExtra(o?.spj);
  if (spj) r.spj = spj;
  return r;
};
function cleanPayLine(l) {
  const o = obj(l), n = k => cleanNum(o[k]);
  return {empId: cleanId(o.empId), name: cleanStr(o.name, 120), title: cleanStr(o.title, 120), ptkp: oneOf(PTKP, o.ptkp, 'TK/0'),
    status: oneOf(EMP_STATUS, o.status, 'pkwtt'), taxBy: pick(o.taxBy, 'perusahaan', 'karyawan'),
    days: cleanQty(o.days), otHours: cleanQty(o.otHours), hdHours: cleanQty(o.hdHours), rate: cleanPct(o.rate, 0),
    base: n('base'), fixed: n('fixed'), varAllow: n('varAllow'), ot: n('ot'), bonus: n('bonus'), deduct: n('deduct'), taxAllow: n('taxAllow'),
    bruto: n('bruto'), pph: n('pph'), net: n('net'), co: absParts(o.co, ['jkk', 'jkm', 'jht', 'jp', 'kes']), ee: absParts(o.ee, ['jht', 'jp', 'kes'])};
}

// Profil perusahaan: satu pembersih per bidang; bidang lain = teks biasa
const profileRev = (v, k) => /^[45]-\d{3}$/.test(String(v ?? '')) ? String(v) : PROFILE[k];
const PROFILE_CLEAN = {
  pphRate: v => Number.isFinite(+v) && +v >= 0 && +v <= 100 ? +v : PROFILE.pphRate,
  logo: v => typeof v === 'string' && v.length < 400000 && LOGO_RE.test(v) ? v : '',
  signImg: v => typeof v === 'string' && v.length <= SIGN_MAX_LEN && LOGO_RE.test(v) ? v : '',
  stampImg: v => typeof v === 'string' && v.length <= SIGN_MAX_LEN && LOGO_RE.test(v) ? v : '',
  entity: v => oneOf(ENTITY, v, PROFILE.entity),
  basis: v => pick(v, 'kas', 'akrual'),
  taxYear: v => /^(19|20)\d{2}$/.test(String(v ?? '')) ? String(v) : '',
  revGoods: profileRev, revSvc: profileRev,
};
const companyIn = c => typeof c === 'string' ? (c && c !== 'Nama Perusahaan' ? {name: c} : {}) : (c || {});
function sanitizeCompany(c) {
  const co = companyIn(c), company = {};
  for (const k of Object.keys(PROFILE)) company[k] = Object.hasOwn(PROFILE_CLEAN, k) ? PROFILE_CLEAN[k](co[k], k) : cleanStr(co[k] ?? PROFILE[k], 300);
  return company;
}
const CLEAN = {
  audit(a) { const o = obj(a); return {
  ts: cleanStr(o.ts, 30), by: cleanStr(o.by, 40), act: cleanStr(o.act, 20), ent: cleanStr(o.ent, 20),
  id: cleanId(o.id) || '', info: cleanStr(o.info, 600), ...(cleanId(o.u) ? {u: o.u} : {})}; },
  account(a) { const o = obj(a); return {id: cleanId(o.id), code: cleanStr(o.code, 20), name: cleanStr(o.name, 120), opening: cleanNum(o.opening)}; },
  category(c) { const o = obj(c); return {id: cleanId(o.id), code: cleanStr(o.code, 20), name: cleanStr(o.name, 120),
  type: pick(o.type, 'out', 'in'), lr: o.lr === undefined ? undefined : o.lr !== false}; },
  tx(t) {
    const o = obj(t), x = {id: cleanId(o.id), created: cleanNum(o.created), type: ['in', 'out', 'transfer'].includes(o.type) ? o.type : null,
      date: cleanDate(o.date), ref: cleanStr(o.ref, 40), amount: absNum(o.amount),
      accountId: cleanId(o.accountId), toAccountId: optId(o.toAccountId), categoryId: optId(o.categoryId), desc: cleanStr(o.desc)};
    copyIds(x, o, ['debtId', 'tradeId', 'payrollId', 'returnId', 'kasbonId']);
    CLEAN.txCocok(x, o);
    return copyIds(x, o, ['centerId']);
  },
  // Tanda Cocok: `cleared` (masuk/keluar, dan tanda lama mutasi) atau `clearedSide` (mutasi: sisi akun asal lalu akun tujuan;
  // c = cocok, l = bawaan tanda lama yang belum diperiksa ulang, - = belum)
  txCocok(x, o) {
    const sisi = typeof o.clearedSide === 'string' && x.type === 'transfer' ? o.clearedSide : '';
    if (o.cleared === true) x.cleared = true;
    else if (/^[cl-]{2}$/.test(sisi) && sisi !== '--') x.clearedSide = sisi;
  },
  debt(d) { const o = obj(d); return copyIds({id: cleanId(o.id), created: cleanNum(o.created),
  kind: pick(o.kind, 'utang', 'piutang'), party: cleanStr(o.party, 120), ref: cleanStr(o.ref, 40),
  date: cleanDate(o.date), due: cleanDate(o.due), amount: absNum(o.amount),
  categoryId: cleanId(o.categoryId), desc: cleanStr(o.desc)}, o, ['tradeId']); },
  item(i) { const o = obj(i); return {id: cleanId(o.id), code: cleanStr(o.code, 30), name: cleanStr(o.name, 120), unit: cleanStr(o.unit, 20),
  kind: pick(o.kind, 'jasa', 'barang'), taxType: oneOf(TAX_TYPES, o.taxType, pick(o.kind, 'jasa', 'bkp')), price: absNum(o.price), openQty: cleanQty(o.openQty),
  openCost: absNum(o.openCost), minQty: cleanQty(o.minQty), leadDays: absNum(o.leadDays)}; },
  vendor(v) { const o = obj(v); return {id: cleanId(o.id), name: cleanStr(o.name, 120), pic: cleanStr(o.pic, 120), phone: cleanStr(o.phone, 40),
  email: cleanStr(o.email, 120), address: cleanStr(o.address, 300), npwp: cleanStr(o.npwp, 30), bank: cleanStr(o.bank, 120),
  terms: absNum(o.terms), note: cleanStr(o.note, 300), pkp: o.pkp === true, wapu: o.wapu === true, noPph: o.noPph === true}; },
  pphPart(x) { const o = obj(x); return {code: oneOf(PPH_LABEL, o.code, '23'), base: absNum(o.base), rate: cleanPct(o.rate, 0), amt: absNum(o.amt)}; },
  // Rincian baris dan isian invoice hanya milik penjualan; pembelian tidak pernah membawanya
  tradeLine(l, sale) { const x = cleanLine(l); if (!sale) delete x.note; return x; },
  trade(t) { const o = obj(t), sale = pick(o.kind, 'purchase', 'sale') === 'sale'; return {id: cleanId(o.id), created: cleanNum(o.created), kind: pick(o.kind, 'purchase', 'sale'),
  date: cleanDate(o.date), ref: cleanStr(o.ref, 40), vendorId: optId(o.vendorId), party: cleanStr(o.party, 120),
  lines: list(o.lines).map(l => CLEAN.tradeLine(l, sale)).filter(l => l.itemId && l.qty > 0), discount: absNum(o.discount), extra: absNum(o.extra),
  pay: pick(o.pay, 'credit', 'cash'), accountId: optId(o.accountId), due: cleanDate(o.due), desc: cleanStr(o.desc),
  ppn: absNum(o.ppn), pph: absNum(o.pph), wapu: o.wapu === true, wapuKind: pick(o.wapuKind, 'gov', 'other'), cut: o.cut === true, ppnCredit: o.ppnCredit === true,
  pphParts: list(o.pphParts).map(CLEAN.pphPart),
  srcId: optId(o.srcId), whId: optId(o.whId), salesId: optId(o.salesId),
  fpNo: cleanStr(o.fpNo, 40), fpDate: cleanDate(o.fpDate), poNo: cleanStr(o.poNo, 60), custAddr: cleanStr(o.custAddr, 300), custNpwp: cleanStr(o.custNpwp, 30), ...(sale ? invExtra(o) : {})}; },
  retLine(l) { const o = obj(l); return {idx: absNum(o.idx), itemId: cleanId(o.itemId), qty: cleanQty(o.qty)}; },
  return(r) { const o = obj(r); return {id: cleanId(o.id), created: cleanNum(o.created), kind: pick(o.kind, 'purchase', 'sale'), origId: cleanId(o.origId),
  date: cleanDate(o.date), ref: cleanStr(o.ref, 40), lines: list(o.lines).map(CLEAN.retLine).filter(l => l.itemId && l.qty > 0),
  settle: pick(o.settle, 'debt', 'cash'), accountId: optId(o.accountId), debtId: optId(o.debtId), desc: cleanStr(o.desc),
  dpp: absNum(o.dpp), ppn: absNum(o.ppn), pph: absNum(o.pph), wapu: o.wapu === true, ppnCredit: o.ppnCredit === true}; },
  adjLine(l) { const o = obj(l); return {itemId: cleanId(o.itemId), counted: cleanQty(o.counted), diff: Number.isFinite(+o.diff) ? Math.round(+o.diff * 1000) / 1000 : 0}; },
  adjust(a) { const o = obj(a); return {id: cleanId(o.id), created: cleanNum(o.created), date: cleanDate(o.date), ref: cleanStr(o.ref, 40), desc: cleanStr(o.desc), whId: optId(o.whId),
  lines: list(o.lines).map(CLEAN.adjLine).filter(l => l.itemId)}; },
  employee(e) { const o = obj(e); return {id: cleanId(o.id), created: cleanNum(o.created), name: cleanStr(o.name, 120), nik: cleanStr(o.nik, 20),
  npwp: cleanStr(o.npwp, 30), title: cleanStr(o.title, 120), gender: pick(o.gender, 'P', 'L'),
  status: oneOf(EMP_STATUS, o.status, 'pkwtt'), joinDate: cleanDate(o.joinDate), endDate: cleanDate(o.endDate), exitDate: cleanDate(o.exitDate),
  ptkp: oneOf(PTKP, o.ptkp, 'TK/0'), wage: absNum(o.wage), allow: absNum(o.allow),
  taxBy: pick(o.taxBy, 'perusahaan', 'karyawan'), bpjsTk: o.bpjsTk !== false, bpjsKes: o.bpjsKes !== false,
  bpjsTkNo: cleanStr(o.bpjsTkNo, 30), bpjsKesNo: cleanStr(o.bpjsKesNo, 30), bank: cleanStr(o.bank, 120)}; },
  payroll(p) { const o = obj(p); return {id: cleanId(o.id), created: cleanNum(o.created), period: /^\d{4}-(0[1-9]|1[0-2])$/.test(String(o.period ?? '')) ? o.period : '',
  date: cleanDate(o.date), ref: cleanStr(o.ref, 40), accountId: cleanId(o.accountId), lines: list(o.lines).map(cleanPayLine).filter(l => l.empId)}; },
};
function sanitizeState(d) {
  if (!d || typeof d !== 'object' || !Array.isArray(d.tx) || !Array.isArray(d.accounts) || !Array.isArray(d.categories))
    throw new Error('Struktur data tidak dikenali');
  const autoLock = +obj(d.security).autoLockMin;
  return {
    version: cleanNum(d.version),
    company: sanitizeCompany(d.company),
    security: {autoLockMin: [1, 5, 15, 30].includes(autoLock) ? autoLock : 5},
    lastBackup: cleanDate(d.lastBackup),
    lockedUntil: cleanDate(d.lockedUntil),
    audit: list(d.audit).slice(-20000).map(CLEAN.audit).filter(a => a.ts && a.act),
    accounts: d.accounts.map(CLEAN.account).filter(a => a.id),
    categories: d.categories.map(CLEAN.category).filter(c => c.id),
    tx: d.tx.map(CLEAN.tx).filter(t => t.id && t.type && t.date && t.accountId),
    debts: list(d.debts).map(CLEAN.debt).filter(x => x.id && x.date),
    items: list(d.items).map(CLEAN.item).filter(i => i.id && i.name),
    vendors: list(d.vendors).map(CLEAN.vendor).filter(v => v.id && v.name),
    trades: list(d.trades).map(CLEAN.trade).filter(t => t.id && t.date && t.lines.length),
    returns: list(d.returns).map(CLEAN.return).filter(r => r.id && r.origId && r.date && r.lines.length),
    adjusts: list(d.adjusts).map(CLEAN.adjust).filter(a => a.id && a.date && a.lines.length),
    employees: list(d.employees).map(CLEAN.employee).filter(e => e.id && e.name),
    payrolls: list(d.payrolls).map(CLEAN.payroll).filter(p => p.id && p.period && p.date && p.lines.length),
    hr: sanitizeHr(d.hr), tax: sanitizeTax(d.tax), ...sanitizeErp(d),
  };
}

const fillLr = s => s.categories.forEach(c => {
  if (c.lr === undefined) c.lr = !/modal|setoran pemilik|pinjaman|prive/i.test(c.name);
});

// Melengkapi data versi lama
function migrate() {
  // Data versi pertama tanpa transaksi diganti daftar akun & kategori bawaan terbaru
  if (!state.version && !state.tx.length && !state.debts.length) {
    const d = defaultState();
    state.accounts = d.accounts; state.categories = d.categories;
  }
  state.version = DLG.versi(state);
  fillLr(state);
  ensureCats(state);
  fixTitipan(state);
}
// Perbaikan Versi 35: titipan perantara sempat memakai kode 2-103 yang ternyata akun sistem Utang PPh 21.
// Kategori titipan dipindah ke 2-110, dan transaksi "[Perantara] … diteruskan" yang masuk ke Utang PPh 21 dipindah ke titipan.
function fixTitipan(s) {
  const moved = [];
  for (const c of s.categories) if (c.code === '2-103' && (c.name === TITIPAN.in || c.name === TITIPAN.out)) { c.code = TITIPAN.code; moved.push(c.name); }
  const pph21 = s.categories.find(c => c.code === ACC_PPH21.code && c.name === ACC_PPH21.name && c.type === 'out');
  const wrong = pph21 ? s.tx.filter(t => t.type === 'out' && t.categoryId === pph21.id && /^\[Perantara\].*· diteruskan ke /.test(t.desc || '')) : [];
  if (wrong.length) {
    let out = s.categories.find(c => c.code === TITIPAN.code && c.type === 'out' && c.lr === false);
    if (!out) { out = {id: uid(), code: TITIPAN.code, name: TITIPAN.out, type: 'out', lr: false}; s.categories.push(out); }
    wrong.forEach(t => { t.categoryId = out.id; });
  }
  if (moved.length || wrong.length) s.audit.push({ts: new Date().toISOString(), by: 'sistem/perbaikan', act: 'ubah', ent: 'kategori', id: '', info: `Perbaikan otomatis titipan perantara: kategori ke ${TITIPAN.code} (${moved.length}), transaksi dipindah dari Utang PPh 21 (${wrong.length})`});
}

/* ---------- Enkripsi (AES-GCM 256, kunci dari kata sandi lewat PBKDF2-SHA256) ---------- */
const te = new TextEncoder(), td = new TextDecoder();
const hasCrypto = !!(window.crypto && crypto.subtle);
function toB64(buf) {
  const u = new Uint8Array(buf); let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
  return btoa(s);
}
const fromB64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function deriveKey(pw, salt, iter) {
  const base = await crypto.subtle.importKey('raw', te.encode(pw), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({name: 'PBKDF2', salt, iterations: iter, hash: 'SHA-256'}, base,
    {name: 'AES-GCM', length: 256}, false, ['encrypt', 'decrypt']);
}
async function seal(v, json) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({name: 'AES-GCM', iv}, v.key, te.encode(json));
  return {enc: 1, app: 'keuangan-umkm', iter: v.iter, salt: toB64(v.salt), iv: toB64(iv), ct: toB64(ct)};
}
async function unseal(key, env) {
  const pt = await crypto.subtle.decrypt({name: 'AES-GCM', iv: fromB64(env.iv)}, key, fromB64(env.ct));
  return JSON.parse(td.decode(pt));
}
const isEnvelope = x => x && x.enc === 1 && typeof x.salt === 'string' && typeof x.iv === 'string' && typeof x.ct === 'string';
const envIter = env => Number.isInteger(env.iter) && env.iter >= 100000 && env.iter <= 5e6 ? env.iter : PBKDF2_ITER;

let state = null;
let vault = null; // {key, salt, iter} selama kata sandi aktif dan aplikasi terbuka
let saving = Promise.resolve();
let storeKey = KEY;
let currentView = 'dashboard';

/* ---------- Hasil hitung bersama (dihitung sekali per perubahan data) ---------- */
let memo = null;
const addTo = (m, k, v) => m.set(k, (m.get(k) || 0) + v);
// Saldo tiap akun kas/bank dan jumlah yang sudah dibayar per tagihan
function cashAndPaid() {
  const paid = new Map(), bal = new Map();
  state.accounts.forEach(a => bal.set(a.id, a.opening));
  for (const t of state.tx) {
    if (t.debtId) addTo(paid, t.debtId, t.amount);
    if (t.type === 'in') addTo(bal, t.accountId, t.amount);
    else if (t.type === 'out') bal.set(t.accountId, (bal.get(t.accountId) || 0) - t.amount);
    else { bal.set(t.accountId, (bal.get(t.accountId) || 0) - t.amount); addTo(bal, t.toAccountId, t.amount); }
  }
  for (const r of state.returns) if (r.debtId) addTo(paid, r.debtId, retPay(r));
  return {paid, bal};
}
function M() {
  if (memo) return memo;
  const {paid, bal} = cashAndPaid();
  memo = {paid, bal, _journal: null, get journal() { return this._journal ||= buildJournal(); },
    _stock: null, get stock() { return this._stock ||= stockCalc(); },
    _byDebt: null, get byDebt() { return this._byDebt ||= debtIndex(); }};
  return memo;
}

// Transaksi dan retur per faktur (urutan asli dipertahankan) untuk paidOf(d, tanggal)
function debtIndex() {
  const m = new Map(), of = id => m.get(id) || (m.set(id, {tx: [], ret: []}), m.get(id));
  for (const t of state.tx) if (t.debtId) of(t.debtId).tx.push(t);
  for (const r of state.returns) if (r.debtId) of(r.debtId).ret.push(r);
  return m;
}

/* ---------- Jejak audit ----------
   Setiap penambahan, perubahan, dan penghapusan dicatat (waktu, pengguna, perangkat, ringkasan) dan ikut
   tersimpan/tersinkron bersama data. Catatan audit tidak bisa diubah atau dihapus dari aplikasi. */
const txSummary = t => `${t.ref || '-'} · ${t.date} · ${TYPE_LABEL[t.type]} · ${rp(t.amount)} · ${accName(t.accountId)}${t.type === 'transfer' ? ' → ' + accName(t.toAccountId) : ' · ' + catName(t.categoryId)}${t.desc ? ' · ' + t.desc : ''}`;
const debtSummary = d => `${d.kind} · ${d.ref || '-'} · ${d.party} · ${d.date} · ${rp(d.amount)} · ${catName(d.categoryId)}`;
function log(act, ent, id, info) {
  const a = {ts: new Date().toISOString(), by: (cloudInfo?.username ? '@' + cloudInfo.username : 'perangkat') + '/' + deviceId.slice(0, 6),
    act, ent, id: id || '', info: String(info).slice(0, 600)};
  if (company && cloudUser) a.u = cloudUser.uid; // menentukan kelompok audit milik akun ini; server menolak bila uid-nya bukan milik penulis
  state.audit.push(a);
}
const isLocked = date => !!state.lockedUntil && !!date && date <= state.lockedUntil;
const lockMsg = () => `Periode s.d. ${fmtDate(state.lockedUntil)} sudah ditutup (tutup buku). Data di periode itu tidak bisa diubah atau dihapus.`;
function askReason(what) {
  const r = prompt(`Alasan ${what} (wajib, tercatat di jejak audit):`);
  if (r === null) return null;
  if (r.trim().length < 5) { toast('Alasan minimal 5 karakter'); return null; }
  return r.trim().slice(0, 200);
}

/* ---------- Akun & sinkron server ---------- */
let Cloud = null;          // modul cloud.js bila konfigurasi Firebase terisi
let cloudUser = null, cloudInfo = null, offlineAccount = false;
let dirty = false, pushTimer = null, syncMsg = '', syncBase = null;
let cloudReachable = false, localMergePending = false, mergeBusy = false, mergeAgain = false, mergeNote = '';
const deviceId = (() => {
  try { let id = localStorage.getItem(DEVICE_KEY); if (!id) { id = uid() + uid(); localStorage.setItem(DEVICE_KEY, id); } return id; }
  catch { return uid(); }
})();
const metaKey = () => storeKey + '-meta';
function readMeta() { try { return JSON.parse(localStorage.getItem(metaKey())) || {updatedAt: 0}; } catch { return {updatedAt: 0}; } }
const writeMeta = meta => localStorage.setItem(metaKey(), JSON.stringify(meta));
// Salinan pengaman (data rusak) dibatasi 3 terakhir agar ruang penyimpanan perangkat tidak penuh
// dan penyimpanan data utama tidak ikut gagal
const COPY_KEEP = 3;
function keepCopy(prefix, value) {
  try {
    const old = Object.keys(localStorage).filter(k => k.startsWith(prefix)).sort((a, b) => +a.slice(prefix.length) - +b.slice(prefix.length));
    old.slice(0, Math.max(0, old.length - COPY_KEEP + 1)).forEach(k => localStorage.removeItem(k));
    localStorage.setItem(prefix + Date.now(), value);
  } catch { /* penyimpanan peramban tidak tersedia (mode privat/kuota penuh): lanjut tanpa menyimpan */ }
}
const conflictKeys = () => Object.keys(localStorage).filter(k => k.startsWith(storeKey + '-konflik-')).sort();

function setSync(msg) {
  syncMsg = msg;
  const el = document.getElementById('syncStatus'); if (el) el.textContent = msg;
}
function schedulePush() {
  clearTimeout(pushTimer);
  setSync('Menyimpan ke server…');
  pushTimer = setTimeout(pushNow, 1500);
}
async function pushNow() {
  clearTimeout(pushTimer);
  if (!cloudUser || !dirty) return;
  if (!navigator.onLine) return setSync('Offline — perubahan disinkron otomatis saat online.');
  REMOTE.busy ||= REMOTE.push().finally(() => { REMOTE.busy = null; });
  return REMOTE.busy;
}
addEventListener('online', () => { if (dirty) pushNow(); });
// Penanda koneksi di kepala halaman: pengguna tahu isiannya tersimpan di perangkat dan akan dikirim nanti
function netBadge() { const b = document.getElementById('netBadge'); if (b) b.hidden = navigator.onLine; }
addEventListener('online', () => { netBadge(); if (company && !company.lihat) setSync('Kembali online: mengirim perubahan ke server…'); });
addEventListener('offline', () => { netBadge(); setSync('Offline: perubahan tersimpan di perangkat dan dikirim otomatis saat online.'); });
addEventListener('DOMContentLoaded', netBadge);

// Server sudah diubah perangkat lain: isian perangkat ini disimpan sebagai salinan, lalu versi server dipakai.
// Isi yang sama persis tidak disalin dan tidak diberitahukan.
async function resolveConflict() {
  const f = state && await REMOTE.fetch(); // selama layar terkunci, bentrok menunggu sampai dibuka
  if (!f) return REMOTE.later('BELUM tersimpan: data di server berubah dan belum bisa dimuat — dicoba lagi otomatis.');
  const mine = REMOTE.out.updatedAt, n = REMOTE.differ(state, f.d), key = n === 0 ? '' : REMOTE.keep(REMOTE.out.payload, n, REMOTE.out.updatedAt);
  if (n !== 0 && !key) return REMOTE.hold();
  if (!REMOTE.accept(f)) return REMOTE.hold(); // salinannya dibiarkan: mungkin satu-satunya yang ada di perangkat
  if (n === 0) REMOTE.drop(mine);
  REMOTE.badge();
  setSync(n === 0 ? 'Tersinkron dengan server' : `Versi server dipakai. ${n} catatan yang berbeda dari perangkat ini ada di salinan di bawah.`);
  // Penggabungan data tanpa akun yang tertolak diulang di atas versi server terbaru
  if (localMergePending) {
    localMergePending = false; mergeAgain = true;
    if (!mergeBusy) mergeLocalData();
    return;
  }
  if (n !== 0) toast(`Data diubah di perangkat lain. Versi server dipakai; ${n} catatan yang berbeda disimpan sebagai salinan (Atur → Akun).`);
}

/* ---------- Penggabungan data mode tanpa akun ke akun ----------
   Data tanpa akun otomatis masuk ke akun saat pengguna masuk. Data di perangkat baru dihapus setelah server
   mengonfirmasi tersimpan, dan penggabungan aman diulang: yang sudah masuk tidak akan tergandakan. */
const hasBooks = s => !!(s.tx.length || s.debts.length || s.accounts.some(a => a.opening) || s.items.length || s.vendors.length || s.employees.length);
const hasData = s => !!(hasBooks(s) || s.audit.length || s.company.name || s.company.logo);

// Langkah penggabungan (urutan sama dengan sebelumnya; tiap langkah memakai konteks bersama c)
const MERGE = {
  norm: s => String(s).trim().toLowerCase(),
  remap: (m, id) => m.get(id) ?? id,
  remapOpt: (m, id) => (id ? m.get(id) ?? id : null),
  lines: (m, lines) => lines.map(l => ({...l, itemId: m.get(l.itemId) ?? l.itemId})),
  // Akhiran -P1, -P2, ... pertama yang belum dipakai
  suffix(base, taken) { let n = 1; while (taken(`${base}-P${n}`)) n++; return `${base}-P${n}`; },
  count(c, date) { if (c.closed(date)) c.stats.closed++; },
  // Catatan L yang id-nya belum ada di S[col] diproses fn (himpunan id diambil sekali, sebelum perulangan)
  each(c, col, fn) { const ids = new Set(c.S[col].map(x => x.id)); for (const x of c.L[col]) if (!ids.has(x.id)) fn(x); },
  audit(S, from) {
    const seen = new Set(S.audit.map(auditKey));
    from.forEach(a => { if (!seen.has(auditKey(a))) S.audit.push(a); });
    S.audit.sort((a, b) => a.ts.localeCompare(b.ts));
  },
  // Akun server belum berisi pembukuan: seluruh data perangkat dipakai apa adanya
  fresh(A, L, stats) {
    const S = structuredClone(L);
    S.security = A.security;
    for (const k of Object.keys(PROFILE)) if (A.company[k] && !S.company[k]) S.company[k] = A.company[k];
    MERGE.audit(S, A.audit);
    stats.tx = L.tx.length; stats.debts = L.debts.length;
    return {merged: S, stats};
  },
  categories({S, L, stats, catMap}) {
    const norm = MERGE.norm, usedCats = new Set([...L.tx.map(t => t.categoryId), ...L.debts.map(d => d.categoryId)]);
    for (const c of L.categories) {
      const same = S.categories.find(x => x.id === c.id)
        || S.categories.find(x => x.type === c.type && x.code === c.code && norm(x.name) === norm(c.name));
      if (same) catMap.set(c.id, same.id);
      else if (usedCats.has(c.id)) { S.categories.push({...c}); catMap.set(c.id, c.id); stats.categories++; }
    }
  },
  adoptOpening({S, stats}, same, a) {
    if (!same.opening && a.opening) { same.opening = a.opening; if (S.lockedUntil) stats.closed++; }
  },
  account(c, a) {
    const {S, L, stats, accMap} = c, norm = MERGE.norm;
    const used = a.opening || L.tx.some(t => t.accountId === a.id || t.toAccountId === a.id);
    if (!used) return;
    const copyId = ('lokal-' + a.id).slice(0, 40);
    const copy = S.accounts.find(x => x.id === copyId);
    if (copy) { accMap.set(a.id, copy.id); return; }
    const same = S.accounts.find(x => x.code === a.code && norm(x.name) === norm(a.name));
    if (same && (same.opening === a.opening || !a.opening || !same.opening)) {
      MERGE.adoptOpening(c, same, a);
      accMap.set(a.id, same.id);
    } else {
      // Saldo awal berbeda: dibuat akun terpisah agar tidak ada saldo yang hilang atau tertimpa
      S.accounts.push({...a, id: copyId, name: `${a.name} (dari perangkat)`.slice(0, 120)});
      accMap.set(a.id, copyId); stats.accounts++;
    }
  },
  tx(c, t, refs) {
    const {S, stats, accMap, catMap} = c;
    const x = {...t, accountId: MERGE.remap(accMap, t.accountId), toAccountId: MERGE.remapOpt(accMap, t.toAccountId),
      categoryId: MERGE.remapOpt(catMap, t.categoryId)};
    if (x.ref && refs.has(x.ref)) { x.ref = MERGE.suffix(x.ref.slice(0, 35), r => refs.has(r)); stats.renumbered++; }
    if (x.ref) refs.add(x.ref);
    MERGE.count(c, x.date);
    S.tx.push(x); stats.tx++;
  },
  txs(c) {
    const refs = new Set(c.S.tx.map(t => t.ref).filter(Boolean));
    MERGE.each(c, 'tx', t => MERGE.tx(c, t, refs));
  },
  debts(c) {
    MERGE.each(c, 'debts', d => {
      MERGE.count(c, d.date);
      c.S.debts.push({...d, categoryId: MERGE.remap(c.catMap, d.categoryId)}); c.stats.debts++;
    });
  },
  sameStock: (same, i) => !i.openQty || !same.openQty || (same.openQty === i.openQty && same.openCost === i.openCost),
  adoptStock({S, stats}, same, i) {
    if (!same.openQty && i.openQty) { same.openQty = i.openQty; same.openCost = i.openCost; if (S.lockedUntil) stats.closed++; }
  },
  // Barang, vendor, dan karyawan yang sama dipersatukan; stok awal yang berbeda dibuat terpisah agar tidak tertimpa
  item(c, i) {
    const {S, stats, itemMap} = c, norm = MERGE.norm;
    const copyId = ('lokal-' + i.id).slice(0, 40), copy = S.items.find(x => x.id === copyId);
    if (copy) { itemMap.set(i.id, copy.id); return; }
    const same = S.items.find(x => x.id === i.id) || S.items.find(x => x.kind === i.kind && norm(x.name) === norm(i.name));
    if (same && MERGE.sameStock(same, i)) {
      MERGE.adoptStock(c, same, i);
      itemMap.set(i.id, same.id);
    } else if (same) {
      S.items.push({...i, id: copyId, name: `${i.name} (dari perangkat)`.slice(0, 120)});
      itemMap.set(i.id, copyId); stats.items++;
    } else { S.items.push({...i}); stats.items++; }
  },
  vendors({S, L, stats, venMap}) {
    const norm = MERGE.norm;
    for (const v of L.vendors) {
      const same = S.vendors.find(x => x.id === v.id) || S.vendors.find(x => norm(x.name) === norm(v.name));
      if (same) venMap.set(v.id, same.id); else { S.vendors.push({...v}); stats.vendors++; }
    }
  },
  employees({S, L, stats, empMap}) {
    const norm = MERGE.norm;
    for (const e of L.employees) {
      const same = S.employees.find(x => x.id === e.id) || S.employees.find(x => e.nik ? x.nik === e.nik : norm(x.name) === norm(e.name));
      if (same) empMap.set(e.id, same.id); else { S.employees.push({...e}); stats.employees++; }
    }
  },
  trade(c, t) {
    const {S, L, stats} = c;
    const linked = L.tx.find(x => x.tradeId === t.id);
    let ref = (linked ? S.tx.find(x => x.id === linked.id)?.ref : null) || t.ref;
    if (S.trades.some(x => x.ref === ref)) {
      ref = MERGE.suffix(ref.slice(0, 35), r => S.trades.some(x => x.ref === r)); stats.renumbered++;
      S.debts.forEach(d => { if (d.tradeId === t.id) d.ref = ref; });
    }
    MERGE.count(c, t.date);
    S.trades.push({...t, ref, vendorId: MERGE.remapOpt(c.venMap, t.vendorId), accountId: MERGE.remapOpt(c.accMap, t.accountId),
      lines: MERGE.lines(c.itemMap, t.lines)});
    stats.trades++;
  },
  stockDocs(c) {
    const {S, stats, accMap, itemMap} = c;
    const retIds = new Set(S.returns.map(r => r.id)), adjIds = new Set(S.adjusts.map(x => x.id));
    for (const r of c.L.returns) {
      if (retIds.has(r.id)) continue;
      MERGE.count(c, r.date);
      S.returns.push({...r, accountId: MERGE.remapOpt(accMap, r.accountId), lines: MERGE.lines(itemMap, r.lines)});
      stats.trades++;
    }
    for (const x of c.L.adjusts) {
      if (adjIds.has(x.id)) continue;
      MERGE.count(c, x.date);
      S.adjusts.push({...x, lines: MERGE.lines(itemMap, x.lines)});
      stats.trades++;
    }
  },
  payroll(c, p) {
    const {S, L, empMap} = c;
    const linked = L.tx.find(x => x.payrollId === p.id), ref = linked ? S.tx.find(x => x.id === linked.id)?.ref : null;
    MERGE.count(c, p.date);
    S.payrolls.push({...p, ref: ref || p.ref, accountId: MERGE.remap(c.accMap, p.accountId),
      lines: p.lines.map(l => ({...l, empId: empMap.get(l.empId) ?? l.empId}))});
    c.stats.payrolls++;
  },
  COMPANY_KEYS: ['name', 'tagline', 'bizLines', 'logo', 'signImg', 'stampImg', 'address', 'npwp', 'nib', 'phone', 'email', 'preparedName', 'checkedName', 'taxYear', 'bankInfo', 'invoiceNote'],
  company(S, L) {
    for (const k of MERGE.COMPANY_KEYS) if (!S.company[k] && L.company[k]) S.company[k] = L.company[k];
  },
};

function mergeStates(A, L) {
  const stats = {tx: 0, debts: 0, accounts: 0, categories: 0, renumbered: 0, closed: 0, items: 0, vendors: 0, employees: 0, trades: 0, payrolls: 0};
  if (!hasBooks(A)) return MERGE.fresh(A, L, stats);
  const S = structuredClone(A);
  const c = {S, L, stats, closed: date => !!S.lockedUntil && date <= S.lockedUntil,
    catMap: new Map(), accMap: new Map(), itemMap: new Map(), venMap: new Map(), empMap: new Map()};
  MERGE.categories(c);
  L.accounts.forEach(a => MERGE.account(c, a));
  MERGE.txs(c);
  MERGE.debts(c);
  const noEmployees = !S.employees.length, noTrades = !S.trades.length;
  L.items.forEach(i => MERGE.item(c, i));
  MERGE.vendors(c);
  MERGE.employees(c);
  if (noEmployees && L.employees.length) S.hr = {...L.hr};
  if (noTrades && L.trades.length) S.tax = {...L.tax};
  MERGE.each(c, 'trades', t => MERGE.trade(c, t));
  MERGE.stockDocs(c);
  MERGE.each(c, 'payrolls', p => MERGE.payroll(c, p));
  const {itemMap, venMap, empMap, accMap, catMap} = c;
  mergeErp(S, L, {itemMap, venMap, empMap, accMap, catMap});
  MERGE.company(S, L);
  MERGE.audit(S, L.audit);
  return {merged: S, stats};
}
const auditKey = a => [a.ts, a.id, a.act, a.info].join('|');

function clearLocalStore() { localStorage.removeItem(KEY); localStorage.removeItem(KEY + '-meta'); REMOTE.dropV5(KEY); }
function finishLocalMerge() {
  localMergePending = false;
  clearLocalStore();
  toast('Data dari perangkat ini sudah tersimpan di akun Anda. ' + mergeNote);
  mergeNote = '';
  renderAll();
}
// Penggabungan siap: ada akun, server terjangkau, data sudah dimuat, bukan perusahaan bersama, dan belum berjalan
const mergeReady = () => !(mergeBusy || !cloudUser || !cloudReachable || !state || company);
Object.assign(MERGE, {
  // Data tanpa akun terenkripsi: kata sandi diminta sampai benar; null bila dibatalkan
  async unsealLocal(env) {
    const salt = fromB64(env.salt), iter = envIter(env);
    for (;;) {
      const pw = await askPassword({title: 'Kata sandi data di perangkat ini',
        hint: 'Data tanpa akun di perangkat ini terenkripsi. Masukkan kata sandinya agar bisa digabung ke akun Anda. Bila dibatalkan, data tetap aman dan bisa digabung nanti.'});
      if (pw === null) return null;
      try { const key = await deriveKey(pw, salt, iter); return {d: await unseal(key, env), localVault: {key, salt, iter}}; }
      catch { toast('Kata sandi salah'); }
    }
  },
  async readLocal(raw) {
    const d = JSON.parse(raw);
    return isEnvelope(d) ? MERGE.unsealLocal(d) : {d, localVault: null};
  },
  apply(L, localVault) {
    const {merged, stats} = mergeStates(state, L);
    state = merged; ensureCats(state);
    // Data yang tadinya terenkripsi tidak boleh terkirim ke server tanpa enkripsi
    if (localVault && !vault) { vault = localVault; resetIdle(); }
    const added = stats.tx + stats.debts + stats.accounts + stats.categories + stats.items + stats.vendors + stats.employees + stats.trades + stats.payrolls;
    if (added) log('gabung', 'data', '', `Data tanpa akun digabung ke akun: ${stats.tx} transaksi, ${stats.debts} piutang/utang, ${stats.trades} jual/beli, ${stats.items} barang, ${stats.vendors} vendor, ${stats.employees} karyawan, ${stats.payrolls} penggajian, ${stats.accounts} akun kas/bank baru, ${stats.categories} kategori baru, ${stats.renumbered} no. bukti diberi akhiran -P, ${stats.closed} data masuk periode yang sudah ditutup`);
    localMergePending = true;
    renderAll();
    mergeNote = stats.renumbered || stats.closed || stats.accounts
      ? `Periksa: ${stats.renumbered} no. bukti diberi akhiran -P, ${stats.accounts} akun kas/bank terpisah, ${stats.closed} data masuk periode tertutup (lihat Jejak Audit).` : '';
  },
});
async function mergeLocalData() {
  if (!mergeReady()) return;
  const raw = localStorage.getItem(KEY);
  if (!raw) return;
  mergeBusy = true; mergeAgain = false;
  try {
    const got = await MERGE.readLocal(raw);
    if (!got) return;
    const L = sanitizeState(got.d);
    fillLr(L);
    if (!hasData(L)) return clearLocalStore();
    // Ditolak: data tetap di perangkat ini dan ditanyakan lagi saat aplikasi dibuka berikutnya
    if (DLG.ptrAda(L) && DLG.versi(state) === 5 && !confirm(`Data di perangkat ini berisi invoice perantara. Setelah digabung ke akun, ${DLG.PTR_INFO} Gabungkan sekarang?`)) return;
    MERGE.apply(L, got.localVault);
    await persist();
    await pushNow();
  } catch {
    localMergePending = false;
    toast('Data perangkat belum bisa digabung, tetapi tetap aman di perangkat ini.');
  } finally {
    mergeBusy = false;
    if (currentView === 'dashboard') renderDashboard();
  }
  if (mergeAgain) await mergeLocalData();
}

// Perubahan dari perangkat lain dan bentrok sinkron.
// Catatan versi di perangkat ({updatedAt, base, dirty, sent}): `base` = versi server yang menjadi dasar isi perangkat,
// `dirty` = ada isian yang belum terkirim. Jam perangkat tidak pernah dipakai untuk memutuskan isi mana yang menang.
const REMOTE = {
  NEED: 69,    // versi yang harus dipakai semua perangkat sebelum aturan server menolak versi lama (P-0348 B)
  devs: null,  // daftar perangkat dari server
  // Penanda perangkat ini di server: paling banyak sekali sehari atau saat versi berubah. Kegagalan hanya dicatat
  async seen(force) {
    if (company || !navigator.onLine) return;
    const key = storeKey + '-tanda', now = APP_VERSION + '|' + new Date().toDateString();
    if (!force && localStorage.getItem(key) === now) return;
    let note = now;
    try { await Cloud.seenDevice(DLG.devOwn(), APP_VERSION, DLG.devKind(navigator.userAgent)); } catch (e) { note = 'gagal|' + (e?.code || 'jaringan'); }
    try { localStorage.setItem(key, note); } catch { /* penyimpanan penuh: ditulis lagi saat dibuka berikutnya */ }
  },
  async devLoad() {
    REMOTE.devs = {busy: true};
    const focus = REMOTE.devPaint();
    try {
      let r = await Cloud.devices();
      if (!DLG.devMarks(r.d).has(DLG.devOwn())) { await REMOTE.seen(true); r = await Cloud.devices(); }
      REMOTE.devs = r;
    } catch { REMOTE.devs = {fail: true}; }
    REMOTE.devPaint();
    if (focus && document.activeElement === document.body) $('devBox')?.querySelector('[data-act=devRefresh]').focus();
  },
  // Menggambar ulang daftar; mengembalikan apakah fokus papan ketik ada di dalamnya. Terkunci di tengah jalan: tidak ada yang digambar
  devPaint() {
    const box = $('devBox'), focus = !!box?.contains(document.activeElement);
    if (box && state) box.replaceWith(DLG.devBox());
    return focus;
  },
  async devMark(run) {
    try { await run(); } catch { toast('Belum bisa disimpan. Coba lagi saat online.'); }
    return REMOTE.devLoad();
  },
  SKIP: Symbol('lewati'), RELOAD: Symbol('muat-ulang'),
  out: null,  // isi terakhir tab ini {payload, updatedAt}; penyimpanan perangkat dipakai bersama tab lain
  sent: [],   // cap kiriman yang sudah dicoba sejak `base`
  busy: null, held: false, denied: false,
  mine: 0,       // cap isian terakhir di penyimpanan perangkat yang berasal dari tab ini
  loose: false,  // isian terakhir tab ini belum ada di penyimpanan perangkat maupun server
  penuh: false,  // P-0366: versi server tidak muat di perangkat, jadi dibuka dari memori; isi lama di perangkat tidak disentuh
  lama: 0,       // cap isi perangkat yang sudah ketinggalan karena versi server yang lebih baru tidak muat
  stale: meta => !state || dirty || meta.updatedAt === syncBase,
  // Dasar versi diambil dari catatan perangkat (server tidak terjangkau)
  recall() {
    const m = readMeta();
    const payload = localStorage.getItem(storeKey) || '';
    syncBase = payload ? m.base : null; // tanpa isi, perangkat belum punya dasar apa pun; undefined hanya untuk catatan Versi 67
    REMOTE.sent = m.sent || [];
    REMOTE.out = {payload, updatedAt: m.updatedAt, naik: m.naik};
    REMOTE.mine = m.updatedAt; REMOTE.lama = payload && +m.lama || 0;
  },
  async push() {
    try {
      await saving;
      const {payload, updatedAt} = REMOTE.out;
      if (!REMOTE.sent.includes(updatedAt)) REMOTE.sent = [...REMOTE.sent.slice(-19), updatedAt];
      if (readMeta().updatedAt === updatedAt) writeMeta({updatedAt, base: syncBase, dirty: true, sent: REMOTE.sent, naik: REMOTE.out.naik, lama: REMOTE.lama || undefined});
      await Cloud.push(payload, updatedAt, deviceId, syncBase, REMOTE.sent, REMOTE.out.naik || DLG.versi(state) > 5 ? 2 : 1);
      REMOTE.done(updatedAt);
    } catch (e) {
      if (e?.code === 'conflict') return resolveConflict();
      if (e?.code === 'permission-denied') return REMOTE.refuse();
      return REMOTE.later('Gagal menyimpan ke server — dicoba lagi otomatis.');
    }
    if (dirty) return REMOTE.push(); // ada isian baru selama pengiriman
    setSync('Tersimpan di server · ' + new Date().toLocaleTimeString('id-ID', {hour: '2-digit', minute: '2-digit'}));
    if (localMergePending && state) finishLocalMerge();
  },
  done(updatedAt) {
    const told = REMOTE.held === 'refused';
    syncBase = updatedAt; REMOTE.sent = []; REMOTE.held = REMOTE.denied = false; REMOTE.lama = 0;
    dirty = REMOTE.out.updatedAt !== updatedAt;
    if (!dirty) REMOTE.loose = false;
    const meta = readMeta();
    if (meta.updatedAt === updatedAt) writeMeta({updatedAt, base: updatedAt, dirty: false, naik: meta.naik});
    REMOTE.drop(updatedAt);
    if (told && state) renderAccount();
  },
  later(msg, wait = 15000) { dirty = true; setSync(msg); clearTimeout(pushTimer); pushTimer = setTimeout(pushNow, wait); },
  // Aturan server menolak: biasanya versi aplikasi ini lebih lama daripada yang terakhir menulis ke server
  // Penolakan pertama bisa hanya sesaat (sesi masuk atau App Check diperbarui), jadi dicoba sekali lagi dulu
  refuse() {
    if (!REMOTE.denied) { REMOTE.denied = true; return REMOTE.later('Gagal menyimpan ke server — dicoba lagi otomatis.', 4000); }
    const first = REMOTE.held !== 'refused';
    REMOTE.held = 'refused';
    REMOTE.later(REMOTE.refused(), 60000);
    if (first && state) { REMOTE.badge(); renderAccount(); }
  },
  refused: () => REMOTE.loose
    ? 'Server menolak kiriman ini, dan isian terakhir juga belum tersimpan di perangkat. Jangan tutup atau muat ulang aplikasi; unduh backup di Atur dulu.'
    : 'Server menolak kiriman ini, biasanya karena versi aplikasi di perangkat ini sudah lama. Isian tetap ada di perangkat ini. Unduh backup di Atur, lalu muat ulang aplikasi saat online. Jangan keluar dari akun.',
  async pull() {
    try { const r = await Cloud.pull(); return r?.fromCache ? null : r; } catch { return null; }
  },
  // Isi server -> data polos; RELOAD bila halaman harus dimuat ulang, SKIP bila tidak terbaca
  async open(payload) {
    let d; try { d = JSON.parse(payload); } catch { return REMOTE.SKIP; }
    if (isEnvelope(d)) {
      if (!vault) return REMOTE.RELOAD;
      try { d = await unseal(vault.key, d); } catch { return REMOTE.RELOAD; } // kata sandi diganti di perangkat lain
    }
    if (+d?.version > DATA_VERSION) return REMOTE.RELOAD; // perangkat lain memakai versi aplikasi lebih baru
    try { return sanitizeState(d); } catch { return REMOTE.SKIP; }
  },
  // Versi server siap dipakai {r, d}, atau null. Penyimpanan yang masih berjalan ditunggu dulu, jadi sesudah ini
  // REMOTE.out dan state memuat isian terakhir pengguna
  async fetch() {
    const r = await REMOTE.pull(), d = r ? await REMOTE.open(r.payload) : REMOTE.SKIP;
    for (let s; s !== saving;) { s = saving; await s; }
    return d === REMOTE.SKIP || !state ? null : {r, d}; // layar terkunci selama membaca: tidak dipakai
  },
  // Isi di perangkat ditandai ketinggalan. Isiannya sudah terkirim, disalin, atau dibuang atas pilihan pengguna, jadi tidak dikirim lagi;
  // dasar 0 (catatan Versi 67) = isian berikutnya selalu diperiksa sebagai bentrok
  usang(meta = readMeta()) { try { writeMeta({...meta, base: meta.base ?? 0, dirty: false, lama: meta.lama || meta.updatedAt}); } catch { /* catatan lama masih utuh */ } },
  // Memakai versi server, dari memori bila tidak muat di perangkat; false bila isian tab lain belum bisa diamankan
  accept({r, d}) {
    if (!REMOTE.guard(r.updatedAt)) return false;
    const muat = REMOTE.lega(() => REMOTE.muat(storeKey, r.payload));
    if (!muat && localStorage.getItem(storeKey)) REMOTE.usang();
    REMOTE.penuh = !muat; REMOTE.lama = 0;
    if (muat) REMOTE.mine = r.updatedAt;
    syncBase = r.updatedAt; dirty = REMOTE.held = REMOTE.denied = REMOTE.loose = false; REMOTE.sent = [];
    REMOTE.out = {payload: r.payload, updatedAt: r.updatedAt};
    if (muat) writeMeta({updatedAt: r.updatedAt, base: r.updatedAt, dirty: false});
    if (d === REMOTE.RELOAD) { location.reload(); return true; }
    if (vault && !isEnvelope(JSON.parse(r.payload))) {
      vault = null; // pesannya muncul setelah pesan dari pemanggil
      setTimeout(() => toast('Kata sandi data tidak lagi terpasang karena versi server tidak terenkripsi. Pasang ulang di Atur → Keamanan.'), 3300);
    }
    state = d; migrate();
    document.querySelectorAll('dialog[open]').forEach(x => x.close());
    renderAll();
    return true;
  },
  // Isi buku per catatan dalam bentuk yang sama, supaya dua versi bisa dibandingkan
  records(s) {
    const now = state;
    try { state = sanitizeState(JSON.parse(JSON.stringify(s))); migrate(); return flatten(state).set('keamanan', {json: JSON.stringify(state.security)}); } finally { state = now; }
  },
  // Banyaknya catatan yang berbeda; 0 hanya bila isinya sama persis. Jejak audit tidak ikut dihitung kecuali hanya itu bedanya
  differ(mine, theirs) {
    if (theirs === REMOTE.RELOAD) return '';
    const a = REMOTE.records(mine), b = REMOTE.records(theirs);
    const beda = [...new Set([...a.keys(), ...b.keys()])].filter(k => a.get(k)?.json !== b.get(k)?.json);
    return beda.filter(k => !k.startsWith('audit/')).length || beda.length;
  },
  // Salinan bentrok tidak pernah menggusur salinan lain; '' bila tidak bisa disimpan. Nama salinan: waktu, jumlah catatan
  // yang berbeda, dan cap isiannya. Salinan bercap sama adalah isian yang sama, jadi diganti.
  // Isian tab lain (max tanpa batas) paling banyak satu per tab, karena tab itu menghapus salinannya yang lama (drop)
  keep(payload, n, stamp, max = COPY_KEEP) {
    const same = conflictKeys().find(k => k.endsWith('-' + stamp));
    if (!same && conflictKeys().length >= max) return '';
    const key = `${storeKey}-konflik-${Date.now()}-${n}-${stamp}`;
    if (!REMOTE.lega(() => REMOTE.muat(key, payload))) return '';
    if (same && same !== key) localStorage.removeItem(same);
    return key;
  },
  // Isian bercap ini sudah aman di tempat lain, jadi salinannya tidak diperlukan lagi
  drop(stamp) { conflictKeys().filter(k => k.endsWith('-' + stamp)).forEach(k => localStorage.removeItem(k)); REMOTE.badge(); },
  // Dipanggil sebelum penyimpanan perangkat ditimpa atau dihapus: isian belum terkirim milik tab lain disalin dulu.
  // Bila tab itu masih hidup dan berhasil mengirim, ia menghapus salinannya sendiri (drop). false = belum aman ditimpa
  // `sent`: cap versi server; catatan Versi 67 (tanpa dirty) yang bercap sama sudah terkirim
  guard(sent) {
    const m = readMeta();
    if (company || !(cloudUser || offlineAccount) || m.dirty === false || m.updatedAt === REMOTE.mine) return true;
    if (m.dirty === undefined && m.updatedAt === sent) return true;
    const raw = localStorage.getItem(storeKey), safe = !raw || !!REMOTE.keep(raw, '', m.updatedAt, Infinity);
    if (vault) REMOTE.sealCopies();
    REMOTE.badge();
    return safe;
  },
  // Menyimpan isi tab ini di perangkat. Bila gagal, catatan lama dikembalikan supaya cocok dengan isi lama yang masih ada
  store(payload, updatedAt, naik) {
    const old = localStorage.getItem(metaKey());
    try {
      if (!REMOTE.guard()) return false;
      writeMeta({updatedAt, base: syncBase, dirty: true, sent: REMOTE.sent, naik, lama: REMOTE.lama || undefined});
      localStorage.setItem(storeKey, payload);
      REMOTE.mine = updatedAt;
      return true;
    } catch {
      try { if (old) localStorage.setItem(metaKey(), old); else localStorage.removeItem(metaKey()); } catch { /* catatan lama masih utuh */ }
      return false;
    }
  },
  // Isi perangkat tepat sebelum tanda Cocok per rekening atau harga beli perantara pertama kali dipakai (data versi 6): disimpan satu kali, bisa diunduh di Atur
  v5: (own = storeKey) => Object.keys(localStorage).filter(k => k.startsWith(own + '-v5-')),
  dropV5: own => REMOTE.v5(own).forEach(k => localStorage.removeItem(k)),
  muat(key, isi) { try { localStorage.setItem(key, isi); return true; } catch { return false; } },
  // Penyimpanan penuh: cadangan itu dilepas dulu, karena isian terbaru dan salinan bentrok lebih penting
  lega(tulis) {
    if (tulis()) return true;
    const cadangan = REMOTE.v5().map(k => [k, localStorage.getItem(k)]);
    if (!cadangan.length) return false;
    REMOTE.dropV5();
    if (tulis()) { toast('Penyimpanan perangkat penuh, jadi cadangan otomatis sebelum format data baru dihapus. Unduh backup di Atur'); return true; }
    cadangan.forEach(([k, v]) => REMOTE.muat(k, v)); // tidak menolong: jangan hilang sia-sia
    return false;
  },
  keepV5(lama) {
    if (!lama || REMOTE.v5().length) return;
    try { localStorage.setItem(`${storeKey}-v5-${Date.now()}`, lama); } catch { /* tidak muat: pesannya di DLG.reconTulis */ }
  },
  // Kata sandi terpasang: salinan yang masih polos ikut dienkripsi; false bila ada yang gagal
  async sealCopies() {
    const v = vault; let ok = true;
    for (const k of [...(REMOTE.penuh ? [storeKey] : []), ...conflictKeys(), ...REMOTE.v5()]) {
      try {
        const raw = localStorage.getItem(k);
        if (!raw || isEnvelope(JSON.parse(raw))) continue;
        const sealed = JSON.stringify(await seal(v, raw));
        if (localStorage.getItem(k) === raw) localStorage.setItem(k, sealed); // tidak menghidupkan salinan yang baru dihapus
      } catch { ok = false; }
    }
    return ok;
  },
  ruang() {
    if (REMOTE.penuh) return 'Penyimpanan perangkat ini penuh: data dari server dibuka tanpa disimpan di perangkat, jadi perlu internet. Unduh backup di Atur, lalu arsipkan data tahun lama.';
    return REMOTE.lama ? `Isi ini dari ${new Date(REMOTE.lama).toLocaleDateString('id-ID', {day: 'numeric', month: 'long', year: 'numeric'})}, bukan yang terbaru: versi server yang lebih baru tidak muat di perangkat ini. Sambungkan internet sebelum mengisi.` : '';
  },
  // Bilah di atas semua menu selama ada salinan atau kiriman yang ditahan; tombolnya membuka Atur → Akun
  badge() {
    const n = cloudUser ? conflictKeys().length : 0, b = $('copyBadge');
    const pesan = REMOTE.loose ? 'Isian terakhir BELUM tersimpan di perangkat maupun di server. Jangan tutup aplikasi; unduh backup di Atur.'
      : REMOTE.held ? 'Isian BELUM tersimpan di server.' : [REMOTE.ruang(), n ? `Ada ${n} salinan data dari konflik sinkron.` : ''].filter(Boolean).join(' ');
    b.hidden = !pesan;
    b.firstChild.textContent = pesan;
  },
  // Layar masuk: ada salinan milik akun mana pun di perangkat ini (tanpa menyebut akun atau isinya)
  leftover() { try { return Object.keys(localStorage).some(k => k.startsWith(KEY + ':') && k.includes('-konflik-')); } catch { return false; } },
  // Salinan tidak bisa disimpan: tidak ada yang ditimpa, pengguna yang memutuskan
  hold() {
    dirty = REMOTE.held = true;
    setSync('BELUM tersimpan di server: data di server sudah diubah perangkat lain, dan isian perangkat ini tidak bisa disalin karena salinan atau penyimpanan penuh.');
    toast('Isian BELUM tersimpan di server. Buka Atur → Akun.');
    renderAll();
  },
};
addEventListener('storage', e => {
  if (!e.key?.includes('-konflik-')) return;
  REMOTE.badge();
  if (vault && e.newValue) REMOTE.sealCopies(); // tab lain yang belum memakai kata sandi membuat salinan polos
});
async function applyRemote(meta) {
  if (!state) REMOTE.missed = meta; // layar masih terkunci: dimuat setelah dibuka
  if (REMOTE.stale(meta)) return false;
  const base = syncBase, f = await REMOTE.fetch();
  if (syncBase !== base) return true; // selama membaca, isian tab ini sudah terkirim: bacaan ini lebih lama
  if (!f || dirty) return false;
  if (f.r.updatedAt === syncBase) { setSync('Tersinkron dengan server'); return true; }
  if (!REMOTE.accept(f)) return false;
  localMergePending = false; // versi server ini belum memuat gabungan data tanpa akun
  setSync('Tersinkron dengan perangkat lain'); toast('Data diperbarui dari perangkat lain');
  return true;
}

function persist() {
  if (company) return companyPersist();
  if (!state) return saving; // layar terkunci saat pekerjaan ini berjalan: tidak ada yang boleh ditimpa
  const naik = DLG.versi(state) > 5, baru = naik && state.version === 5;
  state.version = DLG.versi(state);
  const json = JSON.stringify(state), v = vault;
  saving = saving.then(async () => {
    const payload = v ? JSON.stringify(await seal(v, json)) : json, old = REMOTE.out?.updatedAt;
    // Cap selalu naik walau jam perangkat mundur, dan tidak pernah sama dengan cap tab atau perangkat lain
    const updatedAt = Math.max(Date.now(), (+readMeta().updatedAt || 0) + 1, (+syncBase || 0) + 1) + Math.random();
    const lama = baru && localStorage.getItem(storeKey), stored = REMOTE.lega(() => REMOTE.store(payload, updatedAt, naik || undefined));
    REMOTE.out = {payload, updatedAt, naik};
    if (stored) REMOTE.keepV5(lama);
    REMOTE.loose = !stored;
    const diketahui = REMOTE.penuh; // bilahnya sudah menjelaskan; tidak diulang di setiap isian
    if (stored) REMOTE.penuh = false;
    if (stored) REMOTE.drop(old); else REMOTE.badge();
    if (!stored && !diketahui) toast('Gagal menyimpan di perangkat — segera lakukan backup!');
    if (cloudUser) { dirty = true; schedulePush(); }
  }).catch(() => toast('Gagal menyimpan di perangkat — segera lakukan backup!'));
  return saving;
}
function save() { if (!state) return; persist(); renderAll(); }
function toast(msg) {
  const t = $('toast'); t.textContent = toast._plus ? `${msg}. ${toast._plus}` : msg; toast._plus = ''; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 3200);
}

/* ---------- Dialog kata sandi ---------- */
function askPassword({title, hint = '', confirm = false}) {
  return new Promise(resolve => {
    $('pwTitle').textContent = title;
    $('pwHint').textContent = hint;
    $('pw1').value = $('pw2').value = ''; $('pwErr').textContent = '';
    $('pw1').autocomplete = confirm ? 'new-password' : 'current-password';
    $('pw2Wrap').style.display = confirm ? '' : 'none';
    const dlg = $('pwDialog');
    const done = v => { dlg.close(); $('pw1').value = $('pw2').value = ''; resolve(v); };
    $('pwForm').onsubmit = e => {
      e.preventDefault();
      const a = $('pw1').value, b = $('pw2').value;
      if (confirm && a.length < MIN_PW) return $('pwErr').textContent = `Minimal ${MIN_PW} karakter.`;
      if (confirm && a !== b) return $('pwErr').textContent = 'Kedua kata sandi tidak sama.';
      if (!a) return $('pwErr').textContent = 'Kata sandi wajib diisi.';
      done(a);
    };
    $('btnPwCancel').onclick = () => done(null);
    dlg.oncancel = e => { e.preventDefault(); done(null); };
    dlg.showModal(); $('pw1').focus();
  });
}

/* ---------- Layar kunci & pembatasan percobaan ---------- */
function lockInfo() { try { return JSON.parse(localStorage.getItem(LOCK_KEY)) || {fails: 0, until: 0}; } catch { return {fails: 0, until: 0}; } }
function setLockInfo(x) { try { localStorage.setItem(LOCK_KEY, JSON.stringify(x)); } catch { /* penyimpanan peramban tidak tersedia (mode privat/kuota penuh): lanjut tanpa menyimpan */ } }

const COPY_OPEN = 'Ada isi atau salinan lama di perangkat ini yang BELUM terenkripsi karena penyimpanan penuh. Unduh lalu hapus salinan bentrok di Atur → Akun, lalu buka ulang aplikasi.';
function showLock(env) {
  document.body.className = 'locked';
  const msg = $('lockMsg'), btn = $('lockBtn');
  const tick = () => {
    const wait = Math.ceil((lockInfo().until - Date.now()) / 1000);
    btn.disabled = wait > 0;
    if (wait > 0) { msg.textContent = `Terlalu banyak percobaan. Coba lagi dalam ${wait} detik.`; setTimeout(tick, 1000); }
  };
  tick();
  $('lockPw').focus();
  $('lockForm').onsubmit = async e => {
    e.preventDefault();
    if (lockInfo().until > Date.now()) return tick();
    const pw = $('lockPw').value; if (!pw) return;
    btn.disabled = true; msg.textContent = 'Memeriksa…';
    try {
      const salt = fromB64(env.salt), iter = envIter(env);
      const key = await deriveKey(pw, salt, iter);
      const data = await unseal(key, env);
      vault = {key, salt, iter};
      setLockInfo({fails: 0, until: 0});
      $('lockPw').value = '';
      start(data);
      REMOTE.sealCopies().then(ok => ok || toast(COPY_OPEN));
    } catch {
      // Jeda bertambah dua kali lipat setelah 5 kali salah: 30 dtk, 1 mnt, 2 mnt, …
      const info = lockInfo(); info.fails++;
      if (info.fails >= 5) info.until = Date.now() + 30000 * 2 ** Math.min(info.fails - 5, 8);
      setLockInfo(info);
      $('lockPw').value = '';
      msg.textContent = 'Kata sandi salah.';
      btn.disabled = false; tick();
    }
  };
  $('btnLockReset').onclick = () => {
    const copies = conflictKeys();
    if (!confirm(`Hapus SEMUA data keuangan di perangkat ini${cloudUser ? ' dan di server' : ''}${copies.length ? `, termasuk ${copies.length} salinan dari konflik sinkron` : ''}? Data hanya bisa kembali dari file backup.`)) return;
    if (prompt('Ketik HAPUS untuk konfirmasi') !== 'HAPUS') return;
    [storeKey, metaKey(), storeKey + '-tanda', ...copies, ...REMOTE.v5()].forEach(k => localStorage.removeItem(k)); setLockInfo({fails: 0, until: 0});
    // Di mode akun, salinan di server juga dihapus agar tidak terunduh lagi
    (cloudUser ? Cloud.wipe().catch(() => {}) : Promise.resolve()).then(() => location.reload());
  };
}

async function lockNow() {
  if (!vault) return;
  await saving;
  if (!REMOTE.loose && !REMOTE.penuh) return location.reload(); // muat ulang = semua data di memori ikut terhapus
  // Isi terbaru hanya ada di memori: yang disisakan hanya bentuk terenkripsinya, dan itulah yang dibuka kembali
  document.querySelectorAll('dialog[open]').forEach(x => x.close());
  vault = state = memo = null; clearTimeout(idleTimer); $('printArea').replaceChildren();
  showLock(JSON.parse(REMOTE.out.payload));
}
let idleTimer = null, hiddenAt = 0;
function resetIdle() {
  clearTimeout(idleTimer);
  if (vault) idleTimer = setTimeout(lockNow, (state?.security?.autoLockMin || 5) * 60000);
}
function armAutoLock() {
  ['pointerdown', 'keydown', 'touchstart', 'wheel'].forEach(ev => addEventListener(ev, resetIdle, {passive: true}));
  // Aplikasi ditinggal (pindah aplikasi / layar mati) lebih dari 1 menit → terkunci
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) hiddenAt = Date.now();
    else if (vault && hiddenAt && Date.now() - hiddenAt > 60000) lockNow();
  });
  resetIdle();
}

/* ---------- Keluar otomatis ----------
   Akun keluar sendiri setelah 1 jam tidak dipakai, termasuk bila aplikasi ditutup selama itu. Perubahan yang belum sampai
   ke server tidak boleh hilang, jadi keluar ditunda sampai semuanya terkirim. */
let lastMark = 0, idleBusy = false, idleWarned = false;
const lastActive = () => { try { return +localStorage.getItem(ACTIVE_KEY) || 0; } catch { return 0; } };
const idleExpired = () => lastActive() > 0 && Date.now() - lastActive() >= IDLE_LOGOUT_MS;
function markActive(force) {
  const now = Date.now();
  idleWarned = false;
  if (!force && now - lastMark < 30000) return;
  lastMark = now;
  try { localStorage.setItem(ACTIVE_KEY, String(now)); } catch { /* penyimpanan peramban tidak tersedia (mode privat/kuota penuh): lanjut tanpa menyimpan */ }
}
// Salinan dan penanda yang tertinggal di perangkat: ikut dihapus saat keluar agar perangkat bersama tidak menyimpan jejak akun
const companyCopies = () => Object.keys(localStorage).filter(k => [':co:', ':co-of:', ':co-tahan:', ':uname:'].some(p => k.startsWith(KEY + p)));
// Salinan bentrok tidak ikut dihapus: pengguna belum tentu sudah melihatnya, dan isinya tidak ada di server
function leaveDevice() {
  [storeKey, metaKey(), storeKey + '-tanda', LAST_UID_KEY, ACTIVE_KEY, ...REMOTE.v5(), ...companyCopies()].forEach(k => localStorage.removeItem(k));
  DLG.lihatLupa();
  try { sessionStorage.setItem(IDLE_NOTE_KEY, '1'); } catch { /* penyimpanan peramban tidak tersedia (mode privat/kuota penuh): lanjut tanpa menyimpan */ }
  location.reload();
}
async function idleLogout() {
  if (idleBusy || !cloudUser || !navigator.onLine) return;
  idleBusy = true;
  try {
    if (dirty) await pushNow();
    if (dirty || !REMOTE.guard() || !await Cloud.flush()) return; // dicoba lagi pada pemeriksaan berikutnya
    await Cloud.signOut();
    leaveDevice();
  } catch { /* gagal (jaringan/server): dicoba lagi pada pemeriksaan diam berikutnya */ } finally { idleBusy = false; }
}
// Offline tidak bisa keluar tanpa membuang isian yang belum terkirim, jadi layar dikunci; begitu online, akun dikeluarkan
// setelah semua isian terkirim (lewat idleLogoutAtStart saat aplikasi dimuat ulang).
function offlineLock() {
  if (REMOTE.loose) $('offMsg').textContent = 'Isian terakhir BELUM tersimpan di perangkat ini. Jangan tutup aplikasi. Sambungkan internet; isian dikirim dulu, lalu Anda diminta masuk kembali.';
  document.body.classList.add('offline-locked');
  ['companyName', 'companyTagline'].forEach(id => { const el = document.getElementById(id); if (el) el.textContent = ''; });
}
addEventListener('online', async () => {
  if (!document.body.classList.contains('offline-locked')) return;
  if (REMOTE.loose) await pushNow(); // bila gagal, idleTick mencoba lagi lalu mengeluarkan akun
  if (!REMOTE.loose) location.reload();
});
function idleTick() {
  if (!cloudUser) return;
  const idle = Date.now() - lastActive();
  if (idle >= IDLE_LOGOUT_MS && !navigator.onLine) offlineLock();
  else if (idle >= IDLE_LOGOUT_MS) idleLogout();
  else if (idle >= IDLE_LOGOUT_MS - IDLE_WARN_MS && !idleWarned) { idleWarned = true; toast('Tidak ada aktivitas. Akun keluar otomatis dalam 2 menit.'); }
}
function armIdleLogout() {
  markActive(true);
  if (armIdleLogout.done) return;
  armIdleLogout.done = true;
  ['pointerdown', 'keydown', 'touchstart', 'wheel'].forEach(ev => addEventListener(ev, () => markActive(), {passive: true}));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) idleTick(); });
  // Keluar di satu tab ikut mengeluarkan tab lain
  addEventListener('storage', e => { if (e.key === ACTIVE_KEY && e.newValue === null && cloudUser) location.reload(); });
  setInterval(idleTick, 30000);
}
// Aplikasi dibuka lagi setelah lebih dari 1 jam; true bila akun berhasil dikeluarkan
async function idleLogoutAtStart(user) {
  if (!idleExpired() || !navigator.onLine) return false;
  storeKey = KEY + ':' + user.uid;
  try {
    const r = await Cloud.pull(), local = localStorage.getItem(storeKey);
    if (r?.fromCache || DLG.accPlan(r, readMeta(), !!local).dirty) return false; // ada perubahan belum terkirim: buka dulu agar tersimpan
    if (!await Cloud.flush()) return false;
    await Cloud.signOut();
    leaveDevice();
    return true;
  } catch { return false; }
}

/* ---------- Pengaturan keamanan ---------- */
function renderSecurity() {
  if (company) { $('secStatus').replaceChildren(el('div', {class: 'notice'}, 'Data perusahaan dipakai bersama sehingga tidak memakai kata sandi enkripsi perangkat. Aksesnya dijaga peran anggota di server.')); ['btnSetPw', 'btnRemovePw', 'btnLockNow'].forEach(id => $(id).style.display = 'none'); $('secAuto').disabled = true; return; }
  const noCrypto = !hasCrypto;
  $('secStatus').replaceChildren(noCrypto
    ? el('div', {class: 'notice'}, 'Kata sandi & enkripsi hanya tersedia bila aplikasi dibuka lewat alamat https (mis. GitHub Pages).')
    : vault
      ? el('div', {class: 'notice ok'}, el('b', null, 'Terlindungi.'), ' Data di perangkat ini terenkripsi (AES-256) dan aplikasi meminta kata sandi setiap dibuka.')
      : el('div', {class: 'notice'}, el('b', null, 'Belum terlindungi.'), ' Siapa pun yang memegang perangkat ini bisa membuka data. Pasang kata sandi untuk mengenkripsi data dan mengunci aplikasi.'));
  $('btnSetPw').textContent = vault ? 'Ganti kata sandi' : 'Pasang kata sandi';
  $('btnSetPw').disabled = noCrypto;
  $('btnRemovePw').style.display = vault ? '' : 'none';
  $('btnLockNow').style.display = vault ? '' : 'none';
  $('secAuto').value = String(state.security.autoLockMin);
  $('secAuto').disabled = !vault;
}
async function verifyCurrent() {
  const pw = await askPassword({title: 'Masukkan kata sandi saat ini'});
  if (pw === null) return false;
  try {
    // Kata sandi benar bila kuncinya bisa membuka data terenkripsi yang tersimpan
    const key = await deriveKey(pw, vault.salt, vault.iter);
    await saving;
    await unseal(key, JSON.parse(REMOTE.penuh ? REMOTE.out.payload : localStorage.getItem(storeKey)));
    return true;
  } catch { toast('Kata sandi salah'); return false; }
}
$('btnSetPw').onclick = async () => {
  if (vault && !await verifyCurrent()) return;
  const pw = await askPassword({title: vault ? 'Kata sandi baru' : 'Pasang kata sandi', confirm: true,
    hint: `Minimal ${MIN_PW} karakter. Gunakan gabungan huruf, angka, dan simbol. Jika lupa, data di perangkat ini tidak bisa dibuka — simpan juga file backup.`});
  if (pw === null) return;
  const salt = crypto.getRandomValues(new Uint8Array(16));
  vault = {key: await deriveKey(pw, salt, PBKDF2_ITER), salt, iter: PBKDF2_ITER};
  log('ubah', 'keamanan', '', 'Kata sandi enkripsi dipasang/diganti');
  await persist(); const sealed = await REMOTE.sealCopies(); renderSecurity(); resetIdle();
  if (REMOTE.mine !== REMOTE.out.updatedAt) return toast('Kata sandi terpasang, tetapi data di perangkat ini BELUM terenkripsi karena penyimpanan penuh. Kosongkan ruang, lalu pasang ulang.');
  toast(sealed ? 'Kata sandi terpasang — data kini terenkripsi' : 'Kata sandi terpasang. ' + COPY_OPEN);
};
$('btnRemovePw').onclick = async () => {
  if (!vault || !await verifyCurrent()) return;
  if (!confirm('Hapus kata sandi? Data akan disimpan TANPA enkripsi dan aplikasi tidak lagi terkunci.')) return;
  vault = null; clearTimeout(idleTimer);
  log('ubah', 'keamanan', '', 'Kata sandi enkripsi dihapus');
  await persist(); renderSecurity(); toast('Kata sandi dihapus');
};
$('btnLockNow').onclick = lockNow;
$('secAuto').onchange = () => { state.security.autoLockMin = +$('secAuto').value; persist(); resetIdle(); };

/* ---------- Data dasar ---------- */
const accName = id => state.accounts.find(a => a.id === id)?.name || '(akun dihapus)';
const catOf = id => state.categories.find(c => c.id === id);
const catName = id => catOf(id)?.name || '—';
const catLabel = id => { const c = catOf(id); return c ? (c.code ? `<span class="code">${esc(c.code)}</span>` : '') + esc(c.name) : '—'; };
const accLabel = a => (a.code ? `<span class="code">${esc(a.code)}</span>` : '') + esc(a.name);
// Padanan DOM aman untuk catLabel/accLabel/accHTML (dipakai tampilan yang sudah tidak memakai innerHTML)
let SPAN_CODE = null; // prototipe <span class="code"> untuk dikloning (dipakai ribuan kali di laporan)
const codeEl = t => { const s = (SPAN_CODE ||= el('span', {class: 'code'})).cloneNode(); if (t != null && t !== '') s.textContent = String(t); return s; };
const catLabelEl = id => { const c = catOf(id); return c ? [c.code ? codeEl(c.code) : null, c.name] : '—'; };
const accLabelEl = a => [a.code ? codeEl(a.code) : null, a.name];
// Transaksi yang dihitung sebagai pendapatan/beban di Laba Rugi
const inLR = t => t.type !== 'transfer' && catOf(t.categoryId)?.lr !== false;
const statCard = ([l, v, c, sub]) => `<div class="card stat"><div class="stat-label">${l}</div><div class="value ${c}">${v}</div>${sub ? `<div class="muted" style="font-size:12px;margin-top:4px">${sub}</div>` : ''}</div>`;
const statCardEl = ([l, v, c, sub]) => el('div', {class: 'card stat'}, el('div', {class: 'stat-label'}, l), el('div', {class: 'value ' + c}, v), sub ? el('div', {class: 'muted', style: 'font-size:12px;margin-top:4px'}, sub) : null);

function nextRef(type, date) {
  const p = `${REF_PREFIX[type]}-${date.slice(2, 4)}${date.slice(5, 7)}-`;
  let max = 0;
  for (const t of state.tx) if ((t.ref || '').startsWith(p)) max = Math.max(max, parseInt(t.ref.slice(p.length)) || 0);
  return p + String(max + 1).padStart(3, '0');
}

// Pengaruh transaksi terhadap saldo satu akun
function effect(t, accId) {
  if (t.type === 'in') return t.accountId === accId ? t.amount : 0;
  if (t.type === 'out') return t.accountId === accId ? -t.amount : 0;
  let e = 0;
  if (t.accountId === accId) e -= t.amount;
  if (t.toAccountId === accId) e += t.amount;
  return e;
}
function balance(accId, upTo) {
  if (!upTo) return M().bal.get(accId) || 0;
  const a = state.accounts.find(x => x.id === accId);
  let b = a ? a.opening : 0;
  for (const t of state.tx) if (t.date <= upTo) b += effect(t, accId);
  return b;
}
const totalBalance = upTo => state.accounts.reduce((s, a) => s + balance(a.id, upTo), 0);
const sorted = list => { const cmp = dateCmpOf(list); return [...list].sort((a, b) => cmp(b.date, a.date) || b.created - a.created); };

/* ---------- Jurnal umum otomatis (double entry) ----------
   Setiap transaksi kas, faktur piutang/utang, dan pelunasannya diubah menjadi jurnal debit/kredit.
   Dari jurnal ini disusun Neraca Saldo, Laporan Posisi Keuangan, dan Laba Rugi akrual. */
function catAcc(id) {
  const c = catOf(id);
  if (!c) return {code: '3-999', name: 'Kategori terhapus (belum diklasifikasi)'};
  const g = c.code?.[0];
  // Tanda L/R menentukan apakah kategori masuk laba rugi; kode akun menentukan kelompok neraca
  if (c.lr !== false) return {code: g === '4' || g === '5' ? c.code : (c.type === 'in' ? '4-999' : '5-999'), name: c.name};
  return {code: g === '1' || g === '2' || g === '3' ? c.code : '3-999', name: c.name};
}
function cashAcc(id) {
  const a = state.accounts.find(x => x.id === id);
  return {code: a?.code || '1-199', name: a?.name || 'Akun kas dihapus'};
}
// Retur jual: pendapatan berkurang, kas/piutang dikembalikan, PPN dan PPh dibalik, harga pokok kembali ke persediaan
function journalSaleReturn(add, r, o, rcost) {
  const rev = catAcc(tradeCat(o)?.id);
  add(r.date, r.ref, 'Retur ' + o.ref, rev, r.settle === 'cash' ? cashAcc(r.accountId) : ACC_PIUTANG, retPay(r), 'retur');
  if (!r.wapu) add(r.date, r.ref, 'PPN retur ' + o.ref, ACC_PPN, rev, r.ppn, 'retur');
  add(r.date, r.ref, 'PPh retur ' + o.ref, rev, ACC_KREDIT_PPH, r.pph, 'retur');
  add(r.date, r.ref, 'Harga pokok retur ' + o.ref, ACC_PERSEDIAAN, ACC_HPP, rcost.get(r.id) || 0, 'retur');
  add(r.date, r.ref, 'Titipan pemasok retur ' + o.ref, DLG.ptrAcc, rev, DLG.ptrBack(r, o), 'retur');
}
// Retur beli: persediaan keluar, kas/utang kembali, PPN dan PPh dibalik; selisih nilai masuk HPP
function journalBuyReturn(add, r, o, rsvc, rdiff) {
  add(r.date, r.ref, 'Retur ' + o.ref, r.settle === 'cash' ? cashAcc(r.accountId) : ACC_UTANG, ACC_PERSEDIAAN, retPay(r), 'retur');
  if (r.wapu) add(r.date, r.ref, 'PPN retur ' + o.ref, ACC_PPN_WAPU, ACC_PERSEDIAAN, r.ppn, 'retur');
  add(r.date, r.ref, 'PPh retur ' + o.ref, ACC_PPH_POT, ACC_PERSEDIAAN, r.pph, 'retur');
  if (r.ppnCredit) add(r.date, r.ref, 'PPN masukan retur ' + o.ref, ACC_PERSEDIAAN, ACC_PPN_IN, r.ppn, 'retur');
  add(r.date, r.ref, 'Beban jasa retur ' + o.ref, ACC_PERSEDIAAN, ACC_BEBAN_JASA, rsvc.get(r.id) || 0, 'retur');
  const v = rdiff.get(r.id) || 0;
  if (v > 0) add(r.date, r.ref, 'Selisih retur ' + o.ref, ACC_HPP, ACC_PERSEDIAAN, v, 'retur');
  else add(r.date, r.ref, 'Selisih retur ' + o.ref, ACC_PERSEDIAAN, ACC_HPP, -v, 'retur');
}
function buildJournal() {
  const E = [];
  const add = (date, ref, desc, dr, cr, amt, src) => { if (amt > 0) E.push({date, ref, desc, dr, cr, amt, src}); };
  state.accounts.forEach(a => {
    if (a.opening > 0) add('', 'SA', 'Saldo awal ' + a.name, cashAcc(a.id), ACC_OPENING, a.opening, 'saldo');
    if (a.opening < 0) add('', 'SA', 'Saldo awal ' + a.name, ACC_OPENING, cashAcc(a.id), -a.opening, 'saldo');
  });
  state.items.forEach(i => { if (i.kind === 'barang') add('', 'SA', 'Stok awal ' + i.name, ACC_PERSEDIAAN, ACC_OPENING, Math.round(i.openQty * i.openCost), 'saldo'); });
  // Harga pokok diakui saat barang terjual: persediaan berkurang, beban HPP bertambah
  const {cogs, svc, rcost, rsvc, rdiff, adj} = M().stock;
  state.returns.forEach(r => {
    const o = state.trades.find(t => t.id === r.origId); if (!o) return;
    if (r.kind === 'sale') journalSaleReturn(add, r, o, rcost);
    else journalBuyReturn(add, r, o, rsvc, rdiff);
  });
  erpJournal(add);
  state.adjusts.forEach(a => {
    const v = adj.get(a.id) || 0;
    if (v < 0) add(a.date, a.ref, 'Stok opname: kekurangan', ACC_SELISIH, ACC_PERSEDIAAN, -v, 'opname');
    else add(a.date, a.ref, 'Stok opname: kelebihan', ACC_PERSEDIAAN, ACC_SELISIH, v, 'opname');
  });
  for (const m of ppnMasa()) add(lastDayOf(m.ym), 'PPN-' + m.ym.slice(2, 4) + m.ym.slice(5), 'Kompensasi PPN masa ' + ymLabel(m.ym), ACC_PPN, ACC_PPN_IN, m.offset, 'pajak');
  state.trades.forEach(t => {
    if (t.kind === 'sale') {
      add(t.date, t.ref, 'Harga pokok ' + t.ref, ACC_HPP, ACC_PERSEDIAAN, cogs.get(t.id) || 0, 'hpp');
      // Kas/piutang tercatat sebesar yang benar-benar diterima; pendapatan dikoreksi menjadi DPP
      const rev = catAcc(tradeCat(t)?.id);
      if (!t.wapu) add(t.date, t.ref, 'PPN keluaran ' + t.ref, rev, ACC_PPN, t.ppn, 'pajak');
      add(t.date, t.ref, 'PPh dipotong pembeli ' + t.ref, ACC_KREDIT_PPH, rev, t.pph, 'pajak');
      add(t.date, t.ref, 'Titipan untuk pemasok ' + t.ref, rev, DLG.ptrAcc, DLG.ptrCost(t), 'titipan');
    } else {
      if (t.wapu) add(t.date, t.ref, 'PPN dipungut (WAPU) ' + t.ref, ACC_PERSEDIAAN, ACC_PPN_WAPU, t.ppn, 'pajak');
      add(t.date, t.ref, 'PPh dipotong/dipungut ' + t.ref, ACC_PERSEDIAAN, ACC_PPH_POT, t.pph, 'pajak');
      if (t.ppnCredit) add(t.date, t.ref, 'PPN masukan ' + t.ref, ACC_PPN_IN, ACC_PERSEDIAAN, t.ppn, 'pajak');
      add(t.date, t.ref, 'Beban jasa ' + t.ref, ACC_BEBAN_JASA, ACC_PERSEDIAAN, svc.get(t.id) || 0, 'hpp');
    }
  });
  state.payrolls.forEach(p => {
    const s = paySum(p), gaji = catAcc(sysCat('5-201')?.id), cash = cashAcc(p.accountId), desc = 'Gaji ' + ymLabel(p.period);
    add(p.date, p.ref, desc, gaji, cash, s.net, 'gaji');
    if (s.pph >= 0) add(p.date, p.ref, 'PPh 21 ' + ymLabel(p.period), gaji, ACC_PPH21, s.pph, 'gaji');
    else add(p.date, p.ref, 'Kelebihan PPh 21 ' + ymLabel(p.period), ACC_PPH21, gaji, -s.pph, 'gaji');
    add(p.date, p.ref, 'Iuran BPJS bagian karyawan ' + ymLabel(p.period), gaji, ACC_BPJS, s.ee, 'gaji');
    add(p.date, p.ref, 'Iuran BPJS bagian perusahaan ' + ymLabel(p.period), ACC_BEBAN_BPJS, ACC_BPJS, s.co, 'gaji');
    add(p.date, p.ref, 'Potongan kasbon ' + ymLabel(p.period), gaji, ACC_KASBON, s.deduct, 'gaji');
  });
  const debtById = new Map(state.debts.map(d => [d.id, d]));
  state.debts.forEach(d => {
    const c = catAcc(d.categoryId), desc = `${d.kind === 'piutang' ? 'Faktur kepada' : 'Tagihan dari'} ${d.party}${d.desc ? ' · ' + d.desc : ''}`;
    if (d.kind === 'piutang') add(d.date, d.ref, desc, ACC_PIUTANG, c, d.amount, 'faktur');
    else add(d.date, d.ref, desc, c, ACC_UTANG, d.amount, 'faktur');
  });
  state.tx.forEach(t => {
    if (t.payrollId || t.returnId) return; // sudah dijurnal lengkap dari data penggajian/retur
    const acc = cashAcc(t.accountId), desc = t.desc || (t.type === 'transfer' ? 'Mutasi antarakun' : catName(t.categoryId));
    if (t.type === 'transfer') return add(t.date, t.ref, desc, cashAcc(t.toAccountId), acc, t.amount, 'mutasi');
    const debt = t.debtId && debtById.get(t.debtId);
    if (debt) return debt.kind === 'piutang' ? add(t.date, t.ref, desc, acc, ACC_PIUTANG, t.amount, 'pelunasan')
                                              : add(t.date, t.ref, desc, ACC_UTANG, acc, t.amount, 'pelunasan');
    const c = catAcc(t.categoryId);
    if (t.type === 'in') add(t.date, t.ref, desc, acc, c, t.amount, 'kas');
    else add(t.date, t.ref, desc, c, acc, t.amount, 'kas');
  });
  // Tanggal ISO (YYYY-MM-DD) atau kosong: urutan Collator sama persis dengan perbandingan string biasa, jadi
  // pakai jalur cepat; nomor bukti tetap dibandingkan dengan Collator (hasil urutan identik, lihat uji-pelengkap).
  const cmpDate = dateCmpOf(E);
  return E.sort((a, b) => cmpDate(a.date, b.date) || cmpText(String(a.ref), String(b.ref)));
}
const accKey = a => a.code + '|' + a.name;
const accHTML = a => `<span class="code">${esc(a.code)}</span>${esc(a.name)}`;
const accEl = a => [codeEl(a.code), a.name];

// Baris laba rugi baru dibuat saat kunci pertama kali muncul: kind 'c' = kategori (id), 'a' = akun (objek).
// label = string HTML lama (kunci urut, urutan identik), mk() = label sebagai simpul.
function lrPut(m, key, kind, ref, v) {
  let r = m.get(key);
  if (!r) { r = kind === 'c' ? {label: catLabel(ref), mk: () => catLabelEl(ref), v: 0} : {label: accHTML(ref), mk: () => accEl(ref), v: 0}; m.set(key, r); }
  r.v += v;
}
const lrAcc = (m, acc, v) => lrPut(m, accKey(acc), 'a', acc, v);
const lrCat = (m, id, v) => lrPut(m, id, 'c', id, v);
// Basis kas: transaksi kas, jual/beli, retur, lalu penyesuaian stok dan penggajian (urutan sama agar urutan baris tetap)
function lrCashTx(ins, outs, from, to, ptr) {
  for (const t of state.tx) if (inRange(t.date, from, to) && inLR(t) && !t.payrollId && !t.returnId && !ptr.has(t.tradeId || t.debtId)) lrCat(t.type === 'in' ? ins : outs, t.categoryId, t.amount);
}
function lrCashTrades(ins, outs, from, to) {
  for (const t of state.trades) if (inRange(t.date, from, to)) {
    if (t.kind === 'purchase') { lrAcc(outs, ACC_BEBAN_JASA, M().stock.svc.get(t.id) || 0); continue; }
    lrAcc(outs, ACC_HPP, M().stock.cogs.get(t.id) || 0);
    if (DLG.ptrCost(t)) continue; // perantara: DLG.ptrCash
    const c = tradeCat(t);
    lrCat(ins, c?.id, t.pph - (t.wapu ? 0 : t.ppn));
  }
}
function lrCashReturns(ins, outs, from, to) {
  const st = M().stock;
  for (const r of state.returns) if (inRange(r.date, from, to)) {
    const o = state.trades.find(t => t.id === r.origId), c = o && tradeCat(o);
    if (DLG.ptrCost(o)) continue;
    if (r.kind === 'sale') { lrCat(ins, c?.id, (r.settle === 'debt' ? retPay(r) : 0) - r.dpp); lrAcc(outs, ACC_HPP, -(st.rcost.get(r.id) || 0)); }
    else { lrAcc(outs, ACC_BEBAN_JASA, -(st.rsvc.get(r.id) || 0)); lrAcc(outs, ACC_HPP, st.rdiff.get(r.id) || 0); }
  }
}
function lrCashOther(outs, from, to) {
  const st = M().stock;
  for (const a of state.adjusts) if (inRange(a.date, from, to)) lrAcc(outs, ACC_SELISIH, -(st.adj.get(a.id) || 0));
  for (const p of state.payrolls) if (inRange(p.date, from, to)) {
    const s = paySum(p), g = sysCat('5-201');
    lrCat(outs, g?.id, s.net + s.pph + s.ee + s.deduct);
    lrAcc(outs, ACC_BEBAN_BPJS, s.co);
  }
}
// Basis akrual: akun pendapatan (4) dan beban (5) dari jurnal
function lrAccrual(ins, outs, from, to) {
  for (const e of M().journal) {
    if (!e.date || !inRange(e.date, from, to)) continue;
    for (const [acc, dr] of [[e.dr, true], [e.cr, false]]) {
      const g = acc.code[0];
      if (g === '4') lrAcc(ins, acc, dr ? -e.amt : e.amt);
      else if (g === '5') lrAcc(outs, acc, dr ? e.amt : -e.amt);
    }
  }
}
// Laba rugi periode: akrual (dari jurnal) atau kas (dari transaksi), sesuai pengaturan
function lrData(from, to) {
  const ins = new Map(), outs = new Map();
  if (state.company.basis === 'kas') { lrCashTx(ins, outs, from, to, DLG.ptrLinks()); DLG.ptrCash(ins, from, to); lrCashTrades(ins, outs, from, to); lrCashReturns(ins, outs, from, to); lrCashOther(outs, from, to); }
  else lrAccrual(ins, outs, from, to);
  const list = m => [...m.values()].filter(r => r.v).sort((a, b) => a.label.localeCompare(b.label));
  const hpp = outs.get(accKey(ACC_HPP))?.v || 0;
  const I = list(ins), O = list(outs);
  const ti = I.reduce((s, r) => s + r.v, 0), to_ = O.reduce((s, r) => s + r.v, 0);
  return {ins: I, outs: O, opex: O.filter(r => r !== outs.get(accKey(ACC_HPP))), hpp, ti, to: to_, net: ti - to_};
}

// Akun neraca (1-3) dijumlah per akun; akun laba rugi (4-5) menjadi laba tahun berjalan (cur) atau laba tahun lalu (prev)
function neracaPost(G, pl, acc, s, thisYear) {
  const g = acc.code[0];
  if (g === '1' || g === '2' || g === '3') {
    const m = G[g], r = m.get(acc.code) || {label: accHTML(acc), mk: () => accEl(acc), v: 0};
    r.v += g === '1' ? s : -s; m.set(acc.code, r);
  } else if (thisYear) pl.cur -= s; else pl.prev -= s;
}
function neracaSums(asOf, yStart) {
  const G = {1: new Map(), 2: new Map(), 3: new Map()}, pl = {cur: 0, prev: 0};
  for (const e of M().journal) {
    if (e.date && e.date > asOf) continue;
    for (const [acc, dr] of [[e.dr, true], [e.cr, false]]) neracaPost(G, pl, acc, dr ? e.amt : -e.amt, e.date && e.date >= yStart); // positif = debit
  }
  return {G, ...pl};
}
// Laporan posisi keuangan per tanggal
function neracaData(to) {
  const asOf = to || today(), yStart = asOf.slice(0, 4) + '-01-01';
  const {G, cur, prev} = neracaSums(asOf, yStart);
  const list = m => [...m.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([, r]) => r).filter(r => r.v);
  const aset = list(G[1]), liab = list(G[2]), eq = list(G[3]);
  const sum = l => l.reduce((s, r) => s + r.v, 0);
  const ta = sum(aset), tl = sum(liab), te_ = sum(eq) + prev + cur;
  return {asOf, aset, liab, eq, prev, cur, ta, tl, te: te_, diff: ta - tl - te_};
}

/* ---------- Navigasi (hanya halaman yang tampil yang dirender) ---------- */
function showView(view) {
  currentView = view;
  document.querySelectorAll('nav button').forEach(x => x.classList.toggle('active', x.dataset.view === view));
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + view));
  // Tombol tambah transaksi hanya di halaman yang memakainya
  const tx = !['hr', 'viewer'].includes(company?.role);
  $('btnAdd').style.display = tx && view === 'transaksi' ? '' : 'none';
}
document.querySelectorAll('nav button').forEach(b => b.onclick = () => {
  showView(b.dataset.view);
  DLG.reconMulai();
  renderView(currentView);
  rememberView();
  window.scrollTo(0, 0);
});
// Halaman dan tab yang terbuka diingat selama sesi, sehingga refresh kembali ke tempat yang sama
function rememberView() {
  try { sessionStorage.setItem(VIEW_KEY, JSON.stringify({view: currentView, trade: tradeTab, hr: hrTab, report: $('rType').value})); } catch { /* penyimpanan peramban tidak tersedia (mode privat/kuota penuh): lanjut tanpa menyimpan */ }
}
function restoreView() {
  let s = null;
  try { s = JSON.parse(sessionStorage.getItem(VIEW_KEY)); } catch { /* menu terakhir tidak terbaca: buka dasbor */ }
  if (['trades', 'items', 'vendors', 'tax'].includes(s?.trade)) tradeTab = s.trade;
  if (['emp', 'pay', 'rules', 'att', 'leave', 'kas', 'doc', 'rev', 'shift'].includes(s?.hr)) hrTab = s.hr;
  if ([...$('rType').options].some(o => o.value === s?.report)) $('rType').value = s.report;
  showView(viewAllowed(s?.view) ? s.view : currentView);
}
// Halaman yang diingat hanya dibuka bila peran saat ini berhak melihatnya
function viewAllowed(v) {
  const allowed = DLG.menuPeran();
  return Object.hasOwn(VIEWS, v) && (!allowed || allowed.includes(v));
}
const goView = v => document.querySelector(`nav button[data-view="${v}"]`).click();

/* ---------- Pengingat kewajiban (pajak & hukum) ---------- */
function pphEligibility() {
  const c = state.company, ent = ENTITY[c.entity] || ENTITY.ptp;
  if (!c.taxYear || !ent.years) return {ent, last: null};
  const last = +c.taxYear + ent.years - 1;
  if (ent === ENTITY.kop) return {ent, last: last >= 2024 && last < 2029 ? 2029 : last};
  return {ent, last: +c.taxYear > 2026 ? 2026 : last}; // CV, firma, dan PT biasa yang mulai sesudah 2026 tidak berhak
}
// PPh final masa lalu: sudah disetor, atau sisa yang harus disetor (lewat tanggal 15 = terlambat)
function pphFinalDue(out, c, now, y, ym, prevYm) {
  const bruto = lrData(prevYm + '-01', lastDayOf(prevYm)).ti, pph = Math.floor(bruto * c.pphRate / 100);
  const paid = pphPaidFor(prevYm);
  if (pph > 0) out.push(paid >= pph
    ? ['ok', `PPh final masa ${MONTHS_FULL[+prevYm.slice(5) - 1]} ${prevYm.slice(0, 4)} sudah disetor (${rp(paid)}).`]
    : [now > ym + '-15' ? 'bad' : 'warn', [`Setor PPh final masa ${MONTHS_FULL[+prevYm.slice(5) - 1]} ${prevYm.slice(0, 4)}: `, el('b', null, rp(pph - paid)), `, jatuh tempo 15 ${MONTHS_FULL[+ym.slice(5) - 1]} ${y}.${c.entity === 'op' ? ' Belum dikurangi peredaran bruto s.d. Rp500 juta setahun yang bebas PPh bagi orang pribadi; hitung manual.' : ''}`]]);
}
// Tenggat tahunan: SPT Tahunan (badan 30 April, orang pribadi 31 Maret) dan laporan keuangan PT Perorangan (30 Juni)
function annualDeadlines(out, c, ent, now, y) {
  if (+now.slice(5, 7) <= (ent.badan ? 4 : 3))
    out.push(['warn', [`SPT Tahunan PPh ${ent.badan ? 'Badan' : 'Orang Pribadi'} tahun ${y - 1}: batas lapor ${ent.badan ? '30 April' : '31 Maret'} ${y}. Gunakan laporan `, el('i', null, 'Laporan Keuangan Tahunan'), ` ${y - 1} sebagai lampiran.`]]);
  if (c.entity === 'ptp' && +now.slice(5, 7) <= 6)
    out.push(['warn', `Laporan keuangan PT Perorangan tahun ${y - 1} wajib disampaikan ke Menteri Hukum (AHU Online) paling lambat 30 Juni ${y} (PP 8/2021).`]);
}
// Batas masa PPh final 0,5% (PP 55/2022 jo. PP 20/2026)
function finalPeriodNotes(out, c, ent, last, y) {
  if (!ent.years) return;
  const kop = ent === ENTITY.kop, dasar = kop ? 'PP 20/2026' : 'PP 55/2022';
  if (!kop && +c.taxYear >= 2026) out.push([+c.taxYear > 2026 ? 'bad' : 'warn', `${ent.label} yang terdaftar sejak 22 April 2026 tidak lagi memakai PPh final 0,5% (PP 20/2026). Periksa tanggal terdaftar, bentuk usaha, dan tahun mulai di menu Atur.`]);
  if (!kop && +c.taxYear > 2026) return;
  if (last && y > last) out.push(['bad', `Masa PPh final 0,5% berakhir di tahun pajak ${last} (${ent.label}${kop ? '' : `: ${ent.years} tahun`}, ${dasar}). Sejak ${last + 1} gunakan tarif PPh umum; ubah tarif di menu Atur.${c.entity === 'cv' ? ' Bila usaha Anda koperasi, pilih Koperasi di Bentuk usaha.' : ''}`]);
  else if (last && y === last) out.push(['warn', `Tahun ${y} adalah tahun terakhir PPh final 0,5% untuk ${ent.label} (${dasar}).`]);
  if (!c.taxYear) out.push(['warn', ['Isi ', el('b', null, 'tahun mulai PPh final'), ' di menu Atur agar batas masa berlaku PP 55/2022 bisa dipantau.']]);
}
// Peredaran bruto setahun terhadap batas Rp4,8 miliar
function omzetCheck(out, y) {
  // Orang pribadi dan perseroan perorangan yang pernah lewat batas tidak kembali ke PPh final (PP 20/2026 Pasal 57 ayat (4)), jadi semua tahun lalu diperiksa
  const semua = ['ptp', 'op'].includes(state.company.entity), awal = semua ? +state.tx.reduce((a, t) => (t.date < a ? t.date : a), y - 1 + '').slice(0, 4) : y - 1;
  for (let th = y - 1; th >= awal; th--) {
    const lalu = lrData(th + '-01-01', th + '-12-31').ti;
    if (lalu <= OMZET_CAP) continue;
    out.push(['bad', `Peredaran bruto ${th} (${rp(lalu)}) melewati Rp4,8 miliar: tahun pajak ${y} tidak memakai PPh final 0,5%. Periksa tarif di menu Atur.`]);
    break;
  }
  const omzet = lrData(y + '-01-01', y + '-12-31').ti;
  if (omzet > OMZET_CAP) out.push(['bad', `Peredaran bruto ${y} (${rp(omzet)}) melewati Rp4,8 miliar: tahun pajak berikutnya tidak lagi memakai PPh final 0,5%.`]);
  else if (omzet > OMZET_CAP * 0.8) out.push(['warn', `Peredaran bruto ${y} sudah ${rp(omzet)} (mendekati batas Rp4,8 miliar PPh final).`]);
}
function obligations() {
  const out = [], now = today(), y = +now.slice(0, 4), ym = now.slice(0, 7), prevYm = addMonths(ym, -1);
  const c = state.company, {ent, last} = pphEligibility();
  const finalActive = !last || +prevYm.slice(0, 4) <= last;
  if (finalActive && c.pphRate > 0) pphFinalDue(out, c, now, y, ym, prevYm);
  annualDeadlines(out, c, ent, now, y);
  finalPeriodNotes(out, c, ent, last, y);
  omzetCheck(out, y);
  out.push(...bizObligations());
  const suggestedLock = lastDayOf(addMonths(ym, -2));
  if (state.tx.length && (!state.lockedUntil || state.lockedUntil < suggestedLock))
    out.push(['warn', `Belum tutup buku s.d. ${fmtDate(suggestedLock)}. Tutup buku mencegah data periode lalu berubah setelah dilaporkan. `]); // dasbor tidak menampilkan tombol di daftar ini
  return out;
}

/* ---------- Dasbor ---------- */
// Pengingat pengaturan (profil, kata sandi, backup); profil dan backup hanya untuk pimpinan dan keuangan
function setupNotices(note, btn) {
  const manager = !company || canApprove();
  if (manager && !state.company.name) note('Lengkapi nama, slogan, dan logo perusahaan untuk kop laporan. ', btn('goProfile', 'Isi profil'));
  if (!company && hasCrypto && !vault) note('Data belum dilindungi kata sandi. ', btn('goSecurity', 'Pasang sekarang'));
  if (manager) backupNotice(note, btn);
}
// Backup lebih dari 7 hari lalu (atau belum pernah) padahal sudah ada transaksi
function backupNotice(note, btn) {
  if (state.tx.length && (!state.lastBackup || daysBetween(state.lastBackup, today()) > 7))
    note(state.lastBackup ? 'Backup terakhir ' + fmtDate(state.lastBackup) + '.' : 'Data belum pernah di-backup.', ' ', btn('backup', 'Backup sekarang'));
}
// Pengingat sinkron dan penyimpanan: data tanpa akun yang belum digabung, penyimpanan hampir penuh
function syncNotices(note, btn) {
  if (cloudUser && !localMergePending && !mergeBusy && localStorage.getItem(KEY))
    note('Ada data dari mode tanpa akun yang belum masuk ke akun ini. Data tetap aman di perangkat. ', btn('mergeLocal', 'Gabungkan sekarang'));
  const used = (localStorage.getItem(storeKey) || '').length;
  if (used > STORE_WARN) note(`Penyimpanan perangkat hampir penuh (${Math.round(used / 50000)}%). Unduh backup, lalu arsipkan data tahun lama agar penyimpanan tidak gagal. `, btn('backup', 'Backup sekarang'));
}
function renderDashboard() {
  const notices = [], note = (...kids) => notices.push(el('div', {class: 'notice'}, ...kids)), btn = (act, t) => el('button', {class: 'btn sm', 'data-act': act}, t);
  setupNotices(note, btn);
  syncNotices(note, btn);
  $('dashNotices').replaceChildren(...notices);
  // Isi dasbor (kartu, grafik, saldo) digambar renderRoleDash di erp.js untuk semua peran. Kode dasbor keuangan
  // lama setelah baris ini tidak pernah berjalan karena renderRoleDash selalu mengembalikan true, jadi dihapus.
  renderRoleDash();
}
$('dashYear').onchange = renderDashboard;

/* ---------- Transaksi ---------- */
let txLimit = TX_PAGE;
function fillSelect(sel, items, allLabel, label = i => (i.code ? i.code + ' · ' : '') + i.name) {
  const v = sel.value;
  sel.replaceChildren(...(allLabel ? [el('option', {value: ''}, allLabel)] : []), ...items.map(i => el('option', {value: i.id}, label(i))));
  if ([...sel.options].some(o => o.value === v)) sel.value = v;
}
function filteredTx() {
  const from = $('fFrom').value, to = $('fTo').value, type = $('fType').value,
        acc = $('fAcc').value, cat = $('fCat').value, q = $('fSearch').value.toLowerCase();
  return sorted(state.tx).filter(t =>
    inRange(t.date, from, to) && (!type || t.type === type) && txOfAcc(t, acc) && (!cat || t.categoryId === cat) && txHasText(t, q));
}
const txOfAcc = (t, acc) => !acc || t.accountId === acc || t.toAccountId === acc;
const txHasText = (t, q) => !q || (t.desc + ' ' + (t.ref || '')).toLowerCase().includes(q);
// Satu baris daftar transaksi kas
function txRow(t) {
  const tr_ = t.type === 'transfer';
  return el('tr', null,
    el('td', {'data-label': 'Tanggal'}, fmtDate(t.date), isLocked(t.date) ? [' ', el('span', {class: 'badge', title: 'Periode ditutup'}, '🔒')] : null), el('td', {'data-label': 'No. bukti'}, t.ref),
    el('td', {'data-label': 'Jenis'}, el('span', {class: 'badge ' + (tr_ ? 'tr' : t.type)}, TYPE_LABEL[t.type])),
    el('td', {'data-label': 'Kategori'}, tr_ ? '—' : catLabelEl(t.categoryId)),
    el('td', {'data-label': 'Akun'}, accName(t.accountId), tr_ ? ' → ' + accName(t.toAccountId) : null),
    el('td', {'data-label': 'Uraian'}, t.desc),
    el('td', {'data-label': 'Jumlah', class: 'num ' + (t.type === 'in' ? 'in' : t.type === 'out' ? 'out' : '')}, el('b', null, (t.type === 'out' ? '−' : '') + rp(t.amount))),
    el('td', {'data-label': '', class: 'no-print num'}, el('button', {class: 'btn sm', 'data-act': 'openTx', 'data-id': t.id}, isLocked(t.date) ? 'Lihat' : 'Ubah')));
}
function renderTx() {
  fillSelect($('fAcc'), state.accounts, 'Semua akun');
  fillSelect($('fCat'), state.categories, 'Semua kategori');
  const list = filteredTx();
  let tin = 0, tout = 0;
  for (const t of list) { if (t.type === 'in') tin += t.amount; else if (t.type === 'out') tout += t.amount; }
  $('filterSummary').replaceChildren(...[
    ['Jumlah transaksi', list.length.toLocaleString('id-ID'), ''],
    ['Total pemasukan', rp(tin), 'in'], ['Total pengeluaran', rp(tout), 'out'], ['Selisih', rp(tin - tout), tin - tout >= 0 ? 'in' : 'out'],
  ].map(statCardEl));

  const shown = list.slice(0, txLimit), body = document.createDocumentFragment(); // ratusan baris dirakit di luar dokumen
  for (const t of shown) body.append(txRow(t));
  if (shown.length && list.length > shown.length) body.append(el('tr', null, el('td', {colspan: 8, 'data-label': '', style: 'text-align:center'}, el('button', {class: 'btn', 'data-act': 'moreTx'}, `Tampilkan ${Math.min(TX_PAGE, list.length - shown.length)} berikutnya (${list.length - shown.length} lagi)`))));
  $('txBody').replaceChildren(shown.length ? body : el('tr', null, el('td', {colspan: 8, class: 'empty', 'data-label': ''}, 'Tidak ada transaksi yang cocok.')));
}
const rerenderTx = debounce(() => { txLimit = TX_PAGE; renderTx(); });
['fFrom', 'fTo', 'fType', 'fAcc', 'fCat'].forEach(id => $(id).oninput = () => { txLimit = TX_PAGE; renderTx(); });
$('fSearch').oninput = rerenderTx;
$('btnResetFilter').onclick = () => { ['fFrom', 'fTo', 'fType', 'fAcc', 'fCat', 'fSearch'].forEach(id => $(id).value = ''); txLimit = TX_PAGE; renderTx(); };

// Teks yang diawali = + - @ diberi tanda kutip agar tidak dijalankan sebagai rumus oleh Excel
const csvCell = v => {
  let s = String(v);
  if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return `"${s.replace(/"/g, '""')}"`;
};
const toCsv = rows => '\uFEFF' + rows.map(r => r.map(csvCell).join(';')).join('\r\n');
$('btnCsv').onclick = () => {
  const rows = [['Tanggal', 'No. Bukti', 'Jenis', 'Kode Akun', 'Kategori', 'Akun', 'Ke Akun', 'Uraian', 'Jumlah']];
  filteredTx().forEach(t => rows.push([t.date, t.ref || '', TYPE_LABEL[t.type], t.type === 'transfer' ? '' : catOf(t.categoryId)?.code || '',
    t.type === 'transfer' ? '' : catName(t.categoryId), accName(t.accountId), t.type === 'transfer' ? accName(t.toAccountId) : '',
    t.desc || '', t.type === 'out' ? -t.amount : t.amount]));
  download(toCsv(rows), `transaksi-${today()}.csv`, 'text/csv');
};

/* ---------- Dialog transaksi ---------- */
let editing = null, txType = 'in';
function setTxType(t) {
  txType = t;
  document.querySelectorAll('#txTypeSeg button').forEach(b => b.classList.toggle('on', b.dataset.t === t));
  $('txCatWrap').style.display = t === 'transfer' ? 'none' : '';
  $('txToWrap').style.display = t === 'transfer' ? '' : 'none';
  $('txAccLabel').textContent = t === 'transfer' ? 'Dari akun' : t === 'in' ? 'Masuk ke akun' : 'Dibayar dari akun';
  fillSelect($('txCat'), state.categories.filter(c => c.type === t && manualCat(c, editing?.categoryId)));
  refreshAutoRef();
  showPriveHint();
}
// No. bukti otomatis selama pengguna belum mengetik sendiri
function refreshAutoRef() {
  if ($('txRef').dataset.auto === '1' && $('txDate').value) $('txRef').value = nextRef(txType, $('txDate').value);
}
// Pengingat pemisahan harta perusahaan & pribadi
function showPriveHint() {
  const c = catOf($('txCat').value);
  $('txHint').textContent = txType === 'out' && /prive|penarikan pemilik/i.test(c?.name || '')
    ? 'Prive adalah penarikan uang perusahaan untuk keperluan pribadi pemilik. Harta perusahaan dan pribadi wajib dipisahkan; catat setiap penarikan dengan uraian yang jelas.' : '';
}
document.querySelectorAll('#txTypeSeg button').forEach(b => b.onclick = () => setTxType(b.dataset.t));
$('txDate').onchange = refreshAutoRef;
$('txCat').onchange = showPriveHint;
$('txRef').oninput = () => { $('txRef').dataset.auto = ''; };
moneyInput($('txAmount'));

// Bagian dialog transaksi (urutan pengisian sama dengan sebelumnya)
const TXF = {
  linkOf: e => e && (e.tradeId || e.payrollId || e.returnId || e.kasbonId),
  head(t) {
    $('txDate').value = t.date;
    $('txRef').dataset.auto = editing ? '' : '1';
    $('txRef').value = t.ref || '';
    if (t.categoryId) { fillSelect($('txCat'), state.categories.filter(c => c.type === t.type)); $('txCat').value = t.categoryId; }
    setTxType(t.type);
    if (t.categoryId) $('txCat').value = t.categoryId;
  },
  linkText(debt, linked, locked) {
    const why = linked ? `Transaksi ini dibuat otomatis dari menu ${editing.payrollId || editing.kasbonId ? 'Karyawan' : 'Jual/Beli'}; ubah atau hapus dari sana.` : locked ? lockMsg() : '';
    return [why, debt ? `Pembayaran ${KIND_LABEL[debt.kind].toLowerCase()} — ${debt.party}${debt.ref ? ' · ' + debt.ref : ''}` : ''].filter(Boolean).join(' ');
  },
  link(debt, linked, locked) {
    $('txLink').style.display = debt || locked ? '' : 'none';
    $('txLink').textContent = TXF.linkText(debt, linked, locked);
    document.querySelectorAll('#txTypeSeg button').forEach(b => b.disabled = !!debt || locked);
  },
  body(t) {
    $('txAmount').value = t.amount ? t.amount.toLocaleString('id-ID') : '';
    $('txDesc').value = t.desc || '';
    fillSelect($('txCenter'), state.centers, 'Tanpa pusat biaya');
    $('txCenterWrap').style.display = state.centers.length ? '' : 'none';
    $('txCenter').value = t.centerId || '';
    if (t.accountId) $('txAcc').value = t.accountId;
    if (t.toAccountId) $('txTo').value = t.toAccountId;
    else if (state.accounts[1]) $('txTo').value = state.accounts[1].id;
  },
  lock(locked) {
    $('txForm').querySelectorAll('input, select, textarea').forEach(x => x.disabled = locked);
    $('btnSaveTx').style.display = locked ? 'none' : '';
    $('btnDeleteTx').style.display = editing && !locked ? '' : 'none';
    $('btnPrintTx').style.display = editing ? '' : 'none';
  },
  // Pesan galat isian transaksi, atau '' bila sah (urutan = urutan pesan yang tampil)
  baseError(amount, date) {
    if (editing && (isLocked(editing.date) || TXF.linkOf(editing))) return lockMsg();
    if (!DATE_RE.test(date)) return 'Isi tanggal transaksi';
    if (isLocked(date)) return lockMsg();
    if (amount <= 0) return 'Jumlah harus lebih dari 0';
    if (!state.accounts.length) return 'Tambahkan akun dulu di menu Atur';
    return '';
  },
  kindError(ref) {
    if (txType === 'transfer' && $('txAcc').value === $('txTo').value) return 'Akun asal dan tujuan harus berbeda';
    if (txType !== 'transfer' && !$('txCat').value) return 'Pilih kategori';
    if (!ref) return 'No. bukti wajib diisi (dasar penelusuran audit)';
    if (state.tx.some(t => t !== editing && t.ref === ref)) return `No. bukti ${ref} sudah dipakai transaksi lain`;
    return '';
  },
  data: (date, ref, amount) => ({
    type: txType, date, ref, amount,
    accountId: $('txAcc').value, desc: $('txDesc').value.trim().slice(0, 500),
    categoryId: txType === 'transfer' ? null : $('txCat').value,
    toAccountId: txType === 'transfer' ? $('txTo').value : null,
    centerId: $('txCenter').value || undefined,
  }),
  store(data) {
    if (editing) {
      const before = txSummary(editing);
      DLG.txUbah(editing, data);
      log('ubah', 'transaksi', editing.id, `${before} ⇒ ${txSummary(editing)}`);
    } else {
      const t = {id: uid(), created: Date.now(), ...data};
      state.tx.push(t);
      log('tambah', 'transaksi', t.id, txSummary(t));
    }
  },
};
function openTx(id) {
  editing = id ? state.tx.find(t => t.id === id) : null;
  fillSelect($('txAcc'), state.accounts);
  fillSelect($('txTo'), state.accounts);
  const t = editing || {type: txType === 'transfer' ? 'in' : txType, date: today()};
  TXF.head(t);
  const debt = editing?.debtId && state.debts.find(d => d.id === editing.debtId);
  const linked = TXF.linkOf(editing);
  const locked = editing && (isLocked(editing.date) || !!linked);
  TXF.link(debt, linked, locked);
  $('txDialogTitle').textContent = editing ? (locked ? 'Detail Transaksi' : 'Ubah Transaksi') : 'Transaksi Baru';
  TXF.body(t);
  TXF.lock(locked);
  showPriveHint();
  $('txDialog').showModal();
}
$('btnAdd').onclick = () => openTx();
$('btnCancelTx').onclick = () => $('txDialog').close();

/* ---------- Transaksi perantara (tiket, hotel, barang titipan pemasok) ----------
   Satu isian dipecah menjadi: titipan diterima (2-110, bukan pendapatan) + komisi (pendapatan, masuk omzet PPh final)
   + titipan diteruskan ke pemasok (2-110). Saldo bank cocok dengan rekening koran, akun 2-110 kembali nol setelah
   diteruskan, dan peredaran bruto PPh final hanya memuat komisi. */
function titipanCat(type) {
  let c = state.categories.find(x => x.code === TITIPAN.code && x.type === type && x.lr === false);
  if (!c) {
    c = {id: uid(), code: TITIPAN.code, name: TITIPAN[type], type, lr: false};
    state.categories.push(c);
    log('tambah', 'kategori', c.id, `${c.code} ${c.name} (otomatis untuk transaksi perantara)`);
  }
  return c;
}
const prIncomeCats = () => state.categories.filter(c => c.type === 'in' && c.lr !== false);
function prCalc() {
  const sell = parseMoney($('ptrSell').value), buy = parseMoney($('ptrBuy').value), fee = sell - buy;
  const rate = (+state.company.pphRate || 0) / 100;
  $('ptrPayWrap').style.display = $('ptrPaid').checked ? '' : 'none';
  $('ptrSum').replaceChildren(...(!sell ? ['Isi harga jual dan harga beli.']
    : fee < 0 ? [el('span', {class: 'out'}, `Harga beli lebih besar dari harga jual (rugi ${rp(-fee)}). Catat selisihnya sebagai beban lewat transaksi biasa.`)]
    : ['Komisi (omzet PPh final): ', el('b', null, rp(fee)), ` · titipan diteruskan: ${rp(buy)}`, el('br'), el('span', {class: 'muted'}, `Perkiraan PPh final ${String(state.company.pphRate).replace('.', ',')}%: ${rp(Math.floor(fee * rate))} (dihitung; disetor bersama omzet sebulan).`)]));
}
function openPerantara() {
  if (!state.accounts.length) return toast('Tambahkan akun kas/bank dulu di menu Atur');
  const cats = prIncomeCats();
  if (!cats.length) return toast('Tambahkan kategori pendapatan dulu di menu Atur');
  fillSelect($('ptrCat'), cats);
  const def = cats.find(c => c.code === '4-101') || cats[0];
  if (!$('ptrCat').value || !cats.some(c => c.id === $('ptrCat').value)) $('ptrCat').value = def.id;
  fillSelect($('ptrAcc'), state.accounts); fillSelect($('ptrPayAcc'), state.accounts);
  $('ptrDate').value = today();
  ['ptrCust', 'ptrVend', 'ptrDesc', 'ptrSell', 'ptrBuy'].forEach(id => { $(id).value = ''; });
  $('ptrPaid').checked = true;
  prCalc();
  $('ptrDialog').showModal();
}
['ptrSell', 'ptrBuy'].forEach(id => $(id).addEventListener('input', prCalc));
$('ptrPaid').addEventListener('change', prCalc);
$('btnPerantara').onclick = openPerantara;
$('btnCancelPtr').onclick = () => $('ptrDialog').close();
// Pesan galat isian perantara, atau '' bila sah (urutan = urutan pesan yang tampil)
function ptrFormError(date, sell, fee, what) {
  if (!DATE_RE.test(date)) return 'Isi tanggal transaksi';
  if (isLocked(date)) return lockMsg();
  if (sell <= 0) return 'Isi harga jual ke pelanggan';
  if (fee < 0) return 'Harga beli lebih besar dari harga jual; catat selisihnya sebagai beban lewat transaksi biasa';
  if (!what) return 'Isi uraian (rute & kode booking, hotel, atau barang)';
  return '';
}
// Transaksi perantara: titipan untuk pemasok (bukan pendapatan), komisi (pendapatan), lalu titipan diteruskan bila sudah dibayar
function ptrRecord({date, acc, payAcc, paid, buy, fee, cat, base, vend}) {
  const made = [];
  const add = (type, accountId, categoryId, amount, desc) => {
    if (amount <= 0) return;
    const t = {id: uid(), created: Date.now() + made.length, type, date, ref: nextRef(type, date), amount, accountId, categoryId, toAccountId: null, desc: desc.slice(0, 500)};
    state.tx.push(t); made.push(t);
    log('tambah', 'transaksi', t.id, txSummary(t));
  };
  add('in', acc, buy > 0 ? titipanCat('in').id : null, buy, `${base} · titipan untuk pemasok`);
  add('in', acc, cat.id, fee, `${base} · komisi`);
  if (paid) add('out', payAcc, buy > 0 ? titipanCat('out').id : null, buy, `${base} · diteruskan ke ${vend || 'pemasok'}`);
  return made;
}
$('ptrForm').onsubmit = e => {
  const fail = msg => { e.preventDefault(); toast(msg); };
  const date = $('ptrDate').value, sell = parseMoney($('ptrSell').value), buy = parseMoney($('ptrBuy').value), fee = sell - buy;
  const cust = $('ptrCust').value.trim().slice(0, 120), vend = $('ptrVend').value.trim().slice(0, 120), what = $('ptrDesc').value.trim().slice(0, 300);
  const err = ptrFormError(date, sell, fee, what);
  if (err) return fail(err);
  const cat = prIncomeCats().find(c => c.id === $('ptrCat').value);
  if (!cat) return fail('Pilih kategori pendapatan komisi');
  const acc = $('ptrAcc').value, payAcc = $('ptrPayAcc').value, paid = $('ptrPaid').checked;
  const who = [cust && 'pelanggan ' + cust, vend && 'pemasok ' + vend].filter(Boolean).join(', ');
  const base = `[Perantara] ${what}${who ? ' · ' + who : ''}`.slice(0, 500);
  const made = ptrRecord({date, acc, payAcc, paid, buy, fee, cat, base, vend});
  $('ptrDialog').close(); save();
  toast(`Tersimpan ${made.length} transaksi: komisi ${rp(fee)} masuk omzet${paid || !buy ? '' : '; titipan ' + rp(buy) + ' belum diteruskan'}`);
};
$('btnPrintTx').onclick = () => { if (editing) printVoucher(editing); };
$('btnDeleteTx').onclick = () => {
  if (!editing || isLocked(editing.date) || editing.tradeId || editing.payrollId || editing.returnId || editing.kasbonId) return toast(lockMsg());
  const reason = askReason('menghapus transaksi'); if (!reason) return;
  log('hapus', 'transaksi', editing.id, `${txSummary(editing)} · alasan: ${reason}`);
  DLG.txHapus(t => t === editing);
  $('txDialog').close(); save(); toast('Transaksi dihapus (tercatat di jejak audit)');
};
$('txForm').onsubmit = e => {
  const amount = parseNum($('txAmount').value), date = $('txDate').value;
  const fail = msg => { e.preventDefault(); toast(msg); };
  const ref = $('txRef').value.trim().slice(0, 40);
  const err = TXF.baseError(amount, date) || TXF.kindError(ref);
  if (err) return fail(err);
  const debt = editing?.debtId && state.debts.find(d => d.id === editing.debtId);
  if (debt && amount > remainOf(debt) + editing.amount) return fail('Jumlah melebihi sisa ' + rp(remainOf(debt) + editing.amount));
  const data = TXF.data(date, ref, amount);
  TXF.store(data);
  save(); toast(editing ? 'Transaksi diperbarui' : 'Transaksi tersimpan · ' + data.ref);
};

/* ---------- Bukti kas (cetak) ---------- */
// Bukti kas: judul dan label pihak per jenis transaksi (mutasi = selain masuk/keluar)
const VOUCHER_HEAD = {in: ['BUKTI KAS MASUK', 'Diterima dari'], out: ['BUKTI KAS KELUAR', 'Dibayarkan kepada']};
const voucherParty = (t, debt) => debt ? debt.party : t.type === 'transfer' ? accName(t.accountId) + ' → ' + accName(t.toAccountId) : '';
const voucherContra = (t, debt) => debt ? (debt.kind === 'piutang' ? '1-201 Piutang usaha' : '2-101 Utang usaha') : catLabelEl(t.categoryId);
function printVoucher(t) {
  const [title, party] = VOUCHER_HEAD[t.type] || ['BUKTI MUTASI KAS/BANK', 'Mutasi'];
  const debt = t.debtId && state.debts.find(d => d.id === t.debtId);
  const c = state.company, blank = '(..........................)';
  const vr = (a, b) => el('tr', null, el('td', null, a), el('td', null, b)), sp = () => el('div', {class: 'sp'});
  $('printArea').replaceChildren(el('div', {class: 'report'}, kopEl(title, 'No. ' + (t.ref || '-')),
    tblC('voucher', vr('Tanggal', fmtDate(t.date)), vr(party, voucherParty(t, debt) + '\u00a0'),
      vr('Uraian', t.desc || catName(t.categoryId)), vr('Akun kas/bank', accName(t.accountId)),
      t.type !== 'transfer' ? vr('Kode akun lawan', voucherContra(t, debt)) : null,
      vr('Jumlah', el('b', {style: 'font-size:16px'}, rp(t.amount))), vr('Terbilang', el('i', null, terbilang(t.amount)))),
    el('div', {class: 'sign three'}, el('div', null, 'Dibuat oleh', sp(), el('b', null, c.preparedName || blank)), el('div', null, 'Disetujui oleh', sp(), el('b', null, c.checkedName || blank)),
      el('div', null, t.type === 'in' ? 'Penyetor' : 'Penerima', sp(), el('b', null, blank))),
    el('p', {class: 'muted', style: 'font-size:11px'}, `Dicetak ${new Date().toLocaleString('id-ID')} · lampirkan dokumen pendukung (faktur/kuitansi/bukti transfer) dan simpan minimal 10 tahun (UU KUP Pasal 28).`)));
  document.body.classList.add('print-voucher');
  window.print();
}
addEventListener('afterprint', () => document.body.classList.remove('print-voucher'));

/* ---------- Piutang & Utang ---------- */
// Faktur piutang/utang diakui saat terjadi (akrual); pelunasannya = transaksi kas yang membawa debtId.
const KIND_LABEL = {piutang: 'Piutang', utang: 'Utang'};
const debtTx = (d, upTo) => state.tx.filter(t => t.debtId === d.id && (!upTo || t.date <= upTo));
// Dibayar s.d. tanggal: pakai indeks per faktur di memo (sebelumnya menyisir semua transaksi untuk tiap faktur,
// O(faktur x transaksi) di laporan umur/neraca). Urutan penjumlahan sama: transaksi dulu, lalu retur.
const paidOf = (d, upTo) => {
  if (!upTo) return M().paid.get(d.id) || 0;
  const x = M().byDebt.get(d.id); if (!x) return 0;
  let s = 0; for (const t of x.tx) if (t.date <= upTo) s += t.amount;
  let r = 0; for (const q of x.ret) if (q.date <= upTo) r += retPay(q);
  return s + r;
};
const remainOf = (d, upTo) => d.amount - paidOf(d, upTo);
function debtStatus(d) {
  if (remainOf(d) <= 0) return {key: 'paid', label: 'Lunas', cls: 'in'};
  if (d.due && d.due < today()) return {key: 'overdue', label: `Telat ${daysBetween(d.due, today())} hari`, cls: 'out'};
  return {key: 'open', label: paidOf(d) > 0 ? 'Dibayar sebagian' : 'Belum dibayar', cls: 'warn'};
}
function debtTotals(kind) {
  let open = 0, overdue = 0, n = 0, no = 0;
  const now = today();
  for (const d of state.debts) {
    if (d.kind !== kind) continue;
    const r = remainOf(d);
    if (r <= 0) continue;
    open += r; n++;
    if (d.due && d.due < now) { overdue += r; no++; }
  }
  return {open, overdue, n, no};
}

function renderDebts() {
  const p = debtTotals('piutang'), u = debtTotals('utang');
  $('debtCards').replaceChildren(...[
    ['Piutang belum tertagih', rp(p.open), 'in', `${p.n} tagihan`],
    ['Piutang lewat jatuh tempo', rp(p.overdue), p.overdue ? 'out' : '', `${p.no} tagihan`],
    ['Utang belum dibayar', rp(u.open), 'out', `${u.n} tagihan`],
    ['Utang lewat jatuh tempo', rp(u.overdue), u.overdue ? 'out' : '', `${u.no} tagihan`],
  ].map(statCardEl));

  const kind = $('dKind').value, st = $('dStatus').value, q = $('dSearch').value.toLowerCase();
  const list = state.debts.filter(d => {
    const s = debtStatus(d).key;
    return (!kind || d.kind === kind) && (!st || (st === 'open' ? s !== 'paid' : s === st)) &&
      (!q || (d.party + ' ' + (d.ref || '')).toLowerCase().includes(q));
  }).sort((a, b) => (a.due || a.date).localeCompare(b.due || b.date));

  $('debtBody').replaceChildren(...(list.length ? list.map(d => { const s = debtStatus(d); return el('tr', null,
      el('td', {'data-label': 'Jenis'}, el('span', {class: 'badge ' + (d.kind === 'piutang' ? 'in' : 'out')}, KIND_LABEL[d.kind])),
      el('td', {'data-label': 'Pihak'}, el('b', null, d.party)), el('td', {'data-label': 'No. faktur'}, d.ref),
      el('td', {'data-label': 'Tanggal'}, fmtDate(d.date)), el('td', {'data-label': 'Jatuh tempo'}, d.due ? fmtDate(d.due) : '—'),
      el('td', {'data-label': 'Nilai', class: 'num'}, rp(d.amount)), el('td', {'data-label': 'Terbayar', class: 'num'}, rp(paidOf(d))),
      el('td', {'data-label': 'Sisa', class: 'num'}, el('b', null, rp(Math.max(0, remainOf(d))))),
      el('td', {'data-label': 'Status'}, el('span', {class: 'badge ' + s.cls}, s.label)),
      el('td', {'data-label': '', class: 'no-print num', style: 'white-space:nowrap'}, s.key !== 'paid' ? [el('button', {class: 'btn sm primary', 'data-act': 'openPay', 'data-id': d.id}, d.kind === 'piutang' ? 'Terima' : 'Bayar'), ' '] : null, el('button', {class: 'btn sm', 'data-act': 'openDebt', 'data-id': d.id}, 'Detail'))); })
    : [emptyRow(10, 'Tidak ada data piutang/utang yang cocok.')]));
}
['dKind', 'dStatus'].forEach(id => $(id).oninput = renderDebts);
$('dSearch').oninput = debounce(renderDebts);

let editingDebt = null, debtKind = 'piutang';
function setDebtKind(k) {
  debtKind = k;
  document.querySelectorAll('#debtKindSeg button').forEach(b => b.classList.toggle('on', b.dataset.k === k));
  $('debtPartyLabel').textContent = k === 'piutang' ? 'Klien / pihak yang berutang' : 'Pemasok / pihak pemberi utang';
  fillSelect($('dCat'), state.categories.filter(c => c.type === (k === 'piutang' ? 'in' : 'out') && manualCat(c, editingDebt?.categoryId)));
}
document.querySelectorAll('#debtKindSeg button').forEach(b => b.onclick = () => setDebtKind(b.dataset.k));
moneyInput($('dAmount'));

// Bagian dialog (piutang/utang, jual/beli, karyawan, akun, laporan): fungsi kecil per bagian, urutan pengisian tetap
const DLG = {
  // Invoice perantara (P-0368): tagihan tetap harga jual, `t.cost` = harga beli yang diteruskan ke pemasok (titipan 2-110), pendapatan = sisanya
  ptrAcc: {code: TITIPAN.code, name: TITIPAN.in},
  ptrCost: t => (t?.kind === 'sale' && t.cost ? Math.min(t.cost, tradeTotal(t)) : 0),
  ptrNet: t => tradeTotal(t) - DLG.ptrCost(t),
  // Titipan yang dibalik tiap retur: dihitung kumulatif, dan retur yang menghabiskan barang mengambil sisanya, supaya 2-110 berakhir tepat nol
  ptrBacks(t) {
    const cost = DLG.ptrCost(t), total = tradeTotal(t), out = new Map(), qty = t.lines.map(() => 0);
    let dpp = 0, done = 0;
    for (const r of retOf(t).sort((a, b) => a.date.localeCompare(b.date) || a.created - b.created)) {
      dpp += r.dpp; r.lines.forEach(l => { qty[l.idx] += l.qty; });
      const now = t.lines.every((l, i) => qty[i] >= l.qty - 1e-9) ? cost : Math.min(cost, Math.round(cost * dpp / total));
      out.set(r.id, now - done); done = now;
    }
    return out;
  },
  ptrBack: (r, o) => (DLG.ptrCost(o) ? DLG.ptrBacks(o).get(r.id) || 0 : 0),
  ptrRetNet: r => r.dpp - DLG.ptrBack(r, state.trades.find(t => t.id === r.origId)),
  // Basis kas: uang pelanggan menutup titipan dulu, baru komisi. Pendapatan yang sudah diterima s.d. tanggal itu
  ptrIncome(t, upTo) {
    const sampai = x => !upTo || x.date <= upTo, sum = (list, f) => list.filter(sampai).reduce((s, x) => s + f(x), 0), d = tradeDebt(t), rets = retOf(t), back = DLG.ptrBacks(t);
    const masuk = d ? sum(M().byDebt.get(d.id)?.tx || [], x => x.amount) : sum([t], tradePay);
    return Math.max(0, masuk - sum(rets, r => (r.settle === 'cash' ? retPay(r) : 0)) - DLG.ptrCost(t) + sum(rets, r => back.get(r.id)));
  },
  ptrCash(ins, from, to) {
    for (const t of state.trades) if (DLG.ptrCost(t)) lrCat(ins, tradeCat(t)?.id, DLG.ptrIncome(t, to) - (from ? DLG.ptrIncome(t, DLG.dayBefore(from)) : 0));
  },
  // Transaksi kas/tagihan milik invoice perantara: pendapatannya dihitung ptrCash, bukan dari kategorinya
  ptrLinks() {
    const ids = new Set(state.trades.filter(DLG.ptrCost).map(t => t.id));
    if (ids.size) state.debts.forEach(d => { if (ids.has(d.tradeId)) ids.add(d.id); });
    return ids;
  },
  // Invoice yang sudah ada pelunasannya: hanya harga beli yang boleh diisi atau dikoreksi, selama tidak ada periode tertutup atau retur yang terkena
  costOnly(t) {
    const d = t?.kind === 'sale' && tradeDebt(t);
    return !!d && !company && paidOf(d) > 0 && !retOf(t).length && !isLocked(t.date) && !debtTx(d).some(x => isLocked(x.date)) && DLG.allSvc(t);
  },
  costSave(e) {
    const t = editingTrade, cost = DLG.tradeInvoice().cost, d = {...t, cost}, err = DLG.costFormError(d);
    if (err) { e.preventDefault(); return toast(err); }
    if (DLG.ptrTanya(e, d) || (t.cost || 0) === (cost || 0)) return;
    const before = tradeSummary(t);
    if (cost) t.cost = cost; else delete t.cost;
    log('ubah', 'jual beli', t.id, `${before} ⇒ ${tradeSummary(t)}`);
    save(); toast('Harga beli tersimpan · ' + t.ref);
  },
  costFormError(d) {
    if (d.kind !== 'sale') return '';
    if ($('tPtr').checked) return DLG.costError(d);
    return DLG.costWarn(d) && !confirm(DLG.costWarn(d) + ' Simpan sebagai jasa sendiri?') ? (company ? DLG.PTR_TIM : 'Belum disimpan. Centang Perantara lalu isi harga belinya.') : '';
  },
  // Bagan akun GMJ: jasa di 4-101/4-104 biasanya perantara
  costWarn(d) {
    const kode = tradeCat(d)?.code;
    return !d.cost && DLG.allSvc(d) && ['4-101', '4-104'].includes(kode) ? `Tanpa harga beli, seluruh ${rp(tradeTotal(d))} dicatat sebagai pendapatan ${kode} dan menjadi dasar PPh final.` : '';
  },
  // Data perusahaan dikirim per kelompok tanpa nomor versi: versi lama tidak akan menolak dan bisa membuang harga belinya
  PTR_TIM: 'Harga beli perantara belum didukung di mode perusahaan, karena anggota dengan versi lama bisa menghapusnya tanpa sengaja. Bila uangnya sudah diterima, catat lewat Transaksi > + Perantara, tanpa invoice Jual/Beli untuk penjualan yang sama',
  PTR_INFO: 'perangkat yang masih memakai versi lama akan menolak membuka data ini sampai aplikasinya diperbarui. Data di sana tidak dihapus.',
  ptrAda: s => !!s.trades?.some(t => t.cost),
  ptrSalin: d => (DLG.ptrAda(d) ? 'Data pribadi Anda berisi invoice perantara, jadi belum disalin ke perusahaan. ' + DLG.PTR_TIM + '. Data pribadi Anda tidak berubah.' : ''),
  PTR_V: 70, // versi pertama yang mengenal harga beli perantara; versi sebelumnya menolak membuka data ini
  // Invoice perantara pertama menaikkan versi data: perangkat lama menolak membuka sampai diperbarui. Diperlihatkan dulu, sekali per akun
  ptrPerlu: d => !!d.cost && (!!cloudUser || offlineAccount) && DLG.versi(state) === 5 && DLG.ptrOk !== storeKey,
  ptrTanya(e, d) {
    if (!DLG.ptrPerlu(d)) return false;
    e.preventDefault();
    if (!DLG.ptrBusy) DLG.ptrBusy = DLG.ptrAsk().then(ya => { DLG.ptrBusy = null; if (ya) $('tradeForm').requestSubmit($('btnSaveTrade')); });
    else toast('Masih memeriksa perangkat lain. Tekan Simpan lagi sebentar lagi.');
    return true;
  },
  async ptrAsk() {
    const key = storeKey, tutup = new AbortController(); // dialog ditutup atau diganti selagi menunggu = batal
    $('tradeDialog').addEventListener('close', () => tutup.abort(), {once: true, signal: tutup.signal});
    toast('Memeriksa perangkat lain…');
    let daftar = 'Daftar perangkat belum bisa dibaca (perlu internet).';
    try {
      const rows = DLG.devRows(await Cloud.devices()).filter(r => !r.gone && !r.own), lama = rows.filter(r => !r.fresh || r.old || +r.v < DLG.PTR_V);
      daftar = lama.length ? 'Perangkat yang belum terbukti memakai versi baru:\n' + lama.map(r => `- ${r.v ? DLG.devName(r.n) : 'Perangkat tidak dikenal'}, kode ${r.k}: ${DLG.devState(r)[1]}`).join('\n') : 'Semua perangkat lain yang dikenal sudah memakai versi baru.';
    } catch { /* daftar tidak terbaca: kalimat bawaan di atas */ }
    if (storeKey !== key || !state || tutup.signal.aborted) return false;
    tutup.abort();
    if (!confirm(`Ini invoice perantara pertama. Setelah disimpan, ${DLG.PTR_INFO}\n\n${daftar}\n\nSebaiknya perbarui dan sinkronkan semua perangkat dulu, supaya tidak ada isian yang tertinggal di sana.\n\nLanjut simpan?`)) return false;
    DLG.ptrOk = key;
    return true;
  },
  allSvc: d => d.lines.length > 0 && d.lines.every(l => itemOf(l.itemId)?.kind === 'jasa'),
  // Pesan galat isian perantara, atau '' bila sah
  costError(d) {
    if (company) return DLG.PTR_TIM;
    if (!(d.cost > 0)) return 'Isi harga beli yang diteruskan ke pemasok, atau lepas centang Perantara';
    if (!DLG.allSvc(d)) return 'Perantara hanya untuk jasa. Buat invoice terpisah untuk barang dari stok';
    if ((d.ppn > 0 || d.pph > 0) && state.company.basis === 'kas') return 'Perantara dengan PPN atau potongan PPh belum didukung. Bila disimpan tanpa centang Perantara, pendapatan dan PPh final di basis kas dihitung dari harga jual penuh; jurnal koreksi tidak mengubahnya';
    if (d.ppn > 0 || d.pph > 0) return 'Perantara dengan PPN atau potongan PPh belum didukung. Simpan tanpa centang Perantara, lalu koreksi lewat ERP > Jurnal: debit akun pendapatannya, kredit 2-110, sebesar harga beli';
    if (d.cost > tradeTotal(d)) return 'Harga beli lebih besar dari harga jual; catat selisihnya sebagai beban lewat transaksi biasa';
    return '';
  },
  // Daftar periksa (hanya membaca): penjualan jasa menurut tanggal invoice. Harga beli yang belum diisi tidak ditebak
  ptrRows(from, to) {
    const tarif = (+state.company.pphRate || 0) / 100, {last} = pphEligibility();
    return sorted(state.trades.filter(t => t.kind === 'sale' && inRange(t.date, from, to) && DLG.allSvc(t))).reverse().map(t => {
      const sell = tradeTotal(t), cost = t.cost || null, rate = last && +t.date.slice(0, 4) > last ? 0 : tarif, full = Math.floor(sell * rate), fee = cost && Math.floor(DLG.ptrNet(t) * rate);
      return {ym: t.date.slice(0, 7), ref: t.ref, party: partyOf(t), sell, cost, full, fee, diff: cost && full - fee};
    });
  },
  // Versi 6 hanya untuk data bertanda per rekening; selain itu tetap 5 supaya versi lama aplikasi masih bisa membukanya
  versi: s => s?.tx.some(t => t.clearedSide) || s?.trades?.some(t => t.cost) ? DATA_VERSION : 5,
  // Tanda Cocok transaksi `t` di rekening `acc`: 'c', 'l' (tanda lama mutasi, dulu satu untuk kedua rekening), atau ''. Satu-satunya pembaca
  reconSisi(t, acc) {
    if (t.type !== 'transfer') return t.cleared ? 'c' : '';
    return (t.cleared ? 'll' : t.clearedSide || '--')[t.accountId === acc ? 0 : 1].replace('-', '');
  },
  // Satu-satunya penulis; sisi rekening lain pada mutasi tidak berubah
  reconSetel(t, acc, v) {
    const sisi = [t.accountId, t.toAccountId].map(a => (a === acc ? v : DLG.reconSisi(t, a)) || '-').join('');
    delete t.cleared; delete t.clearedSide;
    if (t.type !== 'transfer') { if (v) t.cleared = true; } else if (sisi !== '--') t.clearedSide = sisi;
  },
  // Rekening tempat transaksi ini bertanda Cocok
  reconAkun: t => (t.type === 'transfer' ? [t.accountId, t.toAccountId] : [t.accountId]).filter(a => DLG.reconSisi(t, a)),
  // Jejak audit dan pemberitahuan (ikut toast berikutnya) untuk tanda yang gugur
  reconGugur(t, akun, sebab, lanjut) {
    if (!akun.length) return;
    log('ubah', 'rekonsiliasi', t.id, `Tanda Cocok gugur di ${akun.map(accName).join(' dan ')} karena ${sebab} · ${txSummary(t)}`);
    toast._plus = lanjut;
  },
  // Mengubah transaksi kas. Tanda Cocok gugur bila yang dibandingkan dengan rekening koran berubah; pada mutasi hanya di rekening yang berubah
  txUbah(t, data) {
    const beda = k => k in data && (data[k] || null) !== (t[k] || null), semua = ['type', 'date', 'amount'].some(beda) || (t.type !== 'transfer' && beda('toAccountId'));
    const gugur = DLG.reconAkun(t).filter(a => semua || beda(a === t.accountId ? 'accountId' : 'toAccountId'));
    gugur.forEach(a => DLG.reconSetel(t, a, ''));
    Object.assign(t, data);
    DLG.reconGugur(t, gugur, 'transaksi diubah', 'Tanda Cocok di Rekonsiliasi dilepas; cocokkan lagi dengan rekening koran.');
  },
  // Menghapus transaksi kas; tanda Cocok yang ikut hilang dicatat
  txHapus(kena) {
    state.tx.filter(kena).forEach(t => DLG.reconGugur(t, DLG.reconAkun(t), 'transaksi dihapus', 'Transaksi ini sudah bertanda Cocok; periksa lagi Rekonsiliasi.'));
    state.tx = state.tx.filter(t => !kena(t));
  },
  debtFields(d) {
    $('dParty').value = d.party || '';
    $('dRef').value = d.ref || '';
    $('dDate').value = d.date;
    $('dDue').value = d.due || '';
    $('dAmount').value = d.amount ? d.amount.toLocaleString('id-ID') : '';
    $('dDesc').value = d.desc || '';
    if (d.categoryId) $('dCat').value = d.categoryId;
  },
  debtHistory(pays, locked, fromTrade) {
    return frag(locked ? el('div', {class: 'notice'}, fromTrade ? 'Data ini dibuat otomatis dari menu Jual/Beli; ubah atau hapus dari sana.' : lockMsg()) : null, !editingDebt ? null : [el('h3', {style: 'font-size:13px;margin:0 0 6px'}, 'Riwayat pembayaran'), pays.length
      ? el('table', null, el('tbody', null, pays.map(t => el('tr', null, el('td', null, fmtDate(t.date)), el('td', null, t.ref), el('td', {class: 'num'}, rp(t.amount)),
          el('td', {class: 'num'}, el('button', {type: 'button', class: 'btn sm', 'data-act': 'editPayment', 'data-id': t.id}, 'Buka')))),
          el('tr', null, el('td', {colspan: 2}, el('b', null, 'Sisa')), el('td', {class: 'num'}, el('b', null, rp(Math.max(0, remainOf(editingDebt))))), el('td'))))
      : el('div', {class: 'muted'}, 'Belum ada pembayaran.')]);
  },
  debtButtons(locked) {
    $('btnSaveDebt').style.display = locked ? 'none' : '';
    $('btnDeleteDebt').style.display = editingDebt && !locked ? '' : 'none';
  },
};
function openDebt(id) {
  editingDebt = id ? state.debts.find(d => d.id === id) : null;
  const d = editingDebt || {kind: debtKind, date: today()};
  setDebtKind(d.kind);
  const pays = editingDebt ? debtTx(editingDebt).sort((a, b) => a.date.localeCompare(b.date)) : [];
  const fromTrade = !!editingDebt?.tradeId;
  const locked = editingDebt && (isLocked(editingDebt.date) || fromTrade);
  // Jenis tidak boleh diganti setelah ada pembayaran (arah transaksinya sudah tercatat)
  document.querySelectorAll('#debtKindSeg button').forEach(b => b.disabled = pays.length > 0 || locked);
  $('debtTitle').textContent = editingDebt ? 'Detail ' + KIND_LABEL[d.kind] : 'Piutang / Utang Baru';
  DLG.debtFields(d);
  $('debtForm').querySelectorAll('.form-grid input, .form-grid select, .form-grid textarea').forEach(x => x.disabled = locked);
  $('partyList').replaceChildren(...[...new Set(state.debts.map(x => x.party))].map(p => el('option', {value: p})));
  $('debtPayments').replaceChildren(DLG.debtHistory(pays, locked, fromTrade));
  DLG.debtButtons(locked);
  $('debtDialog').showModal();
}
$('btnAddDebt').onclick = () => openDebt();
$('btnCancelDebt').onclick = () => $('debtDialog').close();
// Pesan galat isian piutang/utang, atau '' bila sah (urutan pemeriksaan = urutan pesan yang tampil)
function debtFormError(amount, party, date) {
  if (editingDebt && (isLocked(editingDebt.date) || editingDebt.tradeId)) return lockMsg();
  const f = debtFieldError(amount, party, date);
  if (f) return f;
  if (editingDebt && amount < paidOf(editingDebt)) return 'Nilai lebih kecil dari yang sudah dibayar (' + rp(paidOf(editingDebt)) + ')';
  return '';
}
function debtFieldError(amount, party, date) {
  if (!party) return 'Isi nama pihak';
  if (!DATE_RE.test(date)) return 'Isi tanggal faktur';
  if (isLocked(date)) return lockMsg();
  if (amount <= 0) return 'Nilai harus lebih dari 0';
  if (!$('dCat').value) return 'Pilih kategori';
  if ($('dDue').value && $('dDue').value < date) return 'Jatuh tempo tidak boleh sebelum tanggal';
  return '';
}
$('debtForm').onsubmit = e => {
  const amount = parseNum($('dAmount').value), party = $('dParty').value.trim().slice(0, 120), date = $('dDate').value;
  const fail = msg => { e.preventDefault(); toast(msg); };
  const err = debtFormError(amount, party, date);
  if (err) return fail(err);
  const data = {kind: debtKind, party, ref: $('dRef').value.trim().slice(0, 40), date, due: $('dDue').value,
    amount, categoryId: $('dCat').value, desc: $('dDesc').value.trim().slice(0, 500)};
  if (editingDebt) {
    const before = debtSummary(editingDebt);
    Object.assign(editingDebt, data);
    debtTx(editingDebt).forEach(t => t.categoryId = data.categoryId);
    log('ubah', debtKind, editingDebt.id, `${before} ⇒ ${debtSummary(editingDebt)}`);
  } else {
    const d = {id: uid(), created: Date.now(), ...data};
    state.debts.push(d);
    log('tambah', debtKind, d.id, debtSummary(d));
  }
  save(); toast('Data tersimpan');
};
$('btnDeleteDebt').onclick = () => {
  if (!editingDebt || isLocked(editingDebt.date) || editingDebt.tradeId) return toast(lockMsg());
  const n = debtTx(editingDebt).length;
  if (n && debtTx(editingDebt).some(t => isLocked(t.date))) return toast('Ada pembayaran di periode yang sudah ditutup; data ini tidak bisa dihapus.');
  if (!confirm(n ? `Hapus data ini? ${n} transaksi pembayarannya tetap ada di daftar Transaksi, tetapi tidak lagi terhubung.` : 'Hapus data ini?')) return;
  const reason = askReason('menghapus ' + editingDebt.kind); if (!reason) return;
  log('hapus', editingDebt.kind, editingDebt.id, `${debtSummary(editingDebt)} · alasan: ${reason}`);
  state.tx.forEach(t => { if (t.debtId === editingDebt.id) delete t.debtId; });
  state.debts = state.debts.filter(d => d !== editingDebt);
  $('debtDialog').close(); save(); toast('Data dihapus (tercatat di jejak audit)');
};

let payingDebt = null;
function openPay(id) {
  if (!state.accounts.length) return toast('Tambahkan akun dulu di menu Atur');
  payingDebt = state.debts.find(d => d.id === id);
  if (!payingDebt) return;
  const r = remainOf(payingDebt);
  fillSelect($('pAcc'), state.accounts);
  $('payTitle').textContent = payingDebt.kind === 'piutang' ? 'Terima Pembayaran Piutang' : 'Bayar Utang';
  $('payInfo').replaceChildren(frag(payingDebt.party, payingDebt.ref ? ' · ' + payingDebt.ref : '', ' — sisa ', el('b', null, rp(r))));
  $('pAccLabel').textContent = payingDebt.kind === 'piutang' ? 'Masuk ke akun' : 'Dibayar dari akun';
  $('pDate').value = today();
  $('pAmount').value = r.toLocaleString('id-ID');
  $('pRef').value = nextRef(payingDebt.kind === 'piutang' ? 'in' : 'out', today());
  $('payDialog').showModal();
}
moneyInput($('pAmount'));
$('btnCancelPay').onclick = () => $('payDialog').close();
// Pesan galat isian pelunasan, atau '' bila sah
function payFormError(d, amount, date, ref) {
  if (!DATE_RE.test(date)) return 'Isi tanggal pembayaran';
  if (isLocked(date)) return lockMsg();
  if (date < d.date) return 'Tanggal pembayaran tidak boleh sebelum tanggal faktur';
  if (amount <= 0) return 'Jumlah harus lebih dari 0';
  if (amount > remainOf(d)) return 'Jumlah melebihi sisa ' + rp(remainOf(d));
  if (!ref) return 'No. bukti wajib diisi';
  if (state.tx.some(t => t.ref === ref)) return `No. bukti ${ref} sudah dipakai`;
  return '';
}
$('payForm').onsubmit = e => {
  const d = payingDebt, amount = parseNum($('pAmount').value), date = $('pDate').value, ref = $('pRef').value.trim().slice(0, 40);
  const fail = msg => { e.preventDefault(); toast(msg); };
  const err = payFormError(d, amount, date, ref);
  if (err) return fail(err);
  const t ={id: uid(), created: Date.now(), type: d.kind === 'piutang' ? 'in' : 'out', date, ref, amount,
    accountId: $('pAcc').value, categoryId: d.categoryId, toAccountId: null, debtId: d.id,
    desc: `${d.kind === 'piutang' ? 'Pelunasan piutang' : 'Pembayaran utang'} ${d.party}${d.ref ? ' (' + d.ref + ')' : ''}`.slice(0, 500)};
  state.tx.push(t);
  log('tambah', 'pelunasan', t.id, txSummary(t));
  save(); toast(remainOf(d) <= 0 ? 'Pembayaran tercatat — LUNAS' : 'Pembayaran tercatat');
};

/* ---------- Laporan ---------- */
function initReportDates() {
  const y = new Date().getFullYear();
  $('rFrom').value = `${y}-01-01`; $('rTo').value = `${y}-12-31`;
}
const basisNote = () => state.company.basis === 'kas'
  ? 'Basis kas: pendapatan dan beban diakui saat uang diterima/dibayar.'
  : 'Basis akrual (SAK EMKM): pendapatan diakui saat faktur piutang diterbitkan atau kas diterima, beban saat tagihan utang diterima atau kas dibayar.';

// Pembangun laporan DOM (pengganti templat HTML): tbody hanya dibuat bila ada baris, sama seperti hasil parser HTML
const thead = (...cols) => el('thead', null, el('tr', null, cols));
const th = (t, num) => el('th', num ? {class: 'num'} : null, t);
const tblC = (cls, ...rows) => { const t = tbl(null, ...rows); t.setAttribute('class', cls); return t; };
const tbl = (head, ...rows) => { const r = rows.flat(Infinity).filter(x => x != null && x !== false && x !== ''); return el('table', null, head, r.length ? el('tbody', null, r) : null); };
const pMuted = t => el('p', {class: 'muted', style: 'font-size:12px'}, t);
function kopEl(title, sub) {
  const c = state.company;
  const meta = [c.address, c.npwp && 'NPWP ' + c.npwp, c.nib && 'NIB ' + c.nib, c.phone, c.email].filter(Boolean).join(' · ');
  return [el('div', {class: 'kop'}, logoEl(48), el('div', null, el('div', {class: 'kop-name'}, c.name || 'Nama Perusahaan'), c.tagline ? el('div', {class: 'kop-meta'}, el('i', null, c.tagline)) : null, el('div', {class: 'kop-meta'}, meta))),
    el('h2', null, title), el('div', {class: 'sub'}, sub)];
}
function signEl() {
  const c = state.company, blank = '(....................................)';
  return el('div', {class: 'sign'},
    el('div', null, 'Dibuat oleh', el('div', {class: 'sp'}), el('b', null, c.preparedName ? c.preparedName.toUpperCase() : blank), el('div', null, c.preparedTitle)),
    el('div', null, 'Diperiksa oleh', el('div', {class: 'sp'}), el('b', null, c.checkedName ? c.checkedName.toUpperCase() : blank), el('div', null, c.checkedTitle)));
}
const footerEl = () => el('p', {class: 'muted', style: 'font-size:11px'}, `Dicetak ${new Date().toLocaleString('id-ID')} dari ${APP_SUB + ' ' + APP_NAME}. ${state.lockedUntil ? 'Data s.d. ' + fmtDate(state.lockedUntil) + ' telah ditutup (tutup buku).' : 'Periode belum ditutup; angka masih dapat berubah.'}`);
const sectRow = (t, span = 2) => el('tr', {class: 'sect'}, el('td', {colspan: span}, t));
const indentRows = list => list.length ? list.map(r => el('tr', null, el('td', {style: 'padding-left:24px'}, r.mk()), el('td', {class: 'num'}, rp(r.v)))) : [el('tr', null, el('td', {class: 'muted', style: 'padding-left:24px'}, '—'), el('td'))];
const boldRow = (t, v) => el('tr', null, el('td', null, el('b', null, t)), el('td', {class: 'num'}, el('b', null, v)));
const totalRow = (t, v, cls = 'num') => el('tr', {class: 'total'}, el('td', null, t), el('td', {class: cls}, v));
function lrTableEl(L) {
  return tbl(null, sectRow('Pendapatan'), indentRows(L.ins), boldRow('Total Pendapatan', rp(L.ti)),
    L.hpp ? [el('tr', null, el('td', {style: 'padding-left:24px'}, accEl(ACC_HPP)), el('td', {class: 'num'}, `(${rp(L.hpp)})`)), boldRow('Laba Kotor', rp(L.ti - L.hpp))] : null,
    sectRow('Beban'), indentRows(L.opex), boldRow('Total Beban', `(${rp(L.to - L.hpp)})`),
    totalRow(L.net >= 0 ? 'LABA BERSIH' : 'RUGI BERSIH', rp(L.net), 'num ' + (L.net >= 0 ? 'in' : 'out')));
}
function neracaTableEl(N) {
  const plain = (t, v) => el('tr', null, el('td', {style: 'padding-left:24px'}, t), el('td', {class: 'num'}, v));
  return [tbl(null, sectRow('ASET'), indentRows(N.aset), totalRow('TOTAL ASET', rp(N.ta)),
    sectRow('LIABILITAS'), indentRows(N.liab), boldRow('Total Liabilitas', rp(N.tl)),
    sectRow('EKUITAS'), indentRows(N.eq), plain('Saldo laba (rugi) tahun-tahun lalu', rp(N.prev)), plain('Laba (rugi) tahun berjalan', rp(N.cur)), boldRow('Total Ekuitas', rp(N.te)),
    totalRow('TOTAL LIABILITAS DAN EKUITAS', rp(N.tl + N.te))),
  el('p', {style: 'font-size:12px', class: N.diff ? 'out' : 'in'}, N.diff ? '⚠ Tidak seimbang, selisih ' + rp(N.diff) + '. Periksa kode akun kategori.' : '✓ Seimbang: total aset = total liabilitas dan ekuitas.')];
}
function notesEl(from, to, N, L) {
  const c = state.company, ent = ENTITY[c.entity] || ENTITY.ptp;
  const prive = state.tx.filter(t => inRange(t.date, from, to) && t.type === 'out' && /prive|penarikan pemilik/i.test(catName(t.categoryId))).reduce((s, t) => s + t.amount, 0);
  const debtsOpen = kind => state.debts.filter(d => d.kind === kind && d.date <= N.asOf && remainOf(d, N.asOf) > 0);
  const debtRows = kind => { const l = debtsOpen(kind); return tbl(null, l.length ? l.map(d => el('tr', null, el('td', {style: 'padding-left:24px'}, `${d.party ?? ''} · ${d.ref || '-'} · jatuh tempo ${d.due ? fmtDate(d.due) : '—'}`), el('td', {class: 'num'}, rp(remainOf(d, N.asOf))))) : el('tr', null, el('td', {class: 'muted', style: 'padding-left:24px'}, 'Nihil'), el('td'))); };
  const li = (judul, ...rest) => el('li', null, el('b', null, judul), ...rest);
  return [el('h3', null, 'Catatan atas Laporan Keuangan'), el('ol', {class: 'notes'},
    li('Umum.', ` ${c.name || 'Entitas'} adalah ${ent.label}${c.npwp ? ' dengan NPWP ' + c.npwp : ''}${c.nib ? ', NIB ' + c.nib : ''}${c.address ? ', beralamat di ' + c.address : ''}.`),
    li('Dasar penyusunan.', ` Laporan disusun berdasarkan Standar Akuntansi Keuangan Entitas Mikro, Kecil, dan Menengah (SAK EMKM) dengan asumsi kelangsungan usaha, dalam mata uang Rupiah, untuk periode ${from ? fmtDate(from) : 'awal pencatatan'} s.d. ${fmtDate(to)}. ${basisNote()}`),
    li('Kas dan setara kas', ` terdiri atas kas tunai dan saldo rekening bank: ${state.accounts.map(a => a.name + ' ' + rp(balance(a.id, N.asOf))).join('; ') || 'nihil'}.`),
    li('Piutang usaha', ` dicatat sebesar nilai faktur dikurangi pelunasan. Rincian per ${fmtDate(N.asOf)}:`, debtRows('piutang')),
    li('Utang usaha', ` dicatat sebesar nilai tagihan dikurangi pembayaran. Rincian per ${fmtDate(N.asOf)}:`, debtRows('utang')),
    state.items.some(i => i.kind === 'barang') ? li('Persediaan', ` dicatat sebesar biaya perolehan dengan metode rata-rata tertimbang (moving average). Nilai per ${fmtDate(N.asOf)}: ${rp(stockValue(N.asOf))}.`) : null,
    li('Aset tetap', ' dicatat sebesar biaya perolehan. Aset yang didaftarkan di menu ERP → Aset disusutkan otomatis dengan metode garis lurus.'),
    li('Perpajakan.', ` ${DLG.pphCatatan()} Beban PPh final periode ini termasuk dalam beban usaha.`),
    li('Pemisahan harta.', ` Penarikan untuk keperluan pribadi pemilik (prive) periode ini: ${rp(prive)}, dicatat sebagai pengurang ekuitas, bukan beban usaha.`),
    li('Laba (rugi)', ` periode ini ${rp(L.net)}.`))];
}

// Setoran PPh final untuk suatu masa = transaksi kategori kode 5-501 yang dibayar pada bulan berikutnya
function pphPaidFor(ym) {
  const next = addMonths(ym, 1), ids = new Set(state.categories.filter(c => c.code === '5-501').map(c => c.id));
  return state.tx.reduce((s, t) => t.type === 'out' && ids.has(t.categoryId) && t.date.startsWith(next) ? s + t.amount : s, 0);
}

// Laporan inti: satu fungsi per jenis (isi sama dengan cabang if/else sebelumnya)
Object.assign(DLG, {
  noAccount: Symbol('tanpa-akun'),
  reportWraps(type) {
    $('rAccWrap').style.display = type === 'bk' ? '' : 'none';
    $('rFromWrap').style.display = ['umur', 'neraca', 'ns', 'stok', 'sdm'].includes(type) ? 'none' : '';
  },
  reportPeriod: (from, to) => `Periode ${from ? fmtDate(from) : 'awal'} s.d. ${to ? fmtDate(to) : 'sekarang'}`,
  dayBefore: from => (from ? new Date(new Date(from).getTime() - 864e5).toISOString().slice(0, 10) : null),
  extraReport: (type, from, to, period) => bizReport(type, from, to, period) || erpReport(type, from, to, period) || moreReport(type, from, to, period) || null,
  // Syarat masa PPh final menurut bentuk usaha, untuk menu Atur dan Rekap PPh
  pphMasa(ent, last) {
    if (!ent.years) return `PPh final 0,5% tanpa batas jumlah tahun, selama peredaran bruto setahun tidak melebihi Rp4,8 miliar (digabung dengan usaha ${ent.badan ? 'pendiri, suami/istrinya,' : 'suami/istri'} dan perseroan perorangan mereka) menurut PP 20/2026`;
    if (ent === ENTITY.kop) return `PPh final 0,5% ${last ? `sampai tahun pajak ${last}` : 'selama 4 tahun pajak sejak terdaftar'}, untuk peredaran bruto ≤ Rp4,8 miliar setahun; koperasi yang terdaftar sebelum 22 April 2026 dan masa lamanya habis 2024–2029 memakainya sampai 2029 (PP 20/2026)`;
    if (last && last < +state.company.taxYear) return 'tidak memakai PPh final 0,5% karena terdaftar sejak 22 April 2026 (PP 20/2026)';
    return `PPh final 0,5% selama ${ent.years} tahun pajak${last ? `, yaitu ${last - ent.years + 1}–${last}` : ' sejak terdaftar'}, untuk peredaran bruto ≤ Rp4,8 miliar setahun; yang terdaftar sejak 22 April 2026 tidak memakainya (PP 20/2026). Koperasi: pilih Koperasi di Bentuk usaha`;
  },
  // Kalimat perpajakan di Catatan atas Laporan Keuangan
  pphCatatan() {
    const c = state.company, {last} = pphEligibility(), tarif = String(c.pphRate).replace('.', ',');
    if (last && last < +c.taxYear) return 'Entitas tidak memakai PPh final 0,5% (PP 20/2026).';
    return last ? `Entitas memakai PPh final ${tarif}% atas peredaran bruto (PP 55/2022) sampai tahun pajak ${last}.` : `Tarif PPh final yang dipakai ${tarif}% atas peredaran bruto (PP 55/2022).`;
  },
  pphMonth(ym, rate, last, ids) {
    const bruto = lrData(ym + '-01', lastDayOf(ym)).ti;
    const pph = last && +ym.slice(0, 4) > last ? 0 : Math.floor(bruto * rate);
    const due = `${addMonths(ym, 1)}-15`;
    const pays = state.tx.filter(t => t.type === 'out' && ids.has(t.categoryId) && t.date.startsWith(addMonths(ym, 1)));
    const paid = pays.reduce((s, t) => s + t.amount, 0);
    const st = !pph ? ['Nihil', ''] : paid >= pph ? ['Lunas', 'in'] : due < today() ? ['Kurang setor', 'out'] : ['Belum jatuh tempo', 'warn'];
    return {ym, bruto, pph, due, paid, st, refs: pays.map(t => t.ref).join(', ')};
  },
});
const CORE_REPORTS = {
  lr({from, to, period}) {
    return [kopEl('Laporan Laba Rugi', period), lrTableEl(lrData(from, to)), pMuted(`${basisNote()} Kategori tanpa centang L/R (modal, pinjaman, pembelian aset, prive) tidak dimasukkan.`), signEl()];
  },
  neraca({to}) {
    const N = neracaData(to);
    return [kopEl('Laporan Posisi Keuangan (Neraca)', 'Per ' + fmtDate(N.asOf)), neracaTableEl(N), signEl()];
  },
  tahunan({from, to, period}) {
    const N = neracaData(to), L = lrData(from, to);
    return [kopEl('Laporan Keuangan', period), el('h3', null, '1. Laporan Posisi Keuangan per ' + fmtDate(N.asOf)), neracaTableEl(N),
      el('h3', null, '2. Laporan Laba Rugi'), lrTableEl(L), notesEl(from || '', N.asOf, N, L),
      pMuted(`${state.company.entity === 'ptp' ? 'PT Perorangan wajib menyampaikan laporan keuangan tahunan kepada Menteri Hukum melalui AHU Online paling lambat 6 bulan setelah akhir periode akuntansi (PP 8/2021). ' : ''}Laporan ini juga dapat dilampirkan pada SPT Tahunan PPh.`), signEl()];
  },
  jurnal({from, to, period}) {
    const list = M().journal.filter(e => e.date ? inRange(e.date, from, to) : !from);
    let td_ = 0;
    const rows = document.createDocumentFragment(); // hingga 6.000 baris: dirakit di luar dokumen
    // Prototipe baris jurnal: sel akun sudah berisi <span class="code">; tiap baris dikloning lalu diisi teks
    const pDr = el('tr', null, el('td', {style: 'white-space:nowrap'}), el('td'), el('td', null, el('span', {class: 'code'})), el('td'), el('td', {class: 'num'}), el('td'));
    const pCr = el('tr', null, el('td'), el('td'), el('td', {style: 'padding-left:28px'}, el('span', {class: 'code'})), el('td'), el('td'), el('td', {class: 'num'}));
    const isi = (td, v) => { if (v != null && v !== '') td.textContent = String(v); };
    const akun = (td, a) => { if (a.code != null && a.code !== '') td.firstChild.textContent = String(a.code); if (a.name != null && a.name !== '') td.appendChild(document.createTextNode(String(a.name))); };
    for (const e of list.slice(0, 3000)) {
      td_ += e.amt;
      const d = pDr.cloneNode(true), c = d.children; isi(c[0], fmtDate(e.date)); isi(c[1], e.ref); akun(c[2], e.dr); isi(c[3], e.desc); isi(c[4], rp(e.amt));
      const k = pCr.cloneNode(true); akun(k.children[2], e.cr); isi(k.children[5], rp(e.amt));
      rows.append(d, k);
    }
    return [kopEl('Jurnal Umum', period), tbl(thead(th('Tanggal'), th('No. Bukti'), th('Akun'), th('Keterangan'), th('Debit', 1), th('Kredit', 1)), [...rows.childNodes],
      el('tr', {class: 'total'}, el('td', {colspan: 4}, 'Total'), el('td', {class: 'num'}, rp(td_)), el('td', {class: 'num'}, rp(td_)))),
      list.length > 3000 ? el('p', {class: 'muted'}, 'Ditampilkan 3.000 jurnal pertama; persempit periode atau ekspor CSV.') : null,
      pMuted('Jurnal disusun otomatis dari transaksi kas, faktur piutang/utang, dan pelunasannya (pencatatan berpasangan).'), signEl()];
  },
  ns({to}) {
    const asOf = to || today(), m = new Map();
    for (const e of M().journal) {
      if (e.date && e.date > asOf) continue;
      for (const [acc, dr] of [[e.dr, true], [e.cr, false]]) {
        const r = m.get(accKey(acc)) || {acc, d: 0, k: 0};
        if (dr) r.d += e.amt; else r.k += e.amt;
        m.set(accKey(acc), r);
      }
    }
    const rows = [...m.values()].sort((a, b) => accKey(a.acc).localeCompare(accKey(b.acc)));
    let sd = 0, sk = 0;
    const row = rowMaker(null, {class: 'num'}, {class: 'num'}, {class: 'num'}, {class: 'num'});
    const body = rows.map(r => { const s = r.d - r.k; if (s > 0) sd += s; else sk -= s; return row(accEl(r.acc), rp(r.d), rp(r.k), s > 0 ? rp(s) : '', s < 0 ? rp(-s) : ''); });
    return [kopEl('Neraca Saldo', 'Per ' + fmtDate(asOf)), tbl(thead(th('Akun'), th('Mutasi debit', 1), th('Mutasi kredit', 1), th('Saldo debit', 1), th('Saldo kredit', 1)), body,
      el('tr', {class: 'total'}, el('td', {colspan: 3}, 'Total'), el('td', {class: 'num'}, rp(sd)), el('td', {class: 'num'}, rp(sk)))),
      el('p', {style: 'font-size:12px', class: sd === sk ? 'in' : 'out'}, sd === sk ? '✓ Total saldo debit = total saldo kredit.' : '⚠ Tidak seimbang.'), signEl()];
  },
  ak({period, dayBefore, inRangeTx}) {
    const rows = state.accounts.map(a => {
      const open = dayBefore ? balance(a.id, dayBefore) : a.opening;
      let inn = 0, out = 0;
      inRangeTx.forEach(t => { const e = effect(t, a.id); if (e > 0) inn += e; else out -= e; });
      return {a, open, inn, out, close: open + inn - out};
    });
    const tot = k => rows.reduce((s, r) => s + r[k], 0);
    return [kopEl('Laporan Arus Kas per Akun', period), tbl(thead(th('Akun'), th('Saldo Awal', 1), th('Masuk', 1), th('Keluar', 1), th('Saldo Akhir', 1)),
      rows.map(r => el('tr', null, el('td', null, accLabelEl(r.a)), el('td', {class: 'num'}, rp(r.open)), el('td', {class: 'num in'}, rp(r.inn)), el('td', {class: 'num out'}, rp(r.out)), el('td', {class: 'num'}, rp(r.close)))),
      el('tr', {class: 'total'}, el('td', null, 'Total'), el('td', {class: 'num'}, rp(tot('open'))), el('td', {class: 'num'}, rp(tot('inn'))), el('td', {class: 'num'}, rp(tot('out'))), el('td', {class: 'num'}, rp(tot('close'))))),
      pMuted('Mutasi antarakun tercatat masuk/keluar di masing-masing akun, sehingga totalnya saling meniadakan. Cocokkan saldo akhir dengan rekening koran setiap akhir bulan.'), signEl()];
  },
  bk({period, dayBefore, inRangeTx}) {
    const accId = $('rAcc').value, a = state.accounts.find(x => x.id === accId);
    if (!a) return DLG.noAccount;
    let run = dayBefore ? balance(accId, dayBefore) : a.opening;
    const list = inRangeTx.filter(t => effect(t, accId) !== 0).sort((x, y) => cmpText(x.date, y.date) || x.created - y.created);
    const first = el('tr', {class: 'sect'}, el('td', {colspan: 6}, 'Saldo awal'), el('td', {class: 'num'}, rp(run)));
    const row = rowMaker({style: 'white-space:nowrap'}, null, null, null, {class: 'num'}, {class: 'num'}, {class: 'num'});
    const body = list.map(t => { const e = effect(t, accId); run += e;
      const ket = t.desc || (t.type === 'transfer' ? `Mutasi ${accName(t.accountId)} → ${accName(t.toAccountId)}` : catName(t.categoryId));
      return row(fmtDate(t.date), t.ref, ket, catOf(t.categoryId)?.code || '', e > 0 ? rp(e) : '', e < 0 ? rp(-e) : '', rp(run)); });
    return [kopEl('Buku Kas & Bank — ' + (a.code ? a.code + ' ' : '') + a.name, period), tbl(thead(th('Tanggal'), th('No. Bukti'), th('Uraian'), th('Kode'), th('Masuk', 1), th('Keluar', 1), th('Saldo', 1)), first, body,
      el('tr', {class: 'total'}, el('td', {colspan: 6}, 'Saldo akhir'), el('td', {class: 'num'}, rp(run)))), signEl()];
  },
  umur({to}) {
    const asOf = to || today();
    const buckets = ['Belum jatuh tempo', '1–30 hari', '31–60 hari', '61–90 hari', '> 90 hari'];
    const bucketOf = d => {
      if (!d.due || d.due >= asOf) return 0;
      const n = daysBetween(d.due, asOf);
      return n <= 30 ? 1 : n <= 60 ? 2 : n <= 90 ? 3 : 4;
    };
    const total = v => v.reduce((a, b) => a + b, 0);
    const section = kind => {
      const rows = new Map();
      state.debts.filter(d => d.kind === kind && d.date <= asOf).forEach(d => {
        const r = remainOf(d, asOf);
        if (r <= 0) return;
        if (!rows.has(d.party)) rows.set(d.party, buckets.map(() => 0));
        rows.get(d.party)[bucketOf(d)] += r;
      });
      const parties = [...rows.entries()].sort((a, b) => a[0].localeCompare(b[0]));
      const tot = buckets.map((_, i) => parties.reduce((s, [, v]) => s + v[i], 0));
      return [sectRow(KIND_LABEL[kind], 7),
        parties.length ? parties.map(([p, v]) => el('tr', null, el('td', {style: 'padding-left:24px'}, p), v.map(x => el('td', {class: 'num'}, x ? rp(x) : '—')), el('td', {class: 'num'}, rp(total(v)))))
          : el('tr', null, el('td', {colspan: 7, class: 'muted', style: 'padding-left:24px'}, 'Tidak ada saldo')),
        el('tr', {class: 'total'}, el('td', null, `Total ${KIND_LABEL[kind]}`), tot.map(x => el('td', {class: 'num'}, rp(x))), el('td', {class: 'num'}, rp(total(tot))))];
    };
    return [kopEl('Umur Piutang & Utang', 'Per ' + fmtDate(asOf)), tbl(thead(th('Pihak'), buckets.map(b => th(b, 1)), th('Total', 1)), section('piutang'), section('utang')),
      pMuted('Umur dihitung dari jatuh tempo sampai tanggal "Sampai". Tagihan tanpa jatuh tempo dianggap belum jatuh tempo.'), signEl()];
  },
  pph({from, to, period, inRangeTx}) {
    const c = state.company, rate = (+c.pphRate || 0) / 100, {ent, last} = pphEligibility();
    const start = (from || inRangeTx.map(t => t.date).sort()[0] || today()).slice(0, 7), end = (to || today()).slice(0, 7);
    const ids = new Set(state.categories.filter(x => x.code === '5-501').map(x => x.id));
    const rows = [];
    for (let ym = start; ym <= end && rows.length < 120; ym = addMonths(ym, 1)) rows.push(DLG.pphMonth(ym, rate, last, ids));
    const sumK = k => rows.reduce((s, r) => s + r[k], 0);
    return [kopEl(`Rekap PPh Final ${String(c.pphRate).replace('.', ',')}% (PP 55/2022)`, period),
      tbl(thead(th('Masa'), th('Peredaran bruto', 1), th('PPh terutang', 1), th('Jatuh tempo'), th('Disetor', 1), th('No. bukti / NTPN'), th('Status')),
        rows.map(r => el('tr', null, el('td', null, `${MONTHS_FULL[+r.ym.slice(5) - 1]} ${r.ym.slice(0, 4)}`), el('td', {class: 'num'}, rp(r.bruto)), el('td', {class: 'num'}, rp(r.pph)),
          el('td', {style: 'white-space:nowrap'}, fmtDate(r.due)), el('td', {class: 'num'}, rp(r.paid)), el('td', null, r.refs), el('td', null, el('span', {class: 'badge ' + r.st[1]}, r.st[0])))),
        el('tr', {class: 'total'}, el('td', null, 'Total'), el('td', {class: 'num'}, rp(sumK('bruto'))), el('td', {class: 'num'}, rp(sumK('pph'))), el('td'), el('td', {class: 'num'}, rp(sumK('paid'))), el('td'), el('td'))),
      pMuted(`Peredaran bruto mengikuti ${state.company.basis === 'kas' ? 'penerimaan kas' : 'pendapatan akrual'} dari kategori pendapatan (usaha perantara cukup mencatat komisinya). Setor paling lambat tanggal 15 bulan berikutnya lewat kode billing Coretax (KAP-KJS 411128-420); setoran dengan NTPN dianggap telah melaporkan SPT Masa. Isi No. bukti transaksi setoran dengan NTPN agar mudah ditelusuri. ${ent.label}: ${DLG.pphMasa(ent, last)}${ent.badan ? '; badan tidak mendapat pengurangan Rp500 juta' : '; orang pribadi bebas PPh atas peredaran bruto s.d. Rp500 juta setahun (hitung manual)'}.`), signEl()];
  },
  audit({from, to, period}) {
    const list = state.audit.filter(a => inRange(a.ts.slice(0, 10), from, to)).slice().reverse();
    return [kopEl('Jejak Audit', period), tbl(thead(th('Waktu'), th('Pengguna/perangkat'), th('Aksi'), th('Data'), th('Rincian')),
      list.length ? list.slice(0, 3000).map(a => el('tr', null, el('td', {style: 'white-space:nowrap'}, new Date(a.ts).toLocaleString('id-ID')), el('td', null, a.by), el('td', null, el('span', {class: 'badge ' + (a.act === 'hapus' ? 'out' : a.act === 'tambah' ? 'in' : 'warn')}, a.act)), el('td', null, a.ent), el('td', null, a.info)))
        : el('tr', null, el('td', {colspan: 5, class: 'muted'}, 'Belum ada catatan pada periode ini.'))),
      pMuted('Jejak audit mencatat setiap penambahan, perubahan, dan penghapusan data beserta alasannya. Catatan ini tidak dapat diubah dari aplikasi.')];
  },
};
function renderReport() {
  fillSelect($('rAcc'), state.accounts);
  const type = $('rType').value, from = cleanDate($('rFrom').value), to = cleanDate($('rTo').value);
  DLG.reportWraps(type);
  const period = DLG.reportPeriod(from, to), dayBefore = DLG.dayBefore(from);
  const inRangeTx = state.tx.filter(t => inRange(t.date, from, to));
  const make = Object.hasOwn(CORE_REPORTS, type) ? CORE_REPORTS[type] : null;
  let doc = make ? make({from, to, period, dayBefore, inRangeTx}) : null;
  if (doc === DLG.noAccount) { $('reportOut').replaceChildren(el('div', {class: 'empty'}, 'Belum ada akun.')); return; }
  doc ||= DLG.extraReport(type, from, to, period);
  $('reportOut').replaceChildren(frag(doc, type !== 'audit' ? footerEl() : null));
}
['rType', 'rFrom', 'rTo', 'rAcc'].forEach(id => $(id).oninput = renderReport);
$('rType').addEventListener('input', () => rememberView());
$('rType').addEventListener('change', () => { if (['umur', 'neraca', 'ns', 'stok', 'sdm'].includes($('rType').value) && $('rTo').value > today()) { $('rTo').value = today(); renderReport(); } });
// Ekspor tabel laporan yang sedang tampil ke CSV (Excel)
function reportCsv() {
  const rows = [];
  $('reportOut').querySelectorAll('h2, h3, table').forEach(el => {
    if (el.tagName !== 'TABLE') { rows.push([el.textContent.trim()]); return; }
    el.querySelectorAll(':scope > thead > tr, :scope > tbody > tr, :scope > tr').forEach(tr =>
      rows.push([...tr.children].map(td => { const s = td.textContent.trim(), n = /^−?Rp [\d.]+$/.test(s) ? parseNum(s) * (s.startsWith('−') ? -1 : 1) : null; return n ?? s; })));
    rows.push([]);
  });
  download(toCsv(rows), `laporan-${$('rType').value}-${today()}.csv`, 'text/csv');
}

/* ---------- Pengaturan ---------- */
const PROFILE_FIELDS = {pName: 'name', pTagline: 'tagline', pBiz: 'bizLines', pAddress: 'address', pNpwp: 'npwp', pNib: 'nib', pPhone: 'phone',
  pEmail: 'email', pPrepName: 'preparedName', pPrepTitle: 'preparedTitle', pCheckName: 'checkedName', pCheckTitle: 'checkedTitle',
  pPph: 'pphRate', pEntity: 'entity', pTaxYear: 'taxYear', pBasis: 'basis', pBank: 'bankInfo', pInvNote: 'invoiceNote', pNitku: 'nitku'};
function renderHeader() {
  const c = state.company;
  $('companyName').textContent = displayName();
  $('companyTagline').textContent = c.tagline;
  document.title = (c.name || APP_NAME) + ' · ' + APP_SUB;
  $('brandLogo').replaceChildren(logoEl(38));
}
function renderSettings() {
  const c = state.company;
  $('logoPreview').replaceChildren(logoEl(64));
  $('btnLogoRemove').style.display = c.logo ? '' : 'none';
  // TTD & stempel tidak ditampilkan di layar (hanya status); gambarnya hanya muncul di cetak invoice yang dicentang
  $('signStatus').textContent = `Tanda tangan: ${c.signImg ? 'terpasang' : 'belum ada'} · Stempel: ${c.stampImg ? 'terpasang' : 'belum ada'}`;
  $('btnSignRemove').style.display = c.signImg ? '' : 'none';
  $('btnStampRemove').style.display = c.stampImg ? '' : 'none';
  Object.entries(PROFILE_FIELDS).forEach(([id, k]) => {
    if (document.activeElement !== $(id)) $(id).value = k === 'pphRate' ? String(c[k]).replace('.', ',') : c[k] ?? '';
  });
  const {ent, last} = pphEligibility();
  $('taxInfo').textContent = `${ent.label}: ${DLG.pphMasa(ent, last)}.`;
  const ubahHapus = (edit, del, id) => el('td', {class: 'num', style: 'white-space:nowrap'}, el('button', {class: 'btn sm', 'data-act': edit, 'data-id': id}, 'Ubah'), ' ', el('button', {class: 'btn sm danger', 'data-act': del, 'data-id': id}, 'Hapus'));
  $('accList').replaceChildren(...state.accounts.map(a => el('tr', null, el('td', null, a.code), el('td', null, a.name), el('td', {class: 'num'}, rp(a.opening)), ubahHapus('editAcc', 'delAcc', a.id))));
  $('catList').replaceChildren(...state.categories.map(c => el('tr', null, el('td', null, c.code), el('td', null, c.name), el('td', null, el('span', {class: 'badge ' + (c.type === 'out' ? 'out' : 'in')}, TYPE_LABEL[c.type])),
    el('td', null, el('input', {type: 'checkbox', checked: c.lr !== false, 'data-act': 'toggleLR', 'data-id': c.id, title: 'Dihitung di Laba Rugi'})), ubahHapus('editCat', 'delCat', c.id))));
  $('lockStatus').replaceChildren(state.lockedUntil
    ? el('div', {class: 'notice ok'}, 'Buku ditutup s.d. ', el('b', null, fmtDate(state.lockedUntil)), '. Transaksi, faktur, dan pelunasan bertanggal sampai hari itu tidak bisa diubah atau dihapus.')
    : el('div', {class: 'notice'}, 'Belum ada periode yang ditutup.'));
  if (document.activeElement !== $('lockDate')) $('lockDate').value = state.lockedUntil || lastDayOf(addMonths(today().slice(0, 7), -1));
  $('auditCount').textContent = `${state.audit.length.toLocaleString('id-ID')} catatan di jejak audit.`;
  $('v5Box').replaceChildren(...(REMOTE.v5().length ? [el('div', {class: 'notice'}, 'Cadangan otomatis sebelum data memakai format baru (bisa dibuka lewat Pulihkan): ',
    el('button', {class: 'btn sm', 'data-act': 'dlV5'}, 'Unduh cadangan'), ' ', el('button', {class: 'btn sm danger', 'data-act': 'delV5'}, 'Hapus cadangan'))] : []));
  renderSecurity();
  renderAccount();
}
// Kotak akun saat tidak ada akun server yang aktif (server mati, offline, atau tanpa akun); null = ada akun aktif
function accountNotice() {
  if (!Cloud?.enabled()) return [el('div', {class: 'muted'}, 'Penyimpanan server belum diaktifkan (konfigurasi Firebase di ', el('code', null, 'firebase-config.js'), ' masih kosong). Data hanya tersimpan di perangkat ini; pindahkan antar perangkat dengan Backup & Pulihkan.')];
  if (offlineAccount) return [el('div', {class: 'notice'}, 'Offline: memakai salinan data akun di perangkat ini. Perubahan akan tersimpan ke server setelah aplikasi dibuka kembali saat online.')];
  if (!cloudUser) return [el('div', {class: 'notice'}, 'Anda memakai aplikasi ', el('b', null, 'tanpa akun'), '; data hanya ada di perangkat ini. Saat masuk ke akun, semua data ini otomatis tersimpan dan tersinkron ke akun tersebut.'),
    el('button', {class: 'btn primary', 'data-act': 'goLogin'}, 'Masuk / Daftar akun')];
  return null;
}
function renderAccount() {
  const box = $('accountBox'), notice = accountNotice();
  if (notice) { box.replaceChildren(...notice); return; }
  const conflicts = conflictKeys();
  box.replaceChildren(frag(el('div', null, 'Masuk sebagai ', el('b', null, '@' + (cloudInfo.username || '—'))),
    el('div', {class: 'muted', style: 'font-size:12px'}, cloudInfo.google ? 'Akun Google · ' + (cloudInfo.email || '') : 'Akun username & kata sandi'),
    el('div', {class: 'muted', id: 'syncStatus', style: 'margin:8px 0'}, syncMsg),
    el('div', {class: 'muted', style: 'font-size:12px;margin-bottom:8px'}, 'Akun keluar otomatis setelah 1 jam tidak dipakai.'),
    el('div', {class: 'muted', style: 'font-size:12px;margin-bottom:10px'}, vault
      ? 'Data dienkripsi di perangkat sebelum dikirim, sehingga server pun tidak bisa membacanya.'
      : 'Tips: pasang kata sandi di kartu Keamanan agar data dienkripsi sebelum dikirim ke server.'),
    REMOTE.held === 'refused' ? el('div', {class: 'notice'}, REMOTE.refused()) : REMOTE.held && el('div', {class: 'notice'}, 'Unduh backup atau salinan di bawah, hapus salinan lama, lalu tekan Sinkron sekarang. Atau ', el('button', {class: 'btn sm', 'data-act': 'useServer'}, 'Pakai data server')),
    conflicts.length ? el('div', {class: 'notice'}, 'Salinan dari konflik sinkron (data perangkat ini yang tidak terkirim; bisa dibuka lewat Pulihkan): ', conflicts.flatMap((k, i) => [i ? ' ' : '', DLG.copyBtn(k.split('-konflik-')[1])]), ' ', el('button', {class: 'btn sm danger', 'data-act': 'clearConflicts'}, 'Hapus salinan')) : null,
    !company && DLG.devBox(),
    el('details', {class: 'team-adv', style: 'margin:6px 0 12px'},
      el('summary', {class: 'muted', style: 'cursor:pointer'}, 'Lanjutan: perusahaan bersama & anggota tim' + (company ? ' · aktif' : ' · tidak dipakai')),
      el('p', {class: 'muted', style: 'font-size:12px;margin:8px 0'}, 'PT GM Musara Jaya dijalankan satu pemilik, dibantu tim AI di komputer. Bagian ini hanya perlu dibuka bila suatu saat ada karyawan atau CEO yang ikut memakai aplikasi dengan akunnya sendiri.'),
      companyBoxEl()),
    el('div', {style: 'display:flex;gap:8px;flex-wrap:wrap'}, el('button', {class: 'btn', 'data-act': 'syncNow'}, 'Sinkron sekarang'), el('button', {class: 'btn', 'data-act': 'logout'}, 'Keluar'), el('button', {class: 'btn danger', 'data-act': 'deleteAccount'}, 'Hapus akun & data server'))));
}
// Nilai isian profil yang disimpan: tarif PPh 0-100 (koma = desimal), tahun/entitas/basis divalidasi, teks lain dibatasi 300 karakter
function pphRateInput(v) { const r = parseFloat(v.replace(',', '.')); return Number.isFinite(r) && r >= 0 && r <= 100 ? r : PROFILE.pphRate; }
function profileInput(k, v) {
  if (k === 'pphRate') return pphRateInput(v);
  if (k === 'taxYear') return /^(19|20)\d{2}$/.test(v) ? v : '';
  if (k === 'entity') return Object.hasOwn(ENTITY, v) ? v : PROFILE.entity;
  if (k === 'basis') return v === 'kas' ? 'kas' : 'akrual';
  return v.slice(0, 300);
}
$('btnSaveCompany').onclick = () => {
  const before = JSON.stringify({...state.company, logo: undefined});
  Object.entries(PROFILE_FIELDS).forEach(([id, k]) => { state.company[k] = profileInput(k, $(id).value.trim()); });
  if (before !== JSON.stringify({...state.company, logo: undefined})) log('ubah', 'profil', '', 'Profil/pengaturan pajak diperbarui');
  save(); toast('Profil disimpan');
};
// Logo digambar ulang lewat canvas: diperkecil ke maks. 256 px dan dibersihkan dari metadata/isi tersembunyi
$('logoFile').onchange = e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  if (!/^image\/(png|jpeg|webp)$/.test(f.type)) return toast('Gunakan gambar PNG, JPG, atau WebP');
  if (f.size > 5 * 1024 * 1024) return toast('Ukuran logo maksimal 5 MB');
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, LOGO_MAX_PX / Math.max(img.width, img.height));
      const cv = document.createElement('canvas');
      cv.width = Math.max(1, Math.round(img.width * scale)); cv.height = Math.max(1, Math.round(img.height * scale));
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      const url = cv.toDataURL('image/png');
      if (!LOGO_RE.test(url) || url.length >= 400000) return toast('Logo tidak bisa dipakai');
      state.company.logo = url; save(); toast('Logo disimpan');
    };
    img.onerror = () => toast('File gambar tidak valid');
    img.src = reader.result;
  };
  reader.readAsDataURL(f);
};
$('btnLogoRemove').onclick = () => { state.company.logo = ''; save(); toast('Logo dihapus'); };
// Tanda tangan & stempel invoice: digambar ulang lewat canvas (maks. 480 px, metadata/isi tersembunyi hilang), selalu PNG
// berlatar transparan; bila terlalu besar diperkecil bertahap (stempel dicetak opak di atas TTD, jadi latar putih tidak boleh).
Object.assign(DLG, {
  signUrl(img) {
    for (const px of [SIGN_MAX_PX, 400, 320, 240]) {
      const scale = Math.min(1, px / Math.max(img.width, img.height)), cv = document.createElement('canvas');
      cv.width = Math.max(1, Math.round(img.width * scale)); cv.height = Math.max(1, Math.round(img.height * scale));
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      const png = cv.toDataURL('image/png');
      if (LOGO_RE.test(png) && png.length <= SIGN_MAX_LEN) return png;
    }
    return '';
  },
  signUpload(key, label, e) {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    if (!/^image\/(png|jpeg|webp)$/.test(f.type)) return toast('Gunakan gambar PNG, JPG, atau WebP');
    if (f.size > 5 * 1024 * 1024) return toast('Ukuran gambar maksimal 5 MB');
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => { const url = DLG.signUrl(img); if (!url) return toast(label + ' tidak bisa dipakai (terlalu besar)'); state.company[key] = url; log('ubah', 'profil', '', label + ' invoice diperbarui'); save(); toast(label + ' disimpan'); };
      img.onerror = () => toast('File gambar tidak valid');
      img.src = reader.result;
    };
    reader.readAsDataURL(f);
  },
  signRemove(key, label) { state.company[key] = ''; log('ubah', 'profil', '', label + ' invoice dihapus'); save(); toast(label + ' dihapus'); },
});
$('signFile').onchange = e => DLG.signUpload('signImg', 'Tanda tangan', e);
$('stampFile').onchange = e => DLG.signUpload('stampImg', 'Stempel', e);
$('btnSignRemove').onclick = () => DLG.signRemove('signImg', 'Tanda tangan');
$('btnStampRemove').onclick = () => DLG.signRemove('stampImg', 'Stempel');
moneyInput($('newAccOpen'));
$('btnAddAcc').onclick = () => {
  const name = $('newAccName').value.trim().slice(0, 120); if (!name) return toast('Isi nama akun');
  const opening = parseNum($('newAccOpen').value);
  if (opening && state.lockedUntil) return toast('Saldo awal tidak bisa diisi setelah tutup buku; catat sebagai transaksi setoran.');
  const a = {id: uid(), code: $('newAccCode').value.trim().slice(0, 20), name, opening};
  state.accounts.push(a);
  log('tambah', 'akun', a.id, `${a.code} ${a.name} · saldo awal ${rp(a.opening)}`);
  $('newAccCode').value = $('newAccName').value = $('newAccOpen').value = ''; save();
};
$('btnAddCat').onclick = () => {
  const name = $('newCatName').value.trim().slice(0, 120); if (!name) return toast('Isi nama kategori');
  const c = {id: uid(), code: $('newCatCode').value.trim().slice(0, 20), name, type: $('newCatType').value === 'out' ? 'out' : 'in', lr: true};
  state.categories.push(c);
  log('tambah', 'kategori', c.id, `${c.code} ${c.name}`);
  $('newCatCode').value = $('newCatName').value = ''; save();
};
/* ---------- Bagan akun GMJ (dokumen B6 Pembukuan) ----------
   Aman untuk data yang sudah ada: hanya MENAMBAH yang belum ada, dan MENGGANTI NAMA hanya akun/kategori yang belum
   pernah dipakai. Yang sudah dipakai transaksi tidak diubah, dilaporkan sebagai bentrok. Nomor rekening tidak disimpan di kode. */
const GMJ_ACCOUNTS = [['1-101', 'Kas kecil'], ['1-102', 'Bank Mandiri'], ['1-103', 'Bank OCBC']];
const GMJ_CATS = [
  ['4-101', 'Pendapatan jasa perjalanan', 'in', true], ['4-102', 'Penjualan komputer dan ATK', 'in', true],
  ['4-103', 'Pendapatan sewa peralatan', 'in', true], ['4-104', 'Pendapatan intermediasi', 'in', true],
  ['3-101', 'Setoran modal', 'in', false], [TITIPAN.code, TITIPAN.in, 'in', false],
  ['5-201', 'Beban gaji dan BPJS', 'out', true],
  ['5-301', 'Beban operasional lain', 'out', true], ['5-501', 'PPh final', 'out', true],
  ['1-401', 'Pembelian peralatan kantor dan peralatan sewa', 'out', false], [TITIPAN.code, TITIPAN.out, 'out', false],
  ['3-102', 'Prive / penarikan pemilik', 'out', false],
];
// Semua id yang dirujuk data (accountId, categoryId, toAccountId, ...), kecuali daftar akun & kategori itu sendiri
function referencedIds() {
  const ids = new Set();
  const walk = (v, key) => {
    if (Array.isArray(v)) v.forEach(x => walk(x, key));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, k);
    else if (typeof v === 'string' && /Id$/.test(key || '')) ids.add(v);
  };
  for (const [k, v] of Object.entries(state)) if (k !== 'accounts' && k !== 'categories') walk(v, k);
  return ids;
}
function gmjPlan() {
  const used = referencedIds(), plan = {addAcc: [], renAcc: [], addCat: [], renCat: [], conflict: [], revSwap: false};
  // Penjualan dari Jual/Beli memakai kategori lewat kodenya, bukan id
  const sold = new Set(state.trades.filter(t => t.kind !== 'purchase').map(t => tradeCat(t)?.id).filter(Boolean));
  gmjPlanAccounts(plan, used);
  gmjPlanCats(plan, used, sold);
  plan.revSwap = gmjRevSwap(plan);
  return plan;
}
// Akun B6: yang belum ada ditambah, yang namanya beda diganti kecuali sudah dipakai (dicatat sebagai konflik)
function gmjPlanAccounts(plan, used) {
  for (const [code, name] of GMJ_ACCOUNTS) {
    const a = state.accounts.find(x => x.code === code);
    if (!a) plan.addAcc.push({code, name});
    else if (a.name !== name) {
      if (used.has(a.id) || a.opening) plan.conflict.push(`Akun ${code} "${a.name}" sudah dipakai; tetap (B6: ${name})`);
      else plan.renAcc.push({a, name});
    }
  }
}
function gmjPlanCats(plan, used, sold) {
  for (const [code, name, type, lr] of GMJ_CATS) {
    const c = state.categories.find(x => x.code === code && x.type === type && (code !== TITIPAN.code || x.lr === false));
    if (!c) plan.addCat.push({code, name, type, lr});
    else if (c.name !== name) {
      if (used.has(c.id) || sold.has(c.id)) plan.conflict.push(`Kategori ${code} "${c.name}" sudah dipakai; tetap (B6: ${name})`);
      else plan.renCat.push({c, name, lr});
    }
  }
}
// Arah pendapatan Jual/Beli ditukar hanya bila 4-101 dan 4-102 berakhir bernama sesuai B6
function gmjRevSwap(plan) {
  const finalName = code => { const r = plan.renCat.find(x => x.c.code === code && x.c.type === 'in'); if (r) return r.name; return state.categories.find(x => x.code === code && x.type === 'in')?.name; };
  return !(state.company.revGoods === '4-102' && state.company.revSvc === '4-101') && finalName('4-101') !== undefined && finalName('4-101') === GMJ_CATS[0][1] && (finalName('4-102') === GMJ_CATS[1][1] || plan.addCat.some(x => x.code === '4-102'));
}
// Terapkan rencana bagan akun GMJ: tambah/ganti nama akun dan kategori, tukar kode pendapatan Jual/Beli; tiap langkah dicatat di jejak audit
function applyGmjPlan(p) {
  for (const x of p.addAcc) { const a = {id: uid(), code: x.code, name: x.name, opening: 0}; state.accounts.push(a); log('tambah', 'akun', a.id, `${a.code} ${a.name} (bagan akun GMJ)`); }
  for (const x of p.renAcc) { log('ubah', 'akun', x.a.id, `${x.a.code}: ${x.a.name} ⇒ ${x.name} (bagan akun GMJ)`); x.a.name = x.name; }
  for (const x of p.addCat) { const c = {id: uid(), code: x.code, name: x.name, type: x.type, lr: x.lr}; state.categories.push(c); log('tambah', 'kategori', c.id, `${c.code} ${c.name} (bagan akun GMJ)`); }
  for (const x of p.renCat) { log('ubah', 'kategori', x.c.id, `${x.c.code}: ${x.c.name} ⇒ ${x.name} (bagan akun GMJ)`); x.c.name = x.name; if (!isSysCat(x.c)) x.c.lr = x.lr; }
  if (p.revSwap) { state.company.revGoods = '4-102'; state.company.revSvc = '4-101'; log('ubah', 'profil', '', 'Pendapatan Jual/Beli: barang 4-102, jasa 4-101 (bagan akun GMJ)'); }
}
$('btnGmjCoa').onclick = () => {
  const p = gmjPlan();
  const lines = [
    ...p.addAcc.map(x => `+ akun ${x.code} ${x.name}`), ...p.renAcc.map(x => `~ akun ${x.a.code}: "${x.a.name}" → "${x.name}"`),
    ...p.addCat.map(x => `+ kategori ${x.code} ${x.name}${x.lr ? '' : ' (bukan L/R)'}`), ...p.renCat.map(x => `~ kategori ${x.c.code}: "${x.c.name}" → "${x.name}"`),
    ...(p.revSwap ? ['~ Jual/Beli: penjualan barang → 4-102, jasa → 4-101'] : []),
  ];
  if (!lines.length) return toast(p.conflict.length ? 'Tidak ada yang bisa diterapkan. ' + p.conflict.join('; ') : 'Bagan akun GMJ sudah terpasang');
  const msg = `Terapkan bagan akun GMJ (B6)?\n\n${lines.join('\n')}${p.conflict.length ? `\n\nTidak diubah karena sudah dipakai:\n${p.conflict.join('\n')}` : ''}\n\nTidak ada yang dihapus. Nomor rekening tidak diisi.`;
  if (!confirm(msg)) return;
  applyGmjPlan(p);
  state.accounts.sort((a, b) => a.code.localeCompare(b.code)); state.categories.sort((a, b) => a.code.localeCompare(b.code));
  save(); toast(`Bagan akun GMJ diterapkan: ${lines.length} perubahan${p.conflict.length ? `, ${p.conflict.length} dibiarkan (sudah dipakai)` : ''}`);
};
$('btnLock').onclick = () => {
  const d = $('lockDate').value;
  if (!DATE_RE.test(d)) return toast('Pilih tanggal tutup buku');
  if (d > today()) return toast('Tanggal tutup buku tidak boleh di masa depan');
  if (state.lockedUntil && d < state.lockedUntil) {
    if (company && company.role !== 'owner') return toast('Hanya pimpinan yang bisa membuka kembali periode yang sudah ditutup.');
    const reason = askReason(`membuka kembali periode ${fmtDate(d)}–${fmtDate(state.lockedUntil)}`); if (!reason) return;
    log('buka', 'tutup buku', '', `Tutup buku dimundurkan dari ${state.lockedUntil} ke ${d} · alasan: ${reason}`);
  } else {
    if (!confirm(`Tutup buku s.d. ${fmtDate(d)}? Data bertanggal sampai hari itu tidak bisa diubah atau dihapus lagi.`)) return;
    log('tutup', 'tutup buku', '', `Buku ditutup s.d. ${d}`);
  }
  state.lockedUntil = d; save(); toast('Tutup buku tersimpan');
};

// Satu penangan untuk semua tombol yang dibuat dinamis (tanpa onclick di HTML, sesuai CSP)
const ACTIONS = {
  openTx, openPay, openDebt,
  editPayment: id => { $('debtDialog').close(); openTx(id); },
  moreTx: () => { txLimit += TX_PAGE; renderTx(); },
  editAcc: id => {
    const a = state.accounts.find(x => x.id === id); if (!a) return;
    const code = prompt('Kode akun:', a.code); if (code === null) return;
    const name = prompt('Nama akun:', a.name); if (name === null) return;
    let opening = a.opening;
    if (!state.lockedUntil) { const o = prompt('Saldo awal (Rp):', a.opening); if (o === null) return; opening = parseNum(o); }
    else toast('Saldo awal terkunci karena sudah tutup buku');
    const before = `${a.code} ${a.name} ${rp(a.opening)}`;
    a.code = code.trim().slice(0, 20); a.name = name.trim().slice(0, 120) || a.name; a.opening = opening;
    log('ubah', 'akun', a.id, `${before} ⇒ ${a.code} ${a.name} ${rp(a.opening)}`); save();
  },
  delAcc: id => {
    if (state.tx.some(t => t.accountId === id || t.toAccountId === id)) return toast('Akun masih dipakai transaksi, tidak bisa dihapus');
    const a = state.accounts.find(x => x.id === id);
    if (a?.opening && state.lockedUntil) return toast('Akun bersaldo awal tidak bisa dihapus setelah tutup buku');
    if (confirm('Hapus akun ini?')) { log('hapus', 'akun', id, `${a?.code} ${a?.name}`); state.accounts = state.accounts.filter(x => x.id !== id); save(); }
  },
  editCat: id => {
    const c = state.categories.find(x => x.id === id); if (!c) return;
    const code = isSysCat(c) ? c.code : prompt('Kode akun (1 aset, 2 liabilitas, 3 ekuitas, 4 pendapatan, 5 beban):', c.code); if (code === null) return;
    const name = prompt('Nama kategori:', c.name); if (name === null) return;
    const before = `${c.code} ${c.name}`;
    c.code = code.trim().slice(0, 20); c.name = name.trim().slice(0, 120) || c.name;
    log('ubah', 'kategori', c.id, `${before} ⇒ ${c.code} ${c.name}`); save();
  },
  delCat: id => {
    if (state.tx.some(t => t.categoryId === id) || state.debts.some(d => d.categoryId === id)) return toast('Kategori masih dipakai, tidak bisa dihapus');
    const c = catOf(id);
    if (isSysCat(c)) return toast('Kategori ini dipakai sistem jual beli dan penggajian, tidak bisa dihapus');
    if (confirm('Hapus kategori ini?')) { log('hapus', 'kategori', id, `${c?.code} ${c?.name}`); state.categories = state.categories.filter(x => x.id !== id); save(); }
  },
  print: () => window.print(),
  reportCsv,
  backup: () => $('btnBackup').click(),
  goLogin: () => { localStorage.removeItem(MODE_KEY); location.reload(); },
  mergeLocal: () => mergeLocalData(),
  goLock: () => { goView('pengaturan'); $('lockDate').focus(); $('lockDate').scrollIntoView({block: 'center'}); },
  syncNow: async () => {
    if (!cloudUser) return;
    if (company) return companyPersist();
    await saving;
    if (dirty) return pushNow();
    if (!await applyRemote({}) && !dirty) setSync('Belum bisa memeriksa server. Coba lagi saat online.');
  },
  // Bentrok yang salinannya tidak bisa disimpan: isian perangkat dilepas hanya atas pilihan pengguna
  useServer: async () => {
    if (!confirm('Pakai data dari server dan BUANG isian perangkat ini yang belum terkirim? Unduh backup dulu bila isian itu masih diperlukan.')) return;
    const f = await REMOTE.fetch();
    if (!f || !REMOTE.accept(f)) return toast('Data server belum bisa dimuat. Isian perangkat ini tetap ada.');
    localMergePending = false; // data tanpa akun yang belum masuk tetap di perangkat dan bisa digabung lagi
    setSync('Tersinkron dengan server'); renderAll();
  },
  goAccount: () => { goView('pengaturan'); $('accountBox').scrollIntoView({block: 'center'}); },
  dlConflict: ts => { const raw = localStorage.getItem(`${storeKey}-konflik-${ts}`); if (raw) download(raw, `salinan-konflik-${ts}.json`, 'application/json'); },
  clearConflicts: () => { if (confirm('Hapus semua salinan konflik di perangkat ini?')) { conflictKeys().forEach(k => localStorage.removeItem(k)); renderAll(); return pushNow(); } },
  dlV5: () => { const raw = localStorage.getItem(REMOTE.v5()[0]); if (raw) download(raw, 'backup-sebelum-format-baru.json', 'application/json'); },
  delV5: () => { if (confirm('Hapus cadangan sebelum format data baru dari perangkat ini?')) { REMOTE.dropV5(); renderAll(); } },
  devRefresh: () => REMOTE.devLoad(),
  devHide: k => {
    const r = DLG.devRows(REMOTE.devs).find(x => x.k === k);
    if (!r || r.own || r.old || !confirm(`Tandai perangkat berkode ${r.k} sebagai tidak dipakai lagi? Lakukan hanya bila perangkat itu sudah dijual, rusak, atau data perambannya sudah dihapus. Perangkat itu tidak lagi dihitung, dan muncul kembali bila mengubah data atau dibuka dengan versi baru.`)) return;
    return REMOTE.devMark(() => Cloud.hideDevice(r.k, r.a));
  },
  devShow: k => REMOTE.devMark(() => Cloud.showDevice(k)),
  logout: async () => {
    if (!confirm('Keluar dari akun? Salinan data di perangkat ini dihapus; data tetap aman di server dan muncul lagi saat Anda masuk.')) return;
    if (dirty) await pushNow();
    const own = KEY + ':' + cloudUser.uid, ownUnsent = localStorage.getItem(own) && JSON.parse(localStorage.getItem(own + '-meta'))?.dirty !== false;
    const unsent = dirty || !REMOTE.guard() || (company && ownUnsent) || !await Cloud.flush();
    if (unsent && !confirm('Ada perubahan yang BELUM tersimpan ke server (offline?). Tetap keluar dan buang perubahan itu?')) return;
    // Di mode perusahaan, data pribadi akun ini masih ada di perangkat dan ikut dihapus
    const mine = Object.keys(localStorage).filter(k => k === own || k === own + '-meta' || k === own + '-tanda' || k.startsWith(own + '-konflik-') || k.startsWith(own + '-v5-'));
    const copies = mine.filter(k => k.includes('-konflik-')).length;
    if (copies && !confirm(`Ada ${copies} salinan dari konflik sinkron yang hanya ada di perangkat ini. Keluar akan menghapusnya. Unduh dulu di Atur → Akun bila masih diperlukan. Tetap keluar?`)) return;
    await Cloud.signOut().catch(() => {});
    [storeKey, metaKey(), LAST_UID_KEY, ACTIVE_KEY, ...mine, ...companyCopies()].forEach(k => localStorage.removeItem(k));
    DLG.lihatLupa();
    location.reload();
  },
  // Hak penghapusan data pribadi (UU 27/2022 tentang Pelindungan Data Pribadi)
  deleteAccount: async () => {
    if (company) return toast(company.role === 'owner' ? 'Akun pimpinan tidak bisa dihapus selama perusahaan masih aktif.' : 'Keluar dari perusahaan dulu sebelum menghapus akun.');
    if (!await DLG.coBebas('Akun ini masih terhubung ke perusahaan bersama, jadi belum bisa dihapus. Anggota: buka perusahaannya, lalu pilih Keluar dari perusahaan. Pimpinan: akun belum bisa dihapus, juga bila perusahaannya masih kosong.')) return;
    if (!confirm('Hapus akun beserta SELURUH data keuangan di server? Tindakan ini tidak bisa dibatalkan. Unduh backup lebih dulu bila masih diperlukan (dokumen pembukuan wajib disimpan 10 tahun).')) return;
    if (prompt(`Ketik username Anda (${cloudInfo.username}) untuk konfirmasi`) !== cloudInfo.username) return toast('Konfirmasi tidak cocok');
    try {
      await Cloud.deleteAccount(cloudInfo.username);
      [storeKey, metaKey(), storeKey + '-tanda', LAST_UID_KEY, ACTIVE_KEY, ...conflictKeys(), ...REMOTE.v5(), ...companyCopies()].forEach(k => localStorage.removeItem(k));
      alert('Akun dan data di server sudah dihapus.');
      location.reload();
    } catch (e) {
      toast(e?.code === 'auth/requires-recent-login' || e?.code === 'recent-login'
        ? 'Demi keamanan, keluar lalu masuk kembali, kemudian ulangi penghapusan akun dalam 5 menit.' : 'Gagal menghapus akun. Coba lagi.');
    }
  },
  goProfile: () => { goView('pengaturan'); $('pName').focus(); },
  goSecurity: () => { goView('pengaturan'); $('btnSetPw').focus(); },
};
document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (!el || el.type === 'checkbox' || !Object.hasOwn(ACTIONS, el.dataset.act)) return;
  if (DLG.lihatTolak(el.dataset.act)) return toast(DLG.LIHAT_TIM);
  ACTIONS[el.dataset.act](el.dataset.id);
});
document.addEventListener('change', e => {
  const el = e.target.closest('input[data-act="toggleLR"]');
  const c = el && state.categories.find(x => x.id === el.dataset.id);
  if (isSysCat(c)) { el.checked = c.lr !== false; return toast('Kategori sistem tidak bisa diubah'); }
  if (c) { c.lr = el.checked; log('ubah', 'kategori', c.id, `${c.code} ${c.name}: masuk L/R = ${c.lr ? 'ya' : 'tidak'}`); save(); }
});

/* ---------- Backup & pulihkan ---------- */
// Di HP, file dikirim lewat menu Bagikan (Drive, File); di komputer langsung diunduh
async function download(content, name, type) {
  const blob = new Blob([content], {type});
  try {
    const file = new File([blob], name, {type});
    if (matchMedia('(pointer:coarse)').matches && navigator.canShare?.({files: [file]})) {
      await navigator.share({files: [file], title: name});
      return true;
    }
  } catch (err) { if (err?.name === 'AbortError') return false; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  return true;
}
// Membuat file cadangan dari data yang diberikan; tidak mengubah data itu. wajibSandi: kata sandi file selalu ditanyakan
DLG.backupTulis = async (data, wajibSandi, awalan = '') => {
  let lock = vault;
  if (wajibSandi) {
    const pw = await askPassword({title: 'Kata sandi file backup', confirm: true, hint: `Minimal ${MIN_PW} karakter. Simpan baik-baik: file ini tidak bisa dibuka tanpa kata sandi ini.`});
    if (pw === null) return false;
    const salt = crypto.getRandomValues(new Uint8Array(16));
    lock = {key: await deriveKey(pw, salt, PBKDF2_ITER), salt, iter: PBKDF2_ITER};
  } else if (!vault && !confirm('Kata sandi belum dipasang, sehingga file backup TIDAK terenkripsi dan bisa dibaca siapa pun yang memegang filenya. Lanjutkan?')) return false;
  const content = lock ? JSON.stringify(await seal(lock, JSON.stringify(data))) : JSON.stringify(data, null, 2);
  return download(content, `backup-keuangan-${awalan}${today()}${lock ? '-terenkripsi' : ''}.json`, 'application/json');
};
$('btnBackup').onclick = async () => {
  // Backup perusahaan memuat data karyawan, jadi wajib dikunci dengan kata sandi
  if (!await DLG.backupTulis({...state, lastBackup: today()}, !!company, company?.lihat ? 'pribadi-' : '') || company?.lihat) return;
  state.lastBackup = today(); save();
};
// Isi file backup; yang terenkripsi dibuka dengan kata sandi. null = dibatalkan atau gagal (pesannya sudah ditampilkan).
async function openBackup(d) {
  if (!isEnvelope(d)) return {d};
  if (!hasCrypto) { toast('Backup terenkripsi hanya bisa dibuka lewat alamat https'); return null; }
  const pw = await askPassword({title: 'Kata sandi file backup', hint: 'Masukkan kata sandi yang aktif saat backup ini dibuat.'});
  if (pw === null) return null;
  try { return {d: await unseal(await deriveKey(pw, fromB64(d.salt), envIter(d)), d)}; }
  catch { toast('Kata sandi backup salah'); return null; }
}
$('fileRestore').onchange = async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  // Memulihkan mengganti seluruh data perusahaan, jadi sama seperti hapus semua: hanya pimpinan
  if (company && company.role !== 'owner') return toast('Pemulihan data perusahaan hanya bisa dilakukan pimpinan.');
  if (f.size > 20 * 1024 * 1024) return toast('File terlalu besar untuk sebuah backup');
  try {
    const opened = await openBackup(JSON.parse(await f.text()));
    if (!opened) return;
    const d = opened.d;
    if (+d?.version > DATA_VERSION) return toast('Backup ini dari versi aplikasi yang lebih baru. Muat ulang aplikasi dulu.');
    const clean = sanitizeState(d);
    const ptr = DLG.ptrAda(clean);
    if (ptr && company) return toast(DLG.PTR_TIM);
    if (!confirm(`Pulihkan ${clean.tx.length} transaksi dan ${clean.debts.length} piutang/utang dari file? Data saat ini akan diganti.` + (ptr && cloudUser && DLG.versi(state) === 5 ? ` File ini berisi invoice perantara: ${DLG.PTR_INFO}` : ''))) return;
    clean.security = state.security; // pengaturan keamanan perangkat ini tetap
    const prevAudit = state.audit, versi = state.version;
    state = clean; migrate();
    state.version = versi; // persist() mencadangkan dulu bila file ini menaikkan data ke versi 6
    // Jejak audit lama tetap dipertahankan dan peristiwa pemulihan ikut dicatat
    const seen = new Set(state.audit.map(a => a.ts + a.id + a.act));
    prevAudit.forEach(a => { if (!seen.has(a.ts + a.id + a.act)) state.audit.push(a); });
    state.audit.sort((a, b) => a.ts.localeCompare(b.ts));
    log('pulihkan', 'data', '', `Data dipulihkan dari file ${f.name}: ${clean.tx.length} transaksi, ${clean.debts.length} piutang/utang`);
    save(); toast('Data berhasil dipulihkan');
  } catch { toast('File backup tidak valid'); }
};
$('btnWipe').onclick = () => {
  if (state.lockedUntil && !confirm('Buku sudah ditutup. Menghapus semua data akan menghapus catatan yang mungkin sudah dilaporkan. Lanjutkan?')) return;
  if (!confirm('Hapus SEMUA data? Pastikan sudah backup.')) return;
  if (prompt('Ketik HAPUS untuk konfirmasi') !== 'HAPUS') return;
  const sec = state.security, n = state.tx.length;
  state = defaultState(); state.security = sec;
  log('hapus', 'data', '', `Semua data dihapus (${n} transaksi)`);
  REMOTE.dropV5();
  save(); toast('Semua data dihapus');
};

/* ---------- Pasang sebagai aplikasi (Android & iOS) ---------- */
let installPrompt = null;
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone;
function renderInstall() {
  const box = $('installBox');
  if (isStandalone()) { box.replaceChildren(el('div', {class: 'muted'}, 'Aplikasi sudah terpasang di perangkat ini.')); return; }
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  box.replaceChildren(el('h3', {style: 'margin-top:0'}, 'Pasang di HP'), installPrompt
    ? el('button', {class: 'btn accent', id: 'btnInstall'}, 'Pasang aplikasi')
    : ios ? el('div', {class: 'muted'}, 'Di iPhone/iPad: buka di ', el('b', null, 'Safari'), ', ketuk tombol ', el('b', null, 'Bagikan'), ', lalu pilih ', el('b', null, 'Tambah ke Layar Utama'), '.')
          : el('div', {class: 'muted'}, 'Di Android: buka di ', el('b', null, 'Chrome'), ', ketuk menu ', el('b', null, '⋮'), ', lalu pilih ', el('b', null, 'Instal aplikasi'), ' atau ', el('b', null, 'Tambahkan ke layar utama'), '.'));
  if (installPrompt) $('btnInstall').onclick = async () => { installPrompt.prompt(); await installPrompt.userChoice; installPrompt = null; renderInstall(); };
}
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e; if (state) renderInstall(); });
addEventListener('appinstalled', () => { installPrompt = null; if (state) renderInstall(); toast('Aplikasi terpasang'); });

/* ---------- Jual beli, HPP & persediaan ----------
   HPP memakai rata-rata tertimbang (moving average) dan dihitung ulang dari riwayat, sehingga selalu cocok dengan stok.
   Penjualan/pembelian otomatis membentuk transaksi kas atau piutang/utang, jadi laporan dan sinkron server ikut terbarui. */
const itemOf = id => state.items.find(i => i.id === id);
const vendorOf = id => state.vendors.find(v => v.id === id);
const sysCat = code => state.categories.find(c => c.code === code);
const ymLabel = ym => `${MONTHS_FULL[+ym.slice(5) - 1]} ${ym.slice(0, 4)}`;
const fmtQty = n => QTY_ID.format(+n);
const pct = n => String(Math.round(n * 10) / 10).replace('.', ',') + '%';
// tradeTotal = DPP (harga setelah diskon, sebelum PPN); tradePay = yang benar-benar berpindah tangan setelah PPN, pungutan WAPU, dan potongan PPh
const tradeTotal = t => Math.max(0, Math.round(t.lines.reduce((s, l) => s + l.qty * l.price, 0)) - t.discount + t.extra);
const tradePay = t => tradeTotal(t) + (t.wapu ? 0 : t.ppn) - t.pph;
const retPay = r => r.dpp + (r.wapu ? 0 : r.ppn) - r.pph;
// Kode pendapatan penjualan barang/jasa dari menu Jual/Beli. Bawaan 4-101 barang, 4-102 jasa; bagan akun GMJ (B6)
// memakai kebalikannya (4-102 penjualan komputer & ATK, 4-101 jasa perjalanan) setelah tombol "Terapkan bagan akun GMJ".
const REV_CODE_RE = /^[45]-\d{3}$/;
const revCode = kind => {
  const c = state.company, v = kind === 'jasa' ? c.revSvc : c.revGoods;
  return REV_CODE_RE.test(v || '') && sysCat(v) ? v : (kind === 'jasa' ? '4-102' : '4-101');
};
const tradeCat = t => sysCat(t.kind === 'purchase' ? ACC_PERSEDIAAN.code : revCode(t.lines.every(l => itemOf(l.itemId)?.kind === 'jasa') ? 'jasa' : 'barang'));
const pphRateOf = code => state.tax[{22: 'pph22', 23: 'pph23', '23r': 'pph23r', '42k': 'pph42k', '42s': 'pph42s'}[code]];
// Pembelian mengikuti status pemasok (PKP, pemungut/WAPU, bebas potong); penjualan mengikuti isian transaksi dan status PKP perusahaan
function taxFlags(d, T) {
  const buy = d.kind === 'purchase', v = buy ? vendorOf(d.vendorId) : null;
  return {buy, wapu: buy ? !!v?.wapu : !!d.wapu, charge: buy ? !!v?.pkp : T.pkp, cut: buy ? !v?.noPph && state.company.entity !== 'op' : !!d.cut && !T.skb};
}
// Dasar PPN dan dasar PPh per jenis barang/jasa; diskon dan ongkos dibagi sebanding nilai baris
function taxBases(d, T, dpp) {
  const sub = d.lines.reduce((s, l) => s + l.qty * l.price, 0) || 1;
  let ppnBase = 0; const bases = {};
  for (const l of d.lines) {
    const ty = TAX_TYPES[itemOf(l.itemId)?.taxType] || TAX_TYPES.bkp, share = l.qty * l.price * dpp / sub;
    if (ty.ppn) ppnBase += ty.lux ? share : share * T.dppNum / T.dppDen;
    bases[ty.pph] = (bases[ty.pph] || 0) + share;
  }
  return {ppnBase, bases};
}
function taxCalc(d) {
  const T = state.tax, {buy, wapu, charge, cut} = taxFlags(d, T), dpp = tradeTotal(d), {ppnBase, bases} = taxBases(d, T, dpp);
  const ppn = charge ? Math.floor(Math.round(ppnBase * T.ppnRate) / 100) : 0;
  const pphParts = Object.entries(bases).filter(([code]) => cut && (code !== '22' || wapu))
    .map(([code, b]) => ({code, base: Math.round(b), rate: pphRateOf(code), amt: Math.floor(Math.round(b * pphRateOf(code)) / 100)})).filter(x => x.amt > 0);
  return {ppn, wapu, pph: pphParts.reduce((s, x) => s + x.amt, 0), pphParts, ppnCredit: buy && T.pkp};
}
const partyOf = t => t.kind === 'purchase' ? vendorOf(t.vendorId)?.name || t.party || '—' : t.party || 'Umum';
const tradeSummary = t => `${t.ref} · ${t.date} · ${t.kind === 'sale' ? 'Penjualan' : 'Pembelian'} · ${partyOf(t)} · ${rp(tradeTotal(t))} · ${t.pay === 'cash' ? 'tunai' : 'kredit'}${t.cost ? ' · harga beli ' + rp(t.cost) : ''}`;
function nextCode(prefix, date, used) {
  const p = `${prefix}-${date.slice(2, 4)}${date.slice(5, 7)}-`;
  let max = 0;
  for (const r of used) if ((r || '').startsWith(p)) max = Math.max(max, parseInt(r.slice(p.length)) || 0);
  return p + String(max + 1).padStart(3, '0');
}

// Persediaan rata-rata tertimbang. S = keadaan bersama: stok per barang, nilai per baris transaksi, HPP, dan selisih.
const round3 = n => Math.round(n * 1000) / 1000;
function stockTake(S, s, id, q) {
  if (q > s.qty + 1e-9) S.neg.add(id);
  const v = s.qty > 0 ? Math.round(s.value * Math.min(q, s.qty) / s.qty) : 0;
  s.qty = round3(s.qty - q); s.value -= v;
  return v;
}
// Pembelian: diskon, ongkos, dan PPN yang tidak bisa dikreditkan dibagi ke tiap barang sesuai nilainya; sisa pembulatan masuk ke baris terakhir
function stockBuy(S, t) {
  const sub = t.lines.reduce((s, l) => s + l.qty * l.price, 0), total = tradeTotal(t) + (t.ppnCredit ? 0 : t.ppn || 0);
  let left = total; const vals = [];
  t.lines.forEach((l, n) => {
    const v = n === t.lines.length - 1 ? left : Math.round(l.qty * l.price * total / (sub || 1));
    left -= v; vals.push(v);
    const s = S.stock.get(l.itemId);
    if (s) { s.qty = round3(s.qty + l.qty); s.value += v; } else S.svc.set(t.id, (S.svc.get(t.id) || 0) + v);
  });
  S.lineV.set(t.id, vals);
}
function stockSell(S, t) {
  const vals = [];
  for (const l of t.lines) { const s = S.stock.get(l.itemId); vals.push(s ? stockTake(S, s, l.itemId, l.qty) : 0); }
  S.lineV.set(t.id, vals); S.cogs.set(t.id, vals.reduce((a, b) => a + b, 0));
}
// Retur jual: barang kembali masuk stok dengan harga pokok saat dijual
function stockSaleReturn(S, t) {
  const o = S.byId.get(t.origId), vals = o && S.lineV.get(o.id); if (!vals) return;
  let c = 0;
  for (const l of t.lines) {
    const s = S.stock.get(l.itemId), ol = o.lines[l.idx]; if (!s || !ol) continue;
    const v = Math.round((vals[l.idx] || 0) * l.qty / ol.qty);
    s.qty = round3(s.qty + l.qty); s.value += v; c += v;
  }
  S.rcost.set(t.id, c);
}
// Retur beli: barang keluar sebesar nilai belinya; total keluar sama persis dengan yang dijurnal
function stockBuyReturn(S, t) {
  const o = S.byId.get(t.origId), vals = o && S.lineV.get(o.id); if (!vals) return;
  const w = t.lines.map(l => o.lines[l.idx] ? (vals[l.idx] || 0) * l.qty / o.lines[l.idx].qty : 0), sum = w.reduce((a, b) => a + b, 0) || 1;
  let left = t.dpp + (t.ppnCredit ? 0 : t.ppn);
  t.lines.forEach((l, n) => {
    const v = n === t.lines.length - 1 ? left : Math.round((t.dpp + (t.ppnCredit ? 0 : t.ppn)) * w[n] / sum);
    left -= v;
    const s = S.stock.get(l.itemId);
    if (!s) { S.rsvc.set(t.id, (S.rsvc.get(t.id) || 0) + v); return; }
    if (l.qty > s.qty + 1e-9) S.neg.add(l.itemId);
    s.qty = round3(s.qty - l.qty); s.value -= v;
    if ((s.qty <= 0 && s.value) || s.value < 0) { S.rdiff.set(t.id, (S.rdiff.get(t.id) || 0) + s.value); s.value = 0; }
  });
}
// Opname: kurang = keluar dengan harga rata-rata; lebih = masuk dengan harga rata-rata (atau harga awal bila stok kosong)
function stockAdjust(S, t) {
  let v = 0;
  for (const l of t.lines) {
    const s = S.stock.get(l.itemId); if (!s) continue;
    if (l.diff < 0) { v -= stockTake(S, s, l.itemId, -l.diff); continue; }
    const avg = s.qty > 0 ? s.value / s.qty : S.items.find(i => i.id === l.itemId)?.openCost || 0, add = Math.round(avg * l.diff);
    s.qty = round3(s.qty + l.diff); s.value += add; v += add;
  }
  S.adj.set(t.id, v);
}
// Urutan satu hari: pembelian (0), penjualan (1), retur jual (2), retur beli (3), opname (4)
const STOCK_STEP = [stockBuy, stockSell, stockSaleReturn, stockBuyReturn, stockAdjust];
function stockCalc(trades = state.trades, items = state.items, returns = state.returns, adjusts = state.adjusts) {
  const S = {stock: new Map(), cogs: new Map(), svc: new Map(), rcost: new Map(), rsvc: new Map(), rdiff: new Map(), adj: new Map(), lineV: new Map(), neg: new Set(),
    items, byId: new Map(trades.map(t => [t.id, t]))};
  items.forEach(i => { if (i.kind === 'barang') S.stock.set(i.id, {qty: i.openQty, value: Math.round(i.openQty * i.openCost)}); });
  const events = [...trades.map(e => ({e, k: e.kind === 'purchase' ? 0 : 1})), ...returns.map(e => ({e, k: e.kind === 'purchase' ? 3 : 2})), ...adjusts.map(e => ({e, k: 4}))]
    .sort((a, b) => a.e.date.localeCompare(b.e.date) || a.k - b.k || a.e.created - b.e.created);
  for (const {e: t, k} of events) STOCK_STEP[k](S, t);
  return {stock: S.stock, cogs: S.cogs, svc: S.svc, rcost: S.rcost, rsvc: S.rsvc, rdiff: S.rdiff, adj: S.adj, neg: S.neg};
}
const stockAsOf = upTo => upTo ? stockCalc(state.trades.filter(t => t.date <= upTo), state.items, state.returns.filter(r => r.date <= upTo), state.adjusts.filter(a => a.date <= upTo)).stock : M().stock.stock;
const stockValue = upTo => [...stockAsOf(upTo).values()].reduce((s, x) => s + x.value, 0);

let tradeTab = 'trades', tradeKind = 'sale', editingTrade = null, tradeLines = [], tradeLimit = TX_PAGE, tradeSrc = null;
// Kartu ringkas Jual/Beli dalam periode: penjualan bersih retur, HPP, laba kotor, pembelian, nilai persediaan
function tradeCardRows(rev, hpp, sales, inPeriod) {
  return [
    ['Penjualan', rp(rev), 'in', `${sales.length} transaksi`],
    ['Harga pokok (HPP)', rp(hpp), 'out'],
    ['Laba kotor', rp(rev - hpp), rev - hpp >= 0 ? 'in' : 'out', rev ? 'Margin ' + pct((rev - hpp) / rev * 100) : ''],
    ['Pembelian', rp(inPeriod.filter(t => t.kind === 'purchase').reduce((s, t) => s + tradeTotal(t), 0)), ''],
    ['Nilai persediaan', rp(stockValue()), ''],
  ];
}
const tradeMatch = (t, kind, q) => (!kind || t.kind === kind) && (!q || (t.ref + ' ' + partyOf(t)).toLowerCase().includes(q));
function tradeListRow(t, cogs) {
  const total = tradeTotal(t), sale = t.kind === 'sale', c = (cogs.get(t.id) || 0) + DLG.ptrCost(t);
  return el('tr', null,
    el('td', {'data-label': 'Tanggal'}, fmtDate(t.date)), el('td', {'data-label': 'No. bukti'}, t.ref),
    el('td', {'data-label': 'Jenis'}, el('span', {class: 'badge ' + (sale ? 'in' : 'out')}, sale ? 'Jual' : 'Beli')),
    el('td', {'data-label': 'Pihak'}, partyOf(t)), el('td', {'data-label': 'Bayar'}, t.pay === 'cash' ? 'Tunai' : 'Kredit'),
    el('td', {'data-label': 'Total', class: 'num'}, el('b', null, rp(total))),
    el('td', {'data-label': 'HPP', class: 'num'}, sale ? rp(c) : '—'),
    el('td', {'data-label': 'Laba', class: 'num ' + (total - c >= 0 ? 'in' : 'out')}, sale ? rp(total - c) : '—'),
    el('td', {'data-label': '', class: 'no-print num'}, el('button', {class: 'btn sm', 'data-act': 'openTrade', 'data-id': t.id}, 'Buka')));
}
function renderTrade() {
  document.querySelectorAll('#tradeTabs button').forEach(b => { b.classList.toggle('on', b.dataset.tab === tradeTab); b.setAttribute('aria-pressed', b.dataset.tab === tradeTab); });
  ['trades', 'items', 'vendors', 'tax'].forEach(k => $('trade-' + k).style.display = k === tradeTab ? '' : 'none');
  const from = $('tFrom').value, to = $('tTo').value, kind = $('tKind').value, q = $('tSearch').value.toLowerCase();
  const inPeriod = state.trades.filter(t => inRange(t.date, from, to));
  const cogs = M().stock.cogs;
  const sales = inPeriod.filter(t => t.kind === 'sale'), rets = state.returns.filter(r => r.kind === 'sale' && inRange(r.date, from, to));
  const rev = sales.reduce((s, t) => s + DLG.ptrNet(t), 0) - rets.reduce((s, r) => s + DLG.ptrRetNet(r), 0);
  const hpp = sales.reduce((s, t) => s + (cogs.get(t.id) || 0), 0) - rets.reduce((s, r) => s + (M().stock.rcost.get(r.id) || 0), 0);
  $('tradeCards').replaceChildren(...tradeCardRows(rev, hpp, sales, inPeriod).map(statCardEl));
  if (tradeTab === 'items') return renderItems();
  if (tradeTab === 'vendors') return renderVendors();
  if (tradeTab === 'tax') return renderTaxRules();
  const rows = sorted(inPeriod).filter(t => tradeMatch(t, kind, q));
  const body = document.createDocumentFragment();
  for (const t of rows.slice(0, tradeLimit)) body.append(tradeListRow(t, cogs));
  if (rows.length > tradeLimit) body.append(el('tr', null, el('td', {colspan: 9, 'data-label': '', style: 'text-align:center'}, el('button', {class: 'btn', 'data-act': 'moreTrade'}, `Tampilkan berikutnya (${rows.length - tradeLimit} lagi)`))));
  $('tradeBody').replaceChildren(rows.length ? body : emptyRow(9, 'Belum ada penjualan atau pembelian.'));
}
['tFrom', 'tTo', 'tKind'].forEach(id => $(id).oninput = () => { tradeLimit = TX_PAGE; renderTrade(); });
$('tSearch').oninput = debounce(() => { tradeLimit = TX_PAGE; renderTrade(); });
document.querySelectorAll('#tradeTabs button').forEach(b => b.onclick = () => { tradeTab = b.dataset.tab; renderTrade(); rememberView(); });

function renderItems() {
  const st = M().stock.stock;
  $('itemBody').replaceChildren(...(state.items.length ? state.items.slice().sort((a, b) => a.name.localeCompare(b.name)).map(i => {
    const s = st.get(i.id);
    return el('tr', null, el('td', {'data-label': 'Kode'}, i.code), el('td', {'data-label': 'Nama'}, el('b', null, i.name), i.kind === 'jasa' ? [' ', el('span', {class: 'badge tr'}, 'Jasa')] : null),
      itemStockCells(i, s),
      el('td', {'data-label': 'Harga jual', class: 'num'}, rp(i.price)), el('td', {'data-label': 'Nilai stok', class: 'num'}, s ? rp(s.value) : '—'),
      el('td', {'data-label': '', class: 'no-print num', style: 'white-space:nowrap'}, i.code ? [el('button', {class: 'btn sm', 'data-act': 'printLabel', 'data-id': i.id}, 'Label'), ' '] : null, el('button', {class: 'btn sm', 'data-act': 'openItem', 'data-id': i.id}, 'Ubah')));
  }) : [emptyRow(7, 'Belum ada barang atau jasa.')]));
  const adj = M().stock.adj;
  $('opBody').replaceChildren(...(state.adjusts.length ? state.adjusts.slice().sort((a, b) => b.date.localeCompare(a.date)).map(a => el('tr', null, el('td', {'data-label': 'Tanggal'}, fmtDate(a.date)), el('td', {'data-label': 'No. bukti'}, a.ref),
    el('td', {'data-label': 'Selisih'}, a.lines.filter(l => l.diff).map(l => `${itemOf(l.itemId)?.name ?? ''} ${l.diff > 0 ? '+' : ''}${fmtQty(l.diff)}`).join(', ') || 'Semua cocok'), el('td', {'data-label': 'Nilai', class: 'num'}, rp(adj.get(a.id) || 0)),
    el('td', {'data-label': '', class: 'no-print num'}, el('button', {class: 'btn sm danger', 'data-act': 'delAdjust', 'data-id': a.id}, 'Hapus'))))
    : [emptyRow(5, 'Belum ada stok opname.')]));
}
// Sel stok dan HPP rata-rata satu barang ('—' untuk jasa / barang tanpa stok); merah bila di bawah stok minimum
function itemStockCells(i, s) {
  const low = s && i.minQty && s.qty <= i.minQty;
  return [el('td', {'data-label': 'Stok', class: 'num ' + (low ? 'out' : '')}, s ? fmtQty(s.qty) + ' ' + (i.unit ?? '') : '—'),
    el('td', {'data-label': 'HPP rata-rata', class: 'num'}, s && s.qty ? rp(s.value / s.qty) : '—')];
}
function renderVendors() {
  const bought = new Map();
  state.trades.forEach(t => { if (t.kind === 'purchase') bought.set(t.vendorId, (bought.get(t.vendorId) || 0) + tradeTotal(t)); });
  const owed = new Map();
  state.debts.forEach(d => { if (d.kind === 'utang' && d.tradeId) { const v = state.trades.find(t => t.id === d.tradeId)?.vendorId; owed.set(v, (owed.get(v) || 0) + Math.max(0, remainOf(d))); } });
  $('vendorBody').replaceChildren(...(state.vendors.length ? state.vendors.slice().sort((a, b) => a.name.localeCompare(b.name)).map(v => el('tr', null,
    el('td', {'data-label': 'Vendor'}, el('b', null, v.name)), el('td', {'data-label': 'Kontak'}, [v.pic, v.phone].filter(Boolean).join(' · ')),
    el('td', {'data-label': 'Pajak'}, v.pkp ? [el('span', {class: 'badge in'}, 'PKP'), ' '] : null, v.wapu ? el('span', {class: 'badge warn'}, 'WAPU') : null),
    el('td', {'data-label': 'Tempo'}, v.terms ? v.terms + ' hari' : 'Tunai'),
    el('td', {'data-label': 'Total beli', class: 'num'}, rp(bought.get(v.id) || 0)), el('td', {'data-label': 'Utang', class: 'num'}, rp(owed.get(v.id) || 0)),
    el('td', {'data-label': '', class: 'no-print num'}, el('button', {class: 'btn sm', 'data-act': 'openVendor', 'data-id': v.id}, 'Ubah'))))
    : [emptyRow(7, 'Belum ada vendor/supplier.')]));
}

/* Dialog barang */
let editingItem = null, afterItem = null;
function fillItemForm(i) {
  $('iName').value = i.name || ''; $('iCode').value = i.code || ''; $('iKind').value = i.kind; $('iUnit').value = i.unit || '';
  $('iTax').value = i.taxType || 'bkp';
  $('iPrice').value = i.price ? i.price.toLocaleString('id-ID') : ''; $('iMin').value = i.minQty || ''; $('iLead').value = i.leadDays || '';
  $('iOpenQty').value = i.openQty || ''; $('iOpenCost').value = i.openCost ? i.openCost.toLocaleString('id-ID') : '';
}
function openItem(id) {
  editingItem = id ? itemOf(id) : null;
  const i = editingItem || {kind: 'barang', unit: 'pcs'};
  const used = editingItem && state.trades.some(t => t.lines.some(l => l.itemId === id));
  $('itemTitle').textContent = editingItem ? 'Ubah Barang / Jasa' : 'Barang / Jasa Baru';
  fillItemForm(i);
  $('iKind').disabled = !!used;
  const lockOpen = !!state.lockedUntil && !!editingItem;
  $('iOpenQty').disabled = $('iOpenCost').disabled = lockOpen;
  $('iHint').textContent = lockOpen ? 'Stok awal terkunci karena sudah tutup buku.' : 'Stok awal = sisa barang saat mulai memakai aplikasi, dengan harga pokok per satuan. Nilainya masuk Persediaan di neraca.';
  $('btnDeleteItem').style.display = editingItem ? '' : 'none';
  $('itemDialog').showModal();
}
moneyInput($('iPrice')); moneyInput($('iOpenCost'));
$('iTax').replaceChildren(...Object.entries(TAX_TYPES).map(([k, t]) => el('option', {value: k}, t.label)));
$('iTax').onchange = () => {
  const k = TAX_TYPES[$('iTax').value].kind;
  if (!$('iKind').disabled) $('iKind').value = k;
  else if (k !== $('iKind').value) { $('iTax').value = $('iKind').value === 'jasa' ? 'jasa' : 'bkp'; toast('Barang/jasa yang sudah dipakai tidak bisa berganti jenis'); }
};
$('iKind').onchange = () => { if (TAX_TYPES[$('iTax').value].kind !== $('iKind').value) $('iTax').value = $('iKind').value === 'jasa' ? 'jasa' : 'bkp'; };
$('btnCancelItem').onclick = () => $('itemDialog').close();
// Isian formulir barang/jasa (jenis dan jenis pajak dibatasi ke pilihan yang ada)
function itemInput(name) {
  return {name, code: $('iCode').value.trim().slice(0, 30), kind: pick($('iKind').value, 'jasa', 'barang'), taxType: oneOf(TAX_TYPES, $('iTax').value, 'bkp'), unit: $('iUnit').value.trim().slice(0, 20),
    price: parseMoney($('iPrice').value), minQty: parseQty($('iMin').value), leadDays: Math.abs(parseInt($('iLead').value) || 0),
    openQty: parseQty($('iOpenQty').value), openCost: parseMoney($('iOpenCost').value)};
}
function itemNameError(name) {
  if (!name) return 'Isi nama barang/jasa';
  if (state.items.some(x => x !== editingItem && x.name.toLowerCase() === name.toLowerCase())) return 'Nama ini sudah ada';
  return '';
}
$('itemForm').onsubmit = e => {
  const fail = msg => { e.preventDefault(); toast(msg); };
  const name = $('iName').value.trim().slice(0, 120), nameErr = itemNameError(name);
  if (nameErr) return fail(nameErr);
  const data = itemInput(name);
  if (TAX_TYPES[data.taxType].kind !== data.kind) return fail('Jenis pajak tidak sesuai dengan jenis barang/jasa');
  if (data.kind === 'jasa') data.openQty = data.openCost = 0;
  if (state.lockedUntil && !editingItem && data.openQty) return fail('Stok awal tidak bisa diisi setelah tutup buku; catat sebagai pembelian.');
  if (editingItem) {
    const cand = state.items.map(x => x === editingItem ? {...x, ...data} : x);
    if (stockCalc(state.trades, cand).neg.size) return fail('Stok awal terlalu kecil untuk penjualan yang sudah tercatat');
    const before = `${editingItem.name} stok awal ${editingItem.openQty} @ ${rp(editingItem.openCost)}`;
    Object.assign(editingItem, data);
    log('ubah', 'barang', editingItem.id, `${before} ⇒ ${data.name} stok awal ${data.openQty} @ ${rp(data.openCost)}`);
  } else {
    const it = {id: uid(), ...data};
    state.items.push(it); editingItem = it;
    log('tambah', 'barang', it.id, `${it.name} · stok awal ${it.openQty} @ ${rp(it.openCost)}`);
  }
  save(); toast('Barang tersimpan');
  if (afterItem) { afterItem(editingItem); afterItem = null; }
};
$('btnDeleteItem').onclick = () => {
  if (!editingItem) return;
  if (state.trades.some(t => t.lines.some(l => l.itemId === editingItem.id)) || state.adjusts.some(a => a.lines.some(l => l.itemId === editingItem.id))) return toast('Barang sudah dipakai di jual/beli atau opname, tidak bisa dihapus');
  if (editingItem.openQty && state.lockedUntil) return toast('Barang berstok awal tidak bisa dihapus setelah tutup buku');
  if (!confirm('Hapus barang ini?')) return;
  log('hapus', 'barang', editingItem.id, editingItem.name);
  state.items = state.items.filter(x => x !== editingItem);
  $('itemDialog').close(); save();
};

/* Dialog vendor */
let editingVendor = null, afterVendor = null;
const VENDOR_FIELDS = {vName: 'name', vPic: 'pic', vPhone: 'phone', vEmail: 'email', vAddress: 'address', vNpwp: 'npwp', vBank: 'bank', vNote: 'note'};
function openVendor(id) {
  editingVendor = id ? vendorOf(id) : null;
  const v = editingVendor || {};
  $('vendorTitle').textContent = editingVendor ? 'Ubah Vendor / Supplier' : 'Vendor / Supplier Baru';
  Object.entries(VENDOR_FIELDS).forEach(([el, k]) => $(el).value = v[k] || '');
  $('vTerms').value = v.terms || '';
  $('vPkp').checked = !!v.pkp; $('vWapu').checked = !!v.wapu; $('vNoPph').checked = !!v.noPph;
  $('btnDeleteVendor').style.display = editingVendor ? '' : 'none';
  $('vendorDialog').showModal();
}
$('btnCancelVendor').onclick = () => $('vendorDialog').close();
$('vendorForm').onsubmit = e => {
  const fail = msg => { e.preventDefault(); toast(msg); };
  const name = $('vName').value.trim();
  if (!name) return fail('Isi nama vendor');
  if (state.vendors.some(x => x !== editingVendor && x.name.toLowerCase() === name.toLowerCase())) return fail('Vendor ini sudah ada');
  const data = {terms: Math.abs(parseInt($('vTerms').value) || 0), pkp: $('vPkp').checked, wapu: $('vWapu').checked, noPph: $('vNoPph').checked};
  Object.entries(VENDOR_FIELDS).forEach(([el, k]) => data[k] = $(el).value.trim().slice(0, k === 'address' || k === 'note' ? 300 : 120));
  const flags = `PKP ${data.pkp ? 'ya' : 'tidak'} · WAPU ${data.wapu ? 'ya' : 'tidak'} · bebas potong ${data.noPph ? 'ya' : 'tidak'}`;
  if (editingVendor) { Object.assign(editingVendor, data); log('ubah', 'vendor', editingVendor.id, data.name + ' · ' + flags); }
  else { editingVendor = {id: uid(), ...data}; state.vendors.push(editingVendor); log('tambah', 'vendor', editingVendor.id, data.name + ' · ' + flags); }
  save(); toast('Vendor tersimpan');
  if (afterVendor) { afterVendor(editingVendor); afterVendor = null; }
};
$('btnDeleteVendor').onclick = () => {
  if (!editingVendor) return;
  if (state.trades.some(t => t.vendorId === editingVendor.id)) return toast('Vendor sudah dipakai di pembelian, tidak bisa dihapus');
  if (!confirm('Hapus vendor ini?')) return;
  log('hapus', 'vendor', editingVendor.id, editingVendor.name);
  state.vendors = state.vendors.filter(x => x !== editingVendor);
  $('vendorDialog').close(); save();
};

/* Dialog jual/beli */
const tradeDebt = t => state.debts.find(d => d.tradeId === t.id);
const tradeReadOnly = t => {
  if (!t) return '';
  if (isLocked(t.date)) return lockMsg();
  if (retOf(t).length) return 'Sudah ada retur untuk transaksi ini. Hapus returnya dulu bila data ini perlu diubah.';
  const d = tradeDebt(t);
  return d && paidOf(d) > 0 ? 'Sudah ada pelunasan di Piutang/Utang. Hapus pelunasannya dulu bila data ini perlu diubah.' : '';
};
function tradeItems() { return state.items; }
function setTradeKind(k) {
  tradeKind = k;
  document.querySelectorAll('#tradeKindSeg button').forEach(b => b.classList.toggle('on', b.dataset.k === k));
  $('tCustWrap').style.display = k === 'sale' ? '' : 'none';
  $('tVendorWrap').style.display = k === 'sale' ? 'none' : '';
  $('tExtraWrap').style.display = k === 'sale' ? 'none' : '';
  ['tAddrWrap', 'tCustNpwpWrap', 'tPoWrap', 'tInvWrap', 'tPtrWrap'].forEach(id => $(id).style.display = k === 'sale' ? '' : 'none');
  $('tSaleTax').style.display = k === 'sale' ? 'flex' : 'none';
  $('tAccLabel').textContent = k === 'sale' ? 'Masuk ke akun' : 'Dibayar dari akun';
  if ($('tRef').dataset.auto === '1') refreshTradeRef();
  renderTradeLines();
}
const refreshTradeRef = () => { if ($('tDate').value) $('tRef').value = nextCode(tradeKind === 'sale' ? 'INV' : 'BL', $('tDate').value, state.trades.map(t => t.ref)); };
function setTradePay() {
  const credit = $('tPay').value === 'credit';
  $('tAccWrap').style.display = credit ? 'none' : '';
  $('tDueWrap').style.display = credit ? '' : 'none';
}
function renderTradeLines() {
  const items = tradeItems(), opts = () => items.map(i => el('option', {value: i.id}, i.name));
  $('tLines').replaceChildren(...tradeLines.map((l, n) => el('div', {class: 'tline', 'data-n': n},
    el('select', {class: 'tl-item', 'aria-label': 'Barang'}, el('option', {value: ''}, 'Pilih…'), opts()),
    el('input', {class: 'tl-qty', inputmode: 'decimal', placeholder: 'Jumlah', 'aria-label': 'Jumlah', value: l.qty ? String(l.qty).replace('.', ',') : ''}),
    el('input', {class: 'tl-price', inputmode: 'numeric', placeholder: tradeKind === 'sale' ? 'Harga jual' : 'Harga beli', 'aria-label': 'Harga', value: l.price ? l.price.toLocaleString('id-ID') : ''}),
    el('button', {type: 'button', class: 'btn sm danger', 'data-act': 'delLine', 'data-id': n, 'aria-label': 'Hapus baris'}, '✕'),
    tradeKind === 'sale' ? el('input', {class: 'tl-note', maxlength: 300, 'aria-label': 'Rincian di invoice', placeholder: 'Rincian di invoice (opsional, mis. no. penerbangan, PNR, no. tiket)', value: l.note || ''}) : null)));
  $('tLines').querySelectorAll('.tline').forEach((row, n) => { row.querySelector('.tl-item').value = tradeLines[n].itemId || ''; });
  tradeSummaryBox();
}
// Isian jual/beli dibaca per kelompok; urutan kunci objek sama dengan sebelumnya (data tersimpan identik)
Object.assign(DLG, {
  tradeHead: () => ({kind: tradeKind, date: $('tDate').value, ref: $('tRef').value.trim().slice(0, 40),
    lines: tradeLines.filter(l => l.itemId && l.qty > 0).map(DLG.tradeLineCopy), discount: parseMoney($('tDiscount').value),
    extra: tradeKind === 'purchase' ? parseMoney($('tExtra').value) : 0, pay: $('tPay').value === 'credit' ? 'credit' : 'cash'}),
  tradeParty: () => ({vendorId: tradeKind === 'purchase' ? $('tVendor').value || null : null, party: tradeKind === 'sale' ? $('tCust').value.trim().slice(0, 120) : '',
    accountId: $('tPay').value === 'credit' ? null : $('tAcc').value, due: $('tPay').value === 'credit' ? $('tDue').value : '', desc: $('tDesc').value.trim().slice(0, 500)}),
  tradeMeta: () => ({srcId: editingTrade?.srcId || tradeSrc?.srcId || null, whId: $('tWh').value || null, salesId: tradeKind === 'sale' ? $('tSales').value || null : null,
    wapu: tradeKind === 'sale' && $('tWapu').checked}),
  // Salinan baris: rincian invoice dibersihkan, dan hanya disimpan pada penjualan bila diisi
  tradeLineCopy(l) {
    const x = {...l}, note = tradeKind === 'sale' ? String(x.note ?? '').trim().slice(0, 300) : '';
    if (note) x.note = note; else delete x.note;
    return x;
  },
  INV_KEYS: ['subject', 'qrText', 'sign', 'cost'],
  tradeInvoice: () => (tradeKind === 'sale' ? invExtra({subject: $('tSubject').value, qrText: $('tQr').value, sign: $('tSign').checked, cost: $('tPtr').checked ? parseMoney($('tCost').value) : 0}) : {}),
  tradeTax: () => ({wapuKind: $('tWapuKind').value === 'gov' ? 'gov' : 'other', cut: tradeKind === 'sale' && $('tCut').checked, fpNo: $('tFpNo').value.trim().slice(0, 40), fpDate: $('tFpDate').value,
    poNo: tradeKind === 'sale' ? $('tPo').value.trim().slice(0, 60) : '', custAddr: tradeKind === 'sale' ? $('tCustAddr').value.trim().slice(0, 300) : '', custNpwp: tradeKind === 'sale' ? $('tCustNpwp').value.trim().slice(0, 30) : ''}),
});
function tradeDraft() {
  const inv = DLG.tradeInvoice();
  const d = {...(editingTrade || {id: 'draft', created: Date.now()}), ...DLG.tradeHead(), ...DLG.tradeParty(), ...DLG.tradeMeta(), ...DLG.tradeTax(), ...inv};
  DLG.INV_KEYS.forEach(k => { if (!(k in inv)) delete d[k]; });
  return Object.assign(d, taxCalc(d));
}
function tradeSummaryBox() {
  const d = tradeDraft(), total = tradeTotal(d), sale = d.kind === 'sale';
  const tax = () => [el('div', null, `DPP ${rp(total)} · PPN ${rp(d.ppn)}${d.wapu && d.ppn ? ' (dipungut WAPU, tidak ' + (sale ? 'diterima' : 'dibayar ke vendor') + ')' : ''}${d.pphParts.map(x => ` · ${PPH_LABEL[x.code]} ${String(x.rate).replace('.', ',')}% ${rp(x.amt)}`).join('')}`),
    el('div', null, `${sale ? 'Diterima' : 'Dibayar ke vendor'}: `, el('b', null, rp(tradePay(d)))),
    !sale && d.pph && !vendorOf(d.vendorId)?.npwp ? el('div', {class: 'out'}, 'Vendor belum punya NPWP di data: tarif pemotongan bisa lebih tinggi, periksa sebelum menyimpan.') : null];
  if (!sale || !DATE_RE.test(d.date)) { $('tSummary').replaceChildren(frag(tax())); return; }
  const r = stockCalc([...state.trades.filter(t => t !== editingTrade), d]), c = (r.cogs.get(d.id) || 0) + DLG.ptrCost(d), short = d.lines.filter(l => r.neg.has(l.itemId));
  $('tSummary').replaceChildren(frag(tax(), d.cost ? 'Diteruskan ke pemasok ' : 'HPP ', el('b', null, rp(c)), d.cost ? ' · Komisi ' : ' · Laba ', el('b', {class: total - c >= 0 ? 'in' : 'out'}, rp(total - c)), total ? ' (' + pct((total - c) / total * 100) + ')' : null,
    short.length ? el('div', {class: 'out'}, 'Stok tidak cukup: ' + short.map(l => itemOf(l.itemId)?.name ?? '').join(', ')) : null));
}
// Harga usulan saat barang dipilih: jual = harga jual (diskon pelanggan), beli = HPP rata-rata (atau harga awal bila stok kosong)
function suggestPrice(itemId) {
  const it = itemOf(itemId), s = M().stock.stock.get(itemId);
  return tradeKind === 'sale' ? custPrice(it?.price || 0, $('tCust').value) : s && s.qty ? Math.round(s.value / s.qty) : it?.openCost;
}
$('tLines').addEventListener('input', e => {
  const row = e.target.closest('.tline'); if (!row) return;
  const l = tradeLines[+row.dataset.n];
  if (e.target.classList.contains('tl-item')) {
    l.itemId = e.target.value;
    const price = suggestPrice(l.itemId);
    if (price && !l.price) { l.price = price; row.querySelector('.tl-price').value = price.toLocaleString('id-ID'); }
  } else if (e.target.classList.contains('tl-qty')) l.qty = parseQty(e.target.value);
  else if (e.target.classList.contains('tl-price')) { l.price = parseMoney(e.target.value); e.target.value = l.price ? l.price.toLocaleString('id-ID') : ''; }
  else if (e.target.classList.contains('tl-note')) l.note = e.target.value.slice(0, 300);
  tradeSummaryBox();
});
$('tPtr').onchange = () => { $('tCostWrap').style.display = $('tCostNote').style.display = $('tPtr').checked ? '' : 'none'; tradeSummaryBox(); };
['tDiscount', 'tExtra', 'tCost'].forEach(id => { moneyInput($(id)); $(id).addEventListener('input', tradeSummaryBox); });
$('tWapu').onchange = () => { $('tCut').checked = $('tWapu').checked && !state.tax.skb; $('tWapuKind').style.display = $('tWapu').checked ? '' : 'none'; tradeSummaryBox(); };
$('tCut').onchange = tradeSummaryBox;
$('tDate').onchange = () => { if ($('tRef').dataset.auto === '1') refreshTradeRef(); tradeSummaryBox(); };
$('tRef').oninput = () => { $('tRef').dataset.auto = ''; };
$('tPay').onchange = setTradePay;
$('tVendor').onchange = () => {
  const v = vendorOf($('tVendor').value);
  tradeSummaryBox();
  if (v?.terms) { $('tPay').value = 'credit'; setTradePay(); if ($('tDate').value) $('tDue').value = new Date(new Date($('tDate').value).getTime() + v.terms * 864e5).toISOString().slice(0, 10); }
};
document.querySelectorAll('#tradeKindSeg button').forEach(b => b.onclick = () => setTradeKind(b.dataset.k));
// Pemindai barcode mengetik kode lalu Enter; kode yang sama menambah jumlah
$('tScan').addEventListener('keydown', e => {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  const code = $('tScan').value.trim().toUpperCase(), it = state.items.find(i => i.code && i.code.toUpperCase() === code);
  $('tScan').value = '';
  if (!it) return toast('Kode barang tidak ditemukan');
  const same = tradeLines.find(l => l.itemId === it.id), blank = tradeLines.find(l => !l.itemId);
  if (same) same.qty = Math.round((same.qty + 1) * 1000) / 1000;
  else { const price = tradeKind === 'sale' ? custPrice(it.price, $('tCust').value) : it.openCost; if (blank) Object.assign(blank, {itemId: it.id, qty: 1, price}); else tradeLines.push({itemId: it.id, qty: 1, price}); }
  renderTradeLines();
});
$('btnAddLine').onclick = () => { tradeLines.push({itemId: '', qty: 1, price: 0}); renderTradeLines(); };
$('btnNewItem').onclick = () => {
  afterItem = it => { const empty = tradeLines.find(l => !l.itemId); const price = tradeKind === 'sale' ? it.price : it.openCost;
    if (empty) { empty.itemId = it.id; empty.price ||= price; } else tradeLines.push({itemId: it.id, qty: 1, price}); renderTradeLines(); };
  openItem();
};
$('btnNewVendor').onclick = () => {
  afterVendor = v => { fillSelect($('tVendor'), state.vendors, 'Pilih vendor', x => x.name); $('tVendor').value = v.id; $('tVendor').onchange(); };
  openVendor();
};
Object.assign(DLG, {
  tradeFields(t) {
    $('tDate').value = t.date; $('tDesc').value = t.desc || ''; $('tCust').value = t.party || '';
    $('tRef').dataset.auto = editingTrade ? '' : '1'; $('tRef').value = t.ref || '';
    $('tPay').value = t.pay; $('tDue').value = t.due || '';
    fillSelect($('tAcc'), state.accounts);
    fillSelect($('tVendor'), state.vendors, 'Pilih vendor', x => x.name);
    $('tVendor').value = t.vendorId || '';
    if (t.accountId) $('tAcc').value = t.accountId;
  },
  tradeTaxFields(t) {
    $('tWapu').checked = !!t.wapu && t.kind === 'sale'; $('tWapuKind').value = t.wapuKind || 'other'; $('tWapuKind').style.display = $('tWapu').checked ? '' : 'none'; $('tCut').checked = !!t.cut; $('tFpNo').value = t.fpNo || ''; $('tFpDate').value = t.fpDate || '';
  },
  tradeMoreFields(t) {
    $('tPo').value = t.poNo || ''; $('tCustAddr').value = t.custAddr || ''; $('tCustNpwp').value = t.custNpwp || '';
    $('tDiscount').value = t.discount ? t.discount.toLocaleString('id-ID') : '';
    $('tExtra').value = t.extra ? t.extra.toLocaleString('id-ID') : '';
    $('tSubject').value = t.subject || ''; $('tQr').value = t.qrText || ''; $('tSign').checked = !!t.sign;
    $('tPtr').checked = !!t.cost; $('tCost').value = t.cost ? t.cost.toLocaleString('id-ID') : ''; $('tPtr').onchange();
  },
  tradeSource(t) {
    $('custList').replaceChildren(...[...new Set([...state.customers.map(x => x.name), ...state.trades.filter(x => x.kind === 'sale' && x.party).map(x => x.party)])].map(p => el('option', {value: p})));
    tradeLines = t.lines.length ? t.lines.map(l => ({...l})) : [{itemId: '', qty: 1, price: 0}];
    if (editingTrade) tradeSrc = null;
    if (tradeSrc) { tradeLines = tradeSrc.lines.map(l => ({...l})); $('tCust').value = tradeSrc.party || ''; $('tCustAddr').value = tradeSrc.addr || ''; $('tCustNpwp').value = tradeSrc.npwp || ''; $('tVendor').value = tradeSrc.vendorId || ''; $('tPo').value = tradeSrc.ref || ''; }
  },
  tradeExtras(t) {
    fillSelect($('tSales'), state.salespeople, 'Tanpa tenaga penjual', x => x.name);
    $('tSalesWrap').style.display = state.salespeople.length && t.kind === 'sale' ? '' : 'none';
    $('tSales').value = t.salesId || '';
    fillSelect($('tWh'), state.warehouses, 'Gudang utama');
    $('tWhWrap').style.display = state.warehouses.length ? '' : 'none';
    $('tWh').value = t.whId || '';
  },
  tradeButtons(t, ro) {
    $('btnSaveTrade').style.display = ro ? 'none' : '';
    $('btnDeleteTrade').style.display = editingTrade && !ro ? '' : 'none';
    $('btnPrintTrade').style.display = editingTrade && t.kind === 'sale' ? '' : 'none';
    $('btnReturnTrade').style.display = editingTrade ? '' : 'none';
  },
  tradeReturns(t) {
    return editingTrade && retOf(t).length ? [el('h3', {style: 'font-size:13px;margin:14px 0 6px'}, 'Retur'), el('table', null, el('tbody', null, retOf(t).map(r => el('tr', null, el('td', null, fmtDate(r.date)), el('td', null, r.ref), el('td', {class: 'num'}, rp(r.dpp)),
      el('td', {class: 'num'}, el('button', {type: 'button', class: 'btn sm danger', 'data-act': 'delReturn', 'data-id': r.id}, 'Hapus'))))))] : [];
  },
});
function openTrade(id, kind) {
  if (!state.accounts.length) return toast('Tambahkan akun dulu di menu Atur');
  editingTrade = id ? state.trades.find(t => t.id === id) : null;
  const t = editingTrade || {kind: kind || 'sale', date: today(), pay: 'cash', lines: [], discount: 0, extra: 0};
  DLG.tradeFields(t);
  DLG.tradeTaxFields(t);
  DLG.tradeMoreFields(t);
  DLG.tradeSource(t);
  DLG.tradeExtras(t);
  setTradeKind(t.kind); setTradePay();
  const ro = tradeReadOnly(editingTrade), hargaBeli = DLG.costOnly(editingTrade);
  $('tradeTitle').textContent = editingTrade ? (t.kind === 'sale' ? 'Detail Penjualan' : 'Detail Pembelian') : 'Jual / Beli Baru';
  $('tradeNote').style.display = ro ? '' : 'none'; $('tradeNote').textContent = ro + (hargaBeli ? ' Harga beli perantara tetap bisa diisi atau dikoreksi.' : '');
  $('tradeForm').querySelectorAll('.bd input, .bd select, .bd textarea, .bd button').forEach(x => x.disabled = !!ro);
  if (hargaBeli) { $('tPtr').disabled = $('tCost').disabled = false; }
  document.querySelectorAll('#tradeKindSeg button').forEach(b => b.disabled = !!editingTrade);
  DLG.tradeButtons(t, ro);
  if (hargaBeli) $('btnSaveTrade').style.display = '';
  $('tReturns').replaceChildren(...DLG.tradeReturns(t));
  $('tradeDialog').showModal();
}
// Membuat atau memperbarui transaksi kas / piutang-utang yang menyertai jual beli
function postTrade(t) {
  const sale = t.kind === 'sale', total = tradePay(t), categoryId = tradeCat(t)?.id;
  const desc = (t.desc || `${sale ? 'Penjualan kepada' : 'Pembelian dari'} ${partyOf(t)}`).slice(0, 500);
  const tx = state.tx.find(x => x.tradeId === t.id), debt = tradeDebt(t);
  if (t.pay === 'cash') postTradeCash(tx, debt, {type: sale ? 'in' : 'out', date: t.date, ref: t.ref, amount: total, accountId: t.accountId, categoryId, toAccountId: null, desc, tradeId: t.id});
  else postTradeCredit(tx, debt, {kind: sale ? 'piutang' : 'utang', party: partyOf(t), ref: t.ref, date: t.date, due: t.due, amount: total, categoryId, desc, tradeId: t.id});
}
// Tunai: transaksi kas dibuat/diperbarui, tagihan lama (bila dulu kredit) dihapus
function postTradeCash(tx, debt, data) {
  if (debt) state.debts = state.debts.filter(d => d !== debt);
  if (tx) DLG.txUbah(tx, data); else state.tx.push({id: uid(), created: Date.now(), ...data});
}
// Kredit: piutang/utang dibuat/diperbarui, transaksi kas lama (bila dulu tunai) dihapus
function postTradeCredit(tx, debt, data) {
  if (tx) DLG.txHapus(x => x === tx);
  if (debt) Object.assign(debt, data); else state.debts.push({id: uid(), created: Date.now(), ...data});
}
$('btnCancelTrade').onclick = () => $('tradeDialog').close();
$('tCust').addEventListener('change', () => { const c = state.customers.find(x => x.name === $('tCust').value.trim()); if (c) { $('tCustAddr').value ||= c.address; $('tCustNpwp').value ||= c.npwp; $('tWapu').checked = c.wapu; $('tWapu').onchange(); } });
// Event close dikirim pada frame berikutnya: bila dialog sudah dibuka lagi (mis. 'Terima barang' dari PO), event yang basi
// tidak boleh menghapus sumber dokumen milik dialog yang baru (uji regresi di uji-erp.js, flake 2026-11-23)
$('tradeDialog').addEventListener('close', () => { if (!$('tradeDialog').open) tradeSrc = null; });
// Pesan galat isian jual/beli, atau '' bila sah (urutan = urutan pesan yang tampil)
Object.assign(DLG, {
  tradeError(d) {
    if (!DATE_RE.test(d.date)) return 'Isi tanggal';
    if (isLocked(d.date)) return lockMsg();
    if (!d.ref) return 'No. bukti wajib diisi';
    if (state.trades.some(t => t !== editingTrade && t.ref === d.ref) || state.tx.some(t => t.ref === d.ref && t.tradeId !== d.id)) return `No. bukti ${d.ref} sudah dipakai`;
    return '';
  },
  tradeItemsError(d) {
    if (d.kind === 'purchase' && !d.vendorId) return 'Pilih vendor/supplier';
    if (!d.lines.length) return 'Tambahkan minimal satu barang';
    if (tradeTotal(d) <= 0 || tradePay(d) <= 0) return 'Total harus lebih dari 0';
    return '';
  },
  tradePayError(d) {
    if (d.pay === 'credit' && d.kind === 'sale' && !d.party) return 'Isi nama pelanggan untuk penjualan kredit';
    if (d.pay === 'credit' && d.due && d.due < d.date) return 'Jatuh tempo tidak boleh sebelum tanggal';
    if (d.pay === 'cash' && !d.accountId) return 'Pilih akun kas/bank';
    return '';
  },
  // Batas kredit pelanggan: '' bila boleh disimpan (pimpinan/keuangan menyetujui), selain itu pesan penolakan
  tradeCredit(cand) {
    const credit = creditProblem(cand);
    if (!credit) return '';
    if (!canApprove()) return credit + '. Perlu persetujuan pimpinan atau keuangan.';
    if (!confirm(credit + '. Tetap simpan?')) return 'Dibatalkan';
    return '';
  },
  tradeStore(cand, id) {
    if (editingTrade) {
      const before = tradeSummary(editingTrade);
      DLG.INV_KEYS.forEach(k => { if (!(k in cand)) delete editingTrade[k]; });
      Object.assign(editingTrade, cand);
      postTrade(editingTrade);
      log('ubah', 'jual beli', id, `${before} ⇒ ${tradeSummary(editingTrade)}`);
    } else {
      state.trades.push(cand);
      postTrade(cand);
      log('tambah', 'jual beli', id, tradeSummary(cand));
    }
  },
});
$('tradeForm').onsubmit = e => {
  const fail = msg => { e.preventDefault(); toast(msg); };
  if (tradeReadOnly(editingTrade)) return DLG.costOnly(editingTrade) ? DLG.costSave(e) : fail(tradeReadOnly(editingTrade));
  const d = tradeDraft();
  const err = DLG.tradeError(d) || DLG.tradeItemsError(d) || DLG.tradePayError(d) || DLG.costFormError(d);
  if (err) return fail(err);
  if (DLG.ptrTanya(e, d)) return;
  const id = editingTrade?.id || uid(), cand = {...d, id};
  const r = stockCalc([...state.trades.filter(t => t !== editingTrade), cand]);
  if (r.neg.size) return fail('Stok tidak cukup: ' + [...r.neg].map(x => itemOf(x)?.name).join(', '));
  const block = DLG.tradeCredit(cand);
  if (block) return fail(block);
  DLG.tradeStore(cand, id);
  save(); toast(`${d.kind === 'sale' ? 'Penjualan' : 'Pembelian'} tersimpan · ${d.ref}`);
};
$('btnDeleteTrade').onclick = () => {
  const t = editingTrade;
  if (!t || tradeReadOnly(t)) return toast(tradeReadOnly(t) || 'Tidak bisa dihapus');
  if (stockCalc(state.trades.filter(x => x !== t)).neg.size) return toast('Pembelian ini sudah terjual; hapus penjualannya dulu.');
  const reason = askReason('menghapus jual/beli'); if (!reason) return;
  log('hapus', 'jual beli', t.id, `${tradeSummary(t)} · alasan: ${reason}`);
  DLG.txHapus(x => x.tradeId === t.id);
  state.debts = state.debts.filter(x => x.tradeId !== t.id);
  state.trades = state.trades.filter(x => x !== t);
  $('tradeDialog').close(); save(); toast('Data dihapus (tercatat di jejak audit)');
};
$('btnPrintTrade').onclick = () => { if (editingTrade) printInvoice(editingTrade); };
$('btnNewSale').onclick = () => openTrade(null, 'sale');
$('btnNewBuy').onclick = () => openTrade(null, 'purchase');
$('btnAddItem').onclick = () => { afterItem = null; openItem(); };
$('btnAddVendor').onclick = () => { afterVendor = null; openVendor(); };

/* Retur: membalik penjualan/pembelian sebagian atau seluruhnya, dengan PPN dan PPh yang sebanding */
const retOf = t => state.returns.filter(r => r.origId === t.id);
const retQty = (t, idx) => retOf(t).reduce((s, r) => s + r.lines.filter(l => l.idx === idx).reduce((x, l) => x + l.qty, 0), 0);
function retCalc(t, lines) {
  const sub = t.lines.reduce((s, l) => s + l.qty * l.price, 0) || 1, total = tradeTotal(t);
  const dpp = Math.round(lines.reduce((s, l) => s + l.qty * t.lines[l.idx].price, 0) * total / sub), f = total ? dpp / total : 0;
  return {dpp, ppn: Math.round(t.ppn * f), pph: Math.round(t.pph * f), wapu: t.wapu, ppnCredit: t.ppnCredit};
}
let returningTrade = null;
function retDraftLines() {
  return [...$('retLines').querySelectorAll('input')].map(x => ({idx: +x.dataset.idx, itemId: returningTrade.lines[+x.dataset.idx].itemId, qty: parseQty(x.value)})).filter(l => l.qty > 0);
}
function retRefresh() {
  const t = returningTrade, lines = retDraftLines(), c = retCalc(t, lines), sale = t.kind === 'sale';
  $('retAccWrap').style.display = $('retSettle').value === 'cash' ? '' : 'none';
  $('retSummary').replaceChildren(`DPP ${rp(c.dpp)} · PPN ${rp(c.ppn)}${c.pph ? ' · PPh ' + rp(c.pph) : ''}`, el('br'), `${$('retSettle').value === 'cash' ? (sale ? 'Uang dikembalikan ke pembeli' : 'Uang diterima dari vendor') : (sale ? 'Mengurangi piutang' : 'Mengurangi utang')}: `, el('b', null, rp(retPay(c))));
}
function openReturn(t) {
  returningTrade = t;
  const sale = t.kind === 'sale', debt = tradeDebt(t), open = debt && remainOf(debt) > 0;
  $('retTitle').textContent = `${sale ? 'Retur Penjualan' : 'Retur Pembelian'} · ${t.ref}`;
  $('retDate').value = today();
  $('retRef').value = nextCode(sale ? 'RJ' : 'RB', today(), state.returns.map(r => r.ref));
  fillSelect($('retAcc'), state.accounts);
  if (t.accountId) $('retAcc').value = t.accountId;
  $('retSettle').replaceChildren(...(open ? [el('option', {value: 'debt'}, `Kurangi ${sale ? 'piutang' : 'utang'} (nota retur)`)] : []), el('option', {value: 'cash'}, sale ? 'Kembalikan uang' : 'Terima pengembalian uang'));
  $('retDesc').value = '';
  $('retLines').replaceChildren(...t.lines.map((l, n) => { const left = Math.round((l.qty - retQty(t, n)) * 1000) / 1000, it = itemOf(l.itemId); return el('label', {class: 'f'}, `${it?.name ?? ''}: sisa ${fmtQty(left)} ${it?.unit ?? ''}`, el('input', {'data-idx': n, 'data-max': left, inputmode: 'decimal', placeholder: 'Jumlah diretur', disabled: left <= 0})); }));
  retRefresh();
  $('retDialog').showModal();
}
$('retLines').addEventListener('input', retRefresh);
$('retSettle').onchange = retRefresh;
$('retDate').onchange = () => { $('retRef').value = nextCode(returningTrade.kind === 'sale' ? 'RJ' : 'RB', $('retDate').value || today(), state.returns.map(r => r.ref)); };
$('btnCancelRet').onclick = () => $('retDialog').close();
$('btnReturnTrade').onclick = () => { if (editingTrade) { const t = editingTrade; $('tradeDialog').close(); openReturn(t); } };
Object.assign(DLG, {
  // Pesan galat isian retur, atau '' bila sah (urutan = urutan pesan yang tampil)
  retError(t, date, ref, lines) {
    if (!DATE_RE.test(date)) return 'Isi tanggal retur';
    if (date < t.date) return 'Tanggal retur tidak boleh sebelum tanggal transaksi';
    if (isLocked(date)) return lockMsg();
    if (!ref) return 'No. bukti wajib diisi';
    if (state.returns.some(r => r.ref === ref) || state.tx.some(x => x.ref === ref)) return `No. bukti ${ref} sudah dipakai`;
    if (!lines.length) return 'Isi jumlah yang diretur';
    if ([...$('retLines').querySelectorAll('input')].some(x => parseQty(x.value) > +x.dataset.max)) return 'Jumlah retur melebihi sisa';
    return '';
  },
  retRecord: (t, date, ref, lines, settle) => ({id: uid(), created: Date.now(), kind: t.kind, origId: t.id, date, ref, lines, settle,
    accountId: settle === 'cash' ? $('retAcc').value : null, debtId: null, desc: $('retDesc').value.trim().slice(0, 500), ...retCalc(t, lines)}),
  // Nilai retur dan sisa tagihan; nota retur dikaitkan ke tagihannya
  retDebtError(r, pay, debt) {
    if (pay <= 0) return 'Nilai retur harus lebih dari 0';
    if (r.settle === 'debt') {
      if (!debt || pay > remainOf(debt)) return 'Nilai retur melebihi sisa tagihan; pilih pengembalian uang';
      r.debtId = debt.id;
    }
    return '';
  },
  retPost(t, r, pay) {
    const {date, ref, settle} = r;
    state.returns.push(r);
    if (settle === 'cash') state.tx.push({id: uid(), created: Date.now(), type: t.kind === 'sale' ? 'out' : 'in', date, ref, amount: pay, accountId: r.accountId, categoryId: tradeCat(t)?.id, toAccountId: null, desc: `Retur ${t.ref}`, returnId: r.id});
    log('tambah', 'retur', r.id, `${ref} · ${date} · retur ${t.ref} · DPP ${rp(r.dpp)} · PPN ${rp(r.ppn)} · ${settle === 'cash' ? 'uang' : 'nota retur'}`);
  },
});
$('retForm').onsubmit = e => {
  const fail = msg => { e.preventDefault(); toast(msg); };
  const t = returningTrade, date = $('retDate').value, ref = $('retRef').value.trim().slice(0, 40), lines = retDraftLines(), settle = $('retSettle').value === 'debt' ? 'debt' : 'cash';
  const err = DLG.retError(t, date, ref, lines);
  if (err) return fail(err);
  const r = DLG.retRecord(t, date, ref, lines, settle);
  const pay = retPay(r), debt = tradeDebt(t);
  const bad = DLG.retDebtError(r, pay, debt);
  if (bad) return fail(bad);
  const chk = stockCalc(state.trades, state.items, [...state.returns, r]);
  if (chk.neg.size) return fail('Stok tidak cukup untuk diretur: ' + [...chk.neg].map(x => itemOf(x)?.name).join(', '));
  DLG.retPost(t, r, pay);
  save(); toast('Retur tersimpan · ' + ref);
};
function delReturn(id) {
  const r = state.returns.find(x => x.id === id); if (!r) return;
  if (isLocked(r.date)) return toast(lockMsg());
  const rest = state.returns.filter(x => x !== r);
  if (stockCalc(state.trades, state.items, rest).neg.size) return toast('Barang retur ini sudah terjual lagi; retur tidak bisa dihapus.');
  const reason = askReason('menghapus retur'); if (!reason) return;
  log('hapus', 'retur', r.id, `${r.ref} · ${r.date} · ${rp(r.dpp)} · alasan: ${reason}`);
  state.returns = rest;
  DLG.txHapus(t => t.returnId === r.id);
  document.querySelectorAll('dialog[open]').forEach(x => x.close());
  save(); toast('Retur dihapus (tercatat di jejak audit)');
}

/* Stok opname: mencocokkan stok buku dengan hitungan fisik; selisihnya menjadi beban atau pengurang beban */
function opRows() {
  const date = $('opDate').value || today(), st = stockAsOf(date), multi = state.warehouses.length > 0, wh = whStock().get($('opWh').value) || new Map();
  const book = i => multi ? wh.get(i.id) || 0 : st.get(i.id).qty;
  $('opWhWrap').style.display = multi ? '' : 'none';
  const ops = state.items.filter(i => st.has(i.id)).sort((a, b) => a.name.localeCompare(b.name));
  $('opLines').replaceChildren(...(ops.length ? ops.map(i => el('label', {class: 'f'}, `${i.name}: buku ${fmtQty(book(i))} ${i.unit ?? ''}`, el('input', {'data-id': i.id, 'data-book': book(i), inputmode: 'decimal', placeholder: 'Hitungan fisik'}))) : [el('div', {class: 'empty'}, 'Belum ada barang.')]));
  opRefresh();
}
function opDraft() {
  return [...$('opLines').querySelectorAll('input')].filter(x => x.value.trim() !== '').map(x => { const counted = parseQty(x.value); return {itemId: x.dataset.id, counted, diff: Math.round((counted - +x.dataset.book) * 1000) / 1000}; });
}
function opRefresh() {
  const lines = opDraft(), a = {id: 'draft', created: Date.now(), date: $('opDate').value || today(), lines}, v = stockCalc(state.trades, state.items, state.returns, [...state.adjusts, a]).adj.get('draft') || 0;
  $('opSummary').replaceChildren(...(lines.length ? [`${lines.length} barang dihitung, ${lines.filter(l => l.diff).length} selisih. ${v < 0 ? 'Kekurangan' : 'Kelebihan'} senilai `, el('b', {class: v < 0 ? 'out' : 'in'}, rp(Math.abs(v)))] : ['Isi hitungan fisik barang yang dihitung; barang yang dikosongkan tidak dianggap dihitung.']));
}
$('opLines').addEventListener('input', opRefresh);
$('opWh').onchange = opRows;
$('opDate').onchange = () => { opRows(); $('opRef').value = nextCode('OP', $('opDate').value || today(), state.adjusts.map(a => a.ref)); };
$('btnCancelOp').onclick = () => $('opDialog').close();
$('btnOpname').onclick = () => {
  if (!state.items.some(i => i.kind === 'barang')) return toast('Belum ada barang');
  $('opDate').value = today(); $('opDesc').value = '';
  fillSelect($('opWh'), state.warehouses, 'Gudang utama'); $('opWh').value = '';
  $('opRef').value = nextCode('OP', today(), state.adjusts.map(a => a.ref));
  opRows(); $('opDialog').showModal();
};
$('opForm').onsubmit = e => {
  const fail = msg => { e.preventDefault(); toast(msg); };
  const date = $('opDate').value, ref = $('opRef').value.trim().slice(0, 40), lines = opDraft();
  if (!DATE_RE.test(date)) return fail('Isi tanggal opname');
  if (isLocked(date)) return fail(lockMsg());
  if (!ref) return fail('No. bukti wajib diisi');
  if (!lines.length) return fail('Isi hitungan fisik minimal satu barang');
  const a = {id: uid(), created: Date.now(), date, ref, desc: $('opDesc').value.trim().slice(0, 500), lines, whId: $('opWh').value || null};
  if (stockCalc(state.trades, state.items, state.returns, [...state.adjusts, a]).neg.size) return fail('Stok jadi minus karena ada penjualan setelah tanggal ini; periksa tanggal opname');
  state.adjusts.push(a);
  log('tambah', 'opname', a.id, `${ref} · ${date} · ${lines.map(l => `${itemOf(l.itemId)?.name} ${l.diff > 0 ? '+' : ''}${l.diff}`).join(', ')}`.slice(0, 500));
  save(); toast('Stok opname tersimpan · ' + ref);
};
function delAdjust(id) {
  const a = state.adjusts.find(x => x.id === id); if (!a) return;
  if (isLocked(a.date)) return toast(lockMsg());
  const rest = state.adjusts.filter(x => x !== a);
  if (stockCalc(state.trades, state.items, state.returns, rest).neg.size) return toast('Stok jadi minus bila opname ini dihapus.');
  const reason = askReason('menghapus stok opname'); if (!reason) return;
  log('hapus', 'opname', a.id, `${a.ref} · ${a.date} · alasan: ${reason}`);
  state.adjusts = rest; save(); toast('Opname dihapus (tercatat di jejak audit)');
}
// Tombol Enter/Go di HP tidak boleh langsung menyimpan form yang panjang
['tradeForm', 'empForm', 'runForm', 'retForm', 'opForm'].forEach(id => {
  $(id).dataset.noenter = '1';
  $(id).addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('input, select')) e.preventDefault(); });
});
Object.assign(ACTIONS, {delReturn, delAdjust, moreTrade: () => { tradeLimit += TX_PAGE; renderTrade(); }});

/* Kompensasi PPN: tiap masa yang sudah lewat, PPN masukan mengurangi PPN keluaran; lebihnya dibawa ke masa berikutnya */
// PPN keluaran (penjualan bukan WAPU) dan masukan (pembelian yang bisa dikreditkan) per masa; retur mengurangi
function ppnByMonth() {
  const by = new Map(), get = ym => { if (!by.has(ym)) by.set(ym, {out: 0, in: 0}); return by.get(ym); };
  for (const t of state.trades) {
    if (t.kind === 'sale' && !t.wapu) get(t.date.slice(0, 7)).out += t.ppn;
    if (t.kind === 'purchase' && t.ppnCredit) get(t.date.slice(0, 7)).in += t.ppn;
  }
  ppnReturns(get);
  return by;
}
function ppnReturns(get) {
  for (const r of state.returns) {
    if (r.kind === 'sale' && !r.wapu) get(r.date.slice(0, 7)).out -= r.ppn;
    if (r.kind === 'purchase' && r.ppnCredit) get(r.date.slice(0, 7)).in -= r.ppn;
  }
}
function ppnMasa() {
  const by = ppnByMonth(), keys = [...by.keys()].sort(), now = today().slice(0, 7), rows = [];
  if (!keys.length) return rows;
  let carry = 0;
  for (let ym = keys[0], n = 0; ym <= (keys.at(-1) > now ? keys.at(-1) : now) && n < 600; ym = addMonths(ym, 1), n++) {
    const m = by.get(ym) || {out: 0, in: 0}, closed = ym < now, avail = Math.max(0, m.in + carry), offset = closed ? Math.min(Math.max(0, m.out), avail) : 0;
    rows.push({ym, out: m.out, in: m.in, carry, offset, pay: Math.max(0, m.out - offset), closed});
    if (closed) carry = avail - offset;
  }
  return rows;
}

/* Ekspor faktur keluaran ke XML impor Coretax (Pajak Keluaran → Impor Data) */
const tin16 = s => { const d = String(s || '').replace(/\D/g, ''); return d.length === 16 ? d : d.length === 15 ? '0' + d : ''; };
function coretaxXml(ym) {
  const T = state.tax, seller = tin16(state.company.npwp);
  if (!seller) return {err: 'Isi NPWP perusahaan (16 digit) di menu Atur'};
  const nitku = /^\d{22}$/.test(state.company.nitku) ? state.company.nitku : seller + '000000';
  const num = n => String(Math.round(n * 100) / 100), x = esc;
  const list_ = state.trades.filter(t => t.kind === 'sale' && t.ppn > 0 && (t.fpDate || t.date).startsWith(ym));
  const skipped = list_.filter(t => !tin16(t.custNpwp)), ok = list_.filter(t => tin16(t.custNpwp));
  const invoices = ok.map(t => {
    const sub = t.lines.reduce((s, l) => s + l.qty * l.price, 0) || 1, buyer = tin16(t.custNpwp);
    const goods = t.lines.filter(l => TAX_TYPES[itemOf(l.itemId)?.taxType]?.ppn !== false).map(l => {
      const it = itemOf(l.itemId), ty = TAX_TYPES[it?.taxType] || TAX_TYPES.bkp, gross = l.qty * l.price, disc = t.discount * gross / sub, base = gross - disc;
      const other = ty.lux ? base : base * T.dppNum / T.dppDen;
      return `<GoodService><Opt>${ty.kind === 'jasa' ? 'B' : 'A'}</Opt><Code>000000</Code><Name>${x(it?.name)}</Name><Unit>UM.0033</Unit><Price>${num(l.price)}</Price><Qty>${num(l.qty)}</Qty><TotalDiscount>${num(disc)}</TotalDiscount><TaxBase>${num(base)}</TaxBase><OtherTaxBase>${num(other)}</OtherTaxBase><VATRate>${T.ppnRate}</VATRate><VAT>${num(other * T.ppnRate / 100)}</VAT><STLGRate>0</STLGRate><STLG>0</STLG></GoodService>`;
    }).join('');
    return `<TaxInvoice><TaxInvoiceDate>${t.fpDate || t.date}</TaxInvoiceDate><TaxInvoiceOpt>Normal</TaxInvoiceOpt><TrxCode>${t.wapu ? (t.wapuKind === 'gov' ? '02' : '03') : '04'}</TrxCode><AddInfo/><CustomDoc/><CustomDocMonthYear/><RefDesc>${x(t.ref)}</RefDesc><FacilityStamp/><SellerIDTKU>${nitku}</SellerIDTKU><BuyerTin>${buyer}</BuyerTin><BuyerDocument>TIN</BuyerDocument><BuyerCountry>IDN</BuyerCountry><BuyerDocumentNumber>-</BuyerDocumentNumber><BuyerName>${x(partyOf(t))}</BuyerName><BuyerAdress>${x(t.custAddr)}</BuyerAdress><BuyerEmail/><BuyerIDTKU>${buyer}000000</BuyerIDTKU><ListOfGoodService>${goods}</ListOfGoodService></TaxInvoice>`;
  });
  return {count: ok.length, skipped, xml: `<?xml version="1.0" encoding="utf-8" ?>\n<TaxInvoiceBulk xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="TaxInvoice.xsd"><TIN>${seller}</TIN><ListOfTaxInvoice>${invoices.join('')}</ListOfTaxInvoice></TaxInvoiceBulk>`};
}
$('btnCoretax').onclick = () => {
  const ym = /^\d{4}-\d{2}$/.test($('xMasa').value) ? $('xMasa').value : today().slice(0, 7), r = coretaxXml(ym);
  if (r.err) return toast(r.err);
  if (r.skipped.length) alert(`${r.skipped.length} faktur tidak ikut karena NPWP pelanggan kosong atau tidak valid: ${r.skipped.map(t => t.ref).join(', ')}`);
  if (!r.count) return toast('Tidak ada faktur keluaran yang bisa diekspor pada masa ini');
  download(r.xml, `faktur-keluaran-${ym}.xml`, 'application/xml');
  toast(`${r.count} faktur diekspor. Impor di Coretax: e-Faktur → Pajak Keluaran → Impor Data.`);
};

/* Pengaturan pajak jual beli */
const TAX_PCT = {xPpn: 'ppnRate', x22: 'pph22', x23: 'pph23', x23r: 'pph23r', x42k: 'pph42k', x42s: 'pph42s'};
function renderTaxRules() {
  const T = state.tax;
  $('xPkp').checked = T.pkp; $('xSkb').checked = T.skb; $('xNum').value = T.dppNum; $('xDen').value = T.dppDen;
  Object.entries(TAX_PCT).forEach(([id, k]) => { if (document.activeElement !== $(id)) $(id).value = String(T[k]).replace('.', ','); });
}
$('btnSaveTax').onclick = () => {
  const T = state.tax, before = JSON.stringify(T);
  T.pkp = $('xPkp').checked; T.skb = $('xSkb').checked;
  const n = +$('xNum').value, d = +$('xDen').value;
  if (n > 0 && d > 0) { T.dppNum = n; T.dppDen = d; }
  Object.entries(TAX_PCT).forEach(([id, k]) => T[k] = cleanPct($(id).value.replace(',', '.'), T[k]));
  if (before !== JSON.stringify(T)) log('ubah', 'pajak', '', `PKP ${T.pkp ? 'ya' : 'tidak'}, PPN ${T.ppnRate}% × ${T.dppNum}/${T.dppDen}, PPh 22 ${T.pph22}%, PPh 23 ${T.pph23}%, final konstruksi ${T.pph42k}%, final sewa ${T.pph42s}%`);
  save(); toast('Pengaturan pajak tersimpan');
};
function setorPajak(acc, label) {
  const amt = Math.max(0, journalBal(acc));
  openTx(); setTxType('out');
  $('txCat').value = sysCat(acc.code)?.id || '';
  $('txAmount').value = amt ? amt.toLocaleString('id-ID') : '';
  $('txDesc').value = `Setoran ${label} (isi NTPN/kode bayar)`;
}
$('btnSetorPpn').onclick = () => setorPajak(ACC_PPN, 'PPN');
$('btnSetorPot').onclick = () => setorPajak(ACC_PPH_POT, 'PPh potput');
$('btnSetorWapu').onclick = () => setorPajak(ACC_PPN_WAPU, 'PPN WAPU');

/* Invoice: susunan baku penagihan B2B: identitas penjual & pembeli, nomor dan tanggal, rincian, pajak, jumlah terhutang, cara bayar, tanda tangan */
// Invoice cetak (format disetujui pengguna, P-0094): kepala bergaris merek, Ditagihkan kepada | Perihal, tabel No./Uraian/Jumlah
// dengan rincian kecil per pos, TOTAL - Dibayar (tiap pelunasan) = KEKURANGAN, terbilang, QR opsional, TTD & stempel bila dicentang
Object.assign(DLG, {
  invNums(t) {
    const debt = tradeDebt(t), total = tradeTotal(t), retAmt = retOf(t).reduce((s, r) => s + retPay(r), 0), due = tradePay(t) - retAmt;
    return {debt, total, retAmt, due};
  },
  // Pelunasan yang terhubung ke invoice: pembayaran piutangnya (kredit) atau transaksi kas penjualannya (tunai)
  invPays(t) {
    const debt = tradeDebt(t), list = debt ? debtTx(debt) : state.tx.filter(x => x.tradeId === t.id);
    return list.slice().sort((x, y) => cmpText(x.date, y.date)).map(x => ({date: x.date, how: accName(x.accountId), ref: x.ref, amt: x.amount, acc: x.accountId}));
  },
  inv2Head(t, st) {
    const c = state.company;
    return el('div', {class: 'inv2-head'},
      el('div', {class: 'inv2-co'}, logoEl(56), el('div', null, el('b', null, c.name || 'Nama Perusahaan'), DLG.inv2Contact(c))),
      el('div', {class: 'inv2-title'}, el('h1', null, 'INVOICE'), el('div', null, 'No.: ', el('b', null, t.ref)), DLG.inv2Status(st), el('div', null, 'Tanggal: ' + fmtDate(t.date))));
  },
  inv2Contact(c) {
    const kontak = [c.phone ? 'Telp/WA ' + c.phone : '', c.email].filter(Boolean).join(' · ');
    return el('div', {class: 'inv2-small'}, c.address ? [c.address, el('br')] : null, kontak);
  },
  // Status pelunasan: LUNAS (hijau) bila tak ada kekurangan, selain itu SEBAGIAN DIBAYAR / BELUM DIBAYAR (merah)
  inv2StatusOf: (kurang, paidSum) => (kurang <= 0 ? 'lunas' : paidSum > 0 ? 'sebagian' : 'belum'),
  INV2_STATUS: {lunas: 'LUNAS', sebagian: 'SEBAGIAN DIBAYAR', belum: 'BELUM DIBAYAR'},
  inv2Status: st => el('div', {class: 'inv2-status ' + st}, DLG.INV2_STATUS[st]),
  inv2Info(t) {
    const kv = [['Jatuh tempo', t.pay === 'credit' ? (t.due ? fmtDate(t.due) : 'Sesuai kesepakatan') : 'Saat diterima'], ['No. PO / kontrak', t.poNo], ['No. faktur pajak', t.fpNo]].filter(x => x[1]);
    return kv.map(([k, v]) => k + ': ' + v).join(' · ');
  },
  inv2Parties(t) {
    return el('div', {class: 'inv2-two'},
      el('div', null, el('div', {class: 'inv2-lbl'}, 'Ditagihkan kepada'), el('b', null, partyOf(t)), t.custAddr ? [el('br'), t.custAddr] : null, t.custNpwp ? [el('br'), 'NPWP ' + t.custNpwp] : null),
      el('div', null, t.subject ? [el('div', {class: 'inv2-lbl'}, 'Perihal'), el('div', null, t.subject)] : null,
        el('div', {class: 'inv2-small', style: 'margin-top:6px'}, DLG.inv2Info(t))));
  },
  inv2Row: (no, label, amt, cls, sub) => el('tr', cls ? {class: cls} : null, el('td', null, no), el('td', null, label, sub ? [el('br'), el('span', {class: 'inv2-small'}, sub)] : null), el('td', {class: 'rp'}, amt)),
  inv2Neg: v => '− ' + rp(v),
  inv2Item(l) {
    const it = itemOf(l.itemId), name = it?.name ?? '';
    return l.qty === 1 ? name : `${name} — ${fmtQty(l.qty)} ${it?.unit ?? ''} × ${rp(l.price)}`;
  },
  // Potongan dan pajak (hanya bila ada) di antara pos dan TOTAL
  inv2Adjust(t) {
    const row = DLG.inv2Row, neg = DLG.inv2Neg, T = state.tax;
    return [t.discount ? row('', 'Diskon', neg(t.discount)) : null,
      t.ppn ? row('', `PPN ${T.ppnRate}%`, rp(t.ppn)) : null,
      t.wapu && t.ppn ? row('', 'PPN dipungut pembeli (WAPU)', neg(t.ppn)) : null,
      ...t.pphParts.map(x => row('', `${PPH_LABEL[x.code]} ${String(x.rate).replace('.', ',')}%`, neg(x.amt)))];
  },
  // Retur yang uangnya dikembalikan tunai (transaksi keluar ber-returnId), agar tabel tetap berjumlah benar
  invRefunds(t) {
    const ids = new Set(retOf(t).filter(r => r.settle === 'cash').map(r => r.id));
    return state.tx.filter(x => ids.has(x.returnId)).sort((x, y) => cmpText(x.date, y.date)).map(x => ({date: x.date, how: accName(x.accountId), ref: x.ref, amt: x.amount}));
  },
  // Nilai, pembayaran, dan kekurangan satu invoice; dipakai cetakan dan ekspor Excel
  invKeadaan(t) {
    const n = DLG.invNums(t), pays = DLG.invPays(t), refunds = DLG.invRefunds(t), paidSum = pays.reduce((s, p) => s + p.amt, 0);
    const back = refunds.reduce((s, p) => s + p.amt, 0);
    return {n, pays, refunds, paidSum, kurang: n.debt ? Math.max(0, remainOf(n.debt)) : Math.max(0, n.due - paidSum + back)};
  },
  inv2Table(t, n, pays, kurang, refunds) {
    const row = DLG.inv2Row, neg = DLG.inv2Neg;
    return el('table', null, el('tbody', null,
      el('tr', null, el('th', {style: 'width:6%'}, 'No.'), el('th', null, 'Uraian'), el('th', {class: 'rp', style: 'width:22%'}, 'Jumlah')),
      t.lines.map((l, i) => row(i + 1, DLG.inv2Item(l), rp(l.qty * l.price), null, l.note)),
      DLG.inv2Adjust(t),
      row('', 'TOTAL', rp(n.due + n.retAmt), 'inv2-total'),
      n.retAmt ? row('', 'Retur', neg(n.retAmt)) : null,
      pays.map(p => row('', 'Dibayar', neg(p.amt), null, [fmtDate(p.date), p.how, p.ref ? 'No. transaksi ' + p.ref : ''].filter(Boolean).join(' · '))),
      refunds.map(p => row('', 'Dikembalikan (retur)', '+ ' + rp(p.amt), null, [fmtDate(p.date), p.how, p.ref ? 'No. bukti ' + p.ref : ''].filter(Boolean).join(' · '))),
      row('', 'KEKURANGAN', kurang > 0 ? rp(kurang) : 'LUNAS', 'inv2-total')));
  },
  // Terbilang kekurangan (atau total bila belum ada pembayaran); rekening tujuan bila masih ada kekurangan; catatan hanya bila diisi
  inv2Kata: (kurang, paidSum, n) => [kurang > 0 ? (paidSum > 0 ? 'Terbilang kekurangan: ' : 'Terbilang: ') : (n.retAmt ? 'Terbilang (setelah retur): ' : 'Terbilang: '), terbilang(kurang > 0 ? kurang : n.due) + '.'],
  inv2Notes(t, kurang, paidSum, n) {
    const c = state.company, note = t.desc || c.invoiceNote, [label, kata] = DLG.inv2Kata(kurang, paidSum, n);
    return el('div', {class: 'inv2-ket'},
      el('div', null, el('b', null, label), kata),
      c.bankInfo && kurang > 0 ? el('div', {class: 'inv2-bank'}, el('div', {class: 'inv2-lbl'}, 'Pembayaran kekurangan ke'), el('b', null, c.bankInfo), el('br'),
        'Cantumkan nomor invoice ', el('b', null, t.ref ?? ''), ' pada berita transfer.') : null,
      note ? el('div', {style: 'margin-top:8px'}, el('b', null, 'Catatan: '), note) : null);
  },
  // TTD & stempel dari profil perusahaan, hanya bila dicentang pada transaksi ini; meterai untuk dokumen > Rp5 juta tetap
  inv2Sign(t, due) {
    const c = state.company, ttd = t.sign && LOGO_RE.test(c.signImg || ''), cap = t.sign && LOGO_RE.test(c.stampImg || '');
    return el('div', {class: 'inv2-sign'}, 'Hormat kami,', el('br'), c.name || 'Nama Perusahaan',
      due > 5000000 ? el('div', {class: 'inv-stamp'}, 'Meterai Rp10.000') : null,
      el('div', {class: 'inv2-sigbox'}, cap ? el('img', {class: 'inv2-stempel', src: c.stampImg, alt: 'Stempel'}) : null, ttd ? el('img', {class: 'inv2-ttd', src: c.signImg, alt: 'Tanda tangan'}) : null),
      el('div', {class: 'inv2-garis'}), el('b', null, c.checkedName || '(..............................)'), el('div', {class: 'inv2-small'}, c.checkedTitle));
  },
  // QR opsional: pustaka bwip-js (vendor/, MIT) baru dimuat saat invoice memang memuat teks QR; digambar ke canvas lalu jadi <img>
  loadQr: () => (window.bwipjs ? Promise.resolve() : new Promise((ok, no) => {
    const s = document.createElement('script'); s.src = 'vendor/bwip-js-min.js'; s.onload = ok; s.onerror = no; document.head.append(s);
  })),
  // Cetak setelah QR (bila ada) dan semua gambar siap; TTD/stempel dicentang tetapi belum diunggah diberi tahu
  invPrint(t, qr) {
    const c = state.company;
    if (t.sign && !(LOGO_RE.test(c.signImg || '') && LOGO_RE.test(c.stampImg || ''))) toast('Tanda tangan/stempel belum lengkap diunggah di Atur; invoice dicetak tanpa yang belum ada.');
    const siapQr = qr ? DLG.qrInto(qr, t.qrText).catch(() => { qr.parentNode.remove(); toast('QR tidak bisa dibuat; invoice dicetak tanpa QR.'); }) : Promise.resolve();
    siapQr.then(() => Promise.all([...$('printArea').querySelectorAll('img')].map(i => i.decode().catch(() => {})))).finally(() => window.print());
  },
  async qrInto(img, text) {
    await DLG.loadQr();
    const cv = document.createElement('canvas');
    window.bwipjs.toCanvas(cv, {bcid: 'qrcode', text, scale: 3, eclevel: 'M', paddingwidth: 2, paddingheight: 2, backgroundcolor: 'FFFFFF'});
    img.src = cv.toDataURL('image/png');
  },
});
function printInvoice(t) {
  const {n, pays, refunds, paidSum, kurang} = DLG.invKeadaan(t);
  const qr = t.qrText ? el('img', {alt: 'QR'}) : null;
  $('printArea').replaceChildren(el('div', {class: 'inv2'},
    DLG.inv2Head(t, DLG.inv2StatusOf(kurang, paidSum)),
    DLG.inv2Parties(t),
    DLG.inv2Table(t, n, pays, kurang, refunds),
    DLG.inv2Notes(t, kurang, paidSum, n),
    el('div', {class: 'inv2-bottom'}, qr ? el('div', {class: 'inv2-qr'}, qr, el('div', {class: 'inv2-small'}, 'Pindai untuk data')) : el('div'), DLG.inv2Sign(t, n.due))));
  document.body.classList.add('print-voucher');
  DLG.invPrint(t, qr);
}

/* SPJ Biaya Perjalanan Dinas + Kuitansi (P-0326): satu atau beberapa invoice penjualan milik satu pelanggan.
   Isian tambahan menempel pada invoicenya (t.spj). Kuitansi dan pernyataan "diterima lunas" hanya bila semuanya lunas. */
Object.assign(DLG, {
  SPJ_HEAD: {to: 'spjTo', addr: 'spjAddr', person: 'spjPerson', nip: 'spjNip', dest: 'spjDest', go: 'spjGo', back: 'spjBack', basis: 'spjBasis', place: 'spjPlace', forText: 'spjFor', date: 'spjDate'},
  SPJ_ITEM: [['flight', 'Maskapai, nomor, rute, tanggal', 200], ['pax', 'Jumlah penumpang (mis. 2 dewasa)', 80], ['names', 'Nama penumpang (satu per baris)', 4000], ['code', 'Kode booking', 60], ['tickets', 'No. e-tiket lengkap, berurutan (satu per baris)', 4000]],
  // Rincian opsional untuk halaman Invoice dan E-tiket: hanya yang diisi yang disimpan dan dicetak
  SPJ_RINCI: [['air', 'Maskapai · nomor penerbangan', 60], ['cls', 'Kelas', 30], ['trip', 'Jenis (mis. Penerbangan Pergi)', 40], ['stat', 'Status tiket (mis. Terbit)', 20], ['fly', 'Tanggal berangkat', 10], ['land', 'Tanggal tiba', 10], ['dep', 'Jam berangkat', 20], ['arr', 'Jam tiba', 20],
    ['org', 'Kota asal (kode)', 60], ['des', 'Kota tujuan (kode)', 60], ['orgAp', 'Bandara asal', 80], ['desAp', 'Bandara tujuan', 80], ['bag', 'Fasilitas / bagasi', 60], ['paxInfo', 'Keterangan penumpang, urut seperti nama (mis. Perempuan · Dewasa)', 4000], ['guide', 'Panduan check-in (satu butir per baris; kosong = panduan umum)', 1500],
    ['subj', 'Perihal di Invoice (boleh dua baris)', 201], ['uraian', 'Uraian di Invoice (kosong = nama barang/jasa)', 220], ['rinci', 'Rincian di Invoice, "Label: isi" per baris; awali spasi untuk sambungan, *tebal*', 3000], ['bayar', 'Pembayaran di Invoice, "Label: isi" per baris (kosong = dari catatan pembayaran)', 1000], ['depNote', 'Catatan di Invoice, *tebal*', 1000]],
  SPJ_ATT: ['Invoice', 'Kuitansi', 'E-tiket', 'Bukti transfer', 'Boarding pass', 'Folio hotel', 'Surat tugas'],
  SPJ_TITIK: '....................', SPJ_TTD: '(……………………………)', // nomor diisi tangan bila tidak bisa disimpan
  spjSales: party => state.trades.filter(t => t.kind === 'sale' && t.party === party).sort((x, y) => cmpText(x.date, y.date) || cmpText(x.ref, y.ref)),
  spjPicked() {
    const ids = [...$('spjList').querySelectorAll('input:checked')].map(x => x.dataset.id);
    return DLG.spjSales($('spjCust').value).filter(t => ids.includes(t.id));
  },
  spjOpen() {
    const parties = [...new Set(state.trades.filter(t => t.kind === 'sale' && t.party).map(t => t.party))].sort(cmpText);
    if (!parties.length) return toast('Belum ada penjualan dengan nama pelanggan.');
    $('spjCust').replaceChildren(...parties.map(p => el('option', {value: p}, p)));
    DLG.spjListFill();
    $('spjDialog').showModal();
  },
  spjListFill() {
    $('spjCust').dataset.dipilih = $('spjCust').value;
    $('spjList').replaceChildren(...DLG.spjSales($('spjCust').value).map(t => el('label', {class: 'check wide'},
      el('input', {type: 'checkbox', 'data-id': t.id}), `${t.ref} · ${fmtDate(t.date)} · ${rp(DLG.invNums(t).due)}`)));
    DLG.spjFieldsFill(true);
  },
  // Isian tersimpan hanya berlaku selama pelanggan invoicenya belum diganti
  spjOf: t => (t.spj?.party || '') === (t.party || '').trim() ? t.spj : null,
  // Isi otomatis hanya mengganti nilai yang belum diubah pengguna (baru = mulai dari awal)
  spjAuto(node, v, baru) {
    if (baru || node.value === (node.dataset.auto ?? '')) node.value = v;
    node.dataset.auto = v;
  },
  spjLunas: list => list.every(t => { const d = tradeDebt(t); return !d || remainOf(d) <= 0; }),
  // Tanggal SPJ paling awal: invoice dan retur terakhir (nilainya sudah dipotong retur) dan, bila lunas, pembayaran terakhir (kuitansi tidak mendahului uangnya)
  spjMinTgl(list) {
    const bayar = DLG.spjLunas(list) ? list.flatMap(DLG.invPays) : [];
    return [...list, ...list.flatMap(retOf), ...bayar].reduce((m, x) => x.date > m ? x.date : m, '');
  },
  // Bukti transfer hanya ada bila semua pembayaran invoice terpilih lewat akun yang namanya jelas rekening (bank, giro)
  spjTransfer: list => list.every(t => {
    const bayar = DLG.invPays(t);
    return bayar.length && bayar.every(b => { const a = state.accounts.find(x => x.id === b.acc); return a && /bank|giro|rekening/i.test(a.name); });
  }),
  // Isian diambil dari invoice terpilih yang pernah dicetak; yang belum pernah diisi memakai nama pelanggan / perihal invoice
  spjFieldsFill(baru) {
    const list = DLG.spjPicked(), isian = list.map(DLG.spjOf), saved = isian.find(x => x?.no) || isian.find(Boolean) || {};
    const auto = {...saved, date: [saved.date || today(), DLG.spjMinTgl(list)].sort().pop(), person: list.length && !isian.some(Boolean) ? $('spjCust').value : saved.person};
    for (const [k, id] of Object.entries(DLG.SPJ_HEAD)) DLG.spjAuto($(id), auto[k] || '', baru);
    DLG.spjAttFill(saved, baru);
    if (baru) { DLG.spjKotak.clear(); DLG.spjBukti.clear(); DLG.spjMuat.clear(); }
    for (const t of list) if (!DLG.spjKotak.has(t.id)) DLG.spjKotak.set(t.id, DLG.spjDetail(t));
    $('spjDetails').replaceChildren(...list.map(t => DLG.spjKotak.get(t.id)));
  },
  spjBukti: new Map(), // gambar bukti transfer per invoice: hanya selama dialog, tidak pernah disimpan
  spjMuat: new Map(), // gambar bukti yang masih dibaca, per invoice
  spjKotak: new Map(), // isian per invoice, tetap ada selama dialog terbuka walau centangnya dilepas
  spjAttFill(saved, baru) {
    const sign = $('spjSign'), atts = $('spjAtt'), att = saved.att || DLG.SPJ_ATT.slice(0, 4);
    if (baru || sign.checked === (sign.dataset.auto === 'true')) sign.checked = saved.sign === true;
    sign.dataset.auto = saved.sign === true;
    if (baru || DLG.spjAtts().join() === atts.dataset.auto) atts.replaceChildren(...DLG.SPJ_ATT.map(a => el('label', {class: 'check'}, el('input', {type: 'checkbox', value: a, checked: att.includes(a)}), a)));
    atts.dataset.auto = DLG.SPJ_ATT.filter(a => att.includes(a)).join();
  },
  spjDiketik() {
    const isian = [...Object.values(DLG.SPJ_HEAD).map($), ...[...DLG.spjKotak.values()].flatMap(k => [...k.querySelectorAll('[data-k]')])];
    return isian.some(x => x.value !== x.dataset.auto) || String($('spjSign').checked) !== $('spjSign').dataset.auto || DLG.spjAtts().join() !== $('spjAtt').dataset.auto;
  },
  spjGanti() {
    const cust = $('spjCust');
    if (DLG.spjDiketik() && !confirm('Ganti pelanggan? Isian SPJ yang sudah diketik akan dikosongkan.')) cust.value = cust.dataset.dipilih;
    else DLG.spjListFill();
  },
  spjAtts: () => [...$('spjAtt').querySelectorAll('input:checked')].map(x => x.value),
  spjBox: id => $('spjDetails').querySelector(`[data-id="${id}"]`),
  spjDetail(t) {
    const x = DLG.spjOf(t), auto = {flight: t.subject, subj: t.subject};
    const isian = ([k, label, max]) => {
      const isi = el(max > 200 ? 'textarea' : 'input', {'data-k': k, maxlength: max, rows: max > 200 ? 3 : null, type: max === 10 ? 'date' : null});
      isi.value = (x && (k !== 'subj' || x[k]) ? x[k] : auto[k]) || '';
      isi.dataset.auto = isi.value;
      return el('label', {class: 'f'}, label, isi);
    };
    const berkas = el('input', {type: 'file', accept: 'image/png,image/jpeg,image/webp', multiple: true});
    berkas.onchange = () => {
      DLG.spjBukti.delete(t.id);
      const janji = Promise.all([...berkas.files].map(DLG.spjBaca)).then(xs => { if (DLG.spjMuat.get(t.id) === janji) { DLG.spjMuat.delete(t.id); DLG.spjBukti.set(t.id, xs.filter(Boolean)); } return xs.every(Boolean); }); // pilihan yang sudah diganti diabaikan
      DLG.spjMuat.set(t.id, janji);
    };
    return el('fieldset', {'data-id': t.id, 'data-ref': t.ref}, el('legend', null, t.ref), DLG.SPJ_ITEM.map(isian),
      el('details', null, el('summary', null, 'Rincian Invoice, E-tiket, dan bukti transfer'), DLG.SPJ_RINCI.map(isian), el('label', {class: 'f'}, 'Gambar bukti transfer (dipilih setiap kali, tidak disimpan)', berkas)));
  },
  async spjBaca(f) {
    try {
      const g = new Image();
      g.src = await new Promise((ok, gagal) => { const r = new FileReader(); r.onload = () => (LOGO_RE.test(r.result) ? ok(r.result) : gagal(r.result)); r.onerror = gagal; r.readAsDataURL(f); });
      await g.decode();
      return g.src;
    } catch { toast(`Gambar "${f.name}" tidak bisa dibaca; pilih berkas lain.`); return ''; }
  },
  // Isian hanya disimpan pada periode terbuka dan, untuk peran terbatas, pada invoice buatannya sendiri
  spjBisaSimpan: t => !isLocked(t.date) && !DLG.milikOrangLain('trades/' + t.id),
  // Semua nomor yang pernah dipakai, juga milik invoice yang sudah dihapus (dari catatan perubahan)
  spjNomor: () => [...state.trades.flatMap(t => t.spj ? [t.spj.no, ...(t.spj.old || [])] : []), ...state.audit.flatMap(a => (a.info || '').match(/SPJ-\d{4}-\d{3,}/g) || [])],
  // Nomor SPJ tetap untuk kumpulan invoice yang sama; kumpulan lain mendapat nomor baru. Kosong bila nomor baru tidak bisa disimpan
  spjNo(list, date) {
    const no = DLG.spjOf(list[0])?.no;
    if (no && list.every(t => DLG.spjOf(t)?.no === no && t.spj.n === list.length)) return no;
    return list.every(DLG.spjBisaSimpan) ? nextCode('SPJ', date, DLG.spjNomor()) : '';
  },
  spjRead(list) {
    const head = {};
    for (const [k, id] of Object.entries(DLG.SPJ_HEAD)) head[k] = $(id).value;
    head.date = head.date || today();
    head.no = DLG.spjNo(list, head.date);
    head.sign = $('spjSign').checked;
    head.att = DLG.spjAtts();
    head.n = list.length;
    return list.map(t => {
      const old = t.spj?.no && t.spj.no !== head.no ? [...(t.spj.old || []), t.spj.no] : t.spj?.old;
      const isi = Object.fromEntries([...DLG.SPJ_ITEM, ...DLG.SPJ_RINCI].map(([k]) => [k, DLG.spjBox(t.id).querySelector(`[data-k="${k}"]`).value]));
      if (isi.subj === t.subject) isi.subj = ''; // perihal yang sama tetap mengikuti invoice
      return {t, x: spjExtra({...head, party: t.party, old, ...isi})};
    }).sort((a, b) => cmpText(a.x?.fly || a.t.date, b.x?.fly || b.t.date)); // urut tanggal terbang bila diisi
  },
  // Isian yang tidak boleh dicetak: terpotong, tanggal mendahului invoice/pembayaran, jumlah nama tidak cocok, atau tidak ada nilainya. Mengembalikan pesan, kosong bila baik
  spjCek(rows) {
    const panjang = [...$('spjForm').querySelectorAll('[maxlength]')].find(x => x.value.length > x.maxLength);
    if (panjang) return `Isian terlalu panjang (maksimal ${panjang.maxLength} karakter): ${panjang.closest('label').firstChild.textContent}.`;
    const min = DLG.spjMinTgl(rows.map(r => r.t));
    if (rows[0].x.date < min) return `Tanggal SPJ paling awal ${fmtDate(min)} (tanggal invoice, retur, atau pembayaran terakhir).`;
    if (rows[0].x.back && !rows[0].x.go) return 'Tanggal berangkat belum diisi.';
    if (rows[0].x.go && rows[0].x.back < rows[0].x.go) return 'Tanggal kembali lebih awal dari tanggal berangkat.';
    return rows.map(DLG.spjCekIsi).find(Boolean) || '';
  },
  // Jumlah penumpang; rincian dalam kurung yang jumlahnya sama tidak dihitung dua kali: "3 orang (2 dewasa, 1 anak)" = 3
  spjPax(s) {
    const jumlah = x => (x.match(/\d+/g) || []).reduce((n, v) => n + Number(v), 0), semua = jumlah(s), luar = jumlah(s.replace(/\([^)]*\)/g, ' '));
    return luar * 2 === semua ? luar : semua;
  },
  spjCekIsi({t, x}) {
    if (DLG.invNums(t).due <= 0) return `${t.ref} sudah diretur penuh (nilai Rp 0); lepaskan centangnya.`;
    const nama = DLG.spjNames(x.names || '').length, pax = DLG.spjPax(x.pax || '');
    return nama && nama !== pax ? `${t.ref}: ada ${nama} nama, jumlah penumpang tertulis "${x.pax || 'kosong'}". Samakan dulu (mis. 2 dewasa, 1 anak = 3 nama).` : '';
  },
  // Bila satu saja tidak bisa disimpan, tidak ada yang disimpan: nomor SPJ harus tercatat di semua invoicenya
  spjStore(rows) {
    let changed = 0;
    if (!rows.every(r => DLG.spjBisaSimpan(r.t))) return;
    for (const {t, x} of rows) {
      if (JSON.stringify(t.spj) === JSON.stringify(x)) continue;
      t.spj = x;
      log('ubah', 'jual beli', t.id, `isian SPJ ${x.no} untuk ${t.ref}`);
      changed++;
    }
    if (changed) save();
  },
  // Nama dipisah per baris (koma bisa bagian dari gelar)
  spjNames: (s, pisah = /[;\n]+/) => s.split(pisah).map(x => x.trim()).filter(Boolean),
  // Rentang "s.d." hanya untuk nomor yang benar-benar berurutan; selain itu semua nomor dicetak
  spjTickets(s) {
    const n = DLG.spjNames(s, /[,;\n]+/), urut = n.every((x, i) => /^\d{10}/.test(x) && (!i || BigInt(x.match(/^\d+/)[0]) - BigInt(n[i - 1].match(/^\d+/)?.[0] || 0) === 1n));
    return n.length > 2 && urut ? [n[0] + ' s.d.', n[n.length - 1]] : n;
  },
  // No. invoice berawalan sama disingkat: INV-UJI-006, 007
  spjRefs(rows) {
    const r = rows.map(x => x.t.ref).sort(cmpText), pre = r[0].slice(0, r[0].lastIndexOf('-') + 1);
    return pre && r.every(x => x.startsWith(pre) && x.length > pre.length) ? r.map((x, i) => i ? x.slice(pre.length) : x).join(', ') : r.join(', ');
  },
  spjLines: lines => lines.map((x, i) => [i ? el('br') : null, x]),
  // Format surat: tanggal panjang, "Rp" tanpa spasi, terbilang huruf kecil (cetakan dan Excel)
  spjTgl: d => d ? new Date(d + 'T00:00').toLocaleDateString('id-ID', {day: 'numeric', month: 'long', year: 'numeric'}) : '',
  spjRentang: h => [h.go, h.back].filter(Boolean).map(DLG.spjTgl).join(' – '),
  spjRp: n => 'Rp' + NUM_ID.format(n),
  spjKata: n => terbilang(n).toLowerCase(),
  spjKop(title, meta, jenis) {
    const c = state.company, telp = c.phone ? 'Telp/WA ' + c.phone : '', nib = c.nib ? 'NIB ' + c.nib : '', satu = (...a) => a.filter(Boolean).join(' · ');
    const isi = {invoice: [c.address, telp, c.email, nib], tiket: [c.address, satu(telp, c.email)]}[jenis] || [c.address, satu(telp, c.email), satu(nib, c.npwp ? 'NPWP ' + c.npwp : '')];
    return el('div', {class: 'spj-kop'},
      el('div', {class: 'spj-co'}, logoEl(58), el('div', null, el('b', null, c.name || 'Nama Perusahaan'), el('br'), el('span', {class: 'spj-kecil'}, isi.filter(Boolean).join('\n')))),
      el('div', null, el('h1', null, title), el('table', {class: 'spj-meta'}, el('tbody', null, meta.map(([k, v]) => el('tr', null, el('td', null, k), el('td', null, v)))))));
  },
  spjKaki() {
    const c = state.company;
    return c.tagline || c.bizLines ? el('div', {class: 'spj-kaki'}, c.tagline ? el('i', null, c.tagline) : null, c.bizLines ? (c.tagline ? ' · ' : '') + c.bizLines : null) : null;
  },
  // isi = nama sel di lembar Data (ekspor Excel)
  spjField: (k, v, isi) => el('tr', null, el('td', null, k), el('td', {'data-isi': isi}, v || '\u00a0')),
  spjIdentity(h) {
    const f = DLG.spjField, tbl = (...rows) => el('table', {class: 'spj-isian'}, el('tbody', null, rows));
    return [el('div', {class: 'spj-dua'}, tbl(f('Kepada (instansi)', h.to, 'to'), f('Alamat', h.addr, 'addr')), tbl(f('Pelaksana', h.person, 'person'), f('NIP/NIK', h.nip, 'nip'))),
      tbl(f('Tujuan perjalanan dinas', h.dest, 'dest'), f('Tanggal berangkat – kembali', DLG.spjRentang(h), 'range'), f('Dasar (Surat Tugas/SPT No. & tgl)', h.basis, 'basis'))];
  },
  // Semua pos invoice beserta rinciannya tampil; nama pos "Tiket…" tunggal diganti isian maskapai supaya tidak ganda
  spjPos: (t, flight, names) => t.lines.flatMap(p => [...(flight && t.lines.length === 1 && /^tiket\b/i.test(itemOf(p.itemId)?.name) ? [names ? '' : p.note] : [DLG.inv2Item(p), p.note])]).filter(Boolean),
  spjRow({t, x}, i) {
    const names = DLG.spjNames(x.names || ''), pos = DLG.spjPos(t, x.flight, x.names);
    return el('tr', {class: 'spj-item', 'data-inv': i}, el('td', null, i + 1),
      el('td', null, [x.flight, ...pos].filter(Boolean).map(u => el('div', null, u)), el('div', null, x.pax ? x.pax + ' ' : null, el('span', {class: 'spj-inv'}, (x.pax ? '· ' : '') + t.ref)),
        names.length ? el('div', {class: 'spj-kecil spj-sub'}, names.map((n, j) => [j ? ' · ' : null, el('span', {class: 'spj-nw'}, n)])) : null),
      el('td', null, x.code ? el('b', {class: 'spj-kode'}, x.code) : null, el('div', {class: 'spj-kecil spj-sub'}, DLG.spjLines(DLG.spjTickets(x.tickets || '')))),
      el('td', {class: 'rp'}, NUM_ID.format(DLG.invNums(t).due)));
  },
  spjGbr(sign) {
    const c = state.company, ada = v => sign && LOGO_RE.test(v || '');
    return el('div', {class: 'inv2-sigbox'}, ada(c.stampImg) ? el('img', {class: 'inv2-stempel', src: c.stampImg, alt: 'Stempel'}) : null, ada(c.signImg) ? el('img', {class: 'inv2-ttd', src: c.signImg, alt: 'Tanda tangan'}) : null);
  },
  spjNamaTtd: () => [el('b', {class: 'spj-nama'}, state.company.checkedName || DLG.SPJ_TTD), el('br'), el('span', {class: 'spj-kecil'}, state.company.checkedTitle)],
  spjTtd: h => el('div', {class: 'spj-ttd'},
    el('div', null, 'Diterima oleh,', el('br'), 'Pelanggan', DLG.spjGbr(false), el('b', null, DLG.SPJ_TTD), el('br'), el('span', {class: 'spj-kecil'}, 'Nama jelas & tanggal')),
    el('div', null, 'Hormat kami,', el('br'), state.company.name || 'Nama Perusahaan', DLG.spjGbr(h.sign), DLG.spjNamaTtd())),
  // Teks yang sama untuk cetakan dan ekspor Excel
  spjTeks(rows, h, lunas) {
    const name = state.company.name || 'Nama Perusahaan', ada = a => (h.att || []).includes(a) && (lunas || a !== 'Kuitansi') && (a !== 'Bukti transfer' || DLG.spjTransfer(rows.map(r => r.t)));
    return {ada,
      catatan: `satu baris untuk satu invoice; jumlah per baris sama dengan total invoice${rows.some(r => DLG.invNums(r.t).retAmt > 0) ? ' setelah retur' : ''}${lunas && ada('Bukti transfer') ? ' dan bukti transfer terlampir' : ''}.${ada('E-tiket') ? ' E-tiket terlampir sesuai pemesanan.' : ''}`,
      pernyataan: lunas ? `${name} menyatakan bahwa harga pada surat ini adalah jumlah yang sebenarnya dibayarkan sesuai invoice di atas${ada('Bukti transfer') ? ' dan bukti terlampir' : ''}, dan telah diterima lunas.` : `${name} menyatakan bahwa harga pada surat ini sesuai invoice di atas dan belum lunas.`};
  },
  spjPage(rows, h, total, lunas) {
    const warna = lunas ? 'spj-lunas' : 'spj-belum', {ada, catatan, pernyataan} = DLG.spjTeks(rows, h, lunas);
    return el('div', {class: 'spj-hal', 'data-lembar': 'SPJ'},
      DLG.spjKop('SPJ', [['No.', el('b', null, h.no || DLG.SPJ_TITIK)], ['Tanggal', DLG.spjTgl(h.date)], ['No. Invoice', DLG.spjRefs(rows)], ['Status', el('b', {class: warna}, lunas ? 'Lunas' : 'Belum lunas')]]),
      el('div', {class: 'spj-jdl'}, 'SURAT PERTANGGUNGJAWABAN BIAYA PERJALANAN DINAS'),
      DLG.spjIdentity(h),
      el('table', {class: 'spj-rinci'}, el('thead', null, el('tr', null, el('th', null, 'No.'), el('th', null, 'Uraian'), el('th', null, 'Kode booking / No. e-tiket'), el('th', null, 'Harga (Rp)'))),
        el('tbody', null, rows.map(DLG.spjRow))),
      el('div', {class: 'spj-jumlah'}, el('div', null, el('div', {class: 'spj-lbl'}, 'Terbilang'), el('i', {'data-isi': 'kata'}, DLG.spjKata(total))),
        el('table', {class: 'spj-total'}, el('tbody', null, el('tr', null, el('td', null, 'Total'), el('td', null, DLG.spjRp(total))), el('tr', null, el('td', null, 'Status'), el('td', {class: warna}, lunas ? 'LUNAS' : 'BELUM LUNAS'))))),
      el('div', {class: 'spj-cat'}, el('div', null, el('b', null, 'Catatan: '), catatan),
        el('div', null, el('b', null, 'Pernyataan: '), pernyataan)),
      el('div', {class: 'spj-lampiran'}, el('span', {class: 'spj-lbl'}, 'Lampiran'), DLG.SPJ_ATT.map(a => el('span', {class: 'spj-nw'}, el('span', {class: 'spj-cek'}, ada(a) ? '✓' : ''), a))),
      DLG.spjTtd(h),
      DLG.spjKaki());
  },
  spjUntuk(rows, h) {
    const flights = rows.map(r => r.x.flight).filter(Boolean).join('; '), refs = rows.map(r => r.t.ref).join(', ');
    return h.forText || `Biaya perjalanan dinas${flights ? ': ' + flights : ''} (${refs})`;
  },
  spjKwt(rows, h, total) {
    const c = state.company, f = DLG.spjField, no = h.no ? h.no.replace('SPJ', 'KWT') : DLG.SPJ_TITIK;
    return el('div', {class: 'spj-hal spj-kwt', 'data-lembar': 'Kuitansi'},
      DLG.spjKop('KUITANSI', [['No.', el('b', null, no)], ['Tanggal', DLG.spjTgl(h.date)], ['Ref. SPJ', h.no || DLG.SPJ_TITIK], ['Ref. Invoice', DLG.spjRefs(rows)]]),
      el('table', {class: 'spj-isian'}, el('tbody', null, f('Telah terima dari', h.to || rows[0].t.party, 'from'), f('Uang sejumlah', el('b', null, DLG.spjRp(total))),
        f('Terbilang', el('i', null, DLG.spjKata(total)), 'kata'), f('Untuk pembayaran', DLG.spjUntuk(rows, h), 'forText'), f('\u00a0'))),
      el('div', {class: 'spj-kanan'}, el('span', {'data-isi': 'terbit'}, [h.place, DLG.spjTgl(h.date)].filter(Boolean).join(', ')), el('br'), el('br'), el('div', null, c.name || 'Nama Perusahaan'),
        el('div', {class: 'spj-meterai'}, el('div', null, 'Meterai\nRp10.000')), DLG.spjNamaTtd()));
  },
  // *tebal* di dalam teks isian
  spjTebal: s => String(s).split(/\*([^*\n]+)\*/).map((x, i) => (i % 2 ? el('b', null, x) : x)),
  // Baris "Label: isi"; baris tanpa label atau berawalan spasi menyambung isi di atasnya
  spjDet: (s, polos) => el('div', {class: 'spj-det'}, String(s).split('\n').map((b, i) => {
    const m = b.match(/^(\p{Lu}[^:]{1,24}): (.*)$/u);
    return [i ? el('br') : null, m ? el('span', null, m[1]) : null, m?.[1] === 'Penerbangan' && b.length < 100 ? el('bdi', {class: 'spj-nw'}, m[2]) : polos ? (m ? m[2] : b.trim()) : DLG.spjTebal(m ? m[2] : b.trim())];
  })),
  // Rincian pos pertama: isian SPJ, lalu catatan pos, lalu disusun dari isian yang ada
  spjRinci(t, x) {
    const tiket = DLG.spjTickets(x.tickets || ''), isi = [['Penumpang', DLG.spjNames(x.names || '').join('\n ')], ['Kode booking', x.code && `*${x.code}*`], ['No. tiket', tiket.join(tiket[0]?.endsWith('s.d.') ? ' ' : ', ')], ['Penerbangan', x.flight], ['Bagasi', x.bag]];
    return x.rinci || t.lines[0].note || isi.filter(b => b[1]).map(b => b.join(': ')).join('\n');
  },
  spjBayar: ({pays, refunds}) => [...pays.map(p => ['Melalui', 'No. transaksi', p]), ...refunds.map(p => ['Retur melalui', 'No. bukti', p])].flatMap(([a, b, p]) => [[a, p.how], ['Tanggal', DLG.spjTgl(p.date)], [b, p.ref]]).filter(b => b[1]).map(b => b.join(': ')).join('\n'),
  spjJml(t, {n, pays, refunds, kurang}) {
    const baris = (k, v, cls) => el('tr', null, el('td', null, k), el('td', {class: 'rp ' + (cls || '')}, v)), min = v => '− ' + DLG.spjRp(v);
    return el('table', {class: 'spj-jml'}, el('tbody', null, baris('Total', DLG.spjRp(n.due + n.retAmt)), n.retAmt ? baris('Retur', min(n.retAmt)) : null, pays.map(p => baris('Dibayar', min(p.amt))), refunds.map(p => baris('Dikembalikan (retur)', '+ ' + DLG.spjRp(p.amt))),
      baris('Sisa tagihan', kurang > 0 ? DLG.spjRp(kurang) : 'LUNAS', kurang > 0 ? '' : 'spj-lunas')));
  },
  // Potongan dan pajak seperti invoice biasa, dengan "Rp" tanpa spasi
  spjPotongan: t => DLG.inv2Adjust(t).filter(Boolean).map(b => { b.lastChild.textContent = b.lastChild.textContent.replace(/Rp\s/, 'Rp'); return b; }),
  spjPihak(t, x) {
    const info = [t.pay === 'credit' ? 'Jatuh tempo: ' + (t.due ? DLG.spjTgl(t.due) : 'Sesuai kesepakatan') : '', t.poNo ? 'No. PO / kontrak: ' + t.poNo : '', t.fpNo ? 'No. faktur pajak: ' + t.fpNo : ''].filter(Boolean).join('\n'), hal = x.subj || t.subject, alamat = [t.custAddr, t.custNpwp ? 'NPWP ' + t.custNpwp : ''].filter(Boolean).join('\n');
    return el('div', {class: 'spj-pihak'}, el('div', null, el('div', {class: 'spj-lbl'}, 'Ditagihkan kepada'), el('b', null, partyOf(t)), alamat ? [el('br'), el('span', {class: 'spj-kecil'}, alamat)] : null),
      el('div', null, hal ? [el('div', {class: 'spj-lbl'}, 'Perihal'), hal] : null, info ? el('div', {class: 'spj-kecil'}, info) : null));
  },
  spjCatatan(t, x, {n, paidSum, kurang}) {
    const c = state.company, [label, kata] = DLG.inv2Kata(kurang, paidSum, n), umum = t.desc || c.invoiceNote, kotak = (...isi) => el('div', {class: 'spj-ket spj-kotak'}, isi);
    return [el('div', {class: 'spj-ket'}, el('b', null, label.trim()), ' ' + kata.toLowerCase()),
      c.bankInfo && kurang > 0 ? kotak(el('b', null, 'Pembayaran kekurangan ke: '), `${c.bankInfo}\nCantumkan nomor invoice ${t.ref ?? ''} pada berita transfer.`) : null,
      x.depNote ? kotak(DLG.spjTebal(x.depNote)) : null, umum ? kotak(el('b', null, 'Catatan: '), umum) : null];
  },
  spjInvHal({t, x}, i) {
    const K = DLG.invKeadaan(t), st = DLG.inv2StatusOf(K.kurang, K.paidSum), S = DLG.INV2_STATUS[st], rinci = DLG.spjRinci(t, x), bayar = x.bayar || DLG.spjBayar(K);
    return el('div', {class: 'spj-hal spj-in' + (DLG.spjNames(x.names || '').length > 1 ? ' spj-padat' : ''), 'data-lembar': 'Invoice', 'data-inv': i},
      DLG.spjKop('INVOICE', [['No.', el('b', null, t.ref)], ['Tanggal', DLG.spjTgl(t.date)], ['Status', el('span', {class: 'spj-stat ' + (st === 'lunas' ? 'spj-lunas' : 'spj-belum')}, S[0] + S.slice(1).toLowerCase())]], 'invoice'),
      DLG.spjPihak(t, x),
      el('table', {class: 'spj-pos'}, el('tbody', null, el('tr', null, el('th', {style: 'width:5%'}, 'No.'), el('th', null, 'Uraian'), el('th', {class: 'rp', style: 'width:22%'}, 'Jumlah')),
        t.lines.map((l, i) => el('tr', null, el('td', null, i + 1), el('td', null, i ? DLG.inv2Item(l) : x.uraian || DLG.inv2Item(l), (i ? l.note : rinci) ? DLG.spjDet(i ? l.note : rinci, i || (!x.rinci && l.note)) : null), el('td', {class: 'rp'}, DLG.spjRp(l.qty * l.price)))), DLG.spjPotongan(t))),
      el('div', {class: 'spj-ringkas'}, el('div', null, bayar ? [el('div', {class: 'spj-lbl'}, 'Pembayaran diterima'), DLG.spjDet(bayar, !x.bayar)] : null), DLG.spjJml(t, K)),
      DLG.spjCatatan(t, x, K),
      el('div', {class: 'spj-hormat'}, 'Hormat kami,', el('br'), state.company.name || 'Nama Perusahaan', DLG.spjGbr(t.sign), DLG.spjNamaTtd()),
      DLG.spjKaki());
  },
  spjHari: (d, opsi) => (d ? new Date(d + 'T00:00').toLocaleDateString('id-ID', opsi || {weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'}) : ''),
  spjTitik(jam, kota, bandara, tgl) {
    const ket = [bandara, DLG.spjHari(tgl, {weekday: 'short', day: 'numeric', month: 'short', year: 'numeric'})].filter(Boolean).join(' · ');
    return el('div', null, jam ? el('div', {class: 'spj-jam'}, jam) : null, kota ? el('div', null, el('b', null, kota)) : null, ket ? el('div', {class: 'spj-kecil'}, ket) : null);
  },
  spjPandu: x => (x.guide || `Ringkasan pemesanan. Tunjukkan e-tiket dari maskapai dan identitas penumpang saat check-in; nama di tiket harus sama dengan identitas.\nDisarankan tiba di bandara paling lambat 90 menit sebelum keberangkatan.\nSemua jam adalah waktu bandara setempat.\nPerubahan jadwal, refund, dan pembatalan mengikuti ketentuan maskapai. Hubungi ${state.company.name || 'kami'} untuk mengurusnya.`).split('\n').filter(b => b.trim()),
  spjSegmen(t, x) {
    const nama = t.lines.map(l => itemOf(l.itemId)?.name), rute = x.dep || x.arr || x.org || x.des || x.orgAp || x.desAp;
    return el('div', {class: 'spj-seg'}, el('div', {class: 'spj-segh'}, el('div', null, el('b', null, x.air || x.flight || nama.find(n => /^tiket\b/i.test(n)) || nama[0]), x.cls ? [' ', el('span', {class: 'spj-kecil'}, '· ' + x.cls)] : null), x.code ? el('div', null, 'Kode booking ', el('span', {class: 'spj-pnr'}, x.code)) : null),
      rute ? el('div', {class: 'spj-rute'}, DLG.spjTitik(x.dep, x.org, x.orgAp, x.fly), el('div', {class: 'spj-panah'}, '→'), DLG.spjTitik(x.arr, x.des, x.desAp, x.land)) : null);
  },
  spjPnp(x) {
    const nama = DLG.spjNames(x.names || ''), tiket = DLG.spjNames(x.tickets || '', /[,;\n]+/), ket = (x.paxInfo || '').split('\n'), no = x.air?.includes('·') ? x.air.split('·').pop().trim() : '';
    if (!Math.max(nama.length, tiket.length)) return null;
    return [el('div', {class: 'spj-lbl'}, 'Detail penumpang'), el('table', {class: 'spj-pnp'}, el('tbody', null, el('tr', null, ['No.', 'Penumpang', (no ? 'Penerbangan & ' : '') + 'No. tiket', x.bag ? 'Fasilitas' : ''].map(k => el('th', null, k))),
      Array.from({length: Math.max(nama.length, tiket.length)}, (_, i) => el('tr', null, el('td', null, i + 1),
        el('td', null, el('b', null, (ket[i] ? (nama[i] || '').replace(/\s*\((dewasa|anak|bayi)\)$/i, '') : nama[i] || '').toUpperCase()), ket[i] ? [el('br'), el('span', {class: 'spj-kecil'}, ket[i].trim())] : null),
        el('td', null, no && tiket[i] ? no + ' · ' : null, el('span', {class: 'spj-tik', 'data-pisah': 1}, tiket[i] || '')), el('td', null, x.bag || '')))))];
  },
  spjTikHal({t, x, no}) {
    const meta = [['Jenis', x.trip], ['Ref.', el('b', null, t.ref)], ['Status', x.stat && el('b', {class: /^terbit/i.test(x.stat) ? 'spj-lunas' : ''}, x.stat)]].filter(b => b[1]);
    return el('div', {class: 'spj-hal spj-tk', 'data-lembar': 'E-tiket', 'data-inv': no}, DLG.spjKop('E-TIKET', meta, 'tiket'),
      el('div', {class: 'spj-lbl'}, ['Rincian penerbangan', DLG.spjHari(x.fly)].filter(Boolean).join(' · ')), DLG.spjSegmen(t, x), DLG.spjPnp(x),
      el('div', {class: 'spj-lbl'}, 'Panduan check-in'), el('ul', {class: 'spj-pandu'}, DLG.spjPandu(x).map(b => el('li', null, b))), DLG.spjKaki());
  },
  spjSela: s => s.split('·').map((x, i) => [i ? el('s', null, '·') : null, x]),
  // Dua gambar bukti transfer per halaman, urut nomor invoice
  spjTfHal(rows, h, bukti) {
    const isi = rows.slice().sort((a, b) => cmpText(a.t.ref, b.t.ref)).flatMap(({t}) => (bukti.get(t.id) || []).map(src => ({src, ket: [t.ref, DLG.spjHari(DLG.invPays(t).pop()?.date, {day: 'numeric', month: 'short', year: 'numeric'}), DLG.spjRp(DLG.invNums(t).due)].filter(Boolean).join(' · ')})));
    return isi.filter((_, i) => !(i % 2)).map((_, i) => el('div', {class: 'spj-hal spj-tf', 'data-lembar': 'Bukti transfer'}, el('div', {class: 'spj-tfj'}, DLG.spjSela(['LAMPIRAN BUKTI TRANSFER', h.no].filter(Boolean).join('  ·  '))),
      isi.slice(i * 2, i * 2 + 2).map((g, k) => el('div', {class: 'spj-tfg', style: `left:${k ? 104.95 : 14.11}mm`}, DLG.spjSela(g.ket), el('img', {src: g.src, alt: 'Bukti transfer'})))));
  },
  // Seluruh halaman paket menurut centang Lampiran; dipakai cetakan dan Excel
  spjHalaman(rows, h, total, lunas) {
    const {ada} = DLG.spjTeks(rows, h, lunas), bukti = DLG.spjBukti, tik = rows.map((r, no) => ({...r, no})).filter(({x}) => x.names || x.tickets || x.code || x.air);
    const tf = ada('Bukti transfer') ? DLG.spjTfHal(rows, h, bukti) : [];
    return [DLG.spjPage(rows, h, total, lunas), lunas ? DLG.spjKwt(rows, h, total) : null, ...(ada('Invoice') ? rows.map(DLG.spjInvHal) : []), ...tf, ...(ada('E-tiket') ? tik.map(DLG.spjTikHal) : [])].filter(Boolean);
  },
  spjPesanTf(list) {
    if (!DLG.spjTransfer(list)) return 'Bukti transfer tidak dicentang di cetakan: ada invoice yang belum dibayar atau dibayar lewat akun selain bank/rekening.';
    return list.every(t => DLG.spjBukti.get(t.id)?.length) ? '' : 'Gambar bukti transfer belum dipilih untuk semua invoice; lampirkan sendiri yang belum ada.';
  },
  // Alur bersama cetak dan Excel: periksa, simpan isian, buat hasil, lalu beri tahu yang tidak lengkap
  spjBuat(hasil, kata) {
    const list = DLG.spjPicked();
    if (!list.length) return toast('Pilih minimal satu invoice.');
    if (DLG.spjMuat.size) { // tunggu gambar; batal bila dialog sempat ditutup atau ada gambar yang rusak
      let tutup = false;
      $('spjDialog').addEventListener('close', () => { tutup = true; }, {once: true});
      return Promise.all(DLG.spjMuat.values()).then(baik => !tutup && baik.every(Boolean) && DLG.spjBuat(hasil, kata));
    }
    const rows = DLG.spjRead(list), h = rows[0].x, total = rows.reduce((s, r) => s + DLG.invNums(r.t).due, 0), c = state.company, pesan = [], salah = DLG.spjCek(rows);
    if (salah) return toast(salah);
    const lunas = DLG.spjLunas(list);
    DLG.spjStore(rows);
    $('spjDialog').close();
    if (!lunas) pesan.push('Masih ada invoice belum lunas: Kuitansi tidak ' + kata + '.');
    if (h.att?.includes('Bukti transfer')) pesan.push(DLG.spjPesanTf(list));
    if (!list.every(DLG.spjBisaSimpan)) pesan.push('Isian tidak disimpan (periode sudah ditutup atau invoice buatan orang lain)' + (h.no ? '.' : '; nomor SPJ diisi tangan.'));
    if (h.sign && !(LOGO_RE.test(c.signImg || '') && LOGO_RE.test(c.stampImg || ''))) pesan.push('Tanda tangan/stempel belum lengkap diunggah di Atur.');
    if (pesan.some(Boolean)) toast(pesan.filter(Boolean).join(' '));
    return hasil(rows, h, total, lunas);
  },
  spjPrint: () => DLG.spjBuat((rows, h, total, lunas) => {
    $('printArea').replaceChildren(el('div', {class: 'spj'}, DLG.spjHalaman(rows, h, total, lunas)));
    document.body.classList.add('print-voucher');
    Promise.all([...$('printArea').querySelectorAll('img')].map(i => i.decode().catch(() => {}))).finally(() => window.print());
  }, 'dicetak'),
  // Nama file tanpa tanda yang ditolak Windows
  spjExcel: () => DLG.spjBuat(async (rows, h, total, lunas) => {
    try {
      const nama = `${h.no || 'SPJ'} ${h.to || rows[0].t.party}`.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').slice(0, 100).trim();
      return await download(await XL.spjBuku(rows, h, total, lunas), nama + '.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    } catch (err) { console.error(err); toast('File Excel gagal dibuat: ' + err.message); }
  }, 'dibuat'),
});
Object.assign(DLG, {
  /* Isi dari berkas (P-0331): berkas dibaca di perangkat ini, hasilnya hanya usulan; yang dicentang mengisi kotak, penyimpanan tetap lewat Cetak / Unduh Excel */
  spjUsulNo: 0, // pembacaan yang sudah dibatalkan (ganti centang, tutup dialog) dibuang
  spjUsulBarisan: [], // {cek, node, baru, lama} yang sedang ditampilkan
  loadSkrip: src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = no; document.head.append(s); }),
  PDF_PUTUS: 'Pembaca PDF belum terunduh; sambungkan internet sekali.',
  // Worker-nya berkas asal sendiri (CSP worker-src 'self'), jadi halaman tidak beku dan pembacaan bisa dihentikan
  async loadPdf() {
    if (window.pdfjsLib) return;
    await DLG.loadSkrip('vendor/pdf.min.js').catch(cause => { throw new Error(DLG.PDF_PUTUS, {cause}); });
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
  },
  spjTombol(teks, klik, utama) { const b = el('button', {type: 'button', class: utama ? 'btn primary' : 'btn'}, teks); b.onclick = klik; return b; },
  spjUsulBersih() { DLG.spjUsulNo++; DLG.spjUsulBarisan = []; $('spjUsul').replaceChildren(); },
  spjUsulSiap() {
    if (DLG.spjPicked().length) return true;
    toast('Centang dulu invoice yang akan diisi.');
    return false;
  },
  async spjUsulBuka(files) {
    const maks = XL.ISI_MAKS.berkas;
    if (!files.length || !DLG.spjUsulSiap()) return;
    if (files.length > maks) return toast(`Paling banyak ${maks} berkas sekali baca.`);
    DLG.spjUsulBersih();
    const no = DLG.spjUsulNo, hasil = [];
    $('spjUsul').replaceChildren(el('p', {class: 'muted'}, 'Membaca berkas…'));
    for (const f of files) {
      if (no !== DLG.spjUsulNo) return;
      try { hasil.push(...await XL.isiBerkas(f)); } catch (e) { hasil.push({nama: f.name.slice(0, 80), galat: e?.message || 'Berkas tidak bisa dibaca.'}); }
    }
    if (no === DLG.spjUsulNo) DLG.spjUsulPanel(hasil);
  },
  spjUsulTempel() {
    if (!DLG.spjUsulSiap()) return;
    DLG.spjUsulBersih();
    const isi = el('textarea', {rows: 6, maxlength: 20000}), nama = 'Teks tempel';
    const baca = () => { let hasil; try { hasil = XL.isiTempel(isi.value).map(d => ({...d, nama})); } catch (e) { hasil = [{nama, galat: e.message}]; } DLG.spjUsulPanel(hasil); };
    $('spjUsul').replaceChildren(el('label', {class: 'f'}, 'Tempel teks e-tiket di sini', isi), el('div', {class: 'toolbar'}, DLG.spjTombol('Baca teks', baca), DLG.spjTombol('Batal', DLG.spjUsulBersih)));
    isi.focus();
  },
  // Invoice tujuan [invoice, alasan]: nomor invoice di berkas, lalu kode booking yang sudah diisi, lalu satu-satunya invoice tercentang; bila ada yang bertentangan, pengguna yang memilih
  spjUsulCocok(d, list) {
    const refs = d.refs || [d.ref], kenal = refs.filter(x => state.trades.some(t => t.ref === x)), sebut = d.refs ? kenal : refs, isi = t => DLG.spjKotak.get(t.id).querySelector('[data-k="code"]').value.trim();
    if (sebut.length > 1) return [null, `Berkas menyebut lebih dari satu invoice (${sebut.join(', ')}); pilih sendiri.`];
    if (sebut.length) { const t = list.find(x => x.ref === sebut[0]); return [t, t ? '' : `Berkas menyebut ${sebut[0] || 'invoice tanpa nomor'}; centang invoicenya atau pilih sendiri.`]; }
    const kode = d.isi.code ? list.filter(t => isi(t) === d.isi.code) : [], lain = refs.length ? `Nomor ${refs.join(', ')} di berkas bukan invoice di aplikasi ini.` : '';
    if (kode.length === 1) return [kode[0], lain];
    if (list.length > 1) return [null, lain];
    return d.isi.code && isi(list[0]) ? [null, 'Kode booking di berkas berbeda dari yang sudah diisi; pilih invoicenya sendiri.'] : [list[0], lain];
  },
  spjUsulSama(k, a, b) {
    const rapi = s => s.split('\n').map(x => { const y = x.replace(/\s+/g, ' ').trim(); return k === 'names' ? y.replace(/\s*\((dewasa|anak|bayi)\)$/i, '').toLowerCase() : y; }).join('\n').trim();
    return rapi(a) === rapi(b);
  },
  spjUsulPanel(docs) {
    const list = DLG.spjPicked();
    DLG.spjUsulBarisan = [];
    $('spjUsul').replaceChildren(...docs.map(d => DLG.spjUsulDok(d, list)), el('div', {class: 'toolbar'},
      docs.some(d => !d.galat) && DLG.spjTombol('Terapkan yang dicentang', DLG.spjUsulTerap, true), DLG.spjTombol('Batal', DLG.spjUsulBersih)));
    DLG.spjUsulBentrok();
  },
  spjUsulDok(d, list) {
    const judul = el('legend', null, d.nama);
    if (d.galat) return el('fieldset', null, judul, el('p', null, d.galat));
    if (d.kepala) return el('fieldset', null, judul, DLG.spjUsulTabel(d, k => $(DLG.SPJ_HEAD[k])));
    if (!Object.values(d.isi).some(Boolean)) return el('fieldset', null, judul, el('p', null, `Tidak ada isian yang dikenali di ${d.nama}.`), d.catatan.map(x => el('p', {class: 'muted'}, x)));
    const [cocok, alasan] = DLG.spjUsulCocok(d, list), wadah = el('div'), pilih = el('select', null, el('option', {value: ''}, '(tidak dipakai)'), list.map(t => el('option', {value: t.id}, t.ref)));
    const isi = () => {
      const t = list.find(x => x.id === pilih.value);
      wadah.replaceChildren(...(t ? [DLG.spjUsulTabel(DLG.spjUsulUntuk(d, t), k => DLG.spjKotak.get(t.id).querySelector(`[data-k="${k}"]`))] : []));
    };
    pilih.value = cocok?.id || '';
    pilih.onchange = () => { isi(); DLG.spjUsulBentrok(); };
    isi();
    return el('fieldset', null, judul, d.umum && el('p', null, 'Berkas berformat lain: cocokkan setiap baris dengan berkasnya, lalu centang yang benar.'), alasan && el('p', null, alasan), el('label', {class: 'f'}, 'Untuk invoice', pilih), wadah);
  },
  // Uraian otomatis dari nama barang tidak diusulkan; total hanya dibandingkan, tidak pernah diisi dari berkas
  spjUsulUntuk(d, t) {
    const due = DLG.invNums(t).due, beda = d.total !== undefined && d.total !== null && d.total !== due, isi = {...d.isi};
    if (isi.flight === DLG.spjPos(t)[0]) delete isi.flight;
    return {...d, isi, catatan: beda ? [...d.catatan, `Total di berkas ${rp(d.total)}, di aplikasi ${rp(due)}; yang dipakai angka aplikasi.`] : d.catatan};
  },
  spjUsulTabel(d, kotak) {
    const ada = Object.entries(d.isi).filter(([, v]) => v).map(([k, baru]) => ({k, baru, node: kotak(k)})), beda = ada.filter(x => !DLG.spjUsulSama(x.k, x.node.value, x.baru)), sama = ada.length - beda.length;
    return el('div', null, beda.length > 0 && el('div', {class: 'table-wrap'}, el('table', {class: 'rtable'}, el('thead', null, el('tr', null, ['Bidang', 'Isi sekarang', 'Dari berkas', 'Pakai'].map(x => el('th', null, x)))), el('tbody', null, beda.map(x => DLG.spjUsulBaris(x, d.umum))))),
      sama > 0 && el('p', {class: 'muted'}, `${sama} bidang sudah sama.`), d.catatan.map(x => el('p', {class: 'muted'}, 'Catatan: ' + x)));
  },
  // Tercentang hanya bila kotaknya masih kosong dan formatnya dikenal pasti (e-tiket aplikasi ini atau lembar Data); nilai yang terlalu panjang tidak dipotong dan tidak bisa dipakai
  spjUsulBaris({node, baru}, umum) {
    const label = node.closest('label').firstChild.textContent, panjang = node.maxLength > 0 && baru.length > node.maxLength, teks = s => (node.type === 'date' ? fmtDate(s) : DLG.spjLines(s.split('\n')));
    const cek = el('input', {type: 'checkbox', checked: !umum && !node.value.trim() && !panjang, disabled: panjang, 'aria-label': 'Pakai ' + label});
    DLG.spjUsulBarisan.push({cek, node, baru, lama: node.value});
    return el('tr', null, el('td', {'data-label': 'Bidang'}, label), el('td', {'data-label': 'Isi sekarang'}, node.value ? teks(node.value) : '(kosong)'), el('td', {'data-label': 'Dari berkas'}, teks(baru), panjang && el('div', {class: 'muted'}, `terlalu panjang (${baru.length} dari ${node.maxLength})`)), el('td', {'data-label': 'Pakai'}, cek));
  },
  // Dua berkas mengusulkan isi berbeda untuk kotak yang sama: tidak ada yang dipilihkan
  spjUsulBentrok() {
    const B = DLG.spjUsulBarisan = DLG.spjUsulBarisan.filter(x => x.cek.isConnected);
    for (const x of B) if (B.some(y => y.node === x.node && y.baru !== x.baru)) x.cek.checked = false;
  },
  spjUsulTerap() {
    const dicentang = DLG.spjUsulBarisan.filter(x => x.cek.checked), pakai = dicentang.filter(x => x.node.value === x.lama), diketik = dicentang.length - pakai.length; // yang baru diketik pengguna tidak ditimpa
    if (!dicentang.length) return toast('Belum ada isian yang dicentang.');
    for (const x of pakai) { x.node.value = x.baru; x.node.closest('details')?.setAttribute('open', ''); }
    DLG.spjUsulBersih();
    toast(`${pakai.length} isian diterapkan.${diketik ? ` ${diketik} isian yang baru Anda ketik tidak ditimpa.` : ''} Periksa dulu, lalu Cetak atau Unduh Excel untuk menyimpannya.`);
  },
});
$('btnSpj').onclick = () => DLG.spjOpen();
$('spjCust').onchange = () => { DLG.spjUsulBersih(); DLG.spjGanti(); };
$('spjList').onchange = () => { DLG.spjUsulBersih(); DLG.spjFieldsFill(); };
$('spjDialog').addEventListener('close', DLG.spjUsulBersih);
$('btnSpjBerkas').onclick = () => $('spjBerkas').click();
$('spjBerkas').onchange = async e => { await DLG.spjUsulBuka([...e.target.files]); e.target.value = ''; };
$('btnSpjTempel').onclick = () => DLG.spjUsulTempel();
$('btnCancelSpj').onclick = () => $('spjDialog').close();
$('btnSpjXlsx').onclick = () => DLG.spjExcel();
$('spjForm').onsubmit = e => { e.preventDefault(); DLG.spjPrint(); };

/* ---------- Karyawan & penggajian ----------
   Dasar: UU 27/2026 Pelindungan Ketenagakerjaan (berlaku 28-10-2026; mencabut UU 13/2003 serta Pasal 80 huruf a dan Pasal 81 Lampiran UU 6/2023, Pasal 311),
   PP 35/2021 (lembur) dan PP 36/2021 (upah) tetap berlaku sepanjang tidak bertentangan (Pasal 310), Permenaker 6/2016 (THR), PP 58/2023 (TER PPh 21).
   Pilihan upah minimum dan seluruh tarif BPJS bisa diatur sendiri di Karyawan → Aturan. */
const empOf = id => state.employees.find(e => e.id === id);
const monthsBetween = (a, b) => {
  if (!a || !b || b < a) return 0;
  let m = (+b.slice(0, 4) - +a.slice(0, 4)) * 12 + +b.slice(5, 7) - +a.slice(5, 7);
  if (+b.slice(8) < +a.slice(8)) m--;
  return Math.max(0, m);
};
const terPct = (ptkp, bruto) => TER[TER_CAT[ptkp]].find(([up]) => bruto / 1e6 <= up)[1];
function pasal17(pkp) {
  let tax = 0, low = 0;
  for (const [up, r] of PASAL17) { if (pkp <= low) break; tax += (Math.min(pkp, up) - low) * r / 100; low = up; }
  return Math.floor(tax);
}
const empWage = e => e.wage + e.allow;
const belowMin = e => state.hr.umpMode === 'wajib' && state.hr.ump > 0 && e.status !== 'harian' && empWage(e) < state.hr.ump;
// Usaha mikro/kecil: batas bawah = batas kesepakatan yang diisi, tetapi tidak pernah di bawah 50% upah minimum yang berlaku
// (UU 27/2026 Pasal 144 ayat (3)); tanpa UMP/UMK dan tanpa batas kesepakatan tidak ada yang bisa diperiksa
const umkFloor = hr => Math.max(hr.floor || 0, hr.ump > 0 ? Math.ceil(hr.ump / 2) : 0);
const belowFloor = e => state.hr.umpMode === 'kesepakatan' && umkFloor(state.hr) > 0 && e.status !== 'harian' && empWage(e) < umkFloor(state.hr);
const empActive = (e, ym) => (!e.joinDate || e.joinDate <= lastDayOf(ym)) && (!e.exitDate || e.exitDate >= ym + '-01');

// Upah pokok dan tunjangan tetap bulan ini. Masuk atau keluar di tengah bulan: upah bulanan dihitung sebanding hari kalender
function payBase(e, inp, ym) {
  const harian = e.status === 'harian', days = harian ? inp.days || 0 : 0;
  const first = ym + '-01', last = lastDayOf(ym), from = e.joinDate > first ? e.joinDate : first, to = e.exitDate && e.exitDate < last ? e.exitDate : last;
  const frac = harian ? 1 : Math.max(0, +to.slice(8) - +from.slice(8) + 1) / +last.slice(8);
  const base = harian ? Math.round(e.wage * days) : Math.round(e.wage * frac), fixed = harian ? e.allow : Math.round(e.allow * frac);
  return {harian, days, frac, base, fixed, wage: base + fixed};
}
// Upah lembur: UU 27/2026 Pasal 116 dan 125, pelaksananya PP 35/2021 Pasal 31-33 (Pasal 310). Upah sejam = 1/173 upah sebulan;
// UU 27/2026 Pasal 116 ayat (3) memakai upah pokok + tunjangan tetap, aplikasi memakai batas bawah 75% PP 35/2021 Pasal 32 ayat (4)
// (bila ada tunjangan tidak tetap) sehingga tidak pernah lebih rendah
function hourlyRate(e, hr, harian, varAllow) {
  const monthly = (harian ? e.wage * (hr.workDays === 6 ? 25 : 21) : e.wage) + e.allow, all = monthly + varAllow;
  return (varAllow && monthly < all * .75 ? all * .75 : monthly) / 173;
}
function payOvertime(e, inp, hr, harian, varAllow) {
  const hourly = hourlyRate(e, hr, harian, varAllow);
  const otHours = inp.otHours || 0, otDays = otHours ? Math.min(otHours, inp.otDays || Math.ceil(otHours / 4)) : 0;
  const hdHours = inp.hdHours || 0, hdDays = hdHours ? inp.hdDays || 1 : 0, L = hr.workDays === 6 ? 7 : 8;
  const hdPay = h => h <= L ? 2 * h : 2 * L + 3 * Math.min(1, h - L) + 4 * Math.max(0, h - L - 1);
  const hs = DLG.shortHoliday(inp, hr);
  const ot = Math.round(hourly * (1.5 * otDays + 2 * (otHours - otDays) + (hdDays ? hdDays * hdPay(hdHours / hdDays) : 0) + hs.units));
  return {otHours, hdHours: hdHours + hs.hours, ot};
}
Object.assign(DLG, {
  // Hari libur resmi jatuh pada hari kerja terpendek (pola 6 hari kerja): jam 1-5 2x, jam 6 3x, jam 7-9 4x
  // (UU 27/2026 Pasal 125 ayat (3) huruf b = PP 35/2021 Pasal 31 ayat (2) huruf b). Pola 5 hari kerja tidak punya ketentuan ini.
  shortHoliday(inp, hr) {
    const hours = hr.workDays === 6 ? inp.hsHours || 0 : 0, days = hours ? inp.hsDays || 1 : 0, h = days ? hours / days : 0;
    const units = h <= 5 ? 2 * h : 10 + 3 * Math.min(1, h - 5) + 4 * Math.max(0, h - 6);
    return {hours, units: days * units};
  },
  // Isian proses gaji: hari kerja hanya untuk upah harian; libur di hari kerja terpendek hanya untuk pola 6 hari kerja
  runShown: (k, e) => (k !== 'days' || e.status === 'harian') && (!k.startsWith('hs') || state.hr.workDays === 6)
});
// BPJS dihitung dari upah pokok + tunjangan tetap; JP dan Kesehatan memakai batas upah tertinggi
const pctOf = (b, p) => Math.round(b * p / 100);
function bpjsBases(e, hr, harian, wage) {
  const bw = harian ? wage : e.wage + e.allow;
  return {bw, jp: Math.min(bw, hr.jpCap), kes: Math.min(bw, hr.kesCap), tk: e.bpjsTk, ks: e.bpjsKes && hr.onKes};
}
function bpjsCo(b, hr) {
  const on = f => b.tk && hr[f];
  return {jkk: on('onJkk') ? pctOf(b.bw, hr.jkk) : 0, jkm: on('onJkm') ? pctOf(b.bw, hr.jkm) : 0, jht: on('onJht') ? pctOf(b.bw, hr.jhtCo) : 0,
    jp: on('onJp') ? pctOf(b.jp, hr.jpCo) : 0, kes: b.ks ? pctOf(b.kes, hr.kesCo) : 0};
}
function bpjsEe(b, hr) {
  const on = f => b.tk && hr[f];
  return {jht: on('onJht') ? pctOf(b.bw, hr.jhtEe) : 0, jp: on('onJp') ? pctOf(b.jp, hr.jpEe) : 0, kes: b.ks ? pctOf(b.kes, hr.kesEe) : 0};
}
// PPh 21 pegawai tidak tetap harian, Desember/bulan keluar (Pasal 17 setahun), dan bulan biasa (TER)
function pphHarian(b, days) { const perDay = days ? b / days : b; return perDay > 2.5e6 ? pasal17(Math.round(b * .5)) : perDay <= 450000 ? 0 : Math.floor(b * .005); }
function pphDesember(e, prior, ee, b) {
  const yb = prior.bruto + b, neto = yb - Math.min(yb * .05, 500000 * (prior.months + 1)) - prior.iur - ee.jht - ee.jp;
  return pasal17(Math.floor(Math.max(0, neto - PTKP[e.ptkp]) / 1000) * 1000) - prior.pph;
}
const pphOf = (e, c, b) => c.harian ? pphHarian(b, c.days) : c.dec ? pphDesember(e, c.prior, c.ee, b) : Math.floor(b * terPct(e.ptkp, b) / 100);
// Pajak ditanggung perusahaan: tunjangan pajak dicari berulang sampai stabil (gross-up)
function payTax(e, c, b0) {
  let taxAllow = 0;
  if (e.taxBy !== 'perusahaan') return {taxAllow, pph: pphOf(e, c, b0)};
  for (let n = 0; n < 40; n++) { const next = Math.max(0, pphOf(e, c, b0 + taxAllow)); if (next === taxAllow) break; taxAllow = next; }
  return {taxAllow, pph: taxAllow};
}
// Perhitungan satu karyawan satu bulan; prior = akumulasi Januari s.d. bulan sebelumnya, untuk hitung ulang Desember
function payCalc(e, inp, ym, prior) {
  const hr = state.hr, {harian, days, frac, base, fixed, wage} = payBase(e, inp, ym);
  const varAllow = inp.varAllow || 0, bonus = inp.bonus || 0, deduct = inp.deduct || 0;
  const {otHours, hdHours, ot} = payOvertime(e, inp, hr, harian, varAllow);
  const bb = bpjsBases(e, hr, harian, wage), co = bpjsCo(bb, hr), ee = bpjsEe(bb, hr);
  const coTotal = co.jkk + co.jkm + co.jht + co.jp + co.kes, eeTotal = ee.jht + ee.jp + ee.kes;
  const cash = wage + varAllow + ot + bonus;
  // Objek PPh 21: JKK, JKM, dan BPJS Kesehatan bagian perusahaan ikut menambah bruto; JHT dan JP bagian perusahaan tidak
  const b0 = cash + co.jkk + co.jkm + co.kes, dec = (ym.endsWith('-12') || (e.exitDate || '').startsWith(ym)) && !harian;
  const {taxAllow, pph} = payTax(e, {harian, days, dec, prior, ee}, b0);
  const bruto = b0 + taxAllow, net = cash - eeTotal - deduct - (e.taxBy === 'perusahaan' ? 0 : pph);
  return {empId: e.id, name: e.name, title: e.title, ptkp: e.ptkp, status: e.status, taxBy: e.taxBy, days, otHours, hdHours, rate: harian || dec ? 0 : terPct(e.ptkp, bruto),
    base, fixed, varAllow, ot, bonus, deduct, taxAllow, bruto, pph, net, co, ee, coTotal, eeTotal, dec, frac};
}
function yearPrior(empId, ym) {
  const p = {bruto: 0, iur: 0, pph: 0, months: 0};
  for (const r of state.payrolls) {
    if (r.period.slice(0, 4) !== ym.slice(0, 4) || r.period >= ym) continue;
    for (const l of r.lines) if (l.empId === empId) { p.bruto += l.bruto; p.iur += l.ee.jht + l.ee.jp; p.pph += l.pph; p.months++; }
  }
  return p;
}
const lineCo = l => l.co.jkk + l.co.jkm + l.co.jht + l.co.jp + l.co.kes;
const lineEe = l => l.ee.jht + l.ee.jp + l.ee.kes;
const paySum = p => p.lines.reduce((s, l) => { s.net += l.net; s.pph += l.pph; s.co += lineCo(l); s.ee += lineEe(l); s.deduct += l.deduct; return s; }, {net: 0, pph: 0, co: 0, ee: 0, deduct: 0});
function pkwtComp(e, upTo) {
  const m = monthsBetween(e.joinDate, e.exitDate || upTo || today());
  return m >= 1 ? Math.round(m / 12 * empWage(e)) : 0;
}
function journalBal(acc) {
  let b = 0;
  for (const x of M().journal) { if (x.cr.code === acc.code) b += x.amt; if (x.dr.code === acc.code) b -= x.amt; }
  return b;
}

let hrTab = 'emp';
// Kartu ringkas SDM: karyawan aktif, beban gaji terakhir (perusahaan / karyawan), utang PPh 21 dan BPJS
function hrCardRows(act, lastRun, s) {
  return [
    ['Karyawan aktif', String(act.length), '', `${act.filter(e => e.status === 'pkwtt').length} tetap · ${act.filter(e => e.status === 'pkwt').length} kontrak · ${act.filter(e => e.status === 'harian').length} harian`],
    ['Ditanggung perusahaan', s ? rp(s.co + lastRun.lines.reduce((x, l) => x + l.taxAllow, 0)) : '—', 'out', s ? 'BPJS + PPh ditanggung, ' + ymLabel(lastRun.period) : ''],
    ['Ditanggung karyawan', s ? rp(s.ee + lastRun.lines.reduce((x, l) => x + (l.taxBy === 'karyawan' ? l.pph : 0), 0)) : '—', '', s ? 'BPJS + PPh 21 dipotong gaji' : ''],
    ['Utang PPh 21', rp(journalBal(ACC_PPH21)), '', 'Belum disetor'],
    ['Utang BPJS', rp(journalBal(ACC_BPJS)), '', 'Belum disetor'],
  ];
}
const empBadgeCls = st => st === 'pkwtt' ? 'in' : st === 'pkwt' ? 'warn' : 'tr';
const empContractEnd = e => e.status === 'pkwt' && e.endDate ? fmtDate(e.endDate) : '—';
// Upah merah bila di bawah upah minimum / batas kesepakatan; pekerja harian per hari
const empWageCell = e => el('td', {'data-label': 'Upah', class: 'num ' + (belowMin(e) || belowFloor(e) ? 'out' : '')}, rp(empWage(e)) + (e.status === 'harian' ? '/hari' : ''));
function renderHr() {
  document.querySelectorAll('#hrTabs button').forEach(b => { b.classList.toggle('on', b.dataset.tab === hrTab); b.setAttribute('aria-pressed', b.dataset.tab === hrTab); });
  ['emp', 'pay', 'rules', 'att', 'leave', 'kas', 'doc', 'rev', 'shift'].forEach(k => $('hr-' + k).style.display = k === hrTab ? '' : 'none');
  const ym = today().slice(0, 7), act = state.employees.filter(e => empActive(e, ym));
  const lastRun = state.payrolls.slice().sort((a, b) => b.period.localeCompare(a.period))[0], s = lastRun && paySum(lastRun);
  $('hrCards').replaceChildren(...hrCardRows(act, lastRun, s).map(statCardEl));
  if (hrTab === 'rules') return renderRules();
  if (['att', 'leave', 'kas'].includes(hrTab)) return renderHrExtra();
  if (['doc', 'rev', 'shift'].includes(hrTab)) return renderHrMore();
  if (hrTab === 'pay') {
    $('payBody').replaceChildren(...(state.payrolls.length ? state.payrolls.slice().sort((a, b) => b.period.localeCompare(a.period)).map(p => {
      const t = paySum(p);
      return el('tr', null, el('td', {'data-label': 'Periode'}, el('b', null, ymLabel(p.period))), el('td', {'data-label': 'No. bukti'}, p.ref), el('td', {'data-label': 'Karyawan'}, p.lines.length),
        el('td', {'data-label': 'Gaji bersih', class: 'num'}, rp(t.net)), el('td', {'data-label': 'PPh 21', class: 'num'}, rp(t.pph)),
        el('td', {'data-label': 'BPJS perusahaan', class: 'num'}, rp(t.co)), el('td', {'data-label': 'BPJS karyawan', class: 'num'}, rp(t.ee)),
        el('td', {'data-label': '', class: 'no-print num', style: 'white-space:nowrap'}, el('button', {class: 'btn sm', 'data-act': 'openPayRun', 'data-id': p.id}, 'Detail')));
    }) : [emptyRow(8, 'Belum ada penggajian.')]));
    return;
  }
  const now = today(), q = $('eSearch').value.toLowerCase();
  const rows = state.employees.filter(e => !q || (e.name + ' ' + e.title).toLowerCase().includes(q)).sort((a, b) => a.name.localeCompare(b.name));
  $('empBody').replaceChildren(...(rows.length ? rows.map(e => {
    const out = e.exitDate && e.exitDate < now, soon = e.status === 'pkwt' && e.endDate && daysBetween(now, e.endDate) <= 30;
    return el('tr', null, el('td', {'data-label': 'Nama'}, el('b', null, e.name), el('div', {class: 'muted', style: 'font-size:12px'}, e.title)),
      el('td', {'data-label': 'Status'}, el('span', {class: 'badge ' + empBadgeCls(e.status)}, EMP_STATUS[e.status]), out ? [' ', el('span', {class: 'badge out'}, 'Keluar')] : null),
      el('td', {'data-label': 'Mulai'}, e.joinDate ? fmtDate(e.joinDate) : '—'),
      el('td', {'data-label': 'Kontrak s.d.', class: soon ? 'out' : ''}, empContractEnd(e)),
      el('td', {'data-label': 'PTKP'}, e.ptkp),
      empWageCell(e),
      el('td', {'data-label': '', class: 'no-print num'}, el('button', {class: 'btn sm', 'data-act': 'openEmp', 'data-id': e.id}, 'Ubah')));
  }) : [emptyRow(7, 'Belum ada data karyawan.')]));
}
document.querySelectorAll('#hrTabs button').forEach(b => b.onclick = () => { hrTab = b.dataset.tab; renderHr(); rememberView(); });
$('eSearch').oninput = debounce(() => renderHr());

/* Aturan upah minimum & tarif */
const RULE_PCT = {hJkk: 'jkk', hJkm: 'jkm', hJhtCo: 'jhtCo', hJhtEe: 'jhtEe', hJpCo: 'jpCo', hJpEe: 'jpEe', hKesCo: 'kesCo', hKesEe: 'kesEe'};
const RULE_MONEY = {hUmp: 'ump', hFloor: 'floor', hJpCap: 'jpCap', hKesCap: 'kesCap'};
const RULE_ON = {hOnJkk: 'onJkk', hOnJkm: 'onJkm', hOnJht: 'onJht', hOnJp: 'onJp', hOnKes: 'onKes'};
function showUmpMode() {
  const wajib = $('hMode').value === 'wajib';
  $('hUmpWrap').style.display = '';
  $('hFloorWrap').style.display = wajib ? 'none' : '';
  $('hModeInfo').textContent = wajib
    ? 'Upah pokok + tunjangan tetap tidak boleh di bawah UMP/UMK yang ditetapkan gubernur. Isi angkanya dari keputusan gubernur tahun berjalan; aplikasi memberi peringatan bila ada upah di bawahnya.'
    : 'Usaha mikro dan kecil dikecualikan dari upah minimum. Upah ditetapkan berdasarkan kesepakatan pemberi kerja dan pekerja, paling rendah 50% dari upah minimum yang berlaku (UU 27/2026 Pasal 144). Isi UMP/UMK agar batas 50% itu diperiksa; batas bawah kesepakatan yang lebih tinggi boleh diisi. Uang kompensasi PKWT (UU 27/2026 Pasal 88) juga mengikuti kesepakatan (pelaksananya PP 35/2021 Pasal 16 ayat (6), tetap berlaku lewat Pasal 310).';
}
function renderRules() {
  const h = state.hr;
  $('hMode').value = h.umpMode; $('hDays').value = String(h.workDays);
  Object.entries(RULE_PCT).forEach(([id, k]) => { if (document.activeElement !== $(id)) $(id).value = String(h[k]).replace('.', ','); });
  Object.entries(RULE_MONEY).forEach(([id, k]) => { if (document.activeElement !== $(id)) $(id).value = h[k] ? h[k].toLocaleString('id-ID') : ''; });
  Object.entries(RULE_ON).forEach(([id, k]) => $(id).checked = h[k]);
  showUmpMode();
}
Object.keys(RULE_MONEY).forEach(id => moneyInput($(id)));
$('hMode').onchange = showUmpMode;
$('btnSaveRules').onclick = () => {
  const h = state.hr, before = JSON.stringify(h);
  h.umpMode = $('hMode').value === 'kesepakatan' ? 'kesepakatan' : 'wajib';
  h.workDays = +$('hDays').value === 6 ? 6 : 5;
  Object.entries(RULE_PCT).forEach(([id, k]) => h[k] = cleanPct($(id).value.replace(',', '.'), h[k]));
  Object.entries(RULE_MONEY).forEach(([id, k]) => h[k] = parseMoney($(id).value));
  Object.entries(RULE_ON).forEach(([id, k]) => h[k] = $(id).checked);
  if (before !== JSON.stringify(h)) log('ubah', 'aturan upah', '', `Upah minimum: ${h.umpMode}, UMP ${rp(h.ump)}, JKK ${h.jkk}%, batas JP ${rp(h.jpCap)}, batas Kesehatan ${rp(h.kesCap)}`);
  save(); toast('Aturan tersimpan');
};

/* Dialog karyawan */
let editingEmp = null;
const EMP_TEXT = {eName: 'name', eNik: 'nik', eNpwp: 'npwp', eTitle: 'title', eTkNo: 'bpjsTkNo', eKesNo: 'bpjsKesNo', eBank: 'bank'};
Object.assign(DLG, {
  // Upah di bawah UMP/UMK (mode wajib) atau di bawah batas bawah kesepakatan; null bila tidak ada catatan
  // Pesan batas upah usaha mikro/kecil: sebut Pasal 144 hanya bila batas 50% UMP/UMK yang berlaku, bukan batas kesepakatan yang diisi pengguna
  umkNote(hr) {
    const half = hr.ump > 0 ? Math.ceil(hr.ump / 2) : 0;
    return half >= (hr.floor || 0) ? `Upah di bawah 50% UMP/UMK ${rp(half)} (UU 27/2026 Pasal 144).` : `Upah di bawah batas bawah kesepakatan ${rp(hr.floor)}.`;
  },
  // PKWT melewati 4 tahun dihitung per tanggal (bukan bulan penuh): akhir kontrak > tanggal mulai + 4 tahun
  pkwtOver: (join, end) => end > String(+join.slice(0, 4) + 4) + join.slice(4),
  empMinNote(w, hr) {
    if (hr.umpMode === 'wajib' && hr.ump && w && w < hr.ump) return el('span', {class: 'out'}, `Upah di bawah UMP/UMK ${rp(hr.ump)}.`);
    if (hr.umpMode === 'kesepakatan' && umkFloor(hr) && w && w < umkFloor(hr)) return el('span', {class: 'out'}, DLG.umkNote(hr));
    return null;
  },
  empPkwtNotes(w, hr) {
    const notes = ['Jangka waktu PKWT paling lama 2 tahun dan hanya dapat diperpanjang 2 kali, masing-masing paling lama 1 tahun (UU 27/2026 Pasal 82 ayat (2)). Aplikasi hanya memeriksa total 4 tahun; jangka awal dan jumlah perpanjangan diperiksa sendiri.'];
    const j = $('eJoin').value, end = $('eEnd').value;
    if (j && end && DLG.pkwtOver(j, end)) notes.push(el('span', {class: 'out'}, 'Jangka waktu kontrak melebihi batas total 4 tahun (2 tahun + 2 kali perpanjangan 1 tahun).'));
    if (j && w) {
      const m = monthsBetween(j, end || today());
      notes.push(hr.umpMode === 'kesepakatan' ? 'Uang kompensasi saat kontrak berakhir mengikuti kesepakatan (usaha mikro/kecil).'
        : m >= 1 ? `Perkiraan uang kompensasi saat kontrak berakhir: ${rp(Math.round(m / 12 * w))} (${m} bulan ÷ 12 × upah).` : '');
    }
    return notes;
  },
});
function showEmpFields() {
  const st = $('eStatus').value;
  $('eEndWrap').style.display = st === 'pkwt' ? '' : 'none';
  $('eWageLabel').textContent = st === 'harian' ? 'Upah per hari (Rp)' : 'Gaji pokok per bulan (Rp)';
  const w = parseMoney($('eWage').value) + parseMoney($('eAllow').value), hr = state.hr, notes = [];
  if (st !== 'harian') notes.push(DLG.empMinNote(w, hr), !hr.ump ? 'Isi nilai UMP/UMK di tab Aturan agar upah bisa diperiksa.' : null);
  if (st === 'pkwt') notes.push(...DLG.empPkwtNotes(w, hr));
  $('eHint').replaceChildren(...notes.filter(Boolean).flatMap((x, i) => i ? [el('br'), x] : [x]));
}
function openEmp(id) {
  editingEmp = id ? empOf(id) : null;
  const e = editingEmp || {status: 'pkwtt', gender: 'L', ptkp: 'TK/0', taxBy: 'karyawan', bpjsTk: true, bpjsKes: true, joinDate: today()};
  $('empTitle').textContent = editingEmp ? 'Ubah Data Karyawan' : 'Karyawan Baru';
  Object.entries(EMP_TEXT).forEach(([el, k]) => $(el).value = e[k] || '');
  $('eGender').value = e.gender; $('eStatus').value = e.status; $('ePtkp').value = e.ptkp; $('eTaxBy').value = e.taxBy;
  $('eJoin').value = e.joinDate || ''; $('eEnd').value = e.endDate || ''; $('eExit').value = e.exitDate || '';
  $('eWage').value = e.wage ? e.wage.toLocaleString('id-ID') : ''; $('eAllow').value = e.allow ? e.allow.toLocaleString('id-ID') : '';
  $('eTk').checked = e.bpjsTk; $('eKes').checked = e.bpjsKes;
  $('btnDeleteEmp').style.display = editingEmp ? '' : 'none';
  showEmpFields();
  $('empDialog').showModal();
}
moneyInput($('eWage')); moneyInput($('eAllow'));
['eStatus', 'eWage', 'eAllow', 'eJoin', 'eEnd'].forEach(id => $(id).addEventListener('input', showEmpFields));
$('btnCancelEmp').onclick = () => $('empDialog').close();
Object.assign(DLG, {
  // Pesan galat isian karyawan, atau '' bila sah (urutan = urutan pesan yang tampil)
  empError(name, status) {
    if (!name) return 'Isi nama karyawan';
    if (!DATE_RE.test($('eJoin').value)) return 'Isi tanggal mulai kerja';
    if (parseMoney($('eWage').value) <= 0) return 'Isi upah';
    const nik = $('eNik').value.trim();
    if (nik && !/^\d{16}$/.test(nik)) return 'NIK harus 16 angka';
    return DLG.empDateError(status);
  },
  empDateError(status) {
    const join = $('eJoin').value, end = $('eEnd').value, exit = $('eExit').value;
    if (status === 'pkwt' && !DATE_RE.test(end)) return 'Isi tanggal berakhir kontrak (PKWT)';
    if (status === 'pkwt' && end <= join) return 'Tanggal berakhir kontrak harus setelah tanggal mulai';
    if (status === 'pkwt' && DLG.pkwtOver(join, end)) return 'PKWT paling lama 4 tahun: 2 tahun dan paling banyak 2 kali perpanjangan masing-masing 1 tahun (UU 27/2026 Pasal 82 ayat (2))';
    if (exit && exit < join) return 'Tanggal keluar tidak boleh sebelum tanggal mulai';
    return '';
  },
  empData(status) {
    const data = {gender: $('eGender').value === 'P' ? 'P' : 'L', status, ptkp: $('ePtkp').value, taxBy: $('eTaxBy').value === 'perusahaan' ? 'perusahaan' : 'karyawan',
      joinDate: $('eJoin').value, endDate: status === 'pkwt' ? $('eEnd').value : '', exitDate: $('eExit').value,
      wage: parseMoney($('eWage').value), allow: parseMoney($('eAllow').value), bpjsTk: $('eTk').checked, bpjsKes: $('eKes').checked};
    Object.entries(EMP_TEXT).forEach(([el, k]) => data[k] = $(el).value.trim().slice(0, 120));
    return data;
  },
  // Rincian pribadi dan upah tidak ditulis ke jejak audit, karena jejak audit terbaca semua anggota
  empStore(data, status) {
    if (editingEmp) {
      Object.assign(editingEmp, data);
      log('ubah', 'karyawan', editingEmp.id, `${data.name} · ${EMP_STATUS[status]}`);
    } else {
      const e = {id: uid(), created: Date.now(), ...data};
      state.employees.push(e);
      log('tambah', 'karyawan', e.id, `${data.name} · ${EMP_STATUS[status]}`);
    }
  },
});
$('empForm').onsubmit = ev => {
  const fail = msg => { ev.preventDefault(); toast(msg); };
  const name = $('eName').value.trim(), status = $('eStatus').value;
  const err = DLG.empError(name, status);
  if (err) return fail(err);
  const data = DLG.empData(status);
  if ((belowMin(data) || belowFloor(data)) && !confirm(`Upah ${data.name} ${rp(empWage(data))} di bawah batas yang diatur di tab Aturan. Tetap simpan?`)) return fail('Dibatalkan');
  DLG.empStore(data, status);
  save(); toast('Data karyawan tersimpan');
};
$('btnDeleteEmp').onclick = () => {
  if (!editingEmp) return;
  if (state.payrolls.some(p => p.lines.some(l => l.empId === editingEmp.id))) return toast('Sudah ada riwayat gaji. Isi tanggal keluar saja agar riwayatnya tetap tersimpan.');
  if (!confirm('Hapus data karyawan ini?')) return;
  log('hapus', 'karyawan', editingEmp.id, editingEmp.name);
  state.employees = state.employees.filter(x => x !== editingEmp);
  $('empDialog').close(); save();
};
$('btnAddEmp').onclick = () => openEmp();

/* Proses gaji: perhitungan langsung tampil saat angka diisi */
const RUN_INPUTS = [['days', 'Hari kerja', 0], ['varAllow', 'Tunjangan tidak tetap', 1], ['otHours', 'Jam lembur hari kerja', 0], ['otDays', 'Dalam berapa hari', 0],
  ['hdHours', 'Jam lembur hari libur', 0], ['hdDays', 'Dalam berapa hari', 0],
  ['hsHours', 'Jam lembur libur resmi di hari kerja terpendek', 0], ['hsDays', 'Dalam berapa hari', 0], ['bonus', 'Bonus / THR', 1], ['deduct', 'Potongan kasbon', 1]];
const runPeriod = () => /^\d{4}-\d{2}$/.test($('runPeriod').value) ? $('runPeriod').value : today().slice(0, 7);
function runInputs(row) {
  const o = {};
  row.querySelectorAll('input[data-k]').forEach(x => o[x.dataset.k] = x.classList.contains('m') ? parseMoney(x.value) : parseQty(x.value));
  return o;
}
function runRowCalc(row) {
  const e = empOf(row.dataset.id), ym = runPeriod();
  return payCalc(e, runInputs(row), ym, yearPrior(e.id, ym));
}
// Batas waktu lembur: UU 27/2026 Pasal 116 ayat (1) huruf c (PP 35/2021 Pasal 26); lembur di hari libur tidak termasuk batas ini
// Batas lembur hari libur per hari (UU 27/2026 Pasal 125): 11 jam (6 hari kerja), 12 jam (5 hari kerja), 9 jam bila libur di hari kerja terpendek
function holidayOtOver(inp) {
  const L = state.hr.workDays === 6 ? 11 : 12, hs = DLG.shortHoliday(inp, state.hr).hours;
  return [inp.hdHours && inp.hdHours / (inp.hdDays || 1) > L ? `Lembur hari libur melebihi ${L} jam sehari.` : '',
    hs / (inp.hsDays || 1) > 9 ? 'Lembur libur resmi di hari kerja terpendek melebihi 9 jam sehari.' : ''].filter(Boolean);
}
function otWarn(ym, inp) {
  const w = [], days = +lastDayOf(ym).slice(8), h = inp.otHours || 0, d = inp.otDays || Math.ceil(h / 4), hd = holidayOtOver(inp);
  if (h && h / d > 4) w.push('Lembur hari kerja melebihi 4 jam sehari.');
  if (h > 18 * days / 7) w.push(`Lembur hari kerja melebihi 18 jam seminggu (sekitar ${Math.floor(18 * days / 7)} jam sebulan).`);
  w.push(...hd);
  if (h && h / d >= 4) w.push('Lembur 4 jam atau lebih wajib diberi makan dan minum minimal 1.400 kkal, tidak bisa diganti uang.');
  return w;
}
function runRefresh() {
  const tot = {net: 0, pph: 0, co: 0, ee: 0, taxAllow: 0};
  $('runRows').querySelectorAll('.prow').forEach(row => {
    const c = runRowCalc(row);
    tot.net += c.net; tot.pph += c.pph; tot.co += c.coTotal; tot.ee += c.eeTotal; tot.taxAllow += c.taxAllow;
    const karyawanPph = c.taxBy === 'karyawan' ? c.pph : 0;
    const warn = otWarn(runPeriod(), runInputs(row));
    const baris = (nama, co, ee, cls) => el('tr', cls ? {class: cls} : null, el('td', null, nama), el('td', {class: 'num'}, co), el('td', {class: 'num'}, ee));
    row.querySelector('.pcalc').replaceChildren(...warn.map(x => el('div', {class: 'out'}, x)),
      el('table', {class: 'split'}, el('thead', null, el('tr', null, el('th'), el('th', {class: 'num'}, 'Perusahaan'), el('th', {class: 'num'}, 'Karyawan'))),
        el('tbody', null, baris('JKK', rp(c.co.jkk), '—'), baris('JKM', rp(c.co.jkm), '—'), baris('JHT', rp(c.co.jht), rp(c.ee.jht)), baris('JP', rp(c.co.jp), rp(c.ee.jp)), baris('BPJS Kesehatan', rp(c.co.kes), rp(c.ee.kes)),
          baris(`PPh 21 ${c.dec ? '(hitung ulang masa terakhir)' : c.status === 'harian' ? '(TER harian)' : `(TER ${TER_CAT[c.ptkp]} ${String(c.rate).replace('.', ',')}%)`}`, rp(c.taxAllow), rp(karyawanPph)),
          baris('Total ditanggung', rp(c.coTotal + c.taxAllow), rp(c.eeTotal + karyawanPph), 'total'))),
      el('div', {style: 'margin-top:6px'}, `Upah ${rp(c.base + c.fixed)}${c.frac < 1 ? ` (prorata ${pct(c.frac * 100)})` : ''}${c.ot ? ' · lembur ' + rp(c.ot) : ''} · bruto pajak ${rp(c.bruto)} · `, el('b', null, `Gaji bersih ${rp(c.net)}`), c.net < 0 ? [' ', el('span', {class: 'out'}, 'minus, periksa potongan')] : null));
  });
  $('runTotal').replaceChildren('Dibayar ke karyawan ', el('b', null, rp(tot.net)), ' · PPh 21 disetor ', el('b', null, rp(tot.pph)), ' · BPJS disetor ', el('b', null, rp(tot.co + tot.ee)), ` (perusahaan ${rp(tot.co)}, karyawan ${rp(tot.ee)})`);
}
function renderRun() {
  const ym = runPeriod(), doneIds = new Set(state.payrolls.filter(p => p.period === ym).flatMap(p => p.lines.map(l => l.empId)));
  const emps = state.employees.filter(e => empActive(e, ym) && !doneIds.has(e.id)).sort((a, b) => a.name.localeCompare(b.name));
  $('runInfo').textContent = doneIds.size ? `${doneIds.size} karyawan sudah digaji untuk ${ymLabel(ym)} dan tidak ditampilkan lagi.` : '';
  $('runRows').replaceChildren(...(emps.length ? emps.map(e => el('div', {class: 'prow', 'data-id': e.id},
    el('div', {style: 'display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:8px'}, el('div', null, el('b', null, e.name), ' ', el('span', {class: 'muted'}, `${e.title ?? ''} · ${EMP_STATUS[e.status]} · ${e.ptkp ?? ''}`)),
      el('button', {type: 'button', class: 'btn sm', 'data-act': 'fillThr', 'data-id': e.id}, 'Hitung THR')),
    el('div', {class: 'form-grid pin'}, RUN_INPUTS.filter(([k]) => DLG.runShown(k, e)).map(([k, label, money]) => el('label', {class: 'f'}, label, el('input', {'data-k': k, class: money ? 'm' : '', inputmode: money ? 'numeric' : 'decimal'})))),
    belowMin(e) ? el('div', {class: 'out', style: 'font-size:12px;margin-top:6px'}, `Upah di bawah UMP/UMK ${rp(state.hr.ump)}.`) : null,
    el('div', {class: 'pcalc'}))) : [el('div', {class: 'empty'}, 'Tidak ada karyawan yang perlu digaji pada periode ini.')]));
  $('runRef').value = nextCode('GJ', $('runDate').value || today(), state.payrolls.map(p => p.ref));
  erpRunPrefill(ym);
  runRefresh();
}
$('runRows').addEventListener('input', e => {
  if (e.target.classList.contains('m')) { const n = parseMoney(e.target.value); e.target.value = n ? n.toLocaleString('id-ID') : ''; }
  const row = e.target.closest('.prow'); if (row) runRefresh();
});
function openRun() {
  if (!state.employees.length) return toast('Tambahkan data karyawan dulu');
  if (!state.accounts.length) return toast('Tambahkan akun dulu di menu Atur');
  fillSelect($('runAcc'), state.accounts);
  $('runPeriod').value = today().slice(0, 7); $('runDate').value = today();
  renderRun();
  $('runDialog').showModal();
}
$('runPeriod').oninput = renderRun;
$('runDate').onchange = () => { $('runRef').value = nextCode('GJ', $('runDate').value || today(), state.payrolls.map(p => p.ref)); };
$('btnRun').onclick = openRun;
$('btnCancelRun').onclick = () => $('runDialog').close();
// Pesan galat isian penggajian sebelum dihitung, atau '' bila sah
function runFormError(rows, date, ref) {
  if (!rows.length) return 'Tidak ada karyawan pada periode ini';
  if (!DATE_RE.test(date)) return 'Isi tanggal bayar';
  if (isLocked(date)) return lockMsg();
  if (!ref) return 'No. bukti wajib diisi';
  if (state.tx.some(t => t.ref === ref)) return `No. bukti ${ref} sudah dipakai`;
  return '';
}
$('runForm').onsubmit = ev => {
  const fail = msg => { ev.preventDefault(); toast(msg); };
  const date = $('runDate').value, ref = $('runRef').value.trim().slice(0, 40), period = runPeriod();
  const rows = [...$('runRows').querySelectorAll('.prow')];
  const err = runFormError(rows, date, ref);
  if (err) return fail(err);
  const over = rows.flatMap(r => otWarn(period, runInputs(r)).filter(x => /melebihi/.test(x)));
  if (over.length && !confirm(`Ada lembur melebihi batas UU 27/2026 Pasal 116 dan 125 (PP 35/2021 Pasal 26 dan 31):\n${[...new Set(over)].join('\n')}\nTetap simpan?`)) return fail('Dibatalkan');
  const lines = rows.map(runRowCalc).map(cleanPayLine).filter(l => l.bruto > 0);
  if (!lines.length) return fail('Belum ada upah yang diisi');
  if (lines.some(l => l.net < 0)) return fail('Ada gaji bersih minus; periksa potongan');
  const p = {id: uid(), created: Date.now(), period, date, ref, accountId: $('runAcc').value, lines}, s = paySum(p);
  if (s.net <= 0) return fail('Total gaji harus lebih dari 0');
  state.payrolls.push(p);
  state.tx.push({id: uid(), created: Date.now(), type: 'out', date, ref, amount: s.net, accountId: p.accountId, categoryId: sysCat('5-201')?.id, toAccountId: null,
    desc: `Gaji ${ymLabel(period)} (${lines.length} karyawan)`, payrollId: p.id});
  log('tambah', 'penggajian', p.id, `${ref} · ${period} · ${lines.length} karyawan · bersih ${rp(s.net)} · PPh 21 ${rp(s.pph)} · BPJS ${rp(s.co + s.ee)}`);
  hrTab = 'pay'; save(); toast('Penggajian tersimpan · ' + ref);
};

let viewingRun = null;
function openPayRun(id) {
  viewingRun = state.payrolls.find(p => p.id === id); if (!viewingRun) return;
  const p = viewingRun, s = paySum(p);
  $('prTitle').textContent = `Gaji ${ymLabel(p.period)} · ${p.ref}`;
  $('prBody').replaceChildren(frag(el('table', {class: 'rtable'}, el('thead', null, el('tr', null, el('th', null, 'Nama'), ['Bruto', 'BPJS perusahaan', 'BPJS karyawan', 'PPh 21', 'Bersih'].map(h => el('th', {class: 'num'}, h)), el('th'))),
    el('tbody', null, p.lines.map(l => el('tr', null, el('td', {'data-label': 'Nama'}, l.name), el('td', {'data-label': 'Bruto', class: 'num'}, rp(l.bruto)), el('td', {'data-label': 'BPJS perusahaan', class: 'num'}, rp(lineCo(l))),
      el('td', {'data-label': 'BPJS karyawan', class: 'num'}, rp(lineEe(l))), el('td', {'data-label': 'PPh 21', class: 'num'}, rp(l.pph) + (l.taxBy === 'perusahaan' ? ' (ditanggung)' : '')), el('td', {'data-label': 'Bersih', class: 'num'}, el('b', null, rp(l.net))),
      el('td', {'data-label': '', class: 'num'}, el('button', {type: 'button', class: 'btn sm', 'data-act': 'printSlip', 'data-id': l.empId}, 'Slip')))))),
    el('p', {class: 'muted'}, `Dibayar ${fmtDate(p.date)} dari ${accName(p.accountId)}. Total bersih ${rp(s.net)}, PPh 21 ${rp(s.pph)}, BPJS ${rp(s.co + s.ee)}.`),
    isLocked(p.date) ? el('div', {class: 'notice'}, lockMsg()) : null));
  $('btnDeleteRun').style.display = isLocked(p.date) ? 'none' : '';
  $('prDialog').showModal();
}
$('btnClosePr').onclick = () => $('prDialog').close();
$('btnDeleteRun').onclick = () => {
  const p = viewingRun;
  if (!p || isLocked(p.date)) return toast(lockMsg());
  if (state.payrolls.some(x => x !== p && x.period > p.period && x.period.slice(0, 4) === p.period.slice(0, 4) && x.period.endsWith('-12'))) return toast('Gaji Desember tahun ini sudah dihitung; hapus gaji Desember dulu.');
  const reason = askReason('menghapus penggajian'); if (!reason) return;
  log('hapus', 'penggajian', p.id, `${p.ref} · ${p.period} · alasan: ${reason}`);
  DLG.txHapus(t => t.payrollId === p.id);
  state.payrolls = state.payrolls.filter(x => x !== p);
  $('prDialog').close(); save(); toast('Penggajian dihapus (tercatat di jejak audit)');
};
// Rincian slip gaji: penerimaan, potongan, dan gaji bersih (baris bernilai nol tidak dicetak)
function slipTable(l) {
  const row = (a, b) => el('tr', null, el('td', null, a), el('td', {class: 'num'}, rp(b))), opt = (a, b) => b ? row(a, b) : null;
  return tbl(null, sectRow('Penerimaan'), row('Gaji pokok', l.base), row('Tunjangan tetap', l.fixed), opt('Tunjangan tidak tetap', l.varAllow), opt('Upah lembur', l.ot), opt('Bonus / THR', l.bonus),
    sectRow('Potongan'), row('BPJS JHT (2%)'.replace('2%', state.hr.jhtEe + '%'), l.ee.jht), row('BPJS JP', l.ee.jp), row('BPJS Kesehatan', l.ee.kes), l.taxBy === 'karyawan' ? row('PPh 21', l.pph) : null, opt('Kasbon', l.deduct),
    el('tr', {class: 'total'}, el('td', null, 'Gaji bersih diterima'), el('td', {class: 'num'}, rp(l.net))));
}
function printSlip(empId) {
  const p = viewingRun, l = p?.lines.find(x => x.empId === empId); if (!l) return;
  const sp = () => el('div', {class: 'sp'});
  $('printArea').replaceChildren(el('div', {class: 'report'}, kopEl('SLIP GAJI', ymLabel(p.period) + ' · No. ' + (p.ref ?? '')),
    el('p', null, 'Nama: ', el('b', null, l.name), el('br'), 'Jabatan: ' + (l.title ?? ''), el('br'), 'Status PTKP: ' + (l.ptkp ?? ''), el('br'), 'Tanggal bayar: ' + fmtDate(p.date)),
    slipTable(l),
    pMuted(`Ditanggung perusahaan (tidak memotong gaji): BPJS ${rp(lineCo(l))}${l.taxBy === 'perusahaan' ? `, PPh 21 ${rp(l.pph)}` : ''}.`),
    el('p', null, el('i', null, terbilang(l.net))),
    el('div', {class: 'sign'}, el('div', null, 'Penerima', sp(), el('b', null, l.name.toUpperCase())), el('div', null, 'Disetujui oleh', sp(), el('b', null, state.company.checkedName ? state.company.checkedName.toUpperCase() : '(..............................)')))));
  document.body.classList.add('print-voucher');
  window.print();
}
function setorUtang(acc) {
  const amt = Math.max(0, journalBal(acc));
  openTx();
  setTxType('out');
  $('txCat').value = sysCat(acc.code)?.id || '';
  $('txAmount').value = amt ? amt.toLocaleString('id-ID') : '';
  $('txDesc').value = `Setoran ${acc === ACC_PPH21 ? 'PPh 21' : 'iuran BPJS'} (isi NTPN/kode bayar)`;
}
$('btnSetorPph').onclick = () => setorUtang(ACC_PPH21);
$('btnSetorBpjs').onclick = () => setorUtang(ACC_BPJS);

Object.assign(ACTIONS, {
  openTrade: id => openTrade(id), openItem: id => { afterItem = null; openItem(id); }, openVendor: id => { afterVendor = null; openVendor(id); },
  openEmp, openPayRun, printSlip,
  delLine: n => { tradeLines.splice(+n, 1); if (!tradeLines.length) tradeLines.push({itemId: '', qty: 1, price: 0}); renderTradeLines(); },
  // THR: Permenaker 6/2016 Pasal 3, dihitung dari upah pokok + tunjangan tetap
  fillThr: id => {
    const e = empOf(id), row = $('runRows').querySelector(`.prow[data-id="${CSS.escape(id)}"]`); if (!e || !row) return;
    const m = monthsBetween(e.joinDate, $('runDate').value || today());
    if (m < 1) return toast('Masa kerja belum 1 bulan: belum berhak THR');
    // Harian lepas: rata-rata upah yang diterima, paling banyak 12 bulan terakhir (Pasal 3 ayat 3)
    const hist = state.payrolls.filter(p => p.period < runPeriod()).sort((a, b) => b.period.localeCompare(a.period)).flatMap(p => p.lines.filter(l => l.empId === id)).slice(0, 12);
    const wage = e.status !== 'harian' ? empWage(e) : hist.length ? hist.reduce((s, l) => s + l.base + l.fixed, 0) / hist.length : e.wage * (state.hr.workDays === 6 ? 25 : 21) + e.allow;
    const thr = Math.round(wage * Math.min(m, 12) / 12), el = row.querySelector('input[data-k="bonus"]');
    el.value = thr.toLocaleString('id-ID');
    toast(`THR ${e.name}: ${rp(thr)} (masa kerja ${m} bulan). Wajib dibayar paling lambat 7 hari sebelum hari raya.`);
    runRefresh();
  },
});

/* Pengingat & laporan modul usaha */
// PPN keluaran, PPN WAPU, dan PPh yang dipotong dari vendor yang belum disetor
function taxPayables(out, now) {
  const ppn = journalBal(ACC_PPN), ppnW = journalBal(ACC_PPN_WAPU), pot = journalBal(ACC_PPH_POT);
  if (ppn > 0) out.push(['warn', ['Utang PPN belum disetor: ', el('b', null, rp(ppn)), ' (sudah dikurangi PPN masukan masa yang lewat). Lihat Rekap Faktur & Pajak.']]);
  if (ppnW > 0) out.push(['warn', ['PPN yang dipungut dari vendor (WAPU) belum disetor: ', el('b', null, rp(ppnW)), '.']]);
  if (pot > 0) out.push([+now.slice(8) > 15 ? 'bad' : 'warn', ['PPh yang dipotong/dipungut dari vendor belum disetor: ', el('b', null, rp(pot)), '. Setor paling lambat tanggal 15 bulan berikutnya dan buat bukti potongnya.']]);
}
function lowStockNote(out) {
  const low = state.items.filter(i => { const s = M().stock.stock.get(i.id); return s && i.minQty && s.qty <= i.minQty; });
  if (low.length) out.push(['warn', `Stok menipis: ${low.slice(0, 5).map(i => String(i.name ?? '')).join(', ')}${low.length > 5 ? ` dan ${low.length - 5} lainnya` : ''}.`]);
}
// Kontrak PKWT yang berakhir dalam 30 hari atau sudah lewat
function pkwtEnding(out, act, now, hr) {
  for (const e of act) {
    if (e.status !== 'pkwt' || !e.endDate) continue;
    const n = daysBetween(now, e.endDate);
    if (n > 30) continue;
    const comp = hr.umpMode === 'kesepakatan' ? 'kompensasi sesuai kesepakatan' : `uang kompensasi sekitar ${rp(pkwtComp({...e, exitDate: e.endDate}))}`;
    out.push([n < 0 ? 'bad' : 'warn', `Kontrak ${e.name ?? ''} ${n < 0 ? 'sudah berakhir' : 'berakhir'} ${fmtDate(e.endDate)}: perpanjang atau akhiri, ${comp}.`]);
  }
}
// Utang PPh 21 dan BPJS, serta penggajian bulan lalu yang belum diproses
function hrPayables(out, now, ym) {
  const pph = journalBal(ACC_PPH21), bpjs = journalBal(ACC_BPJS), [y, m] = addMonths(ym, 0).split('-');
  if (pph > 0) out.push([+now.slice(8) > 15 ? 'bad' : 'warn', ['Utang PPh 21 belum disetor: ', el('b', null, rp(pph)), '. Setor paling lambat tanggal 15 bulan berikutnya, lapor tanggal 20.']]);
  if (bpjs > 0) out.push([+now.slice(8) > 15 ? 'bad' : 'warn', ['Iuran BPJS belum disetor: ', el('b', null, rp(bpjs)), `. Setor sesuai tagihan BPJS bulan ${MONTHS_FULL[+m - 1]} ${y}.`]]);
  if (!state.payrolls.some(p => p.period === addMonths(ym, -1))) out.push(['warn', `Gaji ${ymLabel(addMonths(ym, -1))} belum diproses di Karyawan → Penggajian.`]);
}
// Kewajiban SDM (hanya bila ada karyawan aktif): upah minimum, kontrak berakhir, utang PPh 21/BPJS, penggajian
function hrObligations(out, now, ym, hr) {
  const act = state.employees.filter(e => empActive(e, ym));
  if (!act.length) return;
  if (hr.umpMode === 'wajib' && !hr.ump) out.push(['warn', ['Isi nilai UMP/UMK, atau pilih ', el('b', null, 'tidak wajib upah minimum'), ' bila usaha mikro/kecil, di Karyawan → Aturan.']]);
  const under = act.filter(e => belowMin(e) || belowFloor(e));
  if (under.length) out.push(['bad', `${under.length} karyawan bergaji di bawah batas upah yang diatur: ${under.slice(0, 5).map(e => String(e.name ?? '')).join(', ')}.`]);
  pkwtEnding(out, act, now, hr);
  hrPayables(out, now, ym);
}
function bizObligations() {
  const out = [], now = today(), ym = now.slice(0, 7);
  out.push(...erpObligations());
  taxPayables(out, now);
  lowStockNote(out);
  hrObligations(out, now, ym, state.hr);
  return out;
}
// Laporan usaha: satu fungsi per jenis; penggajian dalam periode dipakai bersama oleh upah/BPJS/SDM
const bizRuns = (from, to) => state.payrolls.filter(p => inRange(p.date, from, to)).sort((a, b) => a.period.localeCompare(b.period));
const BIZ_REPORTS = {
  jual(from, to, period) {
    const td = (v, cls, style) => el('td', cls || style ? {class: cls || null, style: style || null} : null, v), n = v => td(v, 'num'), nw = v => td(v, null, 'white-space:nowrap');
    const rows = sorted(state.trades.filter(t => t.kind === 'sale' && inRange(t.date, from, to))).reverse(), cogs = M().stock.cogs;
    const rets = state.returns.filter(r => r.kind === 'sale' && inRange(r.date, from, to)), rcost = M().stock.rcost;
    const per = new Map(); let tr = 0, tc = 0;
    rets.forEach(r => { tr -= DLG.ptrRetNet(r); tc -= rcost.get(r.id) || 0; });
    rows.forEach(t => { const total = DLG.ptrNet(t), c = cogs.get(t.id) || 0; tr += total; tc += c;
      const sub = t.lines.reduce((s, l) => s + l.qty * l.price, 0) || 1;
      t.lines.forEach(l => { const r = per.get(l.itemId) || {qty: 0, rev: 0}; r.qty += l.qty; r.rev += l.qty * l.price * total / sub; per.set(l.itemId, r); }); });
    return [kopEl('Laba Penjualan', period), tbl(thead(th('Tanggal'), th('No. Bukti'), th('Pelanggan'), th('Penjualan', 1), th('HPP', 1), th('Laba kotor', 1), th('Margin', 1)),
      rows.map(t => { const total = DLG.ptrNet(t), c = cogs.get(t.id) || 0; return el('tr', null, nw(fmtDate(t.date)), td(t.ref), td(partyOf(t) + (t.cost ? ' (komisi perantara)' : '')), n(rp(total)), n(rp(c)), n(rp(total - c)), n(total ? pct((total - c) / total * 100) : '—')); }),
      rets.map(r => { const c = rcost.get(r.id) || 0, v = DLG.ptrRetNet(r); return el('tr', null, nw(fmtDate(r.date)), td(r.ref), td('Retur penjualan'), n(`(${rp(v)})`), n(`(${rp(c)})`), n(`(${rp(v - c)})`), td()); }),
      el('tr', {class: 'total'}, el('td', {colspan: 3}, 'Total'), n(rp(tr)), n(rp(tc)), n(rp(tr - tc)), n(tr ? pct((tr - tc) / tr * 100) : '—'))),
      el('h3', null, 'Penjualan per barang/jasa'), tbl(thead(th('Barang/Jasa'), th('Terjual', 1), th('Penjualan bersih', 1)),
        [...per.entries()].sort((a, b) => b[1].rev - a[1].rev).map(([id, r]) => el('tr', null, td(itemOf(id)?.name || '(terhapus)'), n(`${fmtQty(r.qty)} ${itemOf(id)?.unit ?? ''}`), n(rp(r.rev))))),
      pMuted('HPP memakai metode rata-rata tertimbang (moving average). Diskon pada nota dibagi merata sesuai nilai barang.'), signEl()];
  },
  perantara(from, to, period) {
    const td = v => el('td', null, v), n = v => el('td', {class: 'num'}, v === null ? '—' : rp(v)), rows = DLG.ptrRows(from, to), masa = [...new Set(rows.map(r => r.ym))], isi = rows.filter(r => r.cost);
    const jumlah = (list, k) => list.reduce((s, r) => s + r[k], 0);
    return [kopEl('Periksa Invoice Perantara', period), pMuted(`${rows.length} penjualan jasa, ${rows.length - isi.length} belum berisi harga beli. Laporan ini hanya membaca dan tidak mengubah apa pun. Abaikan invoice untuk jasa yang dikerjakan sendiri.`),
      tbl(thead(th('Masa'), th('No. Invoice'), th('Pelanggan'), th('Harga jual', 1), th('Harga beli', 1), th('PPh dari harga jual (dihitung)', 1), th('PPh dari komisi (dihitung)', 1), th('Selisih (dihitung)', 1)),
        rows.length ? masa.map(ym => { const m = rows.filter(r => r.ym === ym), b = m.filter(r => r.cost); return [m.map(r => el('tr', null, td(ymLabel(ym)), td(r.ref), td(r.party), n(r.sell), n(r.cost), n(r.full), n(r.fee), n(r.diff))),
          el('tr', {class: 'total'}, el('td', {colspan: 3}, `Jumlah ${ymLabel(ym)}`), n(jumlah(m, 'sell')), n(jumlah(b, 'cost')), n(jumlah(m, 'full')), n(b.length ? jumlah(b, 'fee') : null), n(b.length ? jumlah(b, 'diff') : null))]; })
          : el('tr', null, el('td', {colspan: 8, class: 'muted'}, 'Belum ada penjualan jasa di periode ini.'))),
      pMuted('Invoice tanpa harga beli dibukukan sebesar harga jual penuh. ' + (company ? 'Di mode perusahaan, harga beli belum bisa diisi pada invoice; penjualan perantara berikutnya dicatat lewat Transaksi > + Perantara. ' : 'Untuk mengoreksi, buka invoicenya di Jual/Beli, centang Perantara, lalu isi harga beli. ') + (state.company.basis === 'kas' ? 'Masa di sini menurut tanggal invoice, sedangkan Rekap PPh Final basis kas mengikuti bulan uangnya diterima, jadi angka per bulannya bisa berbeda.' : 'Masa menurut tanggal invoice.') + ' Retur tidak dihitung di sini. Angka PPh dibulatkan per invoice, jadi jumlahnya bisa berbeda beberapa rupiah dari Rekap PPh Final. Cocokkan dengan bukti setor sebelum mengambil keputusan pajak.'), signEl()];
  },
  stok(from, to) {
    const asOf = to || today();
    const td = (v, cls, style) => el('td', cls || style ? {class: cls || null, style: style || null} : null, v), n = v => td(v, 'num');
    const st = stockAsOf(asOf); let tv = 0;
    const rows = state.items.filter(i => st.has(i.id)).sort((a, b) => a.name.localeCompare(b.name));
    const ops = state.adjusts.filter(a => a.date <= asOf);
    return [kopEl('Laporan Persediaan', 'Per ' + fmtDate(asOf)), tbl(thead(th('Kode'), th('Barang'), th('Stok', 1), th('HPP rata-rata', 1), th('Nilai', 1)),
      rows.map(i => { const s = st.get(i.id); tv += s.value; return el('tr', null, td(i.code), td(i.name), n(`${fmtQty(s.qty)} ${i.unit ?? ''}`), n(s.qty ? rp(s.value / s.qty) : '—'), n(rp(s.value))); }),
      el('tr', {class: 'total'}, el('td', {colspan: 4}, 'Total nilai persediaan'), n(rp(tv)))),
      ops.length ? [el('h3', null, 'Stok opname'), tbl(thead(th('Tanggal'), th('No. bukti'), th('Selisih'), th('Nilai', 1)),
        ops.map(a => el('tr', null, td(fmtDate(a.date)), td(a.ref), td(a.lines.filter(l => l.diff).map(l => `${itemOf(l.itemId)?.name ?? ''} ${l.diff > 0 ? '+' : ''}${fmtQty(l.diff)}`).join(', ') || 'Semua cocok'), n(rp(M().stock.adj.get(a.id) || 0)))))] : null,
      pMuted('Total harus sama dengan akun 1-301 Persediaan di neraca pada tanggal yang sama. Cocokkan stok fisik secara berkala.'), signEl()];
  },
  beli(from, to, period) {
    const td = (v, cls, style) => el('td', cls || style ? {class: cls || null, style: style || null} : null, v), n = v => td(v, 'num'), nw = v => td(v, null, 'white-space:nowrap');
    const rows = sorted(state.trades.filter(t => t.kind === 'purchase' && inRange(t.date, from, to))).reverse(), per = new Map();
    rows.forEach(t => per.set(partyOf(t), (per.get(partyOf(t)) || 0) + tradeTotal(t)));
    const rets = state.returns.filter(r => r.kind === 'purchase' && inRange(r.date, from, to));
    rets.forEach(r => { const v = partyOf(state.trades.find(t => t.id === r.origId) || {kind: 'purchase'}); per.set(v, (per.get(v) || 0) - r.dpp); });
    const total = rows.reduce((s, t) => s + tradeTotal(t), 0) - rets.reduce((s, r) => s + r.dpp, 0);
    return [kopEl('Pembelian per Vendor', period), tbl(thead(th('Vendor'), th('Total pembelian', 1)),
      [...per.entries()].sort((a, b) => b[1] - a[1]).map(([v, x]) => el('tr', null, td(v), n(rp(x)))), el('tr', {class: 'total'}, td('Total'), n(rp(total)))),
      el('h3', null, 'Rincian'), tbl(thead(th('Tanggal'), th('No. Bukti'), th('Vendor'), th('Bayar'), th('Total', 1)),
        rows.map(t => el('tr', null, nw(fmtDate(t.date)), td(t.ref), td(partyOf(t)), td(t.pay === 'cash' ? 'Tunai' : 'Kredit'), n(rp(tradeTotal(t)))))), signEl()];
  },
  faktur(from, to, period) {
    const td = (v, cls, style) => el('td', cls || style ? {class: cls || null, style: style || null} : null, v), n = v => td(v, 'num'), nw = v => td(v, null, 'white-space:nowrap');
    const rows = state.trades.filter(t => inRange(t.fpDate || t.date, from, to) && (t.ppn || t.pph || t.fpNo)).sort((a, b) => (a.fpDate || a.date).localeCompare(b.fpDate || b.date));
    const sum = f => rows.reduce((s, t) => s + f(t), 0), buy = t => t.kind === 'purchase';
    const pphTxt = t => t.pphParts.map(x => `${PPH_LABEL[x.code]} ${rp(x.amt)}`).join('; ') || '—';
    const sumRow = (t, v) => el('tr', null, td(t), n(v));
    return [kopEl('Rekap Faktur & Pajak Jual Beli', period), tbl(thead(th('Tgl faktur'), th('No. bukti'), th('No. faktur pajak'), th('Jenis'), th('Pihak'), th('DPP', 1), th('PPN', 1), th('Perlakuan PPN'), th('PPh')),
      rows.length ? rows.map(t => el('tr', null, nw(fmtDate(t.fpDate || t.date)), td(t.ref), td(t.fpNo ? t.fpNo : el('span', {class: 'out'}, 'belum diisi')), td(buy(t) ? 'Masukan' : 'Keluaran'), td(partyOf(t)), n(rp(tradeTotal(t))), n(rp(t.ppn)),
        td(!t.ppn ? '—' : t.wapu ? (buy(t) ? 'Kami pungut (WAPU)' : 'Dipungut pembeli') : buy(t) ? (t.ppnCredit ? 'Dikreditkan' : 'Masuk harga pokok') : 'Disetor sendiri'), td(pphTxt(t))))
        : el('tr', null, el('td', {colspan: 9, class: 'muted'}, 'Belum ada faktur pada periode ini.'))),
      el('h3', null, 'Ringkasan'), tbl(null, state.returns.filter(r => inRange(r.date, from, to)).map(r => sumRow(`Retur ${r.kind === 'sale' ? 'penjualan' : 'pembelian'} ${r.ref ?? ''}: buat retur faktur di Coretax`, `(${rp(r.ppn)})`)),
        sumRow('PPN keluaran disetor sendiri', rp(sum(t => !buy(t) && !t.wapu ? t.ppn : 0))),
        sumRow('PPN keluaran dipungut pembeli WAPU', rp(sum(t => !buy(t) && t.wapu ? t.ppn : 0))),
        sumRow('PPN masukan dapat dikreditkan', rp(sum(t => buy(t) && t.ppnCredit ? t.ppn : 0))),
        sumRow('PPN vendor yang kami pungut (WAPU)', rp(sum(t => buy(t) && t.wapu ? t.ppn : 0))),
        sumRow('PPh yang kami potong/pungut dari vendor', rp(sum(t => buy(t) ? t.pph : 0))),
        sumRow('PPh yang dipotong pembeli (kredit pajak)', rp(sum(t => buy(t) ? 0 : t.pph))),
        el('tr', {class: 'total'}, td('Saldo utang PPN / PPN WAPU / PPh potput saat ini'), n(`${rp(journalBal(ACC_PPN))} / ${rp(journalBal(ACC_PPN_WAPU))} / ${rp(journalBal(ACC_PPH_POT))}`))),
      el('h3', null, 'Perhitungan PPN per masa'), tbl(thead(th('Masa'), th('Keluaran', 1), th('Masukan', 1), th('Lebih bayar masa lalu', 1), th('Dikompensasi', 1), th('Kurang bayar', 1), th('Status')),
        ppnMasa().filter(m => inRange(m.ym + '-01', from ? from.slice(0, 7) + '-01' : '', to)).map(m => el('tr', null, td(ymLabel(m.ym)), n(rp(m.out)), n(rp(m.in)), n(rp(m.carry)), n(rp(m.offset)), n(rp(m.pay)), td(m.closed ? 'Dikompensasi otomatis' : 'Masa berjalan')))),
      pMuted('Faktur pajak tetap diterbitkan dan dilaporkan lewat Coretax; rekap ini untuk mencocokkan. PPN masukan dikurangkan otomatis ke PPN keluaran setelah masa berakhir, dan kelebihannya dibawa ke masa berikutnya. PPN WAPU tidak ikut dikompensasi.'), signEl()];
  },
  upah(from, to, period) {
    const td = (v, cls, style) => el('td', cls || style ? {class: cls || null, style: style || null} : null, v), n = v => td(v, 'num'), nw = v => td(v, null, 'white-space:nowrap');
    const runs = bizRuns(from, to);
    let no = 0;
    const lines = runs.flatMap(p => p.lines.map(l => el('tr', null, td(++no), td(ymLabel(p.period)), td(l.name), td(l.title), n(rp(l.base)), n(rp(l.fixed + l.varAllow)), n(rp(l.ot + l.bonus)), n(rp(lineEe(l))), n(rp(l.taxBy === 'karyawan' ? l.pph : 0)), n(rp(l.deduct)), n(rp(l.net)), nw(fmtDate(p.date)), td())));
    return [kopEl('Daftar Upah', period), tbl(thead(th('No'), th('Periode'), th('Nama'), th('Jabatan'), th('Gaji pokok', 1), th('Tunjangan', 1), th('Lembur/bonus', 1), th('Potongan BPJS', 1), th('PPh 21', 1), th('Kasbon', 1), th('Bersih', 1), th('Tgl bayar'), th('Paraf')),
      lines.length ? lines : el('tr', null, el('td', {colspan: 13, class: 'muted'}, 'Belum ada penggajian pada periode ini.'))), signEl()];
  },
  bpjs(from, to, period) {
    const td = (v, cls, style) => el('td', cls || style ? {class: cls || null, style: style || null} : null, v), n = v => td(v, 'num');
    const runs = bizRuns(from, to);
    const sum = (p, f) => p.lines.reduce((s, l) => s + f(l), 0);
    const cols = [['JKK', l => l.co.jkk], ['JKM', l => l.co.jkm], ['JHT prsh', l => l.co.jht], ['JP prsh', l => l.co.jp], ['Kes prsh', l => l.co.kes], ['JHT kary', l => l.ee.jht], ['JP kary', l => l.ee.jp], ['Kes kary', l => l.ee.kes], ['PPh 21', l => l.pph], ['PPh ditanggung', l => l.taxAllow]];
    return [kopEl('Rekap PPh 21 & BPJS', period), tbl(thead(th('Masa'), cols.map(c => th(c[0], 1))),
      runs.map(p => el('tr', null, td(ymLabel(p.period)), cols.map(c => n(rp(sum(p, c[1])))))),
      el('tr', {class: 'total'}, td('Total'), cols.map(c => n(rp(runs.reduce((s, p) => s + sum(p, c[1]), 0)))))),
      el('p', null, `Utang PPh 21 saat ini ${rp(journalBal(ACC_PPH21))} · Utang BPJS saat ini ${rp(journalBal(ACC_BPJS))}.`),
      pMuted('PPh 21 memakai tarif efektif PP 58/2023; masa Desember dihitung ulang dengan tarif Pasal 17. Buat bukti potong walaupun nihil. "PPh ditanggung" adalah tunjangan pajak yang dibayar perusahaan dan sudah termasuk di kolom PPh 21.'), signEl()];
  },
  sdm(from, to) {
    const asOf = to || today();
    const td = (v, cls, style) => el('td', cls || style ? {class: cls || null, style: style || null} : null, v), n = v => td(v, 'num');
    const ym = asOf.slice(0, 7), act = state.employees.filter(e => empActive(e, ym)), cnt = f => act.filter(f).length;
    const monthly = act.filter(e => e.status !== 'harian').map(empWage), row = (t, v) => el('tr', null, td(t), n(v));
    return [kopEl('Data Ketenagakerjaan', 'Per ' + fmtDate(asOf)), tbl(null,
      sectRow('Jumlah pekerja'), row('Laki-laki', cnt(e => e.gender === 'L')), row('Perempuan', cnt(e => e.gender === 'P')),
      Object.entries(EMP_STATUS).map(([k, v]) => row(v, cnt(e => e.status === k))),
      el('tr', {class: 'total'}, td('Total'), n(act.length)),
      sectRow('Upah bulanan (pokok + tunjangan tetap)'), row('Terendah', monthly.length ? rp(Math.min(...monthly)) : '—'), row('Tertinggi', monthly.length ? rp(Math.max(...monthly)) : '—'),
      row('Dasar upah', state.hr.umpMode === 'wajib' ? 'Upah minimum' + (state.hr.ump ? ' ' + rp(state.hr.ump) : '') : 'Kesepakatan (usaha mikro/kecil)'),
      sectRow('Kepesertaan BPJS'), row('BPJS Ketenagakerjaan', cnt(e => e.bpjsTk)), row('BPJS Kesehatan', cnt(e => e.bpjsKes))),
      pMuted('Dapat dipakai sebagai bahan wajib lapor ketenagakerjaan.'), signEl()];
  },
};
function bizReport(type, from, to, period) {
  return Object.hasOwn(BIZ_REPORTS, type) ? BIZ_REPORTS[type](from, to, period) : '';
}

const VIEWS = {dashboard: renderDashboard, transaksi: renderTx, jualbeli: renderTrade, erp: () => renderErp(), hutang: renderDebts, karyawan: renderHr, laporan: renderReport, pengaturan: renderSettings, unggah: () => renderUnggah(), panduan: () => renderPanduan()};
function renderView(v) { VIEWS[v]?.(); }
function renderAll() { memo = null; renderHeader(); REMOTE.badge(); renderView(currentView); }

/* ---------- Mulai ---------- */
function start(data) {
  if (+data?.version > DATA_VERSION) {
    document.body.className = '';
    document.body.replaceChildren(el('p', {style: 'padding:20px'}, 'Data ini dibuat oleh versi aplikasi yang lebih baru. Sambungkan ke internet lalu muat ulang halaman agar data tidak tertimpa.'));
    return;
  }
  try { state = data ? sanitizeState(data) : defaultState(); }
  catch {
    // Data rusak: simpan salinannya, jangan ditimpa diam-diam
    keepCopy(KEY + '-rusak-', JSON.stringify(data));
    state = defaultState();
    setTimeout(() => toast('Data tersimpan rusak; salinannya diamankan. Pulihkan dari backup.'), 500);
  }
  if (company) companyShadow();
  migrate();
  document.body.className = '';
  initReportDates(); restoreView(); applyRole(); renderAll(); renderInstall(); armAutoLock();
  if (company) { companyPersist(); setSync('Tersinkron dengan server perusahaan'); }
  else if (cloudUser) {
    if (dirty) schedulePush(); else if (cloudReachable) setSync('Tersinkron dengan server');
    if (REMOTE.missed) applyRemote(REMOTE.missed);
    mergeLocalData();
  }
}

// Buka data dari penyimpanan perangkat (key = mode tanpa akun atau salinan akun)
function openStore(key) {
  storeKey = key;
  let raw = null, parsed;
  try { raw = REMOTE.penuh ? REMOTE.out.payload : localStorage.getItem(key); } catch { /* penyimpanan peramban tidak tersedia (mode privat/kuota penuh): lanjut tanpa menyimpan */ }
  try { parsed = raw ? JSON.parse(raw) : null; } catch { parsed = {broken: true}; }
  if (isEnvelope(parsed)) {
    if (!hasCrypto) { document.body.className = ''; document.body.replaceChildren(el('p', {style: 'padding:20px'}, 'Data terenkripsi hanya bisa dibuka lewat alamat https.')); return; }
    showLock(parsed);
  } else start(parsed);
}

/* ---------- Layar login ---------- */
const AUTH_ERR = {
  'auth/invalid-credential': 'Username atau kata sandi salah.', 'auth/wrong-password': 'Username atau kata sandi salah.',
  'auth/user-not-found': 'Username atau kata sandi salah.', 'auth/invalid-email': 'Username tidak valid.',
  'auth/email-already-in-use': 'Username sudah dipakai. Pilih yang lain.', 'username-taken': 'Username sudah dipakai. Pilih yang lain.',
  'username-invalid': 'Username 3–30 karakter: huruf kecil, angka, titik, garis bawah, atau tanda hubung.',
  'auth/weak-password': `Kata sandi terlalu lemah (minimal ${MIN_PW} karakter).`,
  'auth/password-does-not-meet-requirements': `Kata sandi belum memenuhi syarat (minimal ${MIN_PW} karakter).`,
  'auth/too-many-requests': 'Terlalu banyak percobaan. Tunggu beberapa menit lalu coba lagi.',
  'auth/network-request-failed': 'Tidak ada koneksi internet.',
  'auth/unauthorized-domain': 'Alamat situs ini belum diizinkan di Firebase (Authentication → Settings → Authorized domains).',
  'auth/operation-not-allowed': 'Metode login ini belum diaktifkan di Firebase (Authentication → Sign-in method).',
  'auth/popup-closed-by-user': '', 'auth/cancelled-popup-request': '',
};
const authErr = e => AUTH_ERR[e?.code]
  ?? (/api-key|invalid-api|project/.test(e?.code || '') ? 'Konfigurasi Firebase tidak valid. Periksa isi firebase-config.js.' : 'Gagal masuk. Coba lagi.');
let authMode = 'login', authBusy = false;
function showAuth(msg = '') {
  document.body.className = 'auth';
  $('authMsg').textContent = msg;
  $('authCopy').hidden = !REMOTE.leftover();
  const setMode = m => {
    authMode = m;
    document.querySelectorAll('#authTabs button').forEach(b => b.classList.toggle('on', b.dataset.mode === m));
    $('authPw2Wrap').style.display = m === 'register' ? '' : 'none';
    $('authPw').autocomplete = m === 'register' ? 'new-password' : 'current-password';
    $('authSubmit').textContent = m === 'register' ? 'Daftar' : 'Masuk';
    $('authMsg').textContent = '';
  };
  document.querySelectorAll('#authTabs button').forEach(b => b.onclick = () => setMode(b.dataset.mode));
  const busy = on => { authBusy = on; document.querySelectorAll('#auth button, #auth input').forEach(x => x.disabled = on); };
  const run = async fn => {
    busy(true); $('authMsg').textContent = 'Memproses…';
    try {
      // SDK baru dimuat sekarang bila belum; popup Google tetap diizinkan karena masih dalam jendela aktivasi klik
      if (!(await ensureCloud()).online) { $('authMsg').textContent = OFFLINE_MSG; return; }
      const u = await fn(); if (u) { $('authPw').value = $('authPw2').value = ''; await openAccount(u); }
    }
    catch (e) { $('authMsg').textContent = authErr(e); }
    finally { busy(false); }
  };
  $('btnGoogle').onclick = () => run(() => Cloud.signInGoogle());
  $('authForm').onsubmit = e => {
    e.preventDefault();
    const u = $('authUser').value.trim().toLowerCase(), pw = $('authPw').value;
    if (!Cloud.USERNAME_RE.test(u)) return $('authMsg').textContent = AUTH_ERR['username-invalid'];
    if (authMode === 'register') {
      if (pw.length < MIN_PW) return $('authMsg').textContent = `Kata sandi minimal ${MIN_PW} karakter.`;
      if (pw !== $('authPw2').value) return $('authMsg').textContent = 'Kedua kata sandi tidak sama.';
      return run(() => Cloud.registerUsername(u, pw));
    }
    if (!pw) return $('authMsg').textContent = 'Isi kata sandi.';
    run(() => Cloud.signInUsername(u, pw));
  };
  $('btnLocalMode').onclick = () => {
    if (!confirm('Pakai tanpa akun? Data hanya tersimpan di perangkat ini dan tidak bisa dibuka dari perangkat lain. Anda bisa masuk ke akun kapan saja dari menu Atur, dan data ini otomatis ikut tersimpan ke akun.')) return;
    localStorage.setItem(MODE_KEY, 'lokal'); openStore(KEY);
  };
}
function askUsername() {
  return new Promise(resolve => {
    const dlg = $('unameDialog'); $('unameInput').value = ''; $('unameErr').textContent = '';
    const done = v => { dlg.close(); resolve(v); };
    $('unameForm').onsubmit = async e => {
      e.preventDefault();
      const u = $('unameInput').value.trim().toLowerCase();
      if (!Cloud.USERNAME_RE.test(u)) return $('unameErr').textContent = AUTH_ERR['username-invalid'];
      try { await Cloud.claimUsername(u); done(u); }
      catch (err) { $('unameErr').textContent = authErr(err); }
    };
    $('btnUnameCancel').onclick = () => done(null);
    dlg.oncancel = e => { e.preventDefault(); done(null); };
    dlg.showModal(); $('unameInput').focus();
  });
}

Object.assign(DLG, {
  // Nama pengguna akun: dari server, atau yang tersimpan saat offline, atau ditanyakan; null bila dibatalkan
  async accUsername(user) {
    let username;
    const unameKey = KEY + ':uname:' + user.uid;
    try { username = await Cloud.getUsername(); } catch { username = localStorage.getItem(unameKey); } // offline: pakai username yang tersimpan
    if (!username && user.email?.endsWith('@pengguna.invalid')) username = user.email.split('@')[0];
    if (!username) {
      username = await askUsername();
      if (username === null) return null;
    }
    try { localStorage.setItem(unameKey, username); } catch { /* penyimpanan peramban tidak tersedia (mode privat/kuota penuh): lanjut tanpa menyimpan */ }
    return username;
  },
  // Tombol unduh satu salinan bentrok; id = waktu, diikuti jumlah catatan yang berbeda (salinan sebelum Versi 68 tanpa jumlah)
  /* Daftar perangkat akun (P-0348 B). Isi dokumen server tidak dipercaya: kunci, versi, waktu, dan jenis disaring */
  DEV_OS: [[/iPhone|iPad/, 'iphone', 'iPhone/iPad'], [/Android/, 'android', 'Android'], [/Windows/, 'windows', 'Windows'], [/Mac OS/, 'mac', 'Mac'], [/Linux|CrOS/, 'linux', 'Linux'], [/./, 'lain', 'perangkat lain']],
  DEV_APP: [[/Edg/, 'edge', 'Edge'], [/Firefox|FxiOS/, 'firefox', 'Firefox'], [/SamsungBrowser/, 'samsung', 'Samsung Internet'], [/Chrome|CriOS/, 'chrome', 'Chrome'], [/Safari/, 'safari', 'Safari'], [/./, 'lain', 'Peramban lain']],
  devOwn: () => deviceId.slice(0, 6),
  devKind: ua => [DLG.DEV_APP, DLG.DEV_OS].map(t => t.find(([re]) => re.test(ua || '-'))[1]).join('-'),
  devName(n) {
    const [a, o] = String(n).split('-'), label = (t, c) => (t.find(x => x[1] === c) || t.at(-1))[2];
    return label(DLG.DEV_APP, a) + ' di ' + label(DLG.DEV_OS, o);
  },
  devDate: t => new Date(t).toLocaleDateString('id-ID', {day: 'numeric', month: 'short', year: 'numeric'}),
  devMarks(d) {
    const sah = ([k, e]) => /^[\w-]{1,6}$/.test(k) && /^\d{1,4}$/.test(e?.v) && Number.isFinite(e.t);
    return new Map(d && typeof d === 'object' ? Object.entries(d).filter(sah).slice(0, 40) : []);
  },
  // Kode perangkat di jejak audit -> waktu perubahan terakhirnya
  devAudit() {
    const m = new Map();
    for (const a of state.audit) {
      const k = String(a.by).split('/').at(-1), t = Date.parse(a.ts) || 0;
      if (/^[\w-]{6}$/.test(k) && t >= (m.get(k) || 0)) m.set(k, t);
    }
    return m;
  },
  // `old`: isi server terakhir disimpan versi lama. Tidak dibandingkan dengan waktu penanda: aturan server baru melindungi sesudah ada simpanan versi baru
  devRows(raw) {
    const marks = DLG.devMarks(raw.d), audit = DLG.devAudit(), last = /^[\w-]{1,6}$/.test(raw.last?.k) ? raw.last : null, own = DLG.devOwn();
    return [...new Set([own, ...marks.keys(), ...(last ? [last.k] : []), ...audit.keys()])].map(k => {
      const m = marks.get(k), a = audit.get(k) || 0, r = {k, a, own: k === own, old: last?.k === k && !!last.old};
      Object.assign(r, r.own ? {v: APP_VERSION, n: DLG.devKind(navigator.userAgent), t: Date.now()} : m);
      r.gone = !r.v && !r.old && raw.x?.[k] === a;
      r.fresh = !!r.v && Date.now() - r.t < 30 * 864e5; // lama tidak dibuka = belum terlihat, bukan dianggap sudah
      r.ok = r.fresh && !r.old && +r.v >= REMOTE.NEED;
      return r;
    });
  },
  devState(r) {
    if (r.old) return ['warn', r.v ? 'Simpanan versi lama' : 'Masih versi lama'];
    if (!r.fresh) return ['warn', 'Belum terlihat'];
    return r.ok ? ['in', 'Versi ' + r.v] : ['warn', 'Masih Versi ' + r.v];
  },
  devNote(r) {
    if (r.old) return 'Data di server terakhir disimpan dengan versi lama dari perangkat ini. Perbarui, tutup semua tab lamanya, lalu simpan satu perubahan dari versi baru.';
    if (r.own) return 'Sedang dipakai.';
    if (r.v) return 'Terakhir dibuka ' + DLG.devDate(r.t) + (r.fresh ? '.' : '. Lebih dari 30 hari tidak dibuka.');
    return (r.a ? 'Terakhir mengubah data ' + DLG.devDate(r.a) + '. ' : '') + 'Mungkin masih versi lama.';
  },
  devItem(r) {
    const [tone, text] = DLG.devState(r);
    return el('li', {'data-dev': r.k},
      el('div', null, el('b', null, r.v ? DLG.devName(r.n) : 'Perangkat tidak dikenal'), ' · kode ' + r.k + ' ', r.own && el('span', {class: 'badge tr'}, 'Perangkat ini'), ' ', el('span', {class: 'badge ' + tone}, text)),
      el('div', {class: 'muted'}, DLG.devNote(r)),
      !r.own && !r.ok && !r.old && el('button', {class: 'btn sm', 'data-act': 'devHide', 'data-id': r.k, 'aria-label': 'Tidak dipakai lagi: perangkat berkode ' + r.k}, 'Tidak dipakai lagi'));
  },
  devSum(raw, rows, gone) {
    const yes = rows.filter(r => r.ok).length, sure = raw.last?.old === false && Object.keys(raw.d || {}).length <= 40;
    return el('div', {id: 'devSum', class: 'notice' + (sure && yes === rows.length ? ' ok' : ''), role: 'status'},
      `${yes} dari ${rows.length} perangkat yang dikenal sudah memakai Versi ${REMOTE.NEED} atau lebih baru.` + (gone.length ? ` ${gone.length} ditandai tidak dipakai lagi dan tidak dihitung.` : '') + (sure ? '' : ' Daftar ini belum bisa dijadikan bukti.'));
  },
  devList(raw) {
    const all = DLG.devRows(raw), rows = all.filter(r => !r.gone), gone = all.filter(r => r.gone);
    const failed = (localStorage.getItem(storeKey + '-tanda') || '').startsWith('gagal|');
    return [DLG.devSum(raw, rows, gone), el('ul', {class: 'dev-list'}, rows.map(DLG.devItem)),
      gone.length > 0 && el('details', null, el('summary', null, `Ditandai tidak dipakai lagi (${gone.length})`),
        el('ul', {class: 'dev-list'}, gone.map(r => el('li', null, 'kode ' + r.k + ' ', el('button', {class: 'btn sm', 'data-act': 'devShow', 'data-id': r.k, 'aria-label': 'Kembalikan ke daftar: perangkat berkode ' + r.k}, 'Kembalikan ke daftar'))))),
      failed && el('p', null, 'Penanda perangkat ini belum terkirim ke server. Dicoba lagi saat aplikasi dibuka.')];
  },
  devBox() {
    if (!REMOTE.devs) REMOTE.devLoad();
    const raw = REMOTE.devs;
    return el('section', {id: 'devBox', class: 'dev-box'}, el('h3', null, 'Perangkat akun ini'),
      raw.busy ? el('p', {role: 'status'}, 'Memeriksa perangkat…') : raw.fail ? el('p', {role: 'status'}, 'Daftar perangkat belum bisa dimuat. Periksa internet, lalu tekan Periksa lagi.') : DLG.devList(raw),
      el('p', {class: 'muted'}, 'Daftar ini tidak membuktikan bahwa tidak ada perangkat lain. Perangkat versi lama hanya muncul bila pernah mengubah data. Buka aplikasi sekali saat online di setiap perangkat, tutup tab lainnya, lalu tekan Periksa lagi. Jenis peramban, versi aplikasi, dan tanggalnya disimpan di server tanpa enkripsi.'),
      el('button', {class: 'btn sm', 'data-act': 'devRefresh', disabled: raw.busy || null}, 'Periksa lagi'));
  },
  copyBtn(id) {
    const [ts, n] = id.split('-');
    return el('button', {class: 'btn sm', 'data-act': 'dlConflict', 'data-id': id}, new Date(+ts).toLocaleString('id-ID') + (n ? ` · ${n} catatan` : ''));
  },
  // Keputusan saat akun dibuka: ambil versi server (take), versi dasar (base), dan apakah ada isian yang harus dikirim (dirty).
  // Bentrok tidak diputuskan di sini: base yang berbeda dari server membuat pengiriman ditolak, lalu resolveConflict menyalinnya
  accPlan(remote, meta, hasLocal) {
    if (!remote) return {take: false, base: null, dirty: hasLocal};
    if (!hasLocal) return {take: true, dirty: false};
    if (meta.updatedAt === remote.updatedAt && (remote.deviceId === deviceId || !meta.dirty)) return {take: false, base: remote.updatedAt, dirty: false};
    if (meta.dirty === false) return {take: true, dirty: false};
    return {take: false, base: DLG.accOwn(remote, meta) ? remote.updatedAt : meta.base, dirty: true};
  },
  // Tulisan terakhir di server berasal dari perangkat ini. Tanpa catatan versi (naik dari Versi 67) cukup penulisnya
  accOwn: (remote, meta) => remote.deviceId === deviceId && (meta.base === undefined || (meta.sent || []).includes(remote.updatedAt)),
  // Memakai versi server saat akun dibuka. Tidak muat di perangkat: dibuka dari memori, dan isi lama ditandai ketinggalan
  accTake(remote, meta, hasLocal) {
    REMOTE.penuh = !REMOTE.lega(() => REMOTE.muat(storeKey, remote.payload));
    if (!REMOTE.penuh) { writeMeta({updatedAt: remote.updatedAt, base: remote.updatedAt, dirty: false}); return REMOTE.recall(); }
    if (hasLocal) REMOTE.usang(meta);
    syncBase = remote.updatedAt; REMOTE.lama = 0; REMOTE.sent = [];
    REMOTE.out = {payload: remote.payload, updatedAt: remote.updatedAt};
  },
  // Data akun saat dibuka; mengembalikan apakah server terjangkau
  async accPull() {
    let remote = null, reachable = true;
    // Isi server yang tidak utuh (terbaca saat perangkat lain sedang menulis) atau hanya dari cache = server belum terjangkau
    try { remote = await Cloud.pull(); if (remote) JSON.parse(remote.payload); reachable = !remote?.fromCache; } catch { reachable = false; }
    const local = localStorage.getItem(storeKey), meta = readMeta();
    REMOTE.recall();
    dirty = !!local && meta.dirty !== false;
    if (reachable) {
      const plan = DLG.accPlan(remote, meta, !!local);
      if (plan.take) DLG.accTake(remote, meta, !!local);
      else { syncBase = plan.base; if (!plan.dirty && local) writeMeta({updatedAt: meta.updatedAt, base: plan.base, dirty: false, naik: meta.naik}); }
      dirty = plan.dirty;
    }
    cloudReachable = reachable; // data tanpa akun digabung di start(), setelah data akun terbuka
    return reachable;
  },
});
async function openAccount(user) {
  cloudUser = user;
  // Dibuka lagi tanpa internet setelah lebih dari 1 jam: data tidak dibuka sama sekali sampai ada koneksi
  if (idleExpired() && !navigator.onLine) return offlineLock();
  armIdleLogout();
  storeKey = KEY + ':' + user.uid;
  localStorage.setItem(LAST_UID_KEY, user.uid);
  localStorage.removeItem(MODE_KEY);
  $('authMsg').textContent = 'Memuat data akun…';
  const username = await DLG.accUsername(user);
  if (username === null) { await Cloud.signOut(); cloudUser = null; return showAuth(); }
  cloudInfo = {username, email: user.email, google: user.providerData.some(p => p.providerId === 'google.com')};
  const co = await openCompany();
  if (co === 'offline-kosong') return showAuth('Data perusahaan belum tersimpan di perangkat ini. Sambungkan internet, lalu buka aplikasi sekali agar datanya tersalin; setelah itu aplikasi bisa dipakai offline.');
  if (co) return;
  const reachable = await DLG.accPull();
  setSync(reachable ? 'Tersinkron dengan server' : 'Tidak terhubung ke server — perubahan disinkron saat online.');
  Cloud.watch(applyRemote);
  if (reachable) REMOTE.seen(); // sengaja tidak ditunggu
  openStore(storeKey);
}

// Versi baru aktif: halaman dimuat ulang sekali agar semua file sama versinya
function registerUpdates() {
  const hadWorker = !!navigator.serviceWorker.controller;
  let done = false;
  const reloadWhenIdle = () => {
    if (REMOTE.loose || document.querySelector('dialog[open]')) return setTimeout(reloadWhenIdle, 2000);
    if (!done) { done = true; location.reload(); }
  };
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadWorker) reloadWhenIdle(); });
  navigator.serviceWorker.register('sw.js', {updateViaCache: 'none'}).then(r => r.update()).catch(() => {});
}

async function boot() {
  // Anti-clickjacking: aplikasi menolak dibuka di dalam bingkai (iframe) situs lain
  if (window.top !== window.self) {
    document.body.className = '';
    document.body.replaceChildren(el('p', {style: 'padding:20px'}, 'Demi keamanan, aplikasi ini tidak bisa dibuka di dalam situs lain.'));
    return;
  }
  bootEnv();
  try { Cloud = await import('./cloud.js'); } catch { Cloud = null; }
  if (!Cloud?.enabled() || localStorage.getItem(MODE_KEY) === 'lokal') return openStore(KEY);
  // Perangkat yang belum pernah masuk akun: layar masuk tampil langsung, SDK Firebase dimuat saat dibutuhkan
  if (!localStorage.getItem(LAST_UID_KEY) && !Cloud.redirectPending()) return lazyAuth();
  const res = await ensureCloud();
  if (res.user) return resumeAccount(res.user);
  if (!res.online) return openOffline();
  showAuth(authNote());
}
function bootEnv() {
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost'))
    registerUpdates();
  // Minta browser tidak menghapus data saat ruang penyimpanan HP menipis
  navigator.storage?.persist?.().catch(() => {});
}
// Tanpa internet: buka salinan akun terakhir di perangkat ini bila ada
function openOffline() {
  const last = localStorage.getItem(LAST_UID_KEY);
  // Akun perusahaan butuh program Firebase yang tersimpan; tanpa itu jangan membuka data pribadi seolah data perusahaan
  if (last && localStorage.getItem(KEY + ':co-of:' + last)) return showAuth('Tidak bisa terhubung ke server. Buka aplikasi sekali saat online agar mode offline untuk data perusahaan siap dipakai.');
  if (last && localStorage.getItem(KEY + ':' + last)) { offlineAccount = true; storeKey = KEY + ':' + last; REMOTE.recall(); return openStore(storeKey); }
  return showAuth(OFFLINE_MSG);
}
const OFFLINE_MSG = 'Tidak bisa terhubung ke server. Periksa internet, atau pakai tanpa akun.';
function authNote() {
  let note = '';
  try { if (sessionStorage.getItem(IDLE_NOTE_KEY)) { note = 'Anda keluar otomatis karena 1 jam tidak ada aktivitas. Silakan masuk kembali.'; sessionStorage.removeItem(IDLE_NOTE_KEY); } } catch { /* catatan keluar otomatis tidak terbaca: lewati */ }
  return note;
}
async function resumeAccount(user) {
  if (await idleLogoutAtStart(user)) return;
  return openAccount(user);
}
// Init Firebase sekali (SDK dari gstatic, sesi tersimpan, hasil login alihan). Gagal (offline) = boleh dicoba lagi.
// Rujukan pola muat-saat-dibutuhkan: GoogleChrome/web.dev src/site/content/en/fast/reduce-javascript-payloads-with-code-splitting/index.md
let cloudInit = null;
function ensureCloud() {
  cloudInit ||= Cloud.init({appCheckNow: !!localStorage.getItem(LAST_UID_KEY)}).then(res => { if (!res.online) cloudInit = null; return res; });
  return cloudInit;
}
// Layar masuk tanpa menunggu server. Begitu ada tanda akan dipakai (sentuh, fokus, ketik), SDK mulai dimuat di latar;
// tombol masuk/daftar menunggu init selesai (lihat run() di showAuth). Sesi yang ternyata masih tersimpan langsung dibuka.
function lazyAuth() {
  showAuth(authNote());
  const warm = () => ensureCloud().then(res => { if (res.user && document.body.className === 'auth' && !authBusy) resumeAccount(res.user); });
  for (const ev of ['pointerdown', 'focusin', 'keydown']) $('auth').addEventListener(ev, warm, {once: true, passive: true});
}
// Menunggu erp.js selesai dimuat
addEventListener('DOMContentLoaded', boot);
