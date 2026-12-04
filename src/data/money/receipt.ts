import type { CivilDate, EvidenceGrade, MoneyMinor } from './contract';

export interface ReceiptLineInput {
  nameText: string; quantity?: string; unit?: string; unitPriceMinor?: MoneyMinor; lineMinor: MoneyMinor; supplyItemId?: string;
}
export interface ReceiptInput {
  fileHash: string; issuedOn: CivilDate; merchantText: string; totalMinor: MoneyMinor; taxMinor?: MoneyMinor; discountMinor?: MoneyMinor;
  lines: ReceiptLineInput[];
}
export interface ReceiptPreview {
  id: string; version: number; issuedOn: CivilDate; merchantText: string; totalMinor: MoneyMinor;
  taxMinor: MoneyMinor; discountMinor: MoneyMinor; currency: 'INR'; grade: EvidenceGrade;
  status: 'parsed' | 'failed' | 'committed' | 'rejected'; proofs: { key: string; label: string; passed: boolean; detail?: string; row?: number }[];
  entryId: string | null; createdAt: string;
  lines: (ReceiptLineInput & { id?: string })[];
}
