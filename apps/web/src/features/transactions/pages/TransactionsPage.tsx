import { useEffect, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Group,
  Menu,
  Modal,
  Pagination,
  Paper,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import {
  IconArrowRight,
  IconArrowsExchange,
  IconDots,
  IconPencil,
  IconPlus,
  IconReceipt,
  IconSearch,
} from '@tabler/icons-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { formatINR } from '@findesk/shared';
import { StatCard } from '../../../components/StatCard';
import { useScope } from '../../../app/ScopeContext';
import { errorMessage } from '../../auth/api';
import { accountKeys, useAccounts } from '../../accounts/api';
import { TxnForm } from '../components/TxnForm';
import { txnApi, txnKeys, useCategories, useTransactions, type Txn, type TxnInput } from '../api';

const PAGE_SIZE = 50;

const formatDate = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

function CategoryCell({ t }: { t: Txn }) {
  if (t.kind === 'TRANSFER') {
    return (
      <Group gap={4} wrap="nowrap">
        <IconArrowsExchange size={14} />
        <Text size="sm">Transfer</Text>
      </Group>
    );
  }
  if (t.scope === 'SPLIT') {
    return (
      <Stack gap={0}>
        {t.splits.map((s) => (
          <Text key={s.id} size="xs">
            {s.category.name} · {s.scope === 'BUSINESS' ? 'Bus.' : 'Pers.'} {formatINR(s.amount)}
          </Text>
        ))}
      </Stack>
    );
  }
  return <Text size="sm">{t.category?.name ?? '-'}</Text>;
}

function ScopeBadge({ scope }: { scope: string }) {
  const color = scope === 'BUSINESS' ? 'grape' : scope === 'SPLIT' ? 'orange' : 'blue';
  const label = scope === 'BUSINESS' ? 'Business' : scope === 'SPLIT' ? 'Split' : 'Personal';
  return (
    <Badge size="xs" variant="light" color={color}>
      {label}
    </Badge>
  );
}

export function TransactionsPage() {
  const qc = useQueryClient();
  const { scope } = useScope();
  const accounts = useAccounts(true);
  const categories = useCategories();

  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [accountId, setAccountId] = useState<string | null>(null);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [q] = useDebouncedValue(search, 300);
  const [showReversed, setShowReversed] = useState(false);
  const [page, setPage] = useState(1);

  // Any filter change goes back to page 1.
  useEffect(() => setPage(1), [from, to, accountId, categoryId, q, showReversed, scope]);

  const txns = useTransactions({
    from: from || undefined,
    to: to || undefined,
    accountId: accountId ? Number(accountId) : undefined,
    categoryId: categoryId ? Number(categoryId) : undefined,
    scope: scope === 'COMBINED' ? undefined : scope,
    status: showReversed ? 'ALL' : 'ACTIVE',
    q: q || undefined,
    page,
    pageSize: PAGE_SIZE,
  });

  const [editing, setEditing] = useState<Txn | 'new' | null>(null);
  const [reversing, setReversing] = useState<Txn | null>(null);
  const [reason, setReason] = useState('');

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: txnKeys.all });
    void qc.invalidateQueries({ queryKey: accountKeys.all });
  };

  const save = useMutation({
    mutationFn: (input: TxnInput) =>
      editing && editing !== 'new' ? txnApi.update(editing.id, input) : txnApi.create(input),
    onSuccess: () => {
      refresh();
      setEditing(null);
      notifications.show({ color: 'teal', message: 'Transaction saved' });
    },
  });
  const reverse = useMutation({
    mutationFn: ({ id, reason }: { id: number; reason: string }) => txnApi.reverse(id, reason),
    onSuccess: () => {
      refresh();
      setReversing(null);
      setReason('');
      notifications.show({ color: 'teal', message: 'Transaction reversed' });
    },
  });

  const data = txns.data;
  const totalPages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="flex-end">
        <div>
          <Title order={2}>Transactions</Title>
          <Text c="dimmed" size="sm">
            Income, expenses and transfers between your accounts
          </Text>
        </div>
        <Button leftSection={<IconPlus size={16} />} onClick={() => setEditing('new')}>
          Add transaction
        </Button>
      </Group>

      <SimpleGrid cols={{ base: 1, xs: 3 }}>
        <StatCard label="Income (filtered)" value={data ? formatINR(data.summary.income) : '—'} />
        <StatCard
          label="Expenses (filtered)"
          value={data ? formatINR(data.summary.expense) : '—'}
        />
        <StatCard
          label="Net"
          value={data ? formatINR(Number(data.summary.income) - Number(data.summary.expense)) : '—'}
        />
      </SimpleGrid>

      <Paper withBorder p="md" radius="md">
        <SimpleGrid cols={{ base: 1, xs: 2, md: 5 }}>
          <TextInput
            label="Search"
            placeholder="Description, payee, reference"
            leftSection={<IconSearch size={14} />}
            value={search}
            onChange={(e) => setSearch(e.currentTarget.value)}
          />
          <TextInput
            label="From"
            type="date"
            value={from}
            onChange={(e) => setFrom(e.currentTarget.value)}
          />
          <TextInput
            label="To"
            type="date"
            value={to}
            onChange={(e) => setTo(e.currentTarget.value)}
          />
          <Select
            label="Account"
            placeholder="All accounts"
            data={(accounts.data ?? []).map((a) => ({ value: String(a.id), label: a.name }))}
            value={accountId}
            onChange={setAccountId}
            clearable
            searchable
          />
          <Select
            label="Category"
            placeholder="All categories"
            // Mantine grouped data: { group, items[] } - an item with a `group` key must have `items`.
            data={(['EXPENSE', 'INCOME'] as const).map((kind) => ({
              group: kind === 'INCOME' ? 'Income' : 'Expense',
              items: (categories.data ?? [])
                .filter((c) => c.kind === kind)
                .map((c) => ({ value: String(c.id), label: c.name })),
            }))}
            value={categoryId}
            onChange={setCategoryId}
            clearable
            searchable
          />
        </SimpleGrid>
        <Group justify="space-between" mt="sm">
          <Text size="xs" c="dimmed">
            {scope === 'COMBINED'
              ? 'Showing personal and business'
              : `Showing ${scope.toLowerCase()} only`}{' '}
            (switch at the top)
          </Text>
          <Switch
            size="sm"
            label="Include reversed"
            checked={showReversed}
            onChange={(e) => setShowReversed(e.currentTarget.checked)}
          />
        </Group>
      </Paper>

      {txns.error && <Alert color="red">{errorMessage(txns.error)}</Alert>}

      {data && data.items.length === 0 ? (
        <Paper withBorder p="xl" radius="md">
          <Stack align="center" gap="xs">
            <IconReceipt size={36} stroke={1.4} color="var(--mantine-color-dimmed)" />
            <Text fw={600}>No transactions found</Text>
            <Text c="dimmed" size="sm">
              Add one with the button above, or change the filters.
            </Text>
          </Stack>
        </Paper>
      ) : (
        <Paper withBorder radius="md">
          <Table.ScrollContainer minWidth={760}>
            <Table verticalSpacing="sm" highlightOnHover>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Date</Table.Th>
                  <Table.Th>Details</Table.Th>
                  <Table.Th>Category</Table.Th>
                  <Table.Th>Account</Table.Th>
                  <Table.Th ta="right">Amount</Table.Th>
                  <Table.Th />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data?.items.map((t) => {
                  const reversed = t.status === 'REVERSED';
                  const sign = t.kind === 'INCOME' ? '+' : t.kind === 'EXPENSE' ? '−' : '';
                  const color = reversed
                    ? 'dimmed'
                    : t.kind === 'INCOME'
                      ? 'teal'
                      : t.kind === 'EXPENSE'
                        ? 'red'
                        : undefined;
                  return (
                    <Table.Tr key={t.id} opacity={reversed ? 0.55 : 1}>
                      <Table.Td style={{ whiteSpace: 'nowrap' }}>
                        <Text size="sm">{formatDate(t.txnDate)}</Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="sm" fw={500} td={reversed ? 'line-through' : undefined}>
                          {t.description ||
                            t.counterparty ||
                            (t.kind === 'TRANSFER' ? 'Transfer' : t.category?.name)}
                        </Text>
                        <Group gap={6}>
                          {t.description && t.counterparty && (
                            <Text size="xs" c="dimmed">
                              {t.counterparty}
                            </Text>
                          )}
                          {t.kind !== 'TRANSFER' && <ScopeBadge scope={t.scope} />}
                          {reversed && (
                            <Badge size="xs" color="gray" variant="light">
                              Reversed
                            </Badge>
                          )}
                        </Group>
                      </Table.Td>
                      <Table.Td>
                        <CategoryCell t={t} />
                      </Table.Td>
                      <Table.Td>
                        {t.kind === 'TRANSFER' ? (
                          <Group gap={4} wrap="nowrap">
                            <Text size="sm">{t.account.name}</Text>
                            <IconArrowRight size={12} />
                            <Text size="sm">{t.toAccount?.name}</Text>
                          </Group>
                        ) : (
                          <Text size="sm">{t.account.name}</Text>
                        )}
                      </Table.Td>
                      <Table.Td ta="right" style={{ whiteSpace: 'nowrap' }}>
                        <Text size="sm" fw={600} c={color} className="amount">
                          {sign}
                          {formatINR(t.amount)}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        {!reversed && (
                          <Menu position="bottom-end" withinPortal>
                            <Menu.Target>
                              <ActionIcon
                                variant="subtle"
                                color="gray"
                                aria-label="Transaction actions"
                              >
                                <IconDots size={16} />
                              </ActionIcon>
                            </Menu.Target>
                            <Menu.Dropdown>
                              <Menu.Item
                                leftSection={<IconPencil size={14} />}
                                onClick={() => setEditing(t)}
                              >
                                Edit
                              </Menu.Item>
                              <Menu.Item color="red" onClick={() => setReversing(t)}>
                                Reverse
                              </Menu.Item>
                            </Menu.Dropdown>
                          </Menu>
                        )}
                      </Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        </Paper>
      )}

      {data && data.total > PAGE_SIZE && (
        <Group justify="space-between">
          <Text size="sm" c="dimmed">
            {data.total} transactions
          </Text>
          <Pagination value={page} onChange={setPage} total={totalPages} />
        </Group>
      )}

      <Modal
        opened={editing !== null}
        onClose={() => setEditing(null)}
        title={editing === 'new' ? 'Add transaction' : 'Edit transaction'}
        size="lg"
      >
        {editing !== null && (
          <TxnForm
            key={editing === 'new' ? 'new' : editing.id}
            txn={editing === 'new' ? undefined : editing}
            pending={save.isPending}
            error={save.error}
            onSubmit={(input) => save.mutate(input)}
            onCancel={() => {
              save.reset();
              setEditing(null);
            }}
          />
        )}
      </Modal>

      <Modal
        opened={reversing !== null}
        onClose={() => setReversing(null)}
        title="Reverse transaction"
      >
        {reversing && (
          <Stack gap="sm">
            <Text size="sm">
              This cancels <b>{formatINR(reversing.amount)}</b> on {formatDate(reversing.txnDate)}.
              The record stays in your history, marked as reversed, and account balances are
              restored.
            </Text>
            {reverse.error && (
              <Alert color="red" variant="light">
                {errorMessage(reverse.error)}
              </Alert>
            )}
            <TextInput
              label="Reason (optional)"
              placeholder="Entered twice"
              value={reason}
              onChange={(e) => setReason(e.currentTarget.value)}
            />
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setReversing(null)}>
                Cancel
              </Button>
              <Button
                color="red"
                loading={reverse.isPending}
                onClick={() => reverse.mutate({ id: reversing.id, reason })}
              >
                Reverse
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </Stack>
  );
}
