import type { ReactNode } from 'react';
import { Center, Loader } from '@mantine/core';
import { Navigate, useLocation } from 'react-router';
import { useAuthStatus, useMe } from './api';

export const FullPageLoader = () => (
  <Center h="100vh">
    <Loader />
  </Center>
);

/**
 * Sends the browser to the right place for its auth state:
 * first run → /setup, signed out → /login, password done but no 2FA yet → /2fa.
 */
export function AuthGate({ children }: { children: ReactNode }) {
  const status = useAuthStatus();
  const me = useMe();
  const location = useLocation();

  if (status.isPending || me.isPending) return <FullPageLoader />;
  if (status.data?.setupRequired) return <Navigate to="/setup" replace />;
  if (!me.data) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (me.data.state !== 'AUTHENTICATED') return <Navigate to="/2fa" replace />;
  return <>{children}</>;
}
