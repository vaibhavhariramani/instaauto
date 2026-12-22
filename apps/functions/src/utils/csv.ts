type CsvValue = string | number | null | undefined;

/** Quotes a value for CSV, and defuses leading characters a spreadsheet would run as a formula. */
export function csvCell(value: CsvValue): string {
  let text = value == null ? '' : String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(rows: CsvValue[][]): string {
  // The BOM makes Excel read the file as UTF-8, which emoji and Hindi text need.
  return `\uFEFF${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
}
