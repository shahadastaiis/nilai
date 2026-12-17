/* 
  SIAKAD جامعة الإمام الشافعي - Backend Script v5.0 (High-Concurrency Edition)
  Pembaruan:
  1. RAM Cache Layer (CacheService.getScriptCache()) seperti arsitektur Google Sheets/Docs
     sehingga ratusan/ribuan pembaca (GET_ALL, METADATA, GET_ENTITY) dilayani langsung dari RAM
     tanpa membebani SpreadsheetApp.
  2. Auto-Invalidation Cache instan setiap kali ada perubahan data (doPost).
  3. Batch Write Optimization (Single setValues) pada handleSaveGrades & handleSaveRemidiRecords
     (20x lebih cepat, mencegah antrean LockService macet saat banyak dosen simpan bersamaan).
  4. Penyelarasan format 10 kolom pada sheet 'grades' & dukungan UPDATE_USER.
*/

// --- KONFIGURASI TEMPLATE GOOGLE DOCS (MAHASISWA) ---
const TEMPLATE_ID_SINGLE = '1nBufIVZdzTzuRHwFCjYzJN3bJwZHt_BBdaXdTWIDYfY'; 
const TEMPLATE_ID_YEARLY = '1Fw8zsjFev6fdsfH6u-W1VFBY9c2WGg9JGau0jrnSywE'; 

// --- KONFIGURASI TEMPLATE GOOGLE DOCS (DOSEN) ---
const TEMPLATE_ID_LECTURER_SINGLE = '1hGMJQxaJr_3JbZpuD4u3rjsXPJs9OVLAubDq9oNc7KA';
const TEMPLATE_ID_LECTURER_YEARLY = '1fKv2IWZMrucobbdZQdCUmsBhSxSl4R_-woihmhPY1l0';

// --- KONFIGURASI TEMPLATE GOOGLE DOCS (SOAL UJIAN 1 HALAMAN A4) ---
const TEMPLATE_ID_EXAM = ''; // Bisa diisi di sini atau langsung ditempelkan melalui menu Pengaturan Template di halaman Admin website


// --- KONFIGURASI RAM CACHE (Google CacheService) ---
const CACHE_TTL_SECONDS = 300; // 5 menit di RAM (otomatis di-reset instan saat ada perubahan POST)
const CACHE_PREFIX = 'SIAKAD_V5_';

function getCacheItem(key) {
  try {
    const cache = CacheService.getScriptCache();
    const raw = cache.get(CACHE_PREFIX + key);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch (e) {
    return null;
  }
}

function setCacheItem(key, dataObj) {
  try {
    const str = JSON.stringify(dataObj);
    // Batas per-key Google CacheService adalah 100KB (~95.000 karakter aman)
    if (str.length < 92000) {
      const cache = CacheService.getScriptCache();
      cache.put(CACHE_PREFIX + key, str, CACHE_TTL_SECONDS);
    }
  } catch (e) {
    // Abaikan jika melebihi batas ukuran cache
  }
}

const ALL_DATA_TABLES = [
  'users', 'academic_years', 'master_subjects', 'classes', 
  'class_subjects', 'subject_student_lecturers', 'student_enrollments', 'grades', 'grade_edit_requests',
  'remidi_settings', 'remidi_records', 'exam_papers', 'admin_whatsapp'
];

function invalidateSheetCache(sheetName) {
  try {
    const cache = CacheService.getScriptCache();
    const keysToRemove = [
      CACHE_PREFIX + 'METADATA',
      CACHE_PREFIX + 'GET_ALL'
    ];
    if (sheetName) {
      keysToRemove.push(CACHE_PREFIX + 'ENTITY_' + String(sheetName).trim());
    } else {
      ALL_DATA_TABLES.forEach(function(t) {
        keysToRemove.push(CACHE_PREFIX + 'ENTITY_' + t);
      });
    }
    cache.removeAll(keysToRemove);
  } catch (e) {
    // ignore
  }
}

// ==========================================
// 1. SECURITY LAYER 2 (API_SECRET & _actor) + CORE HANDLERS
// ==========================================

function constantTimeEqual(a, b) {
  const s1 = String(a || '');
  const s2 = String(b || '');
  if (s1.length === 0 || s1.length !== s2.length) return false;
  let diff = 0;
  for (let i = 0; i < s1.length; i++) {
    diff |= s1.charCodeAt(i) ^ s2.charCodeAt(i);
  }
  return diff === 0;
}

function verifyApiSecret(providedSecret) {
  const expected = PropertiesService.getScriptProperties().getProperty('API_SECRET');
  if (!expected || String(expected).trim().length < 16) {
    return {
      ok: false,
      message: 'API_SECRET belum dikonfigurasi pada Script Properties Google Apps Script.'
    };
  }
  if (!constantTimeEqual(String(providedSecret || '').trim(), String(expected).trim())) {
    return {
      ok: false,
      message: 'Unauthorized: API_SECRET tidak valid.'
    };
  }
  return { ok: true };
}

function verifyActorPermission(action, payload, actor) {
  if (!actor || !actor.id || !actor.role) {
    return { ok: false, message: 'Identitas aktor terverifikasi tidak ditemukan.' };
  }
  const role = String(actor.role).trim().toUpperCase();
  const actorIdLower = String(actor.id).trim().toLowerCase();
  const isSuperAdmin = role === 'ADMIN';
  const isAdminPutri = role === 'ADMIN_PUTRI';
  const isAnyGradeAdmin = isSuperAdmin || isAdminPutri;
  const isAnyExamAdmin = isSuperAdmin || role === 'ADMIN_SOAL' || role === 'ADMIN_SOAL_PUTRI';

  if (action === 'CHANGE_PASSWORD') {
    const targetId = String((payload && payload.id) || '').trim().toLowerCase();
    if (!targetId) return { ok: false, message: 'ID pengguna kosong.' };
    if (targetId === actorIdLower || isAnyGradeAdmin) return { ok: true };
    return { ok: false, message: 'Akses ditolak: tidak boleh mengubah kata sandi pengguna lain.' };
  }

  if (role === 'STUDENT') {
    return { ok: false, message: 'Akses ditolak: Mahasiswa tidak memiliki hak tulis.' };
  }

  const adminOnlyActions = [
    'UPDATE_STATUS', 'BULK_UPDATE_STATUS', 'UPDATE_CLASS_SUBJECT',
    'SAVE_SUBJECT_STUDENT_LECTURERS', 'UPDATE_YEAR_STATUS',
    'UPDATE_MASTER_SUBJECT', 'UPDATE_USER', 'BULK_CREATE_USERS',
    'CREATE_GENERIC', 'DELETE_GENERIC', 'RESPOND_EDIT_REQUEST',
    'SAVE_REMIDI_SETTINGS', 'SYNC_RECAP_SHEET', 'SAVE_ADMIN_WHATSAPP'
  ];
  if (adminOnlyActions.indexOf(action) !== -1) {
    if (!isAnyGradeAdmin) {
      return { ok: false, message: 'Akses ditolak: hanya Admin yang diizinkan menjalankan ' + action };
    }
    return { ok: true };
  }

  if (action === 'SAVE_GRADES') {
    if (isAnyGradeAdmin) return { ok: true };
    if (role !== 'LECTURER' || !Array.isArray(payload)) {
      return { ok: false, message: 'Akses ditolak untuk SAVE_GRADES.' };
    }
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const csList = getSheetData(ss, 'class_subjects');
    const sslList = getSheetData(ss, 'subject_student_lecturers');
    const ownedMap = {};
    csList.forEach(function(cs) {
      const l1 = String(cs.lecturerId || '').trim().toLowerCase();
      const l2 = String(cs.lecturerIdSem2 || '').trim().toLowerCase();
      if (l1 === actorIdLower || l2 === actorIdLower) {
        ownedMap[String(cs.id || '').trim()] = true;
      }
    });
    const sslOwnedMap = {};
    sslList.forEach(function(ssl) {
      const s1 = String(ssl.lecturerId || '').trim().toLowerCase();
      const s2 = String(ssl.lecturerIdSem2 || '').trim().toLowerCase();
      if (s1 === actorIdLower || s2 === actorIdLower) {
        sslOwnedMap[String(ssl.classSubjectId || '').trim() + '|' + String(ssl.enrollmentId || '').trim()] = true;
      }
    });
    for (let i = 0; i < payload.length; i++) {
      const csId = String((payload[i] && payload[i].classSubjectId) || '').trim();
      const enrId = String((payload[i] && payload[i].enrollmentId) || '').trim();
      if (!ownedMap[csId] && !sslOwnedMap[csId + '|' + enrId]) {
        return { ok: false, message: 'Akses ditolak: bukan dosen pengampu mata kuliah ' + csId };
      }
    }
    return { ok: true };
  }

  if (action === 'SUBMIT_EDIT_REQUEST') {
    if (isAnyGradeAdmin) return { ok: true };
    if (role !== 'LECTURER') return { ok: false, message: 'Akses ditolak.' };
    if (String((payload && payload.lecturerId) || '').trim().toLowerCase() !== actorIdLower) {
      return { ok: false, message: 'Akses ditolak: lecturerId tidak sesuai aktor.' };
    }
    return { ok: true };
  }

  if (action === 'SAVE_REMIDI_RECORDS') {
    if (!Array.isArray(payload)) return { ok: false, message: 'Payload tidak valid.' };
    if (isSuperAdmin) return { ok: true };
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const csList = getSheetData(ss, 'class_subjects');
    const sslList = getSheetData(ss, 'subject_student_lecturers');
    const ownedMap = {};
    csList.forEach(function(cs) {
      const l1 = String(cs.lecturerId || '').trim().toLowerCase();
      const l2 = String(cs.lecturerIdSem2 || '').trim().toLowerCase();
      if (l1 === actorIdLower || l2 === actorIdLower) {
        ownedMap[String(cs.id || '').trim()] = true;
      }
    });
    const sslStuOwnedMap = {};
    sslList.forEach(function(ssl) {
      const s1 = String(ssl.lecturerId || '').trim().toLowerCase();
      const s2 = String(ssl.lecturerIdSem2 || '').trim().toLowerCase();
      if (s1 === actorIdLower || s2 === actorIdLower) {
        sslStuOwnedMap[String(ssl.classSubjectId || '').trim() + '|' + String(ssl.studentId || '').trim().toLowerCase()] = true;
      }
    });
    for (let i = 0; i < payload.length; i++) {
      const rec = payload[i] || {};
      const rid = String(rec.id || '').trim();
      if (rid.indexOf('EXAMSETTINGS_') === 0) {
        if (!isAnyExamAdmin && !isAdminPutri) {
          return { ok: false, message: 'Akses ditolak untuk mengubah pengaturan soal.' };
        }
      } else if (role === 'LECTURER') {
        const csId = String(rec.classSubjectId || '').trim();
        const stuLow = String(rec.studentId || '').trim().toLowerCase();
        if (rid.indexOf('EXAMPAPER_') === 0) {
          if (!ownedMap[csId]) {
            return { ok: false, message: 'Akses ditolak: bukan pengampu soal ' + csId };
          }
        } else if (!ownedMap[csId] && !sslStuOwnedMap[csId + '|' + stuLow]) {
          return { ok: false, message: 'Akses ditolak: bukan pengampu ' + csId };
        }
      } else if (!isAnyExamAdmin && !isAdminPutri) {
        return { ok: false, message: 'Akses ditolak untuk SAVE_REMIDI_RECORDS.' };
      }
    }
    return { ok: true };
  }

  if (action === 'SYNC_EXAM_SHEETS') {
    if (isAnyExamAdmin || isAdminPutri || role === 'LECTURER') return { ok: true };
    return { ok: false, message: 'Akses ditolak.' };
  }

  return { ok: false, message: 'Aksi tidak diizinkan: ' + action };
}

function doGet(e) {
  try {
    const params = e.parameter || {};
    const authCheck = verifyApiSecret(params.apiSecret);
    if (!authCheck.ok) {
      return jsonResponse({ success: false, code: 'UNAUTHORIZED', message: authCheck.message });
    }

    const action = params.action;
    const forceFresh = params.force === '1' || params.nocache === '1';
    
    if (action === 'METADATA') {
      if (forceFresh) invalidateSheetCache();
      return getMetadata(forceFresh);
    } else if (action === 'GET_ENTITY') {
      if (forceFresh) invalidateSheetCache(params.entity);
      return getEntity(params.entity, forceFresh);
    } else if (action === 'GET_ALL') {
      if (forceFresh) invalidateSheetCache();
      return getAllData(forceFresh);
    } else if (action === 'GENERATE_PDF') {
      const type = params.pdfType || 'DEFAULT';
      const yearId = params.yearId || '';
      return handleGeneratePdfRouter(params.studentId, type, yearId);
    } else if (action === 'GENERATE_LECTURER_PDF') {
      const pdfType = params.pdfType || (Number(params.semester) === 2 ? 'SEM2' : 'SEM1');
      const yearId = params.yearId || '';
      return handleGenerateLecturerPdfRouter(params.classSubjectId, pdfType, yearId);
    } else if (action === 'GENERATE_EXAM_PDF') {
      return handleGenerateExamPdfRouter(params.paperId, params.templateId);
    }
    
    return jsonResponse({ success: false, message: "Invalid Action" });
  } catch (err) {
    console.error("Global Error (doGet):", err);
    return jsonResponse({ success: false, message: "Server Error: " + err.toString() });
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  if (lock.tryLock(30000)) {
    try {
      const body = JSON.parse(e.postData.contents);
      const authCheck = verifyApiSecret(body.apiSecret);
      if (!authCheck.ok) {
        return jsonResponse({ success: false, code: 'UNAUTHORIZED', message: authCheck.message });
      }

      const action = body.action;
      const payload = body.payload;
      const actor = body._actor || null;

      const permCheck = verifyActorPermission(action, payload, actor);
      if (!permCheck.ok) {
        return jsonResponse({ success: false, code: 'FORBIDDEN', message: permCheck.message });
      }
      
      if (action === 'SAVE_GRADES') {
        return handleSaveGrades(payload);
      } else if (action === 'UPDATE_STATUS') {
        return handleUpdateStatus(payload);
      } else if (action === 'UPDATE_CLASS_SUBJECT') {
        return handleUpdateClassSubject(payload);
      } else if (action === 'SAVE_SUBJECT_STUDENT_LECTURERS') {
        return handleSaveSubjectStudentLecturers(payload);
      } else if (action === 'UPDATE_YEAR_STATUS') {
        return handleUpdateYearStatus(payload);
      } else if (action === 'CHANGE_PASSWORD') {
        return handleChangePassword(payload);
      } else if (action === 'UPDATE_USER') {
        return handleUpdateUser(payload);
      } else if (action === 'CREATE_GENERIC') {
        return handleCreateGeneric(payload);
      } else if (action === 'DELETE_GENERIC') {
        return handleDeleteGeneric(payload);
      } else if (action === 'BULK_CREATE_USERS') {
        return handleBulkCreateUsers(payload);
      } else if (action === 'SUBMIT_EDIT_REQUEST') {
        return handleSubmitEditRequest(payload);
      } else if (action === 'RESPOND_EDIT_REQUEST') {
        return handleRespondEditRequest(payload);
      } else if (action === 'UPDATE_MASTER_SUBJECT') {
        return handleUpdateMasterSubject(payload);
      } else if (action === 'BULK_UPDATE_STATUS') {
        return handleBulkUpdateStatus(payload);
      } else if (action === 'SAVE_REMIDI_SETTINGS') {
        return handleSaveRemidiSettings(payload);
      } else if (action === 'SAVE_REMIDI_RECORDS') {
        return handleSaveRemidiRecords(payload);
      } else if (action === 'SYNC_RECAP_SHEET') {
        return handleSyncRecapSheet(payload);
      } else if (action === 'SYNC_EXAM_SHEETS') {
        return handleSyncExamSheets(payload);
      } else if (action === 'SAVE_ADMIN_WHATSAPP') {
        return handleSaveAdminWhatsApp(payload);
      }
      
      return jsonResponse({ success: false, message: "Aksi tidak dikenali: " + action });
    } catch (err) {
      console.error("Global Error (doPost):", err);
      return jsonResponse({ success: false, message: err.toString() });
    } finally {
      SpreadsheetApp.flush();
      lock.releaseLock();
    }
  } else {
    return jsonResponse({ success: false, message: "Server sedang sibuk, silakan coba beberapa saat lagi." });
  }
}

// ==========================================
// 2. METADATA ENGINE (RAM Cached + Sheet Timestamp)
// ==========================================

function readMetadataObject(ss, forceFresh) {
  if (!forceFresh) {
    const cached = getCacheItem('METADATA');
    if (cached) return cached;
  }

  const activeSs = ss || SpreadsheetApp.getActiveSpreadsheet();
  const metaSheet = activeSs.getSheetByName('metadata');
  const metadata = {};
  
  if (metaSheet) {
    const data = metaSheet.getDataRange().getValues();
    for (let i = 0; i < data.length; i++) {
      const key = String(data[i][0]).trim();
      const val = Number(data[i][1]) || 0;
      if (key) {
        metadata[key] = val;
      }
    }
  }
  
  const defaultTables = [
    'academic_years', 'classes', 'users', 'master_subjects', 
    'student_enrollments', 'class_subjects', 'subject_student_lecturers', 'grades', 'grade_edit_requests',
    'remidi_settings', 'remidi_records', 'admin_whatsapp'
  ];
  defaultTables.forEach(function(tbl) {
    if (!metadata[tbl]) {
      metadata[tbl] = 0;
    }
  });

  setCacheItem('METADATA', metadata);
  return metadata;
}

function getMetadata(forceFresh) {
  const metadata = readMetadataObject(null, forceFresh);
  return jsonResponse({ metadata: metadata });
}

function updateMetadataTimestamp(sheetName) {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    let metaSheet = ss.getSheetByName('metadata');
    if (!metaSheet) {
      metaSheet = ss.insertSheet('metadata');
    }
    
    const data = metaSheet.getDataRange().getValues();
    const now = new Date().getTime();
    let found = false;
    
    for (let i = 0; i < data.length; i++) {
      if (String(data[i][0]).trim().toLowerCase() === String(sheetName).trim().toLowerCase()) {
        metaSheet.getRange(i + 1, 2).setValue(now);
        found = true;
        break;
      }
    }
    
    if (!found) {
      metaSheet.appendRow([sheetName, now]);
    }

    // Hapus cache tabel terkait agar pembaca berikutnya langsung mendapat data terbaru
    invalidateSheetCache(sheetName);
  } catch (err) {
    console.warn("Gagal memperbarui metadata timestamp untuk " + sheetName + ": " + err.toString());
  }
}

// ==========================================
// 3. DATA READERS (RAM Cached)
// ==========================================

function readEntityArray(sheetName, ss, forceFresh) {
  const cleanName = String(sheetName || '').trim();
  const cacheKey = 'ENTITY_' + cleanName;
  if (!forceFresh) {
    const cached = getCacheItem(cacheKey);
    if (cached) return cached;
  }

  const activeSs = ss || SpreadsheetApp.getActiveSpreadsheet();
  const sheet = activeSs.getSheetByName(cleanName);
  if (!sheet) return [];
  
  const rows = sheet.getDataRange().getValues();
  if (rows.length < 2) {
    setCacheItem(cacheKey, []);
    return [];
  }
  
  const headers = rows[0].map(function(h) { return String(h).trim(); });
  const data = [];
  
  for (let i = 1; i < rows.length; i++) {
    const obj = {};
    for (let j = 0; j < headers.length; j++) {
      obj[headers[j]] = rows[i][j];
    }
    data.push(obj);
  }
  
  setCacheItem(cacheKey, data);
  return data;
}

function getEntity(sheetName, forceFresh) {
  const data = readEntityArray(sheetName, null, forceFresh);
  return jsonResponse({ [sheetName]: data });
}

function getAllData(forceFresh) {
  if (!forceFresh) {
    const cachedAll = getCacheItem('GET_ALL');
    if (cachedAll) {
      return jsonResponse(cachedAll);
    }
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ensureAdminWhatsAppSheetExists(ss);
  ensureSubjectStudentLecturersSheetExists(ss);
  const csSheetForEnsure = ss.getSheetByName('class_subjects');
  if (csSheetForEnsure) ensureClassSubjectsSem2Column(csSheetForEnsure);

  const tables = [
    'users', 'academic_years', 'master_subjects', 'classes', 
    'class_subjects', 'subject_student_lecturers', 'student_enrollments', 'grades', 'grade_edit_requests',
    'remidi_settings', 'remidi_records', 'admin_whatsapp'
  ];
  
  const result = {};
  tables.forEach(function(t) {
    result[t] = readEntityArray(t, ss, forceFresh);
  });
  
  result['metadata'] = readMetadataObject(ss, forceFresh);
  setCacheItem('GET_ALL', result);

  // Pastikan sheet 'rekap_nilai', 'exam_papers', dan 'preview_soal' otomatis dibuat jika belum ada di Spreadsheet
  ensureRecapSheetExists(ss);
  ensureExamSheetsExist(ss);
  
  return jsonResponse(result);
}

function ensureClassSubjectsSem2Column(sheet) {
  if (!sheet) return;
  const lastCol = Math.max(sheet.getLastColumn(), 1);
  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function(h) {
    return String(h || '').trim();
  });
  if (headers.indexOf('lecturerIdSem2') === -1) {
    const targetCol = lastCol + 1;
    const cell = sheet.getRange(1, targetCol);
    cell.setValue('lecturerIdSem2');
    cell.setFontWeight('bold');
  }
}

function ensureSubjectStudentLecturersSheetExists(ss) {
  const activeSs = ss || SpreadsheetApp.getActiveSpreadsheet();
  let sheet = activeSs.getSheetByName('subject_student_lecturers');
  if (!sheet) {
    sheet = activeSs.insertSheet('subject_student_lecturers');
    const headers = [
      'id', 'academicYearId', 'masterSubjectId', 'classSubjectId',
      'enrollmentId', 'studentId', 'lecturerId', 'lecturerIdSem2', 'updatedAt'
    ];
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
  }
  return sheet;
}

// ==========================================
// 4. DATA WRITERS (Single-Batch SetValues)
// ==========================================

function handleSaveGrades(gradesArray) {
  if (!Array.isArray(gradesArray) || gradesArray.length === 0) {
    return jsonResponse({ success: true, count: 0 });
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName('grades');
  if (!sheet) {
    sheet = ss.insertSheet('grades');
    sheet.appendRow([
      'enrollmentId', 'classSubjectId', 
      'sem1_uts', 'sem1_uas', 'sem1_input_type', 'sem1_submitted', 
      'sem2_uts', 'sem2_uas', 'sem2_input_type', 'sem2_submitted'
    ]);
  }

  const data = sheet.getDataRange().getValues();
  const rowMap = new Map();
  
  for (let i = 1; i < data.length; i++) {
    const key = String(data[i][0]).trim() + "_" + String(data[i][1]).trim();
    rowMap.set(key, i); // 0-based index di array `data`
  }

  let hasUpdatedExisting = false;
  const rowsToAppend = [];

  gradesArray.forEach(function(g) {
    const enrId = String(g.enrollmentId || '').trim();
    const csId = String(g.classSubjectId || '').trim();
    if (!enrId || !csId) return;

    const key = enrId + "_" + csId;
    const s1Uts = Number(g.sem1_uts) || 0;
    const s1Uas = Number(g.sem1_uas) || 0;
    const s1Type = String(g.sem1_input_type || 'COMPONENT').trim();
    const s1Sub = Boolean(g.sem1_submitted);

    const s2Uts = Number(g.sem2_uts) || 0;
    const s2Uas = Number(g.sem2_uas) || 0;
    const s2Type = String(g.sem2_input_type || 'COMPONENT').trim();
    const s2Sub = Boolean(g.sem2_submitted);

    if (rowMap.has(key)) {
      const idx = rowMap.get(key);
      data[idx][2] = s1Uts;
      data[idx][3] = s1Uas;
      data[idx][4] = s1Type;
      data[idx][5] = s1Sub;
      data[idx][6] = s2Uts;
      data[idx][7] = s2Uas;
      data[idx][8] = s2Type;
      data[idx][9] = s2Sub;
      hasUpdatedExisting = true;
    } else {
      const newRow = [
        enrId, csId,
        s1Uts, s1Uas, s1Type, s1Sub,
        s2Uts, s2Uas, s2Type, s2Sub
      ];
      rowsToAppend.push(newRow);
    }
  });

  // Tulis pembaruan dalam 1 kali operasi batch (20x lebih cepat dibandingkan per-baris)
  if (hasUpdatedExisting && data.length > 1) {
    const standardHeaders = [
      'enrollmentId', 'classSubjectId', 
      'sem1_uts', 'sem1_uas', 'sem1_input_type', 'sem1_submitted', 
      'sem2_uts', 'sem2_uas', 'sem2_input_type', 'sem2_submitted'
    ];
    const hadExtraCols = data[0] && data[0].length > 10;
    const normalizedData = data.map(function(row, idx) {
      if (idx === 0) return standardHeaders;
      const r = row.slice(0, 10);
      while (r.length < 10) r.push('');
      return r;
    });
    if (hadExtraCols) {
      sheet.getRange(1, 11, data.length, data[0].length - 10).clearContent();
    }
    sheet.getRange(1, 1, normalizedData.length, 10).setValues(normalizedData);
  }

  if (rowsToAppend.length > 0) {
    sheet.getRange(sheet.getLastRow() + 1, 1, rowsToAppend.length, 10).setValues(rowsToAppend);
  }

  updateMetadataTimestamp('grades');
  syncRecapSheetIfActive(ss);
  return jsonResponse({ success: true, count: gradesArray.length });
}

function handleCreateGeneric(payload) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(payload.sheet);
  if (!sheet) return jsonResponse({ success: false, message: "Sheet not found: " + payload.sheet });

  if (String(payload.sheet).trim().toLowerCase() === 'users') {
    ensureUsersMustChangePasswordColumn(sheet);
  }
  if (String(payload.sheet).trim().toLowerCase() === 'class_subjects') {
    ensureClassSubjectsSem2Column(sheet);
  }
  
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(h => String(h).trim());
  const rows = [];
  
  payload.data.forEach(function(item) {
    const row = headers.map(h => item[h] !== undefined ? item[h] : '');
    rows.push(row);
  });
  
  if (rows.length > 0) {
    const targetRange = sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, headers.length);
    targetRange.setNumberFormat('@');
    targetRange.setValues(rows);
  }
  
  updateMetadataTimestamp(payload.sheet);
  return jsonResponse({ success: true });
}

