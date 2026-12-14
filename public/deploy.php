<?php
/**
 * Jembatan Deploy Otomatis Aman: GitHub Actions -> cPanel (HTTPS)
 *
 * Pengamanan:
 * 1. Tidak menerima password FTP! Menggunakan token deploy acak panjang (DEPLOY_TOKEN)
 *    yang disimpan di luar public_html (../siakad_private/config.php) dan dibandingkan
 *    secara constant-time (hash_equals).
 * 2. Rate limiting per IP (maksimal 5 percobaan gagal per 15 menit) di folder privat.
 * 3. Daftar putih (allowlist) ekstensi file statis frontend — MENOLAK KERAS seluruh
 *    file eksekusi server (.php, .phtml, .phar, .sh, .cgi, dll.) sehingga tidak bisa
 *    disalahgunakan untuk menanam webshell.
 * 4. Pemeriksaan path confinement (realpath) untuk mencegah path traversal.
 */

error_reporting(0);
ini_set('display_errors', '0');
header('Content-Type: text/plain; charset=utf-8');
header('X-Content-Type-Options: nosniff');
header('X-Frame-Options: DENY');
header('Cache-Control: no-store, no-cache, must-revalidate');

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    http_response_code(405);
    echo "METHOD_NOT_ALLOWED";
    exit;
}

$envPrivateDir = getenv('SIAKAD_PRIVATE_DIR');
$PRIVATE_DIR = ($envPrivateDir && is_dir($envPrivateDir))
    ? rtrim($envPrivateDir, DIRECTORY_SEPARATOR)
    : dirname(__DIR__) . DIRECTORY_SEPARATOR . 'siakad_private';

$CONFIG_FILE = $PRIVATE_DIR . DIRECTORY_SEPARATOR . 'config.php';
$config = array();
if (is_file($CONFIG_FILE)) {
    $loaded = @include $CONFIG_FILE;
    if (is_array($loaded)) {
        $config = $loaded;
    }
}

$DEPLOY_TOKEN = isset($config['DEPLOY_TOKEN']) && is_string($config['DEPLOY_TOKEN'])
    ? trim($config['DEPLOY_TOKEN'])
    : trim((string)getenv('SIAKAD_DEPLOY_TOKEN'));

if ($DEPLOY_TOKEN === '' || strlen($DEPLOY_TOKEN) < 32 || strpos($DEPLOY_TOKEN, 'GANTI_DENGAN_') === 0) {
    http_response_code(503);
    echo "ERROR: DEPLOY_TOKEN belum dikonfigurasi pada file privat server.";
    exit;
}

$RATE_LIMIT_DIR = $PRIVATE_DIR . DIRECTORY_SEPARATOR . 'ratelimit';
if (!is_dir($RATE_LIMIT_DIR)) {
    @mkdir($RATE_LIMIT_DIR, 0700, true);
}

$clientIp = !empty($_SERVER['REMOTE_ADDR']) ? trim((string)$_SERVER['REMOTE_ADDR']) : 'unknown';
$rlFile = $RATE_LIMIT_DIR . DIRECTORY_SEPARATOR . 'deploy_' . hash('sha256', $clientIp) . '.json';
$now = time();
$windowSec = 900;
$maxFailures = 5;

$failures = array();
if (is_file($rlFile)) {
    $decodedRl = @json_decode((string)@file_get_contents($rlFile), true);
    if (is_array($decodedRl)) {
        foreach ($decodedRl as $ts) {
            if (intval($ts) > ($now - $windowSec)) {
                $failures[] = intval($ts);
            }
        }
    }
}

if (count($failures) >= $maxFailures) {
    http_response_code(429);
    echo "ERROR: Terlalu banyak percobaan gagal. Coba lagi nanti.";
    exit;
}

// Ambil token dari Authorization: Bearer <token> atau POST field 'token'
$providedToken = '';
$authHeader = '';
if (!empty($_SERVER['HTTP_AUTHORIZATION'])) {
    $authHeader = trim((string)$_SERVER['HTTP_AUTHORIZATION']);
} elseif (!empty($_SERVER['REDIRECT_HTTP_AUTHORIZATION'])) {
    $authHeader = trim((string)$_SERVER['REDIRECT_HTTP_AUTHORIZATION']);
}
if (stripos($authHeader, 'Bearer ') === 0) {
    $providedToken = trim(substr($authHeader, 7));
} elseif (isset($_POST['token']) && is_string($_POST['token'])) {
    $providedToken = trim($_POST['token']);
}

if ($providedToken === '' || !hash_equals($DEPLOY_TOKEN, $providedToken)) {
    $failures[] = $now;
    @file_put_contents($rlFile, json_encode($failures), LOCK_EX);
    @chmod($rlFile, 0600);
    http_response_code(403);
    echo "ERROR: Token deploy tidak valid.";
    exit;
}

