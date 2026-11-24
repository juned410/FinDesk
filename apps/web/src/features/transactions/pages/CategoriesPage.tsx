import { useState, type FormEvent } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Group,
  Menu,
  Modal,
  Paper,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconDots, IconLock, IconPlus } from '@tabler/icons-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { CategoryKind, CategoryScope } from '@findesk/shared';
import { errorMessage } from '../../auth/api';
import { categoryApi, categoryKeys, useCategories, type Category } from '../api';

const SCOPE_BADGE: Record<CategoryScope, { label: string; color: string }> = {
  PERSONAL: { label: 'Personal', color: 'blue' },
  BUSINESS: { label: 'Business', color: 'grape' },
  BOTH: { label: 'Both', color: 'gray' },
};

export function CategoriesPage() {
  const qc = useQueryClient();
  const [showArchived, setShowArchived] = useState(false);
  const categories = useCategories(showArchived);
  const [dialog, setDialog] = useState<
    { mode: 'new'; kind: CategoryKind } | { mode: 'rename'; cat: Category } | null
  >(null);
  const [name, setName] = useState('');
  const [scope, setScope] = useState<CategoryScope>('PERSONAL');

  const refresh = () => void qc.invalidateQueries({ queryKey: categoryKeys.all });

  const save = useMutation({
    mutationFn: () =>
      dialog?.mode === 'rename'
        ? categoryApi.update(dialog.cat.id, { name })
        : categoryApi.create({
            name,
            kind: dialog?.mode === 'new' ? dialog.kind : 'EXPENSE',
            scope,
          }),
    onSuccess: () => {
      refresh();
      setDialog(null);
    },
  });
  const archive = useMutation({
    mutationFn: (c: Category) => categoryApi.update(c.id, { isActive: !c.isActive }),
    onSuccess: refresh,
    onError: (err) => notifications.show({ color: 'red', message: errorMessage(err) }),
  });

  const open = (d: NonNullable<typeof dialog>) => {
    save.reset();
    setName(d.mode === 'rename' ? d.cat.name : '');
    setScope(d.mode === 'rename' ? d.cat.scope : 'PERSONAL');
    setDialog(d);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };

  const column = (kind: CategoryKind, title: string) => (
    <Paper withBorder p="md" radius="md">
      <Group justify="space-between" mb="sm">
        <Title order={4}>{title}</Title>
        <Button
          size="xs"
          variant="light"
          leftSection={<IconPlus size={14} />}
          onClick={() => open({ mode: 'new', kind })}
        >
          Add
        </Button>
      </Group>
      <Stack gap={4}>
        {(categories.data ?? [])
          .filter((c) => c.kind === kind)
          .map((c) => (
            <Group
              key={c.id}
              justify="space-between"
              wrap="nowrap"
              py={4}
              opacity={c.isActive ? 1 : 0.5}
            >
              <Group gap="xs" wrap="nowrap">
                <Text size="sm">{c.name}</Text>
                {c.isSystem && (
                  <IconLock
                    size={12}
                    color="var(--mantine-color-dimmed)"
                    aria-label="Used by FinDesk"
                  />
                )}
              </Group>
              <Group gap="xs" wrap="nowrap">
                <Badge size="xs" variant="light" color={SCOPE_BADGE[c.scope].color}>
                  {SCOPE_BADGE[c.scope].label}
                </Badge>
                {!c.isActive && (
                  <Badge size="xs" variant="outline" color="gray">
                    Archived
                  </Badge>
                )}
                <Menu position="bottom-end" withinPortal>
                  <Menu.Target>
                    <ActionIcon
                      size="sm"
                      variant="subtle"
                      color="gray"
                      aria-label={`Actions for ${c.name}`}
                    >
                      <IconDots size={14} />
                    </ActionIcon>
                  </Menu.Target>
                  <Menu.Dropdown>
                    <Menu.Item onClick={() => open({ mode: 'rename', cat: c })}>Rename</Menu.Item>
                    {!c.isSystem && (
                      <Menu.Item
                        color={c.isActive ? 'red' : undefined}
                        onClick={() => archive.mutate(c)}
                      >
                        {c.isActive ? 'Archive' : 'Restore'}
                      </Menu.Item>
                    )}
                  </Menu.Dropdown>
                </Menu>
              </Group>
            </Group>
          ))}
      </Stack>
    </Paper>
  );

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="flex-end">
        <div>
          <Title order={2}>Categories</Title>
          <Text c="dimmed" size="sm">
            "Both" categories can be used for personal and business spending. Locked ones are used
            by FinDesk itself.
          </Text>
        </div>
        <Switch
          label="Show archived"
          checked={showArchived}
          onChange={(e) => setShowArchived(e.currentTarget.checked)}
        />
      </Group>
      {categories.error && <Alert color="red">{errorMessage(categories.error)}</Alert>}
      <SimpleGrid cols={{ base: 1, md: 2 }}>
        {column('EXPENSE', 'Expenses')}
        {column('INCOME', 'Income')}
      </SimpleGrid>

      <Modal
        opened={dialog !== null}
        onClose={() => setDialog(null)}
        title={
          dialog?.mode === 'rename'
            ? 'Rename category'
            : `New ${dialog?.kind === 'INCOME' ? 'income' : 'expense'} category`
        }
      >
        <form onSubmit={submit}>
          <Stack gap="sm">
            {save.error && (
              <Alert color="red" variant="light">
                {errorMessage(save.error)}
              </Alert>
            )}
            <TextInput
              label="Name"
              required
              value={name}
              onChange={(e) => setName(e.currentTarget.value)}
              data-autofocus
            />
            {dialog?.mode === 'new' && (
              <div>
                <Text size="sm" fw={500} mb={4}>
                  Used for
                </Text>
                <SegmentedControl
                  fullWidth
                  value={scope}
                  onChange={(v) => setScope(v as CategoryScope)}
                  data={[
                    { label: 'Personal', value: 'PERSONAL' },
                    { label: 'Business', value: 'BUSINESS' },
                    { label: 'Both', value: 'BOTH' },
                  ]}
                />
              </div>
            )}
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setDialog(null)}>
                Cancel
              </Button>
              <Button type="submit" loading={save.isPending}>
                Save
              </Button>
            </Group>
          </Stack>
        </form>
      </Modal>
    </Stack>
  );
}