function handleDeleteGeneric(payload) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(payload.sheet);
  if (!sheet) return jsonResponse({ success: false, message: "Sheet not found" });
  
  const data = sheet.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]).trim() === String(payload.id).trim()) {
      sheet.deleteRow(i + 1);
      updateMetadataTimestamp(payload.sheet);
      return jsonResponse({ success: true });
    }
  }
  return jsonResponse({ success: false, message: "ID not found" });
}

function handleUpdateStatus(payload) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName('class_subjects');
  if (!sheet) return jsonResponse({ success: false, message: "Sheet not found" });
  
  const data = sheet.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]).trim() === String(payload.id).trim()) {
      sheet.getRange(i + 1, 5).setValue(payload.status);
      updateMetadataTimestamp('class_subjects');
      return jsonResponse({ success: true });
    }
  }
  return jsonResponse({ success: false, message: "ID not found" });
}

function handleBulkUpdateStatus(payload) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName('class_subjects');
  if (!sheet) return jsonResponse({ success: false, message: "Sheet not found" });
  
  const targetIds = (payload.ids || []).map(function(id) { return String(id).trim(); });
  const status = payload.status;
  
  const data = sheet.getDataRange().getValues();
  let updatedCount = 0;
  
  for (let i = 1; i < data.length; i++) {
    const id = String(data[i][0]).trim();
    if (targetIds.indexOf(id) !== -1) {
      data[i][4] = status;
      updatedCount++;
    }
  }
  
  if (updatedCount > 0) {
    sheet.getRange(1, 1, data.length, data[0].length).setValues(data);
    updateMetadataTimestamp('class_subjects');
  }
  return jsonResponse({ success: true, count: updatedCount });
}

function handleUpdateClassSubject(payload) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName('class_subjects');
  if (!sheet) return jsonResponse({ success: false, message: "Sheet class_subjects not found" });

  ensureClassSubjectsSem2Column(sheet);
  const data = sheet.getDataRange().getValues();
  if (data.length < 2) return jsonResponse({ success: false, message: "ID not found" });

  const headers = data[0].map(function(h) { return String(h || '').trim(); });
  const idCol = headers.indexOf('id');
  const lec1Col = headers.indexOf('lecturerId');
  const lec2Col = headers.indexOf('lecturerIdSem2');
  const statusCol = headers.indexOf('status');

  const targetId = String((payload && payload.id) || '').trim();
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][idCol >= 0 ? idCol : 0]).trim() === targetId) {
      if (lec1Col >= 0 && payload.lecturerId !== undefined && String(payload.lecturerId).trim() !== '') {
        sheet.getRange(i + 1, lec1Col + 1).setNumberFormat('@').setValue(String(payload.lecturerId).trim());
      }
      if (lec2Col >= 0 && payload.lecturerIdSem2 !== undefined) {
        const cleanLec2 = String(payload.lecturerIdSem2 || '').trim();
        sheet.getRange(i + 1, lec2Col + 1).setNumberFormat('@').setValue(cleanLec2);
      }
      if (statusCol >= 0 && payload.status !== undefined && String(payload.status).trim() !== '') {
        sheet.getRange(i + 1, statusCol + 1).setValue(String(payload.status).trim());
      }
      updateMetadataTimestamp('class_subjects');
      return jsonResponse({ success: true });
    }
  }
  return jsonResponse({ success: false, message: "Class subject ID not found" });
}

function handleSaveSubjectStudentLecturers(payload) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ensureSubjectStudentLecturersSheetExists(ss);
  const headers = [
    'id', 'academicYearId', 'masterSubjectId', 'classSubjectId',
    'enrollmentId', 'studentId', 'lecturerId', 'lecturerIdSem2', 'updatedAt'
  ];

  const csIdSet = {};
  const rawCsIds = Array.isArray(payload && payload.classSubjectIds) ? payload.classSubjectIds : [];
  rawCsIds.forEach(function(cid) {
    const clean = String(cid || '').trim();
    if (clean) csIdSet[clean] = true;
  });
  const assignments = Array.isArray(payload && payload.assignments) ? payload.assignments : [];
  assignments.forEach(function(a) {
    const clean = String((a && a.classSubjectId) || '').trim();
    if (clean) csIdSet[clean] = true;
  });

  const existingData = sheet.getDataRange().getValues();
  const existingHeaders = existingData.length > 0
    ? existingData[0].map(function(h) { return String(h || '').trim(); })
    : headers;
  const csIdx = existingHeaders.indexOf('classSubjectId');

  const keptRows = [headers];
  for (let i = 1; i < existingData.length; i++) {
    const rowCsId = String(existingData[i][csIdx >= 0 ? csIdx : 3] || '').trim();
    if (!csIdSet[rowCsId]) {
      const normalizedOld = headers.map(function(h) {
        const idx = existingHeaders.indexOf(h);
        return idx >= 0 ? existingData[i][idx] : '';
      });
      keptRows.push(normalizedOld);
    }
  }

  const nowIso = new Date().toISOString();
  assignments.forEach(function(a) {
    if (!a) return;
    const csId = String(a.classSubjectId || '').trim();
    const enrId = String(a.enrollmentId || '').trim();
    const lecId = String(a.lecturerId || '').trim();
    if (!csId || !enrId || !lecId) return;
    const lecId2 = String(a.lecturerIdSem2 || '').trim();
    keptRows.push([
      String(a.id || ('SSL_' + csId + '_' + enrId)).trim(),
      String(a.academicYearId || (payload && payload.academicYearId) || '').trim(),
      String(a.masterSubjectId || (payload && payload.masterSubjectId) || '').trim(),
      csId,
      enrId,
      String(a.studentId || '').trim(),
      lecId,
      lecId2.toLowerCase() === lecId.toLowerCase() ? '' : lecId2,
      String(a.updatedAt || nowIso).trim()
    ]);
  });

  sheet.clearContents();
  const targetRange = sheet.getRange(1, 1, keptRows.length, headers.length);
  targetRange.setNumberFormat('@');
  targetRange.setValues(keptRows);
  sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');

  updateMetadataTimestamp('subject_student_lecturers');
  return jsonResponse({ success: true, count: assignments.length });
}

function handleUpdateYearStatus(payload) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName('academic_years');
  if (!sheet) return jsonResponse({ success: false, message: "Sheet not found" });
  
  const data = sheet.getDataRange().getValues();
  const colIndex = payload.sem === 1 ? 5 : 6;
  
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]).trim() === String(payload.id).trim()) {
      sheet.getRange(i + 1, colIndex).setValue(payload.val);
      updateMetadataTimestamp('academic_years');
      return jsonResponse({ success: true });
    }
  }
  return jsonResponse({ success: false, message: "ID not found" });
}

function handleUpdateMasterSubject(payload) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName('master_subjects');
  if (!sheet) return jsonResponse({ success: false, message: "Sheet not found" });
  
  const data = sheet.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]).trim() === String(payload.id).trim()) {
      sheet.getRange(i + 1, 2).setValue(String(payload.name || '').trim());
      sheet.getRange(i + 1, 3).setValue(Number(payload.sks) || 0);
      updateMetadataTimestamp('master_subjects');
      return jsonResponse({ success: true });
    }
  }
  return jsonResponse({ success: false, message: "Subject ID not found" });
}

function ensureUsersMustChangePasswordColumn(sheet) {
  if (!sheet) return -1;
  const lastCol = Math.max(1, sheet.getLastColumn());
  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function(h) {
    return String(h || '').trim().toLowerCase();
  });
  let idx = headers.indexOf('must_change_password');
  if (idx === -1) {
    idx = headers.length;
    sheet.getRange(1, idx + 1).setValue('must_change_password');
  }
  return idx; // 0-based index
}

function handleChangePassword(payload) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName('users');
  if (!sheet) return jsonResponse({ success: false, message: "Sheet not found" });

  const mcpColIdx = ensureUsersMustChangePasswordColumn(sheet);
  const data = sheet.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]).trim().toLowerCase() === String(payload.id).trim().toLowerCase()) {
      const passCell = sheet.getRange(i + 1, 2);
      passCell.setNumberFormat('@');
      passCell.setValue(String(payload.password).trim());
      if (mcpColIdx >= 0) {
        const mcpVal = payload.mustChangePassword === true ? 'TRUE' : 'FALSE';
        const mcpCell = sheet.getRange(i + 1, mcpColIdx + 1);
        mcpCell.setNumberFormat('@');
        mcpCell.setValue(mcpVal);
      }
      updateMetadataTimestamp('users');
      return jsonResponse({ success: true });
    }
  }
  return jsonResponse({ success: false, message: "User not found" });
}

function handleUpdateUser(payload) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName('users');
  if (!sheet) return jsonResponse({ success: false, message: "Sheet not found" });
  
  const data = sheet.getDataRange().getValues();
  const headers = data[0].map(function(h) { return String(h).trim().toLowerCase(); });
  const nameIdx = headers.indexOf('name') !== -1 ? headers.indexOf('name') : 2;
  const roleIdx = headers.indexOf('role') !== -1 ? headers.indexOf('role') : 3;
  const genderIdx = headers.indexOf('gender') !== -1 ? headers.indexOf('gender') : 4;
  const statusIdx = headers.indexOf('status') !== -1 ? headers.indexOf('status') : 5;

  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]).trim().toLowerCase() === String(payload.id).trim().toLowerCase()) {
      if (payload.name !== undefined) data[i][nameIdx] = String(payload.name).trim();
      if (payload.role !== undefined) data[i][roleIdx] = String(payload.role).trim().toUpperCase();
      if (payload.gender !== undefined) data[i][genderIdx] = String(payload.gender).trim().toUpperCase();
      if (payload.status !== undefined) data[i][statusIdx] = String(payload.status).trim().toUpperCase();
      const rowRange = sheet.getRange(i + 1, 1, 1, data[i].length);
      sheet.getRange(i + 1, 1, 1, 2).setNumberFormat('@');
      rowRange.setValues([data[i]]);
      updateMetadataTimestamp('users');
      return jsonResponse({ success: true });
    }
  }
  return jsonResponse({ success: false, message: "User not found" });
}

function handleBulkCreateUsers(usersArray) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName('users');
  if (!sheet) {
    sheet = ss.insertSheet('users');
    sheet.appendRow(['id', 'password', 'name', 'role', 'gender', 'status', 'must_change_password']);
  }
  ensureUsersMustChangePasswordColumn(sheet);
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(function(h) {
    return String(h || '').trim().toLowerCase();
  });

  const rows = usersArray.map(function(u) {
    return headers.map(function(h) {
      if (h === 'id') return String(u.id || '').trim();
      if (h === 'password') return String(u.password || '').trim();
      if (h === 'name') return String(u.name || '').trim();
      if (h === 'role') return String(u.role || 'STUDENT').trim().toUpperCase();
      if (h === 'gender') return String(u.gender || 'MALE').trim().toUpperCase();
      if (h === 'status') return String(u.status || 'ACTIVE').trim().toUpperCase();
      if (h === 'must_change_password') return String(u.must_change_password || 'TRUE').trim().toUpperCase();
      return u[h] !== undefined ? String(u[h]) : '';
    });
  });
  
  if (rows.length > 0) {
    const startRow = sheet.getLastRow() + 1;
    sheet.getRange(startRow, 1, rows.length, headers.length).setNumberFormat('@');
    sheet.getRange(startRow, 1, rows.length, headers.length).setValues(rows);
  }
  
  updateMetadataTimestamp('users');
  return jsonResponse({ success: true });
}

function handleSubmitEditRequest(payload) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName('grade_edit_requests');
  if (!sheet) {
    sheet = ss.insertSheet('grade_edit_requests');
    sheet.appendRow([
      'id', 'classSubjectId', 'lecturerId', 'academicYearId', 
      'semester', 'status', 'requestedAt', 'respondedAt', 'notes'
    ]);
  }
  
  const nextRow = sheet.getLastRow() + 1;
  sheet.getRange(nextRow, 1, 1, 4).setNumberFormat('@');
  sheet.getRange(nextRow, 1, 1, 9).setValues([[
    String(payload.id || ''),
    String(payload.classSubjectId || ''),
    String(payload.lecturerId || ''),
    String(payload.academicYearId || ''),
    payload.semester,
    payload.status || 'PENDING',
    payload.requestedAt || new Date().toISOString(),
    payload.respondedAt || '',
    payload.notes || ''
  ]]);
  
  updateMetadataTimestamp('grade_edit_requests');
  return jsonResponse({ success: true, id: payload.id });
}

function handleRespondEditRequest(payload) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName('grade_edit_requests');
  if (!sheet) return jsonResponse({ success: false, message: "Sheet not found" });
  
  const data = sheet.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]).trim() === String(payload.id).trim()) {
      sheet.getRange(i + 1, 6).setValue(payload.status);
      sheet.getRange(i + 1, 8).setValue(payload.respondedAt || new Date().toISOString());
      updateMetadataTimestamp('grade_edit_requests');
      return jsonResponse({ success: true });
    }
  }
  return jsonResponse({ success: false, message: "Request ID not found" });
}

function handleSaveRemidiSettings(payload) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName('remidi_settings');
  if (!sheet) {
    sheet = ss.insertSheet('remidi_settings');
    sheet.appendRow(['academicYearId', 'isInputOpen', 'isPublished']);
  }
  
  const data = sheet.getDataRange().getValues();
  const yearId = String(payload.academicYearId || '').trim();
  const isInputOpen = Boolean(payload.isInputOpen);
  const isPublished = Boolean(payload.isPublished);
  
  let found = false;
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]).trim() === yearId) {
      sheet.getRange(i + 1, 2, 1, 2).setValues([[isInputOpen, isPublished]]);
      found = true;
      break;
    }
  }
  
  if (!found) {
    sheet.appendRow([yearId, isInputOpen, isPublished]);
  }
  
  updateMetadataTimestamp('remidi_settings');
  return jsonResponse({ success: true });
}