// Reset counter kegagalan saat autentikasi berhasil
if (is_file($rlFile)) {
    @unlink($rlFile);
}

if (!isset($_FILES['manifest']) || $_FILES['manifest']['error'] !== UPLOAD_ERR_OK) {
    http_response_code(400);
    echo "ERROR: File manifest tidak ditemukan.";
    exit;
}

$raw = file_get_contents($_FILES['manifest']['tmp_name']);
$data = json_decode($raw, true);
if (!is_array($data) || !isset($data['files']) || !is_array($data['files'])) {
    http_response_code(400);
    echo "ERROR: Format manifest tidak valid.";
    exit;
}

$baseDir = realpath(__DIR__);
if ($baseDir === false) {
    http_response_code(500);
    echo "ERROR: Direktori tujuan tidak valid.";
    exit;
}

// Ekstensi file frontend statis yang diizinkan (TANPA .php / script server!)
$allowedExtensions = array(
    'html', 'js', 'mjs', 'css',
    'png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico',
    'woff', 'woff2', 'ttf',
    'json', 'txt', 'map'
);

function is_safe_deploy_relpath($relPath, $allowedExtensions) {
    if (!is_string($relPath) || $relPath === '' || strpos($relPath, "\0") !== false) {
        return false;
    }
    $normalized = str_replace('\\', '/', $relPath);
    if ($normalized[0] === '/' || strpos($normalized, '..') !== false) {
        return false;
    }
    if (!preg_match('/^[A-Za-z0-9._\/-]+$/', $normalized)) {
        return false;
    }
    $lower = strtolower($normalized);
    // Blokir seluruh file PHP atau skrip server termasuk ekstensi ganda
    if (preg_match('/\.(php\d?|phtml|phar|cgi|pl|py|sh|exe|bat|cmd)(\.|$)/i', $lower)) {
        return false;
    }
    if ($lower === '.htaccess') {
        return true;
    }
    // Tolak file dot lainnya (.env, .user.ini, .siakad_cache_store.json, dll.)
    $segments = explode('/', $normalized);
    foreach ($segments as $seg) {
        if ($seg === '' || $seg === '.' || $seg === '..' || $seg[0] === '.') {
            return false;
        }
    }
    $ext = strtolower(pathinfo($normalized, PATHINFO_EXTENSION));
    return ($ext !== '' && in_array($ext, $allowedExtensions, true));
}

// Bersihkan file bundle lama di folder assets/chunks pada batch pertama (clean=1)
$shouldClean = isset($_POST['clean']) && $_POST['clean'] === '1';
if ($shouldClean) {
    $dirsToClean = array(
        $baseDir . DIRECTORY_SEPARATOR . 'assets',
        $baseDir . DIRECTORY_SEPARATOR . 'assets' . DIRECTORY_SEPARATOR . 'chunks',
    );
    foreach ($dirsToClean as $dirPath) {
        if (is_dir($dirPath)) {
            foreach (scandir($dirPath) as $item) {
                if ($item === '.' || $item === '..') continue;
                $fullPath = $dirPath . DIRECTORY_SEPARATOR . $item;
                if (is_file($fullPath)) {
                    @unlink($fullPath);
                }
            }
        }
    }
}

$written = 0;
$skipped = 0;
foreach ($data['files'] as $relPath => $b64Content) {
    $normalized = ltrim(str_replace('\\', '/', (string)$relPath), '/');
    if (!is_safe_deploy_relpath($normalized, $allowedExtensions)) {
        $skipped++;
        continue;
    }

    $targetPath = $baseDir . DIRECTORY_SEPARATOR . str_replace('/', DIRECTORY_SEPARATOR, $normalized);
    $targetDir = dirname($targetPath);
    if (!is_dir($targetDir)) {
        @mkdir($targetDir, 0755, true);
    }

    $realTargetDir = realpath($targetDir);
    if ($realTargetDir === false || strpos($realTargetDir, $baseDir) !== 0) {
        http_response_code(400);
        echo "ERROR: Path di luar direktori publik ditolak: " . $normalized;
        exit;
    }

    $decoded = base64_decode((string)$b64Content, true);
    if ($decoded === false) {
        http_response_code(400);
        echo "ERROR: Gagal decode file " . $normalized;
        exit;
    }
    if (@file_put_contents($targetPath, $decoded, LOCK_EX) === false) {
        http_response_code(500);
        echo "ERROR: Gagal menulis file " . $normalized;
        exit;
    }
    $written++;
}

echo "DEPLOY_SUCCESS_OK: Berhasil memperbarui " . $written . " file statis (dilewati: " . $skipped . ").";
