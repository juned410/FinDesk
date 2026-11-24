import { useState, type FormEvent } from 'react';
import { Alert, Button, PasswordInput, Stack, TextInput } from '@mantine/core';
import { useMutation } from '@tanstack/react-query';
import { Navigate, useNavigate } from 'react-router';
import { authApi, errorMessage, useApplySession, useAuthStatus, useMe } from '../api';
import { FullPageLoader } from '../AuthGate';
import { AuthCard } from './AuthCard';

export function LoginPage() {
  const status = useAuthStatus();
  const me = useMe();
  const applySession = useApplySession();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const login = useMutation({
    mutationFn: authApi.login,
    onSuccess: (view) => {
      applySession(view);
      void navigate('/2fa', { replace: true });
    },
  });

  if (status.isPending || me.isPending) return <FullPageLoader />;
  if (status.data?.setupRequired) return <Navigate to="/setup" replace />;
  if (me.data?.state === 'AUTHENTICATED') return <Navigate to="/" replace />;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    login.mutate({ email, password });
  };

  return (
    <AuthCard title="Sign in">
      <form onSubmit={submit}>
        <Stack gap="sm">
          {login.error && (
            <Alert color="red" variant="light">
              {errorMessage(login.error)}
            </Alert>
          )}
          <TextInput
            label="Email"
            type="email"
            required
            autoFocus
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.currentTarget.value)}
          />
          <PasswordInput
            label="Password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.currentTarget.value)}
          />
          <Button type="submit" loading={login.isPending} fullWidth>
            Continue
          </Button>
        </Stack>
      </form>
    </AuthCard>
  );
}