function handleSaveRemidiRecords(recordsArray) {
  if (!Array.isArray(recordsArray) || recordsArray.length === 0) {
    return jsonResponse({ success: true, count: 0 });
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName('remidi_records');
  if (!sheet) {
    sheet = ss.insertSheet('remidi_records');
    sheet.appendRow([
      'id', 'academicYearId', 'classId', 'classSubjectId', 'studentId', 
      'semester', 'initialScore', 'remidiScore', 'isEligible', 'notes', 'updatedAt'
    ]);
  }

  const data = sheet.getDataRange().getValues();
  const rowMap = new Map();
  for (let i = 1; i < data.length; i++) {
    rowMap.set(String(data[i][0]).trim(), i);
  }

  let hasUpdatedExisting = false;
  const rowsToAppend = [];
  recordsArray.forEach(function(r) {
    const id = String(r.id || '').trim();
    if (!id) return;
    
    const rowValues = [
      id,
      String(r.academicYearId || '').trim(),
      String(r.classId || '').trim(),
      String(r.classSubjectId || '').trim(),
      String(r.studentId || '').trim(),
      Number(r.semester) || 1,
      Number(r.initialScore) || 0,
      r.remidiScore !== undefined && r.remidiScore !== null && r.remidiScore !== '' ? Number(r.remidiScore) : '',
      Boolean(r.isEligible),
      String(r.notes || '').trim(),
      String(r.updatedAt || new Date().toISOString()).trim()
    ];

    if (rowMap.has(id)) {
      const idx = rowMap.get(id);
      data[idx] = rowValues;
      hasUpdatedExisting = true;
    } else {
      rowsToAppend.push(rowValues);
    }
  });

  if (hasUpdatedExisting && data.length > 1) {
    sheet.getRange(1, 1, data.length, 11).setValues(data);
  }

  if (rowsToAppend.length > 0) {
    sheet.getRange(sheet.getLastRow() + 1, 1, rowsToAppend.length, 11).setValues(rowsToAppend);
  }

  updateMetadataTimestamp('remidi_records');

  // Jika ada data soal ujian (EXAMPAPER_*) yang disimpan, otomatis sinkronkan ke sheet khusus 'exam_papers' & 'preview_soal'
  const examRows = recordsArray.filter(function(r) {
    return String(r.id || '').indexOf('EXAMPAPER_') === 0;
  });
  if (examRows.length > 0) {
    try {
      syncExamPapersTableAndPreview(ss, examRows);
    } catch (examErr) {
      console.warn('syncExamPapersTableAndPreview warning:', examErr);
    }
  } else {
    syncRecapSheetIfActive(ss);
  }

  return jsonResponse({ success: true, count: recordsArray.length });
}

// ==========================================
// 4B. DEDICATED SHEET: ADMIN WHATSAPP NUMBERS ('admin_whatsapp')
// ==========================================

function ensureAdminWhatsAppSheetExists(ssParam) {
  try {
    const ss = ssParam || SpreadsheetApp.getActiveSpreadsheet();
    let sheet = ss.getSheetByName('admin_whatsapp');
    if (!sheet) {
      sheet = ss.insertSheet('admin_whatsapp');
      const headers = ['key', 'role_label', 'phone', 'updatedAt'];
      const defaultRows = [
        ['adminPutraPhone', 'Admin Nilai Putra (مسؤول الدرجات - البنين)', '6282116031348', ''],
        ['adminPutriPhone', 'Admin Nilai Putri (مسؤولة الدرجات - البنات)', '', ''],
        ['adminSoalPutraPhone', 'Admin Soal Putra (مسؤول الأسئلة - البنين)', '', ''],
        ['adminSoalPutriPhone', 'Admin Soal Putri (مسؤولة الأسئلة - البنات)', '', '']
      ];
      sheet.getRange(1, 1, 1, 4).setValues([headers]);
      sheet.getRange(1, 1, 1, 4)
        .setBackground('#064E3B')
        .setFontColor('#FFFFFF')
        .setFontWeight('bold');
      const bodyRange = sheet.getRange(2, 1, defaultRows.length, 4);
      bodyRange.setNumberFormat('@');
      bodyRange.setValues(defaultRows);
      sheet.setFrozenRows(1);
      sheet.setColumnWidth(1, 180);
      sheet.setColumnWidth(2, 300);
      sheet.setColumnWidth(3, 180);
      sheet.setColumnWidth(4, 210);
    }
    return sheet;
  } catch (err) {
    console.warn('ensureAdminWhatsAppSheetExists warning:', err);
    return null;
  }
}

function handleSaveAdminWhatsApp(payload) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ensureAdminWhatsAppSheetExists(ss);
  if (!sheet) {
    return jsonResponse({ success: false, message: 'Gagal membuat atau membuka sheet admin_whatsapp.' });
  }

  const normalizePhone = function(raw) {
    const digits = String(raw || '').replace(/[^0-9]/g, '');
    if (!digits) return '';
    if (digits.indexOf('0') === 0) return '62' + digits.slice(1);
    if (digits.indexOf('8') === 0 && digits.length >= 9) return '62' + digits;
    return digits;
  };

  const nowIso = String((payload && payload.updatedAt) || new Date().toISOString()).trim();
  const targetDefs = [
    { key: 'adminPutraPhone', label: 'Admin Nilai Putra (مسؤول الدرجات - البنين)', phone: normalizePhone(payload && payload.adminPutraPhone) },
    { key: 'adminPutriPhone', label: 'Admin Nilai Putri (مسؤولة الدرجات - البنات)', phone: normalizePhone(payload && payload.adminPutriPhone) },
    { key: 'adminSoalPutraPhone', label: 'Admin Soal Putra (مسؤول الأسئلة - البنين)', phone: normalizePhone(payload && payload.adminSoalPutraPhone) },
    { key: 'adminSoalPutriPhone', label: 'Admin Soal Putri (مسؤولة الأسئلة - البنات)', phone: normalizePhone(payload && payload.adminSoalPutriPhone) }
  ];

  const data = sheet.getDataRange().getValues();
  const rowMap = new Map();
  for (let i = 1; i < data.length; i++) {
    const k = String(data[i][0] || '').trim();
    if (k) rowMap.set(k, i);
  }

  let hasUpdatedExisting = false;
  const rowsToAppend = [];

  targetDefs.forEach(function(item) {
    const newRow = [item.key, item.label, item.phone, nowIso];
    if (rowMap.has(item.key)) {
      const idx = rowMap.get(item.key);
      data[idx] = newRow;
      hasUpdatedExisting = true;
    } else {
      rowsToAppend.push(newRow);
    }
  });

  if (hasUpdatedExisting && data.length > 1) {
    const normalizedData = data.map(function(r, idx) {
      if (idx === 0) return ['key', 'role_label', 'phone', 'updatedAt'];
      const row = r.slice(0, 4).map(function(v) { return String(v === null || v === undefined ? '' : v); });
      while (row.length < 4) row.push('');
      return row;
    });
    const range = sheet.getRange(1, 1, normalizedData.length, 4);
    range.setNumberFormat('@');
    range.setValues(normalizedData);
  }

  if (rowsToAppend.length > 0) {
    const appendRange = sheet.getRange(sheet.getLastRow() + 1, 1, rowsToAppend.length, 4);
    appendRange.setNumberFormat('@');
    appendRange.setValues(rowsToAppend);
  }

  updateMetadataTimestamp('admin_whatsapp');
  return jsonResponse({ success: true, updatedAt: nowIso });
}

// ==========================================
// 5. PDF GENERATOR (KHS Full Bahasa Arab)
// ==========================================

function handleGeneratePdfRouter(studentId, pdfType, yearId) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  
  const users = getSheetData(ss, 'users');
  const enrollments = getSheetData(ss, 'student_enrollments');
  const classes = getSheetData(ss, 'classes');
  const years = getSheetData(ss, 'academic_years');
  const classSubjects = getSheetData(ss, 'class_subjects');
  const masterSubjects = getSheetData(ss, 'master_subjects');
  const grades = getSheetData(ss, 'grades');
  const remidiSettings = getSheetData(ss, 'remidi_settings');
  const remidiRecords = getSheetData(ss, 'remidi_records');

  const student = users.find(u => String(u.id).trim().toLowerCase() === String(studentId).trim().toLowerCase());
  if (!student) return jsonResponse({ success: false, message: "Mahasiswa tidak ditemukan" });

  let enrollment = null;
  if (yearId) {
    const classIdsInYear = classes
      .filter(c => String(c.academicYearId).trim() === String(yearId).trim())
      .map(c => String(c.id).trim());
    enrollment = enrollments.find(e =>
      String(e.studentId).trim().toLowerCase() === String(studentId).trim().toLowerCase() &&
      classIdsInYear.includes(String(e.classId).trim())
    );
  } else {
    enrollment = enrollments.find(e => String(e.studentId).trim().toLowerCase() === String(studentId).trim().toLowerCase());
  }

  if (!enrollment) return jsonResponse({ success: false, message: "Data pendaftaran kelas mahasiswa tidak ditemukan" });

  const cls = classes.find(c => String(c.id).trim() === String(enrollment.classId).trim());
  const year = findAcademicYear(years, cls, yearId);
  const activeYearId = year ? String(year.id).trim() : String(yearId || '').trim();

  const yearRemidiSetting = remidiSettings.find(rs => String(rs.academicYearId).trim() === activeYearId);
  const isRemidiPublished = Boolean(
    yearRemidiSetting &&
    (yearRemidiSetting.isPublished === true || String(yearRemidiSetting.isPublished).toLowerCase() === 'true')
  );

  if (pdfType === 'YEARLY') {
    return generateYearlyPdf(student, cls, year, enrollment, classSubjects, masterSubjects, grades, isRemidiPublished, remidiRecords);
  } else {
    const sem = pdfType === 'SEM2' ? 2 : 1;
    return generateSingleSemesterPdf(student, cls, year, enrollment, classSubjects, masterSubjects, grades, sem, isRemidiPublished, remidiRecords);
  }
}

function findAcademicYear(years, cls, yearIdParam) {
  if (!Array.isArray(years) || years.length === 0) return null;
  const clsYearId = cls && cls.academicYearId !== undefined ? String(cls.academicYearId).trim() : '';
  const paramYearId = yearIdParam !== undefined && yearIdParam !== null ? String(yearIdParam).trim() : '';

  let year = null;
  if (clsYearId) {
    year = years.find(y => String(y.id).trim() === clsYearId || String(y.name).trim() === clsYearId);
  }
  if (!year && paramYearId) {
    year = years.find(y => String(y.id).trim() === paramYearId || String(y.name).trim() === paramYearId);
  }
  if (!year) {
    year = years.find(y => y.isActive === true || String(y.isActive).toLowerCase() === 'true');
  }
  if (!year) {
    year = years[years.length - 1];
  }
  return year;
}

function resolveSemesterScoreWithRemidi(studentId, yearId, classSubjectId, semester, rawScore, isRemidiPublished, remidiRecords) {
  if (!isRemidiPublished || !Array.isArray(remidiRecords)) return rawScore;
  const rec = remidiRecords.find(function(r) {
    const isElig = r.isEligible === true || String(r.isEligible).toLowerCase() === 'true';
    const hasScore = r.remidiScore !== undefined && r.remidiScore !== null && String(r.remidiScore).trim() !== '';
    return String(r.academicYearId).trim() === String(yearId).trim() &&
           String(r.classSubjectId).trim() === String(classSubjectId).trim() &&
           String(r.studentId).trim().toLowerCase() === String(studentId).trim().toLowerCase() &&
           Number(r.semester) === Number(semester) &&
           isElig &&
           hasScore;
  });
  if (rec) {
    const rScore = Number(rec.remidiScore);
    if (!isNaN(rScore)) {
      return rScore >= 60 ? 60 : rScore;
    }
  }
  return rawScore;
}

function formatArabicDate(dateObj) {
  const monthsArabic = [
    'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
    'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'
  ];
  const d = dateObj || new Date();
  const day = Utilities.formatDate(d, 'Asia/Jakarta', 'd');
  const monthIdx = Number(Utilities.formatDate(d, 'Asia/Jakarta', 'M')) - 1;
  const year = Utilities.formatDate(d, 'Asia/Jakarta', 'yyyy');
  return day + ' ' + (monthsArabic[monthIdx] || '') + ' ' + year + ' م';
}

function replaceDocumentPlaceholders(doc, replacements) {
  const body = doc.getBody();
  const header = doc.getHeader();
  const footer = doc.getFooter();

  Object.keys(replacements).forEach(function(placeholder) {
    const val = String(replacements[placeholder] !== undefined && replacements[placeholder] !== null ? replacements[placeholder] : '');
    const rawKey = String(placeholder).replace(/[{}]/g, '').trim();
    const rtlSafePattern = '[{}]+\\s*' + rawKey + '\\s*[{}]+';

    body.replaceText(placeholder, val);
    body.replaceText(rtlSafePattern, val);
    if (header) {
      header.replaceText(placeholder, val);
      header.replaceText(rtlSafePattern, val);
    }
    if (footer) {
      footer.replaceText(placeholder, val);
      footer.replaceText(rtlSafePattern, val);
    }
  });
}

function appendFormattedRow(table, cellValues) {
  const row = table.appendTableRow();
  for (let i = 0; i < cellValues.length; i++) {
    const cell = row.appendTableCell(String(cellValues[i]));
    cell.setVerticalAlignment(DocumentApp.VerticalAlignment.CENTER);
    cell.setPaddingTop(3);
    cell.setPaddingBottom(3);
    cell.setPaddingLeft(5);
    cell.setPaddingRight(5);

    if (cell.getNumChildren() > 0) {
      const para = cell.getChild(0).asParagraph();
      para.setAlignment(DocumentApp.HorizontalAlignment.CENTER);
      para.setSpacingBefore(0);
      para.setSpacingAfter(0);
      para.setLineSpacing(1.0);
    }
  }
  return row;
}

// Gambar 1: KHS Semester 1 atau Semester 2 (3 Kolom: الرقم | أسماء المواد | الدرجة)
function generateSingleSemesterPdf(student, cls, year, enrollment, classSubjects, masterSubjects, grades, semester, isRemidiPublished, remidiRecords) {
  const templateId = TEMPLATE_ID_SINGLE;
  const copyFile = DriveApp.getFileById(templateId).makeCopy('Temp_KHS_Sem' + semester + '_' + student.id);
  const doc = DocumentApp.openById(copyFile.getId());
  const body = doc.getBody();

  const judulPeriode = (semester === 1) ? 'الفصل الدراسي الأول' : 'الفصل الدراسي الثاني';
  const activeYearId = year ? String(year.id).trim() : '';

  const relevantClassSubjects = classSubjects.filter(cs => String(cs.classId).trim() === String(cls.id).trim());
  const table = body.getTables()[0];
  
  let totalScore = 0;
  let count = 0;

  relevantClassSubjects.forEach(function(cs, idx) {
    const master = masterSubjects.find(m => String(m.id).trim() === String(cs.masterSubjectId).trim());
    const g = grades.find(x =>
      String(x.enrollmentId).trim() === String(enrollment.id).trim() &&
      String(x.classSubjectId).trim() === String(cs.id).trim()
    );
    
    let uts = 0, uas = 0;
    if (g) {
      uts = semester === 1 ? (Number(g.sem1_uts) || 0) : (Number(g.sem2_uts) || 0);
      uas = semester === 1 ? (Number(g.sem1_uas) || 0) : (Number(g.sem2_uas) || 0);
    }
    const rawTotal = uts + uas;
    const finalSemScore = resolveSemesterScoreWithRemidi(
      student.id, activeYearId, cs.id, semester, rawTotal, isRemidiPublished, remidiRecords
    );

    totalScore += finalSemScore;
    count++;

    const subjectName = master ? master.name : cs.masterSubjectId;
    // Sesuai Gambar 1 (3 kolom RTL):
    // Kolom 0: الرقم (Nomor)
    // Kolom 1: أسماء المواد (Nama Mata Kuliah)
    // Kolom 2: الدرجة (Nilai Semester)
    appendFormattedRow(table, [
      String(idx + 1),
      String(subjectName || ''),
      String(finalSemScore)
    ]);
  });

  const avg = count > 0 ? (totalScore / count) : 0;
  const formattedGpa = avg.toFixed(2);
  const tanggalArab = formatArabicDate(new Date());

  replaceDocumentPlaceholders(doc, {
    '{{JUDUL_PERIODE}}': judulPeriode,
    '{{NAMA}}': student.name || '',
    '{{NAMA_MAHASISWA}}': student.name || '',
    '{{NIM}}': student.id || '',
    '{{KELAS}}': cls ? cls.name : '',
    '{{TAHUN_AJARAN}}': year ? year.name : '',
    '{{TAHUN_AKADEMIK}}': year ? year.name : '',
    '{{GPA}}': formattedGpa,
    '{{RATA_RATA}}': formattedGpa,
    '{{TOTAL_NILAI}}': String(totalScore),
    '{{TANGGAL}}': tanggalArab,
    '{{STATUS_KELULUSAN}}': avg >= 60 ? 'ناجح' : 'راسب'
  });

  doc.saveAndClose();

  const pdfBlob = copyFile.getAs('application/pdf');
  const base64 = Utilities.base64Encode(pdfBlob.getBytes());
  copyFile.setTrashed(true);

  return jsonResponse({
    success: true,
    base64: base64,
    filename: 'KHS_Sem' + semester + '_' + student.id + '.pdf'
  });
}

// Gambar 2: KHS Gabungan 2 Semester / Tahunan (5 Kolom: الرقم | أسماء المواد | ف(1) | ف(2) | المعدل)
function generateYearlyPdf(student, cls, year, enrollment, classSubjects, masterSubjects, grades, isRemidiPublished, remidiRecords) {
  const templateId = TEMPLATE_ID_YEARLY;
  const copyFile = DriveApp.getFileById(templateId).makeCopy('Temp_KHS_Yearly_' + student.id);
  const doc = DocumentApp.openById(copyFile.getId());
  const body = doc.getBody();

  const activeYearId = year ? String(year.id).trim() : '';
  const relevantClassSubjects = classSubjects.filter(cs => String(cs.classId).trim() === String(cls.id).trim());
  const table = body.getTables()[0];
  
  let grandTotal = 0;
  let count = 0;

  relevantClassSubjects.forEach(function(cs, idx) {
    const master = masterSubjects.find(m => String(m.id).trim() === String(cs.masterSubjectId).trim());
    const g = grades.find(x =>
      String(x.enrollmentId).trim() === String(enrollment.id).trim() &&
      String(x.classSubjectId).trim() === String(cs.id).trim()
    );
    
    const rawSem1 = g ? ((Number(g.sem1_uts) || 0) + (Number(g.sem1_uas) || 0)) : 0;
    const rawSem2 = g ? ((Number(g.sem2_uts) || 0) + (Number(g.sem2_uas) || 0)) : 0;

    const sem1 = resolveSemesterScoreWithRemidi(
      student.id, activeYearId, cs.id, 1, rawSem1, isRemidiPublished, remidiRecords
    );
    const sem2 = resolveSemesterScoreWithRemidi(
      student.id, activeYearId, cs.id, 2, rawSem2, isRemidiPublished, remidiRecords
    );

    const finalAvg = (sem1 + sem2) / 2;
    grandTotal += finalAvg;
    count++;

    const subjectName = master ? master.name : cs.masterSubjectId;
    const formattedSubAvg = Number.isInteger(finalAvg) ? String(finalAvg) : finalAvg.toFixed(1);

    // Sesuai Gambar 2 (5 kolom RTL):
    // Kolom 0: الرقم (Nomor)
    // Kolom 1: أسماء المواد (Nama Mata Kuliah)
    // Kolom 2: ف(1) (Nilai Semester 1)
    // Kolom 3: ف(2) (Nilai Semester 2)
    // Kolom 4: المعدل (Rata-rata Mata Kuliah)
    appendFormattedRow(table, [
      String(idx + 1),
      String(subjectName || ''),
      String(sem1),
      String(sem2),
      formattedSubAvg
    ]);
  });

  const finalYearAvg = count > 0 ? (grandTotal / count) : 0;
  const formattedGpa = finalYearAvg.toFixed(2);
  const tanggalArab = formatArabicDate(new Date());

  replaceDocumentPlaceholders(doc, {
    '{{JUDUL_PERIODE}}': 'الفصل الدراسي الأول والثاني',
    '{{NAMA}}': student.name || '',
    '{{NAMA_MAHASISWA}}': student.name || '',
    '{{NIM}}': student.id || '',
    '{{KELAS}}': cls ? cls.name : '',
    '{{TAHUN_AJARAN}}': year ? year.name : '',
    '{{TAHUN_AKADEMIK}}': year ? year.name : '',
    '{{GPA}}': formattedGpa,
    '{{RATA_RATA}}': formattedGpa,
    '{{RATA_RATA_AKHIR}}': formattedGpa,
    '{{TANGGAL}}': tanggalArab,
    '{{STATUS_KELULUSAN}}': finalYearAvg >= 60 ? 'ناجح' : 'راسب'
  });

  doc.saveAndClose();

  const pdfBlob = copyFile.getAs('application/pdf');
  const base64 = Utilities.base64Encode(pdfBlob.getBytes());
  copyFile.setTrashed(true);

  return jsonResponse({
    success: true,
    base64: base64,
    filename: 'KHS_Tahunan_' + student.id + '.pdf'
  });
}

// =========================================================================
// REKAP NILAI MATA KULIAH UNTUK DOSEN (SEMESTER 1/2 & GABUNGAN 2 SEMESTER)
// =========================================================================
function handleGenerateLecturerPdfRouter(classSubjectId, pdfType, yearId) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const users = getSheetData(ss, 'users');
  const enrollments = getSheetData(ss, 'student_enrollments');
  const classes = getSheetData(ss, 'classes');
  const years = getSheetData(ss, 'academic_years');
  const classSubjects = getSheetData(ss, 'class_subjects');
  const masterSubjects = getSheetData(ss, 'master_subjects');
  const grades = getSheetData(ss, 'grades');
  const remidiSettings = getSheetData(ss, 'remidi_settings');
  const remidiRecords = getSheetData(ss, 'remidi_records');

  const cs = classSubjects.find(x => String(x.id).trim() === String(classSubjectId).trim());
  if (!cs) {
    return jsonResponse({ success: false, message: "Mata kuliah kelas tidak ditemukan" });
  }

  const master = masterSubjects.find(m => String(m.id).trim() === String(cs.masterSubjectId).trim());
  const isSem2Pdf = (pdfType === 'SEM2' || String(pdfType) === '2');
  const effectiveLecId = (isSem2Pdf && cs.lecturerIdSem2 && String(cs.lecturerIdSem2).trim() !== '')
    ? String(cs.lecturerIdSem2).trim()
    : String(cs.lecturerId || '').trim();
  const lecturer = users.find(u => String(u.id).trim().toLowerCase() === effectiveLecId.toLowerCase());
  const cls = classes.find(c => String(c.id).trim() === String(cs.classId).trim());
  const year = findAcademicYear(years, cls, yearId);
  const activeYearId = year ? String(year.id).trim() : String(yearId || '').trim();

  const yearRemidiSetting = remidiSettings.find(rs => String(rs.academicYearId).trim() === activeYearId);
  const isRemidiPublished = Boolean(
    yearRemidiSetting &&
    (yearRemidiSetting.isPublished === true || String(yearRemidiSetting.isPublished).toLowerCase() === 'true')
  );

  const classEnrollments = enrollments.filter(e => String(e.classId).trim() === String(cs.classId).trim());

  if (pdfType === 'YEARLY') {
    return generateLecturerYearlyPdf(cs, master, lecturer, cls, year, activeYearId, classEnrollments, users, grades, isRemidiPublished, remidiRecords);
  } else {
    const semester = isSem2Pdf ? 2 : 1;
    return generateLecturerSingleSemesterPdf(cs, master, lecturer, cls, year, activeYearId, classEnrollments, users, grades, semester, isRemidiPublished, remidiRecords);
  }
}

