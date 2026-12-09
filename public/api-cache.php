<?php
/**
 * SIAKAD جامعة الإمام الشافعي - High-Speed cPanel Cache & Two-Way Sync Bridge (api-cache.php)
 *
 * Cara Kerja:
 * 1. Menyimpan salinan seluruh tabel Google Spreadsheet di server cPanel lokal (.siakad_cache_store.json)
 *    sehingga operasi baca (Login, Buka Dashboard, Pindah Menu) dilayani dalam ~0.02 detik dari cPanel.
 * 2. Setiap perubahan dari Website (Simpan Nilai, Edit Nilai, Tambah Data, Setujui Izin Edit)
 *    langsung memperbarui cache di cPanel sekaligus diteruskan ke Google Spreadsheet.
 * 3. Setiap perubahan manual di Google Spreadsheet otomatis terdeteksi melalui pengecekan METADATA / GET_ALL
 *    dan langsung memperbarui cache di cPanel (Sinkronisasi 2 Arah 100%).
 */

error_reporting(0);
ini_set('display_errors', '0');

header('Content-Type: application/json; charset=utf-8');
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: GET, POST, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type, Authorization, X-Requested-With');
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(200);
    echo json_encode(array('ok' => true));
    exit;
}

$GAS_URL = 'https://script.google.com/macros/s/AKfycbzbanW-yQWFxF3AD46vz77tY9gjQYIFxIzzY_a3n5wyFjdROsGjL0BvxmR9w5ab-LzX/exec';
$CACHE_FILE = __DIR__ . DIRECTORY_SEPARATOR . '.siakad_cache_store.json';
$CACHE_MAX_AGE_SECONDS = 12; // Segarkan dari Google Spreadsheet jika cache lebih tua dari 12 detik saat diminta

/**
 * HTTP Request Helper ke Google Apps Script (Mendukung Redirect 302 Google Script)
 */
function request_gas($url, $method = 'GET', $postBody = null, $timeoutSec = 25) {
    if (function_exists('curl_init')) {
        $ch = curl_init();
        curl_setopt($ch, CURLOPT_URL, $url);
        curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
        curl_setopt($ch, CURLOPT_FOLLOWLOCATION, true);
        curl_setopt($ch, CURLOPT_MAXREDIRS, 5);
        curl_setopt($ch, CURLOPT_TIMEOUT, $timeoutSec);
        curl_setopt($ch, CURLOPT_CONNECTTIMEOUT, 10);
        curl_setopt($ch, CURLOPT_SSL_VERIFYPEER, false);
        curl_setopt($ch, CURLOPT_SSL_VERIFYHOST, 0);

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
    }

    // Fallback menggunakan stream context jika cURL tidak aktif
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
            'verify_peer' => false,
            'verify_peer_name' => false
        )
    );
    if ($method === 'POST' && $postBody !== null) {
        $opts['http']['content'] = $postBody;
    }
    $ctx = stream_context_create($opts);
    $res = @file_get_contents($url, false, $ctx);
    return $res !== false ? $res : null;
}

/**
 * Membaca cache lokal di cPanel dengan aman (Shared Lock)
 */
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
    if (!is_array($decoded) || !isset($decoded['data'])) return null;
    return $decoded;
}

/**
 * Menulis cache lokal di cPanel dengan aman (Exclusive Lock)
 */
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
    return true;
}

/**
 * Tarik seluruh data segar dari Google Spreadsheet dan simpan ke cache cPanel
 */
function fetch_and_cache_all($gasUrl, $cacheFile) {
    $sep = strpos($gasUrl, '?') !== false ? '&' : '?';
    $targetUrl = $gasUrl . $sep . 'action=GET_ALL&force=1&_t=' . round(microtime(true) * 1000);
    $raw = request_gas($targetUrl, 'GET', null, 25);
    if (!$raw) return null;
    $decoded = @json_decode($raw, true);
    if (is_array($decoded) && isset($decoded['users'])) {
        write_local_cache($cacheFile, $decoded);
        return $decoded;
    }
    return null;
}

