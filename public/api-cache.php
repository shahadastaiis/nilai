<?php
/**
 * SIAKAD جامعة الإمام الشافعي - Secure Single-Boundary API Gateway & Private Cache (api-cache.php)
 *
 * Arsitektur Keamanan (Single Security Boundary di Server cPanel PHP):
 * 1. Seluruh rahasia (GAS_URL, API_SECRET, SESSION_SECRET), file cache, dan log rate-limit
 *    disimpan di direktori privat DI LUAR public_html (../siakad_private/).
 * 2. Autentikasi (LOGIN), verifikasi password bcrypt/Argon2 (password_verify), sesi cookie
 *    bertanda tangan HMAC-SHA256 (HttpOnly; Secure; SameSite=Strict), rate limiting, dan
 *    status wajib ganti password (mustChangePassword) ditegakkan 100% di server PHP.
 * 3. Seluruh respons baca (GET_ALL, GET_ENTITY, METADATA, PDF) disaring berdasarkan peran
 *    (RBAC) & gender SEBELUM dikirim, termasuk saat dilayani dari file cache lokal.
 * 4. Kolom password dibuang 100% dari setiap respons (bahkan untuk Super Admin).
 * 5. Cache lokal HANYA boleh ditulis dari respons resmi Google Apps Script (tidak ada lagi
 *    CPANEL_CACHE_UPDATE atau _cacheSnapshot dari browser).
 * 6. Setiap panggilan ke Google Apps Script menggunakan TLS terverifikasi penuh + API_SECRET
 *    + identitas _actor terverifikasi untuk pengecekan ulang Lapisan Kedua di Code.gs.
 */

error_reporting(0);
ini_set('display_errors', '0');

header('Content-Type: application/json; charset=utf-8');
header('X-Content-Type-Options: nosniff');
header('X-Frame-Options: DENY');
header('Referrer-Policy: strict-origin-when-cross-origin');
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
header('Pragma: no-cache');

// ============================================================================
// 1. MUAT KONFIGURASI PRIVAT DI LUAR public_html
// ============================================================================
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

$GAS_URL = isset($config['GAS_URL']) && is_string($config['GAS_URL']) ? trim($config['GAS_URL']) : trim((string)getenv('SIAKAD_GAS_URL'));
$API_SECRET = isset($config['API_SECRET']) && is_string($config['API_SECRET']) ? trim($config['API_SECRET']) : trim((string)getenv('SIAKAD_API_SECRET'));
$SESSION_SECRET = isset($config['SESSION_SECRET']) && is_string($config['SESSION_SECRET']) ? trim($config['SESSION_SECRET']) : trim((string)getenv('SIAKAD_SESSION_SECRET'));
$ALLOWED_ORIGINS = isset($config['ALLOWED_ORIGINS']) && is_array($config['ALLOWED_ORIGINS'])
    ? $config['ALLOWED_ORIGINS']
    : array('https://nilai.stai-imamsyafii.ac.id', 'https://www.nilai.stai-imamsyafii.ac.id');
$CACHE_MAX_AGE_SECONDS = isset($config['CACHE_MAX_AGE_SECONDS']) ? max(5, intval($config['CACHE_MAX_AGE_SECONDS'])) : 15;
$SESSION_TTL_SECONDS = isset($config['SESSION_TTL_SECONDS']) ? max(1800, intval($config['SESSION_TTL_SECONDS'])) : 43200;
$STORAGE_DRIVER = isset($config['STORAGE_DRIVER']) ? strtolower(trim((string)$config['STORAGE_DRIVER'])) : 'sheets';
$USE_MYSQL = ($STORAGE_DRIVER === 'mysql');

$CACHE_FILE = $PRIVATE_DIR . DIRECTORY_SEPARATOR . 'cache.json';
$RATE_LIMIT_DIR = $PRIVATE_DIR . DIRECTORY_SEPARATOR . 'ratelimit';
$SYNC_LOCK_FILE = $PRIVATE_DIR . DIRECTORY_SEPARATOR . 'sync-sheets.lock';

$mysqlModulePath = __DIR__ . DIRECTORY_SEPARATOR . 'mysql-storage.php';
if (is_file($mysqlModulePath)) {
    require_once $mysqlModulePath;
}

$MYSQL_PDO_SINGLETON = null;
function get_mysql_pdo() {
    global $MYSQL_PDO_SINGLETON, $config, $PRIVATE_DIR;
    if ($MYSQL_PDO_SINGLETON instanceof PDO) {
        return $MYSQL_PDO_SINGLETON;
    }
    if (!function_exists('siakad_mysql_connect')) {
        http_response_code(503);
        echo json_encode(array('success' => false, 'code' => 'MYSQL_MODULE_MISSING', 'message' => 'Modul mysql-storage.php tidak ditemukan di server.'), JSON_UNESCAPED_UNICODE);
        exit;
    }
    try {
        $MYSQL_PDO_SINGLETON = siakad_mysql_connect($config);
        if (function_exists('siakad_mysql_ensure_latest_schema')) {
            siakad_mysql_ensure_latest_schema($MYSQL_PDO_SINGLETON, $PRIVATE_DIR);
        }
        return $MYSQL_PDO_SINGLETON;
    } catch (Throwable $e) {
        http_response_code(503);
        echo json_encode(array('success' => false, 'code' => 'DB_CONNECTION_ERROR', 'message' => 'Gagal terhubung ke database MySQL server. Hubungi administrator.'), JSON_UNESCAPED_UNICODE);
        exit;
    }
}

// Hapus sisa file cache lama di public_html jika masih tertinggal dari versi lama
$legacyCache = __DIR__ . DIRECTORY_SEPARATOR . '.siakad_cache_store.json';
if (is_file($legacyCache)) {
    @unlink($legacyCache);
}

// ============================================================================
// 2. CORS KETAT (TANPA WILDCARD '*') & CSRF PROTECTION
// ============================================================================
function get_current_origin() {
    $isHttps = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
        || (isset($_SERVER['HTTP_X_FORWARDED_PROTO']) && strtolower($_SERVER['HTTP_X_FORWARDED_PROTO']) === 'https')
        || (isset($_SERVER['SERVER_PORT']) && intval($_SERVER['SERVER_PORT']) === 443);
    $scheme = $isHttps ? 'https' : 'http';
    $host = isset($_SERVER['HTTP_HOST']) ? trim($_SERVER['HTTP_HOST']) : '';
    return $host !== '' ? ($scheme . '://' . $host) : '';
}

function is_origin_allowed($origin, $allowedOrigins) {
    if ($origin === '') return false;
    $normalized = rtrim(strtolower($origin), '/');
    foreach ($allowedOrigins as $ao) {
        if (rtrim(strtolower((string)$ao), '/') === $normalized) {
            return true;
        }
    }
    $selfOrigin = rtrim(strtolower(get_current_origin()), '/');
    return ($selfOrigin !== '' && $normalized === $selfOrigin);
}

$requestOrigin = isset($_SERVER['HTTP_ORIGIN']) ? trim($_SERVER['HTTP_ORIGIN']) : '';
if ($requestOrigin !== '') {
    if (is_origin_allowed($requestOrigin, $ALLOWED_ORIGINS)) {
        header('Access-Control-Allow-Origin: ' . $requestOrigin);
        header('Access-Control-Allow-Credentials: true');
        header('Vary: Origin');
    } else {
        http_response_code(403);
        echo json_encode(array('success' => false, 'code' => 'ORIGIN_NOT_ALLOWED', 'message' => 'Origin tidak diizinkan.'));
        exit;
    }
}
header('Access-Control-Allow-Methods: GET, POST, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type, X-Requested-With');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(204);
    exit;
}

// Fail-closed jika konfigurasi privat belum disiapkan
if (
    $GAS_URL === '' ||
    $API_SECRET === '' ||
    $SESSION_SECRET === '' ||
    strpos($API_SECRET, 'GANTI_DENGAN_') === 0 ||
    strpos($SESSION_SECRET, 'GANTI_DENGAN_') === 0 ||
    strpos($GAS_URL, 'GANTI_DENGAN_') !== false
) {
    http_response_code(503);
    echo json_encode(array(
        'success' => false,
        'code' => 'SERVER_NOT_CONFIGURED',
        'message' => 'Konfigurasi privat server SIAKAD belum dipasang. Hubungi administrator.'
    ), JSON_UNESCAPED_UNICODE);
    exit;
}

if (!is_dir($PRIVATE_DIR)) {
    @mkdir($PRIVATE_DIR, 0700, true);
}
if (!is_dir($RATE_LIMIT_DIR)) {
    @mkdir($RATE_LIMIT_DIR, 0700, true);
}

// ============================================================================
// 3. HELPER KRIPTOGRAFI, SESI COOKIE, RATE LIMIT & KEBIJAKAN PASSWORD
// ============================================================================
function base64url_encode($data) {
    return rtrim(strtr(base64_encode($data), '+/', '-_'), '=');
}

function base64url_decode($data) {
    $pad = strlen($data) % 4;
    if ($pad > 0) $data .= str_repeat('=', 4 - $pad);
    return base64_decode(strtr($data, '-_', '+/'), true);
}

function is_https_request() {
    return (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
        || (isset($_SERVER['HTTP_X_FORWARDED_PROTO']) && strtolower($_SERVER['HTTP_X_FORWARDED_PROTO']) === 'https')
        || (isset($_SERVER['SERVER_PORT']) && intval($_SERVER['SERVER_PORT']) === 443);
}

function is_bcrypt_or_argon_hash($val) {
    $s = trim((string)$val);
    return (
        strpos($s, '$2y$') === 0 ||
        strpos($s, '$2a$') === 0 ||
        strpos($s, '$2b$') === 0 ||
        strpos($s, '$argon2id$') === 0 ||
        strpos($s, '$argon2i$') === 0
    );
}

function is_truthy_flag($val) {
    if ($val === true || $val === 1) return true;
    $s = strtolower(trim((string)$val));
    return ($s === 'true' || $s === '1' || $s === 'yes');
}

function is_falsey_flag($val) {
    if ($val === false || $val === 0) return true;
    $s = strtolower(trim((string)$val));
    return ($s === 'false' || $s === '0' || $s === 'no');
}

/**
 * Menentukan apakah akun WAJIB mengganti password di server.
 * Kebijakan migrasi menyeluruh:
 * - Jika password masih plaintext (belum bcrypt/argon2) -> WAJIB GANTI (true)
 * - Jika kolom must_change_password tidak secara eksplisit FALSE -> WAJIB GANTI (true)
 */
function user_must_change_password($rawUser) {
    $storedPass = isset($rawUser['password']) ? trim((string)$rawUser['password']) : '';
    if (!is_bcrypt_or_argon_hash($storedPass)) {
        return true;
    }
    if (array_key_exists('must_change_password', $rawUser)) {
        $flag = $rawUser['must_change_password'];
        if (trim((string)$flag) === '') {
            return true;
        }
        return !is_falsey_flag($flag);
    }
    return false;
}

function compute_password_fingerprint($storedPassword, $secret) {
    return substr(hash_hmac('sha256', trim((string)$storedPassword), $secret), 0, 16);
}

function create_session_token($rawUser, $secret, $ttlSeconds) {
    $now = time();
    $payload = array(
        'uid' => trim((string)$rawUser['id']),
        'name' => trim((string)(isset($rawUser['name']) ? $rawUser['name'] : '')),
        'role' => strtoupper(trim((string)(isset($rawUser['role']) ? $rawUser['role'] : 'STUDENT'))),
        'gender' => strtoupper(trim((string)(isset($rawUser['gender']) ? $rawUser['gender'] : 'MALE'))),
        'status' => strtoupper(trim((string)(isset($rawUser['status']) ? $rawUser['status'] : 'ACTIVE'))),
        'mcp' => user_must_change_password($rawUser),
        'v' => compute_password_fingerprint(isset($rawUser['password']) ? $rawUser['password'] : '', $secret),
        'iat' => $now,
        'exp' => $now + $ttlSeconds,
    );
    $encoded = base64url_encode(json_encode($payload, JSON_UNESCAPED_UNICODE));
    $sig = base64url_encode(hash_hmac('sha256', $encoded, $secret, true));
    return $encoded . '.' . $sig;
}

function set_session_cookie($token, $ttlSeconds) {
    $secure = is_https_request();
    $expires = $ttlSeconds > 0 ? (time() + $ttlSeconds) : (time() - 3600);
    if (PHP_VERSION_ID >= 70300) {
        setcookie('siakad_session', $token, array(
            'expires' => $expires,
            'path' => '/',
            'secure' => $secure,
            'httponly' => true,
            'samesite' => 'Strict',
        ));
    } else {
        setcookie('siakad_session', $token, $expires, '/; samesite=Strict', '', $secure, true);
    }
}

function clear_session_cookie() {
    set_session_cookie('', -3600);
}

function parse_session_cookie($secret) {
    if (!isset($_COOKIE['siakad_session']) || !is_string($_COOKIE['siakad_session'])) {
        return null;
    }
    $parts = explode('.', trim($_COOKIE['siakad_session']));
    if (count($parts) !== 2) return null;
    $encoded = $parts[0];
    $sig = $parts[1];
    $expected = base64url_encode(hash_hmac('sha256', $encoded, $secret, true));
    if (!hash_equals($expected, $sig)) return null;

    $decoded = json_decode((string)base64url_decode($encoded), true);
    if (!is_array($decoded) || empty($decoded['uid']) || empty($decoded['exp'])) return null;
    if (intval($decoded['exp']) < time()) return null;
    return $decoded;
}

function sanitize_user_record($rawUser) {
    $role = strtoupper(trim((string)(isset($rawUser['role']) ? $rawUser['role'] : 'STUDENT')));
    $gender = strtoupper(trim((string)(isset($rawUser['gender']) ? $rawUser['gender'] : 'MALE')));
    $status = strtoupper(trim((string)(isset($rawUser['status']) ? $rawUser['status'] : 'ACTIVE')));
    return array(
        'id' => trim((string)(isset($rawUser['id']) ? $rawUser['id'] : '')),
        'name' => trim((string)(isset($rawUser['name']) ? $rawUser['name'] : '')),
        'role' => $role,
        'gender' => $gender === 'FEMALE' ? 'FEMALE' : 'MALE',
        'status' => $status !== '' ? $status : 'ACTIVE',
        'mustChangePassword' => user_must_change_password($rawUser),
    );
}

function validate_strong_password($newPass, $userId, $currentPass = null) {
    $clean = trim((string)$newPass);
    if (mb_strlen($clean, 'UTF-8') < 8) {
        return 'كلمة المرور قصيرة جداً؛ يجب أن تحتوي على 8 أحرف على الأقل وتتضمن حروفاً وأرقاماً.';
    }
    if (!preg_match('/[A-Za-z\p{Arabic}]/u', $clean) || !preg_match('/[0-9]/', $clean)) {
        return 'يجب أن تحتوي كلمة المرور الجديدة على حروف وأرقام معاً (8 خانات على الأقل).';
    }
    $lower = strtolower($clean);
    $cleanId = strtolower(trim((string)$userId));
    if ($cleanId !== '' && $lower === $cleanId) {
        return 'لا يمكن استخدام الرقم الأكاديمي أو الوظيفي ككلمة مرور جديدة.';
    }
    $weakList = array('123456', '12345678', '123456789', 'password', 'password123', 'qwerty123', 'admin123', 'admin1234', 'stai1234', 'siakad123');
    if (in_array($lower, $weakList, true)) {
        return 'كلمة المرور المختارة ضعيفة وشائعة جداً؛ يرجى اختيار كلمة مرور أقوى.';
    }
    if ($currentPass !== null && hash_equals(trim((string)$currentPass), $clean)) {
        return 'يجب أن تكون كلمة المرور الجديدة مختلفة عن كلمة المرور الحالية.';
    }
    return null;
}

function get_client_ip() {
    if (!empty($_SERVER['REMOTE_ADDR'])) {
        return trim((string)$_SERVER['REMOTE_ADDR']);
    }
    return 'unknown';
}

function check_rate_limit($dir, $bucketKey, $maxAttempts, $windowSeconds) {
    $file = $dir . DIRECTORY_SEPARATOR . hash('sha256', $bucketKey) . '.json';
    $now = time();
    $entries = array();
    if (is_file($file)) {
        $raw = @file_get_contents($file);
        $decoded = @json_decode((string)$raw, true);
        if (is_array($decoded)) {
            foreach ($decoded as $ts) {
                if (intval($ts) > ($now - $windowSeconds)) {
                    $entries[] = intval($ts);
                }
            }
        }
    }
    if (count($entries) >= $maxAttempts) {
        $oldest = min($entries);
        $retryAfter = max(1, ($oldest + $windowSeconds) - $now);
        return array('allowed' => false, 'retryAfter' => $retryAfter);
    }
    return array('allowed' => true, 'retryAfter' => 0);
}

function record_rate_limit_failure($dir, $bucketKey, $windowSeconds) {
    $file = $dir . DIRECTORY_SEPARATOR . hash('sha256', $bucketKey) . '.json';
    $now = time();
    $entries = array();
    if (is_file($file)) {
        $raw = @file_get_contents($file);
        $decoded = @json_decode((string)$raw, true);
        if (is_array($decoded)) {
            foreach ($decoded as $ts) {
                if (intval($ts) > ($now - $windowSeconds)) {
                    $entries[] = intval($ts);
                }
            }
        }
    }
    $entries[] = $now;
    @file_put_contents($file, json_encode($entries), LOCK_EX);
    @chmod($file, 0600);
}

function clear_rate_limit($dir, $bucketKey) {
    $file = $dir . DIRECTORY_SEPARATOR . hash('sha256', $bucketKey) . '.json';
    if (is_file($file)) {
        @unlink($file);
    }
}

// ============================================================================
// 4. KOMUNIKASI TERENKRIPSI PENUH KE GOOGLE APPS SCRIPT + CACHE PRIVAT
// ============================================================================
function request_gas($url, $method = 'GET', $postBody = null, $timeoutSec = 25) {
    if (function_exists('curl_init')) {
        $ch = curl_init();
        curl_setopt($ch, CURLOPT_URL, $url);
        curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
        curl_setopt($ch, CURLOPT_FOLLOWLOCATION, true);
        curl_setopt($ch, CURLOPT_MAXREDIRS, 5);
        curl_setopt($ch, CURLOPT_TIMEOUT, $timeoutSec);
        curl_setopt($ch, CURLOPT_CONNECTTIMEOUT, 10);
        curl_setopt($ch, CURLOPT_SSL_VERIFYPEER, true);
        curl_setopt($ch, CURLOPT_SSL_VERIFYHOST, 2);

        if ($method === 'POST') {
            curl_setopt($ch, CURLOPT_POST, true);
            curl_setopt($ch, CURLOPT_POSTFIELDS, $postBody);
            curl_setopt($ch, CURLOPT_HTTPHEADER, array(
                'Content-Type: text/plain;charset=utf-8',
                'Accept: application/json'
            ));
        } else {
            curl_setopt($ch, CURLOPT_HTTPHEADER, array(
                'Accept: application/json'
            ));
        }

        $response = curl_exec($ch);
        $httpCode = curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);

        if ($response !== false && $httpCode >= 200 && $httpCode < 400) {
            return $response;
        }
        return null;
    }

    $opts = array(
        'http' => array(
            'method' => $method,
            'timeout' => $timeoutSec,
            'follow_location' => 1,
            'max_redirects' => 5,
            'ignore_errors' => true,
            'header' => "Content-Type: text/plain;charset=utf-8\r\nAccept: application/json\r\n"
        ),
        'ssl' => array(
            'verify_peer' => true,
            'verify_peer_name' => true
        )
    );
    if ($method === 'POST' && $postBody !== null) {
        $opts['http']['content'] = $postBody;
    }
    $ctx = stream_context_create($opts);
    $res = @file_get_contents($url, false, $ctx);
    return $res !== false ? $res : null;
}

