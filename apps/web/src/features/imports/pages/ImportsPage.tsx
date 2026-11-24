import { useCallback, useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Collapse,
  FileInput,
  Group,
  List,
  Paper,
  SegmentedControl,
  Select,
  Stack,
  Switch,
  Table,
  Text,
  Title,
  UnstyledButton,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconChevronDown, IconChevronRight, IconFileImport, IconUpload } from '@tabler/icons-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '../../../lib/apiClient';
import { errorMessage } from '../../auth/api';
import { accountKeys, useAccounts } from '../../accounts/api';
import { txnKeys, useCategories } from '../../transactions/api';
import { MappingEditor } from '../components/MappingEditor';
import { isAutoOther, isComplete, ReviewTable, type RowState } from '../components/ReviewTable';
import {
  importKeys,
  importsApi,
  useCategoryRules,
  useImportHistory,
  type ColumnMapping,
  type ImportBatch,
} from '../api';

type Filter = 'ALL' | 'OTHER' | 'DUPLICATE' | 'ERROR';

function initialState(batch: ImportBatch): Map<number, RowState> {
  const m = new Map<number, RowState>();
  for (const r of batch.rows) {
    if (r.status === 'ERROR' || !r.direction) continue;
    m.set(r.id, {
      include: r.status === 'NEW',
      kind: r.suggestion.kind ?? (r.direction === 'IN' ? 'INCOME' : 'EXPENSE'),
      categoryId: r.suggestion.categoryId,
      scope: r.suggestion.scope ?? 'PERSONAL',
      otherAccountId: r.suggestion.otherAccountId,
      remember: false,
    });
  }
  return m;
}