// ============================================================================
// HANDLE GET REQUESTS
// ============================================================================
if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    $action = isset($_GET['action']) ? trim($_GET['action']) : 'PING';
    $force = isset($_GET['force']) && ($_GET['force'] === '1' || $_GET['force'] === 'true');
    $fast = isset($_GET['fast']) && ($_GET['fast'] === '1' || $_GET['fast'] === 'true');

    // 1. Endpoint PING untuk deteksi cepat apakah cPanel PHP aktif
    if ($action === 'PING') {
        $cacheObj = read_local_cache($CACHE_FILE);
        echo json_encode(array(
            'ok' => true,
            'engine' => 'cpanel-cache',
            'hasCache' => $cacheObj !== null,
            'updatedAt' => $cacheObj ? $cacheObj['updatedAt'] : 0
        ));
        exit;
    }

    // 2. Endpoint GET_ALL (Instant 0.02s dari cPanel Cache jika tersedia)
    if ($action === 'GET_ALL') {
        $cacheObj = read_local_cache($CACHE_FILE);

        // Jika mode cepat (fast=1) atau cache masih segar dan tidak dipaksa force=1, langsung kirim dari cPanel!
        if ($cacheObj && isset($cacheObj['data'])) {
            $age = time() - (isset($cacheObj['updatedAt']) ? intval($cacheObj['updatedAt']) : 0);
            if ($fast || (!$force && $age <= $CACHE_MAX_AGE_SECONDS)) {
                $out = $cacheObj['data'];
                $out['_cached'] = true;
                $out['_cacheAge'] = $age;
                echo json_encode($out, JSON_UNESCAPED_UNICODE);
                exit;
            }
        }

        // Tarik data terbaru dari Google Spreadsheet dan perbarui cache cPanel
        $fresh = fetch_and_cache_all($GAS_URL, $CACHE_FILE);
        if ($fresh !== null) {
            $fresh['_cached'] = false;
            echo json_encode($fresh, JSON_UNESCAPED_UNICODE);
            exit;
        }

        // Fallback anti-gagal: jika Google Spreadsheet sedang lambat/sibuk, tetap sajikan cache cPanel terakhir
        if ($cacheObj && isset($cacheObj['data'])) {
            $out = $cacheObj['data'];
            $out['_cached'] = true;
            $out['_fallback'] = true;
            echo json_encode($out, JSON_UNESCAPED_UNICODE);
            exit;
        }

        http_response_code(502);
        echo json_encode(array('success' => false, 'message' => 'Gagal menghubungi Google Spreadsheet.'));
        exit;
    }

    // 3. Endpoint METADATA (Cek perubahan di Google Spreadsheet)
    if ($action === 'METADATA') {
        $sep = strpos($GAS_URL, '?') !== false ? '&' : '?';
        $targetUrl = $GAS_URL . $sep . 'action=METADATA&force=1&_t=' . round(microtime(true) * 1000);
        $raw = request_gas($targetUrl, 'GET', null, 15);
        if ($raw) {
            echo $raw;
            exit;
        }
        $cacheObj = read_local_cache($CACHE_FILE);
        if ($cacheObj && isset($cacheObj['data']['metadata'])) {
            echo json_encode(array('metadata' => $cacheObj['data']['metadata']), JSON_UNESCAPED_UNICODE);
            exit;
        }
        echo json_encode(array('metadata' => new stdClass()));
        exit;
    }

    // 4. Endpoint GET_ENTITY (Ambil 1 tabel spesifik & perbarui tabel tersebut di cache cPanel)
    if ($action === 'GET_ENTITY') {
        $entity = isset($_GET['entity']) ? trim($_GET['entity']) : '';
        if ($entity === '') {
            echo json_encode(array('success' => false, 'message' => 'Entity kosong'));
            exit;
        }

        if (!$force) {
            $cacheObj = read_local_cache($CACHE_FILE);
            if ($cacheObj && isset($cacheObj['data'][$entity])) {
                echo json_encode(array($entity => $cacheObj['data'][$entity]), JSON_UNESCAPED_UNICODE);
                exit;
            }
        }

        $sep = strpos($GAS_URL, '?') !== false ? '&' : '?';
        $targetUrl = $GAS_URL . $sep . 'action=GET_ENTITY&entity=' . urlencode($entity) . '&force=1&_t=' . round(microtime(true) * 1000);
        $raw = request_gas($targetUrl, 'GET', null, 20);
        if ($raw) {
            $decoded = @json_decode($raw, true);
            if (is_array($decoded) && isset($decoded[$entity])) {
                // Perbarui entitas tersebut di dalam cache cPanel
                $cacheObj = read_local_cache($CACHE_FILE);
                if ($cacheObj && isset($cacheObj['data'])) {
                    $cacheObj['data'][$entity] = $decoded[$entity];
                    if (!isset($cacheObj['data']['metadata']) || !is_array($cacheObj['data']['metadata'])) {
                        $cacheObj['data']['metadata'] = array();
                    }
                    $cacheObj['data']['metadata'][$entity] = round(microtime(true) * 1000);
                    write_local_cache($CACHE_FILE, $cacheObj['data']);
                }
            }
            echo $raw;
            exit;
        }

        $cacheObj = read_local_cache($CACHE_FILE);
        if ($cacheObj && isset($cacheObj['data'][$entity])) {
            echo json_encode(array($entity => $cacheObj['data'][$entity]), JSON_UNESCAPED_UNICODE);
            exit;
        }

        http_response_code(502);
        echo json_encode(array('success' => false, 'message' => 'Gagal mengambil entitas ' . $entity));
        exit;
    }

    // 5. Endpoint lainnya (GENERATE_PDF, GENERATE_LECTURER_PDF, dll.) langsung diteruskan ke GAS
    $queryString = $_SERVER['QUERY_STRING'];
    $sep = strpos($GAS_URL, '?') !== false ? '&' : '?';
    $raw = request_gas($GAS_URL . $sep . $queryString, 'GET', null, 45);
    if ($raw !== null) {
        echo $raw;
    } else {
        http_response_code(502);
        echo json_encode(array('success' => false, 'message' => 'Gagal menghubungi server PDF Spreadsheet.'));
    }
    exit;
}

