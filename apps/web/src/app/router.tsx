import { createBrowserRouter } from 'react-router';
import { AppLayout } from './AppLayout';
import { NAV_ITEMS } from './navigation';
import { DashboardPage } from '../features/dashboard/pages/DashboardPage';
import { AuthGate } from '../features/auth/AuthGate';
import { LoginPage } from '../features/auth/pages/LoginPage';
import { SetupPage } from '../features/auth/pages/SetupPage';
import { TwoFactorPage } from '../features/auth/pages/TwoFactorPage';
import { SettingsPage } from '../features/settings/pages/SettingsPage';
import { AccountsPage } from '../features/accounts/pages/AccountsPage';
import { TransactionsPage } from '../features/transactions/pages/TransactionsPage';
import { CategoriesPage } from '../features/transactions/pages/CategoriesPage';
import { ImportsPage } from '../features/imports/pages/ImportsPage';
import { PlaceholderPage } from '../components/PlaceholderPage';
import { NotFoundPage } from '../components/NotFoundPage';
import { RouteError } from '../components/RouteError';

const BUILT_PAGES: Record<string, React.ReactNode> = {
  '/accounts': <AccountsPage />,
  '/transactions': <TransactionsPage />,
  '/categories': <CategoriesPage />,
  '/imports': <ImportsPage />,
  '/settings': <SettingsPage />,
};

export const router = createBrowserRouter([
  { path: '/setup', element: <SetupPage />, errorElement: <RouteError /> },
  { path: '/login', element: <LoginPage />, errorElement: <RouteError /> },
  { path: '/2fa', element: <TwoFactorPage />, errorElement: <RouteError /> },
  {
    path: '/',
    element: (
      <AuthGate>
        <AppLayout />
      </AuthGate>
    ),
    errorElement: <RouteError />,
    children: [
      {
        // Errors in a page render inside the layout, so the menu stays usable.
        errorElement: <RouteError />,
        children: [
          { index: true, element: <DashboardPage /> },
          ...NAV_ITEMS.filter((item) => item.path !== '/').map((item) => ({
            path: item.path.slice(1),
            element: BUILT_PAGES[item.path] ?? (
              <PlaceholderPage title={item.label} comingIn={item.comingIn} />
            ),
          })),
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
]);
