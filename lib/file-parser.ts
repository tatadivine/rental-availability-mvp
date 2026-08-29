/**
 * lib/file-parser.ts
 *
 * Parses an uploaded .xlsx/.xls/.csv file into PropertyRecord[] for the
 * matching engine. Runs entirely in the browser (SheetJS) — nothing is
 * uploaded anywhere until the parsed rows are POSTed to /api/runs, so this
 * works the same for a 10-row test file and a 6,000-row production file.
 *
 * Column detection is flexible on purpose: your real NYC Class B MDL
 * workbook uses "Street Number" / "Street Name" / "Borough" / "Zip Code" /
 * "Building Identification Number (BIN)" / "Combined Address", but a
 * simpler test sheet might just have "Address" / "Borough". Both work.
 */

import * as XLSX from "xlsx";
import type { PropertyRecord } from "./matching-engine";

export interface ParsedFile {
  properties: PropertyRecord[];
  totalRowsInFile: number;
  boroughCounts: Record<string, number>;
  skippedRows: number;
  warnings: string[];
}

// Matches header variants case-insensitively, ignoring extra whitespace/punctuation.
function normalizeHeader(h: string): string {
  return h.toLowerCase().replace(/[^a-z0-9]/g, "");
}

const HEADER_ALIASES = {
  combinedAddress: ["combinedaddress", "fulladdress", "address"],
  streetNumber: ["streetnumber", "housenumber", "number"],
  streetName: ["streetname", "street"],
  borough: ["borough", "boro"],
  zip: ["zipcode", "zip", "postalcode"],
  bin: ["buildingidentificationnumberbin", "bin", "buildingid"],
};

function findColumn(headerRow: string[], aliases: string[]): number {
  const normalized = headerRow.map(normalizeHeader);
  for (const alias of aliases) {
    const idx = normalized.indexOf(alias);
    if (idx !== -1) return idx;
  }
  return -1;
}

/**
 * Parses a File object (from an <input type="file"> element) into property
 * records. Optionally limit to the first N data rows — useful for keeping
 * an Apify test run cheap while validating the pipeline (see README,
 * "Testing on a budget").
 */
export async function parseUploadedFile(file: File, rowLimit?: number): Promise<ParsedFile> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: "array" });

  // Use the first sheet. Real workbooks with multiple sheets (like the
  // "Entire Building" / "Partial Building" split in the NYC Class B MDL
  // file) should be pre-split before upload, or extend this to accept a
  // sheet name parameter if you need both in one pass.
  const sheetName = workbook.SheetNames[0];
  const sheet = workbook.Sheets[sheetName];
  const rows: any[][] = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "" });

  const warnings: string[] = [];
  if (rows.length === 0) {
    return { properties: [], totalRowsInFile: 0, boroughCounts: {}, skippedRows: 0, warnings: ["File is empty"] };
  }

  const headerRow: string[] = rows[0].map((h) => String(h));
  const dataRows = rows.slice(1);

  const col = {
    combinedAddress: findColumn(headerRow, HEADER_ALIASES.combinedAddress),
    streetNumber: findColumn(headerRow, HEADER_ALIASES.streetNumber),
    streetName: findColumn(headerRow, HEADER_ALIASES.streetName),
    borough: findColumn(headerRow, HEADER_ALIASES.borough),
    zip: findColumn(headerRow, HEADER_ALIASES.zip),
    bin: findColumn(headerRow, HEADER_ALIASES.bin),
  };

  if (col.combinedAddress === -1 && (col.streetNumber === -1 || col.streetName === -1)) {
    warnings.push(
      'Could not find an "Address" (or "Combined Address") column, or a "Street Number" + "Street Name" pair. ' +
        "Check your file's column headers."
    );
    return { properties: [], totalRowsInFile: dataRows.length, boroughCounts: {}, skippedRows: dataRows.length, warnings };
  }

  if (col.borough === -1) {
    warnings.push(
      'No "Borough" column found. Bulk source fetching groups by borough, so properties without one will be skipped.'
    );
  }

  const rowsToProcess = rowLimit ? dataRows.slice(0, rowLimit) : dataRows;
  const properties: PropertyRecord[] = [];
  const boroughCounts: Record<string, number> = {};
  let skippedRows = 0;

  rowsToProcess.forEach((row, i) => {
    const borough = col.borough !== -1 ? String(row[col.borough]).trim().toUpperCase() : "";

    if (!borough) {
      skippedRows++;
      return;
    }

    let rawAddress: string;
    if (col.combinedAddress !== -1 && String(row[col.combinedAddress]).trim()) {
      rawAddress = String(row[col.combinedAddress]).trim();
    } else {
      const num = String(row[col.streetNumber] ?? "").trim();
      const name = String(row[col.streetName] ?? "").trim();
      rawAddress = `${num} ${name}`.trim();
    }

    if (!rawAddress) {
      skippedRows++;
      return;
    }

    properties.push({
      id: `row-${i}`,
      rawAddress,
      borough,
      zip: col.zip !== -1 ? String(row[col.zip] ?? "").trim() : undefined,
      bin: col.bin !== -1 ? String(row[col.bin] ?? "").trim() : undefined,
    });

    boroughCounts[borough] = (boroughCounts[borough] ?? 0) + 1;
  });

  if (skippedRows > 0) {
    warnings.push(`Skipped ${skippedRows} row(s) missing an address or borough.`);
  }

  return {
    properties,
    totalRowsInFile: dataRows.length,
    boroughCounts,
    skippedRows,
    warnings,
  };
}
