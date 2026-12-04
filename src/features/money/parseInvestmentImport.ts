import { parseMinor, readDelimited, type ImportProof } from '../../../supabase/functions/_shared/money/evidence';
import { parseDetailedCasText, parseTradebook, proveDepositoryCas, proveEpfPassbook, validIsin, type EpfMonth } from '../../../supabase/functions/_shared/money/investment-evidence';
import type { InvestmentImportKind } from '../../data/money/investment-report';

type Parsed = { valid: boolean; proofs: ImportProof[]; payload: Record<string, unknown> | null; rows: number; casFolioIds?: string[] };
const invalid = (label: string): Parsed => ({ valid: false, proofs: [{ id: 'structure', ok: false, label }], payload: null, rows: 0 });
const normal = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '');
function cells(text: string) {
  if (/\t/.test(text.split('\n', 1)[0])) return readDelimited(text, '\t');
  return readDelimited(text);
}
function findTable(rows: string[][], fields: string[]) {
  const index = rows.findIndex(row => fields.every(field => row.map(normal).includes(field)));
  const header = index < 0 ? [] : rows[index].map(normal);
  return { get: (row: string[], field: string) => row[header.indexOf(field)] ?? '', header, rows: index < 0 ? [] : rows.slice(index + 1) };
}

function depository(text: string): Parsed {
  const { get, header, rows } = findTable(cells(text), ['isin', 'units', 'price', 'value']);
  if (!header.length) return invalid('Use a depository table with ISIN, Units, Price and Value columns.');
  const totalRow = rows.find(row => /^(?:total|grandtotal)$/.test(normal(get(row, 'isin'))));
  const totalMinor = totalRow ? parseMinor(get(totalRow, 'value')) : null;
  const holdings = rows.filter(row => row !== totalRow).map(row => {
    const isin = get(row, 'isin').toUpperCase();
    return { isin, label: get(row, 'label') || get(row, 'name') || isin, units: Number(get(row, 'units').replaceAll(',', '')),
      priceMinor: parseMinor(get(row, 'price')) ?? -1, valueMinor: parseMinor(get(row, 'value')) ?? -1 };
  });
  if (!holdings.length || totalMinor == null || holdings.some(row => !validIsin(row.isin) || row.valueMinor < 0 || !Number.isFinite(row.units))) return invalid('The depository statement needs usable holding rows and a declared total.');
  const proof = proveDepositoryCas(holdings, totalMinor);
  return { valid: proof.ok, proofs: [proof], payload: proof.ok ? { holdings, totalMinor } : null, rows: holdings.length };
}

function epf(text: string, openingEmployeeMinor: number | null, openingEmployerMinor: number | null): Parsed {
  if (openingEmployeeMinor == null || openingEmployerMinor == null || openingEmployeeMinor < 0 || openingEmployerMinor < 0) return invalid('Enter the opening employee and employer balances from the passbook.');
  const required = ['month', 'employee', 'employer', 'eps', 'employeeclosing', 'employerclosing'];
  const { get, header, rows } = findTable(cells(text), required);
  if (!header.length) return invalid('Use the passbook table with Month, Employee, Employer, EPS, Employee closing and Employer closing columns.');
  const months: EpfMonth[] = [];
  const failed: ImportProof[] = [];
  for (const [index, row] of rows.entries()) {
    const month = get(row, 'month');
    const [employeeMinor, employerMinor, epsMinor, employeeClosingMinor, employerClosingMinor] = required.slice(1).map(field => parseMinor(get(row, field)));
    if (!/^\d{4}-\d{2}$/.test(month) || employeeMinor == null || employerMinor == null || epsMinor == null || employeeClosingMinor == null || employerClosingMinor == null) {
      failed.push({ id: 'P11', label: 'Passbook month needs all reported balance amounts', ok: false, row: index + 1 }); continue;
    }
    months.push({ month, employeeMinor, employerMinor, epsMinor, employeeClosingMinor, employerClosingMinor,
      employeeInterestMinor: parseMinor(get(row, 'employeeinterest')) ?? undefined, employerInterestMinor: parseMinor(get(row, 'employerinterest')) ?? undefined });
  }
  if (failed.length) return { valid: false, proofs: failed, payload: null, rows: months.length };
  const result = proveEpfPassbook({ openingEmployeeMinor, openingEmployerMinor, months });
  return { valid: result.valid, proofs: result.proofs, payload: result.valid ? { openingEmployeeMinor, openingEmployerMinor, months } : null, rows: months.length };
}

export function parseInvestmentImport(kind: InvestmentImportKind, source: string, options: { openingEmployeeMinor?: number | null; openingEmployerMinor?: number | null } = {}): Parsed {
  if (kind === 'cas') {
    const report = parseDetailedCasText(source);
    if (!report.folios.length) return invalid('A selectable-text Detailed CAS needs a scheme, ISIN, folio and a declared ending valuation.');
    const records = report.folios.flatMap(row => row.folio ? [row.folio] : []);
    const folios = records.map(folio => ({ isin: folio.isin,
      label: folio.scheme.replace(/\bfolio\s*(?:no\.?|number)?\s*[:#]\s*[a-z0-9/-]{2,40}/gi, '').trim() || folio.isin,
      openingUnits: folio.openingUnits, closingUnits: folio.closingUnits, navMinor: folio.navMinor, valuationMinor: folio.valuationMinor,
      transactions: folio.transactions.map(({ text: _, ...fact }) => fact),
    }));
    return { valid: report.valid, proofs: report.folios.flatMap(row => row.proofs), payload: report.valid ? { folios } : null,
      rows: folios.length, ...(report.valid ? { casFolioIds: records.map(folio => folio.folio) } : {}) };
  }
  if (kind === 'tradebook') {
    const report = parseTradebook(source);
    return report.trades.length || report.proofs.length ? { valid: report.valid, proofs: report.proofs, payload: report.valid ? { trades: report.trades } : null, rows: report.trades.length }
      : invalid('Use a tradebook with trade IDs, ISINs, dates, units, price and contract-note totals.');
  }
  return kind === 'depository' ? depository(source) : epf(source, options.openingEmployeeMinor ?? null, options.openingEmployerMinor ?? null);
}