export function ImportsPage() {
  const qc = useQueryClient();
  const accounts = useAccounts();
  const categories = useCategories();

  const [accountId, setAccountId] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [batch, setBatch] = useState<ImportBatch | null>(null);
  const [rowState, setRowState] = useState<Map<number, RowState>>(new Map());
  const [mappingNeeded, setMappingNeeded] = useState<{
    sampleRows: string[][];
    message: string;
  } | null>(null);
  const [editingMapping, setEditingMapping] = useState(false);
  const [filter, setFilter] = useState<Filter>('ALL');

  const preview = useMutation({
    mutationFn: (mapping?: ColumnMapping) => importsApi.preview(Number(accountId), file!, mapping),
    onSuccess: (b) => {
      setBatch(b);
      setRowState(initialState(b));
      setMappingNeeded(null);
      setEditingMapping(false);
      setFilter('ALL');
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'MAPPING_REQUIRED') {
        const details = err.details as { sampleRows?: string[][] } | undefined;
        setMappingNeeded({ sampleRows: details?.sampleRows ?? [], message: err.message });
      }
    },
  });

  const commit = useMutation({
    mutationFn: () => {
      const rows = [...rowState.entries()]
        .filter(([, s]) => s.include)
        .map(([rowId, s]) => ({
          rowId,
          kind: s.kind,
          categoryId: s.kind === 'TRANSFER' ? null : s.categoryId,
          scope: s.scope,
          otherAccountId: s.kind === 'TRANSFER' ? s.otherAccountId : null,
          remember: s.kind !== 'TRANSFER' && s.remember,
        }));
      return importsApi.commit(batch!.id, rows);
    },
    onSuccess: (b) => {
      notifications.show({
        color: 'teal',
        title: 'Import complete',
        message: `${b.counts.imported} transactions added`,
      });
      void qc.invalidateQueries({ queryKey: txnKeys.all });
      void qc.invalidateQueries({ queryKey: accountKeys.all });
      void qc.invalidateQueries({ queryKey: importKeys.all });
      setBatch(null);
      setFile(null);
    },
  });

  const cancel = useMutation({
    mutationFn: () => importsApi.cancel(batch!.id),
    onSettled: () => {
      setBatch(null);
      void qc.invalidateQueries({ queryKey: importKeys.list });
    },
  });

  const onRowChange = useCallback(
    (rowId: number, patch: Partial<RowState>) => {
      setRowState((prev) => {
        const next = new Map(prev);
        const cur = next.get(rowId);
        if (!cur) return prev;
        const row = batch?.rows.find((r) => r.id === rowId);
        const updated = { ...cur, ...patch };
        // Correcting a category teaches FinDesk: remember it unless the user unticks it.
        const categoryChanged =
          patch.categoryId !== undefined &&
          patch.categoryId !== null &&
          patch.categoryId !== row?.suggestion.categoryId;
        if (categoryChanged && patch.remember === undefined) updated.remember = true;
        next.set(rowId, updated);

        // Same payee, same fix: update that payee's other lines still in the automatic "Other".
        if (categoryChanged && row?.merchant && batch) {
          for (const other of batch.rows) {
            if (
              other.id === rowId ||
              other.merchant !== row.merchant ||
              other.direction !== row.direction
            )
              continue;
            const os = next.get(other.id);
            if (os && isAutoOther(other, os)) {
              next.set(other.id, { ...os, categoryId: updated.categoryId, scope: updated.scope });
            }
          }
        }
        return next;
      });
    },
    [batch],
  );

  const stats = useMemo(() => {
    const included = [...rowState.values()].filter((s) => s.include);
    const autoOther = batch
      ? batch.rows.filter((r) => isAutoOther(r, rowState.get(r.id))).length
      : 0;
    return {
      included: included.length,
      incomplete: included.filter((s) => !isComplete(s)).length,
      autoOther,
    };
  }, [rowState, batch]);

  const visibleRows = useMemo(() => {
    if (!batch) return [];
    return batch.rows.filter((r) => {
      const s = rowState.get(r.id);
      if (filter === 'OTHER') return isAutoOther(r, s) || (s?.include && !isComplete(s));
      if (filter === 'DUPLICATE') return r.status === 'DUPLICATE';
      if (filter === 'ERROR') return r.status === 'ERROR';
      return true;
    });
  }, [batch, rowState, filter]);

  return (
    <Stack gap="lg">
      <div>
        <Title order={2}>Bank imports</Title>
        <Text c="dimmed" size="sm">
          Upload a statement from net banking. FinDesk sorts it into income, expenses and transfers,
          skips anything already recorded, and shows you everything before saving.
        </Text>
      </div>

      {!batch && !mappingNeeded && (
        <Paper withBorder p="lg" radius="md">
          <Stack gap="sm" maw={560}>
            <Select
              label="Statement of which account?"
              placeholder="Choose account"
              data={(accounts.data ?? []).map((a) => ({ value: String(a.id), label: a.name }))}
              value={accountId}
              onChange={setAccountId}
              searchable
            />
            <FileInput
              label="Statement file"
              description="CSV, XLS or XLSX downloaded from net banking (up to 5 MB). PDF is not supported yet."
              placeholder="Choose file"
              accept=".csv,.xls,.xlsx,.txt"
              leftSection={<IconUpload size={16} />}
              value={file}
              onChange={setFile}
              clearable
            />
            {preview.error &&
              !(preview.error instanceof ApiError && preview.error.code === 'MAPPING_REQUIRED') && (
                <Alert color="red" variant="light">
                  {errorMessage(preview.error)}
                </Alert>
              )}
            {accounts.data && accounts.data.length === 0 && (
              <Alert color="yellow" variant="light">
                Add the bank account on the Accounts page first.
              </Alert>
            )}
            <Group>
              <Button
                leftSection={<IconFileImport size={16} />}
                disabled={!accountId || !file}
                loading={preview.isPending}
                onClick={() => preview.mutate(undefined)}
              >
                Read statement
              </Button>
            </Group>
            <Text size="xs" c="dimmed">
              The file is read in memory and not stored. Only the transactions you confirm are
              saved.
            </Text>
          </Stack>
        </Paper>
      )}

      {(mappingNeeded || (batch && editingMapping)) && (
        <Paper withBorder p="lg" radius="md">
          <Title order={4} mb="xs">
            Choose columns
          </Title>
          {mappingNeeded && (
            <Text size="sm" c="dimmed" mb="sm">
              {mappingNeeded.message}
            </Text>
          )}
          <MappingEditor
            sampleRows={mappingNeeded?.sampleRows ?? []}
            initial={batch?.mapping ?? null}
            pending={preview.isPending}
            onApply={(m) => preview.mutate(m)}
            onCancel={() => {
              setMappingNeeded(null);
              setEditingMapping(false);
            }}
          />
          {preview.error &&
            !(preview.error instanceof ApiError && preview.error.code === 'MAPPING_REQUIRED') && (
              <Alert color="red" variant="light" mt="sm">
                {errorMessage(preview.error)}
              </Alert>
            )}
        </Paper>
      )}

      {batch && !editingMapping && (
        <Paper withBorder p="md" radius="md">
          <Stack gap="sm">
            <Group justify="space-between" wrap="wrap">
              <div>
                <Text fw={600}>
                  {batch.fileName} → {batch.account.name}
                </Text>
                <Group gap="xs" mt={4}>
                  <Badge variant="light">{batch.counts.rows} lines</Badge>
                  <Badge variant="light" color="teal">
                    {batch.counts.new} new
                  </Badge>
                  {batch.counts.duplicate > 0 && (
                    <Badge variant="light" color="orange">
                      {batch.counts.duplicate} already recorded
                    </Badge>
                  )}
                  {batch.counts.error > 0 && (
                    <Badge variant="light" color="red">
                      {batch.counts.error} unreadable
                    </Badge>
                  )}
                </Group>
              </div>
              <Group gap="xs">
                <Button
                  variant="subtle"
                  size="xs"
                  onClick={() => {
                    setMappingNeeded({
                      sampleRows: batch.sampleRows ?? [],
                      message: 'Adjust the columns, then read the statement again.',
                    });
                    setEditingMapping(true);
                  }}
                >
                  Wrong columns?
                </Button>
              </Group>
            </Group>

            {batch.sameFileImportedBefore && (
              <Alert color="orange" variant="light">
                This exact file was imported before. Lines already recorded are switched off.
              </Alert>
            )}

            <Group justify="space-between" wrap="wrap">
              <SegmentedControl
                size="xs"
                value={filter}
                onChange={(v) => setFilter(v as Filter)}
                data={[
                  { value: 'ALL', label: `All (${batch.rows.length})` },
                  { value: 'OTHER', label: `Went to "Other" (${stats.autoOther})` },
                  { value: 'DUPLICATE', label: `Duplicates (${batch.counts.duplicate})` },
                  { value: 'ERROR', label: `Errors (${batch.counts.error})` },
                ]}
              />
              <Text size="xs" c="dimmed">
                Everything is categorised automatically. Lines marked "Other (auto)" were not
                recognised; fix any you like and FinDesk remembers.
              </Text>
            </Group>

            <ReviewTable
              rows={visibleRows}
              state={rowState}
              onChange={onRowChange}
              categories={categories.data ?? []}
              accounts={accounts.data ?? []}
              importAccountId={batch.account.id}
            />
            {visibleRows.length === 0 && (
              <Text size="sm" c="dimmed" ta="center" py="md">
                Nothing in this view.
              </Text>
            )}

            {commit.error && (
              <Alert color="red" variant="light">
                {errorMessage(commit.error)}
              </Alert>
            )}
            <Group justify="space-between" wrap="wrap">
              <Button variant="default" onClick={() => cancel.mutate()} loading={cancel.isPending}>
                Cancel import
              </Button>
              <Group gap="sm">
                {stats.incomplete > 0 && (
                  <Text size="sm" c="orange">
                    {stats.incomplete} selected {stats.incomplete === 1 ? 'row needs' : 'rows need'}{' '}
                    a category
                  </Text>
                )}
                <Button
                  disabled={stats.included === 0 || stats.incomplete > 0}
                  loading={commit.isPending}
                  onClick={() => commit.mutate()}
                >
                  Import {stats.included} {stats.included === 1 ? 'transaction' : 'transactions'}
                </Button>
              </Group>
            </Group>
          </Stack>
        </Paper>
      )}

      {!batch && !mappingNeeded && <HowTo />}
      <History />
      <Rules />
    </Stack>
  );
}

