import { Button, Center, Code, Group, Paper, Stack, Text, Title } from '@mantine/core';
import { IconAlertTriangle } from '@tabler/icons-react';
import { isRouteErrorResponse, useRouteError } from 'react-router';

/** Shown instead of a blank/developer error page when a screen crashes. */
export function RouteError() {
  const error = useRouteError();
  const message = isRouteErrorResponse(error)
    ? `${error.status} ${error.statusText}`
    : error instanceof Error
      ? error.message
      : 'Unknown error';

  return (
    <Center mih="60vh" p="md">
      <Paper withBorder p="xl" radius="md" maw={520} w="100%">
        <Stack gap="sm">
          <Group gap="xs">
            <IconAlertTriangle color="var(--mantine-color-red-6)" />
            <Title order={4}>Something went wrong on this screen</Title>
          </Group>
          <Text size="sm" c="dimmed">
            This is a problem showing the screen; it does not change data that was already saved.
            Reload the page to continue. If it keeps happening, copy the message below and report
            it.
          </Text>
          <Code block>{message}</Code>
          <Group>
            <Button onClick={() => window.location.reload()}>Reload page</Button>
            <Button variant="default" onClick={() => window.location.assign('/')}>
              Go to dashboard
            </Button>
          </Group>
        </Stack>
      </Paper>
    </Center>
  );
}
