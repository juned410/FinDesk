import { memo } from 'react';
import { Badge, Checkbox, Group, NativeSelect, Stack, Table, Text, Tooltip } from '@mantine/core';
import { IconAlertCircle, IconCopy } from '@tabler/icons-react';
import { formatINR, type Scope } from '@findesk/shared';
import type { Account } from '../../accounts/api';
import type { Category } from '../../transactions/api';
import type { ImportRow, RowKind } from '../api';

export interface RowState {
  include: boolean;
  kind: RowKind;
  categoryId: number | null;
  scope: Scope;
  otherAccountId: number | null;
  remember: boolean;
}

const SOURCE_BADGE = {
  RULE: {
    label: 'Your rule',
    color: 'teal',
    tip: 'Categorised by a payee you asked FinDesk to remember',
  },
  HISTORY: { label: 'Learned', color: 'teal', tip: 'Same category you used for this payee before' },
  HINT: { label: 'Auto', color: 'gray', tip: 'Recognised from the merchant name' },
  FALLBACK: {
    label: 'Other (auto)',
    color: 'yellow',
    tip: 'Payee not recognised yet, so it went to "Other". Pick a better category if you like - FinDesk will remember it.',
  },
} as const;

function SourceBadge({ source }: { source: ImportRow['suggestion']['source'] }) {
  if (!source || source === 'TRANSFER') return null;
  const b = SOURCE_BADGE[source];
  return (
    <Tooltip label={b.tip} multiline w={260}>
      <Badge size="xs" color={b.color} variant={source === 'FALLBACK' ? 'light' : 'outline'}>
        {b.label}
      </Badge>
    </Tooltip>
  );
}

/** Still in the automatic "Other" category the importer fell back to (worth a glance). */
export const isAutoOther = (row: ImportRow, s: RowState | undefined) =>
  Boolean(
    s &&
    s.kind !== 'TRANSFER' &&
    row.suggestion.source === 'FALLBACK' &&
    s.categoryId === row.suggestion.categoryId,
  );

/** A row can be imported once it has a category (or, for a transfer, the other account). */
export const isComplete = (s: RowState) =>
  s.kind === 'TRANSFER' ? s.otherAccountId !== null : s.categoryId !== null;

const formatDate = (iso: string | null) =>
  iso
    ? new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: '2-digit',
      })
    : '-';

interface Props {
  rows: ImportRow[];
  state: Map<number, RowState>;
  onChange: (rowId: number, patch: Partial<RowState>) => void;
  categories: Category[];
  accounts: Account[];
  importAccountId: number;
}

export function ReviewTable({
  rows,
  state,
  onChange,
  categories,
  accounts,
  importAccountId,
}: Props) {
  return (
    <Table.ScrollContainer minWidth={980}>
      <Table verticalSpacing={6} fz="sm" stickyHeader>
        <Table.Thead>
          <Table.Tr>
            <Table.Th w={36} />
            <Table.Th w={90}>Date</Table.Th>
            <Table.Th>Narration</Table.Th>
            <Table.Th ta="right" w={120}>
              Amount
            </Table.Th>
            <Table.Th w={120}>Type</Table.Th>
            <Table.Th w={210}>Category / account</Table.Th>
            <Table.Th w={110}>For</Table.Th>
            <Table.Th w={90}>
              <Tooltip label="Save a rule so this payee is categorised automatically next time">
                <span>Remember</span>
              </Tooltip>
            </Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {rows.map((r) => (
            <ReviewRow
              key={r.id}
              row={r}
              s={state.get(r.id)}
              onChange={onChange}
              categories={categories}
              accounts={accounts}
              importAccountId={importAccountId}
            />
          ))}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  );
}

