import { useState, type FormEvent } from 'react';
import {
  Alert,
  Badge,
  Button,
  Group,
  Paper,
  PasswordInput,
  PinInput,
  Stack,
  Table,
  Text,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { authApi, authKeys, errorMessage, useApplySession, useMe } from '../../auth/api';

const formatDateTime = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });

/** Rough device label from the user-agent string. */
function deviceLabel(ua: string | null): string {
  if (!ua) return 'Unknown device';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Chrome\//.test(ua)
      ? 'Chrome'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Safari\//.test(ua)
          ? 'Safari'
          : 'Browser';
  const os = /Android/.test(ua)
    ? 'Android'
    : /iPhone|iPad/.test(ua)
      ? 'iOS'
      : /Windows/.test(ua)
        ? 'Windows'
        : /Mac OS/.test(ua)
          ? 'macOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : '';
  return os ? `${browser} on ${os}` : browser;
}

export function SettingsPage() {
  const me = useMe();
  return (
    <Stack gap="lg" maw={900}>
      <Title order={2}>Settings</Title>
      <Paper withBorder p="lg" radius="md">
        <Text fw={600}>{me.data?.user.displayName}</Text>
        <Text c="dimmed" size="sm">
          {me.data?.user.email} · Two-factor sign-in is on
        </Text>
      </Paper>
      <SessionsCard />
      <ChangePasswordCard />
    </Stack>
  );
}

function SessionsCard() {
  const qc = useQueryClient();
  const applySession = useApplySession();
  const navigate = useNavigate();
  const sessions = useQuery({ queryKey: authKeys.sessions, queryFn: authApi.sessions });

  const revoke = useMutation({
    mutationFn: authApi.revokeSession,
    onSuccess: () => qc.invalidateQueries({ queryKey: authKeys.sessions }),
    onError: (err) => notifications.show({ color: 'red', message: errorMessage(err) }),
  });
  const logoutAll = useMutation({
    mutationFn: authApi.logoutAll,
    onSuccess: () => {
      applySession(null);
      void navigate('/login', { replace: true });
    },
    onError: (err) => notifications.show({ color: 'red', message: errorMessage(err) }),
  });

  return (
    <Paper withBorder p="lg" radius="md">
      <Group justify="space-between" mb="sm" wrap="wrap">
        <div>
          <Title order={4}>Signed-in devices</Title>
          <Text c="dimmed" size="sm">
            Sign out any device you don't recognise.
          </Text>
        </div>
        <Button
          variant="light"
          color="red"
          loading={logoutAll.isPending}
          onClick={() => {
            if (window.confirm('Sign out of FinDesk on every device, including this one?'))
              logoutAll.mutate();
          }}
        >
          Sign out everywhere
        </Button>
      </Group>
      {sessions.error && <Alert color="red">{errorMessage(sessions.error)}</Alert>}
      <Table.ScrollContainer minWidth={560}>
        <Table verticalSpacing="sm">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Device</Table.Th>
              <Table.Th>IP address</Table.Th>
              <Table.Th>Last active</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {sessions.data?.items.map((s) => (
              <Table.Tr key={s.id}>
                <Table.Td>
                  <Group gap="xs">
                    <Text size="sm">{deviceLabel(s.userAgent)}</Text>
                    {s.current && (
                      <Badge size="xs" variant="light">
                        This device
                      </Badge>
                    )}
                    {!s.verified && (
                      <Badge size="xs" color="yellow" variant="light">
                        Waiting for 2FA
                      </Badge>
                    )}
                  </Group>
                </Table.Td>
                <Table.Td>
                  <Text size="sm">{s.ip ?? '-'}</Text>
                </Table.Td>
                <Table.Td>
                  <Text size="sm">{formatDateTime(s.lastSeenAt)}</Text>
                </Table.Td>
                <Table.Td ta="right">
                  {!s.current && (
                    <Button
                      size="xs"
                      variant="subtle"
                      color="red"
                      loading={revoke.isPending && revoke.variables === s.id}
                      onClick={() => revoke.mutate(s.id)}
                    >
                      Sign out
                    </Button>
                  )}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
    </Paper>
  );
}

function ChangePasswordCard() {
  const qc = useQueryClient();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [code, setCode] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  const change = useMutation({
    mutationFn: authApi.changePassword,
    onSuccess: () => {
      setCurrentPassword('');
      setNewPassword('');
      setConfirm('');
      setCode('');
      void qc.invalidateQueries({ queryKey: authKeys.sessions });
      notifications.show({
        color: 'teal',
        message: 'Password changed. Other devices were signed out.',
      });
    },
    onError: () => setCode(''),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    if (newPassword.length < 12)
      return setLocalError('Use at least 12 characters for the new password.');
    if (newPassword !== confirm) return setLocalError('The new passwords do not match.');
    if (code.length !== 6)
      return setLocalError('Enter the 6-digit code from your authenticator app.');
    change.mutate({ currentPassword, newPassword, code });
  };

  const error = localError ?? (change.error ? errorMessage(change.error) : null);

  return (
    <Paper withBorder p="lg" radius="md">
      <Title order={4} mb="sm">
        Change password
      </Title>
      <form onSubmit={submit}>
        <Stack gap="sm" maw={420}>
          {error && (
            <Alert color="red" variant="light">
              {error}
            </Alert>
          )}
          <PasswordInput
            label="Current password"
            required
            autoComplete="current-password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.currentTarget.value)}
          />
          <PasswordInput
            label="New password"
            description="At least 12 characters"
            required
            autoComplete="new-password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.currentTarget.value)}
          />
          <PasswordInput
            label="Confirm new password"
            required
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.currentTarget.value)}
          />
          <div>
            <Text size="sm" fw={500} mb={4}>
              Code from your authenticator app
            </Text>
            <PinInput
              length={6}
              type="number"
              oneTimeCode
              value={code}
              onChange={setCode}
              aria-label="6-digit code"
            />
          </div>
          <Group>
            <Button type="submit" loading={change.isPending}>
              Change password
            </Button>
          </Group>
        </Stack>
      </form>
    </Paper>
  );
}
