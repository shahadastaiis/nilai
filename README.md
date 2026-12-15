# SIAKAD STAI Imam Syafi'i (نظام الامتحانات والدرجات - جامعة الإمام الشافعي)

Sistem Informasi Akademik terpadu (RTL Bahasa Arab) untuk manajemen mahasiswa, dosen, mata kuliah, input & publikasi nilai, ujian susulan/remidi (التكميلي), manajemen & cetak A4 soal ujian (الأسئلة), KHS PDF, dan pengaturan kontak WhatsApp admin.

---

## Arsitektur Keamanan

1. **Single Security Boundary di Server PHP (`public/api-cache.php`)**:
   - Seluruh autentikasi, pengecekan peran (RBAC), rate-limit login, penyaringan data per peran, dan caching berjalan di sisi server PHP.
   - Sesi memakai cookie bertanda tangan **HMAC-SHA256** (`HttpOnly; Secure; SameSite=Strict`). Tidak ada password, URL Google Apps Script, atau snapshot cache yang dikirim/disimpan di browser (`localStorage`/`sessionStorage`).
   - Password di-hash menggunakan `password_hash()` (bcrypt) dan diverifikasi menggunakan `password_verify()` di PHP.
   - Kebijakan **Wajib Ganti Password** (`mustChangePassword: true`) ditegakkan di server untuk semua akun (Admin, Admin Putri, Admin Soal Putra/Putri, Dosen, dan Mahasiswa) sampai pengguna mengatur password baru yang kuat (minimal 8 karakter, kombinasi huruf dan angka, tidak sama dengan ID/NIM).
   - File cache (`cache.json`) dan data rate-limit (`ratelimit/`) disimpan **di luar `public_html`** (`../siakad_private/`).
   - Mahasiswa **tidak pernah** menerima tabel `users` orang lain, password siapa pun, nilai yang belum dipublikasikan, `grade_edit_requests`, `admin_whatsapp`, maupun naskah soal (`EXAMPAPER_*`, `EXAMSETTINGS_*`).
2. **Defense-in-Depth di Google Apps Script (`gas-script/Code.gs`)**:
   - Memvalidasi `API_SECRET` dari `PropertiesService` pada setiap request (`doGet` & `doPost`).
   - Memverifikasi ulang hak akses `_actor` (role & gender) sebelum setiap operasi tulis.
3. **Hardened CI/CD Deploy (`public/deploy.php` & `.github/workflows/deploy.yml`)**:
   - Tidak lagi menerima password FTP lewat HTTP.
   - Memakai `DEPLOY_TOKEN` acak 64-karakter dari `../siakad_private/config.php` dengan `hash_equals`, rate-limit per IP, pembatasan path (`realpath`), dan allowlist ketat ekstensi file statis (menolak `.php`, `.phtml`, `.phar`, `.sh`, dsb.).

---

## Panduan Aktivasi Produksi (Sekali Saja)

### 1. Buat File Konfigurasi Privat di Luar `public_html` (cPanel)
Di cPanel File Manager, buat folder `siakad_private` **sejajar dengan `public_html`** (bukan di dalamnya!), lalu buat file `/home/<user_cpanel>/siakad_private/config.php` berdasarkan template di `cpanel-private-template/config.example.php`:

```php
<?php
return [
    'GAS_URL' => 'https://script.google.com/macros/s/DEPLOYMENT_ID_ANDA/exec',
    'API_SECRET' => 'ISI_SECRET_64_KARAKTER_SAMA_DENGAN_GAS',
    'SESSION_SECRET' => 'ISI_SESSION_SECRET_64_KARAKTER_ACAK',
    'DEPLOY_TOKEN' => 'ISI_DEPLOY_TOKEN_64_KARAKTER_SAMA_DENGAN_GITHUB_SECRET',
    'ALLOWED_ORIGINS' => [
        'https://nilai.stai-imamsyafii.ac.id',
        'https://www.nilai.stai-imamsyafii.ac.id',
    ],
    'PRIVATE_STORAGE_DIR' => __DIR__,
];
```

> **Penting**: Atur permission folder `siakad_private` ke `0700` dan file `config.php` ke `0600`. Unggah secara manual file `public/api-cache.php`, `public/deploy.php`, dan `public/.htaccess` ke `public_html` (karena workflow deploy otomatis secara sengaja memblokir unggahan file `.php`).

### 2. Update Google Apps Script (`gas-script/Code.gs`) & Aktifkan Reset Password Massal
1. Salin isi terbaru `gas-script/Code.gs` ke editor Apps Script Spreadsheet Anda.
2. Buka **Project Settings → Script Properties**, tambahkan properti:
   - Key: `API_SECRET`
   - Value: *(harus persis sama dengan `API_SECRET` di `siakad_private/config.php`)*
3. Klik **Deploy → Manage deployments → Edit → New version → Deploy**.
4. Di Google Spreadsheet, refresh halaman lalu buka menu **SIAKAD Imam Syafi'i → Wajibkan Ganti Password Semua Akun** (atau jalankan fungsi `forceAllUsersPasswordReset()` sekali di Apps Script).
   - Ini menambahkan kolom `must_change_password = true` pada seluruh akun di sheet `users` sehingga semua akun lama wajib mengganti password saat login pertama kali dan langsung di-hash dengan bcrypt.

### 3. Update GitHub Repository Secrets
Di GitHub Repository → **Settings → Secrets and variables → Actions**:
1. Tambahkan secret `DEPLOY_TOKEN` dengan nilai yang sama persis dengan `DEPLOY_TOKEN` di `siakad_private/config.php`.
2. *(Opsional)* Tambahkan `DEPLOY_HOST` jika domain target berbeda dari `nilai.stai-imamsyafii.ac.id`.
3. **Hapus** secret lama `FTP_PASSWORD` / `FTP_USERNAME` / `FTP_SERVER` dan segera **ganti password FTP cPanel** Anda karena sebelumnya pernah digunakan melalui endpoint HTTP.

---

## Pengembangan Lokal

```bash
# Install dependensi
npm install

# Jalankan dev server (port 3000)
npm run dev

# Cek TypeScript
npm run lint

# Cek ESLint
npm run eslint

# Jalankan unit test (Vitest)
npm test

# Build produksi
npm run build
```

> Catatan: Pada preview lokal Vite (tanpa server PHP aktif), UI tetap dapat dibuka namun endpoint `./api-cache.php` hanya berjalan penuh saat diakses di server cPanel / PHP 8+.
