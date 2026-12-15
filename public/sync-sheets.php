<?php
/**
 * SIAKAD جامعة الإمام الشافعي - Worker Backup 1-Arah (MySQL -> Google Sheets)
 *
 * Cara jalan otomatis di cPanel Cron Jobs (setiap 5 menit):
 *   Jadwal : Every 5 minutes (Minute: setiap 5 menit)
 *   Command: /bin/nice -n15 /usr/bin/php -q /home/staiimam/e-imtihan.staiis.ac.id/sync-sheets.php >/dev/null 2>&1
 *
 * Uji manual lewat Terminal cPanel:
 *   /usr/bin/php /home/staiimam/e-imtihan.staiis.ac.id/sync-sheets.php --verbose
 *
 * KEAMANAN:
 * - Tidak dapat dipicu sembarangan lewat browser (hanya CLI/Cron atau POST HTTPS dengan header X-Deploy-Token + rate limit).
 * - Menggunakan exclusive file lock non-blocking agar jadwal Cron Job tidak saling tumpang tindih.
 */

error_reporting(0);
ini_set('display_errors', '0');

require_once __DIR__ . DIRECTORY_SEPARATOR . 'mysql-storage.php';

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

$GAS_URL = isset($config['GAS_URL']) && is_string($config['GAS_URL']) ? trim($config['GAS_URL']) : '';
$API_SECRET = isset($config['API_SECRET']) && is_string($config['API_SECRET']) ? trim($config['API_SECRET']) : '';
$DEPLOY_TOKEN = isset($config['DEPLOY_TOKEN']) && is_string($config['DEPLOY_TOKEN']) ? trim($config['DEPLOY_TOKEN']) : '';
$LOCK_FILE = $PRIVATE_DIR . DIRECTORY_SEPARATOR . 'sync-sheets.lock';
$RATE_LIMIT_DIR = $PRIVATE_DIR . DIRECTORY_SEPARATOR . 'ratelimit';

function sync_sheets_run($config, $gasUrl, $apiSecret, $lockFile) {
    if (!siakad_mysql_is_configured($config)) {
        return array('ok' => false, 'message' => 'Konfigurasi MySQL belum lengkap.');
    }
    if ($gasUrl === '' || $apiSecret === '') {
        return array('ok' => false, 'message' => 'GAS_URL atau API_SECRET belum dikonfigurasi.');
    }

    try {
        $pdo = siakad_mysql_connect($config);
        $summary = siakad_mysql_process_sync_queue($pdo, $gasUrl, $apiSecret, $lockFile, 30, 45);
        $summary['stats'] = siakad_mysql_get_sync_stats($pdo);
        return $summary;
    } catch (Throwable $e) {
        $msg = $e->getMessage();
        foreach (array((string)($config['DB_PASS'] ?? ''), $apiSecret) as $sec) {
            if ($sec !== '' && strlen($sec) >= 4) {
                $msg = str_replace($sec, '[REDACTED]', $msg);
            }
        }
        return array('ok' => false, 'message' => $msg);
    }
}

// ============================================================================
// MODE 1: PHP CLI / CRON JOB (mendukung php-cli maupun php-cgi -q tanpa HTTP)
// ============================================================================
$isCliOrCron = (PHP_SAPI === 'cli' || PHP_SAPI === 'phpdbg')
    || (PHP_SAPI === 'cgi-fcgi' && empty($_SERVER['REMOTE_ADDR']) && empty($_SERVER['HTTP_HOST']));

if ($isCliOrCron) {
    $cliArgs = (isset($argv) && is_array($argv)) ? $argv : array();
    $verbose = in_array('--verbose', $cliArgs, true) || in_array('-v', $cliArgs, true);
    $res = sync_sheets_run($config, $GAS_URL, $API_SECRET, $LOCK_FILE);
    if ($verbose || empty($res['ok']) || !empty($res['processed'])) {
        echo json_encode($res, JSON_UNESCAPED_UNICODE) . PHP_EOL;
    }
    exit(!empty($res['ok']) ? 0 : 1);
}

// ============================================================================
// MODE 2: HTTPS POST TERPROTEKSI (Hanya dengan Header X-Deploy-Token + Rate Limit)
// ============================================================================
header('Content-Type: application/json; charset=utf-8');
header('X-Content-Type-Options: nosniff');
header('X-Frame-Options: DENY');
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    http_response_code(405);
    echo json_encode(array('ok' => false, 'message' => 'Method tidak diizinkan.'));
    exit;
}

$originHeader = isset($_SERVER['HTTP_ORIGIN']) ? trim((string)$_SERVER['HTTP_ORIGIN']) : '';
if ($originHeader !== '') {
    $hostHeader = isset($_SERVER['HTTP_HOST']) ? strtolower(trim((string)$_SERVER['HTTP_HOST'])) : '';
    $hostWithoutPort = preg_replace('/:\d+$/', '', $hostHeader);
    $parsedHost = strtolower((string)parse_url($originHeader, PHP_URL_HOST));
    $allowedOrigins = isset($config['ALLOWED_ORIGINS']) && is_array($config['ALLOWED_ORIGINS']) ? $config['ALLOWED_ORIGINS'] : array();
    $originOk = ($parsedHost !== '' && $parsedHost === $hostWithoutPort) || in_array($originHeader, $allowedOrigins, true);
    if (!$originOk) {
        http_response_code(403);
        echo json_encode(array('ok' => false, 'message' => 'Origin tidak diizinkan.'));
        exit;
    }
}

if ($DEPLOY_TOKEN === '' || strpos($DEPLOY_TOKEN, 'GANTI_DENGAN_') === 0) {
    http_response_code(503);
    echo json_encode(array('ok' => false, 'message' => 'DEPLOY_TOKEN belum dikonfigurasi.'));
    exit;
}

if (!is_dir($RATE_LIMIT_DIR)) {
    @mkdir($RATE_LIMIT_DIR, 0700, true);
}
$ip = isset($_SERVER['REMOTE_ADDR']) ? (string)$_SERVER['REMOTE_ADDR'] : 'unknown';
$rlFile = $RATE_LIMIT_DIR . DIRECTORY_SEPARATOR . 'sync_' . hash('sha256', $ip) . '.json';
$now = time();
$fails = array();
if (is_file($rlFile)) {
    $rlData = @json_decode((string)@file_get_contents($rlFile), true);
    if (is_array($rlData)) {
        foreach ($rlData as $ts) {
            if (($now - intval($ts)) < 900) $fails[] = intval($ts);
        }
    }
}
if (count($fails) >= 5) {
    http_response_code(429);
    echo json_encode(array('ok' => false, 'message' => 'Terlalu banyak percobaan token salah.'));
    exit;
}

$providedToken = isset($_SERVER['HTTP_X_DEPLOY_TOKEN']) ? trim((string)$_SERVER['HTTP_X_DEPLOY_TOKEN']) : '';
if ($providedToken === '' || !hash_equals($DEPLOY_TOKEN, $providedToken)) {
    $fails[] = $now;
    @file_put_contents($rlFile, json_encode($fails), LOCK_EX);
    @chmod($rlFile, 0600);
    http_response_code(403);
    echo json_encode(array('ok' => false, 'message' => 'Unauthorized.'));
    exit;
}

$res = sync_sheets_run($config, $GAS_URL, $API_SECRET, $LOCK_FILE);
if (empty($res['ok'])) {
    http_response_code(500);
}
echo json_encode($res, JSON_UNESCAPED_UNICODE);
