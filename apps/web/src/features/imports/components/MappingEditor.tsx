import { useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Group,
  ScrollArea,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
} from '@mantine/core';
import type { AmountMode, ColumnMapping, DateFormat } from '../api';

interface Props {
  sampleRows: string[][];
  initial: ColumnMapping | null;
  pending: boolean;
  onApply: (mapping: ColumnMapping) => void;
  onCancel?: () => void;
}

/** Lets the user say which row is the header and which column holds what. */
export function MappingEditor({ sampleRows, initial, pending, onApply, onCancel }: Props) {
  const [headerRow, setHeaderRow] = useState(
    String(initial?.headerRow ?? guessHeaderRow(sampleRows)),
  );
  const headers = useMemo(
    () => (sampleRows[Number(headerRow) - 1] ?? []).filter((h) => h.trim() !== ''),
    [sampleRows, headerRow],
  );
  const [m, setM] = useState<Omit<ColumnMapping, 'headerRow'>>({
    dateColumn: initial?.dateColumn ?? '',
    dateFormat: initial?.dateFormat ?? 'DD/MM/YYYY',
    descriptionColumn: initial?.descriptionColumn ?? '',
    amountMode: initial?.amountMode ?? 'DEBIT_CREDIT',
    debitColumn: initial?.debitColumn ?? null,
    creditColumn: initial?.creditColumn ?? null,
    amountColumn: initial?.amountColumn ?? null,
    typeColumn: initial?.typeColumn ?? null,
    balanceColumn: initial?.balanceColumn ?? null,
    referenceColumn: initial?.referenceColumn ?? null,
  });
  const set = (patch: Partial<typeof m>) => setM((prev) => ({ ...prev, ...patch }));
  const options = headers.map((h) => ({ value: h, label: h }));

  const missing: string[] = [];
  if (!m.dateColumn) missing.push('date');
  if (!m.descriptionColumn) missing.push('description');
  if (m.amountMode === 'DEBIT_CREDIT' && (!m.debitColumn || !m.creditColumn))
    missing.push('withdrawal and deposit');
  if (m.amountMode !== 'DEBIT_CREDIT' && !m.amountColumn) missing.push('amount');
  if (m.amountMode === 'AMOUNT_WITH_TYPE' && !m.typeColumn) missing.push('Dr/Cr');

  const colSelect = (label: string, key: keyof typeof m, required = false) => (
    <Select
      label={label}
      data={options}
      value={(m[key] as string | null) || null}
      onChange={(v) => set({ [key]: v ?? (required ? '' : null) } as Partial<typeof m>)}
      clearable={!required}
      required={required}
      searchable
    />
  );

  return (
    <Stack gap="md">
      <Alert variant="light" color="blue">
        Tell FinDesk where things are in this file. It remembers your choice for this account next
        time.
      </Alert>
      <div>
        <Text size="sm" fw={500} mb={4}>
          First rows of the file
        </Text>
        <ScrollArea type="auto" h={200}>
          <Table withTableBorder withColumnBorders fz="xs" striped>
            <Table.Tbody>
              {sampleRows.slice(0, 20).map((row, i) => (
                <Table.Tr
                  key={i}
                  bg={String(i + 1) === headerRow ? 'var(--mantine-color-teal-light)' : undefined}
                  style={{ cursor: 'pointer' }}
                  onClick={() => setHeaderRow(String(i + 1))}
                >
                  <Table.Td c="dimmed">{i + 1}</Table.Td>
                  {row.slice(0, 10).map((cell, j) => (
                    <Table.Td
                      key={j}
                      style={{
                        whiteSpace: 'nowrap',
                        maxWidth: 220,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {cell}
                    </Table.Td>
                  ))}
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </ScrollArea>
        <Text size="xs" c="dimmed" mt={4}>
          Click the row that holds the column names (now row {headerRow}).
        </Text>
      </div>

      <SimpleGrid cols={{ base: 1, sm: 3 }}>
        {colSelect('Date column', 'dateColumn', true)}
        <Select
          label="Date style"
          data={[
            { value: 'DD/MM/YYYY', label: 'Day first (31/03/2026)' },
            { value: 'MM/DD/YYYY', label: 'Month first (03/31/2026)' },
            { value: 'DD-MMM-YYYY', label: 'Month name (31-Mar-2026)' },
          ]}
          value={m.dateFormat}
          onChange={(v) => v && set({ dateFormat: v as DateFormat })}
          allowDeselect={false}
        />
        {colSelect('Description column', 'descriptionColumn', true)}
      </SimpleGrid>

      <div>
        <Text size="sm" fw={500} mb={4}>
          How amounts are shown
        </Text>
        <SegmentedControl
          fullWidth
          value={m.amountMode}
          onChange={(v) => set({ amountMode: v as AmountMode })}
          data={[
            { value: 'DEBIT_CREDIT', label: 'Withdrawal + Deposit columns' },
            { value: 'SIGNED', label: 'One column (− for out)' },
            { value: 'AMOUNT_WITH_TYPE', label: 'Amount + Dr/Cr column' },
          ]}
        />
      </div>
      <SimpleGrid cols={{ base: 1, sm: 3 }}>
        {m.amountMode === 'DEBIT_CREDIT' ? (
          <>
            {colSelect('Withdrawal (money out)', 'debitColumn', true)}
            {colSelect('Deposit (money in)', 'creditColumn', true)}
          </>
        ) : (
          <>
            {colSelect('Amount', 'amountColumn', true)}
            {m.amountMode === 'AMOUNT_WITH_TYPE' && colSelect('Dr/Cr', 'typeColumn', true)}
          </>
        )}
        {colSelect('Balance (optional)', 'balanceColumn')}
        {colSelect('Reference (optional)', 'referenceColumn')}
      </SimpleGrid>

      <Group justify="flex-end">
        {onCancel && (
          <Button variant="default" onClick={onCancel}>
            Back
          </Button>
        )}
        <Button
          loading={pending}
          disabled={missing.length > 0}
          onClick={() => onApply({ headerRow: Number(headerRow), ...m })}
        >
          {missing.length > 0
            ? `Choose ${missing.join(', ')}`
            : 'Read statement with these columns'}
        </Button>
      </Group>
    </Stack>
  );
}

function guessHeaderRow(rows: string[][]): number {
  // The first row with at least 4 filled cells is a reasonable starting guess.
  const i = rows.findIndex((r) => r.filter((c) => c.trim() !== '').length >= 4);
  return i >= 0 ? i + 1 : 1;
}