// 1. Rekap Dosen Semester 1 atau Semester 2
// Tabel 4 Kolom RTL: الرقم | اسم الطالب | الدرجة | البيان (ناجح / راسب)
function generateLecturerSingleSemesterPdf(cs, master, lecturer, cls, year, activeYearId, classEnrollments, users, grades, semester, isRemidiPublished, remidiRecords) {
  if (!TEMPLATE_ID_LECTURER_SINGLE || TEMPLATE_ID_LECTURER_SINGLE === 'ISI_ID_TEMPLATE_DOSEN_SEMESTER_DISINI') {
    return jsonResponse({
      success: false,
      message: "ID Template Google Docs Dosen Semester (TEMPLATE_ID_LECTURER_SINGLE) belum diisi di Code.gs"
    });
  }

  const studentRows = [];
  classEnrollments.forEach(function(enr) {
    const st = users.find(u => String(u.id).trim().toLowerCase() === String(enr.studentId).trim().toLowerCase());
    if (!st) return;

    const g = grades.find(x =>
      String(x.enrollmentId).trim() === String(enr.id).trim() &&
      String(x.classSubjectId).trim() === String(cs.id).trim()
    );

    let uts = 0, uas = 0;
    if (g) {
      uts = semester === 1 ? (Number(g.sem1_uts) || 0) : (Number(g.sem2_uts) || 0);
      uas = semester === 1 ? (Number(g.sem1_uas) || 0) : (Number(g.sem2_uas) || 0);
    }
    const rawScore = uts + uas;
    const finalScore = resolveSemesterScoreWithRemidi(
      st.id, activeYearId, cs.id, semester, rawScore, isRemidiPublished, remidiRecords
    );

    studentRows.push({
      studentId: String(st.id || ''),
      studentName: String(st.name || ''),
      score: finalScore,
      statusText: finalScore >= 60 ? 'ناجح' : 'راسب',
      isPassed: finalScore >= 60
    });
  });

  const copyFile = DriveApp.getFileById(TEMPLATE_ID_LECTURER_SINGLE).makeCopy('Temp_Dosen_Sem' + semester + '_' + cs.id);
  const doc = DocumentApp.openById(copyFile.getId());
  const body = doc.getBody();
  const table = body.getTables()[0];

  let totalScore = 0;
  let passedCount = 0;

  studentRows.forEach(function(item, idx) {
    totalScore += item.score;
    if (item.isPassed) passedCount++;

    // 4 Kolom RTL:
    // Kolom 0: الرقم (Nomor)
    // Kolom 1: اسم الطالب (Nama Mahasiswa)
    // Kolom 2: الدرجة (Nilai Semester)
    // Kolom 3: البيان / الحالة (Keterangan ناجح atau راسب)
    appendFormattedRow(table, [
      String(idx + 1),
      item.studentName,
      String(item.score),
      item.statusText
    ]);
  });

  const totalStudents = studentRows.length;
  const passRateNum = totalStudents > 0 ? ((passedCount / totalStudents) * 100) : 0;
  const passRateStr = (Number.isInteger(passRateNum) ? String(passRateNum) : passRateNum.toFixed(1)) + '%';
  const avgScore = totalStudents > 0 ? (totalScore / totalStudents).toFixed(2) : '0.00';
  const judulPeriode = (semester === 1) ? 'الفصل الدراسي الأول' : 'الفصل الدراسي الثاني';
  const tanggalArab = formatArabicDate(new Date());

  replaceDocumentPlaceholders(doc, {
    '{{JUDUL_PERIODE}}': judulPeriode,
    '{{NAMA_DOSEN}}': lecturer ? lecturer.name : '',
    '{{MATA_KULIAH}}': master ? master.name : cs.masterSubjectId,
    '{{TAHUN_AKADEMIK}}': year ? year.name : '',
    '{{TAHUN_AJARAN}}': year ? year.name : '',
    '{{KELAS}}': cls ? cls.name : '',
    '{{PERSENTASE_LULUS}}': passRateStr,
    '{{JUMLAH_LULUS}}': String(passedCount),
    '{{TOTAL_MAHASISWA}}': String(totalStudents),
    '{{RATA_RATA}}': avgScore,
    '{{GPA}}': avgScore,
    '{{TANGGAL}}': tanggalArab
  });

  doc.saveAndClose();

  const pdfBlob = copyFile.getAs('application/pdf');
  const base64 = Utilities.base64Encode(pdfBlob.getBytes());
  copyFile.setTrashed(true);

  const safeSubCode = master ? String(master.id).trim() : String(cs.id).trim();
  return jsonResponse({
    success: true,
    base64: base64,
    filename: 'Rekap_Dosen_Sem' + semester + '_' + safeSubCode + '.pdf'
  });
}

// 2. Rekap Dosen Gabungan 2 Semester / Tahunan (YEARLY)
// Tabel 6 Kolom RTL: الرقم | اسم الطالب | ف(1) | ف(2) | المعدل | البيان (ناجح / راسب)
// (Juga mendukung otomatis jika tabel di template dibuat 5 kolom tanpa nama: الرقم | ف(1) | ف(2) | المعدل | البيان)
function generateLecturerYearlyPdf(cs, master, lecturer, cls, year, activeYearId, classEnrollments, users, grades, isRemidiPublished, remidiRecords) {
  if (!TEMPLATE_ID_LECTURER_YEARLY || TEMPLATE_ID_LECTURER_YEARLY === 'ISI_ID_TEMPLATE_DOSEN_TAHUNAN_DISINI') {
    return jsonResponse({
      success: false,
      message: "ID Template Google Docs Dosen Tahunan (TEMPLATE_ID_LECTURER_YEARLY) belum diisi di Code.gs"
    });
  }

  const studentRows = [];
  classEnrollments.forEach(function(enr) {
    const st = users.find(u => String(u.id).trim().toLowerCase() === String(enr.studentId).trim().toLowerCase());
    if (!st) return;

    const g = grades.find(x =>
      String(x.enrollmentId).trim() === String(enr.id).trim() &&
      String(x.classSubjectId).trim() === String(cs.id).trim()
    );

    const rawSem1 = g ? ((Number(g.sem1_uts) || 0) + (Number(g.sem1_uas) || 0)) : 0;
    const rawSem2 = g ? ((Number(g.sem2_uts) || 0) + (Number(g.sem2_uas) || 0)) : 0;

    const sem1 = resolveSemesterScoreWithRemidi(
      st.id, activeYearId, cs.id, 1, rawSem1, isRemidiPublished, remidiRecords
    );
    const sem2 = resolveSemesterScoreWithRemidi(
      st.id, activeYearId, cs.id, 2, rawSem2, isRemidiPublished, remidiRecords
    );

    const avg = (sem1 + sem2) / 2;
    const formattedAvg = Number.isInteger(avg) ? String(avg) : avg.toFixed(1);
    // Kelulusan dihitung dari kolom rata-rata (المعدل >= 60)
    const isPassed = avg >= 60;

    studentRows.push({
      studentId: String(st.id || ''),
      studentName: String(st.name || ''),
      sem1: sem1,
      sem2: sem2,
      avg: avg,
      formattedAvg: formattedAvg,
      statusText: isPassed ? 'ناجح' : 'راسب',
      isPassed: isPassed
    });
  });

  const copyFile = DriveApp.getFileById(TEMPLATE_ID_LECTURER_YEARLY).makeCopy('Temp_Dosen_Yearly_' + cs.id);
  const doc = DocumentApp.openById(copyFile.getId());
  const body = doc.getBody();
  const table = body.getTables()[0];
  const headerColCount = table.getNumRows() > 0 ? table.getRow(0).getNumCells() : 6;

  let grandTotalAvg = 0;
  let passedCount = 0;

  studentRows.forEach(function(item, idx) {
    grandTotalAvg += item.avg;
    if (item.isPassed) passedCount++;

    if (headerColCount === 5) {
      // Jika tabel template dibuat 5 kolom: الرقم | ف(1) | ف(2) | المعدل | البيان
      appendFormattedRow(table, [
        String(idx + 1),
        String(item.sem1),
        String(item.sem2),
        item.formattedAvg,
        item.statusText
      ]);
    } else {
      // Default 6 kolom RTL: الرقم | اسم الطالب | ف(1) | ف(2) | المعدل | البيان
      appendFormattedRow(table, [
        String(idx + 1),
        item.studentName,
        String(item.sem1),
        String(item.sem2),
        item.formattedAvg,
        item.statusText
      ]);
    }
  });

  const totalStudents = studentRows.length;
  // Persentase lulus dihitung dari kolom rata-rata (المعدل >= 60)
  const passRateNum = totalStudents > 0 ? ((passedCount / totalStudents) * 100) : 0;
  const passRateStr = (Number.isInteger(passRateNum) ? String(passRateNum) : passRateNum.toFixed(1)) + '%';
  const classAvgStr = totalStudents > 0 ? (grandTotalAvg / totalStudents).toFixed(2) : '0.00';
  const tanggalArab = formatArabicDate(new Date());

  replaceDocumentPlaceholders(doc, {
    '{{JUDUL_PERIODE}}': 'الفصل الدراسي الأول والثاني',
    '{{NAMA_DOSEN}}': lecturer ? lecturer.name : '',
    '{{MATA_KULIAH}}': master ? master.name : cs.masterSubjectId,
    '{{TAHUN_AKADEMIK}}': year ? year.name : '',
    '{{TAHUN_AJARAN}}': year ? year.name : '',
    '{{KELAS}}': cls ? cls.name : '',
    '{{PERSENTASE_LULUS}}': passRateStr,
    '{{JUMLAH_LULUS}}': String(passedCount),
    '{{TOTAL_MAHASISWA}}': String(totalStudents),
    '{{RATA_RATA}}': classAvgStr,
    '{{GPA}}': classAvgStr,
    '{{TANGGAL}}': tanggalArab
  });

  doc.saveAndClose();

  const pdfBlob = copyFile.getAs('application/pdf');
  const base64 = Utilities.base64Encode(pdfBlob.getBytes());
  copyFile.setTrashed(true);

  const safeSubCode = master ? String(master.id).trim() : String(cs.id).trim();
  return jsonResponse({
    success: true,
    base64: base64,
    filename: 'Rekap_Dosen_Tahunan_' + safeSubCode + '.pdf'
  });
}

// ==========================================
// 6. HELPER UTILITIES
// ==========================================

function getSheetData(ss, name) {
  const sheet = ss.getSheetByName(name);
  if (!sheet) return [];
  const rows = sheet.getDataRange().getValues();
  if (rows.length < 2) return [];
  const headers = rows[0].map(h => String(h).trim());
  const data = [];
  for (let i = 1; i < rows.length; i++) {
    const obj = {};
    for (let j = 0; j < headers.length; j++) {
      obj[headers[j]] = rows[i][j];
    }
    data.push(obj);
  }
  return data;
}

function getPredicateArabic(score) {
  if (score >= 95) return 'ممتاز مرتفع';
  if (score >= 90) return 'ممتاز';
  if (score >= 85) return 'جيد جدا مرتفع';
  if (score >= 80) return 'جيد جدا';
  if (score >= 75) return 'جيد مرتفع';
  if (score >= 70) return 'جيد';
  if (score >= 65) return 'مقبول مرتفع';
  if (score >= 60) return 'مقبول';
  return 'راسب';
}

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// =========================================================================
// 7. SHEET KHUSUS REKAP NILAI (rekap_nilai) - PERSIS EXPORT EXCEL ADMIN
// =========================================================================

const REKAP_SHEET_NAME = 'rekap_nilai';
const EXAM_DB_SHEET_NAME = 'exam_papers';
const EXAM_PREVIEW_SHEET_NAME = 'preview_soal';

/**
 * Menu kustom di Google Spreadsheet agar Admin dapat menginisialisasi atau
 * me-refresh sheet 'rekap_nilai', 'exam_papers', dan 'preview_soal' kapan saja dengan 1 klik.
 */
function onOpen(e) {
  try {
    const ui = SpreadsheetApp.getUi();
    ui.createMenu('📊 SIAKAD جامعة الإمام الشافعي')
      .addItem('🔄 Buat / Inisialisasi Sheet Rekap Nilai (rekap_nilai)', 'setupRecapSheet')
      .addItem('⚡ Refresh Tabel Nilai Sekarang', 'refreshRecapSheetManual')
      .addSeparator()
      .addItem('📝 Buat / Inisialisasi Sheet Database & Preview Soal (exam_papers & preview_soal)', 'setupExamSheetsManual')
      .addItem('🔍 Refresh Preview Soal Sekarang', 'refreshExamPreviewManual')
      .addSeparator()
      .addItem('🔐 Wajibkan Semua Akun Ganti Password Saat Login', 'forceAllUsersPasswordReset')
      .addItem('🌐 Sinkronkan Perubahan Spreadsheet ke Website Sekarang', 'forceSyncAllTablesToWeb')
      .addToUi();
  } catch (err) {
    console.warn('onOpen menu error:', err);
  }
}

/**
 * Menandai SELURUH baris di sheet 'users' dengan must_change_password = TRUE
 * sehingga semua akun (Admin, Dosen, Mahasiswa) diwajibkan mengganti password saat login berikutnya.
 */
function forceAllUsersPasswordReset() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName('users');
  if (!sheet) return;
  const mcpColIdx = ensureUsersMustChangePasswordColumn(sheet);
  const lastRow = sheet.getLastRow();
  if (lastRow > 1) {
    const vals = [];
    for (let i = 2; i <= lastRow; i++) {
      vals.push(['TRUE']);
    }
    const rng = sheet.getRange(2, mcpColIdx + 1, vals.length, 1);
    rng.setNumberFormat('@');
    rng.setValues(vals);
  }
  updateMetadataTimestamp('users');
  invalidateSheetCache('users');
}

/**
 * Memaksa seluruh tabel di Spreadsheet memperbarui timestamp metadata & menghapus RAM Cache
 * agar perubahan manual / copy-paste di Spreadsheet langsung terbaca di Website detik itu juga.
 */
function forceSyncAllTablesToWeb() {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    ALL_DATA_TABLES.forEach(function(tbl) {
      updateMetadataTimestamp(tbl);
    });
    invalidateSheetCache();
    syncRecapSheetIfActive(ss);
    syncExamPapersTableAndPreview(ss, []);
  } catch (err) {
    console.error('forceSyncAllTablesToWeb error:', err);
  }
}

/**
 * Trigger otomatis DUA ARAH (Spreadsheet -> Website, Rekap Nilai, & Preview Soal):
 * 1. Saat Admin mengedit sel apa pun pada sheet data, otomatis memperbarui timestamp metadata.
 * 2. Saat Admin mengubah Dropdown di sheet 'rekap_nilai' (B2, D2, F2, H2), otomatis merender ulang tabel rekap.
 * 3. Saat Admin mengubah Dropdown di sheet 'preview_soal' (B2, D2, F2, H2, J2), otomatis merender ulang lembar preview soal.
 */
function onEdit(e) {
  try {
    if (!e || !e.range) return;
    const sheet = e.range.getSheet();
    if (!sheet) return;
    const sheetName = String(sheet.getName() || '').trim();
    const ss = e.source || SpreadsheetApp.getActiveSpreadsheet();

    // 1. Jika yang diedit adalah salah satu sheet database utama -> sinkronkan instan ke Website!
    if (ALL_DATA_TABLES.indexOf(sheetName) !== -1) {
      updateMetadataTimestamp(sheetName);
      invalidateSheetCache(sheetName);

      if (sheetName === EXAM_DB_SHEET_NAME) {
        updateMetadataTimestamp('remidi_records');
        invalidateSheetCache('remidi_records');
        renderExamPreviewSheet(ss, ss.getSheetByName(EXAM_PREVIEW_SHEET_NAME), 'DATA_SYNC');
        return;
      }

      const recapRelated = ['grades', 'remidi_records', 'student_enrollments', 'class_subjects', 'classes', 'users', 'master_subjects', 'academic_years'];
      if (recapRelated.indexOf(sheetName) !== -1) {
        syncRecapSheetIfActive(ss);
      }
      return;
    }

    // 2. Jika yang diedit adalah Dropdown Filter pada sheet 'rekap_nilai' (Baris 2: B2, D2, F2, H2)
    if (sheetName === REKAP_SHEET_NAME) {
      const row = e.range.getRow();
      const col = e.range.getColumn();
      if (row === 2 && (col === 2 || col === 4 || col === 6 || col === 8)) {
        const changeType = col === 2 ? 'YEAR_CHANGED' : 'FILTER_CHANGED';
        renderRecapSheetTable(ss, sheet, changeType);
      }
      return;
    }

    // 3. Jika yang diedit adalah Dropdown Filter pada sheet 'preview_soal' (Baris 2: B2, D2, F2, H2, J2)
    if (sheetName === EXAM_PREVIEW_SHEET_NAME) {
      const row = e.range.getRow();
      const col = e.range.getColumn();
      if (row === 2 && (col === 2 || col === 4 || col === 6 || col === 8 || col === 10)) {
        let changeReason = 'SUBJECT_CHANGED';
        if (col === 2) changeReason = 'YEAR_CHANGED';
        else if (col === 4) changeReason = 'PERIOD_CHANGED';
        else if (col === 6) changeReason = 'CLASS_CHANGED';
        else if (col === 8) changeReason = 'LECTURER_CHANGED';
        renderExamPreviewSheet(ss, sheet, changeReason);
      }
    }
  } catch (err) {
    console.error('onEdit Two-Way Sync Error:', err);
  }
}

function ensureRecapSheetExists(ss) {
  try {
    const activeSs = ss || SpreadsheetApp.getActiveSpreadsheet();
    const existing = activeSs.getSheetByName(REKAP_SHEET_NAME);
    if (!existing) {
      setupRecapSheet(activeSs);
    }
  } catch (err) {
    console.warn('ensureRecapSheetExists warning:', err);
  }
}

function syncRecapSheetIfActive(ss) {
  try {
    const activeSs = ss || SpreadsheetApp.getActiveSpreadsheet();
    let sheet = activeSs.getSheetByName(REKAP_SHEET_NAME);
    if (!sheet) {
      setupRecapSheet(activeSs);
    } else {
      renderRecapSheetTable(activeSs, sheet, 'DATA_SYNC');
    }
  } catch (err) {
    console.warn('syncRecapSheetIfActive warning:', err);
  }
}

function handleSyncRecapSheet(payload) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(REKAP_SHEET_NAME);
  if (!sheet) {
    setupRecapSheet(ss);
    sheet = ss.getSheetByName(REKAP_SHEET_NAME);
  }
  sheet.getRange(2, 1, 1, 8).clearDataValidations();
  if (payload && payload.yearName) {
    sheet.getRange('B2').setValue(String(payload.yearName).trim());
  }
  if (payload && payload.classLabel) {
    sheet.getRange('D2').setValue(String(payload.classLabel).trim());
  }
  renderRecapSheetTable(ss, sheet, 'FILTER_CHANGED');
  return jsonResponse({ success: true, sheetName: REKAP_SHEET_NAME });
}

function refreshRecapSheetManual() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(REKAP_SHEET_NAME);
  if (!sheet) {
    setupRecapSheet(ss);
  } else {
    renderRecapSheetTable(ss, sheet, 'FILTER_CHANGED');
  }
}

/**
 * Membuat / menginisialisasi sheet 'rekap_nilai' beserta Dropdown Tahun Akademik,
 * Dropdown Kelas, Dropdown Mode Semester, dan merender tabel rekap nilai kelas.
 */
