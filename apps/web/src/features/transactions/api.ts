import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { CategoryKind, CategoryScope, PaymentMode, Scope, TxnScope } from '@findesk/shared';
import { apiRequest } from '../../lib/apiClient';

export interface Category {
  id: number;
  name: string;
  kind: CategoryKind;
  scope: CategoryScope;
  isSystem: boolean;
  isActive: boolean;
}

export type ManualKind = 'INCOME' | 'EXPENSE' | 'TRANSFER';

interface Ref {
  id: number;
  name: string;
}

export interface Txn {
  id: number;
  txnDate: string;
  kind: string;
  direction: 'IN' | 'OUT';
  amount: string;
  account: Ref & { kind: string };
  toAccount: (Ref & { kind: string }) | null;
  category: Ref | null;
  scope: TxnScope;
  splits: { id: number; scope: Scope; category: Ref; amount: string; memo: string | null }[];
  paymentMode: PaymentMode | null;
  counterparty: string | null;
  description: string;
  reference: string | null;
  notes: string | null;
  status: 'ACTIVE' | 'REVERSED';
  journalEntryId: number | null;
  importBatchId: number | null;
  createdAt: string;
}

export interface TxnInput {
  kind: ManualKind;
  txnDate: string;
  amount: string;
  financialAccountId: number;
  toFinancialAccountId: number | null;
  categoryId: number | null;
  scope: TxnScope;
  splits: { scope: Scope; categoryId: number; amount: string; memo: string | null }[];
  paymentMode: PaymentMode | null;
  counterparty: string;
  description: string;
  reference: string;
  notes: string;
}

export interface TxnFilter {
  from?: string;
  to?: string;
  accountId?: number;
  categoryId?: number;
  scope?: Scope;
  status?: 'ACTIVE' | 'REVERSED' | 'ALL';
  q?: string;
  page: number;
  pageSize: number;
}

export interface TxnPage {
  items: Txn[];
  total: number;
  page: number;
  pageSize: number;
  summary: { income: string; expense: string; transfer: string };
}

export const txnKeys = {
  all: ['transactions'] as const,
  list: (f: TxnFilter) => ['transactions', 'list', f] as const,
};
export const categoryKeys = {
  all: ['categories'] as const,
  list: (includeArchived: boolean) => ['categories', includeArchived] as const,
};

function toQuery(f: TxnFilter): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(f))
    if (v !== undefined && v !== '' && v !== null) p.set(k, String(v));
  return p.toString();
}

export const useTransactions = (f: TxnFilter) =>
  useQuery({
    queryKey: txnKeys.list(f),
    queryFn: () => apiRequest<TxnPage>(`/transactions?${toQuery(f)}`),
    placeholderData: keepPreviousData,
  });

export const useCategories = (includeArchived = false) =>
  useQuery({
    queryKey: categoryKeys.list(includeArchived),
    queryFn: () =>
      apiRequest<{ items: Category[] }>(
        `/categories${includeArchived ? '?includeArchived=true' : ''}`,
      ).then((r) => r.items),
    staleTime: 5 * 60_000,
  });

export const txnApi = {
  create: (body: TxnInput) => apiRequest<Txn>('/transactions', { method: 'POST', body }),
  update: (id: number, body: TxnInput) =>
    apiRequest<Txn>(`/transactions/${id}`, { method: 'PUT', body }),
  reverse: (id: number, reason: string) =>
    apiRequest<Txn>(`/transactions/${id}/reverse`, { method: 'POST', body: { reason } }),
};

export const categoryApi = {
  create: (body: { name: string; kind: CategoryKind; scope: CategoryScope }) =>
    apiRequest<Category>('/categories', { method: 'POST', body }),
  update: (id: number, body: { name?: string; isActive?: boolean }) =>
    apiRequest<Category>(`/categories/${id}`, { method: 'PATCH', body }),
};

export const PAYMENT_MODE_LABEL: Record<PaymentMode, string> = {
  CASH: 'Cash',
  UPI: 'UPI',
  NEFT: 'NEFT',
  IMPS: 'IMPS',
  RTGS: 'RTGS',
  CARD: 'Card',
  CHEQUE: 'Cheque',
  AUTO_DEBIT: 'Auto-debit',
  OTHER: 'Other',
};
