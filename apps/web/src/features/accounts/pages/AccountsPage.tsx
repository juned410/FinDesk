import { useMemo, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Group,
  Menu,
  Modal,
  Paper,
  SimpleGrid,
  Skeleton,
  Stack,
  Switch,
  Text,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconBuildingBank,
  IconCash,
  IconCreditCard,
  IconDots,
  IconPencil,
  IconPlus,
  IconWallet,
  type Icon,
} from '@tabler/icons-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { formatINR, type FinancialAccountKind } from '@findesk/shared';
import { StatCard } from '../../../components/StatCard';
import { useScope } from '../../../app/ScopeContext';
import { errorMessage } from '../../auth/api';
import { AccountForm } from '../components/AccountForm';
import {
  accountKeys,
  accountsApi,
  KIND_LABEL,
  useAccounts,
  type Account,
  type AccountInput,
} from '../api';

const KIND_ICON: Record<FinancialAccountKind, Icon> = {
  BANK: IconBuildingBank,
  CASH: IconCash,
  CREDIT_CARD: IconCreditCard,
  WALLET: IconWallet,
};

/** Sums decimal strings exactly, in paise. */
const sumPaise = (values: string[]) =>
  values.reduce((s, v) => s + Math.round(Number(v) * 100), 0) / 100;

export function AccountsPage() {
  const qc = useQueryClient();
  const { scope } = useScope();
  const [showClosed, setShowClosed] = useState(false);
  const accounts = useAccounts(showClosed);
  const [editing, setEditing] = useState<Account | 'new' | null>(null);

  const invalidate = () => qc.invalidateQueries({ queryKey: accountKeys.all });
  const save = useMutation({
    mutationFn: (input: AccountInput) =>
      editing && editing !== 'new'
        ? accountsApi.update(editing.id, {
            name: input.name,
            institution: input.institution,
            last4: input.last4,
            ifsc: input.ifsc,
            openingBalance: input.openingBalance,
            openingDate: input.openingDate,
            notes: input.notes,
          })
        : accountsApi.create(input),
    onSuccess: (acc) => {
      void invalidate();
      setEditing(null);
      notifications.show({ color: 'teal', message: `${acc.name} saved` });
    },
  });
  const toggleActive = useMutation({
    mutationFn: (a: Account) => (a.isActive ? accountsApi.close(a.id) : accountsApi.reopen(a.id)),
    onSuccess: () => void invalidate(),
    onError: (err) => notifications.show({ color: 'red', message: errorMessage(err) }),
  });

  const visible = useMemo(
    () => (accounts.data ?? []).filter((a) => scope === 'COMBINED' || a.scope === scope),
    [accounts.data, scope],
  );
  const active = visible.filter((a) => a.isActive);
  const cashAndBank = sumPaise(active.filter((a) => a.nature === 'ASSET').map((a) => a.balance));
  const cardDues = sumPaise(active.filter((a) => a.nature === 'LIABILITY').map((a) => a.balance));

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="flex-end">
        <div>
          <Title order={2}>Accounts</Title>
          <Text c="dimmed" size="sm">
            Bank accounts, cash, credit cards and wallets
          </Text>
        </div>
        <Button leftSection={<IconPlus size={16} />} onClick={() => setEditing('new')}>
          Add account
        </Button>
      </Group>

      <SimpleGrid cols={{ base: 1, xs: 3 }}>
        <StatCard label="Bank, cash & wallets" value={formatINR(cashAndBank)} />
        <StatCard label="Credit card dues" value={formatINR(cardDues)} />
        <StatCard label="Net" value={formatINR(cashAndBank - cardDues)} />
      </SimpleGrid>

      <Group justify="flex-end">
        <Switch
          label="Show closed accounts"
          checked={showClosed}
          onChange={(e) => setShowClosed(e.currentTarget.checked)}
        />
      </Group>

      {accounts.error && <Alert color="red">{errorMessage(accounts.error)}</Alert>}
      {accounts.isPending && (
        <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }}>
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} h={120} radius="md" />
          ))}
        </SimpleGrid>
      )}
      {accounts.data && visible.length === 0 && (
        <Paper withBorder p="xl" radius="md">
          <Stack align="center" gap="xs">
            <IconBuildingBank size={36} stroke={1.4} color="var(--mantine-color-dimmed)" />
            <Text fw={600}>No accounts yet</Text>
            <Text c="dimmed" size="sm" ta="center">
              Add your bank accounts, cash and credit cards with their balances on a start date.
            </Text>
            <Button mt="xs" leftSection={<IconPlus size={16} />} onClick={() => setEditing('new')}>
              Add your first account
            </Button>
          </Stack>
        </Paper>
      )}

      <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }}>
        {visible.map((a) => {
          const KindIcon = KIND_ICON[a.kind];
          return (
            <Paper key={a.id} withBorder p="md" radius="md" opacity={a.isActive ? 1 : 0.6}>
              <Group justify="space-between" wrap="nowrap" align="flex-start">
                <Group gap="sm" wrap="nowrap">
                  <KindIcon size={28} stroke={1.5} color="var(--mantine-color-teal-6)" />
                  <div style={{ minWidth: 0 }}>
                    <Text fw={600} truncate>
                      {a.name}
                    </Text>
                    <Text size="xs" c="dimmed" truncate>
                      {[a.institution, a.last4 ? `•••• ${a.last4}` : null]
                        .filter(Boolean)
                        .join(' · ') || KIND_LABEL[a.kind]}
                    </Text>
                  </div>
                </Group>
                <Menu position="bottom-end" withinPortal>
                  <Menu.Target>
                    <ActionIcon variant="subtle" color="gray" aria-label={`Actions for ${a.name}`}>
                      <IconDots size={16} />
                    </ActionIcon>
                  </Menu.Target>
                  <Menu.Dropdown>
                    <Menu.Item leftSection={<IconPencil size={14} />} onClick={() => setEditing(a)}>
                      Edit
                    </Menu.Item>
                    <Menu.Item
                      color={a.isActive ? 'red' : undefined}
                      onClick={() => toggleActive.mutate(a)}
                    >
                      {a.isActive ? 'Close account' : 'Reopen account'}
                    </Menu.Item>
                  </Menu.Dropdown>
                </Menu>
              </Group>
              <Text
                size="xl"
                fw={650}
                mt="md"
                className="amount"
                c={Number(a.balance) < 0 ? 'red' : undefined}
              >
                {formatINR(a.balance)}
              </Text>
              <Group gap={6} mt={4}>
                <Text size="xs" c="dimmed">
                  {a.nature === 'LIABILITY' ? 'Outstanding' : 'Balance'}
                </Text>
                <Badge size="xs" variant="light" color={a.scope === 'BUSINESS' ? 'grape' : 'blue'}>
                  {a.scope === 'BUSINESS' ? 'Business' : 'Personal'}
                </Badge>
                {!a.isActive && (
                  <Badge size="xs" variant="light" color="gray">
                    Closed
                  </Badge>
                )}
              </Group>
            </Paper>
          );
        })}
      </SimpleGrid>

      <Modal
        opened={editing !== null}
        onClose={() => setEditing(null)}
        title={editing === 'new' ? 'Add account' : 'Edit account'}
        size="lg"
      >
        {editing !== null && (
          <AccountForm
            key={editing === 'new' ? 'new' : editing.id}
            account={editing === 'new' ? undefined : editing}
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
    </Stack>
  );
}