function build_gas_get_url($gasUrl, $apiSecret, $params) {
    $params['apiSecret'] = $apiSecret;
    $params['_t'] = round(microtime(true) * 1000);
    $sep = strpos($gasUrl, '?') !== false ? '&' : '?';
    return $gasUrl . $sep . http_build_query($params);
}

function read_local_cache($cacheFile) {
    if (!is_file($cacheFile)) return null;
    $fp = @fopen($cacheFile, 'r');
    if (!$fp) return null;
    @flock($fp, LOCK_SH);
    $raw = @stream_get_contents($fp);
    @flock($fp, LOCK_UN);
    @fclose($fp);
    if (!$raw) return null;
    $decoded = @json_decode($raw, true);
    if (!is_array($decoded) || !isset($decoded['data']) || !is_array($decoded['data'])) return null;
    return $decoded;
}

function write_local_cache($cacheFile, $dataArray) {
    if (!is_array($dataArray) || !isset($dataArray['users'])) return false;
    $wrapper = array(
        'updatedAt' => time(),
        'updatedAtMs' => round(microtime(true) * 1000),
        'data' => $dataArray
    );
    $json = json_encode($wrapper, JSON_UNESCAPED_UNICODE);
    if (!$json) return false;

    $fp = @fopen($cacheFile, 'c+');
    if (!$fp) return false;
    if (@flock($fp, LOCK_EX)) {
        @ftruncate($fp, 0);
        @rewind($fp);
        @fwrite($fp, $json);
        @fflush($fp);
        @flock($fp, LOCK_UN);
    }
    @fclose($fp);
    @chmod($cacheFile, 0600);
    return true;
}

function mark_cache_stale($cacheFile) {
    $cacheObj = read_local_cache($cacheFile);
    if ($cacheObj && isset($cacheObj['data'])) {
        $wrapper = array(
            'updatedAt' => 0,
            'updatedAtMs' => 0,
            'data' => $cacheObj['data']
        );
        @file_put_contents($cacheFile, json_encode($wrapper, JSON_UNESCAPED_UNICODE), LOCK_EX);
        @chmod($cacheFile, 0600);
    }
}

function fetch_and_cache_all($gasUrl, $apiSecret, $cacheFile) {
    $url = build_gas_get_url($gasUrl, $apiSecret, array('action' => 'GET_ALL', 'force' => '1'));
    $raw = request_gas($url, 'GET', null, 30);
    if (!$raw) return null;
    $decoded = @json_decode($raw, true);
    if (is_array($decoded) && isset($decoded['users']) && is_array($decoded['users'])) {
        write_local_cache($cacheFile, $decoded);
        return $decoded;
    }
    return null;
}

function fetch_and_cache_entity($gasUrl, $apiSecret, $cacheFile, $entity) {
    $url = build_gas_get_url($gasUrl, $apiSecret, array('action' => 'GET_ENTITY', 'entity' => $entity, 'force' => '1'));
    $raw = request_gas($url, 'GET', null, 20);
    if (!$raw) return null;
    $decoded = @json_decode($raw, true);
    if (is_array($decoded) && isset($decoded[$entity]) && is_array($decoded[$entity])) {
        $cacheObj = read_local_cache($cacheFile);
        if ($cacheObj && isset($cacheObj['data'])) {
            $cacheObj['data'][$entity] = $decoded[$entity];
            if (!isset($cacheObj['data']['metadata']) || !is_array($cacheObj['data']['metadata'])) {
                $cacheObj['data']['metadata'] = array();
            }
            $cacheObj['data']['metadata'][$entity] = round(microtime(true) * 1000);
            write_local_cache($cacheFile, $cacheObj['data']);
        }
        return $decoded[$entity];
    }
    return null;
}

function get_dataset_for_internal_use($gasUrl, $apiSecret, $cacheFile, $maxAge, $forceFresh = false, $preferFast = false) {
    $cacheObj = read_local_cache($cacheFile);
    if (!$forceFresh && $cacheObj && isset($cacheObj['data'])) {
        $age = time() - (isset($cacheObj['updatedAt']) ? intval($cacheObj['updatedAt']) : 0);
        if ($preferFast || $age <= $maxAge) {
            return array('data' => $cacheObj['data'], 'cached' => true, 'age' => $age);
        }
    }
    $fresh = fetch_and_cache_all($gasUrl, $apiSecret, $cacheFile);
    if ($fresh !== null) {
        return array('data' => $fresh, 'cached' => false, 'age' => 0);
    }
    if ($cacheObj && isset($cacheObj['data'])) {
        return array('data' => $cacheObj['data'], 'cached' => true, 'fallback' => true, 'age' => 999);
    }
    return null;
}

function find_raw_user_by_id($dataset, $userId) {
    if (!isset($dataset['users']) || !is_array($dataset['users'])) return null;
    $needle = strtolower(trim((string)$userId));
    foreach ($dataset['users'] as $u) {
        if (isset($u['id']) && strtolower(trim((string)$u['id'])) === $needle) {
            return $u;
        }
    }
    return null;
}

// ============================================================================
// 5. OTORISASI EKSPLISIT (RBAC) & PENYARINGAN DATA PER PERAN (SEBELUM DIKIRIM!)
// ============================================================================
function role_is_super_admin($role) { return $role === 'ADMIN'; }
function role_is_admin_putri($role) { return $role === 'ADMIN_PUTRI'; }
function role_is_admin_soal_putra($role) { return $role === 'ADMIN_SOAL'; }
function role_is_admin_soal_putri($role) { return $role === 'ADMIN_SOAL_PUTRI'; }
function role_is_any_grade_admin($role) { return $role === 'ADMIN' || $role === 'ADMIN_PUTRI'; }
function role_is_any_exam_admin($role) { return $role === 'ADMIN' || $role === 'ADMIN_SOAL' || $role === 'ADMIN_SOAL_PUTRI'; }

function is_private_lecturer_exam_draft($remidiRow) {
    if (!is_array($remidiRow)) return false;
    $rid = trim((string)(isset($remidiRow['id']) ? $remidiRow['id'] : ''));
    if (strpos($rid, 'EXAMPAPER_') !== 0) return false;
    $rawNotes = isset($remidiRow['notes']) ? (string)$remidiRow['notes'] : '';
    if (trim($rawNotes) === '') return true;
    $paper = @json_decode($rawNotes, true);
    if (!is_array($paper)) return false;
    $status = strtoupper(trim((string)(isset($paper['status']) ? $paper['status'] : 'DRAFT')));
    $editReqStatus = strtoupper(trim((string)(isset($paper['editRequestStatus']) ? $paper['editRequestStatus'] : '')));
    $isAdminDraft = !empty($paper['isAdminDraft']);
    return $status === 'DRAFT' && $editReqStatus !== 'APPROVED' && !$isAdminDraft;
}

