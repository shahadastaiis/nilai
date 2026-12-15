<?php
/**
 * SIAKAD جامعة الإمام الشافعي - Alat Uji Koneksi & Migrasi Awal (Spreadsheet -> MySQL)
 *
 * KEAMANAN:
 * - Hanya dapat dijalankan melalui PHP CLI atau POST HTTPS dengan DEPLOY_TOKEN valid.
 * - Dilengkapi rate-limit anti brute-force di direktori privat.
 * - Tidak pernah menampilkan password database, API_SECRET, atau DEPLOY_TOKEN.
 * - HAPUS file ini dari folder web setelah migrasi awal selesai dan terverifikasi!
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
$RATE_LIMIT_DIR = $PRIVATE_DIR . DIRECTORY_SEPARATOR . 'ratelimit';

function migrate_fetch_gas_all($gasUrl, $apiSecret) {
    $sep = strpos($gasUrl, '?') !== false ? '&' : '?';
    $url = $gasUrl . $sep . http_build_query(array(
        'action' => 'GET_ALL',
        'force' => '1',
        'apiSecret' => $apiSecret,
        '_t' => round(microtime(true) * 1000),
    ));

    if (function_exists('curl_init')) {
        $ch = curl_init($url);
        curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
        curl_setopt($ch, CURLOPT_FOLLOWLOCATION, true);
        curl_setopt($ch, CURLOPT_MAXREDIRS, 5);
        curl_setopt($ch, CURLOPT_TIMEOUT, 45);
        curl_setopt($ch, CURLOPT_CONNECTTIMEOUT, 15);
        curl_setopt($ch, CURLOPT_SSL_VERIFYPEER, true);
        curl_setopt($ch, CURLOPT_SSL_VERIFYHOST, 2);
        curl_setopt($ch, CURLOPT_HTTPHEADER, array('Accept: application/json'));
        $raw = curl_exec($ch);
        $code = intval(curl_getinfo($ch, CURLINFO_HTTP_CODE));
        curl_close($ch);
        if ($raw === false || $code < 200 || $code >= 400) {
            return null;
        }
    } else {
        $ctx = stream_context_create(array(
            'http' => array('method' => 'GET', 'timeout' => 45, 'follow_location' => 1),
            'ssl' => array('verify_peer' => true, 'verify_peer_name' => true),
        ));
        $raw = @file_get_contents($url, false, $ctx);
        if ($raw === false) return null;
    }

    $decoded = @json_decode($raw, true);
    if (!is_array($decoded) || !isset($decoded['users']) || !is_array($decoded['users'])) {
        return null;
    }
    return $decoded;
}

function migrate_execute($mode, $config, $gasUrl, $apiSecret) {
    $result = array(
        'ok' => false,
        'mode' => $mode,
        'steps' => array(),
        'counts' => array(),
        'error' => '',
    );

    try {
        $t0 = microtime(true);
        $pdo = siakad_mysql_connect($config);
        $verStmt = $pdo->query("SELECT VERSION() AS ver");
        $verRow = $verStmt->fetch(PDO::FETCH_ASSOC);
        $mysqlVer = $verRow ? (string)$verRow['ver'] : 'MySQL';
        $connMs = round((microtime(true) - $t0) * 1000, 1);
        $result['steps'][] = 'Koneksi MySQL berhasil (' . $mysqlVer . ', ' . $connMs . ' ms).';

        siakad_mysql_ensure_schema($pdo);
        $result['steps'][] = 'Struktur 13 tabel MySQL (utf8mb4) siap dan terverifikasi.';

        if ($mode === 'test') {
            $existingCounts = siakad_mysql_get_table_counts($pdo);
            foreach ($existingCounts as $tbl => $cnt) {
                $result['counts'][$tbl] = array('source' => '-', 'mysql' => $cnt);
            }
            $result['ok'] = true;
            return $result;
        }

        if ($gasUrl === '' || $apiSecret === '') {
            throw new RuntimeException('GAS_URL atau API_SECRET di config.php belum diisi.');
        }

        $t1 = microtime(true);
        $dataset = migrate_fetch_gas_all($gasUrl, $apiSecret);
        if ($dataset === null) {
            throw new RuntimeException('Gagal menarik data lengkap dari Google Spreadsheet (GET_ALL). Periksa GAS_URL dan API_SECRET.');
        }
        $fetchSec = round(microtime(true) - $t1, 2);
        $result['steps'][] = 'Berhasil mengambil seluruh data dari Google Spreadsheet dalam ' . $fetchSec . ' detik.';

        $t2 = microtime(true);
        $counts = siakad_mysql_replace_all_from_dataset($pdo, $dataset);
        $importMs = round((microtime(true) - $t2) * 1000, 1);
        $result['steps'][] = 'Seluruh data berhasil disalin ke MySQL dalam ' . $importMs . ' ms.';
        $result['counts'] = $counts;
        $result['ok'] = true;
        return $result;
    } catch (Throwable $e) {
        $safeMsg = $e->getMessage();
        $secretsToMask = array(
            isset($config['DB_PASS']) ? (string)$config['DB_PASS'] : '',
            (string)$apiSecret,
            isset($config['DEPLOY_TOKEN']) ? (string)$config['DEPLOY_TOKEN'] : '',
        );
        foreach ($secretsToMask as $sec) {
            if ($sec !== '' && strlen($sec) >= 4) {
                $safeMsg = str_replace($sec, '[REDACTED]', $safeMsg);
            }
        }
        $result['error'] = $safeMsg;
        return $result;
    }
}

// ============================================================================
// MODE 1: PHP CLI (Terminal cPanel)
// ============================================================================
if (PHP_SAPI === 'cli') {
    $arg = isset($argv[1]) ? trim((string)$argv[1]) : '--test';
    $mode = ($arg === '--migrate') ? 'migrate' : 'test';
    $res = migrate_execute($mode, $config, $GAS_URL, $API_SECRET);
    echo json_encode($res, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE) . PHP_EOL;
    exit($res['ok'] ? 0 : 1);
}

// ============================================================================
// MODE 2: HTTPS WEB (Dilindungi DEPLOY_TOKEN + Rate Limit + POST-Only)
// ============================================================================
header('X-Content-Type-Options: nosniff');
header('X-Frame-Options: DENY');
header('Referrer-Policy: no-referrer');
header("Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');

if ($DEPLOY_TOKEN === '' || strpos($DEPLOY_TOKEN, 'GANTI_DENGAN_') === 0) {
    http_response_code(503);
    header('Content-Type: text/plain; charset=utf-8');
    echo 'DEPLOY_TOKEN belum dikonfigurasi pada file privat server.';
    exit;
}

function migrate_rate_limit_file($rateDir) {
    if (!is_dir($rateDir)) {
        @mkdir($rateDir, 0750, true);
    }
    $ip = isset($_SERVER['REMOTE_ADDR']) ? (string)$_SERVER['REMOTE_ADDR'] : 'unknown';
    return $rateDir . DIRECTORY_SEPARATOR . 'migrate_' . hash('sha256', $ip) . '.json';
}

function migrate_check_rate_limit($rateDir) {
    $file = migrate_rate_limit_file($rateDir);
    if (!is_file($file)) return true;
    $data = @json_decode((string)@file_get_contents($file), true);
    if (!is_array($data)) return true;
    $now = time();
    $attempts = array_values(array_filter(
        isset($data['fails']) && is_array($data['fails']) ? $data['fails'] : array(),
        function ($ts) use ($now) { return ($now - intval($ts)) < 900; }
    ));
    return count($attempts) < 5;
}

function migrate_record_failure($rateDir) {
    $file = migrate_rate_limit_file($rateDir);
    $now = time();
    $fails = array();
    if (is_file($file)) {
        $data = @json_decode((string)@file_get_contents($file), true);
        if (is_array($data) && isset($data['fails']) && is_array($data['fails'])) {
            foreach ($data['fails'] as $ts) {
                if (($now - intval($ts)) < 900) $fails[] = intval($ts);
            }
        }
    }
    $fails[] = $now;
    @file_put_contents($file, json_encode(array('fails' => $fails)), LOCK_EX);
    @chmod($file, 0600);
}

$output = null;
$authError = '';

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $originHeader = isset($_SERVER['HTTP_ORIGIN']) ? trim((string)$_SERVER['HTTP_ORIGIN']) : '';
    $hostHeader = isset($_SERVER['HTTP_HOST']) ? strtolower(trim((string)$_SERVER['HTTP_HOST'])) : '';
    $originOk = true;
    if ($originHeader !== '') {
        $parsedHost = strtolower((string)parse_url($originHeader, PHP_URL_HOST));
        $allowedOrigins = isset($config['ALLOWED_ORIGINS']) && is_array($config['ALLOWED_ORIGINS']) ? $config['ALLOWED_ORIGINS'] : array();
        $hostWithoutPort = preg_replace('/:\d+$/', '', $hostHeader);
        $originOk = ($parsedHost !== '' && $parsedHost === $hostWithoutPort) || in_array($originHeader, $allowedOrigins, true);
    }

    if (!$originOk) {
        http_response_code(403);
        $authError = 'Permintaan lintas domain (Origin tidak cocok) ditolak.';
    } elseif (!migrate_check_rate_limit($RATE_LIMIT_DIR)) {
        http_response_code(429);
        $authError = 'Terlalu banyak percobaan token salah. Tunggu 15 menit lalu coba lagi.';
    } else {
        $headerToken = isset($_SERVER['HTTP_X_DEPLOY_TOKEN']) ? trim((string)$_SERVER['HTTP_X_DEPLOY_TOKEN']) : '';
        $postToken = isset($_POST['deploy_token']) ? trim((string)$_POST['deploy_token']) : '';
        $submitted = $headerToken !== '' ? $headerToken : $postToken;

        if ($submitted === '' || !hash_equals($DEPLOY_TOKEN, $submitted)) {
            migrate_record_failure($RATE_LIMIT_DIR);
            http_response_code(403);
            $authError = 'DEPLOY_TOKEN tidak cocok. Periksa kembali token di config.php Anda.';
        } else {
            $reqMode = isset($_POST['mode']) && $_POST['mode'] === 'migrate' ? 'migrate' : 'test';
            $output = migrate_execute($reqMode, $config, $GAS_URL, $API_SECRET);
            if ($headerToken !== '') {
                header('Content-Type: application/json; charset=utf-8');
                echo json_encode($output, JSON_UNESCAPED_UNICODE);
                exit;
            }
        }
    }
}

$esc = function ($s) {
    return htmlspecialchars((string)$s, ENT_QUOTES, 'UTF-8');
};
$dbConfigured = siakad_mysql_is_configured($config);
$driverNow = isset($config['STORAGE_DRIVER']) ? trim((string)$config['STORAGE_DRIVER']) : 'sheets';
header('Content-Type: text/html; charset=utf-8');
?>
<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Uji Koneksi & Migrasi MySQL</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #f8fafc; color: #0f172a; margin: 0; padding: 24px; }
    .card { max-width: 720px; margin: 0 auto; background: #fff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 24px; box-shadow: 0 1px 3px rgba(0,0,0,.05); }
    h1 { margin: 0 0 8px; font-size: 20px; color: #064e3b; }
    p { margin: 0 0 16px; color: #475569; font-size: 14px; line-height: 1.5; }
    label { display: block; font-size: 13px; font-weight: 700; margin-bottom: 6px; }
    input[type="password"] { width: 100%; box-sizing: border-box; padding: 10px 12px; border: 1px solid #cbd5e1; border-radius: 10px; font-size: 14px; margin-bottom: 14px; }
    .btns { display: flex; flex-wrap: wrap; gap: 10px; }
    button { padding: 10px 16px; border-radius: 10px; border: none; font-weight: 700; font-size: 14px; cursor: pointer; }
    .btn-test { background: #e2e8f0; color: #0f172a; }
    .btn-migrate { background: #064e3b; color: #fff; }
    .box { margin-top: 18px; padding: 14px; border-radius: 12px; font-size: 13px; }
    .ok { background: #ecfdf5; border: 1px solid #a7f3d0; color: #065f46; }
    .err { background: #fef2f2; border: 1px solid #fecaca; color: #991b1b; }
    .warn { background: #fffbeb; border: 1px solid #fde68a; color: #92400e; }
    table { width: 100%; border-collapse: collapse; margin-top: 12px; font-size: 13px; }
    th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid #e2e8f0; }
    th { background: #f1f5f9; }
    code { background: #f1f5f9; padding: 2px 6px; border-radius: 6px; font-size: 12px; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Uji Koneksi &amp; Migrasi Awal MySQL</h1>
    <p>
      Status konfigurasi MySQL di <code>config.php</code>:
      <strong><?php echo $dbConfigured ? 'Siap' : 'Belum lengkap'; ?></strong>
      &middot; Mode aktif situs saat ini: <code><?php echo $esc($driverNow); ?></code>
    </p>

    <?php if (!$dbConfigured): ?>
      <div class="box warn">
        Tambahkan <code>DB_HOST</code>, <code>DB_NAME</code>, <code>DB_USER</code>, dan <code>DB_PASS</code> di <code>/home/staiimam/siakad_private/config.php</code> terlebih dahulu.
      </div>
    <?php endif; ?>

    <form method="post" autocomplete="off">
      <label for="deploy_token">Masukkan DEPLOY_TOKEN (sama dengan di config.php):</label>
      <input type="password" id="deploy_token" name="deploy_token" required placeholder="Tempel DEPLOY_TOKEN Anda di sini..." />
      <div class="btns">
        <button type="submit" name="mode" value="test" class="btn-test">1. Tes Koneksi &amp; Buat Tabel MySQL</button>
        <button type="submit" name="mode" value="migrate" class="btn-migrate">2. Salin Semua Data Spreadsheet &rarr; MySQL</button>
      </div>
    </form>

    <?php if ($authError !== ''): ?>
      <div class="box err"><?php echo $esc($authError); ?></div>
    <?php endif; ?>

    <?php if (is_array($output)): ?>
      <?php if ($output['ok']): ?>
        <div class="box ok">
          <strong>Berhasil!</strong>
          <ul style="margin:8px 0 0;padding-left:18px;">
            <?php foreach ($output['steps'] as $st): ?>
              <li><?php echo $esc($st); ?></li>
            <?php endforeach; ?>
          </ul>
          <?php if ($output['mode'] === 'migrate'): ?>
            <p style="margin:10px 0 0;font-weight:700;">
              Data Spreadsheet sudah tersalin ke MySQL. Setelah semua selesai dan terverifikasi, hapus file <code>migrate-to-mysql.php</code> dari File Manager.
            </p>
          <?php endif; ?>
        </div>
      <?php else: ?>
        <div class="box err">
          <strong>Gagal:</strong> <?php echo $esc($output['error']); ?>
        </div>
      <?php endif; ?>

      <?php if (!empty($output['counts'])): ?>
        <table>
          <thead>
            <tr>
              <th>Tabel</th>
              <th>Jumlah di Spreadsheet</th>
              <th>Jumlah di MySQL</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            <?php foreach ($output['counts'] as $tbl => $info): ?>
              <?php
                $src = $info['source'];
                $my = $info['mysql'];
                $match = ($src === '-') ? 'Siap' : ($src === $my ? 'Cocok' : 'Perlu cek');
              ?>
              <tr>
                <td><code><?php echo $esc($tbl); ?></code></td>
                <td><?php echo $esc($src); ?></td>
                <td><strong><?php echo $esc($my); ?></strong></td>
                <td><?php echo $esc($match); ?></td>
              </tr>
            <?php endforeach; ?>
          </tbody>
        </table>
      <?php endif; ?>
    <?php endif; ?>
  </div>
</body>
</html>
