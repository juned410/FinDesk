import { createContext, useContext, useState, type ReactNode } from 'react';
import { VIEW_SCOPES, type ViewScope } from '@findesk/shared';

const STORAGE_KEY = 'findesk.viewScope';

function readStoredScope(): ViewScope {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    return VIEW_SCOPES.includes(v as ViewScope) ? (v as ViewScope) : 'COMBINED';
  } catch {
    return 'COMBINED';
  }
}

interface ScopeContextValue {
  scope: ViewScope;
  setScope: (scope: ViewScope) => void;
}

const ScopeContext = createContext<ScopeContextValue | null>(null);

/** The Personal / Business / Combined switch shared by every page. */
export function ScopeProvider({ children }: { children: ReactNode }) {
  const [scope, setScopeState] = useState<ViewScope>(readStoredScope);

  const setScope = (next: ViewScope) => {
    setScopeState(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // storage unavailable (private mode) - the switch still works for this session
    }
  };

  return <ScopeContext.Provider value={{ scope, setScope }}>{children}</ScopeContext.Provider>;
}

export function useScope(): ScopeContextValue {
  const ctx = useContext(ScopeContext);
  if (!ctx) throw new Error('useScope must be used inside ScopeProvider');
  return ctx;
}