function filter_dataset_for_actor($fullData, $actor) {
    $role = strtoupper(trim((string)$actor['role']));
    $uidLower = strtolower(trim((string)$actor['id']));

    $users = isset($fullData['users']) && is_array($fullData['users']) ? $fullData['users'] : array();
    $academicYears = isset($fullData['academic_years']) && is_array($fullData['academic_years']) ? $fullData['academic_years'] : array();
    $masterSubjects = isset($fullData['master_subjects']) && is_array($fullData['master_subjects']) ? $fullData['master_subjects'] : array();
    $classes = isset($fullData['classes']) && is_array($fullData['classes']) ? $fullData['classes'] : array();
    $classSubjects = isset($fullData['class_subjects']) && is_array($fullData['class_subjects']) ? $fullData['class_subjects'] : array();
    $sslRows = isset($fullData['subject_student_lecturers']) && is_array($fullData['subject_student_lecturers']) ? $fullData['subject_student_lecturers'] : array();
    $enrollments = isset($fullData['student_enrollments']) && is_array($fullData['student_enrollments']) ? $fullData['student_enrollments'] : array();
    $grades = isset($fullData['grades']) && is_array($fullData['grades']) ? $fullData['grades'] : array();
    $editRequests = isset($fullData['grade_edit_requests']) && is_array($fullData['grade_edit_requests']) ? $fullData['grade_edit_requests'] : array();
    $remidiSettings = isset($fullData['remidi_settings']) && is_array($fullData['remidi_settings']) ? $fullData['remidi_settings'] : array();
    $remidiRecords = isset($fullData['remidi_records']) && is_array($fullData['remidi_records']) ? $fullData['remidi_records'] : array();
    $adminWa = isset($fullData['admin_whatsapp']) && is_array($fullData['admin_whatsapp']) ? $fullData['admin_whatsapp'] : array();
    $metadata = isset($fullData['metadata']) && is_array($fullData['metadata']) ? $fullData['metadata'] : array();

    // Helper peta kelas -> gender
    $classGenderMap = array();
    foreach ($classes as $c) {
        $cid = trim((string)(isset($c['id']) ? $c['id'] : ''));
        if ($cid !== '') {
            $classGenderMap[$cid] = strtoupper(trim((string)(isset($c['gender']) ? $c['gender'] : 'MALE'))) === 'FEMALE' ? 'FEMALE' : 'MALE';
        }
    }

    // 1. SUPER ADMIN: Semua data, namun kolom password TETAP dibuang & draf soal pribadi dosen (belum kirim final) disembunyikan!
    if (role_is_super_admin($role)) {
        $filteredAdminRemidi = array();
        foreach ($remidiRecords as $rr) {
            if (is_private_lecturer_exam_draft($rr)) continue;
            $filteredAdminRemidi[] = $rr;
        }
        return array(
            'users' => array_values(array_map('sanitize_user_record', $users)),
            'academic_years' => $academicYears,
            'master_subjects' => $masterSubjects,
            'classes' => $classes,
            'class_subjects' => $classSubjects,
            'subject_student_lecturers' => $sslRows,
            'student_enrollments' => $enrollments,
            'grades' => $grades,
            'grade_edit_requests' => $editRequests,
            'remidi_settings' => $remidiSettings,
            'remidi_records' => $filteredAdminRemidi,
            'admin_whatsapp' => $adminWa,
            'metadata' => $metadata,
        );
    }

    // 2. ADMIN_PUTRI: Hanya lingkup FEMALE + semua LECTURER (yang mengajar kelas putri) + dirinya sendiri
    if (role_is_admin_putri($role)) {
        $femaleClassIds = array();
        $filteredClasses = array();
        foreach ($classes as $c) {
            $cid = trim((string)(isset($c['id']) ? $c['id'] : ''));
            if (isset($classGenderMap[$cid]) && $classGenderMap[$cid] === 'FEMALE') {
                $femaleClassIds[$cid] = true;
                $filteredClasses[] = $c;
            }
        }
        $femaleCsIds = array();
        $filteredCs = array();
        foreach ($classSubjects as $cs) {
            $cid = trim((string)(isset($cs['classId']) ? $cs['classId'] : ''));
            if (isset($femaleClassIds[$cid])) {
                $femaleCsIds[trim((string)$cs['id'])] = true;
                $filteredCs[] = $cs;
            }
        }
        $femaleEnrollIds = array();
        $filteredEnrollments = array();
        foreach ($enrollments as $enr) {
            $cid = trim((string)(isset($enr['classId']) ? $enr['classId'] : ''));
            if (isset($femaleClassIds[$cid])) {
                $femaleEnrollIds[trim((string)$enr['id'])] = true;
                $filteredEnrollments[] = $enr;
            }
        }
        $filteredGrades = array();
        foreach ($grades as $g) {
            $csId = trim((string)(isset($g['classSubjectId']) ? $g['classSubjectId'] : ''));
            $enrId = trim((string)(isset($g['enrollmentId']) ? $g['enrollmentId'] : ''));
            if (isset($femaleCsIds[$csId]) || isset($femaleEnrollIds[$enrId])) {
                $filteredGrades[] = $g;
            }
        }
        $filteredReqs = array();
        foreach ($editRequests as $r) {
            $csId = trim((string)(isset($r['classSubjectId']) ? $r['classSubjectId'] : ''));
            if (isset($femaleCsIds[$csId])) {
                $filteredReqs[] = $r;
            }
        }
        $filteredRemidi = array();
        foreach ($remidiRecords as $rr) {
            $rid = trim((string)(isset($rr['id']) ? $rr['id'] : ''));
            if (strpos($rid, 'EXAMSETTINGS_') === 0) {
                $filteredRemidi[] = $rr;
                continue;
            }
            if ($rid === 'ADMIN_WA_SETTINGS_GLOBAL') {
                continue;
            }
            if (is_private_lecturer_exam_draft($rr)) {
                continue;
            }
            $csId = trim((string)(isset($rr['classSubjectId']) ? $rr['classSubjectId'] : ''));
            $cid = trim((string)(isset($rr['classId']) ? $rr['classId'] : ''));
            if (isset($femaleCsIds[$csId]) || isset($femaleClassIds[$cid])) {
                $filteredRemidi[] = $rr;
            }
        }
        $filteredUsers = array();
        foreach ($users as $u) {
            $su = sanitize_user_record($u);
            if (
                strtolower($su['id']) === $uidLower ||
                $su['role'] === 'LECTURER' ||
                ($su['role'] === 'STUDENT' && $su['gender'] === 'FEMALE') ||
                $su['role'] === 'ADMIN_PUTRI' ||
                $su['role'] === 'ADMIN_SOAL_PUTRI'
            ) {
                $filteredUsers[] = $su;
            }
        }
        $filteredSsl = array();
        foreach ($sslRows as $ssl) {
            $csId = trim((string)(isset($ssl['classSubjectId']) ? $ssl['classSubjectId'] : ''));
            if (isset($femaleCsIds[$csId])) {
                $filteredSsl[] = $ssl;
            }
        }
        return array(
            'users' => $filteredUsers,
            'academic_years' => $academicYears,
            'master_subjects' => $masterSubjects,
            'classes' => $filteredClasses,
            'class_subjects' => $filteredCs,
            'subject_student_lecturers' => $filteredSsl,
            'student_enrollments' => $filteredEnrollments,
            'grades' => $filteredGrades,
            'grade_edit_requests' => $filteredReqs,
            'remidi_settings' => $remidiSettings,
            'remidi_records' => $filteredRemidi,
            'admin_whatsapp' => $adminWa,
            'metadata' => $metadata,
        );
    }

    // 3. ADMIN_SOAL (Putra) / ADMIN_SOAL_PUTRI (Putri): Hanya kelas, dosen, dan soal sesuai gender
    if (role_is_admin_soal_putra($role) || role_is_admin_soal_putri($role)) {
        $targetGender = role_is_admin_soal_putri($role) ? 'FEMALE' : 'MALE';
        $scopedClassIds = array();
        $filteredClasses = array();
        foreach ($classes as $c) {
            $cid = trim((string)(isset($c['id']) ? $c['id'] : ''));
            if (isset($classGenderMap[$cid]) && $classGenderMap[$cid] === $targetGender) {
                $scopedClassIds[$cid] = true;
                $filteredClasses[] = $c;
            }
        }
        $scopedCsIds = array();
        $filteredCs = array();
        foreach ($classSubjects as $cs) {
            $cid = trim((string)(isset($cs['classId']) ? $cs['classId'] : ''));
            if (isset($scopedClassIds[$cid])) {
                $scopedCsIds[trim((string)$cs['id'])] = true;
                $filteredCs[] = $cs;
            }
        }
        $filteredRemidi = array();
        foreach ($remidiRecords as $rr) {
            $rid = trim((string)(isset($rr['id']) ? $rr['id'] : ''));
            if (strpos($rid, 'EXAMSETTINGS_') === 0) {
                $filteredRemidi[] = $rr;
                continue;
            }
            if (strpos($rid, 'EXAMPAPER_') === 0) {
                if (is_private_lecturer_exam_draft($rr)) {
                    continue;
                }
                $csId = trim((string)(isset($rr['classSubjectId']) ? $rr['classSubjectId'] : ''));
                $cid = trim((string)(isset($rr['classId']) ? $rr['classId'] : ''));
                if (isset($scopedCsIds[$csId]) || isset($scopedClassIds[$cid])) {
                    $filteredRemidi[] = $rr;
                }
            }
        }
        $filteredUsers = array();
        foreach ($users as $u) {
            $su = sanitize_user_record($u);
            if (strtolower($su['id']) === $uidLower || $su['role'] === 'LECTURER') {
                $filteredUsers[] = $su;
            }
        }
        $filteredSsl = array();
        foreach ($sslRows as $ssl) {
            $csId = trim((string)(isset($ssl['classSubjectId']) ? $ssl['classSubjectId'] : ''));
            if (isset($scopedCsIds[$csId])) {
                $filteredSsl[] = $ssl;
            }
        }
        return array(
            'users' => $filteredUsers,
            'academic_years' => $academicYears,
            'master_subjects' => $masterSubjects,
            'classes' => $filteredClasses,
            'class_subjects' => $filteredCs,
            'subject_student_lecturers' => $filteredSsl,
            'student_enrollments' => array(),
            'grades' => array(),
            'grade_edit_requests' => array(),
            'remidi_settings' => $remidiSettings,
            'remidi_records' => $filteredRemidi,
            'admin_whatsapp' => $adminWa,
            'metadata' => $metadata,
        );
    }

    // 4. LECTURER (DOSEN): Hanya mata kuliah yang diampu (Sem 1 / Sem 2 / Kelompok Halaqah), mahasiswa miliknya, & soal miliknya
    if ($role === 'LECTURER') {
        $directCsIds = array();
        $groupCsIds = array();
        $myGroupEnrollByCs = array();
        $myGroupStudentByCs = array();
        $allSslCsIds = array();
        $mySslRows = array();

        foreach ($sslRows as $ssl) {
            $csId = trim((string)(isset($ssl['classSubjectId']) ? $ssl['classSubjectId'] : ''));
            if ($csId !== '') $allSslCsIds[$csId] = true;
            $lec1 = strtolower(trim((string)(isset($ssl['lecturerId']) ? $ssl['lecturerId'] : '')));
            $lec2 = strtolower(trim((string)(isset($ssl['lecturerIdSem2']) ? $ssl['lecturerIdSem2'] : '')));
            if ($lec1 === $uidLower || $lec2 === $uidLower) {
                $enrId = trim((string)(isset($ssl['enrollmentId']) ? $ssl['enrollmentId'] : ''));
                $stuIdLower = strtolower(trim((string)(isset($ssl['studentId']) ? $ssl['studentId'] : '')));
                $groupCsIds[$csId] = true;
                if (!isset($myGroupEnrollByCs[$csId])) $myGroupEnrollByCs[$csId] = array();
                if (!isset($myGroupStudentByCs[$csId])) $myGroupStudentByCs[$csId] = array();
                if ($enrId !== '') $myGroupEnrollByCs[$csId][$enrId] = true;
                if ($stuIdLower !== '') $myGroupStudentByCs[$csId][$stuIdLower] = true;
                $mySslRows[] = $ssl;
            }
        }

        $myCsIds = array();
        $myClassIds = array();
        $directClassIds = array();
        $filteredCs = array();
        foreach ($classSubjects as $cs) {
            $csId = trim((string)$cs['id']);
            $cid = trim((string)$cs['classId']);
            $lec1 = strtolower(trim((string)(isset($cs['lecturerId']) ? $cs['lecturerId'] : '')));
            $lec2 = strtolower(trim((string)(isset($cs['lecturerIdSem2']) ? $cs['lecturerIdSem2'] : '')));
            $isDirect = ($lec1 === $uidLower || $lec2 === $uidLower);
            $isGroup = isset($groupCsIds[$csId]);
            if ($isDirect || $isGroup) {
                $myCsIds[$csId] = true;
                $myClassIds[$cid] = true;
                if ($isDirect) {
                    $directCsIds[$csId] = true;
                    // Jika matkul ini bukan multi-dosen, dosen punya akses penuh ke kelas tsb
                    if (!isset($allSslCsIds[$csId])) {
                        $directClassIds[$cid] = true;
                    }
                }
                $filteredCs[] = $cs;
            }
        }

        // Sertakan juga baris SSL milik matkul koordinator agar UI soal tahu matkul ini multi-dosen ("مجموعة المدرسين")
        $filteredSsl = array();
        $seenSslIds = array();
        foreach ($mySslRows as $ssl) {
            $sid = trim((string)(isset($ssl['id']) ? $ssl['id'] : ''));
            if ($sid !== '' && !isset($seenSslIds[$sid])) {
                $seenSslIds[$sid] = true;
                $filteredSsl[] = $ssl;
            }
        }
        foreach ($sslRows as $ssl) {
            $csId = trim((string)(isset($ssl['classSubjectId']) ? $ssl['classSubjectId'] : ''));
            $sid = trim((string)(isset($ssl['id']) ? $ssl['id'] : ''));
            if (isset($directCsIds[$csId]) && $sid !== '' && !isset($seenSslIds[$sid])) {
                $seenSslIds[$sid] = true;
                $filteredSsl[] = $ssl;
            }
        }

        // Kumpulkan semua enrollmentId yang berhak dilihat dosen ini
        $allowedGroupEnrollIds = array();
        foreach ($myGroupEnrollByCs as $csId => $enrSet) {
            foreach ($enrSet as $eid => $_) {
                $allowedGroupEnrollIds[$eid] = true;
            }
        }
        // Untuk koordinator pada matkul multi-dosen, mahasiswa yang BELUM dipetakan ke siapa pun tetap terlihat oleh koordinator
        $assignedEnrollByCs = array();
        foreach ($sslRows as $ssl) {
            $csId = trim((string)(isset($ssl['classSubjectId']) ? $ssl['classSubjectId'] : ''));
            $enrId = trim((string)(isset($ssl['enrollmentId']) ? $ssl['enrollmentId'] : ''));
            if ($csId !== '' && $enrId !== '') {
                if (!isset($assignedEnrollByCs[$csId])) $assignedEnrollByCs[$csId] = array();
                $assignedEnrollByCs[$csId][$enrId] = true;
            }
        }

        $filteredClasses = array();
        foreach ($classes as $c) {
            if (isset($myClassIds[trim((string)$c['id'])])) {
                $filteredClasses[] = $c;
            }
        }
        $myStudentIds = array();
        $filteredEnrollments = array();
        foreach ($enrollments as $enr) {
            $cid = trim((string)$enr['classId']);
            $enrId = trim((string)$enr['id']);
            if (!isset($myClassIds[$cid])) continue;

            $allowedEnr = isset($directClassIds[$cid]) || isset($allowedGroupEnrollIds[$enrId]);
            if (!$allowedEnr) {
                // Cek apakah ada directCsId di kelas ini yang memiliki mahasiswa belum dipetakan di SSL
                foreach ($filteredCs as $cs) {
                    $csId = trim((string)$cs['id']);
                    if (trim((string)$cs['classId']) === $cid && isset($directCsIds[$csId])) {
                        if (!isset($assignedEnrollByCs[$csId][$enrId])) {
                            $allowedEnr = true;
                            break;
                        }
                    }
                }
            }
            if ($allowedEnr) {
                $filteredEnrollments[] = $enr;
                $myStudentIds[strtolower(trim((string)$enr['studentId']))] = true;
            }
        }
        $filteredGrades = array();
        foreach ($grades as $g) {
            $csId = trim((string)$g['classSubjectId']);
            $enrId = trim((string)$g['enrollmentId']);
            if (!isset($myCsIds[$csId])) continue;
            if (isset($allSslCsIds[$csId])) {
                $isMineInGroup = isset($myGroupEnrollByCs[$csId][$enrId]);
                $isUnassignedForCoord = isset($directCsIds[$csId]) && !isset($assignedEnrollByCs[$csId][$enrId]);
                if ($isMineInGroup || $isUnassignedForCoord) {
                    $filteredGrades[] = $g;
                }
            } else {
                $filteredGrades[] = $g;
            }
        }
        $filteredReqs = array();
        foreach ($editRequests as $r) {
            $reqLec = strtolower(trim((string)(isset($r['lecturerId']) ? $r['lecturerId'] : '')));
            if ($reqLec === $uidLower) {
                $filteredReqs[] = $r;
            }
        }
        $filteredRemidi = array();
        foreach ($remidiRecords as $rr) {
            $rid = trim((string)(isset($rr['id']) ? $rr['id'] : ''));
            if (strpos($rid, 'EXAMSETTINGS_') === 0) {
                $filteredRemidi[] = $rr;
                continue;
            }
            if ($rid === 'ADMIN_WA_SETTINGS_GLOBAL') {
                continue;
            }
            $csId = trim((string)(isset($rr['classSubjectId']) ? $rr['classSubjectId'] : ''));
            if (strpos($rid, 'EXAMPAPER_') === 0) {
                // Naskah soal HANYA untuk pengampu utama/koordinator (Sem 1 atau Sem 2), BUKAN anggota kelompok biasa
                if (isset($directCsIds[$csId])) {
                    $filteredRemidi[] = $rr;
                }
                continue;
            }
            if (isset($myCsIds[$csId])) {
                if (isset($allSslCsIds[$csId])) {
                    $stuIdLower = strtolower(trim((string)(isset($rr['studentId']) ? $rr['studentId'] : '')));
                    $isMineInGroup = isset($myGroupStudentByCs[$csId][$stuIdLower]);
                    // Cek apakah mahasiswa belum dipetakan pada SSL dan dosen ini koordinator
                    $hasAnySslForStu = false;
                    foreach ($sslRows as $ssl) {
                        if (trim((string)$ssl['classSubjectId']) === $csId && strtolower(trim((string)$ssl['studentId'])) === $stuIdLower) {
                            $hasAnySslForStu = true;
                            break;
                        }
                    }
                    if ($isMineInGroup || (isset($directCsIds[$csId]) && !$hasAnySslForStu)) {
                        $filteredRemidi[] = $rr;
                    }
                } else {
                    $filteredRemidi[] = $rr;
                }
            }
        }
        $filteredUsers = array();
        foreach ($users as $u) {
            $su = sanitize_user_record($u);
            $suIdLower = strtolower($su['id']);
            if ($suIdLower === $uidLower || isset($myStudentIds[$suIdLower])) {
                $filteredUsers[] = $su;
            }
        }
        return array(
            'users' => $filteredUsers,
            'academic_years' => $academicYears,
            'master_subjects' => $masterSubjects,
            'classes' => $filteredClasses,
            'class_subjects' => $filteredCs,
            'subject_student_lecturers' => $filteredSsl,
            'student_enrollments' => $filteredEnrollments,
            'grades' => $filteredGrades,
            'grade_edit_requests' => $filteredReqs,
            'remidi_settings' => $remidiSettings,
            'remidi_records' => $filteredRemidi,
            'admin_whatsapp' => $adminWa,
            'metadata' => $metadata,
        );
    }

    // 5. STUDENT (MAHASISWA): Hanya data dirinya, kelasnya, nilai PUBLISHED miliknya, & remidi PUBLISHED miliknya
    // SAMA SEKALI TIDAK MENDAPATKAN: exam_papers, EXAMSETTINGS_*, EXAMPAPER_*, grade_edit_requests, admin_whatsapp, atau data mahasiswa lain!
    $myEnrollIds = array();
    $myClassIds = array();
    $filteredEnrollments = array();
    foreach ($enrollments as $enr) {
        if (strtolower(trim((string)(isset($enr['studentId']) ? $enr['studentId'] : ''))) === $uidLower) {
            $filteredEnrollments[] = $enr;
            $myEnrollIds[trim((string)$enr['id'])] = true;
            $myClassIds[trim((string)$enr['classId'])] = true;
        }
    }
    $filteredClasses = array();
    foreach ($classes as $c) {
        if (isset($myClassIds[trim((string)$c['id'])])) {
            $filteredClasses[] = $c;
        }
    }
    $myPublishedCsIds = array();
    $myMasterSubjIds = array();
    $myLecturerIds = array();
    $filteredCs = array();
    foreach ($classSubjects as $cs) {
        if (isset($myClassIds[trim((string)$cs['classId'])])) {
            $filteredCs[] = $cs;
            $myMasterSubjIds[trim((string)$cs['masterSubjectId'])] = true;
            $myLecturerIds[strtolower(trim((string)$cs['lecturerId']))] = true;
            if (!empty($cs['lecturerIdSem2'])) {
                $myLecturerIds[strtolower(trim((string)$cs['lecturerIdSem2']))] = true;
            }
            if (strtoupper(trim((string)(isset($cs['status']) ? $cs['status'] : ''))) === 'PUBLISHED') {
                $myPublishedCsIds[trim((string)$cs['id'])] = true;
            }
        }
    }
    $filteredSsl = array();
    foreach ($sslRows as $ssl) {
        $enrId = trim((string)(isset($ssl['enrollmentId']) ? $ssl['enrollmentId'] : ''));
        $stuId = strtolower(trim((string)(isset($ssl['studentId']) ? $ssl['studentId'] : '')));
        if (isset($myEnrollIds[$enrId]) || $stuId === $uidLower) {
            $filteredSsl[] = $ssl;
            if (!empty($ssl['lecturerId'])) {
                $myLecturerIds[strtolower(trim((string)$ssl['lecturerId']))] = true;
            }
            if (!empty($ssl['lecturerIdSem2'])) {
                $myLecturerIds[strtolower(trim((string)$ssl['lecturerIdSem2']))] = true;
            }
        }
    }
    $filteredMasters = array();
    foreach ($masterSubjects as $ms) {
        if (isset($myMasterSubjIds[trim((string)$ms['id'])])) {
            $filteredMasters[] = $ms;
        }
    }
    $filteredGrades = array();
    foreach ($grades as $g) {
        $enrId = trim((string)(isset($g['enrollmentId']) ? $g['enrollmentId'] : ''));
        $csId = trim((string)(isset($g['classSubjectId']) ? $g['classSubjectId'] : ''));
        if (isset($myEnrollIds[$enrId]) && isset($myPublishedCsIds[$csId])) {
            $filteredGrades[] = $g;
        }
    }
    $publishedRemidiYears = array();
    foreach ($remidiSettings as $rs) {
        if (is_truthy_flag(isset($rs['isPublished']) ? $rs['isPublished'] : false)) {
            $publishedRemidiYears[trim((string)$rs['academicYearId'])] = true;
        }
    }
    $filteredRemidi = array();
    foreach ($remidiRecords as $rr) {
        $rid = trim((string)(isset($rr['id']) ? $rr['id'] : ''));
        if (
            strpos($rid, 'EXAMPAPER_') === 0 ||
            strpos($rid, 'EXAMSETTINGS_') === 0 ||
            $rid === 'ADMIN_WA_SETTINGS_GLOBAL'
        ) {
            continue;
        }
        $stuId = strtolower(trim((string)(isset($rr['studentId']) ? $rr['studentId'] : '')));
        $yearId = trim((string)(isset($rr['academicYearId']) ? $rr['academicYearId'] : ''));
        if ($stuId === $uidLower && isset($publishedRemidiYears[$yearId])) {
            $filteredRemidi[] = $rr;
        }
    }
    $filteredUsers = array();
    foreach ($users as $u) {
        $su = sanitize_user_record($u);
        $suIdLower = strtolower($su['id']);
        if ($suIdLower === $uidLower || isset($myLecturerIds[$suIdLower])) {
            $filteredUsers[] = $su;
        }
    }

    return array(
        'users' => $filteredUsers,
        'academic_years' => $academicYears,
        'master_subjects' => $filteredMasters,
        'classes' => $filteredClasses,
        'class_subjects' => $filteredCs,
        'subject_student_lecturers' => $filteredSsl,
        'student_enrollments' => $filteredEnrollments,
        'grades' => $filteredGrades,
        'grade_edit_requests' => array(),
        'remidi_settings' => $remidiSettings,
        'remidi_records' => $filteredRemidi,
        'admin_whatsapp' => array(),
        'metadata' => $metadata,
    );
}