function setupRecapSheet(ssParam) {
  const ss = ssParam || SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(REKAP_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(REKAP_SHEET_NAME);
  }

  // Set tampilan Right-To-Left (RTL) persis seperti hasil Export Excel Admin
  try {
    sheet.setRightToLeft(true);
  } catch (e) {
    // Abaikan jika environment lama
  }

  // Ambil data tahun akademik & kelas
  const years = getSheetData(ss, 'academic_years');
  const classes = getSheetData(ss, 'classes');

  // Pilih tahun akademik yang aktif (atau tahun terakhir jika tidak ada yang aktif)
  let defaultYear = years.find(function(y) {
    return y.isActive === true || String(y.isActive).toLowerCase() === 'true';
  });
  if (!defaultYear && years.length > 0) {
    defaultYear = years[years.length - 1];
  }

  const yearNames = years
    .map(function(y) { return String(y.name || y.id || '').trim(); })
    .filter(function(n) { return n.length > 0; });

  const selectedYearName = defaultYear ? String(defaultYear.name || defaultYear.id).trim() : (yearNames[0] || '');
  const selectedYearId = defaultYear ? String(defaultYear.id).trim() : '';

  const classOptions = getFormattedClassOptionsForYear(classes, selectedYearId);
  const selectedClassLabel = classOptions.length > 0 ? classOptions[0] : '';

  // Bersihkan seluruh sheet terlebih dahulu
  sheet.clear();
  sheet.clearFormats();
  sheet.getRange(1, 1, 5, 15).clearDataValidations();

  // Set nilai awal Dropdown di Baris 2:
  // A2: Label Tahun Akademik | B2: Dropdown Tahun Akademik
  // C2: Label Kelas          | D2: Dropdown Kelas
  // E2: Label Mode Tampilan  | F2: Dropdown Mode Tampilan
  // G2: Label Jenis Rekap    | H2: Dropdown Jenis Rekap
  sheet.getRange('A2').setValue('العام الجامعي:');
  sheet.getRange('B2').setValue(selectedYearName);
  sheet.getRange('C2').setValue('الفصل الدراسي:');
  sheet.getRange('D2').setValue(selectedClassLabel);
  sheet.getRange('E2').setValue('نوع العرض:');
  sheet.getRange('F2').setValue('شامل (ف1 + ف2)');
  sheet.getRange('G2').setValue('نوع الكشف:');
  sheet.getRange('H2').setValue('الكشف العام');

  // Pasang Data Validation (Dropdown)
  applyRecapDropdownValidations(sheet, yearNames, classOptions);

  // Render tabel nilai persis seperti Export Excel Rekap Admin
  renderRecapSheetTable(ss, sheet, 'INIT');
}

function formatClassOptionLabel(cls) {
  if (!cls) return '';
  const name = String(cls.name || '').trim();
  const genderRaw = String(cls.gender || '').trim().toUpperCase();
  const isFemale = genderRaw === 'FEMALE' || genderRaw === 'F' || genderRaw === 'بنات' || genderRaw === 'طالبات';
  const genderLabel = isFemale ? 'بنات' : 'بنين';
  return name + ' (' + genderLabel + ')';
}

function getFormattedClassOptionsForYear(classes, yearId) {
  if (!Array.isArray(classes)) return [];
  const filtered = classes.filter(function(c) {
    return String(c.academicYearId || '').trim() === String(yearId || '').trim();
  });
  return filtered.map(formatClassOptionLabel).filter(function(lbl) { return lbl.length > 0; });
}

function applyRecapDropdownValidations(sheet, yearNames, classOptions) {
  // 1. Dropdown Tahun Akademik di B2
  if (Array.isArray(yearNames) && yearNames.length > 0) {
    const yearRule = SpreadsheetApp.newDataValidation()
      .requireValueInList(yearNames, true)
      .setAllowInvalid(true)
      .build();
    sheet.getRange('B2').setDataValidation(yearRule);
  } else {
    sheet.getRange('B2').clearDataValidations();
  }

  // 2. Dropdown Kelas di D2
  if (Array.isArray(classOptions) && classOptions.length > 0) {
    const classRule = SpreadsheetApp.newDataValidation()
      .requireValueInList(classOptions, true)
      .setAllowInvalid(true)
      .build();
    sheet.getRange('D2').setDataValidation(classRule);
  } else {
    sheet.getRange('D2').clearDataValidations();
  }

  // 3. Dropdown Mode Semester di F2
  const modeRule = SpreadsheetApp.newDataValidation()
    .requireValueInList(['شامل (ف1 + ف2)', 'الفصل الأول', 'الفصل الثاني'], true)
    .setAllowInvalid(true)
    .build();
  sheet.getRange('F2').setDataValidation(modeRule);

  // 4. Dropdown Jenis Rekap di H2
  const typeRule = SpreadsheetApp.newDataValidation()
    .requireValueInList(['الكشف العام', 'كشف التكميلي (الأصلية)'], true)
    .setAllowInvalid(true)
    .build();
  sheet.getRange('H2').setDataValidation(typeRule);
}

/**
 * Merender ulang seluruh tabel di sheet 'rekap_nilai' agar 100% persis
 * dengan hasil Export Excel pada halaman Rekap Admin (ClassRecapManager).
 */
function renderRecapSheetTable(ssParam, sheetParam, reason) {
  const ss = ssParam || SpreadsheetApp.getActiveSpreadsheet();
  const sheet = sheetParam || ss.getSheetByName(REKAP_SHEET_NAME);
  if (!sheet) return;

  try {
    sheet.setRightToLeft(true);
  } catch (e) {}

  // Baca seluruh entitas dari Spreadsheet
  const years = getSheetData(ss, 'academic_years');
  const classes = getSheetData(ss, 'classes');
  const classSubjects = getSheetData(ss, 'class_subjects');
  const masterSubjects = getSheetData(ss, 'master_subjects');
  const enrollments = getSheetData(ss, 'student_enrollments');
  const users = getSheetData(ss, 'users');
  const grades = getSheetData(ss, 'grades');
  const remidiRecords = getSheetData(ss, 'remidi_records');

  // Baca nilai filter saat ini dari Baris 2 (B2, D2, F2, H2)
  let selectedYearName = String(sheet.getRange('B2').getValue() || '').trim();
  let selectedClassLabel = String(sheet.getRange('D2').getValue() || '').trim();
  let selectedViewModeLabel = String(sheet.getRange('F2').getValue() || '').trim();
  let selectedRecapTypeLabel = String(sheet.getRange('H2').getValue() || '').trim();

  // Hapus validasi lama terlebih dahulu sebelum mengubah nilai sel B2/D2/F2/H2 agar tidak pernah terkena Exception Data Validation
  sheet.getRange(2, 1, 1, 8).clearDataValidations();

  // Temukan objek Tahun Akademik
  let selectedYear = years.find(function(y) {
    return String(y.name || '').trim() === selectedYearName || String(y.id || '').trim() === selectedYearName;
  });
  if (!selectedYear && years.length > 0) {
    selectedYear = years.find(function(y) {
      return y.isActive === true || String(y.isActive).toLowerCase() === 'true';
    }) || years[years.length - 1];
    selectedYearName = String(selectedYear.name || selectedYear.id || '').trim();
    sheet.getRange('B2').setValue(selectedYearName);
  }

  const selectedYearId = selectedYear ? String(selectedYear.id || '').trim() : '';
  const yearNames = years
    .map(function(y) { return String(y.name || y.id || '').trim(); })
    .filter(function(n) { return n.length > 0; });

  // Filter daftar kelas berdasarkan Tahun Akademik yang dipilih
  const classesInYear = classes.filter(function(c) {
    return String(c.academicYearId || '').trim() === selectedYearId;
  });
  const classOptions = classesInYear.map(formatClassOptionLabel);

  // Cari kelas yang cocok dengan pilihan di D2
  let selectedClass = classesInYear.find(function(c) {
    return formatClassOptionLabel(c) === selectedClassLabel || String(c.name || '').trim() === selectedClassLabel;
  });

  // Jika Tahun Akademik baru saja diganti atau kelas belum valid, pilih kelas pertama di tahun tersebut
  if ((reason === 'YEAR_CHANGED' || !selectedClass) && classesInYear.length > 0) {
    selectedClass = classesInYear[0];
    selectedClassLabel = formatClassOptionLabel(selectedClass);
    sheet.getRange('D2').setValue(selectedClassLabel);
  } else if (classesInYear.length === 0) {
    selectedClass = null;
    selectedClassLabel = '';
    sheet.getRange('D2').setValue('');
  }

  if (!selectedViewModeLabel) {
    selectedViewModeLabel = 'شامل (ف1 + ف2)';
    sheet.getRange('F2').setValue(selectedViewModeLabel);
  }
  if (!selectedRecapTypeLabel) {
    selectedRecapTypeLabel = 'الكشف العام';
    sheet.getRange('H2').setValue(selectedRecapTypeLabel);
  }

  // Perbarui validasi dropdown agar daftar tahun & kelas selalu sinkron
  applyRecapDropdownValidations(sheet, yearNames, classOptions);

  const viewMode = selectedViewModeLabel === 'الفصل الأول'
    ? 'SEM1'
    : (selectedViewModeLabel === 'الفصل الثاني' ? 'SEM2' : 'COMBINED');
  const recapType = selectedRecapTypeLabel.indexOf('التكميلي') !== -1 ? 'REMIDI' : 'REGULAR';

  // Bersihkan area tabel & header lama (mulai dari baris 1, kecuali nilai sel di baris 2)
  const maxRowsToClear = Math.max(sheet.getLastRow(), 30);
  const maxColsToClear = Math.max(sheet.getLastColumn(), 20);
  sheet.getRange(1, 1, 1, maxColsToClear).breakApart().clearContent().clearFormat();
  if (maxRowsToClear >= 3) {
    sheet.getRange(3, 1, maxRowsToClear - 2, maxColsToClear).breakApart().clearContent().clearFormat();
  }

  // Format Baris 2 (Panel Filter Dropdown)
  sheet.setRowHeight(2, 32);
  const filterRange = sheet.getRange(2, 1, 1, Math.max(8, maxColsToClear));
  filterRange.setBackground('#F8FAFC')
    .setFontFamily('Calibri')
    .setFontSize(11)
    .setVerticalAlignment('middle');

  const labelCells = ['A2', 'C2', 'E2', 'G2'];
  labelCells.forEach(function(a1) {
    sheet.getRange(a1)
      .setFontWeight('bold')
      .setFontColor('#064E3B')
      .setHorizontalAlignment('left')
      .setBackground('#ECFDF5');
  });

  const dropdownCells = ['B2', 'D2', 'F2', 'H2'];
  dropdownCells.forEach(function(a1) {
    sheet.getRange(a1)
      .setFontWeight('bold')
      .setFontColor('#1F2937')
      .setHorizontalAlignment('center')
      .setBackground('#FFFFFF')
      .setBorder(true, true, true, true, false, false, '#10B981', SpreadsheetApp.BorderStyle.SOLID_MEDIUM);
  });

  // Jika belum ada kelas pada tahun akademik ini, tampilkan pesan informasi
  if (!selectedClass) {
    const emptyCols = 8;
    sheet.getRange(1, 1, 1, emptyCols).merge()
      .setValue('جامعة الإمام الشافعي - كشف درجات الطلاب العام')
      .setBackground('#064E3B')
      .setFontColor('#FFFFFF')
      .setFontFamily('Calibri')
      .setFontSize(15)
      .setFontWeight('bold')
      .setHorizontalAlignment('center')
      .setVerticalAlignment('middle');
    sheet.setRowHeight(1, 36);

    sheet.getRange(4, 1, 1, emptyCols).merge()
      .setValue('لا توجد فصول دراسية مسجلة في هذا العام الجامعي')
      .setBackground('#FEF2F2')
      .setFontColor('#DC2626')
      .setFontFamily('Calibri')
      .setFontSize(12)
      .setFontWeight('bold')
      .setHorizontalAlignment('center')
      .setVerticalAlignment('middle');
    sheet.setRowHeight(4, 36);
    return;
  }

  const classId = String(selectedClass.id).trim();
  const className = formatClassOptionLabel(selectedClass);

  // Kumpulkan mata kuliah yang diajarkan di kelas ini (persis seperti getClassRecap di aplikasi)
  const assignedClassSubjects = classSubjects.filter(function(cs) {
    return String(cs.classId).trim() === classId;
  });

  const activeSubjects = [];
  const csToMaster = {};
  assignedClassSubjects.forEach(function(cs) {
    const mId = String(cs.masterSubjectId).trim();
    const m = masterSubjects.find(function(x) { return String(x.id).trim() === mId; });
    if (m) {
      if (!activeSubjects.some(function(s) { return String(s.id).trim() === String(m.id).trim(); })) {
        activeSubjects.push(m);
      }
      csToMaster[String(cs.id).trim()] = String(m.id).trim();
    }
  });

  // Hitung jumlah kolom tabel persis seperti handleExportExcel di AdminDashboard.tsx
  const totalCols = Math.max(
    8,
    viewMode === 'COMBINED'
      ? 3 + (activeSubjects.length * 3) + 2
      : 3 + activeSubjects.length + 2
  );

  // Siapkan peta indeks cepat untuk Grades & Remidi
  const gradeMap = {};
  grades.forEach(function(g) {
    const key = String(g.enrollmentId).trim() + '__' + String(g.classSubjectId).trim();
    gradeMap[key] = g;
  });

  const remidiMap = {};
  remidiRecords.forEach(function(r) {
    if (String(r.academicYearId).trim() === selectedYearId && String(r.classId).trim() === classId) {
      const rKey = String(r.classSubjectId).trim() + '__' + String(r.studentId).trim().toLowerCase() + '__' + Number(r.semester);
      remidiMap[rKey] = r;
    }
  });

  const userMap = {};
  users.forEach(function(u) {
    userMap[String(u.id).trim().toLowerCase()] = u;
  });

  // Ambil mahasiswa yang terdaftar di kelas ini dan urutkan berdasarkan nama (persis aplikasi)
  const classEnrollments = enrollments.filter(function(e) {
    return String(e.classId).trim() === classId;
  });

  const activeRows = [];
  classEnrollments.forEach(function(enr) {
    const st = userMap[String(enr.studentId).trim().toLowerCase()];
    if (!st) return;

    const rowGrades = {};
    const remidiDetails = {};

    assignedClassSubjects.forEach(function(cs) {
      const csId = String(cs.id).trim();
      const masterId = csToMaster[csId];
      if (!masterId) return;

      const g = gradeMap[String(enr.id).trim() + '__' + csId];
      const sem1Raw = g ? ((Number(g.sem1_uts) || 0) + (Number(g.sem1_uas) || 0)) : 0;
      const sem2Raw = g ? ((Number(g.sem2_uts) || 0) + (Number(g.sem2_uas) || 0)) : 0;

      const sIdLower = String(st.id).trim().toLowerCase();
      const rem1 = remidiMap[csId + '__' + sIdLower + '__1'];
      const rem2 = remidiMap[csId + '__' + sIdLower + '__2'];

      const hasRem1 = Boolean(
        rem1 &&
        (rem1.isEligible === true || String(rem1.isEligible).toLowerCase() === 'true') &&
        rem1.remidiScore !== undefined && rem1.remidiScore !== null && String(rem1.remidiScore).trim() !== ''
      );
      const hasRem2 = Boolean(
        rem2 &&
        (rem2.isEligible === true || String(rem2.isEligible).toLowerCase() === 'true') &&
        rem2.remidiScore !== undefined && rem2.remidiScore !== null && String(rem2.remidiScore).trim() !== ''
      );

      if (recapType === 'REMIDI') {
        const effSem1 = hasRem1 ? Number(rem1.remidiScore) : sem1Raw;
        const effSem2 = hasRem2 ? Number(rem2.remidiScore) : sem2Raw;
        const effAvg = (effSem1 + effSem2) / 2;
        rowGrades[masterId] = { sem1: effSem1, sem2: effSem2, avg: effAvg };
        remidiDetails[masterId] = { isRemidiSem1: hasRem1, isRemidiSem2: hasRem2 };
      } else {
        const avg = (sem1Raw + sem2Raw) / 2;
        rowGrades[masterId] = { sem1: sem1Raw, sem2: sem2Raw, avg: avg };
      }
    });

    activeRows.push({
      student: {
        id: String(st.id).trim(),
        name: String(st.name).trim()
      },
      grades: rowGrades,
      remidiDetails: remidiDetails
    });
  });

  activeRows.sort(function(a, b) {
    return a.student.name.localeCompare(b.student.name);
  });

  // =========================================================================
  // RENDER HEADER UTAMA & METADATA (BARIS 1, 3, 4)
  // =========================================================================
  const modeLabel = viewMode === 'SEM1'
    ? 'الفصل الدراسي الأول'
    : (viewMode === 'SEM2' ? 'الفصل الدراسي الثاني' : 'المعدل السنوي الشامل (ف1 + ف2)');
  const currentDate = formatArabicDate(new Date());

  // Baris 1: Judul Utama (Persis Baris 1 di Export Excel)
  sheet.setRowHeight(1, 36);
  const titleText = recapType === 'REMIDI'
    ? 'جامعة الإمام الشافعي - كشف درجات الاختبار التكميلي (الدرجات الأصلية المعتمدة)'
    : 'جامعة الإمام الشافعي - كشف درجات الطلاب العام';
  sheet.getRange(1, 1, 1, totalCols).merge()
    .setValue(titleText)
    .setBackground('#064E3B')
    .setFontColor('#FFFFFF')
    .setFontFamily('Calibri')
    .setFontSize(15)
    .setFontWeight('bold')
    .setHorizontalAlignment('center')
    .setVerticalAlignment('middle');

  // Baris 3: Sub-judul / Metadata Kelas & Tahun Akademik (Persis Baris 2 di Export Excel)
  sheet.setRowHeight(3, 26);
  const metaText = 'الفصل: ' + className +
    '   |   العام الجامعي: ' + selectedYearName +
    '   |   نوع التقرير: ' + modeLabel + (recapType === 'REMIDI' ? ' (درجات أصلية)' : '') +
    '   |   تاريخ الاستخراج: ' + currentDate;
  sheet.getRange(3, 1, 1, totalCols).merge()
    .setValue(metaText)
    .setBackground('#E6F4EA')
    .setFontColor('#064E3B')
    .setFontFamily('Calibri')
    .setFontSize(11)
    .setFontWeight('bold')
    .setHorizontalAlignment('center')
    .setVerticalAlignment('middle');

  // Baris 4: Catatan / Spacer
  sheet.setRowHeight(4, recapType === 'REMIDI' ? 20 : 10);
  if (recapType === 'REMIDI') {
    sheet.getRange(4, 1, 1, totalCols).merge()
      .setValue('* تنبيه: يتضمن هذا الكشف الدرجات الأصلية الكاملة المرصودة في الاختبار التكميلي لأغراض الأرشفة والتقييم الداخلي.')
      .setFontFamily('Calibri')
      .setFontSize(9)
      .setFontStyle('italic')
      .setFontColor('#047857')
      .setHorizontalAlignment('right')
      .setVerticalAlignment('middle');
  }

  // =========================================================================
  // RENDER HEADER TABEL (BARIS 5 & 6 UNTUK COMBINED, ATAU BARIS 5 UNTUK SEM1/SEM2)
  // =========================================================================
  const tableCols = viewMode === 'COMBINED'
    ? 3 + (activeSubjects.length * 3) + 2
    : 3 + activeSubjects.length + 2;

  let startDataRow = 6;

  if (viewMode === 'COMBINED') {
    sheet.setRowHeight(5, 28);
    sheet.setRowHeight(6, 24);

    const hRow1 = new Array(tableCols).fill('');
    const hRow2 = new Array(tableCols).fill('');

    hRow1[0] = 'م';
    hRow1[1] = 'رقم القيد';
    hRow1[2] = 'اسم الطالب';

    let colIdx = 3; // 0-based
    activeSubjects.forEach(function(s) {
      hRow1[colIdx] = String(s.name || '').trim();
      hRow2[colIdx] = 'ف1';
      hRow2[colIdx + 1] = 'ف2';
      hRow2[colIdx + 2] = 'المعدل';
      colIdx += 3;
    });

    hRow1[colIdx] = 'النتيجة النهائية';
    hRow2[colIdx] = 'المجموع';
    hRow2[colIdx + 1] = 'المعدل';

    const headerRange = sheet.getRange(5, 1, 2, tableCols);
    headerRange.setValues([hRow1, hRow2]);

    // Merge cells persis seperti handleExportExcel
    sheet.getRange(5, 1, 2, 1).merge();
    sheet.getRange(5, 2, 2, 1).merge();
    sheet.getRange(5, 3, 2, 1).merge();

    let mergeCol = 4; // 1-based
    activeSubjects.forEach(function() {
      sheet.getRange(5, mergeCol, 1, 3).merge();
      mergeCol += 3;
    });
    sheet.getRange(5, mergeCol, 1, 2).merge();

    // Format warna & font Header Tabel
    sheet.getRange(5, 1, 1, tableCols).setBackground('#064E3B');
    sheet.getRange(6, 1, 1, tableCols).setBackground('#047857');
    headerRange
      .setFontFamily('Calibri')
      .setFontSize(10)
      .setFontWeight('bold')
      .setFontColor('#FFFFFF')
      .setHorizontalAlignment('center')
      .setVerticalAlignment('middle')
      .setWrap(true)
      .setBorder(true, true, true, true, true, true, '#D1D5DB', SpreadsheetApp.BorderStyle.SOLID);

    startDataRow = 7;
  } else {
    sheet.setRowHeight(5, 30);
    const headers = ['م', 'رقم القيد', 'اسم الطالب']
      .concat(activeSubjects.map(function(s) { return String(s.name || '').trim(); }))
      .concat(['المجموع', 'النسبة / المعدل']);

    const headerRange = sheet.getRange(5, 1, 1, tableCols);
    headerRange.setValues([headers])
      .setBackground('#064E3B')
      .setFontFamily('Calibri')
      .setFontSize(11)
      .setFontWeight('bold')
      .setFontColor('#FFFFFF')
      .setHorizontalAlignment('center')
      .setVerticalAlignment('middle')
      .setWrap(true)
      .setBorder(true, true, true, true, true, true, '#D1D5DB', SpreadsheetApp.BorderStyle.SOLID);

    startDataRow = 6;
  }

  // =========================================================================
  // RENDER BARIS DATA MAHASISWA (BATCH SETVALUES + WARNA IDENTIK EXPORT EXCEL)
  // =========================================================================
  if (activeRows.length === 0) {
    sheet.setRowHeight(startDataRow, 28);
    sheet.getRange(startDataRow, 1, 1, tableCols).merge()
      .setValue('لا يوجد طلاب مسجلون في هذا الفصل الدراسي')
      .setBackground('#F9FAFB')
      .setFontColor('#6B7280')
      .setFontFamily('Calibri')
      .setFontSize(11)
      .setFontWeight('bold')
      .setHorizontalAlignment('center')
      .setVerticalAlignment('middle')
      .setBorder(true, true, true, true, true, true, '#D1D5DB', SpreadsheetApp.BorderStyle.SOLID);
    return;
  }

  const valuesMatrix = [];
  const bgMatrix = [];
  const fontColorMatrix = [];
  const fontWeightMatrix = [];
  const fontSizeMatrix = [];
  const hAlignMatrix = [];

  activeRows.forEach(function(row, rowIdx) {
    let rowSum = 0;
    let count = 0;
    let hasFailingScore = false;

    if (viewMode === 'COMBINED') {
      activeSubjects.forEach(function(s) {
        const g = row.grades[String(s.id).trim()];
        if (g) {
          rowSum += g.avg;
          count++;
          if (g.sem1 < 60 || g.sem2 < 60 || g.avg < 60) {
            hasFailingScore = true;
          }
        }
      });
    } else {
      activeSubjects.forEach(function(s) {
        const g = row.grades[String(s.id).trim()];
        const val = g ? (viewMode === 'SEM1' ? g.sem1 : g.sem2) : 0;
        if (g) {
          rowSum += val;
          count++;
          if (val < 60) {
            hasFailingScore = true;
          }
        }
      });
    }

    const rowFinalAvg = count > 0 ? (rowSum / count) : 0;
    if (rowFinalAvg < 60) {
      hasFailingScore = true;
    }

    const rVals = new Array(tableCols).fill('');
    const rBgs = new Array(tableCols).fill('#FFFFFF');
    const rColors = new Array(tableCols).fill('#1F2937');
    const rWeights = new Array(tableCols).fill('normal');
    const rSizes = new Array(tableCols).fill(10);
    const rAligns = new Array(tableCols).fill('center');

    // Kolom 1: م (Nomor)
    rVals[0] = rowIdx + 1;
    rColors[0] = '#6B7280';

    // Kolom 2: رقم القيد (NIM)
    rVals[1] = row.student.id;
    rColors[1] = hasFailingScore ? '#DC2626' : '#4B5563';

    // Kolom 3: اسم الطالب (Nama Mahasiswa)
    rVals[2] = row.student.name;
    rAligns[2] = 'right';
    rSizes[2] = 11;
    if (hasFailingScore) {
      rColors[2] = '#DC2626';
      rWeights[2] = 'bold';
      rBgs[2] = '#FFF1F2';
    } else {
      rColors[2] = '#1F2937';
      rWeights[2] = 'normal';
    }

    const remDetails = row.remidiDetails || {};
    let cIdx = 3; // 0-based

    if (viewMode === 'COMBINED') {
      activeSubjects.forEach(function(s) {
        const sId = String(s.id).trim();
        const g = row.grades[sId];
        const s1 = g ? g.sem1 : 0;
        const s2 = g ? g.sem2 : 0;
        const avg = g ? parseFloat(g.avg.toFixed(1)) : 0;
        const subRem = remDetails[sId];

        // Sem 1 (ف1)
        rVals[cIdx] = g ? s1 : '-';
        if (g && s1 < 60) {
          rColors[cIdx] = '#DC2626';
          rWeights[cIdx] = 'bold';
          rBgs[cIdx] = '#FEE2E2';
        } else if (subRem && subRem.isRemidiSem1) {
          rColors[cIdx] = '#065F46';
          rWeights[cIdx] = 'bold';
          rBgs[cIdx] = '#ECFDF5';
        } else {
          rColors[cIdx] = '#374151';
        }

        // Sem 2 (ف2)
        rVals[cIdx + 1] = g ? s2 : '-';
        if (g && s2 < 60) {
          rColors[cIdx + 1] = '#DC2626';
          rWeights[cIdx + 1] = 'bold';
          rBgs[cIdx + 1] = '#FEE2E2';
        } else if (subRem && subRem.isRemidiSem2) {
          rColors[cIdx + 1] = '#065F46';
          rWeights[cIdx + 1] = 'bold';
          rBgs[cIdx + 1] = '#ECFDF5';
        } else {
          rColors[cIdx + 1] = '#374151';
        }

        // Rata-rata Matkul (المعدل)
        rVals[cIdx + 2] = g ? avg : '-';
        rWeights[cIdx + 2] = 'bold';
        if (g && avg < 60) {
          rColors[cIdx + 2] = '#DC2626';
          rBgs[cIdx + 2] = '#FEE2E2';
        } else {
          rColors[cIdx + 2] = '#1F2937';
          rBgs[cIdx + 2] = '#F9FAFB';
        }

        cIdx += 3;
      });

      // Kolom المجموع (Total Sum)
      rVals[cIdx] = parseFloat(rowSum.toFixed(1));
      rColors[cIdx] = '#064E3B';
      rWeights[cIdx] = 'bold';
      rBgs[cIdx] = '#E6F4EA';

      // Kolom المعدل (Final Average)
      rVals[cIdx + 1] = parseFloat(rowFinalAvg.toFixed(2));
      rWeights[cIdx + 1] = 'bold';
      if (rowFinalAvg < 60) {
        rColors[cIdx + 1] = '#DC2626';
        rBgs[cIdx + 1] = '#FEE2E2';
      } else {
        rColors[cIdx + 1] = '#064E3B';
        rBgs[cIdx + 1] = '#E6F4EA';
      }
    } else {
      activeSubjects.forEach(function(s) {
        const sId = String(s.id).trim();
        const g = row.grades[sId];
        const val = g ? (viewMode === 'SEM1' ? g.sem1 : g.sem2) : 0;
        const subRem = remDetails[sId];
        const isRem = viewMode === 'SEM1' ? (subRem && subRem.isRemidiSem1) : (subRem && subRem.isRemidiSem2);

        rVals[cIdx] = g ? val : '-';
        if (g && val < 60) {
          rColors[cIdx] = '#DC2626';
          rWeights[cIdx] = 'bold';
          rBgs[cIdx] = '#FEE2E2';
        } else if (isRem) {
          rColors[cIdx] = '#065F46';
          rWeights[cIdx] = 'bold';
          rBgs[cIdx] = '#ECFDF5';
        } else {
          rColors[cIdx] = '#1F2937';
        }
        cIdx++;
      });

      // Kolom المجموع (Sum)
      rVals[cIdx] = rowSum;
      rColors[cIdx] = '#064E3B';
      rWeights[cIdx] = 'bold';
      rBgs[cIdx] = '#E6F4EA';

      // Kolom النسبة / المعدل (Final Avg)
      rVals[cIdx + 1] = parseFloat(rowFinalAvg.toFixed(2));
      rWeights[cIdx + 1] = 'bold';
      if (rowFinalAvg < 60) {
        rColors[cIdx + 1] = '#DC2626';
        rBgs[cIdx + 1] = '#FEE2E2';
      } else {
        rColors[cIdx + 1] = '#064E3B';
        rBgs[cIdx + 1] = '#E6F4EA';
      }
    }

    valuesMatrix.push(rVals);
    bgMatrix.push(rBgs);
    fontColorMatrix.push(rColors);
    fontWeightMatrix.push(rWeights);
    fontSizeMatrix.push(rSizes);
    hAlignMatrix.push(rAligns);
  });

  // Tulis seluruh baris mahasiswa sekaligus dengan Batch Operations
  const dataRange = sheet.getRange(startDataRow, 1, valuesMatrix.length, tableCols);
  dataRange
    .setValues(valuesMatrix)
    .setBackgrounds(bgMatrix)
    .setFontColors(fontColorMatrix)
    .setFontWeights(fontWeightMatrix)
    .setFontSizes(fontSizeMatrix)
    .setHorizontalAlignments(hAlignMatrix)
    .setFontFamily('Calibri')
    .setVerticalAlignment('middle')
    .setBorder(true, true, true, true, true, true, '#D1D5DB', SpreadsheetApp.BorderStyle.SOLID);

  sheet.setRowHeights(startDataRow, valuesMatrix.length, 24);

  // Set lebar kolom proporsional persis seperti handleExportExcel
  sheet.setColumnWidth(1, 55);   // م
  sheet.setColumnWidth(2, 115);  // رقم القيد
  sheet.setColumnWidth(3, 220);  // اسم الطالب
  for (let c = 4; c <= tableCols; c++) {
    sheet.setColumnWidth(c, 85);
  }
}

