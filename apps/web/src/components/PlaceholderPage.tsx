import { Paper, Stack, Text, Title } from '@mantine/core';
import { IconTools } from '@tabler/icons-react';

export function PlaceholderPage({ title, comingIn }: { title: string; comingIn?: string }) {
  return (
    <Stack gap="md">
      <Title order={2}>{title}</Title>
      <Paper withBorder p="xl" radius="md">
        <Stack align="center" gap="xs">
          <IconTools size={36} stroke={1.4} color="var(--mantine-color-dimmed)" />
          <Text fw={600}>Not built yet</Text>
          {comingIn && (
            <Text c="dimmed" size="sm">
              Coming in {comingIn}.
            </Text>
          )}
        </Stack>
      </Paper>
    </Stack>
  );
}
