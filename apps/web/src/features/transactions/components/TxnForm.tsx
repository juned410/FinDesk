import { useMemo, useState, type FormEvent } from 'react';
import {
  ActionIcon,
  Alert,
  Button,
  Collapse,
  Group,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Textarea,
  UnstyledButton,
} from '@mantine/core';
import { IconChevronDown, IconChevronRight, IconPlus, IconTrash } from '@tabler/icons-react';
import {
  PAYMENT_MODES,
  formatINR,
  todayISO,
  type PaymentMode,
  type Scope,
  type TxnScope,
} from '@findesk/shared';
import { MoneyInput } from '../../../components/MoneyInput';
import { errorMessage } from '../../auth/api';
import { useAccounts } from '../../accounts/api';
import {
  PAYMENT_MODE_LABEL,
  useCategories,
  type ManualKind,
  type Txn,
  type TxnInput,
} from '../api';

interface Props {
  txn?: Txn;
  pending: boolean;
  error: unknown;
  onSubmit: (input: TxnInput) => void;
  onCancel: () => void;
}

interface SplitRow {
  key: number;
  scope: Scope;
  categoryId: string | null;
  amount: string;
  memo: string;
}

let splitKey = 0;
const newSplit = (scope: Scope): SplitRow => ({
  key: ++splitKey,
  scope,
  categoryId: null,
  amount: '',
  memo: '',
});

const toPaise = (v: string) => Math.round(Number(v || '0') * 100);