/**
 * Memverifikasi sesi aktif + menyinkronkan ulang terhadap tabel users (deteksi password berubah / akun dinonaktifkan).
 */
function resolve_authenticated_actor($gasUrl, $apiSecret, $cacheFile, $maxAge, $sessionSecret, $loadDataset = true) {
    global $USE_MYSQL;
    $session = parse_session_cookie($sessionSecret);
    if (!$session) return null;

    if ($USE_MYSQL) {
        $pdo = get_mysql_pdo();
        $rawUser = siakad_mysql_find_user($pdo, $session['uid']);
        if (!$rawUser) return null;

        $status = strtoupper(trim((string)(isset($rawUser['status']) ? $rawUser['status'] : 'ACTIVE')));
        if ($status !== 'ACTIVE') return null;

        $currentFp = compute_password_fingerprint(isset($rawUser['password']) ? $rawUser['password'] : '', $sessionSecret);
        if (!isset($session['v']) || !hash_equals($currentFp, (string)$session['v'])) {
            return null;
        }

        return array(
            'actor' => sanitize_user_record($rawUser),
            'rawUser' => $rawUser,
            'dataset' => $loadDataset ? siakad_mysql_read_all_dataset($pdo) : array(),
        );
    }

    $bundle = get_dataset_for_internal_use($gasUrl, $apiSecret, $cacheFile, $maxAge, false, true);
    if (!$bundle || !isset($bundle['data'])) return null;

    $rawUser = find_raw_user_by_id($bundle['data'], $session['uid']);
    if (!$rawUser) {
        // Coba segarkan sekali jika user baru dibuat
        $bundle = get_dataset_for_internal_use($gasUrl, $apiSecret, $cacheFile, $maxAge, true, false);
        if (!$bundle || !isset($bundle['data'])) return null;
        $rawUser = find_raw_user_by_id($bundle['data'], $session['uid']);
        if (!$rawUser) return null;
    }

    $status = strtoupper(trim((string)(isset($rawUser['status']) ? $rawUser['status'] : 'ACTIVE')));
    if ($status !== 'ACTIVE') return null;

    $currentFp = compute_password_fingerprint(isset($rawUser['password']) ? $rawUser['password'] : '', $sessionSecret);
    if (!isset($session['v']) || !hash_equals($currentFp, (string)$session['v'])) {
        return null;
    }

    $sanitized = sanitize_user_record($rawUser);
    return array(
        'actor' => $sanitized,
        'rawUser' => $rawUser,
        'dataset' => $bundle['data'],
    );
}

function require_authenticated_actor($gasUrl, $apiSecret, $cacheFile, $maxAge, $sessionSecret, $allowMustChangePassword = false, $loadDataset = true) {
    $resolved = resolve_authenticated_actor($gasUrl, $apiSecret, $cacheFile, $maxAge, $sessionSecret, $loadDataset);
    if (!$resolved) {
        clear_session_cookie();
        http_response_code(401);
        echo json_encode(array(
            'success' => false,
            'code' => 'UNAUTHENTICATED',
            'message' => 'Sesi login tidak valid atau telah berakhir. Silakan masuk kembali.'
        ), JSON_UNESCAPED_UNICODE);
        exit;
    }
    if (!$allowMustChangePassword && !empty($resolved['actor']['mustChangePassword'])) {
        http_response_code(403);
        echo json_encode(array(
            'success' => false,
            'code' => 'PASSWORD_CHANGE_REQUIRED',
            'message' => 'Anda wajib mengganti kata sandi terlebih dahulu sebelum mengakses data SIAKAD.'
        ), JSON_UNESCAPED_UNICODE);
        exit;
    }
    return $resolved;
}