// =========================================================================
// 7. GENERATOR PDF SOAL UJIAN 1 HALAMAN A4 (AUTO-FIT SINGLE PAGE ENGINE)
// =========================================================================
function handleGenerateExamPdfRouter(paperId, templateIdParam) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const remidiRecords = getSheetData(ss, 'remidi_records');
  const years = getSheetData(ss, 'academic_years');

  const row = remidiRecords.find(function(r) {
    return String(r.id || '').trim() === String(paperId || '').trim();
  });

  if (!row || !row.notes) {
    return jsonResponse({ success: false, message: "Data soal ujian belum ditemukan di Spreadsheet." });
  }

  let paper = null;
  try {
    paper = JSON.parse(String(row.notes).trim());
  } catch (e) {
    return jsonResponse({ success: false, message: "Format data soal tidak valid." });
  }

  let activeTemplateId = String(templateIdParam || TEMPLATE_ID_EXAM || '').trim();
  if (!activeTemplateId) {
    const settingRow = remidiRecords.find(function(r) {
      return String(r.id || '').trim() === 'EXAMSETTINGS_' + String(paper.academicYearId || '').trim();
    });
    if (settingRow && settingRow.notes) {
      try {
        const parsedSetting = JSON.parse(String(settingRow.notes).trim());
        activeTemplateId = String(parsedSetting.googleDocTemplateId || '').trim();
      } catch (e) {}
    }
  }

  if (!activeTemplateId) {
    return jsonResponse({
      success: false,
      message: "ID Template Google Docs belum diatur. Silakan masukkan Link/ID Google Docs di menu Pengaturan Template Soal."
    });
  }

  const yearObj = years.find(function(y) {
    return String(y.id || '').trim() === String(paper.academicYearId || '').trim();
  });
  const yearName = yearObj ? String(yearObj.name || yearObj.id) : String(paper.academicYearId || '');
  const semesterLabel = Number(paper.semester) === 2 ? 'الفصل الدراسي الثاني' : 'الفصل الدراسي الأول';
  const examTypeLabel = paper.isRemidi ? 'الاختبار التكميلي' : 'الامتحان النهائي';
  const genderLabel = String(paper.classGender || '').toUpperCase() === 'FEMALE' ? 'بنات' : 'بنين';

  const questions = Array.isArray(paper.questions) ? paper.questions : [];
  const abjadLetters = ['أ', 'ب', 'ج', 'د', 'هـ', 'و', 'ز', 'ح', 'ط', 'ي'];
  const ordinalArabic = [
    'السؤال الأول', 'السؤال الثاني', 'السؤال الثالث', 'السؤال الرابع', 'السؤال الخامس',
    'السؤال السادس', 'السؤال السابع', 'السؤال الثامن', 'السؤال التاسع', 'السؤال العاشر'
  ];

  // Hitung kepadatan baris & karakter untuk Auto-Fit 1 Halaman A4
  let estimatedLines = 0;
  const formattedLines = [];

  questions.forEach(function(q, qIdx) {
    const qHeader = (qIdx < ordinalArabic.length ? ordinalArabic[qIdx] : ('السؤال ' + (qIdx + 1))) + ': ';
    const mainText = String(q.questionText || '').trim();
    formattedLines.push(qHeader + mainText);
    estimatedLines += Math.max(1, Math.ceil((qHeader.length + mainText.length) / 75));

    if (Array.isArray(q.poetryVerses) && q.poetryVerses.length > 0) {
      q.poetryVerses.forEach(function(v) {
        const first = String(v.firstHemistich || '').trim();
        const second = String(v.secondHemistich || '').trim();
        if (first || second) {
          formattedLines.push('      ' + first + '     ...     ' + second);
          estimatedLines += 1.2;
        }
      });
    }

    if (Array.isArray(q.subPoints) && q.subPoints.length > 0) {
      const isCompact = q.subPoints.every(function(sp) { return String(sp || '').length <= 28; }) && q.subPoints.length >= 2;
      if (isCompact && questions.length >= 5) {
        const inlineParts = q.subPoints.map(function(sp, sIdx) {
          const prefix = q.subPointStyle === 'NUMERIC' ? ((sIdx + 1) + '.') : ((abjadLetters[sIdx] || (sIdx + 1)) + '.');
          return prefix + ' ' + String(sp || '').trim();
        });
        formattedLines.push('   ' + inlineParts.join('   |   '));
        estimatedLines += Math.ceil(inlineParts.join('   ').length / 80);
      } else {
        q.subPoints.forEach(function(sp, sIdx) {
          const prefix = q.subPointStyle === 'NUMERIC' ? ((sIdx + 1) + '.') : ((abjadLetters[sIdx] || (sIdx + 1)) + '.');
          const lineStr = '   ' + prefix + ' ' + String(sp || '').trim();
          formattedLines.push(lineStr);
          estimatedLines += Math.max(1, Math.ceil(lineStr.length / 80));
        });
      }
    }
  });

  // Tentukan skala font otomatis agar selalu pas 1 Halaman A4
  let targetFontSize = 14;
  let targetLineSpacing = 1.25;
  if (estimatedLines > 32) {
    targetFontSize = 10;
    targetLineSpacing = 1.0;
  } else if (estimatedLines > 25) {
    targetFontSize = 11;
    targetLineSpacing = 1.05;
  } else if (estimatedLines > 18) {
    targetFontSize = 12;
    targetLineSpacing = 1.12;
  } else if (estimatedLines > 12) {
    targetFontSize = 13;
    targetLineSpacing = 1.18;
  }

  const copyFile = DriveApp.getFileById(activeTemplateId).makeCopy('Temp_Soal_' + paper.id);
  const doc = DocumentApp.openById(copyFile.getId());
  const body = doc.getBody();

  const isiSoalJoined = formattedLines.join('\n');

  // Tentukan nama dosen cetak: 'مجموعة المدرسين' jika matkul memiliki kelompok multi-dosen, atau dosen Sem 2 jika diganti
  const sslRowsForExam = getSheetData(ss, 'subject_student_lecturers');
  const hasGroupForExam = sslRowsForExam.some(function(ssl) {
    return String(ssl.classSubjectId || '').trim() === String(paper.classSubjectId || '').trim();
  });
  let printedExamLecturer = String(paper.displayLecturerName || paper.lecturerName || '');
  if (hasGroupForExam || paper.isMultiLecturerGroup) {
    printedExamLecturer = 'مجموعة المدرسين';
  } else if (Number(paper.semester) === 2) {
    const csRowsForExam = getSheetData(ss, 'class_subjects');
    const csMatch = csRowsForExam.find(function(c) {
      return String(c.id || '').trim() === String(paper.classSubjectId || '').trim();
    });
    if (csMatch && csMatch.lecturerIdSem2 && String(csMatch.lecturerIdSem2).trim() !== '') {
      const usersForExam = getSheetData(ss, 'users');
      const u2 = usersForExam.find(function(u) {
        return String(u.id || '').trim().toLowerCase() === String(csMatch.lecturerIdSem2).trim().toLowerCase();
      });
      if (u2 && u2.name) printedExamLecturer = String(u2.name).trim();
    }
  }

  replaceDocumentPlaceholders(doc, {
    '{{TAHUN_AJARAN}}': yearName,
    '{{TAHUN_AKADEMIK}}': yearName,
    '{{SEMESTER}}': semesterLabel,
    '{{JENIS_UJIAN}}': examTypeLabel,
    '{{MATA_KULIAH}}': String(paper.subjectName || ''),
    '{{KODE_MK}}': String(paper.subjectCode || ''),
    '{{KELAS}}': String(paper.className || ''),
    '{{BAGIAN}}': genderLabel,
    '{{DOSEN}}': printedExamLecturer,
    '{{WAKTU}}': String(paper.durationText || '90 دقيقة'),
    '{{PETUNJUK}}': String(
      !paper.instructionText || paper.instructionText === 'أجب عن الأسئلة الآتية مستعيناً بالله تعالى:'
        ? 'أجب عما يلي:'
        : paper.instructionText
    ),
    '{{ISI_SOAL}}': isiSoalJoined
  });

  // Terapkan ukuran font & line spacing otomatis pada paragraf soal
  const paragraphs = body.getParagraphs();
  for (let i = 0; i < paragraphs.length; i++) {
    const pText = paragraphs[i].getText();
    if (pText.indexOf('السؤال') !== -1 || pText.indexOf('...') !== -1 || pText.indexOf('***') !== -1) {
      paragraphs[i].setFontSize(targetFontSize);
      paragraphs[i].setLineSpacing(targetLineSpacing);
      paragraphs[i].setSpacingAfter(targetFontSize >= 13 ? 4 : 2);
      if (pText.indexOf('...') !== -1 || pText.indexOf('***') !== -1) {
        paragraphs[i].setAlignment(DocumentApp.HorizontalAlignment.CENTER);
      }
    }
  }

  doc.saveAndClose();

  const pdfBlob = copyFile.getAs('application/pdf');
  const base64 = Utilities.base64Encode(pdfBlob.getBytes());
  copyFile.setTrashed(true);

  return jsonResponse({
    success: true,
    base64: base64,
    filename: 'Soal_' + String(paper.subjectName || paper.classSubjectId) + '_' + paper.period + '.pdf'
  });
}

// =========================================================================
// 8. SHEET KHUSUS DATABASE SOAL ('exam_papers') & PREVIEW SOAL ('preview_soal')
// =========================================================================

const EXAM_PERIOD_ARABIC_MAP = {
  'UAS_SEM1': 'الامتحان النهائي - الفصل الأول',
  'UAS_SEM2': 'الامتحان النهائي - الفصل الثاني',
  'REMIDI_SEM1': 'الاختبار التكميلي - الفصل الأول',
  'REMIDI_SEM2': 'الاختبار التكميلي - الفصل الثاني'
};

const EXAM_PERIOD_LABELS_LIST = [
  'الامتحان النهائي - الفصل الأول',
  'الامتحان النهائي - الفصل الثاني',
  'الاختبار التكميلي - الفصل الأول',
  'الاختبار التكميلي - الفصل الثاني'
];

const EXAM_STATUS_ARABIC_MAP = {
  'DRAFT': 'مسودة (قيد الإعداد)',
  'SUBMITTED': 'مرسلة (بانتظار مراجعة الرئيس)',
  'REVISION': 'مفتوحة للتعديل (مراجعة)',
  'RESUBMITTED': 'تم التعديل بعد المراجعة (بانتظار الاعتماد)',
  'APPROVED': 'معتمدة نهائياً (جاهزة للطباعة)'
};

function getPeriodCodeFromArabicLabel(label) {
  const clean = String(label || '').trim().replace('الاختبار النهائي', 'الامتحان النهائي');
  for (var code in EXAM_PERIOD_ARABIC_MAP) {
    if (EXAM_PERIOD_ARABIC_MAP[code] === clean) return code;
  }
  return 'UAS_SEM1';
}

/**
 * Menghapus tag HTML (<b>, <i>, <u>) dan penanda Markdown (**, *, __) agar teks sel Spreadsheet bersih.
 */
