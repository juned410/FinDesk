import {
  IconBuildingBank,
  IconChartPie,
  IconFileImport,
  IconLayoutDashboard,
  IconReceipt,
  IconReportMoney,
  IconSettings,
  IconTargetArrow,
  IconCash,
  type Icon,
} from '@tabler/icons-react';

export interface NavItem {
  label: string;
  path: string;
  icon: Icon;
  /** Shown on placeholder pages until the feature is built. */
  comingIn?: string;
}

export const NAV_ITEMS: NavItem[] = [
  { label: 'Dashboard', path: '/', icon: IconLayoutDashboard },
  { label: 'Accounts', path: '/accounts', icon: IconBuildingBank },
  { label: 'Transactions', path: '/transactions', icon: IconReceipt },
  { label: 'Bank imports', path: '/imports', icon: IconFileImport },
  { label: 'Loans', path: '/loans', icon: IconCash, comingIn: 'Phase 1 - step 8' },
  {
    label: 'Budgets & goals',
    path: '/planning',
    icon: IconTargetArrow,
    comingIn: 'Phase 1 - step 9',
  },
  { label: 'Reports', path: '/reports', icon: IconReportMoney, comingIn: 'Phase 1 - step 11' },
  { label: 'Categories', path: '/categories', icon: IconChartPie },
  { label: 'Settings', path: '/settings', icon: IconSettings },
];