// ============================================================================
// 6. HANDLE GET REQUESTS
// ============================================================================
if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    $action = isset($_GET['action']) ? trim($_GET['action']) : 'PING';
    $force = isset($_GET['force']) && ($_GET['force'] === '1' || $_GET['force'] === 'true');
    $fast = isset($_GET['fast']) && ($_GET['fast'] === '1' || $_GET['fast'] === 'true');

    // 1. PING (tanpa membuka data sensitif)
    if ($action === 'PING') {
        echo json_encode(array('ok' => true, 'engine' => $USE_MYSQL ? 'cpanel-mysql-gateway' : 'cpanel-secure-gateway'));
        exit;
    }

    // 2. SESSION (pemeriksaan sesi login saat browser dibuka)
    if ($action === 'SESSION') {
        $resolved = resolve_authenticated_actor($GAS_URL, $API_SECRET, $CACHE_FILE, $CACHE_MAX_AGE_SECONDS, $SESSION_SECRET, false);
        if (!$resolved) {
            echo json_encode(array('authenticated' => false, 'user' => null), JSON_UNESCAPED_UNICODE);
            exit;
        }
        echo json_encode(array('authenticated' => true, 'user' => $resolved['actor']), JSON_UNESCAPED_UNICODE);
        exit;
    }

    // 2b. PUBLIC_SUPPORT_CONTACTS (hanya mengembalikan nomor WA Admin Putra & Putri untuk bantuan lupa sandi)
    if ($action === 'PUBLIC_SUPPORT_CONTACTS') {
        $waRows = array();
        if ($USE_MYSQL) {
            try {
                $pdo = get_mysql_pdo();
                $waRows = siakad_mysql_read_entity($pdo, 'admin_whatsapp');
            } catch (Throwable $e) {
                $waRows = array();
            }
        } else {
            $bundle = get_dataset_for_internal_use($GAS_URL, $API_SECRET, $CACHE_FILE, $CACHE_MAX_AGE_SECONDS, false, true);
            if ($bundle && isset($bundle['data']['admin_whatsapp'])) {
                $waRows = $bundle['data']['admin_whatsapp'];
            }
        }
        $putraPhone = '';
        $putriPhone = '';
        if (is_array($waRows)) {
            if (isset($waRows['adminPutraPhone']) || isset($waRows['adminPutriPhone'])) {
                $putraPhone = trim((string)(isset($waRows['adminPutraPhone']) ? $waRows['adminPutraPhone'] : ''));
                $putriPhone = trim((string)(isset($waRows['adminPutriPhone']) ? $waRows['adminPutriPhone'] : ''));
            } else {
                foreach ($waRows as $row) {
                    if (!is_array($row)) continue;
                    $k = isset($row['key']) ? trim((string)$row['key']) : '';
                    $p = isset($row['phone']) ? trim((string)$row['phone']) : '';
                    if ($k === 'adminPutraPhone' && $p !== '') $putraPhone = $p;
                    if ($k === 'adminPutriPhone' && $p !== '') $putriPhone = $p;
                }
            }
        }
        echo json_encode(array(
            'success' => true,
            'adminPutraPhone' => $putraPhone,
            'adminPutriPhone' => $putriPhone,
        ), JSON_UNESCAPED_UNICODE);
        exit;
    }

    // Seluruh endpoint GET lainnya WAJIB sudah login & bebas mustChangePassword!
    $needDatasetForGet = !($USE_MYSQL && $action === 'METADATA');
    $auth = require_authenticated_actor($GAS_URL, $API_SECRET, $CACHE_FILE, $CACHE_MAX_AGE_SECONDS, $SESSION_SECRET, false, $needDatasetForGet);
    $actor = $auth['actor'];

    // 3. GET_ALL (disaring penuh per peran SEBELUM dikirim, termasuk dari cache/MySQL)
    if ($action === 'GET_ALL') {
        if ($USE_MYSQL) {
            $filtered = filter_dataset_for_actor($auth['dataset'], $actor);
            $filtered['_cached'] = false;
            echo json_encode($filtered, JSON_UNESCAPED_UNICODE);
            exit;
        }
        $bundle = get_dataset_for_internal_use($GAS_URL, $API_SECRET, $CACHE_FILE, $CACHE_MAX_AGE_SECONDS, $force, $fast);
        if (!$bundle || !isset($bundle['data'])) {
            http_response_code(502);
            echo json_encode(array('success' => false, 'message' => 'Gagal menghubungi Google Spreadsheet.'), JSON_UNESCAPED_UNICODE);
            exit;
        }
        $filtered = filter_dataset_for_actor($bundle['data'], $actor);
        $filtered['_cached'] = !empty($bundle['cached']);
        echo json_encode($filtered, JSON_UNESCAPED_UNICODE);
        exit;
    }

    // 4. METADATA (hanya timestamp pembaruan tabel yang relevan bagi peran)
    if ($action === 'METADATA') {
        if ($USE_MYSQL) {
            $pdo = get_mysql_pdo();
            $meta = siakad_mysql_read_metadata($pdo);
            if ($actor['role'] === 'STUDENT') {
                unset($meta['exam_papers'], $meta['grade_edit_requests'], $meta['admin_whatsapp']);
            }
            echo json_encode(array('metadata' => $meta), JSON_UNESCAPED_UNICODE);
            exit;
        }
        $url = build_gas_get_url($GAS_URL, $API_SECRET, array('action' => 'METADATA', 'force' => '1'));
        $raw = request_gas($url, 'GET', null, 15);
        $meta = array();
        if ($raw) {
            $decoded = @json_decode($raw, true);
            if (is_array($decoded) && isset($decoded['metadata']) && is_array($decoded['metadata'])) {
                $meta = $decoded['metadata'];
            }
        }
        if (empty($meta) && isset($auth['dataset']['metadata']) && is_array($auth['dataset']['metadata'])) {
            $meta = $auth['dataset']['metadata'];
        }
        if ($actor['role'] === 'STUDENT') {
            unset($meta['exam_papers'], $meta['grade_edit_requests'], $meta['admin_whatsapp']);
        }
        echo json_encode(array('metadata' => $meta), JSON_UNESCAPED_UNICODE);
        exit;
    }

    // 5. GET_ENTITY (ambil 1 tabel spesifik, segarkan cache privat, lalu saring per peran!)
    if ($action === 'GET_ENTITY') {
        $entity = isset($_GET['entity']) ? trim($_GET['entity']) : '';
        $allowedEntities = array(
            'users', 'academic_years', 'master_subjects', 'classes',
            'class_subjects', 'subject_student_lecturers', 'student_enrollments', 'grades',
            'grade_edit_requests', 'remidi_settings', 'remidi_records', 'admin_whatsapp'
        );
        if (!in_array($entity, $allowedEntities, true)) {
            http_response_code(400);
            echo json_encode(array('success' => false, 'message' => 'Entitas tidak valid.'), JSON_UNESCAPED_UNICODE);
            exit;
        }
        if ($actor['role'] === 'STUDENT' && in_array($entity, array('grade_edit_requests', 'admin_whatsapp'), true)) {
            echo json_encode(array($entity => array()), JSON_UNESCAPED_UNICODE);
            exit;
        }
        if ($USE_MYSQL) {
            $filtered = filter_dataset_for_actor($auth['dataset'], $actor);
            echo json_encode(array($entity => isset($filtered[$entity]) ? $filtered[$entity] : array()), JSON_UNESCAPED_UNICODE);
            exit;
        }
        if ($force) {
            fetch_and_cache_entity($GAS_URL, $API_SECRET, $CACHE_FILE, $entity);
        }
        $bundle = get_dataset_for_internal_use($GAS_URL, $API_SECRET, $CACHE_FILE, $CACHE_MAX_AGE_SECONDS, false, true);
        if (!$bundle || !isset($bundle['data'])) {
            http_response_code(502);
            echo json_encode(array('success' => false, 'message' => 'Gagal mengambil entitas ' . $entity), JSON_UNESCAPED_UNICODE);
            exit;
        }
        $filtered = filter_dataset_for_actor($bundle['data'], $actor);
        echo json_encode(array($entity => isset($filtered[$entity]) ? $filtered[$entity] : array()), JSON_UNESCAPED_UNICODE);
        exit;
    }

    // 6. GENERATE_PDF (KHS Mahasiswa — ketat: Mahasiswa hanya boleh mencetak KHS dirinya sendiri!)
    if ($action === 'GENERATE_PDF') {
        $studentId = isset($_GET['studentId']) ? trim($_GET['studentId']) : '';
        $pdfType = isset($_GET['pdfType']) ? trim($_GET['pdfType']) : 'DEFAULT';
        $yearId = isset($_GET['yearId']) ? trim($_GET['yearId']) : '';
        if ($studentId === '') {
            http_response_code(400);
            echo json_encode(array('success' => false, 'message' => 'studentId kosong.'));
            exit;
        }
        $allowed = false;
        if (role_is_super_admin($actor['role'])) {
            $allowed = true;
        } elseif (role_is_admin_putri($actor['role'])) {
            $targetStu = find_raw_user_by_id($auth['dataset'], $studentId);
            $allowed = ($targetStu && strtoupper(trim((string)(isset($targetStu['gender']) ? $targetStu['gender'] : ''))) === 'FEMALE');
        } elseif ($actor['role'] === 'STUDENT') {
            $allowed = (strtolower($studentId) === strtolower($actor['id']));
        }
        if (!$allowed) {
            http_response_code(403);
            echo json_encode(array('success' => false, 'message' => 'Akses ditolak untuk mencetak KHS mahasiswa ini.'), JSON_UNESCAPED_UNICODE);
            exit;
        }
        if ($USE_MYSQL) {
            siakad_mysql_process_sync_queue(get_mysql_pdo(), $GAS_URL, $API_SECRET, $SYNC_LOCK_FILE, 15, 12);
        }
        $url = build_gas_get_url($GAS_URL, $API_SECRET, array(
            'action' => 'GENERATE_PDF',
            'studentId' => $studentId,
            'pdfType' => $pdfType,
            'yearId' => $yearId
        ));
        $raw = request_gas($url, 'GET', null, 45);
        echo $raw !== null ? $raw : json_encode(array('success' => false, 'message' => 'Gagal menghubungi server PDF.'));
        exit;
    }

    // 7. GENERATE_LECTURER_PDF (Rekap Dosen — hanya Admin atau Dosen pengampu matkul tsb)
    if ($action === 'GENERATE_LECTURER_PDF') {
        $classSubjectId = isset($_GET['classSubjectId']) ? trim($_GET['classSubjectId']) : '';
        $pdfType = isset($_GET['pdfType']) ? trim($_GET['pdfType']) : 'SEM1';
        $yearId = isset($_GET['yearId']) ? trim($_GET['yearId']) : '';
        $csList = isset($auth['dataset']['class_subjects']) ? $auth['dataset']['class_subjects'] : array();
        $classes = isset($auth['dataset']['classes']) ? $auth['dataset']['classes'] : array();
        $targetCs = null;
        foreach ($csList as $cs) {
            if (trim((string)$cs['id']) === $classSubjectId) { $targetCs = $cs; break; }
        }
        if (!$targetCs) {
            http_response_code(404);
            echo json_encode(array('success' => false, 'message' => 'Mata kuliah tidak ditemukan.'));
            exit;
        }
        $allowed = false;
        if (role_is_super_admin($actor['role'])) {
            $allowed = true;
        } elseif (role_is_admin_putri($actor['role'])) {
            foreach ($classes as $c) {
                if (trim((string)$c['id']) === trim((string)$targetCs['classId'])) {
                    $allowed = (strtoupper(trim((string)$c['gender'])) === 'FEMALE');
                    break;
                }
            }
        } elseif ($actor['role'] === 'LECTURER') {
            $actorLow = strtolower($actor['id']);
            $lec1 = strtolower(trim((string)($targetCs['lecturerId'] ?? '')));
            $lec2 = strtolower(trim((string)($targetCs['lecturerIdSem2'] ?? '')));
            $allowed = ($lec1 === $actorLow || $lec2 === $actorLow);
            if (!$allowed && isset($auth['dataset']['subject_student_lecturers']) && is_array($auth['dataset']['subject_student_lecturers'])) {
                foreach ($auth['dataset']['subject_student_lecturers'] as $ssl) {
                    if (trim((string)($ssl['classSubjectId'] ?? '')) === $classSubjectId) {
                        $s1 = strtolower(trim((string)($ssl['lecturerId'] ?? '')));
                        $s2 = strtolower(trim((string)($ssl['lecturerIdSem2'] ?? '')));
                        if ($s1 === $actorLow || $s2 === $actorLow) {
                            $allowed = true;
                            break;
                        }
                    }
                }
            }
        }
        if (!$allowed) {
            http_response_code(403);
            echo json_encode(array('success' => false, 'message' => 'Akses ditolak untuk mencetak rekap mata kuliah ini.'), JSON_UNESCAPED_UNICODE);
            exit;
        }
        if ($USE_MYSQL) {
            siakad_mysql_process_sync_queue(get_mysql_pdo(), $GAS_URL, $API_SECRET, $SYNC_LOCK_FILE, 15, 12);
        }
        $url = build_gas_get_url($GAS_URL, $API_SECRET, array(
            'action' => 'GENERATE_LECTURER_PDF',
            'classSubjectId' => $classSubjectId,
            'pdfType' => $pdfType,
            'yearId' => $yearId
        ));
        $raw = request_gas($url, 'GET', null, 45);
        echo $raw !== null ? $raw : json_encode(array('success' => false, 'message' => 'Gagal menghubungi server PDF.'));
        exit;
    }

    // 8. GENERATE_EXAM_PDF (Naskah Soal Ujian — DILARANG KERAS untuk Mahasiswa!)
    if ($action === 'GENERATE_EXAM_PDF') {
        if ($actor['role'] === 'STUDENT') {
            http_response_code(403);
            echo json_encode(array('success' => false, 'message' => 'Akses ditolak.'), JSON_UNESCAPED_UNICODE);
            exit;
        }
        $paperId = isset($_GET['paperId']) ? trim($_GET['paperId']) : '';
        $templateId = isset($_GET['templateId']) ? trim($_GET['templateId']) : '';
        $remidiList = isset($auth['dataset']['remidi_records']) ? $auth['dataset']['remidi_records'] : array();
        $targetPaperRow = null;
        foreach ($remidiList as $rr) {
            if (trim((string)(isset($rr['id']) ? $rr['id'] : '')) === $paperId) {
                $targetPaperRow = $rr;
                break;
            }
        }
        if (!$targetPaperRow) {
            http_response_code(404);
            echo json_encode(array('success' => false, 'message' => 'Naskah soal tidak ditemukan.'));
            exit;
        }
        $csId = trim((string)(isset($targetPaperRow['classSubjectId']) ? $targetPaperRow['classSubjectId'] : ''));
        $classId = trim((string)(isset($targetPaperRow['classId']) ? $targetPaperRow['classId'] : ''));
        $allowed = false;
        if (role_is_super_admin($actor['role'])) {
            $allowed = true;
        } elseif (role_is_admin_soal_putra($actor['role']) || role_is_admin_soal_putri($actor['role']) || role_is_admin_putri($actor['role'])) {
            $expectedGender = (role_is_admin_soal_putri($actor['role']) || role_is_admin_putri($actor['role'])) ? 'FEMALE' : 'MALE';
            foreach ($auth['dataset']['classes'] as $c) {
                if (trim((string)$c['id']) === $classId) {
                    $allowed = (strtoupper(trim((string)$c['gender'])) === $expectedGender);
                    break;
                }
            }
        } elseif ($actor['role'] === 'LECTURER') {
            $paperSem = intval($targetPaperRow['semester'] ?? 1);
            if (!empty($targetPaperRow['notes'])) {
                $parsedPaper = @json_decode((string)$targetPaperRow['notes'], true);
                if (is_array($parsedPaper) && isset($parsedPaper['semester'])) {
                    $paperSem = intval($parsedPaper['semester']);
                }
            }
            $actorLow = strtolower($actor['id']);
            foreach ($auth['dataset']['class_subjects'] as $cs) {
                if (trim((string)$cs['id']) === $csId) {
                    $lec1 = strtolower(trim((string)($cs['lecturerId'] ?? '')));
                    $lec2 = strtolower(trim((string)($cs['lecturerIdSem2'] ?? '')));
                    $effLec = ($paperSem === 2 && $lec2 !== '') ? $lec2 : $lec1;
                    if ($effLec === $actorLow) {
                        $allowed = true;
                    }
                    break;
                }
            }
        }
        if (!$allowed) {
            http_response_code(403);
            echo json_encode(array('success' => false, 'message' => 'Akses ditolak untuk naskah soal ini.'), JSON_UNESCAPED_UNICODE);
            exit;
        }
        if ($USE_MYSQL) {
            siakad_mysql_process_sync_queue(get_mysql_pdo(), $GAS_URL, $API_SECRET, $SYNC_LOCK_FILE, 15, 12);
        }
        $url = build_gas_get_url($GAS_URL, $API_SECRET, array(
            'action' => 'GENERATE_EXAM_PDF',
            'paperId' => $paperId,
            'templateId' => $templateId
        ));
        $raw = request_gas($url, 'GET', null, 45);
        echo $raw !== null ? $raw : json_encode(array('success' => false, 'message' => 'Gagal membuat PDF soal.'));
        exit;
    }

    http_response_code(400);
    echo json_encode(array('success' => false, 'message' => 'Aksi GET tidak dikenali.'));
    exit;
}

