import { Alert, Badge, Group, SimpleGrid, Stack, Text, Title } from '@mantine/core';
import { IconInfoCircle } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { financialYearOf, todayISO } from '@findesk/shared';
import { StatCard } from '../../../components/StatCard';
import { getHealth } from '../../../lib/apiClient';
import { useScope } from '../../../app/ScopeContext';

const SCOPE_LABEL = { PERSONAL: 'Personal', BUSINESS: 'Business', COMBINED: 'Combined' } as const;

function SystemStatus() {
  const { data, isError, isLoading } = useQuery({
    queryKey: ['health'],
    queryFn: ({ signal }) => getHealth(signal),
    refetchInterval: 30_000,
  });

  if (isLoading) return <Badge variant="light" color="gray">Checking…</Badge>;
  if (isError || !data) return <Badge variant="light" color="red">API offline</Badge>;
  return data.database === 'up' ? (
    <Badge variant="light" color="teal">API & database online</Badge>
  ) : (
    <Badge variant="light" color="orange">Database offline</Badge>
  );
}

export function DashboardPage() {
  const { scope } = useScope();
  const fy = financialYearOf(todayISO());

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="flex-end">
        <div>
          <Title order={2}>Dashboard</Title>
          <Text c="dimmed" size="sm">
            {SCOPE_LABEL[scope]} view · FY {fy.label}
          </Text>
        </div>
        <SystemStatus />
      </Group>

      <SimpleGrid cols={{ base: 1, xs: 2, md: 4 }}>
        <StatCard label="Income (this month)" value="—" />
        <StatCard label="Expenses (this month)" value="—" />
        <StatCard label="Savings" value="—" />
        <StatCard label="Savings rate" value="—" />
      </SimpleGrid>

      <Alert variant="light" icon={<IconInfoCircle />} title="Setting up">
        Figures will appear once accounts and transactions are added (Phase 1, steps 5–7). Next step:
        sign-in with two-factor authentication.
      </Alert>
    </Stack>
  );
}
