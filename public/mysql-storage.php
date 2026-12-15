<?php
/**
 * SIAKAD جامعة الإمام الشافعي - Shared MySQL Storage & Sync Queue Module (mysql-storage.php)
 *
 * Digunakan secara internal oleh api-cache.php, migrate-to-mysql.php, dan sync-sheets.php.
 * Tidak boleh diakses langsung dari browser.
 */

if (basename((string)($_SERVER['SCRIPT_FILENAME'] ?? '')) === basename(__FILE__) && PHP_SAPI !== 'cli') {
    http_response_code(403);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode(array('success' => false, 'message' => 'Direct access forbidden.'));
    exit;
}

function siakad_mysql_entities() {
    return array(
        'users',
        'academic_years',
        'master_subjects',
        'classes',
        'class_subjects',
        'subject_student_lecturers',
        'student_enrollments',
        'grades',
        'grade_edit_requests',
        'remidi_settings',
        'remidi_records',
        'admin_whatsapp',
    );
}

function siakad_mysql_entity_table_map() {
    return array(
        'users' => 'siakad_users',
        'academic_years' => 'siakad_academic_years',
        'master_subjects' => 'siakad_master_subjects',
        'classes' => 'siakad_classes',
        'class_subjects' => 'siakad_class_subjects',
        'subject_student_lecturers' => 'siakad_subject_student_lecturers',
        'student_enrollments' => 'siakad_student_enrollments',
        'grades' => 'siakad_grades',
        'grade_edit_requests' => 'siakad_grade_edit_requests',
        'remidi_settings' => 'siakad_remidi_settings',
        'remidi_records' => 'siakad_remidi_records',
        'admin_whatsapp' => 'siakad_admin_whatsapp',
    );
}

function siakad_mysql_is_configured($config) {
    if (!is_array($config)) return false;
    $host = isset($config['DB_HOST']) ? trim((string)$config['DB_HOST']) : '';
    $name = isset($config['DB_NAME']) ? trim((string)$config['DB_NAME']) : '';
    $user = isset($config['DB_USER']) ? trim((string)$config['DB_USER']) : '';
    $pass = isset($config['DB_PASS']) ? (string)$config['DB_PASS'] : '';
    if ($host === '' || $name === '' || $user === '' || $pass === '') return false;
    if (strpos($pass, 'PASSWORD_MYSQL_ANDA') !== false || strpos($pass, 'GANTI_DENGAN_') === 0) return false;
    return true;
}

function siakad_mysql_connect($config) {
    if (!extension_loaded('pdo_mysql')) {
        throw new RuntimeException('Ekstensi PHP pdo_mysql belum aktif di server.');
    }
    if (!siakad_mysql_is_configured($config)) {
        throw new RuntimeException('Konfigurasi MySQL (DB_HOST, DB_NAME, DB_USER, DB_PASS) di config.php belum lengkap.');
    }

    $host = trim((string)$config['DB_HOST']);
    $port = isset($config['DB_PORT']) ? max(1, intval($config['DB_PORT'])) : 3306;
    $name = trim((string)$config['DB_NAME']);
    $user = trim((string)$config['DB_USER']);
    $pass = (string)$config['DB_PASS'];

    $dsn = sprintf('mysql:host=%s;port=%d;dbname=%s;charset=utf8mb4', $host, $port, $name);
    $options = array(
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false,
        PDO::ATTR_TIMEOUT => 10,
    );

    $pdo = new PDO($dsn, $user, $pass, $options);
    $pdo->exec("SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci");
    return $pdo;
}

