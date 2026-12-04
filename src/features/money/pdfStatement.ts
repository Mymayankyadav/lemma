import { getDocument, GlobalWorkerOptions, PasswordException } from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { parseStatementDate } from '../../../supabase/functions/_shared/money/evidence';

GlobalWorkerOptions.workerSrc = workerUrl;
export const PASSWORD_REQUIRED = 'This statement needs its PDF password.';

/** Only a first-page local hint for the share chooser; encrypted files remain a manual choice. */
export async function readMoneyPdfFirstPage(bytes: ArrayBuffer, signal: AbortSignal): Promise<string> {
  if (signal.aborted) return '';
  const task = getDocument({ data: new Uint8Array(bytes), useSystemFonts: true });
  const abort = () => { void task.destroy().catch(() => undefined); };
  signal.addEventListener('abort', abort, { once: true });
  try {
    const pdf = await task.promise;
    if (signal.aborted || !pdf.numPages) return '';
    const page = await pdf.getPage(1);
    try {
      const text = await page.getTextContent();
      return text.items.slice(0, 10_000).flatMap(item => 'str' in item ? [item.str] : []).join(' ').slice(0, 50_000);
    } finally { page.cleanup(); }
  } catch { return ''; }
  finally { signal.removeEventListener('abort', abort); await task.destroy().catch(() => undefined); }
}

type Part = { str: string; x: number; end: number; y: number };
function xColumns(parts: Part[]) {
  const cells: { text: string; x: number; end: number }[] = [];
  for (const part of parts) {
    const last = cells.at(-1);
    if (last && part.x - last.end < 10) { last.text += ` ${part.str}`; last.end = Math.max(last.end, part.end); }
    else cells.push({ text: part.str, x: part.x, end: part.end });
  }
  return cells;
}

async function readPdfLines(bytes: ArrayBuffer, password: string, signal: AbortSignal): Promise<Part[][]> {
  const task = getDocument({ data: new Uint8Array(bytes), password, useSystemFonts: true });
  const abort = () => { void task.destroy().catch(() => undefined); };
  signal.addEventListener('abort', abort, { once: true });
  try {
    const pdf = await task.promise;
    if (pdf.numPages > 75) throw new Error('Use a statement with 75 pages or fewer.');
    const pages: Part[][] = [];
    for (let number = 1; number <= pdf.numPages; number++) {
      if (signal.aborted) throw new Error('Reading cancelled.');
      const page = await pdf.getPage(number);
      try {
        const text = await page.getTextContent();
        const parts = text.items.flatMap(item => 'str' in item && item.str.trim() ? [{ str: item.str.trim(), x: item.transform[4],
          end: item.transform[4] + item.width, y: item.transform[5] }] : []).sort((a, b) => b.y - a.y || a.x - b.x);
        const lines: Part[][] = [];
        for (const part of parts) {
          const last = lines.at(-1);
          if (last && Math.abs(last[0].y - part.y) <= 2) last.push(part); else lines.push([part]);
        }
        pages.push(...lines.map(line => line.sort((a, b) => a.x - b.x)));
      } finally { page.cleanup(); }
    }
    if (!pages.length) throw new Error('This PDF has no selectable text. Try a provider export.');
    return pages;
  } catch (error) {
    if (error instanceof PasswordException) {
      const required = new Error(PASSWORD_REQUIRED);
      required.name = 'StatementPasswordRequired';
      throw required;
    }
    throw error;
  } finally {
    signal.removeEventListener('abort', abort);
    await task.destroy().catch(() => undefined);
  }
}

export async function readMoneyPdfText(bytes: ArrayBuffer, password: string, signal: AbortSignal) {
  const lines = await readPdfLines(bytes, password, signal);
  return lines.map(line => line.map(part => part.str).join(' ')).join('\n');
}

/** Preserve the horizontal position of empty debit and credit cells. */
export async function readStatementPdf(bytes: ArrayBuffer, password: string, signal: AbortSignal): Promise<string[][]> {
  const table: string[][] = [];
  let anchors: { x: number; end: number }[] = [];
  for (const line of await readPdfLines(bytes, password, signal)) {
    const rawCells = xColumns(line);
    const all = rawCells.map(cell => cell.text).join(' ');
    if (rawCells.length >= 4 && /\bdate\b/i.test(all) && /\b(?:narration|description|particulars|remarks)\b/i.test(all) && /\bbalance\b/i.test(all)) {
      if (anchors.length && anchors.length !== rawCells.length) throw new Error('Statement columns changed between pages.');
      anchors = rawCells; table.push(rawCells.map(cell => cell.text));
    } else if (anchors.length && parseStatementDate(rawCells[0]?.text ?? '')) {
      const row = anchors.map(() => '');
      for (const part of line) {
        const column = anchors.reduce((index, anchor, candidate) => part.x >= anchor.x - 6 ? candidate : index, 0);
        row[column] += `${row[column] ? ' ' : ''}${part.str}`;
      }
      table.push(row);
    } else if (!anchors.length || /^(?:closing balance|statement balance|period to|total|page \d+)\b/i.test(all)) table.push(rawCells.map(cell => cell.text));
    else if (rawCells.some(cell => /\d/.test(cell.text)) && /\d{1,4}[\/-]\d{1,2}/.test(all)) {
      // Preserve a potential failed row so the parser rejects rather than silently dropping it.
      table.push(rawCells.map(cell => cell.text));
    }
  }
  return table;
}
