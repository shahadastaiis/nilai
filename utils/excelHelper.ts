/**
 * Dynamic ExcelJS loader & safe spreadsheet import/export helpers.
 * Replaces the deprecated/vulnerable `xlsx` package and keeps ExcelJS (~940 KB)
 * out of the initial JS bundle until an admin actually imports or exports Excel files.
 */

export async function loadExcelJS() {
  const mod = await import('exceljs');
  return mod.default || mod;
}

/**
 * Reads the first worksheet of an uploaded `.xlsx` file into an array of
 * key-value row objects keyed by the header row (row 1).
 */
export async function readExcelFileToJson(file: File): Promise<Record<string, any>[]> {
  const ExcelJS = await loadExcelJS();
  const workbook = new ExcelJS.Workbook();
  const buffer = await file.arrayBuffer();
  await workbook.xlsx.load(buffer);

  const worksheet = workbook.worksheets[0];
  if (!worksheet || worksheet.rowCount < 2) {
    return [];
  }

  const headers: string[] = [];
  const headerRow = worksheet.getRow(1);
  headerRow.eachCell({ includeEmpty: true }, (cell, colNumber) => {
    const val = extractCellPrimitive(cell.value);
    headers[colNumber] = String(val ?? '').trim();
  });

  const rows: Record<string, any>[] = [];
  for (let rowIndex = 2; rowIndex <= worksheet.rowCount; rowIndex++) {
    const row = worksheet.getRow(rowIndex);
    const obj: Record<string, any> = {};
    let hasAnyValue = false;

    headers.forEach((header, colNumber) => {
      if (!header) return;
      const cell = row.getCell(colNumber);
      const val = extractCellPrimitive(cell.value);
      if (val !== undefined && val !== null && String(val).trim() !== '') {
        hasAnyValue = true;
        obj[header] = val;
      }
    });

    if (hasAnyValue) {
      rows.push(obj);
    }
  }

  return rows;
}

/**
 * Exports a simple array of objects to a downloadable `.xlsx` template file
 * with RTL sheet direction enabled.
 */
export async function exportJsonToExcelFile(
  rows: Record<string, any>[],
  sheetName: string,
  filename: string
): Promise<void> {
  const ExcelJS = await loadExcelJS();
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet(sheetName, {
    views: [{ rightToLeft: true }]
  });

  const columns = rows.length > 0 ? Object.keys(rows[0]) : [];
  if (columns.length > 0) {
    worksheet.columns = columns.map((key) => ({
      header: key,
      key,
      width: 24
    }));

    const headerRow = worksheet.getRow(1);
    headerRow.font = { bold: true };
    rows.forEach((r) => worksheet.addRow(r));
  }

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function extractCellPrimitive(value: any): string | number | boolean | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === 'object') {
    if ('result' in value && value.result !== undefined) {
      return extractCellPrimitive(value.result);
    }
    if ('text' in value && typeof value.text === 'string') {
      return value.text;
    }
    if ('richText' in value && Array.isArray(value.richText)) {
      return value.richText.map((part: any) => String(part?.text || '')).join('');
    }
    if ('hyperlink' in value && typeof value.text === 'string') {
      return value.text;
    }
  }
  return String(value);
}