// ============================================================================
// HANDLE POST REQUESTS (SIMPAN DATA KE CPANEL CACHE + GOOGLE SPREADSHEET)
// ============================================================================
if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $rawBody = file_get_contents('php://input');
    $body = @json_decode($rawBody, true);
    $action = is_array($body) && isset($body['action']) ? trim($body['action']) : '';

    // 1. Jika frontend atau Spreadsheet mengirimkan snapshot terbaru untuk disimpan di cPanel Cache
    if ($action === 'CPANEL_CACHE_UPDATE' && isset($body['payload']) && is_array($body['payload'])) {
        $ok = write_local_cache($CACHE_FILE, $body['payload']);
        echo json_encode(array('success' => $ok));
        exit;
    }

    // 2. Teruskan operasi tulis ke Google Spreadsheet
    $rawResponse = request_gas($GAS_URL, 'POST', $rawBody, 30);

    // Jika client juga menyertakan snapshot terbaru di dalam body (_cacheSnapshot), langsung simpan ke cPanel
    if (is_array($body) && isset($body['_cacheSnapshot']) && is_array($body['_cacheSnapshot'])) {
        write_local_cache($CACHE_FILE, $body['_cacheSnapshot']);
    } else {
        // Tandai cache cPanel agar pembacaan berikutnya menarik pembaruan dari Spreadsheet
        $cacheObj = read_local_cache($CACHE_FILE);
        if ($cacheObj && isset($cacheObj['data'])) {
            $wrapper = array(
                'updatedAt' => 0,
                'updatedAtMs' => 0,
                'data' => $cacheObj['data']
            );
            @file_put_contents($CACHE_FILE, json_encode($wrapper, JSON_UNESCAPED_UNICODE), LOCK_EX);
        }
    }

    if ($rawResponse !== null) {
        echo $rawResponse;
    } else {
        http_response_code(502);
        echo json_encode(array('success' => false, 'message' => 'Gagal meneruskan penyimpanan ke Google Spreadsheet.'));
    }
    exit;
}
