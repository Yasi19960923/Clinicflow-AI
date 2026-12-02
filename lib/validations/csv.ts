/**
 * CSV helpers. Export cells are neutralized against spreadsheet formula
 * injection (=, +, -, @, tab, CR prefixes are prefixed with a single quote).
 */
export function csvSafeCell(value: unknown): string {
  let s = value == null ? "" : value instanceof Date ? value.toISOString() : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",\n\r]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function toCsv(headers: string[], rows: unknown[][]): string {
  return [headers.map(csvSafeCell).join(","), ...rows.map((r) => r.map(csvSafeCell).join(","))].join("\r\n");
}