function siakad_mysql_ensure_schema(PDO $pdo) {
    $ddlList = array(
        "CREATE TABLE IF NOT EXISTS `siakad_users` (
            `id` VARCHAR(120) NOT NULL,
            `id_lower` VARCHAR(120) NOT NULL,
            `name` VARCHAR(255) NOT NULL DEFAULT '',
            `role` VARCHAR(64) NOT NULL DEFAULT 'STUDENT',
            `gender` VARCHAR(20) NOT NULL DEFAULT 'MALE',
            `status` VARCHAR(32) NOT NULL DEFAULT 'ACTIVE',
            `password_hash` VARCHAR(255) NOT NULL DEFAULT '',
            `must_change_password` TINYINT(1) NOT NULL DEFAULT 1,
            `row_json` LONGTEXT NOT NULL,
            `updated_at` DATETIME NOT NULL,
            PRIMARY KEY (`id`),
            UNIQUE KEY `uniq_users_id_lower` (`id_lower`),
            KEY `idx_users_role` (`role`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

        "CREATE TABLE IF NOT EXISTS `siakad_academic_years` (
            `id` VARCHAR(120) NOT NULL,
            `name` VARCHAR(120) NOT NULL DEFAULT '',
            `is_active` TINYINT(1) NOT NULL DEFAULT 0,
            `row_json` LONGTEXT NOT NULL,
            `updated_at` DATETIME NOT NULL,
            PRIMARY KEY (`id`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

        "CREATE TABLE IF NOT EXISTS `siakad_master_subjects` (
            `id` VARCHAR(120) NOT NULL,
            `name` VARCHAR(255) NOT NULL DEFAULT '',
            `sks` INT NOT NULL DEFAULT 0,
            `row_json` LONGTEXT NOT NULL,
            `updated_at` DATETIME NOT NULL,
            PRIMARY KEY (`id`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

        "CREATE TABLE IF NOT EXISTS `siakad_classes` (
            `id` VARCHAR(120) NOT NULL,
            `academic_year_id` VARCHAR(120) NOT NULL DEFAULT '',
            `name` VARCHAR(255) NOT NULL DEFAULT '',
            `gender` VARCHAR(20) NOT NULL DEFAULT 'MALE',
            `row_json` LONGTEXT NOT NULL,
            `updated_at` DATETIME NOT NULL,
            PRIMARY KEY (`id`),
            KEY `idx_classes_year` (`academic_year_id`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

        "CREATE TABLE IF NOT EXISTS `siakad_class_subjects` (
            `id` VARCHAR(120) NOT NULL,
            `class_id` VARCHAR(120) NOT NULL DEFAULT '',
            `master_subject_id` VARCHAR(120) NOT NULL DEFAULT '',
            `lecturer_id` VARCHAR(120) NOT NULL DEFAULT '',
            `lecturer_id_sem2` VARCHAR(120) NOT NULL DEFAULT '',
            `status` VARCHAR(32) NOT NULL DEFAULT 'DRAFT',
            `row_json` LONGTEXT NOT NULL,
            `updated_at` DATETIME NOT NULL,
            PRIMARY KEY (`id`),
            KEY `idx_cs_class` (`class_id`),
            KEY `idx_cs_lecturer` (`lecturer_id`),
            KEY `idx_cs_lecturer_sem2` (`lecturer_id_sem2`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

        "CREATE TABLE IF NOT EXISTS `siakad_subject_student_lecturers` (
            `id` VARCHAR(180) NOT NULL,
            `academic_year_id` VARCHAR(120) NOT NULL DEFAULT '',
            `master_subject_id` VARCHAR(120) NOT NULL DEFAULT '',
            `class_subject_id` VARCHAR(120) NOT NULL DEFAULT '',
            `enrollment_id` VARCHAR(120) NOT NULL DEFAULT '',
            `student_id` VARCHAR(120) NOT NULL DEFAULT '',
            `lecturer_id` VARCHAR(120) NOT NULL DEFAULT '',
            `lecturer_id_sem2` VARCHAR(120) NOT NULL DEFAULT '',
            `row_json` LONGTEXT NOT NULL,
            `updated_at` DATETIME NOT NULL,
            PRIMARY KEY (`id`),
            KEY `idx_ssl_year_master` (`academic_year_id`, `master_subject_id`),
            KEY `idx_ssl_cs` (`class_subject_id`),
            KEY `idx_ssl_enr` (`enrollment_id`),
            KEY `idx_ssl_lecturer` (`lecturer_id`),
            KEY `idx_ssl_lecturer_sem2` (`lecturer_id_sem2`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

        "CREATE TABLE IF NOT EXISTS `siakad_student_enrollments` (
            `id` VARCHAR(120) NOT NULL,
            `student_id` VARCHAR(120) NOT NULL DEFAULT '',
            `class_id` VARCHAR(120) NOT NULL DEFAULT '',
            `row_json` LONGTEXT NOT NULL,
            `updated_at` DATETIME NOT NULL,
            PRIMARY KEY (`id`),
            KEY `idx_enr_student` (`student_id`),
            KEY `idx_enr_class` (`class_id`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

        "CREATE TABLE IF NOT EXISTS `siakad_grades` (
            `grade_key` VARCHAR(255) NOT NULL,
            `enrollment_id` VARCHAR(120) NOT NULL DEFAULT '',
            `class_subject_id` VARCHAR(120) NOT NULL DEFAULT '',
            `row_json` LONGTEXT NOT NULL,
            `updated_at` DATETIME NOT NULL,
            PRIMARY KEY (`grade_key`),
            KEY `idx_grades_enr` (`enrollment_id`),
            KEY `idx_grades_cs` (`class_subject_id`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

        "CREATE TABLE IF NOT EXISTS `siakad_grade_edit_requests` (
            `id` VARCHAR(120) NOT NULL,
            `class_subject_id` VARCHAR(120) NOT NULL DEFAULT '',
            `lecturer_id` VARCHAR(120) NOT NULL DEFAULT '',
            `academic_year_id` VARCHAR(120) NOT NULL DEFAULT '',
            `status` VARCHAR(32) NOT NULL DEFAULT 'PENDING',
            `row_json` LONGTEXT NOT NULL,
            `updated_at` DATETIME NOT NULL,
            PRIMARY KEY (`id`),
            KEY `idx_ger_cs` (`class_subject_id`),
            KEY `idx_ger_lecturer` (`lecturer_id`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

        "CREATE TABLE IF NOT EXISTS `siakad_remidi_settings` (
            `academic_year_id` VARCHAR(120) NOT NULL,
            `is_input_open` TINYINT(1) NOT NULL DEFAULT 0,
            `is_published` TINYINT(1) NOT NULL DEFAULT 0,
            `row_json` LONGTEXT NOT NULL,
            `updated_at` DATETIME NOT NULL,
            PRIMARY KEY (`academic_year_id`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

        "CREATE TABLE IF NOT EXISTS `siakad_remidi_records` (
            `id` VARCHAR(180) NOT NULL,
            `academic_year_id` VARCHAR(120) NOT NULL DEFAULT '',
            `class_id` VARCHAR(120) NOT NULL DEFAULT '',
            `class_subject_id` VARCHAR(120) NOT NULL DEFAULT '',
            `student_id` VARCHAR(120) NOT NULL DEFAULT '',
            `record_kind` VARCHAR(32) NOT NULL DEFAULT 'REMIDI',
            `row_json` LONGTEXT NOT NULL,
            `updated_at` DATETIME NOT NULL,
            PRIMARY KEY (`id`),
            KEY `idx_remidi_year` (`academic_year_id`),
            KEY `idx_remidi_cs` (`class_subject_id`),
            KEY `idx_remidi_student` (`student_id`),
            KEY `idx_remidi_kind` (`record_kind`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

        "CREATE TABLE IF NOT EXISTS `siakad_admin_whatsapp` (
            `setting_key` VARCHAR(120) NOT NULL,
            `role_label` VARCHAR(255) NOT NULL DEFAULT '',
            `phone` VARCHAR(64) NOT NULL DEFAULT '',
            `row_json` LONGTEXT NOT NULL,
            `updated_at` DATETIME NOT NULL,
            PRIMARY KEY (`setting_key`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

        "CREATE TABLE IF NOT EXISTS `siakad_metadata` (
            `table_name` VARCHAR(64) NOT NULL,
            `updated_ms` BIGINT NOT NULL DEFAULT 0,
            PRIMARY KEY (`table_name`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

        "CREATE TABLE IF NOT EXISTS `siakad_sync_queue` (
            `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            `action` VARCHAR(64) NOT NULL,
            `dedupe_key` VARCHAR(191) DEFAULT NULL,
            `payload_json` LONGTEXT NOT NULL,
            `actor_json` TEXT DEFAULT NULL,
            `status` VARCHAR(20) NOT NULL DEFAULT 'pending',
            `attempts` INT NOT NULL DEFAULT 0,
            `last_error` TEXT DEFAULT NULL,
            `next_retry_at` DATETIME DEFAULT NULL,
            `created_at` DATETIME NOT NULL,
            `updated_at` DATETIME NOT NULL,
            PRIMARY KEY (`id`),
            KEY `idx_sync_status_retry` (`status`, `next_retry_at`),
            KEY `idx_sync_dedupe` (`dedupe_key`, `status`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
    );

    foreach ($ddlList as $sql) {
        $pdo->exec($sql);
    }

    // Migrasi non-destruktif kolom lecturer_id_sem2 untuk database MariaDB/MySQL yang sudah berjalan
    $colCheck = $pdo->query("SHOW COLUMNS FROM `siakad_class_subjects` LIKE 'lecturer_id_sem2'");
    if ($colCheck && !$colCheck->fetch(PDO::FETCH_ASSOC)) {
        $pdo->exec(
            "ALTER TABLE `siakad_class_subjects`
             ADD COLUMN `lecturer_id_sem2` VARCHAR(120) NOT NULL DEFAULT '' AFTER `lecturer_id`,
             ADD KEY `idx_cs_lecturer_sem2` (`lecturer_id_sem2`)"
        );
    }
}

/**
 * Jalankan auto-migrasi skema non-destruktif tepat satu kali per versi skema
 * agar upload file PHP baru ke cPanel otomatis membuat tabel/kolom baru tanpa error 500
 * dan tanpa overhead DDL pada request berikutnya.
 */
function siakad_mysql_ensure_latest_schema(PDO $pdo, $privateDir = '') {
    $schemaVersion = 'v2_sem2_groups';
    $flagFile = ($privateDir !== '' && is_dir($privateDir))
        ? rtrim($privateDir, '/\\') . DIRECTORY_SEPARATOR . 'mysql_schema_' . $schemaVersion . '.done'
        : '';

    if ($flagFile !== '' && is_file($flagFile)) {
        return;
    }

    siakad_mysql_ensure_schema($pdo);

    if ($flagFile !== '') {
        @file_put_contents($flagFile, gmdate('c'), LOCK_EX);
        @chmod($flagFile, 0600);
    }
}

function siakad_mysql_bool_int($val) {
    if ($val === true || $val === 1) return 1;
    $s = strtolower(trim((string)$val));
    return ($s === 'true' || $s === '1' || $s === 'yes') ? 1 : 0;
}

function siakad_mysql_now_sql() {
    return gmdate('Y-m-d H:i:s');
}

function siakad_mysql_now_ms() {
    return (int)round(microtime(true) * 1000);
}

function siakad_mysql_classify_remidi_kind($id) {
    if (strpos($id, 'EXAMPAPER_') === 0) return 'EXAMPAPER';
    if (strpos($id, 'EXAMSETTINGS_') === 0) return 'EXAMSETTINGS';
    if ($id === 'ADMIN_WA_SETTINGS_GLOBAL') return 'ADMIN_WA';
    return 'REMIDI';
}

function siakad_mysql_touch_metadata(PDO $pdo, $tableName, $tsMs = null) {
    $allowed = siakad_mysql_entities();
    if (!in_array($tableName, $allowed, true)) return;
    $ms = $tsMs !== null ? (int)$tsMs : siakad_mysql_now_ms();
    $stmt = $pdo->prepare(
        "INSERT INTO `siakad_metadata` (`table_name`, `updated_ms`) VALUES (?, ?)
         ON DUPLICATE KEY UPDATE `updated_ms` = VALUES(`updated_ms`)"
    );
    $stmt->execute(array($tableName, $ms));
}

function siakad_mysql_upsert_row(PDO $pdo, $entity, array $row) {
    $now = siakad_mysql_now_sql();
    $json = json_encode($row, JSON_UNESCAPED_UNICODE);
    if ($json === false) {
        throw new RuntimeException('Gagal mengkodekan JSON untuk entitas ' . $entity);
    }

    switch ($entity) {
        case 'users': {
            $id = trim((string)($row['id'] ?? ''));
            if ($id === '') return false;
            $idLower = strtolower($id);
            $name = trim((string)($row['name'] ?? ''));
            $role = strtoupper(trim((string)($row['role'] ?? 'STUDENT')));
            $gender = strtoupper(trim((string)($row['gender'] ?? 'MALE')));
            $status = strtoupper(trim((string)($row['status'] ?? 'ACTIVE')));
            $passHash = (string)($row['password'] ?? '');
            $mustChangeRaw = $row['must_change_password'] ?? ($row['mustChangePassword'] ?? null);
            $mustChange = ($mustChangeRaw === false || $mustChangeRaw === 0 || strtolower(trim((string)$mustChangeRaw)) === 'false' || trim((string)$mustChangeRaw) === '0') ? 0 : 1;

            $stmt = $pdo->prepare(
                "INSERT INTO `siakad_users`
                 (`id`, `id_lower`, `name`, `role`, `gender`, `status`, `password_hash`, `must_change_password`, `row_json`, `updated_at`)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE
                   `id` = VALUES(`id`),
                   `name` = VALUES(`name`),
                   `role` = VALUES(`role`),
                   `gender` = VALUES(`gender`),
                   `status` = VALUES(`status`),
                   `password_hash` = VALUES(`password_hash`),
                   `must_change_password` = VALUES(`must_change_password`),
                   `row_json` = VALUES(`row_json`),
                   `updated_at` = VALUES(`updated_at`)"
            );
            $stmt->execute(array($id, $idLower, $name, $role, $gender, $status, $passHash, $mustChange, $json, $now));
            return true;
        }

        case 'academic_years': {
            $id = trim((string)($row['id'] ?? ''));
            if ($id === '') return false;
            $stmt = $pdo->prepare(
                "INSERT INTO `siakad_academic_years` (`id`, `name`, `is_active`, `row_json`, `updated_at`)
                 VALUES (?, ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE
                   `name` = VALUES(`name`),
                   `is_active` = VALUES(`is_active`),
                   `row_json` = VALUES(`row_json`),
                   `updated_at` = VALUES(`updated_at`)"
            );
            $stmt->execute(array(
                $id,
                trim((string)($row['name'] ?? '')),
                siakad_mysql_bool_int($row['isActive'] ?? 0),
                $json,
                $now,
            ));
            return true;
        }

        case 'master_subjects': {
            $id = trim((string)($row['id'] ?? ''));
            if ($id === '') return false;
            $stmt = $pdo->prepare(
                "INSERT INTO `siakad_master_subjects` (`id`, `name`, `sks`, `row_json`, `updated_at`)
                 VALUES (?, ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE
                   `name` = VALUES(`name`),
                   `sks` = VALUES(`sks`),
                   `row_json` = VALUES(`row_json`),
                   `updated_at` = VALUES(`updated_at`)"
            );
            $stmt->execute(array(
                $id,
                trim((string)($row['name'] ?? '')),
                intval($row['sks'] ?? 0),
                $json,
                $now,
            ));
            return true;
        }

        case 'classes': {
            $id = trim((string)($row['id'] ?? ''));
            if ($id === '') return false;
            $stmt = $pdo->prepare(
                "INSERT INTO `siakad_classes` (`id`, `academic_year_id`, `name`, `gender`, `row_json`, `updated_at`)
                 VALUES (?, ?, ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE
                   `academic_year_id` = VALUES(`academic_year_id`),
                   `name` = VALUES(`name`),
                   `gender` = VALUES(`gender`),
                   `row_json` = VALUES(`row_json`),
                   `updated_at` = VALUES(`updated_at`)"
            );
            $stmt->execute(array(
                $id,
                trim((string)($row['academicYearId'] ?? '')),
                trim((string)($row['name'] ?? '')),
                strtoupper(trim((string)($row['gender'] ?? 'MALE'))),
                $json,
                $now,
            ));
            return true;
        }

        case 'class_subjects': {
            $id = trim((string)($row['id'] ?? ''));
            if ($id === '') return false;
            $lecturerIdSem2 = trim((string)($row['lecturerIdSem2'] ?? ''));
            $stmt = $pdo->prepare(
                "INSERT INTO `siakad_class_subjects`
                 (`id`, `class_id`, `master_subject_id`, `lecturer_id`, `lecturer_id_sem2`, `status`, `row_json`, `updated_at`)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE
                   `class_id` = VALUES(`class_id`),
                   `master_subject_id` = VALUES(`master_subject_id`),
                   `lecturer_id` = VALUES(`lecturer_id`),
                   `lecturer_id_sem2` = VALUES(`lecturer_id_sem2`),
                   `status` = VALUES(`status`),
                   `row_json` = VALUES(`row_json`),
                   `updated_at` = VALUES(`updated_at`)"
            );
            $stmt->execute(array(
                $id,
                trim((string)($row['classId'] ?? '')),
                trim((string)($row['masterSubjectId'] ?? '')),
                trim((string)($row['lecturerId'] ?? '')),
                $lecturerIdSem2,
                strtoupper(trim((string)($row['status'] ?? 'DRAFT'))),
                $json,
                $now,
            ));
            return true;
        }

        case 'subject_student_lecturers': {
            $csId = trim((string)($row['classSubjectId'] ?? ''));
            $enrId = trim((string)($row['enrollmentId'] ?? ''));
            $id = trim((string)($row['id'] ?? ''));
            if ($id === '' && $csId !== '' && $enrId !== '') {
                $id = 'SSL_' . $csId . '_' . $enrId;
            }
            if ($id === '' || $csId === '' || $enrId === '') return false;
            $stmt = $pdo->prepare(
                "INSERT INTO `siakad_subject_student_lecturers`
                 (`id`, `academic_year_id`, `master_subject_id`, `class_subject_id`, `enrollment_id`, `student_id`, `lecturer_id`, `lecturer_id_sem2`, `row_json`, `updated_at`)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE
                   `academic_year_id` = VALUES(`academic_year_id`),
                   `master_subject_id` = VALUES(`master_subject_id`),
                   `class_subject_id` = VALUES(`class_subject_id`),
                   `enrollment_id` = VALUES(`enrollment_id`),
                   `student_id` = VALUES(`student_id`),
                   `lecturer_id` = VALUES(`lecturer_id`),
                   `lecturer_id_sem2` = VALUES(`lecturer_id_sem2`),
                   `row_json` = VALUES(`row_json`),
                   `updated_at` = VALUES(`updated_at`)"
            );
            $stmt->execute(array(
                $id,
                trim((string)($row['academicYearId'] ?? '')),
                trim((string)($row['masterSubjectId'] ?? '')),
                $csId,
                $enrId,
                trim((string)($row['studentId'] ?? '')),
                trim((string)($row['lecturerId'] ?? '')),
                trim((string)($row['lecturerIdSem2'] ?? '')),
                $json,
                $now,
            ));
            return true;
        }

        case 'student_enrollments': {
            $id = trim((string)($row['id'] ?? ''));
            if ($id === '') return false;
            $stmt = $pdo->prepare(
                "INSERT INTO `siakad_student_enrollments`
                 (`id`, `student_id`, `class_id`, `row_json`, `updated_at`)
                 VALUES (?, ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE
                   `student_id` = VALUES(`student_id`),
                   `class_id` = VALUES(`class_id`),
                   `row_json` = VALUES(`row_json`),
                   `updated_at` = VALUES(`updated_at`)"
            );
            $stmt->execute(array(
                $id,
                trim((string)($row['studentId'] ?? '')),
                trim((string)($row['classId'] ?? '')),
                $json,
                $now,
            ));
            return true;
        }

        case 'grades': {
            $enrId = trim((string)($row['enrollmentId'] ?? ''));
            $csId = trim((string)($row['classSubjectId'] ?? ''));
            if ($enrId === '' || $csId === '') return false;
            $gradeKey = $enrId . '|' . $csId;
            $stmt = $pdo->prepare(
                "INSERT INTO `siakad_grades`
                 (`grade_key`, `enrollment_id`, `class_subject_id`, `row_json`, `updated_at`)
                 VALUES (?, ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE
                   `enrollment_id` = VALUES(`enrollment_id`),
                   `class_subject_id` = VALUES(`class_subject_id`),
                   `row_json` = VALUES(`row_json`),
                   `updated_at` = VALUES(`updated_at`)"
            );
            $stmt->execute(array($gradeKey, $enrId, $csId, $json, $now));
            return true;
        }

        case 'grade_edit_requests': {
            $id = trim((string)($row['id'] ?? ''));
            if ($id === '') return false;
            $stmt = $pdo->prepare(
                "INSERT INTO `siakad_grade_edit_requests`
                 (`id`, `class_subject_id`, `lecturer_id`, `academic_year_id`, `status`, `row_json`, `updated_at`)
                 VALUES (?, ?, ?, ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE
                   `class_subject_id` = VALUES(`class_subject_id`),
                   `lecturer_id` = VALUES(`lecturer_id`),
                   `academic_year_id` = VALUES(`academic_year_id`),
                   `status` = VALUES(`status`),
                   `row_json` = VALUES(`row_json`),
                   `updated_at` = VALUES(`updated_at`)"
            );
            $stmt->execute(array(
                $id,
                trim((string)($row['classSubjectId'] ?? '')),
                trim((string)($row['lecturerId'] ?? '')),
                trim((string)($row['academicYearId'] ?? '')),
                strtoupper(trim((string)($row['status'] ?? 'PENDING'))),
                $json,
                $now,
            ));
            return true;
        }

        case 'remidi_settings': {
            $yearId = trim((string)($row['academicYearId'] ?? ''));
            if ($yearId === '') return false;
            $stmt = $pdo->prepare(
                "INSERT INTO `siakad_remidi_settings`
                 (`academic_year_id`, `is_input_open`, `is_published`, `row_json`, `updated_at`)
                 VALUES (?, ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE
                   `is_input_open` = VALUES(`is_input_open`),
                   `is_published` = VALUES(`is_published`),
                   `row_json` = VALUES(`row_json`),
                   `updated_at` = VALUES(`updated_at`)"
            );
            $stmt->execute(array(
                $yearId,
                siakad_mysql_bool_int($row['isInputOpen'] ?? 0),
                siakad_mysql_bool_int($row['isPublished'] ?? 0),
                $json,
                $now,
            ));
            return true;
        }

        case 'remidi_records': {
            $id = trim((string)($row['id'] ?? ''));
            if ($id === '') return false;
            $kind = siakad_mysql_classify_remidi_kind($id);
            $stmt = $pdo->prepare(
                "INSERT INTO `siakad_remidi_records`
                 (`id`, `academic_year_id`, `class_id`, `class_subject_id`, `student_id`, `record_kind`, `row_json`, `updated_at`)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE
                   `academic_year_id` = VALUES(`academic_year_id`),
                   `class_id` = VALUES(`class_id`),
                   `class_subject_id` = VALUES(`class_subject_id`),
                   `student_id` = VALUES(`student_id`),
                   `record_kind` = VALUES(`record_kind`),
                   `row_json` = VALUES(`row_json`),
                   `updated_at` = VALUES(`updated_at`)"
            );
            $stmt->execute(array(
                $id,
                trim((string)($row['academicYearId'] ?? '')),
                trim((string)($row['classId'] ?? '')),
                trim((string)($row['classSubjectId'] ?? '')),
                trim((string)($row['studentId'] ?? '')),
                $kind,
                $json,
                $now,
            ));
            return true;
        }

        case 'admin_whatsapp': {
            $settingKey = trim((string)($row['key'] ?? ''));
            if ($settingKey === '') return false;
            $stmt = $pdo->prepare(
                "INSERT INTO `siakad_admin_whatsapp`
                 (`setting_key`, `role_label`, `phone`, `row_json`, `updated_at`)
                 VALUES (?, ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE
                   `role_label` = VALUES(`role_label`),
                   `phone` = VALUES(`phone`),
                   `row_json` = VALUES(`row_json`),
                   `updated_at` = VALUES(`updated_at`)"
            );
            $stmt->execute(array(
                $settingKey,
                trim((string)($row['role_label'] ?? '')),
                trim((string)($row['phone'] ?? '')),
                $json,
                $now,
            ));
            return true;
        }
    }

    return false;
}

function siakad_mysql_replace_all_from_dataset(PDO $pdo, array $dataset) {
    $tableMap = siakad_mysql_entity_table_map();
    $counts = array();

    $pdo->beginTransaction();
    try {
        foreach ($tableMap as $entity => $mysqlTable) {
            $rows = isset($dataset[$entity]) && is_array($dataset[$entity]) ? $dataset[$entity] : array();
            $pdo->exec("DELETE FROM `{$mysqlTable}`");
            foreach ($rows as $row) {
                if (is_array($row)) {
                    siakad_mysql_upsert_row($pdo, $entity, $row);
                }
            }
            $cntStmt = $pdo->query("SELECT COUNT(*) AS cnt FROM `{$mysqlTable}`");
            $cntRow = $cntStmt->fetch(PDO::FETCH_ASSOC);
            $actualCount = $cntRow ? intval($cntRow['cnt']) : 0;
            $counts[$entity] = array(
                'source' => count($rows),
                'mysql' => $actualCount,
            );
        }

        $meta = isset($dataset['metadata']) && is_array($dataset['metadata']) ? $dataset['metadata'] : array();
        $nowMs = siakad_mysql_now_ms();
        foreach (array_keys($tableMap) as $entity) {
            $ts = isset($meta[$entity]) && is_numeric($meta[$entity]) ? (int)$meta[$entity] : $nowMs;
            siakad_mysql_touch_metadata($pdo, $entity, $ts);
        }

        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }

    return $counts;
}

function siakad_mysql_read_entity(PDO $pdo, $entity) {
    $tableMap = siakad_mysql_entity_table_map();
    if (!isset($tableMap[$entity])) {
        return array();
    }
    $mysqlTable = $tableMap[$entity];
    try {
        $stmt = $pdo->query("SELECT `row_json` FROM `{$mysqlTable}`");
    } catch (PDOException $e) {
        if ((string)$e->getCode() === '42S02') {
            siakad_mysql_ensure_schema($pdo);
            $stmt = $pdo->query("SELECT `row_json` FROM `{$mysqlTable}`");
        } else {
            throw $e;
        }
    }
    $out = array();
    while ($r = $stmt->fetch(PDO::FETCH_ASSOC)) {
        $decoded = @json_decode((string)$r['row_json'], true);
        if (is_array($decoded)) {
            $out[] = $decoded;
        }
    }
    return $out;
}

function siakad_mysql_read_metadata(PDO $pdo) {
    $meta = array();
    foreach (siakad_mysql_entities() as $entity) {
        $meta[$entity] = 0;
    }
    $stmt = $pdo->query("SELECT `table_name`, `updated_ms` FROM `siakad_metadata`");
    while ($r = $stmt->fetch(PDO::FETCH_ASSOC)) {
        $k = trim((string)$r['table_name']);
        if ($k !== '') {
            $meta[$k] = (int)$r['updated_ms'];
        }
    }
    return $meta;
}

function siakad_mysql_read_all_dataset(PDO $pdo) {
    $dataset = array();
    foreach (siakad_mysql_entities() as $entity) {
        $dataset[$entity] = siakad_mysql_read_entity($pdo, $entity);
    }
    $dataset['metadata'] = siakad_mysql_read_metadata($pdo);
    return $dataset;
}

function siakad_mysql_find_user(PDO $pdo, $userId) {
    $needle = strtolower(trim((string)$userId));
    if ($needle === '') return null;
    $stmt = $pdo->prepare("SELECT `row_json` FROM `siakad_users` WHERE `id_lower` = ? LIMIT 1");
    $stmt->execute(array($needle));
    $row = $stmt->fetch(PDO::FETCH_ASSOC);
    if (!$row) return null;
    $decoded = @json_decode((string)$row['row_json'], true);
    return is_array($decoded) ? $decoded : null;
}

function siakad_mysql_get_table_counts(PDO $pdo) {
    $tableMap = siakad_mysql_entity_table_map();
    $counts = array();
    foreach ($tableMap as $entity => $mysqlTable) {
        $stmt = $pdo->query("SELECT COUNT(*) AS cnt FROM `{$mysqlTable}`");
        $row = $stmt->fetch(PDO::FETCH_ASSOC);
        $counts[$entity] = $row ? intval($row['cnt']) : 0;
    }
    return $counts;
}

function siakad_mysql_enqueue_sync(PDO $pdo, $action, $payload, $actor = null, $dedupeKey = null) {
    $now = siakad_mysql_now_sql();
    $payloadJson = json_encode($payload, JSON_UNESCAPED_UNICODE);
    $actorJson = $actor !== null ? json_encode($actor, JSON_UNESCAPED_UNICODE) : null;

    if ($dedupeKey !== null && $dedupeKey !== '') {
        $stmt = $pdo->prepare(
            "SELECT `id` FROM `siakad_sync_queue`
             WHERE `dedupe_key` = ? AND `status` = 'pending'
             ORDER BY `id` DESC LIMIT 1"
        );
        $stmt->execute(array($dedupeKey));
        $existing = $stmt->fetch(PDO::FETCH_ASSOC);
        if ($existing) {
            $upd = $pdo->prepare(
                "UPDATE `siakad_sync_queue`
                 SET `payload_json` = ?, `actor_json` = ?, `updated_at` = ?, `next_retry_at` = NULL
                 WHERE `id` = ?"
            );
            $upd->execute(array($payloadJson, $actorJson, $now, intval($existing['id'])));
            return intval($existing['id']);
        }
    }

    $ins = $pdo->prepare(
        "INSERT INTO `siakad_sync_queue`
         (`action`, `dedupe_key`, `payload_json`, `actor_json`, `status`, `attempts`, `created_at`, `updated_at`)
         VALUES (?, ?, ?, ?, 'pending', 0, ?, ?)"
    );
    $ins->execute(array($action, $dedupeKey, $payloadJson, $actorJson, $now, $now));
    return intval($pdo->lastInsertId());
}

function siakad_mysql_find_row_by_id(PDO $pdo, $entity, $id) {
    $tableMap = siakad_mysql_entity_table_map();
    if (!isset($tableMap[$entity])) return null;
    $cleanId = trim((string)$id);
    if ($cleanId === '') return null;

    if ($entity === 'users') {
        return siakad_mysql_find_user($pdo, $cleanId);
    }

    $mysqlTable = $tableMap[$entity];
    $pkCol = 'id';
    if ($entity === 'grades') $pkCol = 'grade_key';
    elseif ($entity === 'remidi_settings') $pkCol = 'academic_year_id';
    elseif ($entity === 'admin_whatsapp') $pkCol = 'setting_key';

    $stmt = $pdo->prepare("SELECT `row_json` FROM `{$mysqlTable}` WHERE `{$pkCol}` = ? LIMIT 1");
    $stmt->execute(array($cleanId));
    $row = $stmt->fetch(PDO::FETCH_ASSOC);
    if (!$row) return null;
    $decoded = @json_decode((string)$row['row_json'], true);
    return is_array($decoded) ? $decoded : null;
}

function siakad_mysql_delete_row(PDO $pdo, $entity, $id) {
    $tableMap = siakad_mysql_entity_table_map();
    if (!isset($tableMap[$entity])) return false;
    $cleanId = trim((string)$id);
    if ($cleanId === '') return false;

    $mysqlTable = $tableMap[$entity];
    if ($entity === 'users') {
        $stmt = $pdo->prepare("DELETE FROM `{$mysqlTable}` WHERE `id_lower` = ?");
        $stmt->execute(array(strtolower($cleanId)));
        return $stmt->rowCount() > 0;
    }

    $pkCol = 'id';
    if ($entity === 'grades') $pkCol = 'grade_key';
    elseif ($entity === 'remidi_settings') $pkCol = 'academic_year_id';
    elseif ($entity === 'admin_whatsapp') $pkCol = 'setting_key';

    $stmt = $pdo->prepare("DELETE FROM `{$mysqlTable}` WHERE `{$pkCol}` = ?");
    $stmt->execute(array($cleanId));
    return $stmt->rowCount() > 0;
}

function siakad_mysql_normalize_wa_phone($raw) {
    $digits = preg_replace('/[^0-9]/', '', (string)$raw);
    if ($digits === '' || $digits === null) return '';
    if (strpos($digits, '0') === 0) return '62' . substr($digits, 1);
    if (strpos($digits, '8') === 0 && strlen($digits) >= 9) return '62' . $digits;
    return $digits;
}

/**
 * Menjalankan mutasi SIAKAD secara atomik di MySQL + memperbarui metadata + memasukkan antrean backup 1-arah ke Google Sheets.
 * Seluruh validasi autentikasi & RBAC WAJIB sudah diverifikasi oleh api-cache.php sebelum memanggil fungsi ini.
 */
function siakad_mysql_apply_mutation(PDO $pdo, $action, $payload, array $actor) {
    $pdo->beginTransaction();
    try {
        $response = array('success' => true);

        switch ($action) {
            case 'CHANGE_PASSWORD': {
                $targetId = is_array($payload) && isset($payload['id']) ? trim((string)$payload['id']) : '';
                $hashedPass = is_array($payload) && isset($payload['password']) ? trim((string)$payload['password']) : '';
                $mustChange = is_array($payload) && !empty($payload['mustChangePassword']);

                $existing = siakad_mysql_find_user($pdo, $targetId);
                if (!$existing) {
                    $pdo->rollBack();
                    return array('success' => false, 'message' => 'User not found');
                }
                $existing['password'] = $hashedPass;
                $existing['must_change_password'] = $mustChange ? 'TRUE' : 'FALSE';
                siakad_mysql_upsert_row($pdo, 'users', $existing);
                siakad_mysql_touch_metadata($pdo, 'users');
                siakad_mysql_enqueue_sync(
                    $pdo,
                    'CHANGE_PASSWORD',
                    array(
                        'id' => $existing['id'],
                        'password' => $hashedPass,
                        'mustChangePassword' => $mustChange,
                    ),
                    $actor,
                    'CHANGE_PASS:' . strtolower((string)$existing['id'])
                );
                break;
            }

            case 'SAVE_GRADES': {
                $gradesArray = is_array($payload) ? $payload : array();
                $count = 0;
                foreach ($gradesArray as $g) {
                    if (!is_array($g)) continue;
                    $enrId = trim((string)($g['enrollmentId'] ?? ''));
                    $csId = trim((string)($g['classSubjectId'] ?? ''));
                    if ($enrId === '' || $csId === '') continue;

                    $normalized = array(
                        'enrollmentId' => $enrId,
                        'classSubjectId' => $csId,
                        'sem1_uts' => is_numeric($g['sem1_uts'] ?? null) ? (float)$g['sem1_uts'] : 0,
                        'sem1_uas' => is_numeric($g['sem1_uas'] ?? null) ? (float)$g['sem1_uas'] : 0,
                        'sem1_input_type' => trim((string)($g['sem1_input_type'] ?? 'COMPONENT')),
                        'sem1_submitted' => !empty($g['sem1_submitted']),
                        'sem2_uts' => is_numeric($g['sem2_uts'] ?? null) ? (float)$g['sem2_uts'] : 0,
                        'sem2_uas' => is_numeric($g['sem2_uas'] ?? null) ? (float)$g['sem2_uas'] : 0,
                        'sem2_input_type' => trim((string)($g['sem2_input_type'] ?? 'COMPONENT')),
                        'sem2_submitted' => !empty($g['sem2_submitted']),
                    );
                    siakad_mysql_upsert_row($pdo, 'grades', $normalized);
                    $count++;
                }
                siakad_mysql_touch_metadata($pdo, 'grades');
                if ($count > 0) {
                    siakad_mysql_enqueue_sync($pdo, 'SAVE_GRADES', $gradesArray, $actor, null);
                }
                $response = array('success' => true, 'count' => $count);
                break;
            }

            case 'UPDATE_STATUS': {
                $id = is_array($payload) && isset($payload['id']) ? trim((string)$payload['id']) : '';
                $status = is_array($payload) && isset($payload['status']) ? strtoupper(trim((string)$payload['status'])) : '';
                $existing = siakad_mysql_find_row_by_id($pdo, 'class_subjects', $id);
                if (!$existing) {
                    $pdo->rollBack();
                    return array('success' => false, 'message' => 'ID not found');
                }
                $existing['status'] = $status;
                siakad_mysql_upsert_row($pdo, 'class_subjects', $existing);
                siakad_mysql_touch_metadata($pdo, 'class_subjects');
                siakad_mysql_enqueue_sync($pdo, 'UPDATE_STATUS', array('id' => $id, 'status' => $status), $actor, 'CS_STATUS:' . $id);
                break;
            }

            case 'BULK_UPDATE_STATUS': {
                $ids = is_array($payload) && isset($payload['ids']) && is_array($payload['ids']) ? $payload['ids'] : array();
                $status = is_array($payload) && isset($payload['status']) ? strtoupper(trim((string)$payload['status'])) : '';
                $updated = 0;
                foreach ($ids as $rawId) {
                    $id = trim((string)$rawId);
                    if ($id === '') continue;
                    $existing = siakad_mysql_find_row_by_id($pdo, 'class_subjects', $id);
                    if ($existing) {
                        $existing['status'] = $status;
                        siakad_mysql_upsert_row($pdo, 'class_subjects', $existing);
                        $updated++;
                    }
                }
                if ($updated > 0) {
                    siakad_mysql_touch_metadata($pdo, 'class_subjects');
                    siakad_mysql_enqueue_sync($pdo, 'BULK_UPDATE_STATUS', array('ids' => $ids, 'status' => $status), $actor, null);
                }
                $response = array('success' => true, 'count' => $updated);
                break;
            }

            case 'UPDATE_CLASS_SUBJECT': {
                $id = is_array($payload) && isset($payload['id']) ? trim((string)$payload['id']) : '';
                $existing = siakad_mysql_find_row_by_id($pdo, 'class_subjects', $id);
                if (!$existing) {
                    $pdo->rollBack();
                    return array('success' => false, 'message' => 'Class subject ID not found');
                }
                if (array_key_exists('lecturerId', $payload)) {
                    $lec1 = trim((string)$payload['lecturerId']);
                    if ($lec1 !== '') {
                        $existing['lecturerId'] = $lec1;
                    }
                }
                if (array_key_exists('lecturerIdSem2', $payload)) {
                    $lec2 = trim((string)$payload['lecturerIdSem2']);
                    if ($lec2 !== '' && strtolower($lec2) !== strtolower(trim((string)($existing['lecturerId'] ?? '')))) {
                        $existing['lecturerIdSem2'] = $lec2;
                    } else {
                        $existing['lecturerIdSem2'] = '';
                    }
                }
                if (array_key_exists('status', $payload) && trim((string)$payload['status']) !== '') {
                    $existing['status'] = strtoupper(trim((string)$payload['status']));
                }
                siakad_mysql_upsert_row($pdo, 'class_subjects', $existing);
                siakad_mysql_touch_metadata($pdo, 'class_subjects');
                siakad_mysql_enqueue_sync(
                    $pdo,
                    'UPDATE_CLASS_SUBJECT',
                    array(
                        'id' => $existing['id'],
                        'lecturerId' => (string)($existing['lecturerId'] ?? ''),
                        'lecturerIdSem2' => (string)($existing['lecturerIdSem2'] ?? ''),
                        'status' => (string)($existing['status'] ?? 'DRAFT'),
                    ),
                    $actor,
                    'CS_UPD:' . $id
                );
                $response = array('success' => true, 'data' => $existing);
                break;
            }

            case 'SAVE_SUBJECT_STUDENT_LECTURERS': {
                if (!is_array($payload)) {
                    $pdo->rollBack();
                    return array('success' => false, 'message' => 'Payload kelompok pengampu tidak valid.');
                }
                $academicYearId = trim((string)($payload['academicYearId'] ?? ''));
                $masterSubjectId = trim((string)($payload['masterSubjectId'] ?? ''));
                $rawCsIds = isset($payload['classSubjectIds']) && is_array($payload['classSubjectIds']) ? $payload['classSubjectIds'] : array();
                $rawAssignments = isset($payload['assignments']) && is_array($payload['assignments']) ? $payload['assignments'] : array();

                $cleanCsIds = array();
                foreach ($rawCsIds as $cid) {
                    $s = trim((string)$cid);
                    if ($s !== '') $cleanCsIds[$s] = true;
                }
                foreach ($rawAssignments as $a) {
                    if (is_array($a) && !empty($a['classSubjectId'])) {
                        $cleanCsIds[trim((string)$a['classSubjectId'])] = true;
                    }
                }
                $csIdList = array_keys($cleanCsIds);
                sort($csIdList);

                if (count($csIdList) > 0) {
                    $placeholders = implode(',', array_fill(0, count($csIdList), '?'));
                    $delStmt = $pdo->prepare("DELETE FROM `siakad_subject_student_lecturers` WHERE `class_subject_id` IN ({$placeholders})");
                    $delStmt->execute($csIdList);
                }

                $nowIso = gmdate('c');
                $normalizedList = array();
                foreach ($rawAssignments as $a) {
                    if (!is_array($a)) continue;
                    $csId = trim((string)($a['classSubjectId'] ?? ''));
                    $enrId = trim((string)($a['enrollmentId'] ?? ''));
                    $stuId = trim((string)($a['studentId'] ?? ''));
                    $lecId = trim((string)($a['lecturerId'] ?? ''));
                    $lecId2 = trim((string)($a['lecturerIdSem2'] ?? ''));
                    if ($csId === '' || $enrId === '' || $lecId === '') continue;
                    if (strtolower($lecId2) === strtolower($lecId)) {
                        $lecId2 = '';
                    }
                    $norm = array(
                        'id' => 'SSL_' . $csId . '_' . $enrId,
                        'academicYearId' => trim((string)($a['academicYearId'] ?? $academicYearId)),
                        'masterSubjectId' => trim((string)($a['masterSubjectId'] ?? $masterSubjectId)),
                        'classSubjectId' => $csId,
                        'enrollmentId' => $enrId,
                        'studentId' => $stuId,
                        'lecturerId' => $lecId,
                        'lecturerIdSem2' => $lecId2,
                        'updatedAt' => $nowIso,
                    );
                    siakad_mysql_upsert_row($pdo, 'subject_student_lecturers', $norm);
                    $normalizedList[] = $norm;
                }

                siakad_mysql_touch_metadata($pdo, 'subject_student_lecturers');
                $syncPayload = array(
                    'academicYearId' => $academicYearId,
                    'masterSubjectId' => $masterSubjectId,
                    'classSubjectIds' => $csIdList,
                    'assignments' => $normalizedList,
                );
                $dedupeKey = 'SSL_SAVE:' . $academicYearId . ':' . $masterSubjectId . ':' . md5(implode(',', $csIdList));
                siakad_mysql_enqueue_sync($pdo, 'SAVE_SUBJECT_STUDENT_LECTURERS', $syncPayload, $actor, $dedupeKey);
                $response = array('success' => true, 'count' => count($normalizedList));
                break;
            }

            case 'UPDATE_YEAR_STATUS': {
                $id = is_array($payload) && isset($payload['id']) ? trim((string)$payload['id']) : '';
                $sem = is_array($payload) && isset($payload['sem']) ? intval($payload['sem']) : 1;
                $val = is_array($payload) && !empty($payload['val']);
                $existing = siakad_mysql_find_row_by_id($pdo, 'academic_years', $id);
                if (!$existing) {
                    $pdo->rollBack();
                    return array('success' => false, 'message' => 'ID not found');
                }
                if ($sem === 1) {
                    $existing['isSem1Active'] = $val;
                } else {
                    $existing['isSem2Active'] = $val;
                }
                siakad_mysql_upsert_row($pdo, 'academic_years', $existing);
                siakad_mysql_touch_metadata($pdo, 'academic_years');
                siakad_mysql_enqueue_sync(
                    $pdo,
                    'UPDATE_YEAR_STATUS',
                    array('id' => $id, 'sem' => $sem, 'val' => $val),
                    $actor,
                    'YEAR_SEM:' . $id . ':' . $sem
                );
                break;
            }

            case 'UPDATE_MASTER_SUBJECT': {
                $id = is_array($payload) && isset($payload['id']) ? trim((string)$payload['id']) : '';
                $existing = siakad_mysql_find_row_by_id($pdo, 'master_subjects', $id);
                if (!$existing) {
                    $pdo->rollBack();
                    return array('success' => false, 'message' => 'Subject ID not found');
                }
                $existing['name'] = trim((string)($payload['name'] ?? $existing['name'] ?? ''));
                $existing['sks'] = intval($payload['sks'] ?? $existing['sks'] ?? 0);
                siakad_mysql_upsert_row($pdo, 'master_subjects', $existing);
                siakad_mysql_touch_metadata($pdo, 'master_subjects');
                siakad_mysql_enqueue_sync($pdo, 'UPDATE_MASTER_SUBJECT', $existing, $actor, 'MASTER_SUBJ:' . $id);
                break;
            }

            case 'UPDATE_USER': {
                $id = is_array($payload) && isset($payload['id']) ? trim((string)$payload['id']) : '';
                $existing = siakad_mysql_find_user($pdo, $id);
                if (!$existing) {
                    $pdo->rollBack();
                    return array('success' => false, 'message' => 'User not found');
                }
                if (array_key_exists('name', $payload)) $existing['name'] = trim((string)$payload['name']);
                if (array_key_exists('role', $payload)) $existing['role'] = strtoupper(trim((string)$payload['role']));
                if (array_key_exists('gender', $payload)) $existing['gender'] = strtoupper(trim((string)$payload['gender']));
                if (array_key_exists('status', $payload)) $existing['status'] = strtoupper(trim((string)$payload['status']));
                siakad_mysql_upsert_row($pdo, 'users', $existing);
                siakad_mysql_touch_metadata($pdo, 'users');
                siakad_mysql_enqueue_sync(
                    $pdo,
                    'UPDATE_USER',
                    array(
                        'id' => $existing['id'],
                        'name' => $existing['name'],
                        'role' => $existing['role'],
                        'gender' => $existing['gender'],
                        'status' => $existing['status'],
                    ),
                    $actor,
                    'USER_UPD:' . strtolower((string)$existing['id'])
                );
                break;
            }

            case 'BULK_CREATE_USERS': {
                $usersArray = is_array($payload) ? $payload : array();
                foreach ($usersArray as $u) {
                    if (!is_array($u)) continue;
                    $row = array(
                        'id' => trim((string)($u['id'] ?? '')),
                        'password' => trim((string)($u['password'] ?? '')),
                        'name' => trim((string)($u['name'] ?? '')),
                        'role' => strtoupper(trim((string)($u['role'] ?? 'STUDENT'))),
                        'gender' => strtoupper(trim((string)($u['gender'] ?? 'MALE'))),
                        'status' => strtoupper(trim((string)($u['status'] ?? 'ACTIVE'))),
                        'must_change_password' => strtoupper(trim((string)($u['must_change_password'] ?? 'TRUE'))),
                    );
                    if ($row['id'] !== '') {
                        siakad_mysql_upsert_row($pdo, 'users', $row);
                    }
                }
                siakad_mysql_touch_metadata($pdo, 'users');
                siakad_mysql_enqueue_sync($pdo, 'BULK_CREATE_USERS', $usersArray, $actor, null);
                break;
            }

            case 'CREATE_GENERIC': {
                $sheet = is_array($payload) && isset($payload['sheet']) ? trim((string)$payload['sheet']) : '';
                $items = is_array($payload) && isset($payload['data']) && is_array($payload['data']) ? $payload['data'] : array();
                $tableMap = siakad_mysql_entity_table_map();
                if (!isset($tableMap[$sheet])) {
                    $pdo->rollBack();
                    return array('success' => false, 'message' => 'Sheet not found: ' . $sheet);
                }
                foreach ($items as $item) {
                    if (is_array($item)) {
                        siakad_mysql_upsert_row($pdo, $sheet, $item);
                    }
                }
                siakad_mysql_touch_metadata($pdo, $sheet);
                siakad_mysql_enqueue_sync($pdo, 'CREATE_GENERIC', array('sheet' => $sheet, 'data' => $items), $actor, null);
                break;
            }

            case 'DELETE_GENERIC': {
                $sheet = is_array($payload) && isset($payload['sheet']) ? trim((string)$payload['sheet']) : '';
                $id = is_array($payload) && isset($payload['id']) ? trim((string)$payload['id']) : '';
                $tableMap = siakad_mysql_entity_table_map();
                if (!isset($tableMap[$sheet])) {
                    $pdo->rollBack();
                    return array('success' => false, 'message' => 'Sheet not found');
                }
                $deleted = siakad_mysql_delete_row($pdo, $sheet, $id);
                if (!$deleted) {
                    $pdo->rollBack();
                    return array('success' => false, 'message' => 'ID not found');
                }
                siakad_mysql_touch_metadata($pdo, $sheet);
                siakad_mysql_enqueue_sync($pdo, 'DELETE_GENERIC', array('sheet' => $sheet, 'id' => $id), $actor, null);
                break;
            }

            case 'SUBMIT_EDIT_REQUEST': {
                if (!is_array($payload)) {
                    $pdo->rollBack();
                    return array('success' => false, 'message' => 'Payload tidak valid.');
                }
                $row = array(
                    'id' => trim((string)($payload['id'] ?? '')),
                    'classSubjectId' => trim((string)($payload['classSubjectId'] ?? '')),
                    'lecturerId' => trim((string)($payload['lecturerId'] ?? '')),
                    'academicYearId' => trim((string)($payload['academicYearId'] ?? '')),
                    'semester' => intval($payload['semester'] ?? 1),
                    'status' => strtoupper(trim((string)($payload['status'] ?? 'PENDING'))),
                    'requestedAt' => trim((string)($payload['requestedAt'] ?? gmdate('c'))),
                    'respondedAt' => trim((string)($payload['respondedAt'] ?? '')),
                    'notes' => (string)($payload['notes'] ?? ''),
                );
                if (isset($payload['isRemidi'])) {
                    $row['isRemidi'] = !empty($payload['isRemidi']);
                }
                siakad_mysql_upsert_row($pdo, 'grade_edit_requests', $row);
                siakad_mysql_touch_metadata($pdo, 'grade_edit_requests');
                siakad_mysql_enqueue_sync($pdo, 'SUBMIT_EDIT_REQUEST', $row, $actor, null);
                $response = array('success' => true, 'id' => $row['id']);
                break;
            }

            case 'RESPOND_EDIT_REQUEST': {
                $id = is_array($payload) && isset($payload['id']) ? trim((string)$payload['id']) : '';
                $existing = siakad_mysql_find_row_by_id($pdo, 'grade_edit_requests', $id);
                if (!$existing) {
                    $pdo->rollBack();
                    return array('success' => false, 'message' => 'Request ID not found');
                }
                $status = strtoupper(trim((string)($payload['status'] ?? 'APPROVED')));
                $respondedAt = trim((string)($payload['respondedAt'] ?? gmdate('c')));
                $existing['status'] = $status;
                $existing['respondedAt'] = $respondedAt;
                siakad_mysql_upsert_row($pdo, 'grade_edit_requests', $existing);
                siakad_mysql_touch_metadata($pdo, 'grade_edit_requests');
                siakad_mysql_enqueue_sync(
                    $pdo,
                    'RESPOND_EDIT_REQUEST',
                    array('id' => $id, 'status' => $status, 'respondedAt' => $respondedAt),
                    $actor,
                    'EDIT_REQ:' . $id
                );
                break;
            }

            case 'SAVE_REMIDI_SETTINGS': {
                $yearId = is_array($payload) && isset($payload['academicYearId']) ? trim((string)$payload['academicYearId']) : '';
                if ($yearId === '') {
                    $pdo->rollBack();
                    return array('success' => false, 'message' => 'academicYearId kosong.');
                }
                $row = array(
                    'academicYearId' => $yearId,
                    'isInputOpen' => !empty($payload['isInputOpen']),
                    'isPublished' => !empty($payload['isPublished']),
                );
                siakad_mysql_upsert_row($pdo, 'remidi_settings', $row);
                siakad_mysql_touch_metadata($pdo, 'remidi_settings');
                siakad_mysql_enqueue_sync($pdo, 'SAVE_REMIDI_SETTINGS', $row, $actor, 'REMIDI_SET:' . $yearId);
                break;
            }

            case 'SAVE_REMIDI_RECORDS': {
                $recordsArray = is_array($payload) ? $payload : array();
                $normalizedList = array();
                foreach ($recordsArray as $r) {
                    if (!is_array($r)) continue;
                    $id = trim((string)($r['id'] ?? ''));
                    if ($id === '') continue;
                    $hasRemidiScore = array_key_exists('remidiScore', $r) && $r['remidiScore'] !== null && $r['remidiScore'] !== '';
                    $norm = array(
                        'id' => $id,
                        'academicYearId' => trim((string)($r['academicYearId'] ?? '')),
                        'classId' => trim((string)($r['classId'] ?? '')),
                        'classSubjectId' => trim((string)($r['classSubjectId'] ?? '')),
                        'studentId' => trim((string)($r['studentId'] ?? '')),
                        'semester' => intval($r['semester'] ?? 1),
                        'initialScore' => is_numeric($r['initialScore'] ?? null) ? (float)$r['initialScore'] : 0,
                        'remidiScore' => $hasRemidiScore ? (float)$r['remidiScore'] : '',
                        'isEligible' => !empty($r['isEligible']),
                        'notes' => trim((string)($r['notes'] ?? '')),
                        'updatedAt' => trim((string)($r['updatedAt'] ?? gmdate('c'))),
                    );
                    siakad_mysql_upsert_row($pdo, 'remidi_records', $norm);
                    $normalizedList[] = $norm;
                }
                siakad_mysql_touch_metadata($pdo, 'remidi_records');

                $dedupeKey = null;
                if (count($normalizedList) === 1) {
                    $singleId = $normalizedList[0]['id'];
                    if (strpos($singleId, 'EXAMPAPER_') === 0) {
                        $dedupeKey = 'EXAMPAPER:' . $singleId;
                    } elseif (strpos($singleId, 'EXAMSETTINGS_') === 0) {
                        $dedupeKey = 'EXAMSETTINGS:' . $singleId;
                    }
                }
                if (count($normalizedList) > 0) {
                    siakad_mysql_enqueue_sync($pdo, 'SAVE_REMIDI_RECORDS', $normalizedList, $actor, $dedupeKey);
                }
                $response = array('success' => true, 'count' => count($normalizedList));
                break;
            }

            case 'SAVE_ADMIN_WHATSAPP': {
                $nowIso = is_array($payload) && !empty($payload['updatedAt']) ? trim((string)$payload['updatedAt']) : gmdate('c');
                $defs = array(
                    array('key' => 'adminPutraPhone', 'role_label' => 'Admin Nilai Putra (مسؤول الدرجات - البنين)', 'phone' => siakad_mysql_normalize_wa_phone($payload['adminPutraPhone'] ?? '')),
                    array('key' => 'adminPutriPhone', 'role_label' => 'Admin Nilai Putri (مسؤولة الدرجات - البنات)', 'phone' => siakad_mysql_normalize_wa_phone($payload['adminPutriPhone'] ?? '')),
                    array('key' => 'adminSoalPutraPhone', 'role_label' => 'Admin Soal Putra (مسؤول الأسئلة - البنين)', 'phone' => siakad_mysql_normalize_wa_phone($payload['adminSoalPutraPhone'] ?? '')),
                    array('key' => 'adminSoalPutriPhone', 'role_label' => 'Admin Soal Putri (مسؤولة الأسئلة - البنات)', 'phone' => siakad_mysql_normalize_wa_phone($payload['adminSoalPutriPhone'] ?? '')),
                );
                foreach ($defs as $item) {
                    $item['updatedAt'] = $nowIso;
                    siakad_mysql_upsert_row($pdo, 'admin_whatsapp', $item);
                }
                siakad_mysql_touch_metadata($pdo, 'admin_whatsapp');
                $syncPayload = array(
                    'adminPutraPhone' => $defs[0]['phone'],
                    'adminPutriPhone' => $defs[1]['phone'],
                    'adminSoalPutraPhone' => $defs[2]['phone'],
                    'adminSoalPutriPhone' => $defs[3]['phone'],
                    'updatedAt' => $nowIso,
                );
                siakad_mysql_enqueue_sync($pdo, 'SAVE_ADMIN_WHATSAPP', $syncPayload, $actor, 'ADMIN_WA:GLOBAL');
                $response = array('success' => true, 'updatedAt' => $nowIso);
                break;
            }

            default:
                $pdo->rollBack();
                return array('success' => false, 'message' => 'Aksi MySQL tidak dikenali: ' . $action);
        }

        $pdo->commit();
        return $response;
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }
}

function siakad_mysql_gas_post($gasUrl, $postBody, $timeoutSec = 25) {
    if (function_exists('curl_init')) {
        $ch = curl_init($gasUrl);
        curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
        curl_setopt($ch, CURLOPT_FOLLOWLOCATION, true);
        curl_setopt($ch, CURLOPT_MAXREDIRS, 5);
        curl_setopt($ch, CURLOPT_TIMEOUT, $timeoutSec);
        curl_setopt($ch, CURLOPT_CONNECTTIMEOUT, 10);
        curl_setopt($ch, CURLOPT_SSL_VERIFYPEER, true);
        curl_setopt($ch, CURLOPT_SSL_VERIFYHOST, 2);
        curl_setopt($ch, CURLOPT_POST, true);
        curl_setopt($ch, CURLOPT_POSTFIELDS, $postBody);
        curl_setopt($ch, CURLOPT_HTTPHEADER, array(
            'Content-Type: text/plain;charset=utf-8',
            'Accept: application/json'
        ));
        $resp = curl_exec($ch);
        $code = intval(curl_getinfo($ch, CURLINFO_HTTP_CODE));
        curl_close($ch);
        if ($resp !== false && $code >= 200 && $code < 400) {
            return $resp;
        }
        return null;
    }

    $ctx = stream_context_create(array(
        'http' => array(
            'method' => 'POST',
            'timeout' => $timeoutSec,
            'follow_location' => 1,
            'max_redirects' => 5,
            'ignore_errors' => true,
            'header' => "Content-Type: text/plain;charset=utf-8\r\nAccept: application/json\r\n",
            'content' => $postBody,
        ),
        'ssl' => array(
            'verify_peer' => true,
            'verify_peer_name' => true,
        ),
    ));
    $resp = @file_get_contents($gasUrl, false, $ctx);
    return $resp !== false ? $resp : null;
}

function siakad_mysql_get_sync_stats(PDO $pdo) {
    $stats = array('pending' => 0, 'done' => 0, 'failed' => 0);
    $stmt = $pdo->query("SELECT `status`, COUNT(*) AS cnt FROM `siakad_sync_queue` GROUP BY `status`");
    while ($r = $stmt->fetch(PDO::FETCH_ASSOC)) {
        $st = (string)$r['status'];
        if (isset($stats[$st])) {
            $stats[$st] = intval($r['cnt']);
        }
    }
    return $stats;
}

/**
 * Pekerja antrean backup 1-arah (MySQL -> Google Sheets) dengan file lock non-blocking agar tidak bentrok antar Cron Job.
 */
function siakad_mysql_process_sync_queue(PDO $pdo, $gasUrl, $apiSecret, $lockFile, $maxItems = 25, $maxSeconds = 25) {
    $summary = array(
        'ok' => true,
        'locked' => false,
        'processed' => 0,
        'succeeded' => 0,
        'failed' => 0,
        'remaining' => 0,
    );

    if ($gasUrl === '' || $apiSecret === '') {
        $summary['ok'] = false;
        return $summary;
    }

    $lockDir = dirname($lockFile);
    if (!is_dir($lockDir)) {
        @mkdir($lockDir, 0700, true);
    }
    $fp = @fopen($lockFile, 'c+');
    if (!$fp) {
        $summary['ok'] = false;
        return $summary;
    }
    if (!@flock($fp, LOCK_EX | LOCK_NB)) {
        @fclose($fp);
        $summary['locked'] = true;
        return $summary;
    }
    @chmod($lockFile, 0600);

    $started = microtime(true);
    try {
        $limit = max(1, min(100, intval($maxItems)));
        $stmt = $pdo->prepare(
            "SELECT `id`, `action`, `payload_json`, `actor_json`, `attempts`
             FROM `siakad_sync_queue`
             WHERE `status` = 'pending'
               AND (`next_retry_at` IS NULL OR `next_retry_at` <= UTC_TIMESTAMP())
             ORDER BY `id` ASC
             LIMIT ?"
        );
        $stmt->bindValue(1, $limit, PDO::PARAM_INT);
        $stmt->execute();
        $rows = $stmt->fetchAll(PDO::FETCH_ASSOC);

        foreach ($rows as $item) {
            if ((microtime(true) - $started) >= $maxSeconds) {
                break;
            }
            $summary['processed']++;
            $itemId = intval($item['id']);
            $action = (string)$item['action'];
            $payload = @json_decode((string)$item['payload_json'], true);
            $actor = !empty($item['actor_json']) ? @json_decode((string)$item['actor_json'], true) : null;
            $attempts = intval($item['attempts']) + 1;

            $envelope = array(
                'apiSecret' => $apiSecret,
                '_actor' => $actor,
                'action' => $action,
                'payload' => $payload,
            );
            $rawResp = siakad_mysql_gas_post($gasUrl, json_encode($envelope, JSON_UNESCAPED_UNICODE), 25);
            $parsed = $rawResp !== null ? @json_decode($rawResp, true) : null;
            $nowSql = siakad_mysql_now_sql();

            if (is_array($parsed) && !empty($parsed['success'])) {
                $upd = $pdo->prepare(
                    "UPDATE `siakad_sync_queue`
                     SET `status` = 'done', `attempts` = ?, `last_error` = NULL, `next_retry_at` = NULL, `updated_at` = ?
                     WHERE `id` = ?"
                );
                $upd->execute(array($attempts, $nowSql, $itemId));
                $summary['succeeded']++;
            } else {
                $errMsg = is_array($parsed) && isset($parsed['message'])
                    ? (string)$parsed['message']
                    : 'Tidak ada respons sukses dari Google Apps Script.';
                if (strlen($apiSecret) >= 4) {
                    $errMsg = str_replace($apiSecret, '[REDACTED]', $errMsg);
                }
                $errMsg = substr($errMsg, 0, 500);

                if ($attempts >= 8) {
                    $upd = $pdo->prepare(
                        "UPDATE `siakad_sync_queue`
                         SET `status` = 'failed', `attempts` = ?, `last_error` = ?, `next_retry_at` = NULL, `updated_at` = ?
                         WHERE `id` = ?"
                    );
                    $upd->execute(array($attempts, $errMsg, $nowSql, $itemId));
                } else {
                    $backoffMinutes = array(1 => 2, 2 => 5, 3 => 10, 4 => 20, 5 => 30, 6 => 45, 7 => 60);
                    $delayMin = isset($backoffMinutes[$attempts]) ? $backoffMinutes[$attempts] : 15;
                    $nextRetry = gmdate('Y-m-d H:i:s', time() + ($delayMin * 60));
                    $upd = $pdo->prepare(
                        "UPDATE `siakad_sync_queue`
                         SET `status` = 'pending', `attempts` = ?, `last_error` = ?, `next_retry_at` = ?, `updated_at` = ?
                         WHERE `id` = ?"
                    );
                    $upd->execute(array($attempts, $errMsg, $nextRetry, $nowSql, $itemId));
                }
                $summary['failed']++;
            }
        }

        // Bersihkan riwayat antrean sukses yang sudah lebih dari 7 hari
        $pdo->exec("DELETE FROM `siakad_sync_queue` WHERE `status` = 'done' AND `updated_at` < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 7 DAY)");

        $remStmt = $pdo->query("SELECT COUNT(*) AS cnt FROM `siakad_sync_queue` WHERE `status` = 'pending'");
        $remRow = $remStmt->fetch(PDO::FETCH_ASSOC);
        $summary['remaining'] = $remRow ? intval($remRow['cnt']) : 0;
    } finally {
        @flock($fp, LOCK_UN);
        @fclose($fp);
    }

    return $summary;
}

