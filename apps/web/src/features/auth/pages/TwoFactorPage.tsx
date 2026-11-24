import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Anchor,
  Button,
  Center,
  Code,
  Group,
  Image,
  Loader,
  PinInput,
  Stack,
  Text,
} from '@mantine/core';
import { useMutation } from '@tanstack/react-query';
import { Navigate, useNavigate } from 'react-router';
import { authApi, errorMessage, useApplySession, useMe, type AuthView } from '../api';
import { FullPageLoader } from '../AuthGate';
import { AuthCard } from './AuthCard';

/** Second sign-in step: set up 2FA (first time) or enter the 6-digit code. */
export function TwoFactorPage() {
  const me = useMe();
  if (me.isPending) return <FullPageLoader />;
  if (!me.data) return <Navigate to="/login" replace />;
  if (me.data.state === 'AUTHENTICATED') return <Navigate to="/" replace />;
  return me.data.state === 'TOTP_SETUP_REQUIRED' ? <TotpSetup /> : <TotpVerify />;
}

function CodeForm({
  submit,
  pending,
  error,
  label,
}: {
  submit: (code: string) => void;
  pending: boolean;
  error: unknown;
  label: string;
}) {
  const [code, setCode] = useState('');
  // Clear the boxes after a wrong code so the next one can be typed straight away.
  useEffect(() => {
    if (error) setCode('');
  }, [error]);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (code.length === 6) submit(code);
      }}
    >
      <Stack gap="sm">
        {error ? (
          <Alert color="red" variant="light">
            {errorMessage(error)}
          </Alert>
        ) : null}
        <Center>
          <PinInput
            length={6}
            type="number"
            oneTimeCode
            autoFocus
            size="md"
            value={code}
            onChange={setCode}
            onComplete={submit}
            aria-label="6-digit code"
            disabled={pending}
          />
        </Center>
        <Button type="submit" loading={pending} disabled={code.length !== 6} fullWidth>
          {label}
        </Button>
      </Stack>
    </form>
  );
}

function useSignedIn() {
  const applySession = useApplySession();
  const navigate = useNavigate();
  return (view: AuthView) => {
    applySession(view);
    void navigate('/', { replace: true });
  };
}

function TotpVerify() {
  const signedIn = useSignedIn();
  const verify = useMutation({ mutationFn: authApi.verifyCode, onSuccess: signedIn });
  return (
    <AuthCard
      title="Enter your 6-digit code"
      subtitle="Open your authenticator app and type the code shown for FinDesk."
    >
      <CodeForm
        submit={(c) => verify.mutate(c)}
        pending={verify.isPending}
        error={verify.error}
        label="Sign in"
      />
      <BackToLogin />
    </AuthCard>
  );
}

function TotpSetup() {
  const signedIn = useSignedIn();
  const begin = useMutation({ mutationFn: authApi.beginTotpSetup });
  const enable = useMutation({ mutationFn: authApi.enableTotp, onSuccess: signedIn });
  const [showKey, setShowKey] = useState(false);

  // Create the secret once when the screen opens (StrictMode runs effects twice in development).
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    begin.mutate();
  }, [begin]);

  return (
    <AuthCard
      title="Set up two-factor sign-in"
      subtitle="Every sign-in will need a code from your phone, so a stolen password alone is not enough."
    >
      {begin.isPending && (
        <Center py="xl">
          <Loader />
        </Center>
      )}
      {begin.error && (
        <Alert color="red" variant="light">
          {errorMessage(begin.error)}
        </Alert>
      )}
      {begin.data && (
        <Stack gap="md">
          <Text size="sm">
            <b>1.</b> In Google Authenticator or Microsoft Authenticator, tap <b>+</b> and scan this
            code:
          </Text>
          <Center>
            <Image
              src={begin.data.qrDataUrl}
              alt="QR code for your authenticator app"
              w={200}
              h={200}
              radius="sm"
            />
          </Center>
          {showKey ? (
            <Stack gap={4}>
              <Text size="xs" c="dimmed">
                Can't scan? Enter this key in the app (time-based):
              </Text>
              <Code block style={{ wordBreak: 'break-all', letterSpacing: 1 }}>
                {begin.data.secret.match(/.{1,4}/g)?.join(' ')}
              </Code>
            </Stack>
          ) : (
            <Group justify="center">
              <Anchor component="button" type="button" size="xs" onClick={() => setShowKey(true)}>
                Can't scan the code?
              </Anchor>
            </Group>
          )}
          <Text size="sm">
            <b>2.</b> Type the 6-digit code the app shows:
          </Text>
          <CodeForm
            submit={(c) => enable.mutate(c)}
            pending={enable.isPending}
            error={enable.error}
            label="Turn on and continue"
          />
        </Stack>
      )}
      <BackToLogin />
    </AuthCard>
  );
}

function BackToLogin() {
  const applySession = useApplySession();
  const navigate = useNavigate();
  const logout = useMutation({
    mutationFn: authApi.logout,
    onSettled: () => {
      applySession(null);
      void navigate('/login', { replace: true });
    },
  });
  return (
    <Group justify="center">
      <Anchor component="button" type="button" size="sm" c="dimmed" onClick={() => logout.mutate()}>
        Cancel and sign out
      </Anchor>
    </Group>
  );
}