function HowTo() {
  return (
    <Paper withBorder p="md" radius="md">
      <Text fw={600} mb="xs">
        Getting a statement file
      </Text>
      <List size="sm" spacing={4}>
        <List.Item>In net banking, open Account statement and choose a date range.</List.Item>
        <List.Item>Download as Excel (XLS/XLSX) or CSV/Delimited, not PDF.</List.Item>
        <List.Item>
          Overlapping dates are fine: lines already in FinDesk are skipped automatically.
        </List.Item>
      </List>
    </Paper>
  );
}

function History() {
  const history = useImportHistory();
  const [open, setOpen] = useState(false);
  if (!history.data || history.data.length === 0) return null;
  return (
    <Paper withBorder p="md" radius="md">
      <UnstyledButton onClick={() => setOpen((o) => !o)}>
        <Group gap={4}>
          {open ? <IconChevronDown size={16} /> : <IconChevronRight size={16} />}
          <Text fw={600}>Past imports ({history.data.length})</Text>
        </Group>
      </UnstyledButton>
      <Collapse in={open}>
        <Table.ScrollContainer minWidth={600} mt="sm">
          <Table fz="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>When</Table.Th>
                <Table.Th>File</Table.Th>
                <Table.Th>Account</Table.Th>
                <Table.Th>Result</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {history.data.map((h) => (
                <Table.Tr key={h.id}>
                  <Table.Td>
                    {new Date(h.committedAt ?? h.createdAt).toLocaleString('en-IN', {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    })}
                  </Table.Td>
                  <Table.Td>{h.fileName}</Table.Td>
                  <Table.Td>{h.account.name}</Table.Td>
                  <Table.Td>
                    {h.status === 'COMMITTED' ? (
                      <Text size="sm">
                        {h.importedCount} imported
                        {h.duplicateCount > 0 ? `, ${h.duplicateCount} duplicates skipped` : ''}
                      </Text>
                    ) : (
                      <Badge size="xs" variant="light" color="gray">
                        Not finished
                      </Badge>
                    )}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      </Collapse>
    </Paper>
  );
}

function Rules() {
  const qc = useQueryClient();
  const rules = useCategoryRules();
  const [open, setOpen] = useState(false);
  const toggle = useMutation({
    mutationFn: ({ id, isActive }: { id: number; isActive: boolean }) =>
      importsApi.setRuleActive(id, isActive),
    onSuccess: () => void qc.invalidateQueries({ queryKey: importKeys.rules }),
    onError: (err) => notifications.show({ color: 'red', message: errorMessage(err) }),
  });
  if (!rules.data || rules.data.length === 0) return null;
  return (
    <Paper withBorder p="md" radius="md">
      <UnstyledButton onClick={() => setOpen((o) => !o)}>
        <Group gap={4}>
          {open ? <IconChevronDown size={16} /> : <IconChevronRight size={16} />}
          <Text fw={600}>Remembered payees ({rules.data.length})</Text>
        </Group>
      </UnstyledButton>
      <Collapse in={open}>
        <Text size="xs" c="dimmed" mt="xs">
          Created when you tick "Remember" during an import. Switch one off if it categorises
          wrongly.
        </Text>
        <Table.ScrollContainer minWidth={560} mt="sm">
          <Table fz="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Narration contains</Table.Th>
                <Table.Th>Category</Table.Th>
                <Table.Th>For</Table.Th>
                <Table.Th>Used</Table.Th>
                <Table.Th>Active</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rules.data.map((r) => (
                <Table.Tr key={r.id} opacity={r.isActive ? 1 : 0.5}>
                  <Table.Td>
                    <Text size="sm" ff="monospace">
                      {r.pattern}
                    </Text>
                    <Text size="xs" c="dimmed">
                      {r.direction === 'IN'
                        ? 'Money in'
                        : r.direction === 'OUT'
                          ? 'Money out'
                          : 'In or out'}
                    </Text>
                  </Table.Td>
                  <Table.Td>{r.category.name}</Table.Td>
                  <Table.Td>{r.scope === 'BUSINESS' ? 'Business' : 'Personal'}</Table.Td>
                  <Table.Td>{r.hitCount}×</Table.Td>
                  <Table.Td>
                    <Switch
                      size="xs"
                      checked={r.isActive}
                      onChange={(e) =>
                        toggle.mutate({ id: r.id, isActive: e.currentTarget.checked })
                      }
                      aria-label={`Rule ${r.pattern} active`}
                    />
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      </Collapse>
    </Paper>
  );
}