const ReviewRow = memo(function ReviewRow({
  row,
  s,
  onChange,
  categories,
  accounts,
  importAccountId,
}: {
  row: ImportRow;
  s: RowState | undefined;
  onChange: Props['onChange'];
  categories: Category[];
  accounts: Account[];
  importAccountId: number;
}) {
  const isError = row.status === 'ERROR';
  const done = row.status === 'IMPORTED' || row.status === 'SKIPPED';
  const editable = !isError && !done && s;
  const wantKind = row.direction === 'IN' ? 'INCOME' : 'EXPENSE';
  const catOptions = s
    ? categories
        .filter((c) => c.kind === wantKind && (c.scope === 'BOTH' || c.scope === s.scope))
        .map((c) => ({ value: String(c.id), label: c.name }))
    : [];
  const accountOptions = accounts
    .filter((a) => a.id !== importAccountId && a.isActive)
    .map((a) => ({ value: String(a.id), label: a.name }));
  const needsAttention = Boolean(s?.include && !isComplete(s));

  return (
    <Table.Tr
      opacity={!s?.include || isError ? 0.55 : 1}
      bg={needsAttention ? 'var(--mantine-color-yellow-light)' : undefined}
    >
      <Table.Td>
        <Checkbox
          aria-label="Import this row"
          checked={Boolean(s?.include)}
          disabled={!editable}
          onChange={(e) => onChange(row.id, { include: e.currentTarget.checked })}
        />
      </Table.Td>
      <Table.Td style={{ whiteSpace: 'nowrap' }}>{formatDate(row.txnDate)}</Table.Td>
      <Table.Td>
        <Stack gap={2}>
          <Text size="sm" lineClamp={2} title={row.description} style={{ wordBreak: 'break-word' }}>
            {row.description || '-'}
          </Text>
          <Group gap={6}>
            {row.status === 'DUPLICATE' && (
              <Tooltip
                label={
                  row.duplicateOf
                    ? `Looks like "${row.duplicateOf.description || row.duplicateOf.kind}" on ${row.duplicateOf.txnDate} (${formatINR(row.duplicateOf.amount)})`
                    : 'Already imported from an earlier statement'
                }
              >
                <Badge
                  size="xs"
                  color="orange"
                  variant="light"
                  leftSection={<IconCopy size={10} />}
                >
                  {row.duplicateOf ? 'Possible duplicate' : 'Already imported'}
                </Badge>
              </Tooltip>
            )}
            {isError && (
              <Badge
                size="xs"
                color="red"
                variant="light"
                leftSection={<IconAlertCircle size={10} />}
              >
                {row.error}
              </Badge>
            )}
            {row.status === 'IMPORTED' && (
              <Badge size="xs" color="teal" variant="light">
                Imported
              </Badge>
            )}
            {s && s.kind !== 'TRANSFER' && s.categoryId === row.suggestion.categoryId && (
              <SourceBadge source={row.suggestion.source} />
            )}
            {row.suggestion.paymentMode && (
              <Text size="xs" c="dimmed">
                {row.suggestion.paymentMode.replace('_', '-')}
              </Text>
            )}
          </Group>
        </Stack>
      </Table.Td>
      <Table.Td ta="right" style={{ whiteSpace: 'nowrap' }}>
        {row.amount && (
          <Text size="sm" fw={600} c={row.direction === 'IN' ? 'teal' : 'red'} className="amount">
            {row.direction === 'IN' ? '+' : '−'}
            {formatINR(row.amount)}
          </Text>
        )}
      </Table.Td>
      <Table.Td>
        {editable && (
          <NativeSelect
            size="xs"
            aria-label="Type"
            value={s.kind}
            onChange={(e) =>
              onChange(row.id, {
                kind: e.currentTarget.value as RowKind,
                categoryId: null,
                otherAccountId: null,
              })
            }
            data={[
              row.direction === 'IN'
                ? { value: 'INCOME', label: 'Income' }
                : { value: 'EXPENSE', label: 'Expense' },
              { value: 'TRANSFER', label: 'Transfer' },
            ]}
          />
        )}
      </Table.Td>
      <Table.Td>
        {editable &&
          (s.kind === 'TRANSFER' ? (
            <NativeSelect
              size="xs"
              aria-label={row.direction === 'IN' ? 'From account' : 'To account'}
              value={s.otherAccountId ? String(s.otherAccountId) : ''}
              onChange={(e) =>
                onChange(row.id, {
                  otherAccountId: e.currentTarget.value ? Number(e.currentTarget.value) : null,
                })
              }
              data={[
                { value: '', label: row.direction === 'IN' ? 'From account…' : 'To account…' },
                ...accountOptions,
              ]}
            />
          ) : (
            <NativeSelect
              size="xs"
              aria-label="Category"
              value={s.categoryId ? String(s.categoryId) : ''}
              onChange={(e) =>
                onChange(row.id, {
                  categoryId: e.currentTarget.value ? Number(e.currentTarget.value) : null,
                })
              }
              data={[{ value: '', label: 'Choose category…' }, ...catOptions]}
            />
          ))}
      </Table.Td>
      <Table.Td>
        {editable && s.kind !== 'TRANSFER' && (
          <NativeSelect
            size="xs"
            aria-label="Personal or business"
            value={s.scope}
            onChange={(e) => {
              const scope = e.currentTarget.value as Scope;
              // Drop a category that does not fit the new scope.
              const cat = categories.find((c) => c.id === s.categoryId);
              const keep = cat && (cat.scope === 'BOTH' || cat.scope === scope);
              onChange(row.id, { scope, categoryId: keep ? s.categoryId : null });
            }}
            data={[
              { value: 'PERSONAL', label: 'Personal' },
              { value: 'BUSINESS', label: 'Business' },
            ]}
          />
        )}
      </Table.Td>
      <Table.Td>
        {editable && s.kind !== 'TRANSFER' && (
          <Checkbox
            aria-label="Remember for this payee"
            checked={s.remember}
            onChange={(e) => onChange(row.id, { remember: e.currentTarget.checked })}
          />
        )}
      </Table.Td>
    </Table.Tr>
  );
});
