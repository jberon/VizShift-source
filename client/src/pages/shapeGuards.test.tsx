import { vi, describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { setupPageMocks } from './test-helpers';

/**
 * Data-shape crash regression guard.
 *
 * The shared `setupPageMocks` harness returns a truthy `data: []` (empty ARRAY)
 * for every non-loading query — the deliberate canary for pages that expect
 * OBJECT-shaped payloads and would crash after a naive `!data` guard. This
 * suite mounts the three previously-fragile pages under the DEFAULT mocks
 * (object-shaped queries receive `[]`) and asserts each renders its graceful
 * degraded/unavailable state instead of throwing.
 *
 * Unlike navCrawl.test.tsx (which forces these pages into LOADING first paint
 * via LOADING_QUERY_KEYS), this file exercises the *resolved-but-malformed*
 * path — the exact production failure the runtime shape guards protect against.
 */
setupPageMocks();

vi.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    experimentalTools: false,
    setExperimentalTools: vi.fn(),
    toggleExperimentalTools: vi.fn(),
  }),
  PreferencesProvider: ({ children }: any) => children,
}));

// Readiness (admin) gates its poller on the real-session admin hook; force
// admin=true here so the readiness query actually runs and receives the
// malformed `[]` payload this suite exists to exercise.
vi.mock('@/hooks/use-is-admin', () => ({
  useIsAdmin: () => true,
  useSessionAdminState: () => ({ isAdmin: true, isPending: false }),
}));

vi.mock('@/components/ui/card', () => {
  const c = ({ children }: any) => children;
  return { Card: c, CardContent: c, CardHeader: c, CardTitle: c, CardDescription: c, CardFooter: c };
});
vi.mock('@/components/ui/button', () => ({ Button: ({ children }: any) => children }));
vi.mock('@/components/ui/badge', () => ({ Badge: ({ children }: any) => children }));
vi.mock('@/components/ui/select', () => {
  const c = ({ children }: any) => children;
  return { Select: c, SelectContent: c, SelectItem: c, SelectTrigger: c, SelectValue: c };
});
vi.mock('@/components/ui/input', () => ({ Input: () => null }));
vi.mock('@/components/ui/textarea', () => ({ Textarea: () => null }));
vi.mock('@/components/ui/dialog', () => {
  const c = ({ children }: any) => children;
  return { Dialog: c, DialogContent: c, DialogHeader: c, DialogTitle: c, DialogTrigger: c, DialogDescription: c, DialogFooter: c };
});
vi.mock('@/components/ui/alert', () => {
  const c = ({ children }: any) => children;
  return { Alert: c, AlertDescription: c, AlertTitle: c };
});
vi.mock('@/components/ui/separator', () => ({ Separator: () => null }));
vi.mock('@/components/ui/switch', () => ({ Switch: () => null }));
vi.mock('@/components/ui/label', () => ({ Label: ({ children }: any) => children }));
vi.mock('@/components/ui/tooltip', () => {
  const c = ({ children }: any) => children;
  return { Tooltip: c, TooltipContent: c, TooltipProvider: c, TooltipTrigger: c };
});
vi.mock('@/components/ui/skeleton', () => ({
  Skeleton: () => createElement('div', { 'data-testid': 'skeleton' }),
}));
vi.mock('@/components/ui/toaster', () => ({ Toaster: () => null }));

import { render } from '@testing-library/react';
import WorkerHealth from './WorkerHealth';
import ReadinessAdmin from './admin/Readiness';
import PhiPolicyAdmin from './admin/PhiPolicy';

describe('data-shape crash guards (DEFAULT mocks — object queries receive [])', () => {
  it('WorkerHealth renders its unavailable state instead of crashing', () => {
    const { getByTestId } = render(<WorkerHealth />);
    expect(getByTestId('worker-health-unavailable')).toBeTruthy();
  });

  it('Readiness (admin) renders its could-not-load state instead of crashing', () => {
    const { getByTestId } = render(<ReadinessAdmin />);
    expect(getByTestId('readiness-unavailable')).toBeTruthy();
  });

  it('PhiPolicy (admin) renders its policy-unavailable state instead of crashing', () => {
    const { getByTestId } = render(<PhiPolicyAdmin />);
    expect(getByTestId('phi-policy-unavailable')).toBeTruthy();
  });
});
