<?php
/**
 * KONFIGURASI PRIVAT SIAKAD STAI IMAM SYAFI'I
 * ============================================================================
 * PENTING:
 * 1. LETAKKAN FILE INI DI LUAR public_html!
 *    Contoh lokasi di cPanel:
 *      /home/<username_cpanel>/siakad_private/config.php
 *    (Sejajar dengan folder public_html, sehingga TIDAK BISA diakses browser)
 * 2. Ubah izin file (chmod) menjadi 0600 atau 0640, dan folder siakad_private menjadi 0700.
 * 3. JANGAN PERNAH mengunggah file berisi rahasia asli ini ke GitHub/Git.
 *
 * Cara membuat kunci acak panjang (64 karakter hex) lewat terminal / cPanel Terminal:
 *   php -r "echo bin2hex(random_bytes(32)) . PHP_EOL;"
 */

return array(
    // URL Web App Google Apps Script (Deployment terbaru)
    'GAS_URL' => 'https://script.google.com/macros/s/GANTI_DENGAN_ID_DEPLOYMENT_GAS_ANDA/exec',

    // Kunci rahasia bersama antara PHP cPanel dan Google Apps Script
    // WAJIB SAMA PERSIS dengan Script Property "API_SECRET" di Google Apps Script!
    'API_SECRET' => 'GANTI_DENGAN_64_KARAKTER_ACAK_HEX_UNTUK_API_SECRET',

    // Kunci rahasia penandatangan cookie sesi login (minimal 32 karakter acak)
    // Mengubah kunci ini akan otomatis mengeluarkan semua sesi login yang aktif.
    'SESSION_SECRET' => 'GANTI_DENGAN_64_KARAKTER_ACAK_HEX_UNTUK_SESSION_SECRET',

    // Token rahasia untuk GitHub Actions -> deploy.php (pengganti password FTP)
    // WAJIB SAMA PERSIS dengan GitHub Repository Secret "DEPLOY_TOKEN"!
    'DEPLOY_TOKEN' => 'GANTI_DENGAN_64_KARAKTER_ACAK_HEX_UNTUK_DEPLOY_TOKEN',

    // Daftar origin domain resmi yang diizinkan memanggil API (JANGAN gunakan '*')
    'ALLOWED_ORIGINS' => array(
        'https://nilai.stai-imamsyafii.ac.id',
        'https://www.nilai.stai-imamsyafii.ac.id',
    ),

    // Durasi cache lokal cPanel (detik) sebelum penyegaran latar dari Google Sheets
    'CACHE_MAX_AGE_SECONDS' => 15,

    // Durasi sesi login (detik) — default 12 jam (43200 detik)
    'SESSION_TTL_SECONDS' => 43200,
);