function stripExamFormattingTags(rawStr) {
  return String(rawStr || '')
    .replace(/<\/?(?:b|strong|i|em|u|span)[^>]*>/gi, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1$2');
}

/**
 * Menerapkan RichTextValue pada sel Spreadsheet sehingga teks soal tetap berketebalan normal (biasa),
 * dan hanya judul nomor soal (السؤال الأول:) serta kata yang sengaja di-bold/italic/underline oleh dosen
 * yang diformat sesuai aslinya tanpa menampilkan tag HTML/Markdown mentah.
 */
function setSpreadsheetCellWithRichFormatting(sheet, row, col, numCols, boldUnderlinePrefix, rawBodyText, fontSize, fontColor, bgColor, hAlign) {
  const prefix = String(boldUnderlinePrefix || '');
  const raw = String(rawBodyText || '');

  // Konversi tag HTML ke penanda seragam sebelum diparsing
  const normalized = raw
    .replace(/<(?:b|strong)\b[^>]*>([\s\S]*?)<\/(?:b|strong)>/gi, '**$1**')
    .replace(/<u\b[^>]*>([\s\S]*?)<\/u>/gi, '__$1__')
    .replace(/<(?:i|em)\b[^>]*>([\s\S]*?)<\/(?:i|em)>/gi, '*$1*')
    .replace(/<\/?(?:span|div|p)[^>]*>/gi, '');

  // Parsing karakter demi karakter untuk mencatat rentang bold (**), underline (__), dan italic (*)
  let cleanBody = '';
  const spans = [];
  let i = 0;
  let activeBold = false;
  let activeUnderline = false;
  let activeItalic = false;

  while (i < normalized.length) {
    if (normalized.substr(i, 2) === '**') {
      activeBold = !activeBold;
      i += 2;
      continue;
    }
    if (normalized.substr(i, 2) === '__') {
      activeUnderline = !activeUnderline;
      i += 2;
      continue;
    }
    if (normalized[i] === '*' && normalized[i + 1] !== '*') {
      activeItalic = !activeItalic;
      i += 1;
      continue;
    }
    const chIndex = prefix.length + cleanBody.length;
    cleanBody += normalized[i];
    if (activeBold || activeUnderline || activeItalic) {
      spans.push({
        idx: chIndex,
        bold: activeBold,
        underline: activeUnderline,
        italic: activeItalic
      });
    }
    i++;
  }

  const fullCleanText = prefix + cleanBody;
  const targetRange = numCols > 1 ? sheet.getRange(row, col, 1, numCols).merge() : sheet.getRange(row, col);

  targetRange
    .setValue(fullCleanText)
    .setFontFamily('Traditional Arabic')
    .setFontSize(fontSize || 16)
    .setFontWeight('normal')
    .setFontStyle('normal')
    .setFontLine('none')
    .setFontColor(fontColor || '#000000')
    .setBackground(bgColor || '#FFFFFF')
    .setHorizontalAlignment(hAlign || 'right')
    .setVerticalAlignment('middle')
    .setWrap(true);

  if (fullCleanText.length > 0 && (prefix.length > 0 || spans.length > 0)) {
    try {
      const builder = SpreadsheetApp.newRichTextValue().setText(fullCleanText);
      const baseStyle = SpreadsheetApp.newTextStyle()
        .setFontFamily('Traditional Arabic')
        .setFontSize(fontSize || 16)
        .setForegroundColor(fontColor || '#000000')
        .setBold(false)
        .setItalic(false)
        .setUnderline(false)
        .build();
      builder.setTextStyle(0, fullCleanText.length, baseStyle);

      if (prefix.length > 0) {
        const prefixStyle = SpreadsheetApp.newTextStyle()
          .setFontFamily('Traditional Arabic')
          .setFontSize(fontSize || 16)
          .setForegroundColor(fontColor || '#000000')
          .setBold(true)
          .setUnderline(true)
          .build();
        builder.setTextStyle(0, prefix.length, prefixStyle);
      }

      // Gabungkan span berurutan yang memiliki gaya identik agar efisien
      let runStart = -1;
      let prevSpan = null;
      for (let s = 0; s <= spans.length; s++) {
        const cur = s < spans.length ? spans[s] : null;
        const isContiguous =
          cur &&
          prevSpan &&
          cur.idx === prevSpan.idx + 1 &&
          cur.bold === prevSpan.bold &&
          cur.underline === prevSpan.underline &&
          cur.italic === prevSpan.italic;

        if (!isContiguous) {
          if (prevSpan && runStart !== -1) {
            const runStyle = SpreadsheetApp.newTextStyle()
              .setFontFamily('Traditional Arabic')
              .setFontSize(fontSize || 16)
              .setForegroundColor(fontColor || '#000000')
              .setBold(Boolean(prevSpan.bold))
              .setUnderline(Boolean(prevSpan.underline))
              .setItalic(Boolean(prevSpan.italic))
              .build();
            builder.setTextStyle(runStart, prevSpan.idx + 1, runStyle);
          }
          if (cur) {
            runStart = cur.idx;
          }
        }
        prevSpan = cur;
      }

      sheet.getRange(row, col).setRichTextValue(builder.build());
    } catch (rtErr) {
      // Abaikan jika RichTextValue gagal pada environment tertentu; teks bersih sudah tertulis
    }
  }
}

function formatQuestionsForSpreadsheetCell(questions) {
  if (!Array.isArray(questions) || questions.length === 0) return '';
  const ordinals = [
    'السؤال الأول', 'السؤال الثاني', 'السؤال الثالث', 'السؤال الرابع', 'السؤال الخامس',
    'السؤال السادس', 'السؤال السابع', 'السؤال الثامن', 'السؤال التاسع', 'السؤال العاشر',
    'السؤال الحادي عشر', 'السؤال الثاني عشر', 'السؤال الثالث عشر', 'السؤال الرابع عشر', 'السؤال الخامس عشر'
  ];
  const abjad = ['أ', 'ب', 'ج', 'د', 'هـ', 'و', 'ز', 'ح', 'ط', 'ي'];
  const blocks = [];

  questions.forEach(function(q, idx) {
    const title = (idx < ordinals.length ? ordinals[idx] : ('السؤال (' + (idx + 1) + ')')) + ': ';
    const lines = [title + stripExamFormattingTags(String(q.questionText || '').trim())];

    if (Array.isArray(q.poetryVerses) && q.poetryVerses.length > 0) {
      q.poetryVerses.forEach(function(v) {
        const f = stripExamFormattingTags(String(v.firstHemistich || '').trim());
        const s = stripExamFormattingTags(String(v.secondHemistich || '').trim());
        if (f || s) {
          lines.push('   ' + f + '   ...   ' + s);
        }
      });
    }

    if (Array.isArray(q.subPoints) && q.subPoints.length > 0) {
      q.subPoints.forEach(function(sp, sIdx) {
        const text = stripExamFormattingTags(String(sp || '').trim());
        if (!text) return;
        const prefix = q.subPointStyle === 'NUMERIC' ? ((sIdx + 1) + '.') : ((abjad[sIdx] || (sIdx + 1)) + '.');
        lines.push('   ' + prefix + ' ' + text);
      });
    }

    blocks.push(lines.join('\n'));
  });

  return blocks.join('\n\n');
}

function ensureExamSheetsExist(ssParam) {
  try {
    const ss = ssParam || SpreadsheetApp.getActiveSpreadsheet();
    const dbSheet = ss.getSheetByName(EXAM_DB_SHEET_NAME);
    const previewSheet = ss.getSheetByName(EXAM_PREVIEW_SHEET_NAME);
    let needsRepair = !dbSheet || !previewSheet;
    if (!needsRepair && previewSheet) {
      const d2Val = String(previewSheet.getRange('D2').getValue() || '').trim();
      const b4Val = String(previewSheet.getRange('B4').getValue() || '').trim();
      if (d2Val.indexOf('الاختبار النهائي') !== -1 || b4Val === 'المقرر الدراسي:') {
        needsRepair = true;
      }
    }
    if (needsRepair) {
      syncExamPapersTableAndPreview(ss, []);
    }
  } catch (err) {
    console.warn('ensureExamSheetsExist warning:', err);
  }
}

function setupExamSheetsManual() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  syncExamPapersTableAndPreview(ss, []);
  const previewSheet = ss.getSheetByName(EXAM_PREVIEW_SHEET_NAME);
  if (previewSheet) {
    renderExamPreviewSheet(ss, previewSheet, 'INIT');
  }
}

function refreshExamPreviewManual() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let previewSheet = ss.getSheetByName(EXAM_PREVIEW_SHEET_NAME);
  if (!previewSheet) {
    setupExamSheetsManual();
  } else {
    renderExamPreviewSheet(ss, previewSheet, 'FILTER_CHANGED');
  }
}

function handleSyncExamSheets(payload) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const previewSheet = ss.getSheetByName(EXAM_PREVIEW_SHEET_NAME);
  if (previewSheet) {
    previewSheet.getRange(2, 1, 1, 10).clearDataValidations();
    if (payload && payload.yearName) {
      previewSheet.getRange('B2').setValue(String(payload.yearName).trim());
    }
    if (payload && payload.period && EXAM_PERIOD_ARABIC_MAP[payload.period]) {
      previewSheet.getRange('D2').setValue(EXAM_PERIOD_ARABIC_MAP[payload.period]);
    }
  }
  syncExamPapersTableAndPreview(ss, []);
  return jsonResponse({
    success: true,
    dbSheet: EXAM_DB_SHEET_NAME,
    previewSheet: EXAM_PREVIEW_SHEET_NAME
  });
}

/**
 * Menyinkronkan seluruh data soal ujian (EXAMPAPER_*) ke sheet khusus 'exam_papers'
 * dengan kolom-kolom rapi untuk semua tahun, periode, kelas, dosen, dan mata kuliah,
 * lalu memperbarui sheet 'preview_soal'.
 */
function syncExamPapersTableAndPreview(ssParam, incomingRows) {
  const ss = ssParam || SpreadsheetApp.getActiveSpreadsheet();
  let dbSheet = ss.getSheetByName(EXAM_DB_SHEET_NAME);
  const headers = [
    'id',
    'academicYearId',
    'academicYearName',
    'period',
    'periodLabel',
    'classId',
    'className',
    'classGender',
    'classSubjectId',
    'subjectName',
    'lecturerId',
    'lecturerName',
    'status',
    'statusArabic',
    'instructionText',
    'formattedQuestions',
    'revisionNotes',
    'updatedAt',
    'notes'
  ];

  if (!dbSheet) {
    dbSheet = ss.insertSheet(EXAM_DB_SHEET_NAME);
    try { dbSheet.setRightToLeft(true); } catch (e) {}
    dbSheet.appendRow(headers);
    dbSheet.getRange(1, 1, 1, headers.length)
      .setBackground('#064E3B')
      .setFontColor('#FFFFFF')
      .setFontWeight('bold')
      .setFontFamily('Traditional Arabic')
      .setFontSize(13)
      .setHorizontalAlignment('center');
    dbSheet.setFrozenRows(1);
  }

  const years = getSheetData(ss, 'academic_years');
  const yearNameMap = {};
  years.forEach(function(y) {
    yearNameMap[String(y.id || '').trim()] = String(y.name || y.id || '').trim();
  });

  // Gabungkan semua EXAMPAPER_* dari remidi_records + incomingRows
  const remidiRecords = getSheetData(ss, 'remidi_records');
  const paperMap = new Map();

  remidiRecords.forEach(function(r) {
    const id = String(r.id || '').trim();
    if (id.indexOf('EXAMPAPER_') === 0 && r.notes) {
      paperMap.set(id, String(r.notes).trim());
    }
  });

  let lastIncomingPaperObj = null;
  if (Array.isArray(incomingRows)) {
    incomingRows.forEach(function(r) {
      const id = String(r.id || '').trim();
      if (id.indexOf('EXAMPAPER_') === 0 && r.notes) {
        const raw = String(r.notes).trim();
        paperMap.set(id, raw);
        try {
          const parsedIncoming = JSON.parse(raw);
          const incSt = String((parsedIncoming && parsedIncoming.status) || 'DRAFT').trim().toUpperCase();
          const incReq = String((parsedIncoming && parsedIncoming.editRequestStatus) || '').trim().toUpperCase();
          const incAdm = Boolean(parsedIncoming && parsedIncoming.isAdminDraft);
          if (!(incSt === 'DRAFT' && incReq !== 'APPROVED' && !incAdm)) {
            lastIncomingPaperObj = parsedIncoming;
          }
        } catch (e) {}
      }
    });
  }

  const existingData = dbSheet.getDataRange().getValues();
  const existingRowIndexMap = new Map();
  for (let i = 1; i < existingData.length; i++) {
    const rowId = String(existingData[i][0] || '').trim();
    if (rowId) {
      existingRowIndexMap.set(rowId, i);
      // Jika ada di exam_papers tapi belum ada di paperMap, pertahankan
      if (!paperMap.has(rowId) && existingData[i][18]) {
        paperMap.set(rowId, String(existingData[i][18]).trim());
      }
    }
  }

  let updatedExisting = false;
  const rowsToAppend = [];

  paperMap.forEach(function(rawJson, paperId) {
    let p = null;
    try {
      p = JSON.parse(rawJson);
    } catch (e) {
      return;
    }
    if (!p) return;

    const statusCode = String(p.status || 'DRAFT').trim().toUpperCase();
    const editReqStatus = String(p.editRequestStatus || '').trim().toUpperCase();
    const isAdminDraft = Boolean(p.isAdminDraft);
    // المسودة الخاصة بالمدرس لا تظهر في شيت الإدارة والمعاينة حتى يضغط الإرسال النهائي
    if (statusCode === 'DRAFT' && editReqStatus !== 'APPROVED' && !isAdminDraft) {
      return;
    }

    const yearId = String(p.academicYearId || '').trim();
    const yearName = yearNameMap[yearId] || yearId;
    const periodCode = String(p.period || 'UAS_SEM1').trim();
    const periodLabel = EXAM_PERIOD_ARABIC_MAP[periodCode] || periodCode;
    const genderAr = String(p.classGender || '').toUpperCase() === 'FEMALE' ? 'بنات' : 'بنين';
    const baseStatusAr = EXAM_STATUS_ARABIC_MAP[statusCode] || statusCode;
    const statusAr = p.isPrintedInEnvelope ? (baseStatusAr + ' [في المظروف السري ✓]') : baseStatusAr;
    const formattedQ = formatQuestionsForSpreadsheetCell(p.questions || []);

    const rowArr = [
      paperId,
      yearId,
      yearName,
      periodCode,
      periodLabel,
      String(p.classId || '').trim(),
      String(p.className || '').trim(),
      genderAr,
      String(p.classSubjectId || '').trim(),
      String(p.subjectName || '').trim(),
      String(p.lecturerId || '').trim(),
      String(p.lecturerName || '').trim(),
      statusCode,
      statusAr,
      String(
        !p.instructionText || p.instructionText === 'أجب عن الأسئلة الآتية مستعيناً بالله تعالى:'
          ? 'أجب عما يلي:'
          : p.instructionText
      ).trim(),
      formattedQ,
      String(p.revisionNotes || p.previousRevisionNotes || '').trim(),
      String(p.updatedAt || new Date().toISOString()).trim(),
      rawJson
    ];

    if (existingRowIndexMap.has(paperId)) {
      const idx = existingRowIndexMap.get(paperId);
      existingData[idx] = rowArr;
      updatedExisting = true;
    } else {
      rowsToAppend.push(rowArr);
    }
  });

  if (updatedExisting && existingData.length > 1) {
    dbSheet.getRange(1, 1, existingData.length, headers.length).setValues(existingData);
  }
  if (rowsToAppend.length > 0) {
    dbSheet.getRange(dbSheet.getLastRow() + 1, 1, rowsToAppend.length, headers.length).setValues(rowsToAppend);
  }

  updateMetadataTimestamp(EXAM_DB_SHEET_NAME);

  // Pastikan sheet 'preview_soal' dibuat / diperbarui
  let previewSheet = ss.getSheetByName(EXAM_PREVIEW_SHEET_NAME);
  if (!previewSheet) {
    setupExamPreviewSheet(ss);
  } else {
    // Jika ada soal yang baru saja disimpan dari aplikasi, arahkan filter preview_soal ke soal tersebut
    if (lastIncomingPaperObj) {
      previewSheet.getRange(2, 1, 1, 10).clearDataValidations();
      const incYearId = String(lastIncomingPaperObj.academicYearId || '').trim();
      const incYearName = yearNameMap[incYearId] || incYearId;
      const incPeriodCode = String(lastIncomingPaperObj.period || 'UAS_SEM1').trim();
      const incPeriodLabel = EXAM_PERIOD_ARABIC_MAP[incPeriodCode] || EXAM_PERIOD_LABELS_LIST[0];
      const incGenderAr = String(lastIncomingPaperObj.classGender || '').toUpperCase() === 'FEMALE' ? 'بنات' : 'بنين';
      const incClassName = String(lastIncomingPaperObj.className || '').trim();
      const incClassLabel = incClassName ? (incClassName + ' (' + incGenderAr + ')') : '';
      const incSubjectName = String(lastIncomingPaperObj.subjectName || '').trim();

      if (incYearName) previewSheet.getRange('B2').setValue(incYearName);
      if (incPeriodLabel) previewSheet.getRange('D2').setValue(incPeriodLabel);
      if (incClassLabel) previewSheet.getRange('F2').setValue(incClassLabel);
      previewSheet.getRange('H2').setValue('الكل');
      if (incSubjectName) previewSheet.getRange('J2').setValue(incSubjectName);
    }
    renderExamPreviewSheet(ss, previewSheet, 'DATA_SYNC');
  }
}

/**
 * Membuat & menginisialisasi sheet 'preview_soal' dengan 5 Dropdown Interaktif:
 * العام الدراسي (Tahun Akademik) | فترة الاختبار (Periode) | السنة (Kelas) | مدرس المادة (Dosen) | اسم المادة (Mata Kuliah)
 */
function setupExamPreviewSheet(ssParam) {
  const ss = ssParam || SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(EXAM_PREVIEW_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(EXAM_PREVIEW_SHEET_NAME);
  }

  try {
    sheet.setRightToLeft(true);
  } catch (e) {}

  sheet.clear();
  sheet.clearFormats();
  sheet.getRange(1, 1, 6, 12).clearDataValidations();

  const years = getSheetData(ss, 'academic_years');
  let defaultYear = years.find(function(y) {
    return y.isActive === true || String(y.isActive).toLowerCase() === 'true';
  });
  if (!defaultYear && years.length > 0) {
    defaultYear = years[years.length - 1];
  }
  const defaultYearName = defaultYear ? String(defaultYear.name || defaultYear.id || '').trim() : '';

  sheet.getRange('A2').setValue('العام الدراسي:');
  sheet.getRange('B2').setValue(defaultYearName);
  sheet.getRange('C2').setValue('فترة الاختبار:');
  sheet.getRange('D2').setValue(EXAM_PERIOD_LABELS_LIST[0]);
  sheet.getRange('E2').setValue('السنة:');
  sheet.getRange('F2').setValue('');
  sheet.getRange('G2').setValue('مدرس المادة:');
  sheet.getRange('H2').setValue('الكل');
  sheet.getRange('I2').setValue('اسم المادة:');
  sheet.getRange('J2').setValue('');

  renderExamPreviewSheet(ss, sheet, 'INIT');
}

function applyExamPreviewDropdownValidations(sheet, yearNames, classOptions, lecturerOptions, subjectOptions) {
  // B2: Tahun Akademik
  if (Array.isArray(yearNames) && yearNames.length > 0) {
    sheet.getRange('B2').setDataValidation(
      SpreadsheetApp.newDataValidation().requireValueInList(yearNames, true).setAllowInvalid(true).build()
    );
  } else {
    sheet.getRange('B2').clearDataValidations();
  }

  // D2: Periode Ujian (4 periode)
  sheet.getRange('D2').setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInList(EXAM_PERIOD_LABELS_LIST, true).setAllowInvalid(true).build()
  );

  // F2: Kelas
  if (Array.isArray(classOptions) && classOptions.length > 0) {
    sheet.getRange('F2').setDataValidation(
      SpreadsheetApp.newDataValidation().requireValueInList(classOptions, true).setAllowInvalid(true).build()
    );
  } else {
    sheet.getRange('F2').clearDataValidations();
  }

  // H2: Dosen
  if (Array.isArray(lecturerOptions) && lecturerOptions.length > 0) {
    sheet.getRange('H2').setDataValidation(
      SpreadsheetApp.newDataValidation().requireValueInList(lecturerOptions, true).setAllowInvalid(true).build()
    );
  } else {
    sheet.getRange('H2').clearDataValidations();
  }

  // J2: Mata Kuliah
  if (Array.isArray(subjectOptions) && subjectOptions.length > 0) {
    sheet.getRange('J2').setDataValidation(
      SpreadsheetApp.newDataValidation().requireValueInList(subjectOptions, true).setAllowInvalid(true).build()
    );
  } else {
    sheet.getRange('J2').clearDataValidations();
  }
}

/**
 * Merender lembar preview soal lengkap di sheet 'preview_soal' berdasarkan
 * pilihan Dropdown Tahun Akademik (B2), Periode (D2), Kelas (F2), Dosen (H2), dan Mata Kuliah (J2).
 */
