import { BadRequestError } from './errors';

const NOT_CSV_MESSAGE =
  'This is not a CSV file. In Excel or Google Sheets, save it as "CSV UTF-8" and upload that.';

function detectDelimiter(firstLine: string): string {
  const counts: Record<string, number> = { ',': 0, ';': 0, '\t': 0 };
  let inQuotes = false;

  for (const char of firstLine) {
    if (char === '"') inQuotes = !inQuotes;
    else if (!inQuotes && char in counts) counts[char] += 1;
  }

  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
}

/**
 * RFC 4180 parser with the variations spreadsheets produce: a BOM, CRLF line
 * endings, quoted commas and newlines, and `;` or tab separators.
 * Blank rows are kept so row numbers match what the admin sees in the sheet.
 */
export function parseCsv(input: string): string[][] {
  let text = input.replace(/^﻿/, '');

  // .xlsx files are zip archives, and UTF-16 exports decode with NUL characters.
  if (text.startsWith('PK') || text.includes('\u0000')) {
    throw new BadRequestError(NOT_CSV_MESSAGE);
  }

  let delimiter: string;
  const separatorHint = text.match(/^sep=(.)\r?\n/i);
  if (separatorHint) {
    delimiter = separatorHint[1];
    text = text.slice(separatorHint[0].length);
  } else {
    delimiter = detectDelimiter(text.split(/\r?\n/, 1)[0] ?? '');
  }

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];

    if (inQuotes) {
      if (char !== '"') cell += char;
      else if (text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else inQuotes = false;
    } else if (char === '"' && cell.trim() === '') {
      cell = '';
      inQuotes = true;
    } else if (char === delimiter) {
      row.push(cell);
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += char;
    }
  }

  if (inQuotes) {
    throw new BadRequestError(
      `Row ${rows.length + 1} has an opening quote (") that is never closed.`,
    );
  }

  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  return rows;
}
