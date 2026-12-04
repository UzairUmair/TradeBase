/** RFC 4180 quoting, including quoted newlines; bounded for interactive local imports. */
export function parseCsv(text: string): string[][] {
  let bytes = 0;
  for (const char of text) {
    const code = char.codePointAt(0)!;
    bytes += code <= 0x7f ? 1 : code <= 0x7ff ? 2 : code <= 0xffff ? 3 : 4;
    if (bytes > 2 * 1024 * 1024) throw new Error('CSV exceeds the 2 MiB import limit.');
  }
  text = text.replace(/^\uFEFF/, '');
  const rows: string[][] = []; let row: string[] = []; let value = ''; let quoted = false; let closed = false;
  const cell = () => { row.push(value); value = ''; closed = false; };
  const record = () => { cell(); if (row.some(v => v !== '')) rows.push(row); row = []; if (rows.length > 2001) throw new Error('Import is limited to 2,000 records.'); };
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"') { if (text[i + 1] === '"') { value += '"'; i++; } else { quoted = false; closed = true; } }
      else value += c;
    } else if (c === ',') cell();
    else if (c === '\r' || c === '\n') { if (c === '\r' && text[i + 1] === '\n') i++; record(); }
    else if (c === '"' && !value && !closed) quoted = true;
    else { if (closed || c === '"') throw new Error('Malformed CSV quoting.'); value += c; }
  }
  if (quoted) throw new Error('Unclosed quoted CSV cell.');
  if (value || row.length || closed) record();
  return rows;
}

/** Text cells that spreadsheet apps might evaluate are exported as literal text. */
export function writeCsv(rows: readonly (readonly (string | number)[])[]): string {
  return '\uFEFF' + rows.map(row => row.map(cell => {
    const raw = String(cell);
    const safe = typeof cell === 'string' && /^[\s]*[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
    return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  }).join(',')).join('\r\n');
}
