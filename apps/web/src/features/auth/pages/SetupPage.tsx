import { useState, type FormEvent } from 'react';
import { Alert, Button, List, PasswordInput, Stack, TextInput } from '@mantine/core';
import { useMutation } from '@tanstack/react-query';
import { Navigate, useNavigate } from 'react-router';
import { authApi, errorMessage, useApplySession, useAuthStatus } from '../api';
import { FullPageLoader } from '../AuthGate';
import { AuthCard } from './AuthCard';

export function SetupPage() {
  const status = useAuthStatus();
  const applySession = useApplySession();
  const navigate = useNavigate();
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  const setup = useMutation({
    mutationFn: authApi.setup,
    onSuccess: (view) => {
      applySession(view);
      void navigate('/2fa', { replace: true });
    },
  });

  if (status.isPending) return <FullPageLoader />;
  if (status.data && !status.data.setupRequired) return <Navigate to="/login" replace />;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    if (password.length < 12) return setLocalError('Use at least 12 characters for the password.');
    if (password !== confirm) return setLocalError('The two passwords do not match.');
    setup.mutate({ displayName, email, password });
  };

  const error = localError ?? (setup.error ? errorMessage(setup.error) : null);

  return (
    <AuthCard
      title="Welcome to FinDesk"
      subtitle="Create the owner account. This screen appears only once, on first run."
    >
      <form onSubmit={submit}>
        <Stack gap="sm">
          {error && (
            <Alert color="red" variant="light">
              {error}
            </Alert>
          )}
          <TextInput
            label="Your name"
            required
            autoComplete="name"
            value={displayName}
            onChange={(e) => setDisplayName(e.currentTarget.value)}
          />
          <TextInput
            label="Email"
            type="email"
            required
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.currentTarget.value)}
          />
          <PasswordInput
            label="Password"
            description="At least 12 characters. A short sentence is easy to remember and hard to guess."
            required
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.currentTarget.value)}
          />
          <PasswordInput
            label="Confirm password"
            required
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.currentTarget.value)}
          />
          <Alert variant="light" color="teal" title="Next: two-factor sign-in">
            <List size="sm" spacing={2}>
              <List.Item>
                Install an authenticator app on your phone (Google or Microsoft Authenticator).
              </List.Item>
              <List.Item>You will scan a QR code on the next screen.</List.Item>
            </List>
          </Alert>
          <Button type="submit" loading={setup.isPending} fullWidth>
            Create account
          </Button>
        </Stack>
      </form>
    </AuthCard>
  );
}
