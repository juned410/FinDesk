import { useState, type FormEvent } from 'react';
import {
  Alert,
  Button,
  Group,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Textarea,
} from '@mantine/core';
import {
  FINANCIAL_ACCOUNT_KINDS,
  todayISO,
  type FinancialAccountKind,
  type Scope,
} from '@findesk/shared';
import { MoneyInput } from '../../../components/MoneyInput';
import { errorMessage } from '../../auth/api';
import { KIND_LABEL, type Account, type AccountInput } from '../api';

interface Props {
  account?: Account;
  pending: boolean;
  error: unknown;
  onSubmit: (input: AccountInput) => void;
  onCancel: () => void;
}

const OPENING_HELP: Record<FinancialAccountKind, string> = {
  BANK: 'Balance shown by the bank on the opening date. Use a minus sign for an overdraft.',
  CASH: 'Cash in hand on the opening date.',
  WALLET: 'Wallet balance on the opening date.',
  CREDIT_CARD: 'Amount you owed on the card on the opening date (outstanding).',
};

export function AccountForm({ account, pending, error, onSubmit, onCancel }: Props) {
  const editing = Boolean(account);
  const [kind, setKind] = useState<FinancialAccountKind>(account?.kind ?? 'BANK');
  const [scope, setScope] = useState<Scope>(account?.scope ?? 'PERSONAL');
  const [name, setName] = useState(account?.name ?? '');
  const [institution, setInstitution] = useState(account?.institution ?? '');
  const [last4, setLast4] = useState(account?.last4 ?? '');
  const [ifsc, setIfsc] = useState(account?.ifsc ?? '');
  const [openingBalance, setOpeningBalance] = useState(account?.openingBalance ?? '');
  const [openingDate, setOpeningDate] = useState(account?.openingDate ?? todayISO());
  const [notes, setNotes] = useState(account?.notes ?? '');

  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit({
      kind,
      scope,
      name,
      institution,
      last4,
      ifsc,
      openingBalance: openingBalance || '0',
      openingDate,
      notes,
    });
  };

  const showBankFields = kind === 'BANK' || kind === 'CREDIT_CARD';

  return (
    <form onSubmit={submit}>
      <Stack gap="sm">
        {error ? (
          <Alert color="red" variant="light">
            {errorMessage(error)}
          </Alert>
        ) : null}
        <SimpleGrid cols={{ base: 1, xs: 2 }}>
          <Select
            label="Type"
            data={FINANCIAL_ACCOUNT_KINDS.map((k) => ({ value: k, label: KIND_LABEL[k] }))}
            value={kind}
            onChange={(v) => v && setKind(v as FinancialAccountKind)}
            allowDeselect={false}
            disabled={editing}
          />
          <div>
            <Text size="sm" fw={500} mb={4}>
              Used for
            </Text>
            <SegmentedControl
              fullWidth
              value={scope}
              onChange={(v) => setScope(v as Scope)}
              disabled={editing}
              data={[
                { label: 'Personal', value: 'PERSONAL' },
                { label: 'Business', value: 'BUSINESS' },
              ]}
            />
          </div>
        </SimpleGrid>
        <TextInput
          label="Name"
          placeholder={kind === 'CASH' ? 'Cash in hand' : 'HDFC Savings'}
          required
          value={name}
          onChange={(e) => setName(e.currentTarget.value)}
        />
        {showBankFields && (
          <SimpleGrid cols={{ base: 1, xs: 3 }}>
            <TextInput
              label={kind === 'CREDIT_CARD' ? 'Card issuer' : 'Bank'}
              value={institution}
              onChange={(e) => setInstitution(e.currentTarget.value)}
            />
            <TextInput
              label="Last 4 digits"
              description="Never the full number"
              maxLength={4}
              inputMode="numeric"
              value={last4}
              onChange={(e) => setLast4(e.currentTarget.value.replace(/\D/g, ''))}
            />
            {kind === 'BANK' && (
              <TextInput
                label="IFSC"
                maxLength={11}
                value={ifsc}
                onChange={(e) => setIfsc(e.currentTarget.value.toUpperCase())}
              />
            )}
          </SimpleGrid>
        )}
        <SimpleGrid cols={{ base: 1, xs: 2 }}>
          <MoneyInput
            label={kind === 'CREDIT_CARD' ? 'Opening outstanding' : 'Opening balance'}
            description={OPENING_HELP[kind]}
            allowNegative={kind === 'BANK'}
            value={openingBalance}
            onChange={setOpeningBalance}
            placeholder="0.00"
          />
          <TextInput
            label="Opening date"
            description="Start tracking from this date"
            type="date"
            required
            value={openingDate}
            onChange={(e) => setOpeningDate(e.currentTarget.value)}
          />
        </SimpleGrid>
        <Textarea
          label="Notes"
          autosize
          minRows={1}
          value={notes}
          onChange={(e) => setNotes(e.currentTarget.value)}
        />
        <Group justify="flex-end" mt="xs">
          <Button variant="default" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" loading={pending}>
            {editing ? 'Save changes' : 'Add account'}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}