// ============================================================================
// 7. HANDLE POST REQUESTS (CSRF CHECK + AUTH + RBAC + LAYER 2 FORWARDING)
// ============================================================================
if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    // Proteksi CSRF: wajib header X-Requested-With + validasi Origin jika ada
    $xrw = isset($_SERVER['HTTP_X_REQUESTED_WITH']) ? trim($_SERVER['HTTP_X_REQUESTED_WITH']) : '';
    if ($xrw === '') {
        http_response_code(403);
        echo json_encode(array('success' => false, 'code' => 'CSRF_HEADER_MISSING', 'message' => 'Permintaan ditolak (header keamanan tidak lengkap).'), JSON_UNESCAPED_UNICODE);
        exit;
    }

    $rawBody = file_get_contents('php://input');
    $body = @json_decode($rawBody, true);
    if (!is_array($body) || empty($body['action'])) {
        http_response_code(400);
        echo json_encode(array('success' => false, 'message' => 'Format permintaan tidak valid.'));
        exit;
    }

    $action = trim((string)$body['action']);
    $payload = isset($body['payload']) ? $body['payload'] : null;

    // Blokir permanen aksi berbahaya dari versi lama
    if ($action === 'CPANEL_CACHE_UPDATE') {
        http_response_code(403);
        echo json_encode(array('success' => false, 'message' => 'Aksi tidak diizinkan.'));
        exit;
    }

    // ------------------------------------------------------------------------
    // A. LOGIN (Publik dengan Rate Limit IP & Akun + Verifikasi bcrypt)
    // ------------------------------------------------------------------------
    if ($action === 'LOGIN') {
        $loginId = is_array($payload) && isset($payload['id']) ? trim((string)$payload['id']) : '';
        $loginPass = is_array($payload) && isset($payload['password']) ? (string)$payload['password'] : '';
        if ($loginId === '' || $loginPass === '') {
            http_response_code(400);
            echo json_encode(array('success' => false, 'message' => 'يرجى إدخال الرقم وكلمة المرور.'), JSON_UNESCAPED_UNICODE);
            exit;
        }

        $clientIp = get_client_ip();
        $ipBucket = 'login_ip_' . $clientIp;
        $acctBucket = 'login_acct_' . strtolower($loginId);

        $ipCheck = check_rate_limit($RATE_LIMIT_DIR, $ipBucket, 15, 900);
        if (!$ipCheck['allowed']) {
            http_response_code(429);
            echo json_encode(array(
                'success' => false,
                'code' => 'RATE_LIMITED',
                'retryAfter' => $ipCheck['retryAfter'],
                'message' => 'تم تجاوز عدد محاولات الدخول المسموح بها. يرجى المحاولة بعد ' . ceil($ipCheck['retryAfter'] / 60) . ' دقيقة.'
            ), JSON_UNESCAPED_UNICODE);
            exit;
        }
        $acctCheck = check_rate_limit($RATE_LIMIT_DIR, $acctBucket, 8, 900);
        if (!$acctCheck['allowed']) {
            http_response_code(429);
            echo json_encode(array(
                'success' => false,
                'code' => 'RATE_LIMITED',
                'retryAfter' => $acctCheck['retryAfter'],
                'message' => 'الحساب مقفل مؤقتاً بسبب محاولات دخول خاطئة متكررة. حاول بعد ' . ceil($acctCheck['retryAfter'] / 60) . ' دقيقة.'
            ), JSON_UNESCAPED_UNICODE);
            exit;
        }

        $rawUser = null;
        if ($USE_MYSQL) {
            $rawUser = siakad_mysql_find_user(get_mysql_pdo(), $loginId);
        } else {
            $bundle = get_dataset_for_internal_use($GAS_URL, $API_SECRET, $CACHE_FILE, $CACHE_MAX_AGE_SECONDS, false, true);
            if (!$bundle || !isset($bundle['data'])) {
                http_response_code(502);
                echo json_encode(array('success' => false, 'message' => 'تعذر الاتصال بخادم البيانات. يرجى المحاولة لاحقاً.'), JSON_UNESCAPED_UNICODE);
                exit;
            }

            $rawUser = find_raw_user_by_id($bundle['data'], $loginId);
            if (!$rawUser) {
                // Segarkan users sekali dari GAS jika akun baru saja ditambahkan
                fetch_and_cache_entity($GAS_URL, $API_SECRET, $CACHE_FILE, 'users');
                $bundle2 = get_dataset_for_internal_use($GAS_URL, $API_SECRET, $CACHE_FILE, $CACHE_MAX_AGE_SECONDS, false, true);
                if ($bundle2 && isset($bundle2['data'])) {
                    $rawUser = find_raw_user_by_id($bundle2['data'], $loginId);
                }
            }
        }

        $passwordMatched = false;
        if ($rawUser) {
            $storedPass = isset($rawUser['password']) ? trim((string)$rawUser['password']) : '';
            if (is_bcrypt_or_argon_hash($storedPass)) {
                $passwordMatched = password_verify(trim($loginPass), $storedPass);
            } else {
                // Akun lama (plaintext) — tetap dicocokkan agar bisa login, lalu DIPAKSA ganti password!
                $passwordMatched = ($storedPass !== '' && hash_equals($storedPass, trim($loginPass)));
            }
        }

        if (!$rawUser || !$passwordMatched) {
            record_rate_limit_failure($RATE_LIMIT_DIR, $ipBucket, 900);
            record_rate_limit_failure($RATE_LIMIT_DIR, $acctBucket, 900);
            http_response_code(401);
            echo json_encode(array(
                'success' => false,
                'message' => 'بيانات الدخول غير صحيحة. يرجى التأكد من الرقم أو كلمة المرور.'
            ), JSON_UNESCAPED_UNICODE);
            exit;
        }

        $status = strtoupper(trim((string)(isset($rawUser['status']) ? $rawUser['status'] : 'ACTIVE')));
        if ($status !== 'ACTIVE') {
            http_response_code(403);
            echo json_encode(array(
                'success' => false,
                'message' => 'هذا الحساب غير نشط حالياً. يرجى مراجعة إدارة الجامعة.'
            ), JSON_UNESCAPED_UNICODE);
            exit;
        }

        clear_rate_limit($RATE_LIMIT_DIR, $acctBucket);
        $token = create_session_token($rawUser, $SESSION_SECRET, $SESSION_TTL_SECONDS);
        set_session_cookie($token, $SESSION_TTL_SECONDS);

        echo json_encode(array(
            'success' => true,
            'user' => sanitize_user_record($rawUser)
        ), JSON_UNESCAPED_UNICODE);
        exit;
    }

    // ------------------------------------------------------------------------
    // B. LOGOUT
    // ------------------------------------------------------------------------
    if ($action === 'LOGOUT') {
        clear_session_cookie();
        echo json_encode(array('success' => true));
        exit;
    }

    // ------------------------------------------------------------------------
    // C. CHANGE_PASSWORD (Diizinkan saat mustChangePassword=true; Hash bcrypt di PHP!)
    // ------------------------------------------------------------------------
    if ($action === 'CHANGE_PASSWORD') {
        $auth = require_authenticated_actor($GAS_URL, $API_SECRET, $CACHE_FILE, $CACHE_MAX_AGE_SECONDS, $SESSION_SECRET, true);
        $actor = $auth['actor'];
        $targetId = is_array($payload) && isset($payload['id']) ? trim((string)$payload['id']) : $actor['id'];
        $newPassword = is_array($payload) && isset($payload['newPassword'])
            ? (string)$payload['newPassword']
            : (is_array($payload) && isset($payload['password']) ? (string)$payload['password'] : '');
        $currentPassword = is_array($payload) && isset($payload['currentPassword']) ? (string)$payload['currentPassword'] : '';

        $isSelf = (strtolower($targetId) === strtolower($actor['id']));
        if (!$isSelf) {
            // Reset password milik pengguna lain HANYA boleh oleh ADMIN atau ADMIN_PUTRI (sesuai gender)
            if (!empty($actor['mustChangePassword'])) {
                http_response_code(403);
                echo json_encode(array('success' => false, 'code' => 'PASSWORD_CHANGE_REQUIRED', 'message' => 'Ganti sandi Anda sendiri terlebih dahulu.'));
                exit;
            }
            $targetRaw = find_raw_user_by_id($auth['dataset'], $targetId);
            if (!$targetRaw) {
                http_response_code(404);
                echo json_encode(array('success' => false, 'message' => 'Pengguna tidak ditemukan.'));
                exit;
            }
            $targetSan = sanitize_user_record($targetRaw);
            $canReset = false;
            if (role_is_super_admin($actor['role'])) {
                $canReset = true;
            } elseif (role_is_admin_putri($actor['role'])) {
                $canReset = ($targetSan['role'] === 'STUDENT' && $targetSan['gender'] === 'FEMALE');
            }
            if (!$canReset) {
                http_response_code(403);
                echo json_encode(array('success' => false, 'message' => 'Tidak memiliki izin mereset sandi pengguna ini.'));
                exit;
            }
            $cleanNew = trim($newPassword);
            if (mb_strlen($cleanNew, 'UTF-8') < 8) {
                http_response_code(400);
                echo json_encode(array('success' => false, 'message' => 'كلمة المرور المؤقتة يجب أن تكون 8 خانات على الأقل.'), JSON_UNESCAPED_UNICODE);
                exit;
            }
            $hashed = password_hash($cleanNew, PASSWORD_DEFAULT);
            if ($USE_MYSQL) {
                try {
                    $myRes = siakad_mysql_apply_mutation(
                        get_mysql_pdo(),
                        'CHANGE_PASSWORD',
                        array(
                            'id' => $targetSan['id'],
                            'password' => $hashed,
                            'mustChangePassword' => true
                        ),
                        $actor
                    );
                    if (empty($myRes['success'])) {
                        http_response_code(500);
                        echo json_encode(array('success' => false, 'message' => 'Gagal menyimpan password baru ke MySQL.'));
                        exit;
                    }
                    echo json_encode(array('success' => true));
                    exit;
                } catch (Throwable $e) {
                    http_response_code(500);
                    echo json_encode(array('success' => false, 'message' => 'Gagal menyimpan password baru ke database.'));
                    exit;
                }
            }
            $gasPayload = array(
                'apiSecret' => $API_SECRET,
                '_actor' => $actor,
                'action' => 'CHANGE_PASSWORD',
                'payload' => array(
                    'id' => $targetSan['id'],
                    'password' => $hashed,
                    'mustChangePassword' => true
                )
            );
            $gasResRaw = request_gas($GAS_URL, 'POST', json_encode($gasPayload, JSON_UNESCAPED_UNICODE), 30);
            $gasRes = @json_decode((string)$gasResRaw, true);
            if (!is_array($gasRes) || empty($gasRes['success'])) {
                http_response_code(502);
                echo json_encode(array('success' => false, 'message' => 'Gagal menyimpan password baru ke Google Sheets.'));
                exit;
            }
            fetch_and_cache_entity($GAS_URL, $API_SECRET, $CACHE_FILE, 'users');
            echo json_encode(array('success' => true));
            exit;
        }

        // Self password change: wajib verifikasi currentPassword jika dikirim ATAU jika bukan forced reset (dan untuk forced reset tetap cek jika dikirim)
        $storedPass = isset($auth['rawUser']['password']) ? trim((string)$auth['rawUser']['password']) : '';
        if (empty($actor['mustChangePassword']) || $currentPassword !== '') {
            $currOk = is_bcrypt_or_argon_hash($storedPass)
                ? password_verify(trim($currentPassword), $storedPass)
                : ($storedPass !== '' && hash_equals($storedPass, trim($currentPassword)));
            if (!$currOk) {
                http_response_code(400);
                echo json_encode(array('success' => false, 'message' => 'كلمة المرور الحالية غير صحيحة.'), JSON_UNESCAPED_UNICODE);
                exit;
            }
        }

        $policyErr = validate_strong_password($newPassword, $actor['id'], $currentPassword !== '' ? $currentPassword : null);
        if ($policyErr !== null) {
            http_response_code(400);
            echo json_encode(array('success' => false, 'message' => $policyErr), JSON_UNESCAPED_UNICODE);
            exit;
        }

        // Pastikan sandi baru tidak sama dengan sandi lama (termasuk saat forced reset tanpa input currentPassword)
        $sameAsOld = is_bcrypt_or_argon_hash($storedPass)
            ? password_verify(trim($newPassword), $storedPass)
            : ($storedPass !== '' && hash_equals($storedPass, trim($newPassword)));
        if ($sameAsOld) {
            http_response_code(400);
            echo json_encode(array('success' => false, 'message' => 'يجب اختيار كلمة مرور جديدة تختلف عن كلمة المرور السابقة.'), JSON_UNESCAPED_UNICODE);
            exit;
        }

        $hashed = password_hash(trim($newPassword), PASSWORD_DEFAULT);
        if ($USE_MYSQL) {
            try {
                $myRes = siakad_mysql_apply_mutation(
                    get_mysql_pdo(),
                    'CHANGE_PASSWORD',
                    array(
                        'id' => $actor['id'],
                        'password' => $hashed,
                        'mustChangePassword' => false
                    ),
                    $actor
                );
                if (empty($myRes['success'])) {
                    http_response_code(500);
                    echo json_encode(array('success' => false, 'message' => 'فشل حفظ كلمة المرور الجديدة على الخادم.'), JSON_UNESCAPED_UNICODE);
                    exit;
                }
            } catch (Throwable $e) {
                http_response_code(500);
                echo json_encode(array('success' => false, 'message' => 'فشل حفظ كلمة المرور الجديدة على الخادم.'), JSON_UNESCAPED_UNICODE);
                exit;
            }
        } else {
            $gasPayload = array(
                'apiSecret' => $API_SECRET,
                '_actor' => $actor,
                'action' => 'CHANGE_PASSWORD',
                'payload' => array(
                    'id' => $actor['id'],
                    'password' => $hashed,
                    'mustChangePassword' => false
                )
            );
            $gasResRaw = request_gas($GAS_URL, 'POST', json_encode($gasPayload, JSON_UNESCAPED_UNICODE), 30);
            $gasRes = @json_decode((string)$gasResRaw, true);
            if (!is_array($gasRes) || empty($gasRes['success'])) {
                http_response_code(502);
                echo json_encode(array('success' => false, 'message' => 'فشل حفظ كلمة المرور الجديدة على الخادم.'), JSON_UNESCAPED_UNICODE);
                exit;
            }
            fetch_and_cache_entity($GAS_URL, $API_SECRET, $CACHE_FILE, 'users');
        }

        $updatedRawUser = $auth['rawUser'];
        $updatedRawUser['password'] = $hashed;
        $updatedRawUser['must_change_password'] = 'FALSE';
        $newToken = create_session_token($updatedRawUser, $SESSION_SECRET, $SESSION_TTL_SECONDS);
        set_session_cookie($newToken, $SESSION_TTL_SECONDS);

        echo json_encode(array(
            'success' => true,
            'user' => sanitize_user_record($updatedRawUser)
        ), JSON_UNESCAPED_UNICODE);
        exit;
    }

    // ------------------------------------------------------------------------
    // D. MUTASI DATA TERPROTEKSI (Wajib Login + Bebas mustChangePassword + RBAC)
    // ------------------------------------------------------------------------
    $auth = require_authenticated_actor($GAS_URL, $API_SECRET, $CACHE_FILE, $CACHE_MAX_AGE_SECONDS, $SESSION_SECRET, false);
    $actor = $auth['actor'];
    $dataset = $auth['dataset'];
    $role = $actor['role'];

    if ($role === 'STUDENT') {
        http_response_code(403);
        echo json_encode(array('success' => false, 'message' => 'Mahasiswa tidak memiliki hak ubah data.'), JSON_UNESCAPED_UNICODE);
        exit;
    }

    // Helper cepat peta class, class_subject, dan subject_student_lecturers
    $classMap = array();
    foreach ($dataset['classes'] as $c) {
        $classMap[trim((string)$c['id'])] = $c;
    }
    $csMap = array();
    foreach ($dataset['class_subjects'] as $cs) {
        $csMap[trim((string)$cs['id'])] = $cs;
    }
    $sslList = isset($dataset['subject_student_lecturers']) && is_array($dataset['subject_student_lecturers']) ? $dataset['subject_student_lecturers'] : array();
    $sslByCsEnr = array();
    $sslByCsStu = array();
    $sslByCs = array();
    foreach ($sslList as $ssl) {
        $csId = trim((string)($ssl['classSubjectId'] ?? ''));
        $enrId = trim((string)($ssl['enrollmentId'] ?? ''));
        $stuId = strtolower(trim((string)($ssl['studentId'] ?? '')));
        if ($csId === '') continue;
        if (!isset($sslByCs[$csId])) $sslByCs[$csId] = array();
        $sslByCs[$csId][] = $ssl;
        if ($enrId !== '') $sslByCsEnr[$csId . '|' . $enrId] = $ssl;
        if ($stuId !== '') $sslByCsStu[$csId . '|' . $stuId] = $ssl;
    }

    $actorIdLower = strtolower(trim((string)$actor['id']));

    $getEffectiveCsLecturerLower = function($csId, $semester = 1) use ($csMap) {
        $id = trim((string)$csId);
        if (!isset($csMap[$id])) return '';
        $lec1 = strtolower(trim((string)($csMap[$id]['lecturerId'] ?? '')));
        $lec2 = strtolower(trim((string)($csMap[$id]['lecturerIdSem2'] ?? '')));
        return (intval($semester) === 2 && $lec2 !== '') ? $lec2 : $lec1;
    };

    $canLecturerGradeStudent = function($csId, $enrId, $studentId, $semester) use ($sslByCsEnr, $sslByCsStu, $getEffectiveCsLecturerLower, $actorIdLower) {
        $cleanCs = trim((string)$csId);
        $cleanEnr = trim((string)$enrId);
        $cleanStu = strtolower(trim((string)$studentId));
        $ssl = null;
        if ($cleanEnr !== '' && isset($sslByCsEnr[$cleanCs . '|' . $cleanEnr])) {
            $ssl = $sslByCsEnr[$cleanCs . '|' . $cleanEnr];
        } elseif ($cleanStu !== '' && isset($sslByCsStu[$cleanCs . '|' . $cleanStu])) {
            $ssl = $sslByCsStu[$cleanCs . '|' . $cleanStu];
        }
        if ($ssl !== null) {
            $s1 = strtolower(trim((string)($ssl['lecturerId'] ?? '')));
            $s2 = strtolower(trim((string)($ssl['lecturerIdSem2'] ?? '')));
            $eff = (intval($semester) === 2 && $s2 !== '') ? $s2 : $s1;
            return $eff === $actorIdLower;
        }
        return $getEffectiveCsLecturerLower($cleanCs, $semester) === $actorIdLower;
    };

    $canLecturerAccessCsSemester = function($csId, $semester) use ($sslByCs, $getEffectiveCsLecturerLower, $actorIdLower) {
        $cleanCs = trim((string)$csId);
        if ($getEffectiveCsLecturerLower($cleanCs, $semester) === $actorIdLower) {
            return true;
        }
        if (isset($sslByCs[$cleanCs])) {
            foreach ($sslByCs[$cleanCs] as $ssl) {
                $s1 = strtolower(trim((string)($ssl['lecturerId'] ?? '')));
                $s2 = strtolower(trim((string)($ssl['lecturerIdSem2'] ?? '')));
                $eff = (intval($semester) === 2 && $s2 !== '') ? $s2 : $s1;
                if ($eff === $actorIdLower) return true;
            }
        }
        return false;
    };

    $getCsGender = function($csId) use ($csMap, $classMap) {
        $id = trim((string)$csId);
        if (!isset($csMap[$id])) return '';
        $cid = trim((string)$csMap[$id]['classId']);
        if (!isset($classMap[$cid])) return '';
        return strtoupper(trim((string)$classMap[$cid]['gender'])) === 'FEMALE' ? 'FEMALE' : 'MALE';
    };

    $entityToRefresh = null;

    switch ($action) {
        case 'SAVE_GRADES':
            if (!is_array($payload)) {
                http_response_code(400);
                echo json_encode(array('success' => false, 'message' => 'Payload nilai tidak valid.'));
                exit;
            }
            if (role_is_admin_soal_putra($role) || role_is_admin_soal_putri($role)) {
                http_response_code(403);
                echo json_encode(array('success' => false, 'message' => 'Admin soal tidak diizinkan mengubah nilai.'));
                exit;
            }
            $existingGradesMap = array();
            if ($role === 'LECTURER' && isset($dataset['grades']) && is_array($dataset['grades'])) {
                foreach ($dataset['grades'] as $eg) {
                    $k = trim((string)($eg['enrollmentId'] ?? '')) . '|' . trim((string)($eg['classSubjectId'] ?? ''));
                    $existingGradesMap[$k] = $eg;
                }
            }
            $sanitizedGrades = array();
            foreach ($payload as $g) {
                if (!is_array($g)) continue;
                $csId = isset($g['classSubjectId']) ? trim((string)$g['classSubjectId']) : '';
                $enrId = isset($g['enrollmentId']) ? trim((string)$g['enrollmentId']) : '';
                if ($role === 'LECTURER') {
                    $canS1 = $canLecturerGradeStudent($csId, $enrId, '', 1);
                    $canS2 = $canLecturerGradeStudent($csId, $enrId, '', 2);
                    if (!$canS1 && !$canS2) {
                        http_response_code(403);
                        echo json_encode(array('success' => false, 'message' => 'Anda hanya boleh mengisi nilai mahasiswa pada mata kuliah yang Anda ampu.'));
                        exit;
                    }
                    // Lindungi nilai semester yang bukan milik dosen ini agar dosen Sem 1 & Sem 2 tidak saling menimpa
                    $ex = isset($existingGradesMap[$enrId . '|' . $csId]) ? $existingGradesMap[$enrId . '|' . $csId] : null;
                    if (!$canS1) {
                        $g['sem1_uts'] = $ex && is_numeric($ex['sem1_uts'] ?? null) ? (float)$ex['sem1_uts'] : 0;
                        $g['sem1_uas'] = $ex && is_numeric($ex['sem1_uas'] ?? null) ? (float)$ex['sem1_uas'] : 0;
                        $g['sem1_input_type'] = $ex && !empty($ex['sem1_input_type']) ? (string)$ex['sem1_input_type'] : 'COMPONENT';
                        $g['sem1_submitted'] = $ex ? !empty($ex['sem1_submitted']) : false;
                    }
                    if (!$canS2) {
                        $g['sem2_uts'] = $ex && is_numeric($ex['sem2_uts'] ?? null) ? (float)$ex['sem2_uts'] : 0;
                        $g['sem2_uas'] = $ex && is_numeric($ex['sem2_uas'] ?? null) ? (float)$ex['sem2_uas'] : 0;
                        $g['sem2_input_type'] = $ex && !empty($ex['sem2_input_type']) ? (string)$ex['sem2_input_type'] : 'COMPONENT';
                        $g['sem2_submitted'] = $ex ? !empty($ex['sem2_submitted']) : false;
                    }
                }
                if (role_is_admin_putri($role) && $getCsGender($csId) !== 'FEMALE') {
                    http_response_code(403);
                    echo json_encode(array('success' => false, 'message' => 'Admin Putri hanya boleh mengelola nilai kelas Putri.'));
                    exit;
                }
                $sanitizedGrades[] = $g;
            }
            $payload = $sanitizedGrades;
            $entityToRefresh = 'grades';
            break;

        case 'UPDATE_STATUS':
        case 'BULK_UPDATE_STATUS':
            if (!role_is_any_grade_admin($role)) {
                http_response_code(403);
                echo json_encode(array('success' => false, 'message' => 'Hanya Admin yang dapat mengubah status nilai.'));
                exit;
            }
            if (role_is_admin_putri($role)) {
                $ids = $action === 'UPDATE_STATUS'
                    ? array(isset($payload['id']) ? trim((string)$payload['id']) : '')
                    : (isset($payload['ids']) && is_array($payload['ids']) ? $payload['ids'] : array());
                foreach ($ids as $csId) {
                    if ($getCsGender($csId) !== 'FEMALE') {
                        http_response_code(403);
                        echo json_encode(array('success' => false, 'message' => 'Admin Putri hanya boleh mengubah status kelas Putri.'));
                        exit;
                    }
                }
            }
            $entityToRefresh = 'class_subjects';
            break;

        case 'UPDATE_CLASS_SUBJECT':
            if (!role_is_any_grade_admin($role) || !is_array($payload)) {
                http_response_code(403);
                echo json_encode(array('success' => false, 'message' => 'Hanya Admin yang dapat mengubah pengampu mata kuliah.'));
                exit;
            }
            $targetCsId = trim((string)($payload['id'] ?? ''));
            if ($targetCsId === '' || !isset($csMap[$targetCsId])) {
                http_response_code(404);
                echo json_encode(array('success' => false, 'message' => 'Mata kuliah kelas tidak ditemukan.'));
                exit;
            }
            if (role_is_admin_putri($role) && $getCsGender($targetCsId) !== 'FEMALE') {
                http_response_code(403);
                echo json_encode(array('success' => false, 'message' => 'Admin Putri hanya boleh mengubah pengampu kelas Putri.'));
                exit;
            }
            $entityToRefresh = 'class_subjects';
            break;

        case 'SAVE_SUBJECT_STUDENT_LECTURERS':
            if (!role_is_any_grade_admin($role) || !is_array($payload)) {
                http_response_code(403);
                echo json_encode(array('success' => false, 'message' => 'Hanya Admin yang dapat mengatur pembagian kelompok pengampu.'));
                exit;
            }
            $csIdsCheck = isset($payload['classSubjectIds']) && is_array($payload['classSubjectIds']) ? $payload['classSubjectIds'] : array();
            $assignCheck = isset($payload['assignments']) && is_array($payload['assignments']) ? $payload['assignments'] : array();
            if (role_is_admin_putri($role)) {
                foreach ($csIdsCheck as $cid) {
                    if ($getCsGender($cid) !== 'FEMALE') {
                        http_response_code(403);
                        echo json_encode(array('success' => false, 'message' => 'Admin Putri hanya boleh mengatur kelompok untuk kelas Putri.'));
                        exit;
                    }
                }
                foreach ($assignCheck as $a) {
                    $aCsId = is_array($a) ? trim((string)($a['classSubjectId'] ?? '')) : '';
                    if ($aCsId !== '' && $getCsGender($aCsId) !== 'FEMALE') {
                        http_response_code(403);
                        echo json_encode(array('success' => false, 'message' => 'Admin Putri hanya boleh mengatur kelompok untuk kelas Putri.'));
                        exit;
                    }
                }
            }
            $entityToRefresh = 'subject_student_lecturers';
            break;

        case 'UPDATE_YEAR_STATUS':
        case 'UPDATE_MASTER_SUBJECT':
        case 'SAVE_REMIDI_SETTINGS':
        case 'SYNC_RECAP_SHEET':
            if (!role_is_any_grade_admin($role)) {
                http_response_code(403);
                echo json_encode(array('success' => false, 'message' => 'Hanya Admin yang memiliki akses ini.'));
                exit;
            }
            if ($action === 'UPDATE_YEAR_STATUS') $entityToRefresh = 'academic_years';
            if ($action === 'UPDATE_MASTER_SUBJECT') $entityToRefresh = 'master_subjects';
            if ($action === 'SAVE_REMIDI_SETTINGS') $entityToRefresh = 'remidi_settings';
            break;

        case 'SAVE_ADMIN_WHATSAPP':
            if (!role_is_super_admin($role) && !role_is_admin_putri($role)) {
                http_response_code(403);
                echo json_encode(array('success' => false, 'message' => 'Hanya Admin yang dapat mengubah nomor WhatsApp.'));
                exit;
            }
            $entityToRefresh = 'admin_whatsapp';
            break;

        case 'UPDATE_USER':
            if (!role_is_any_grade_admin($role)) {
                http_response_code(403);
                echo json_encode(array('success' => false, 'message' => 'Hanya Admin yang dapat mengubah data pengguna.'));
                exit;
            }
            $targetRaw = find_raw_user_by_id($dataset, isset($payload['id']) ? $payload['id'] : '');
            if ($targetRaw && role_is_admin_putri($role)) {
                $tSan = sanitize_user_record($targetRaw);
                $newRole = isset($payload['role']) ? strtoupper(trim((string)$payload['role'])) : $tSan['role'];
                if ($tSan['role'] === 'ADMIN' || $newRole === 'ADMIN' || ($tSan['role'] === 'STUDENT' && $tSan['gender'] !== 'FEMALE')) {
                    http_response_code(403);
                    echo json_encode(array('success' => false, 'message' => 'Admin Putri tidak diizinkan mengubah akun ini.'));
                    exit;
                }
            }
            $entityToRefresh = 'users';
            break;

        case 'BULK_CREATE_USERS':
            if (!role_is_any_grade_admin($role) || !is_array($payload)) {
                http_response_code(403);
                echo json_encode(array('success' => false, 'message' => 'Akses ditolak.'));
                exit;
            }
            // Hash semua password awal di PHP & tandai must_change_password = TRUE
            $hashedUsers = array();
            foreach ($payload as $u) {
                $uRole = strtoupper(trim((string)(isset($u['role']) ? $u['role'] : 'STUDENT')));
                $uGender = strtoupper(trim((string)(isset($u['gender']) ? $u['gender'] : 'MALE')));
                if (role_is_admin_putri($role) && ($uRole === 'ADMIN' || ($uRole === 'STUDENT' && $uGender !== 'FEMALE'))) {
                    http_response_code(403);
                    echo json_encode(array('success' => false, 'message' => 'Admin Putri tidak diizinkan membuat akun di luar wewenangnya.'));
                    exit;
                }
                $rawInitPass = isset($u['password']) && trim((string)$u['password']) !== ''
                    ? trim((string)$u['password'])
                    : trim((string)(isset($u['id']) ? $u['id'] : '123456'));
                $u['password'] = is_bcrypt_or_argon_hash($rawInitPass) ? $rawInitPass : password_hash($rawInitPass, PASSWORD_DEFAULT);
                $u['must_change_password'] = 'TRUE';
                $hashedUsers[] = $u;
            }
            $payload = $hashedUsers;
            $entityToRefresh = 'users';
            break;

        case 'CREATE_GENERIC':
        case 'DELETE_GENERIC':
            if (!role_is_any_grade_admin($role) || !is_array($payload) || empty($payload['sheet'])) {
                http_response_code(403);
                echo json_encode(array('success' => false, 'message' => 'Hanya Admin yang dapat melakukan aksi ini.'));
                exit;
            }
            $allowedSheets = array('users', 'academic_years', 'master_subjects', 'classes', 'class_subjects', 'student_enrollments', 'grade_edit_requests');
            $sheetName = trim((string)$payload['sheet']);
            if (!in_array($sheetName, $allowedSheets, true)) {
                http_response_code(400);
                echo json_encode(array('success' => false, 'message' => 'Sheet target tidak diizinkan.'));
                exit;
            }
            if ($action === 'CREATE_GENERIC' && $sheetName === 'users' && isset($payload['data']) && is_array($payload['data'])) {
                $sanRows = array();
                foreach ($payload['data'] as $u) {
                    $uRole = strtoupper(trim((string)(isset($u['role']) ? $u['role'] : 'STUDENT')));
                    $uGender = strtoupper(trim((string)(isset($u['gender']) ? $u['gender'] : 'MALE')));
                    if (role_is_admin_putri($role) && ($uRole === 'ADMIN' || ($uRole === 'STUDENT' && $uGender !== 'FEMALE'))) {
                        http_response_code(403);
                        echo json_encode(array('success' => false, 'message' => 'Admin Putri tidak diizinkan menambah akun ini.'));
                        exit;
                    }
                    $rawInitPass = isset($u['password']) && trim((string)$u['password']) !== ''
                        ? trim((string)$u['password'])
                        : trim((string)(isset($u['id']) ? $u['id'] : '123456'));
                    $u['password'] = is_bcrypt_or_argon_hash($rawInitPass) ? $rawInitPass : password_hash($rawInitPass, PASSWORD_DEFAULT);
                    $u['must_change_password'] = 'TRUE';
                    $sanRows[] = $u;
                }
                $payload['data'] = $sanRows;
            }
            if ($action === 'DELETE_GENERIC' && $sheetName === 'users' && role_is_admin_putri($role)) {
                $targetRaw = find_raw_user_by_id($dataset, isset($payload['id']) ? $payload['id'] : '');
                if ($targetRaw) {
                    $tSan = sanitize_user_record($targetRaw);
                    if ($tSan['role'] === 'ADMIN' || ($tSan['role'] === 'STUDENT' && $tSan['gender'] !== 'FEMALE')) {
                        http_response_code(403);
                        echo json_encode(array('success' => false, 'message' => 'Admin Putri tidak diizinkan menghapus akun ini.'));
                        exit;
                    }
                }
            }
            $entityToRefresh = $sheetName;
            break;

        case 'SUBMIT_EDIT_REQUEST':
            if ($role !== 'LECTURER' && !role_is_any_grade_admin($role)) {
                http_response_code(403);
                echo json_encode(array('success' => false, 'message' => 'Akses ditolak.'));
                exit;
            }
            $csId = is_array($payload) && isset($payload['classSubjectId']) ? trim((string)$payload['classSubjectId']) : '';
            $reqSem = is_array($payload) && isset($payload['semester']) ? intval($payload['semester']) : 1;
            if ($role === 'LECTURER') {
                if (!$canLecturerAccessCsSemester($csId, $reqSem)) {
                    http_response_code(403);
                    echo json_encode(array('success' => false, 'message' => 'Anda hanya boleh mengajukan izin edit untuk mata kuliah yang Anda ampu pada semester ini.'));
                    exit;
                }
                $payload['lecturerId'] = $actor['id'];
                $payload['status'] = 'PENDING';
            }
            $entityToRefresh = 'grade_edit_requests';
            break;

        case 'RESPOND_EDIT_REQUEST':
            if (!role_is_any_grade_admin($role)) {
                http_response_code(403);
                echo json_encode(array('success' => false, 'message' => 'Hanya Admin yang dapat menyetujui permohonan edit.'));
                exit;
            }
            $entityToRefresh = 'grade_edit_requests';
            break;

        case 'SAVE_REMIDI_RECORDS':
            if (!is_array($payload)) {
                http_response_code(400);
                echo json_encode(array('success' => false, 'message' => 'Payload tidak valid.'));
                exit;
            }
            // Peta record eksisting untuk penegakan kunci soal di server
            $existingRemidiMap = array();
            $examSettingsByYear = array();
            foreach ($dataset['remidi_records'] as $er) {
                $erId = trim((string)(isset($er['id']) ? $er['id'] : ''));
                if ($erId !== '') {
                    $existingRemidiMap[$erId] = $er;
                    if (strpos($erId, 'EXAMSETTINGS_') === 0 && !empty($er['notes'])) {
                        $parsedSet = @json_decode((string)$er['notes'], true);
                        if (is_array($parsedSet) && !empty($parsedSet['academicYearId'])) {
                            $examSettingsByYear[trim((string)$parsedSet['academicYearId'])] = $parsedSet;
                        }
                    }
                }
            }
            $sanitizedRecords = array();
            foreach ($payload as $rec) {
                $rid = trim((string)(isset($rec['id']) ? $rec['id'] : ''));
                if ($rid === '' || $rid === 'ADMIN_WA_SETTINGS_GLOBAL') {
                    http_response_code(403);
                    echo json_encode(array('success' => false, 'message' => 'ID record tidak diizinkan.'));
                    exit;
                }
                if (strpos($rid, 'EXAMSETTINGS_') === 0) {
                    if (!role_is_any_exam_admin($role) && !role_is_admin_putri($role)) {
                        http_response_code(403);
                        echo json_encode(array('success' => false, 'message' => 'Hanya Admin / Admin Soal yang dapat mengubah pengaturan periode ujian.'));
                        exit;
                    }
                    $sanitizedRecords[] = $rec;
                    continue;
                }
                if (strpos($rid, 'EXAMPAPER_') === 0) {
                    $csId = trim((string)(isset($rec['classSubjectId']) ? $rec['classSubjectId'] : ''));
                    $csGender = $getCsGender($csId);
                    if (role_is_super_admin($role)) {
                        $sanitizedRecords[] = $rec;
                        continue;
                    }
                    if (role_is_admin_soal_putra($role)) {
                        if ($csGender !== 'MALE') {
                            http_response_code(403);
                            echo json_encode(array('success' => false, 'message' => 'Admin Soal Putra hanya mengelola soal kelas Putra.'));
                            exit;
                        }
                        $sanitizedRecords[] = $rec;
                        continue;
                    }
                    if (role_is_admin_soal_putri($role) || role_is_admin_putri($role)) {
                        if ($csGender !== 'FEMALE') {
                            http_response_code(403);
                            echo json_encode(array('success' => false, 'message' => 'Admin Putri / Admin Soal Putri hanya mengelola soal kelas Putri.'));
                            exit;
                        }
                        $sanitizedRecords[] = $rec;
                        continue;
                    }
                    if ($role === 'LECTURER') {
                        $incomingPaper = @json_decode((string)(isset($rec['notes']) ? $rec['notes'] : ''), true);
                        if (!is_array($incomingPaper)) {
                            http_response_code(400);
                            echo json_encode(array('success' => false, 'message' => 'Format data soal tidak valid.'));
                            exit;
                        }
                        $paperSem = isset($incomingPaper['semester']) ? intval($incomingPaper['semester']) : intval($rec['semester'] ?? 1);
                        if ($getEffectiveCsLecturerLower($csId, $paperSem) !== $actorIdLower) {
                            http_response_code(403);
                            echo json_encode(array('success' => false, 'message' => 'Anda hanya boleh mengelola naskah soal untuk mata kuliah yang Anda ampu (pengampu utama/koordinator semester ini).'));
                            exit;
                        }
                        $existingRow = isset($existingRemidiMap[$rid]) ? $existingRemidiMap[$rid] : null;
                        $existingPaper = ($existingRow && !empty($existingRow['notes'])) ? @json_decode((string)$existingRow['notes'], true) : null;
                        $existingStatus = is_array($existingPaper) && isset($existingPaper['status']) ? strtoupper((string)$existingPaper['status']) : 'DRAFT';
                        $incomingStatus = isset($incomingPaper['status']) ? strtoupper((string)$incomingPaper['status']) : 'DRAFT';

                        // Dosen TIDAK boleh menyetujui sendiri soalnya atau menandai sudah dicetak
                        if ($incomingStatus === 'APPROVED' && $existingStatus !== 'APPROVED') {
                            http_response_code(403);
                            echo json_encode(array('success' => false, 'message' => 'Dosen tidak dapat menyetujui naskah soal sendiri.'));
                            exit;
                        }
                        if (!empty($incomingPaper['isPrintedInEnvelope']) && empty($existingPaper['isPrintedInEnvelope'])) {
                            http_response_code(403);
                            echo json_encode(array('success' => false, 'message' => 'Hanya Admin Soal yang dapat menandai status cetak amplop.'));
                            exit;
                        }

                        // Penegakan kunci soal di server: jika sudah final (SUBMITTED/RESUBMITTED/APPROVED),
                        // dosen HANYA boleh mengirim permintaan buka kunci (editRequestStatus=PENDING) tanpa mengubah isi soal!
                        $isLockedForLecturer = in_array($existingStatus, array('SUBMITTED', 'RESUBMITTED', 'APPROVED'), true);
                        if ($isLockedForLecturer) {
                            $reqStatus = isset($incomingPaper['editRequestStatus']) ? strtoupper((string)$incomingPaper['editRequestStatus']) : '';
                            if ($reqStatus !== 'PENDING') {
                                http_response_code(403);
                                echo json_encode(array(
                                    'success' => false,
                                    'message' => 'الأسئلة مقفلة بعد الإرسال النهائي. يرجى تقديم طلب فتح التعديل إلى مسؤول الأسئلة أولاً.'
                                ), JSON_UNESCAPED_UNICODE);
                                exit;
                            }
                            // Pertahankan konten soal asli di server agar tidak bisa disusupi saat mengajukan unlock
                            $lockedClone = $existingPaper;
                            $lockedClone['editRequestStatus'] = 'PENDING';
                            $lockedClone['editRequestReason'] = isset($incomingPaper['editRequestReason']) ? trim((string)$incomingPaper['editRequestReason']) : '';
                            $lockedClone['editRequestAt'] = date('c');
                            $lockedClone['editRequestBy'] = $actor['name'];
                            $lockedClone['updatedAt'] = date('c');
                            $rec['notes'] = json_encode($lockedClone, JSON_UNESCAPED_UNICODE);
                        } else {
                            // Cek apakah periode pengumpulan soal sedang dibuka (kecuali status REVISION yang memang diminta revisi)
                            $yearId = trim((string)(isset($incomingPaper['academicYearId']) ? $incomingPaper['academicYearId'] : ''));
                            $period = strtoupper(trim((string)(isset($incomingPaper['period']) ? $incomingPaper['period'] : 'UAS_SEM1')));
                            if ($existingStatus !== 'REVISION' && isset($examSettingsByYear[$yearId])) {
                                $ys = $examSettingsByYear[$yearId];
                                $periodOpen = true;
                                if ($period === 'UAS_SEM1' && array_key_exists('isUasSem1Open', $ys)) $periodOpen = !empty($ys['isUasSem1Open']);
                                if ($period === 'UAS_SEM2' && array_key_exists('isUasSem2Open', $ys)) $periodOpen = !empty($ys['isUasSem2Open']);
                                if ($period === 'REMIDI_SEM1' && array_key_exists('isRemidiSem1Open', $ys)) $periodOpen = !empty($ys['isRemidiSem1Open']);
                                if ($period === 'REMIDI_SEM2' && array_key_exists('isRemidiSem2Open', $ys)) $periodOpen = !empty($ys['isRemidiSem2Open']);
                                if (!$periodOpen) {
                                    http_response_code(403);
                                    echo json_encode(array(
                                        'success' => false,
                                        'message' => 'فترة رفع الأسئلة لهذا الاختبار مغلقة حالياً من قبل الإدارة.'
                                    ), JSON_UNESCAPED_UNICODE);
                                    exit;
                                }
                            }
                            // Pastikan dosen tidak bisa memalsukan persetujuan unlock atau flag isAdminDraft
                            $mutatedPaper = false;
                            if (!empty($incomingPaper['isAdminDraft'])) {
                                unset($incomingPaper['isAdminDraft']);
                                $mutatedPaper = true;
                            }
                            if (isset($incomingPaper['editRequestStatus']) && in_array(strtoupper((string)$incomingPaper['editRequestStatus']), array('APPROVED', 'REJECTED'), true)) {
                                if (!is_array($existingPaper) || (isset($existingPaper['editRequestStatus']) ? $existingPaper['editRequestStatus'] : '') !== $incomingPaper['editRequestStatus']) {
                                    $incomingPaper['editRequestStatus'] = is_array($existingPaper) && isset($existingPaper['editRequestStatus']) ? $existingPaper['editRequestStatus'] : null;
                                    $mutatedPaper = true;
                                }
                            }
                            if ($mutatedPaper) {
                                $rec['notes'] = json_encode($incomingPaper, JSON_UNESCAPED_UNICODE);
                            }
                        }
                        $sanitizedRecords[] = $rec;
                        continue;
                    }
                    http_response_code(403);
                    echo json_encode(array('success' => false, 'message' => 'Akses ditolak.'));
                    exit;
                }

                // Record Remidi reguler (REM_*)
                $csId = trim((string)(isset($rec['classSubjectId']) ? $rec['classSubjectId'] : ''));
                $remSem = intval($rec['semester'] ?? 1);
                $remStuId = trim((string)(isset($rec['studentId']) ? $rec['studentId'] : ''));
                if (role_is_super_admin($role)) {
                    $sanitizedRecords[] = $rec;
                } elseif (role_is_admin_putri($role) && $getCsGender($csId) === 'FEMALE') {
                    $sanitizedRecords[] = $rec;
                } elseif ($role === 'LECTURER' && $canLecturerGradeStudent($csId, '', $remStuId, $remSem)) {
                    $sanitizedRecords[] = $rec;
                } else {
                    http_response_code(403);
                    echo json_encode(array('success' => false, 'message' => 'Anda tidak memiliki izin mengubah data remidi mahasiswa ini.'));
                    exit;
                }
            }
            $payload = $sanitizedRecords;
            $entityToRefresh = 'remidi_records';
            break;

        case 'SYNC_EXAM_SHEETS':
            if (!role_is_any_exam_admin($role) && !role_is_admin_putri($role) && $role !== 'LECTURER') {
                http_response_code(403);
                echo json_encode(array('success' => false, 'message' => 'Akses ditolak.'));
                exit;
            }
            break;

        default:
            http_response_code(400);
            echo json_encode(array('success' => false, 'message' => 'Aksi tidak dikenali: ' . $action));
            exit;
    }

    // Mode MySQL (Plan B): Simpan instan ke MySQL + masukkan antrean backup 1-arah ke Google Sheets
    if ($USE_MYSQL) {
        $pdo = get_mysql_pdo();
        if ($action === 'SYNC_RECAP_SHEET' || $action === 'SYNC_EXAM_SHEETS') {
            // Dorong dulu antrean tertunda ke Spreadsheet agar sheet rekap/soal selalu segar
            siakad_mysql_process_sync_queue($pdo, $GAS_URL, $API_SECRET, $SYNC_LOCK_FILE, 20, 15);
            $forwardEnvelope = array(
                'apiSecret' => $API_SECRET,
                '_actor' => $actor,
                'action' => $action,
                'payload' => $payload,
            );
            $rawResponse = request_gas($GAS_URL, 'POST', json_encode($forwardEnvelope, JSON_UNESCAPED_UNICODE), 30);
            if ($rawResponse === null) {
                http_response_code(502);
                echo json_encode(array('success' => false, 'message' => 'Gagal menghubungi Google Spreadsheet untuk sinkronisasi sheet.'), JSON_UNESCAPED_UNICODE);
                exit;
            }
            echo $rawResponse;
            exit;
        }

        try {
            $myRes = siakad_mysql_apply_mutation($pdo, $action, $payload, $actor);
            if (empty($myRes['success'])) {
                http_response_code(400);
            }
            echo json_encode($myRes, JSON_UNESCAPED_UNICODE);
            exit;
        } catch (Throwable $e) {
            http_response_code(500);
            echo json_encode(array('success' => false, 'message' => 'Gagal menyimpan perubahan ke database MySQL.'), JSON_UNESCAPED_UNICODE);
            exit;
        }
    }

    // Mode Google Sheets (Fallback): Kirim langsung ke GAS dengan API_SECRET & _actor terverifikasi
    $forwardEnvelope = array(
        'apiSecret' => $API_SECRET,
        '_actor' => $actor,
        'action' => $action,
        'payload' => $payload,
    );
    $rawResponse = request_gas($GAS_URL, 'POST', json_encode($forwardEnvelope, JSON_UNESCAPED_UNICODE), 30);

    if ($rawResponse === null) {
        http_response_code(502);
        echo json_encode(array('success' => false, 'message' => 'Gagal meneruskan penyimpanan ke Google Spreadsheet.'), JSON_UNESCAPED_UNICODE);
        exit;
    }

    $parsedResp = @json_decode($rawResponse, true);
    if (is_array($parsedResp) && !empty($parsedResp['success'])) {
        // Segarkan entitas terkait dari GAS resmi agar cache privat tetap konsisten & aman dari cache poisoning
        if ($entityToRefresh !== null) {
            fetch_and_cache_entity($GAS_URL, $API_SECRET, $CACHE_FILE, $entityToRefresh);
        } else {
            mark_cache_stale($CACHE_FILE);
        }
    }

    echo $rawResponse;
    exit;
}

http_response_code(405);
echo json_encode(array('success' => false, 'message' => 'Method tidak diizinkan.'));
