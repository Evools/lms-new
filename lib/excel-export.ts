import writeXlsxFile, { type Row, type CellObject, type Sheet } from "write-excel-file/browser";

export interface ExcelSheetData {
  name: string;
  data: (string | number | boolean | null | undefined)[][];
  colWidths?: number[];
}

function calculateColWidths(
  data: (string | number | boolean | null | undefined)[][],
  customWidths?: number[]
): { width: number }[] {
  if (!data || data.length === 0) return [];

  const maxCols = Math.max(...data.map((row) => (row ? row.length : 0)));
  const widths: number[] = new Array(maxCols).fill(10);

  data.forEach((row) => {
    if (!Array.isArray(row)) return;
    row.forEach((cell, colIdx) => {
      if (cell !== null && cell !== undefined) {
        const text = String(cell);
        const len = Math.ceil(text.length * 1.1) + 3;
        if (len > widths[colIdx]) {
          widths[colIdx] = Math.min(len, 60);
        }
      }
    });
  });

  if (customWidths) {
    customWidths.forEach((w, idx) => {
      if (idx < widths.length && w > 0) {
        widths[idx] = w;
      }
    });
  }

  return widths.map((w) => ({ width: Math.max(w, 10) }));
}

function toSheetRows(
  data: (string | number | boolean | null | undefined)[][]
): Row[] {
  return data.map((row, rowIdx) =>
    (row || []).map((cell): CellObject => {
      const normalized =
        cell === undefined || cell === null
          ? undefined
          : typeof cell === "string" || typeof cell === "number" || typeof cell === "boolean"
            ? cell
            : String(cell);

      return rowIdx === 0
        ? { value: normalized, fontWeight: "bold" }
        : { value: normalized };
    })
  );
}

/**
 * Downloads a single sheet as a standard .xlsx workbook
 */
export async function exportToExcel(
  data: (string | number | boolean | null | undefined)[][],
  filename: string,
  sheetName: string = "Данные",
  customColWidths?: number[]
): Promise<void> {
  const cleanFilename = filename.endsWith(".xlsx") ? filename : `${filename}.xlsx`;
  const sanitizedSheetName =
    sheetName.replace(/[:\\/?*\[\]]/g, "_").slice(0, 31) || "Данные";

  await writeXlsxFile(toSheetRows(data), {
    sheet: sanitizedSheetName,
    columns: calculateColWidths(data, customColWidths),
  }).toFile(cleanFilename);
}

/**
 * Downloads multiple sheets in a single .xlsx workbook
 */
export async function exportMultiSheetExcel(
  sheets: ExcelSheetData[],
  filename: string
): Promise<void> {
  if (!sheets || sheets.length === 0) return;

  const cleanFilename = filename.endsWith(".xlsx") ? filename : `${filename}.xlsx`;
  const sheetConfigs: Sheet<File>[] = sheets.map((s, idx) => ({
    sheet: (s.name || `Лист ${idx + 1}`).replace(/[:\\/?*\[\]]/g, "_").slice(0, 31),
    data: toSheetRows(s.data),
    columns: calculateColWidths(s.data, s.colWidths),
  }));

  await writeXlsxFile(sheetConfigs).toFile(cleanFilename);
}