export function TxnForm({ txn, pending, error, onSubmit, onCancel }: Props) {
  const accounts = useAccounts();
  const categories = useCategories();

  const [kind, setKind] = useState<ManualKind>((txn?.kind as ManualKind) ?? 'EXPENSE');
  const [txnDate, setTxnDate] = useState(txn?.txnDate ?? todayISO());
  const [amount, setAmount] = useState(txn?.amount ?? '');
  const [accountId, setAccountId] = useState<string | null>(txn ? String(txn.account.id) : null);
  const [toAccountId, setToAccountId] = useState<string | null>(
    txn?.toAccount ? String(txn.toAccount.id) : null,
  );
  const [scope, setScope] = useState<TxnScope>(txn?.scope ?? 'PERSONAL');
  const [categoryId, setCategoryId] = useState<string | null>(
    txn?.category ? String(txn.category.id) : null,
  );
  const [splits, setSplits] = useState<SplitRow[]>(
    txn?.splits.length
      ? txn.splits.map((s) => ({
          key: ++splitKey,
          scope: s.scope,
          categoryId: String(s.category.id),
          amount: s.amount,
          memo: s.memo ?? '',
        }))
      : [newSplit('PERSONAL'), newSplit('BUSINESS')],
  );
  const [paymentMode, setPaymentMode] = useState<string | null>(txn?.paymentMode ?? null);
  const [counterparty, setCounterparty] = useState(txn?.counterparty ?? '');
  const [description, setDescription] = useState(txn?.description ?? '');
  const [reference, setReference] = useState(txn?.reference ?? '');
  const [notes, setNotes] = useState(txn?.notes ?? '');
  const [moreOpen, setMoreOpen] = useState(Boolean(txn?.reference || txn?.notes));
  const [localError, setLocalError] = useState<string | null>(null);

  // Editing existing records: include closed accounts so the current one is still selectable.
  const accountOptions = (accounts.data ?? []).map((a) => ({
    value: String(a.id),
    label: `${a.name}${a.scope === 'BUSINESS' ? ' (business)' : ''}`,
  }));

  /** Categories that fit the transaction type and a given scope. */
  const categoryOptions = useMemo(() => {
    const wanted = kind === 'INCOME' ? 'INCOME' : 'EXPENSE';
    return (forScope: Scope) =>
      (categories.data ?? [])
        .filter((c) => c.kind === wanted && (c.scope === 'BOTH' || c.scope === forScope))
        .map((c) => ({ value: String(c.id), label: c.name }));
  }, [categories.data, kind]);

  const splitTotal = splits.reduce((s, r) => s + toPaise(r.amount), 0);
  const splitDiff = toPaise(amount) - splitTotal;

  const changeKind = (k: ManualKind) => {
    setKind(k);
    setCategoryId(null);
    setSplits((rows) => rows.map((r) => ({ ...r, categoryId: null })));
    if (k === 'TRANSFER') setScope('PERSONAL');
  };

  const updateSplit = (key: number, patch: Partial<SplitRow>) =>
    setSplits((rows) => rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    if (!accountId) return setLocalError('Choose an account.');
    if (!amount || toPaise(amount) <= 0) return setLocalError('Enter an amount.');
    if (kind === 'TRANSFER' && !toAccountId)
      return setLocalError('Choose the account the money goes to.');
    if (kind !== 'TRANSFER' && scope !== 'SPLIT' && !categoryId)
      return setLocalError('Choose a category.');
    if (kind !== 'TRANSFER' && scope === 'SPLIT') {
      if (splits.some((s) => !s.categoryId || toPaise(s.amount) <= 0)) {
        return setLocalError('Every split part needs a category and an amount.');
      }
      if (splitDiff !== 0) return setLocalError('The split parts must add up to the total amount.');
    }
    onSubmit({
      kind,
      txnDate,
      amount,
      financialAccountId: Number(accountId),
      toFinancialAccountId: kind === 'TRANSFER' ? Number(toAccountId) : null,
      categoryId: kind !== 'TRANSFER' && scope !== 'SPLIT' ? Number(categoryId) : null,
      scope: kind === 'TRANSFER' ? 'PERSONAL' : scope,
      splits:
        kind !== 'TRANSFER' && scope === 'SPLIT'
          ? splits.map((s) => ({
              scope: s.scope,
              categoryId: Number(s.categoryId),
              amount: s.amount,
              memo: s.memo || null,
            }))
          : [],
      paymentMode: (paymentMode as PaymentMode | null) ?? null,
      counterparty,
      description,
      reference,
      notes,
    });
  };

  const shownError = localError ?? (error ? errorMessage(error) : null);
  const noAccounts = accounts.data && accounts.data.length === 0;

  return (
    <form onSubmit={submit}>
      <Stack gap="sm">
        {shownError && (
          <Alert color="red" variant="light">
            {shownError}
          </Alert>
        )}
        {noAccounts && (
          <Alert color="yellow" variant="light">
            Add an account first (Accounts page), then record transactions against it.
          </Alert>
        )}
        <SegmentedControl
          fullWidth
          value={kind}
          onChange={(v) => changeKind(v as ManualKind)}
          disabled={Boolean(txn)}
          data={[
            { label: 'Expense', value: 'EXPENSE' },
            { label: 'Income', value: 'INCOME' },
            { label: 'Transfer', value: 'TRANSFER' },
          ]}
        />
        <SimpleGrid cols={{ base: 1, xs: 2 }}>
          <MoneyInput
            label="Amount"
            required
            value={amount}
            onChange={setAmount}
            placeholder="0.00"
            data-autofocus
          />
          <TextInput
            label="Date"
            type="date"
            required
            value={txnDate}
            onChange={(e) => setTxnDate(e.currentTarget.value)}
          />
        </SimpleGrid>

        {kind === 'TRANSFER' ? (
          <SimpleGrid cols={{ base: 1, xs: 2 }}>
            <Select
              label="From account"
              required
              data={accountOptions}
              value={accountId}
              onChange={setAccountId}
              searchable
            />
            <Select
              label="To account"
              required
              data={accountOptions.filter((o) => o.value !== accountId)}
              value={toAccountId}
              onChange={setToAccountId}
              searchable
            />
          </SimpleGrid>
        ) : (
          <>
            <Select
              label={kind === 'INCOME' ? 'Received in' : 'Paid from'}
              required
              data={accountOptions}
              value={accountId}
              onChange={setAccountId}
              searchable
            />
            <div>
              <Text size="sm" fw={500} mb={4}>
                This is
              </Text>
              <SegmentedControl
                fullWidth
                value={scope}
                onChange={(v) => {
                  setScope(v as TxnScope);
                  setCategoryId(null);
                }}
                data={[
                  { label: 'Personal', value: 'PERSONAL' },
                  { label: 'Business', value: 'BUSINESS' },
                  { label: 'Split', value: 'SPLIT' },
                ]}
              />
            </div>
            {scope !== 'SPLIT' ? (
              <Select
                label="Category"
                required
                data={categoryOptions(scope)}
                value={categoryId}
                onChange={setCategoryId}
                searchable
                nothingFoundMessage="No matching category"
              />
            ) : (
              <Stack gap="xs">
                {splits.map((s) => (
                  <Group key={s.key} gap="xs" align="flex-end" wrap="nowrap">
                    <SegmentedControl
                      size="xs"
                      value={s.scope}
                      onChange={(v) => updateSplit(s.key, { scope: v as Scope, categoryId: null })}
                      data={[
                        { label: 'Pers.', value: 'PERSONAL' },
                        { label: 'Bus.', value: 'BUSINESS' },
                      ]}
                    />
                    <Select
                      style={{ flex: 2 }}
                      placeholder="Category"
                      data={categoryOptions(s.scope)}
                      value={s.categoryId}
                      onChange={(v) => updateSplit(s.key, { categoryId: v })}
                      searchable
                      aria-label="Split category"
                    />
                    <MoneyInput
                      style={{ flex: 1 }}
                      placeholder="0.00"
                      value={s.amount}
                      onChange={(v) => updateSplit(s.key, { amount: v })}
                      aria-label="Split amount"
                    />
                    <ActionIcon
                      variant="subtle"
                      color="red"
                      mb={4}
                      disabled={splits.length <= 2}
                      onClick={() => setSplits((rows) => rows.filter((r) => r.key !== s.key))}
                      aria-label="Remove split part"
                    >
                      <IconTrash size={16} />
                    </ActionIcon>
                  </Group>
                ))}
                <Group justify="space-between">
                  <Button
                    size="xs"
                    variant="subtle"
                    leftSection={<IconPlus size={14} />}
                    onClick={() => setSplits((rows) => [...rows, newSplit('PERSONAL')])}
                  >
                    Add part
                  </Button>
                  <Text size="xs" c={splitDiff === 0 ? 'teal' : 'red'}>
                    {splitDiff === 0
                      ? 'Parts match the total'
                      : `${formatINR(Math.abs(splitDiff) / 100)} ${splitDiff > 0 ? 'left to assign' : 'over the total'}`}
                  </Text>
                </Group>
              </Stack>
            )}
            <SimpleGrid cols={{ base: 1, xs: 2 }}>
              <TextInput
                label={kind === 'INCOME' ? 'Received from' : 'Paid to'}
                placeholder={kind === 'INCOME' ? 'Employer, customer…' : 'Shop, vendor, person…'}
                value={counterparty}
                onChange={(e) => setCounterparty(e.currentTarget.value)}
              />
              <Select
                label="Payment mode"
                description="Matters for tax (cash vs digital)"
                data={PAYMENT_MODES.map((m) => ({ value: m, label: PAYMENT_MODE_LABEL[m] }))}
                value={paymentMode}
                onChange={setPaymentMode}
                clearable
              />
            </SimpleGrid>
          </>
        )}

        <TextInput
          label="Description"
          value={description}
          onChange={(e) => setDescription(e.currentTarget.value)}
        />

        <UnstyledButton onClick={() => setMoreOpen((o) => !o)}>
          <Group gap={4}>
            {moreOpen ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}
            <Text size="sm" c="dimmed">
              Reference & notes
            </Text>
          </Group>
        </UnstyledButton>
        <Collapse in={moreOpen}>
          <Stack gap="sm">
            <TextInput
              label="Reference"
              description="UTR, cheque number or bank reference"
              value={reference}
              onChange={(e) => setReference(e.currentTarget.value)}
            />
            <Textarea
              label="Notes"
              autosize
              minRows={2}
              value={notes}
              onChange={(e) => setNotes(e.currentTarget.value)}
            />
          </Stack>
        </Collapse>

        <Group justify="flex-end" mt="xs">
          <Button variant="default" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" loading={pending} disabled={Boolean(noAccounts)}>
            {txn ? 'Save changes' : 'Save'}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}