function renderExamPreviewSheet(ssParam, sheetParam, reason) {
  const ss = ssParam || SpreadsheetApp.getActiveSpreadsheet();
  const sheet = sheetParam || ss.getSheetByName(EXAM_PREVIEW_SHEET_NAME);
  if (!sheet) return;

  try {
    sheet.setRightToLeft(true);
  } catch (e) {}

  // Pastikan sheet memiliki jumlah baris & kolom yang cukup
  const sheetMaxCols = sheet.getMaxColumns();
  if (sheetMaxCols < 10) {
    sheet.insertColumnsAfter(sheetMaxCols, 10 - sheetMaxCols);
  }
  const sheetMaxRows = sheet.getMaxRows();
  if (sheetMaxRows < 80) {
    sheet.insertRowsAfter(sheetMaxRows, 80 - sheetMaxRows);
  }

  const years = getSheetData(ss, 'academic_years');
  const classes = getSheetData(ss, 'classes');
  const classSubjects = getSheetData(ss, 'class_subjects');
  const masterSubjects = getSheetData(ss, 'master_subjects');
  const users = getSheetData(ss, 'users');
  const remidiRecords = getSheetData(ss, 'remidi_records');
  const examDbRows = getSheetData(ss, EXAM_DB_SHEET_NAME);

  let selectedYearName = String(sheet.getRange('B2').getValue() || '').trim();
  let selectedPeriodLabel = String(sheet.getRange('D2').getValue() || '').trim().replace('الاختبار النهائي', 'الامتحان النهائي');
  let selectedClassLabel = String(sheet.getRange('F2').getValue() || '').trim();
  let selectedLecturerName = String(sheet.getRange('H2').getValue() || '').trim();
  let selectedSubjectName = String(sheet.getRange('J2').getValue() || '').trim();

  // PENTING: Hapus seluruh Data Validation pada Baris 2 TERLEBIH DAHULU sebelum memanggil .setValue()
  // agar perubahan nilai sel B2, D2, F2, H2, atau J2 tidak pernah memicu Exception aturan validasi lama!
  sheet.getRange(2, 1, 1, 10).clearDataValidations();

  // Pastikan label di A2, C2, E2, G2, I2 selalu sesuai standar terbaru
  sheet.getRange('A2').setValue('العام الدراسي:');
  sheet.getRange('C2').setValue('فترة الاختبار:');
  sheet.getRange('E2').setValue('السنة:');
  sheet.getRange('G2').setValue('مدرس المادة:');
  sheet.getRange('I2').setValue('اسم المادة:');

  // 1. Resolusi Tahun Akademik
  let selectedYear = years.find(function(y) {
    return String(y.name || '').trim() === selectedYearName || String(y.id || '').trim() === selectedYearName;
  });
  if (!selectedYear && years.length > 0) {
    selectedYear = years.find(function(y) {
      return y.isActive === true || String(y.isActive).toLowerCase() === 'true';
    }) || years[years.length - 1];
  }
  selectedYearName = selectedYear ? String(selectedYear.name || selectedYear.id || '').trim() : '';
  sheet.getRange('B2').setValue(selectedYearName);

  const selectedYearId = selectedYear ? String(selectedYear.id || '').trim() : '';
  const yearNames = years.map(function(y) { return String(y.name || y.id || '').trim(); }).filter(Boolean);

  // 2. Resolusi Periode Ujian
  if (EXAM_PERIOD_LABELS_LIST.indexOf(selectedPeriodLabel) === -1) {
    selectedPeriodLabel = EXAM_PERIOD_LABELS_LIST[0];
  }
  sheet.getRange('D2').setValue(selectedPeriodLabel);
  const selectedPeriodCode = getPeriodCodeFromArabicLabel(selectedPeriodLabel);

  // 3. Resolusi Kelas di Tahun Akademik tersebut
  const classesInYear = classes.filter(function(c) {
    return String(c.academicYearId || '').trim() === selectedYearId;
  });
  const classOptions = classesInYear.map(formatClassOptionLabel);
  let selectedClass = classesInYear.find(function(c) {
    return formatClassOptionLabel(c) === selectedClassLabel || String(c.name || '').trim() === selectedClassLabel;
  });
  if ((reason === 'YEAR_CHANGED' || !selectedClass) && classesInYear.length > 0) {
    selectedClass = classesInYear[0];
    selectedClassLabel = formatClassOptionLabel(selectedClass);
  } else if (classesInYear.length === 0) {
    selectedClass = null;
    selectedClassLabel = '';
  } else {
    selectedClassLabel = formatClassOptionLabel(selectedClass);
  }
  sheet.getRange('F2').setValue(selectedClassLabel);

  // Peta Master Subject & Dosen
  const masterMap = {};
  masterSubjects.forEach(function(m) {
    masterMap[String(m.id || '').trim()] = String(m.name || m.id || '').trim();
  });
  const userMap = {};
  users.forEach(function(u) {
    userMap[String(u.id || '').trim().toLowerCase()] = String(u.name || u.id || '').trim();
  });

  // 4. Kumpulkan ClassSubjects di kelas terpilih (dukung lecturerIdSem2 & مجموعة المدرسين)
  const sslRowsPreview = getSheetData(ss, 'subject_student_lecturers');
  const multiLecturerCsMap = {};
  sslRowsPreview.forEach(function(ssl) {
    const cid = String(ssl.classSubjectId || '').trim();
    if (cid) multiLecturerCsMap[cid] = true;
  });
  const isSem2Preview = (selectedPeriodCode === 'UAS_SEM2' || selectedPeriodCode === 'REMIDI_SEM2');
  const classId = selectedClass ? String(selectedClass.id || '').trim() : '';
  const csInClass = classSubjects.filter(function(cs) {
    return String(cs.classId || '').trim() === classId;
  }).map(function(cs) {
    const csIdStr = String(cs.id || '').trim();
    const subName = masterMap[String(cs.masterSubjectId || '').trim()] || String(cs.masterSubjectId || '').trim();
    const effLecId = (isSem2Preview && cs.lecturerIdSem2 && String(cs.lecturerIdSem2).trim() !== '')
      ? String(cs.lecturerIdSem2).trim()
      : String(cs.lecturerId || '').trim();
    const lecName = userMap[effLecId.toLowerCase()] || effLecId || '—';
    const isGroup = Boolean(multiLecturerCsMap[csIdStr]);
    return {
      id: csIdStr,
      subjectName: subName,
      lecturerId: effLecId,
      lecturerName: lecName,
      displayLecturerName: isGroup ? 'مجموعة المدرسين' : lecName
    };
  });

  // 5. Resolusi Dropdown Dosen (الكل + daftar dosen di kelas tersebut)
  const lecturerOptions = ['الكل'];
  csInClass.forEach(function(item) {
    if (item.lecturerName && lecturerOptions.indexOf(item.lecturerName) === -1) {
      lecturerOptions.push(item.lecturerName);
    }
  });

  if (reason === 'YEAR_CHANGED' || reason === 'CLASS_CHANGED' || lecturerOptions.indexOf(selectedLecturerName) === -1) {
    selectedLecturerName = 'الكل';
  }

  // Jika user memilih Mata Kuliah tertentu di J2 (atau saat sinkronisasi data),
  // pastikan filter Dosen di H2 tidak memblokir mata kuliah yang dipilih di J2
  if (reason !== 'LECTURER_CHANGED' && selectedSubjectName) {
    const matchedSubInClass = csInClass.find(function(item) {
      return item.subjectName === selectedSubjectName;
    });
    if (matchedSubInClass && selectedLecturerName !== 'الكل' && matchedSubInClass.lecturerName !== selectedLecturerName) {
      selectedLecturerName = 'الكل';
    }
  }
  sheet.getRange('H2').setValue(selectedLecturerName);

  // 6. Resolusi Dropdown Mata Kuliah (difilter berdasarkan Kelas + Dosen)
  const filteredCs = csInClass.filter(function(item) {
    if (selectedLecturerName && selectedLecturerName !== 'الكل') {
      return item.lecturerName === selectedLecturerName;
    }
    return true;
  });
  const subjectOptions = filteredCs.map(function(item) { return item.subjectName; });
  let activeCs = filteredCs.find(function(item) { return item.subjectName === selectedSubjectName; });
  if (!activeCs && filteredCs.length > 0) {
    activeCs = filteredCs[0];
    selectedSubjectName = activeCs.subjectName;
  } else if (filteredCs.length === 0) {
    activeCs = null;
    selectedSubjectName = '';
  }
  sheet.getRange('J2').setValue(selectedSubjectName);

  // Pasang ulang Data Validation Dropdown di Baris 2 SETELAH seluruh .setValue() selesai
  applyExamPreviewDropdownValidations(sheet, yearNames, classOptions, lecturerOptions, subjectOptions);

  // Bersihkan area preview (Baris 1 dan Baris 3 ke bawah)
  const maxRows = Math.min(sheet.getMaxRows(), Math.max(sheet.getLastRow(), 35));
  const maxCols = Math.min(sheet.getMaxColumns(), Math.max(sheet.getLastColumn(), 10));
  sheet.getRange(1, 1, 1, maxCols).breakApart().clearContent().clearFormat();
  if (maxRows >= 3) {
    sheet.getRange(3, 1, maxRows - 2, maxCols).breakApart().clearContent().clearFormat();
  }

  // Format Baris 1 (Header Panel Preview)
  sheet.setRowHeight(1, 36);
  sheet.getRange(1, 1, 1, 10).merge()
    .setValue('جامعة الإمام الشافعي - معاينة أوراق أسئلة الاختبارات (بخط Traditional Arabic)')
    .setBackground('#064E3B')
    .setFontColor('#FFFFFF')
    .setFontFamily('Traditional Arabic')
    .setFontSize(16)
    .setFontWeight('bold')
    .setHorizontalAlignment('center')
    .setVerticalAlignment('middle');

  // Format Baris 2 (5 Dropdown Filter)
  sheet.setRowHeight(2, 32);
  sheet.getRange(2, 1, 1, 10)
    .setBackground('#F8FAFC')
    .setFontFamily('Traditional Arabic')
    .setFontSize(13)
    .setVerticalAlignment('middle');

  ['A2', 'C2', 'E2', 'G2', 'I2'].forEach(function(cellA1) {
    sheet.getRange(cellA1)
      .setFontWeight('bold')
      .setFontColor('#064E3B')
      .setHorizontalAlignment('left')
      .setBackground('#ECFDF5');
  });

  ['B2', 'D2', 'F2', 'H2', 'J2'].forEach(function(cellA1) {
    sheet.getRange(cellA1)
      .setFontWeight('bold')
      .setFontColor('#0F172A')
      .setHorizontalAlignment('center')
      .setBackground('#FFFFFF')
      .setBorder(true, true, true, true, false, false, '#10B981', SpreadsheetApp.BorderStyle.SOLID_MEDIUM);
  });

  // Set lebar kolom A..J agar lembar soal tampak proporsional seperti kertas A4
  sheet.setColumnWidth(1, 110);
  sheet.setColumnWidth(2, 160);
  sheet.setColumnWidth(3, 105);
  sheet.setColumnWidth(4, 185);
  sheet.setColumnWidth(5, 110);
  sheet.setColumnWidth(6, 155);
  sheet.setColumnWidth(7, 95);
  sheet.setColumnWidth(8, 160);
  sheet.setColumnWidth(9, 105);
  sheet.setColumnWidth(10, 175);

  if (!activeCs) {
    sheet.setRowHeight(4, 38);
    sheet.getRange(4, 1, 1, 10).merge()
      .setValue('لا توجد مقررات دراسية مطابقة للفلتر المحدد في هذا الفصل')
      .setBackground('#FEF2F2')
      .setFontColor('#DC2626')
      .setFontFamily('Traditional Arabic')
      .setFontSize(15)
      .setFontWeight('bold')
      .setHorizontalAlignment('center')
      .setVerticalAlignment('middle');
    return;
  }

  // Cari data soal ujian untuk (selectedYearId, activeCs.id, selectedPeriodCode)
  const targetPaperId = 'EXAMPAPER_' + selectedYearId + '_' + activeCs.id + '_' + selectedPeriodCode;
  let rawPaperJson = '';

  const foundInDb = examDbRows.find(function(r) {
    return String(r.id || '').trim() === targetPaperId;
  });
  if (foundInDb && foundInDb.notes) {
    rawPaperJson = String(foundInDb.notes).trim();
  } else {
    const foundInRem = remidiRecords.find(function(r) {
      return String(r.id || '').trim() === targetPaperId;
    });
    if (foundInRem && foundInRem.notes) {
      rawPaperJson = String(foundInRem.notes).trim();
    }
  }

  let paperObj = null;
  if (rawPaperJson) {
    try {
      paperObj = JSON.parse(rawPaperJson);
    } catch (e) {}
  }

  // Render Lembar Soal A4 di dalam Spreadsheet (Kolom B sampai I = 8 kolom tengah seperti kertas A4)
  // Baris 4: Kop Kampus & Judul Periode Ujian
  sheet.setRowHeight(4, 42);
  sheet.getRange(4, 2, 1, 4).merge()
    .setValue('جامعة الإمام الشافعي — STAI IMAM SYAFI\'I CIANJUR')
    .setFontFamily('Traditional Arabic')
    .setFontSize(18)
    .setFontWeight('bold')
    .setFontColor('#000000')
    .setBackground('#FFFFFF')
    .setHorizontalAlignment('right')
    .setVerticalAlignment('middle');

  sheet.getRange(4, 6, 1, 4).merge()
    .setValue(selectedPeriodLabel + ' | العام الدراسي: ' + selectedYearName)
    .setFontFamily('Traditional Arabic')
    .setFontSize(15)
    .setFontWeight('bold')
    .setFontColor('#000000')
    .setBackground('#F8FAFC')
    .setHorizontalAlignment('center')
    .setVerticalAlignment('middle')
    .setBorder(true, true, true, true, false, false, '#000000', SpreadsheetApp.BorderStyle.SOLID);

  // Baris 5 & 6: Tabel Identitas (اسم المادة | السنة | مدرس المادة | اسم الطالب: kosong)
  sheet.setRowHeight(5, 28);
  sheet.setRowHeight(6, 28);

  sheet.getRange('B5').setValue('اسم المادة:').setBackground('#F1F5F9').setFontWeight('bold');
  sheet.getRange(5, 3, 1, 3).merge().setValue(activeCs.subjectName).setFontWeight('bold');
  sheet.getRange('F5').setValue('السنة:').setBackground('#F1F5F9').setFontWeight('bold');
  sheet.getRange(5, 7, 1, 3).merge().setValue(selectedClassLabel).setFontWeight('bold');

  sheet.getRange('B6').setValue('مدرس المادة:').setBackground('#F1F5F9').setFontWeight('bold');
  sheet.getRange(6, 3, 1, 3).merge().setValue(activeCs.displayLecturerName || activeCs.lecturerName).setFontWeight('bold');
  sheet.getRange('F6').setValue('اسم الطالب:').setBackground('#F1F5F9').setFontWeight('bold');
  sheet.getRange(6, 7, 1, 3).merge().setValue(''); // Dibiarkan kosong untuk ditulis nama mahasiswa

  sheet.getRange(5, 2, 2, 8)
    .setFontFamily('Traditional Arabic')
    .setFontSize(14)
    .setHorizontalAlignment('right')
    .setVerticalAlignment('middle')
    .setBorder(true, true, true, true, true, true, '#000000', SpreadsheetApp.BorderStyle.SOLID);

  // Baris 7: Status Soal di Database
  sheet.setRowHeight(7, 26);
  const statusCode = paperObj ? String(paperObj.status || 'DRAFT') : 'EMPTY';
  const envelopeBadge = (paperObj && paperObj.isPrintedInEnvelope) ? ' | [في المظروف السري ✓]' : '';
  const statusText = paperObj
    ? ('حالة الأسئلة: ' + (EXAM_STATUS_ARABIC_MAP[statusCode] || statusCode) + envelopeBadge + ' | عدد الأسئلة: ' + ((paperObj.questions || []).length))
    : 'حالة الأسئلة: لم يقم المدرس بإدخال الأسئلة لهذا المقرر بعد';
  const statusBg = !paperObj
    ? '#FEF2F2'
    : statusCode === 'APPROVED'
    ? '#ECFDF5'
    : statusCode === 'RESUBMITTED'
    ? '#F5F3FF'
    : statusCode === 'SUBMITTED'
    ? '#EFF6FF'
    : '#FFFBEB';
  const statusColor = !paperObj
    ? '#DC2626'
    : statusCode === 'APPROVED'
    ? '#065F46'
    : statusCode === 'RESUBMITTED'
    ? '#5B21B6'
    : statusCode === 'SUBMITTED'
    ? '#1E40AF'
    : '#92400E';

  sheet.getRange(7, 2, 1, 8).merge()
    .setValue(statusText)
    .setBackground(statusBg)
    .setFontColor(statusColor)
    .setFontFamily('Traditional Arabic')
    .setFontSize(13)
    .setFontWeight('bold')
    .setHorizontalAlignment('center')
    .setVerticalAlignment('middle')
    .setBorder(true, true, true, true, false, false, '#CBD5E1', SpreadsheetApp.BorderStyle.SOLID);

  if (!paperObj || !Array.isArray(paperObj.questions) || paperObj.questions.length === 0) {
    return;
  }

  // Baris 8: Kalimat Instruksi (نص التوجيه)
  sheet.setRowHeight(8, 30);
  sheet.getRange(8, 2, 1, 8).merge()
    .setValue(
      String(
        !paperObj.instructionText || paperObj.instructionText === 'أجب عن الأسئلة الآتية مستعيناً بالله تعالى:'
          ? 'أجب عما يلي:'
          : paperObj.instructionText
      )
    )
    .setBackground('#F8FAFC')
    .setFontColor('#000000')
    .setFontFamily('Traditional Arabic')
    .setFontSize(15)
    .setFontWeight('bold')
    .setHorizontalAlignment('right')
    .setVerticalAlignment('middle')
    .setBorder(true, true, true, true, false, false, '#000000', SpreadsheetApp.BorderStyle.SOLID);

  // Baris 9 ke bawah: Render setiap soal beserta bait syair & sub-poin dengan font Traditional Arabic (Normal weight by default, bold hanya pada judul nomor soal & teks yang di-bold dosen)
  const ordinals = [
    'السؤال الأول', 'السؤال الثاني', 'السؤال الثالث', 'السؤال الرابع', 'السؤال الخامس',
    'السؤال السادس', 'السؤال السابع', 'السؤال الثامن', 'السؤال التاسع', 'السؤال العاشر',
    'السؤال الحادي عشر', 'السؤال الثاني عشر', 'السؤال الثالث عشر', 'السؤال الرابع عشر', 'السؤال الخامس عشر'
  ];
  const abjad = ['أ', 'ب', 'ج', 'د', 'هـ', 'و', 'ز', 'ح', 'ط', 'ي'];
  let currentRow = 9;

  paperObj.questions.forEach(function(q, qIdx) {
    const ordTitle = (qIdx < ordinals.length ? ordinals[qIdx] : ('السؤال (' + (qIdx + 1) + ')')) + ': ';
    const rawQText = String(q.questionText || '').trim();
    const cleanQTextForLen = ordTitle + stripExamFormattingTags(rawQText);
    const lineBreaksCount = cleanQTextForLen.split(/\r?\n/).length;
    const estimatedWrapLines = Math.max(lineBreaksCount, Math.ceil(cleanQTextForLen.length / 85));

    sheet.setRowHeight(currentRow, Math.max(32, estimatedWrapLines * 24));
    setSpreadsheetCellWithRichFormatting(
      sheet,
      currentRow,
      2,
      8,
      ordTitle,
      rawQText,
      16,
      '#000000',
      '#FFFFFF',
      'right'
    );
    currentRow++;

    // Bait Syair (الأبيات الشعرية)
    if (Array.isArray(q.poetryVerses) && q.poetryVerses.length > 0) {
      q.poetryVerses.forEach(function(v) {
        const firstH = String(v.firstHemistich || '').trim();
        const secondH = String(v.secondHemistich || '').trim();
        if (!firstH && !secondH) return;

        sheet.setRowHeight(currentRow, 28);
        setSpreadsheetCellWithRichFormatting(
          sheet,
          currentRow,
          2,
          3,
          '',
          firstH,
          15,
          '#000000',
          '#FAFAFA',
          'left'
        );

        sheet.getRange(currentRow, 5, 1, 2).merge()
          .setValue('...')
          .setFontFamily('Traditional Arabic')
          .setFontSize(14)
          .setFontWeight('normal')
          .setHorizontalAlignment('center')
          .setVerticalAlignment('middle')
          .setBackground('#FAFAFA');

        setSpreadsheetCellWithRichFormatting(
          sheet,
          currentRow,
          7,
          3,
          '',
          secondH,
          15,
          '#000000',
          '#FAFAFA',
          'right'
        );

        currentRow++;
      });
    }

    // Sub-poin (النقاط الفرعية: أ. ، ب. ، ج. / 1. ، 2. ، 3.)
    if (Array.isArray(q.subPoints) && q.subPoints.length > 0) {
      q.subPoints.forEach(function(sp, sIdx) {
        const spRaw = String(sp || '').trim();
        if (!spRaw) return;
        const prefix = q.subPointStyle === 'NUMERIC' ? ((sIdx + 1) + '.') : ((abjad[sIdx] || (sIdx + 1)) + '.');
        const fullSpBody = '    ' + prefix + ' ' + spRaw;
        const cleanSpLen = stripExamFormattingTags(fullSpBody);
        const spLinesCount = Math.max(cleanSpLen.split(/\r?\n/).length, Math.ceil(cleanSpLen.length / 85));

        sheet.setRowHeight(currentRow, Math.max(26, spLinesCount * 22));
        setSpreadsheetCellWithRichFormatting(
          sheet,
          currentRow,
          2,
          8,
          '',
          fullSpBody,
          15,
          '#1E293B',
          '#FFFFFF',
          'right'
        );
        currentRow++;
      });
    }
  });

  // Baris Penutup Lembar Soal
  sheet.setRowHeight(currentRow, 30);
  sheet.getRange(currentRow, 2, 1, 8).merge()
    .setValue('وفقكم الله تعالى')
    .setFontFamily('Traditional Arabic')
    .setFontSize(14)
    .setFontWeight('bold')
    .setBackground('#F8FAFC')
    .setHorizontalAlignment('center')
    .setVerticalAlignment('middle');

  // Bingkai luar lembar soal A4 di Spreadsheet (Baris 4 s/d currentRow, Kolom B s/d I)
  sheet.getRange(4, 2, currentRow - 3, 8)
    .setBorder(true, true, true, true, null, null, '#000000', SpreadsheetApp.BorderStyle.DOUBLE);
}



