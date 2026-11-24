import { useQuery } from '@tanstack/react-query';
import type { FinancialAccountKind, Scope } from '@findesk/shared';
import { apiRequest } from '../../lib/apiClient';

export interface Account {
  id: number;
  kind: FinancialAccountKind;
  nature: 'ASSET' | 'LIABILITY';
  name: string;
  institution: string | null;
  last4: string | null;
  ifsc: string | null;
  scope: Scope;
  currency: string;
  openingBalance: string;
  openingDate: string;
  balance: string;
  isActive: boolean;
  notes: string | null;
  createdAt: string;
}

export interface AccountInput {
  kind: FinancialAccountKind;
  name: string;
  institution: string;
  last4: string;
  ifsc: string;
  scope: Scope;
  openingBalance: string;
  openingDate: string;
  notes: string;
}

export const accountKeys = {
  all: ['accounts'] as const,
  list: (includeClosed: boolean) => ['accounts', 'list', includeClosed] as const,
};

export const useAccounts = (includeClosed = false) =>
  useQuery({
    queryKey: accountKeys.list(includeClosed),
    queryFn: () =>
      apiRequest<{ items: Account[] }>(
        `/accounts${includeClosed ? '?includeClosed=true' : ''}`,
      ).then((r) => r.items),
  });

export const accountsApi = {
  create: (body: AccountInput) => apiRequest<Account>('/accounts', { method: 'POST', body }),
  update: (id: number, body: Partial<AccountInput>) =>
    apiRequest<Account>(`/accounts/${id}`, { method: 'PATCH', body }),
  close: (id: number) => apiRequest<Account>(`/accounts/${id}/close`, { method: 'POST' }),
  reopen: (id: number) => apiRequest<Account>(`/accounts/${id}/reopen`, { method: 'POST' }),
};

export const KIND_LABEL: Record<FinancialAccountKind, string> = {
  BANK: 'Bank account',
  CASH: 'Cash',
  CREDIT_CARD: 'Credit card',
  WALLET: 'Wallet',
};
