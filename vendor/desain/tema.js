/* tema.js - tombol tema sistem desain "Lapis Tenang" [P-0172]. Berkas terpisah, bukan skrip sebaris
   (CSP dengan hash/'self' tetap utuh). Muat di <head> tanpa defer supaya pilihan tersimpan dipasang
   sebelum cat pertama (tanpa kedip), contoh:
     <script src="vendor/desain/tema.js"></script>
     <script src="vendor/desain/tema.js" data-kunci="aplikasi:tema"></script>   (kunci simpan sendiri)
   Tombol: elemen dengan atribut data-tema-tombol (boleh banyak). Atribut aria-pressed="true" = tema gelap.
   Bila tombol memuat <svg><use href="#i-matahari|#i-bulan">, ikonnya ikut berganti.
   Pintasan papan ketik: Alt+Shift+T (WCAG 2.1.4; tidak aktif di isian teks). Teks label: data-label-gelap / data-label-terang.
   Tanpa atribut data-tema di <html> = mengikuti sistem (prefers-color-scheme). */
(function () {
  "use strict";
  var akar = document.documentElement;
  var penanda = document.currentScript;
  var kunci = (penanda && penanda.getAttribute("data-kunci")) || "tema-desain";

  function baca() {
    try { return localStorage.getItem(kunci); } catch (e) { return null; }
  }
  function simpan(nilai) {
    try { localStorage.setItem(kunci, nilai); } catch (e) { /* file:// atau penyimpanan diblokir: pilihan berlaku sesi ini saja */ }
  }

  var tersimpan = baca();
  if (tersimpan === "gelap" || tersimpan === "terang") { akar.setAttribute("data-tema", tersimpan); }

  function aktif() {
    return akar.getAttribute("data-tema") ||
      (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "gelap" : "terang");
  }

  function tampil() {
    var gelap = aktif() === "gelap";
    var daftar = document.querySelectorAll("[data-tema-tombol]");
    for (var i = 0; i < daftar.length; i += 1) {
      var t = daftar[i];
      t.setAttribute("aria-pressed", String(gelap));
      /* Label = tema yang dituju bila ditekan. Ganti teks lewat data-label-terang / data-label-gelap (dan data-judul-* untuk title); bawaan Indonesia. */
      t.setAttribute("aria-label", t.getAttribute(gelap ? "data-label-terang" : "data-label-gelap") || (gelap ? "Tema terang" : "Tema gelap"));
      var judul = t.getAttribute(gelap ? "data-judul-terang" : "data-judul-gelap");
      if (judul) { t.setAttribute("title", judul); }
      var pakai = t.querySelector("use");
      if (pakai) { pakai.setAttribute("href", gelap ? "#i-matahari" : "#i-bulan"); }
    }
  }

  function ganti() {
    var baru = aktif() === "gelap" ? "terang" : "gelap";
    akar.setAttribute("data-tema", baru);
    simpan(baru);
    tampil();
  }

  function pasang() {
    var daftar = document.querySelectorAll("[data-tema-tombol]");
    if (!daftar.length) { return; }
    for (var i = 0; i < daftar.length; i += 1) { daftar[i].addEventListener("click", ganti); }
    document.addEventListener("keydown", function (e) {
      /* WCAG 2.1.4 (Level A): pintasan memakai pengubah, Alt+Shift+T, bukan huruf polos. */
      if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || !e.altKey || !e.shiftKey) { return; }
      if (e.code !== "KeyT" && e.key !== "t" && e.key !== "T") { return; }
      var tag = e.target && e.target.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (e.target && e.target.isContentEditable)) { return; }
      ganti();
    });
    tampil();
  }

  if (document.readyState === "loading") { document.addEventListener("DOMContentLoaded", pasang); } else { pasang(); }
})();
