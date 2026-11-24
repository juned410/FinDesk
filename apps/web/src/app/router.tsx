import { createBrowserRouter } from 'react-router';
import { AppLayout } from './AppLayout';
import { NAV_ITEMS } from './navigation';
import { DashboardPage } from '../features/dashboard/pages/DashboardPage';
import { PlaceholderPage } from '../components/PlaceholderPage';
import { NotFoundPage } from '../components/NotFoundPage';

export const router = createBrowserRouter([
  {
    path: '/',
    element: <AppLayout />,
    children: [
      { index: true, element: <DashboardPage /> },
      ...NAV_ITEMS.filter((item) => item.path !== '/').map((item) => ({
        path: item.path.slice(1),
        element: <PlaceholderPage title={item.label} comingIn={item.comingIn} />,
      })),
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]);
