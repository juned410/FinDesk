import { Button, Stack, Text, Title } from '@mantine/core';
import { Link } from 'react-router';

export function NotFoundPage() {
  return (
    <Stack align="flex-start" gap="sm">
      <Title order={2}>Page not found</Title>
      <Text c="dimmed">This page does not exist.</Text>
      <Button component={Link} to="/" variant="light">
        Back to dashboard
      </Button>
    </Stack>
  );
}
