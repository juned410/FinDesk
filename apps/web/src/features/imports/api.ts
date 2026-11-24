import { useQuery } from '@tanstack/react-query';
import type { PaymentMode, Scope } from '@findesk/shared';
import { apiRequest, apiUpload } from '../../lib/apiClient';

export type AmountMode = 'DEBIT_CREDIT' | 'SIGNED' | 'AMOUNT_WITH_TYPE';
export type DateFormat = 'DD/MM/YYYY' | 'MM/DD/YYYY' | 'DD-MMM-YYYY';
export type RowKind = 'INCOME' | 'EXPENSE' | 'TRANSFER';

export interface ColumnMapping {
  headerRow: number;
  dateColumn: string;
  dateFormat: DateFormat;
  descriptionColumn: string;
  amountMode: AmountMode;
  debitColumn: string | null;
  creditColumn: string | null;
  amountColumn: string | null;
  typeColumn: string | null;
  balanceColumn: string | null;
  referenceColumn: string | null;
}

export interface ImportRow {
  id: number;
  rowNumber: number;
  txnDate: string | null;
  description: string;
  direction: 'IN' | 'OUT' | null;
  amount: string | null;
  balance: string | null;
  reference: string | null;
  status: 'NEW' | 'DUPLICATE' | 'ERROR' | 'IMPORTED' | 'SKIPPED';
  error: string | null;
  txnId: number | null;
  suggestion: {
    kind: RowKind | null;
    categoryId: number | null;
    scope: Scope | null;
    otherAccountId: number | null;
    paymentMode: PaymentMode | null;
    ruleId: number | null;
    /** TRANSFER | RULE | HISTORY | HINT | FALLBACK ("Other …", nothing matched) */
    source: 'TRANSFER' | 'RULE' | 'HISTORY' | 'HINT' | 'FALLBACK' | null;
  };
  /** Payee key: one correction can be applied to the same payee's other lines */
  merchant: string | null;
  duplicateOf: {
    id: number;
    txnDate: string;
    description: string;
    amount: string;
    kind: string;
  } | null;
}

export interface ImportBatch {
  id: number;
  status: 'PREVIEW' | 'COMMITTED' | 'CANCELLED';
  fileName: string;
  account: { id: number; name: string; kind: string };
  mapping: ColumnMapping | null;
  counts: { rows: number; new: number; duplicate: number; error: number; imported: number };
  sameFileImportedBefore: boolean;
  createdAt: string;
  committedAt: string | null;
  rows: ImportRow[];
  /** First lines of the file (only in the preview response), for correcting column choices. */
  sampleRows?: string[][];
}

export interface ImportSummary {
  id: number;
  status: string;
  fileName: string;
  account: { id: number; name: string };
  rowCount: number;
  importedCount: number;
  duplicateCount: number;
  errorCount: number;
  createdAt: string;
  committedAt: string | null;
}

export interface RowDecision {
  rowId: number;
  kind: RowKind;
  categoryId: number | null;
  scope: Scope;
  otherAccountId: number | null;
  remember: boolean;
}

export interface CategoryRule {
  id: number;
  pattern: string;
  matchType: string;
  direction: 'IN' | 'OUT' | null;
  category: { id: number; name: string };
  scope: Scope;
  hitCount: number;
  isActive: boolean;
  createdAt: string;
}

export const importKeys = {
  all: ['imports'] as const,
  list: ['imports', 'list'] as const,
  rules: ['imports', 'rules'] as const,
};

export const useImportHistory = () =>
  useQuery({
    queryKey: importKeys.list,
    queryFn: () => apiRequest<{ items: ImportSummary[] }>('/imports').then((r) => r.items),
  });

export const useCategoryRules = () =>
  useQuery({
    queryKey: importKeys.rules,
    queryFn: () => apiRequest<{ items: CategoryRule[] }>('/category-rules').then((r) => r.items),
  });

export const importsApi = {
  preview: (accountId: number, file: File, mapping?: ColumnMapping) => {
    const form = new FormData();
    form.append('accountId', String(accountId));
    if (mapping) form.append('mapping', JSON.stringify(mapping));
    form.append('file', file);
    return apiUpload<ImportBatch>('/imports/preview', form);
  },
  commit: (id: number, rows: RowDecision[]) =>
    apiRequest<ImportBatch>(`/imports/${id}/commit`, { method: 'POST', body: { rows } }),
  cancel: (id: number) => apiRequest<void>(`/imports/${id}/cancel`, { method: 'POST' }),
  setRuleActive: (id: number, isActive: boolean) =>
    apiRequest<void>(`/category-rules/${id}`, { method: 'PATCH', body: { isActive } }),
};
