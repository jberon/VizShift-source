import { vi } from 'vitest';
import { createElement } from 'react';

// Shared page-suite mocks. Every vi.mock registration lives at MODULE TOP
// LEVEL: Vitest hoists vi.mock to the top of this module anyway, but keeping
// them nested inside setupPageMocks() made every importing suite print a
// "not at the top level … will become an error in a future version" warning
// per mock under Vitest 4 — thirteen lines of noise per file, due to become
// a hard suite-wide load failure on the next major upgrade (Task #552).
// Importing this module therefore ALWAYS installs the mocks (it always did,
// via hoisting); call setupPageMocks() to configure the per-suite knobs.

// Module-scope, `mock`-prefixed so it may be safely referenced inside a
// vi.mock factory. Populated per-call by setupPageMocks; the useQuery mock
// returns a stable *loading* result for any queryKey listed here. Pages whose
// first paint destructures object-shaped query data (e.g. `data.checks`) crash
// against the default empty-array stub, but render their real loading skeleton
// when told the query is in-flight. Empty by default -> zero behavior change.
let mockLoadingQueryKeys = new Set<string>();

export function setupPageMocks(opts: { loadingQueryKeys?: string[] } = {}) {
  mockLoadingQueryKeys = new Set(opts.loadingQueryKeys ?? []);
}

vi.mock('wouter', () => ({
  useLocation: () => ['/', vi.fn()],
  useRoute: () => [false, {}],
  useSearch: () => '',
  Link: ({ children, ...props }: any) => {
    const { href, to, ...rest } = props;
    return createElement('a', { ...rest, href: href || to || '#' }, children);
  },
  useParams: () => ({}),
}));

vi.mock('@tanstack/react-query', () => {
  // Stable references are REQUIRED: returning a fresh result object/array on
  // every call makes any page with useEffect(..., [queryData]) that calls
  // setState re-render forever (infinite loop -> act() flushes it as a hang).
  const stableData: any[] = [];
  const stableQuery = { data: stableData, isLoading: false, isError: false, error: null, refetch: vi.fn() };
  const stableMutation = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false, isError: false, isSuccess: false, reset: vi.fn() };
  const stableClient = { invalidateQueries: vi.fn(), setQueryData: vi.fn(), getQueryData: vi.fn() };
  // Stable per-key loading results (same infinite-loop concern as above).
  const loadingCache = new Map<string, any>();
  const loadingFor = (key: string) => {
    let q = loadingCache.get(key);
    if (!q) {
      q = { data: undefined, isLoading: true, isError: false, error: null, refetch: vi.fn() };
      loadingCache.set(key, q);
    }
    return q;
  };
  return {
    useQuery: (options?: any) => {
      const key = options && Array.isArray(options.queryKey) ? String(options.queryKey[0]) : '';
      return mockLoadingQueryKeys.has(key) ? loadingFor(key) : stableQuery;
    },
    useMutation: () => stableMutation,
    useQueryClient: () => stableClient,
    QueryClient: vi.fn().mockImplementation(() => stableClient),
    QueryClientProvider: ({ children }: any) => children,
  };
});

vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: any) => children,
  LineChart: ({ children }: any) => children,
  BarChart: ({ children }: any) => children,
  PieChart: ({ children }: any) => children,
  AreaChart: ({ children }: any) => children,
  RadarChart: ({ children }: any) => children,
  ComposedChart: ({ children }: any) => children,
  ScatterChart: ({ children }: any) => children,
  Line: () => null,
  Bar: () => null,
  Pie: () => null,
  Area: () => null,
  Radar: () => null,
  Scatter: () => null,
  XAxis: () => null,
  YAxis: () => null,
  CartesianGrid: () => null,
  Tooltip: () => null,
  Legend: () => null,
  Cell: () => null,
  RadialBar: () => null,
  PolarGrid: () => null,
  PolarAngleAxis: () => null,
  PolarRadiusAxis: () => null,
  ReferenceLine: () => null,
  Treemap: () => null,
  Funnel: () => null,
  FunnelChart: () => null,
  LabelList: () => null,
}));

vi.mock('react-dropzone', () => ({
  useDropzone: () => ({
    getRootProps: () => ({}),
    getInputProps: () => ({}),
    isDragActive: false,
    acceptedFiles: [],
  }),
}));

vi.mock('react-markdown', () => ({
  default: ({ children }: any) => children,
}));

vi.mock('framer-motion', () => ({
  motion: new Proxy({}, {
    get: () => ({ children, ...props }: any) =>
      createElement('div', { className: props.className }, children),
  }),
  AnimatePresence: ({ children }: any) => children,
  useAnimation: () => ({ start: vi.fn() }),
  useInView: () => false,
}));

vi.mock('@/components/ui/sidebar', () => ({
  SidebarProvider: ({ children }: any) => children,
  Sidebar: ({ children }: any) => children,
  SidebarContent: ({ children }: any) => children,
  SidebarGroup: ({ children }: any) => children,
  SidebarGroupLabel: ({ children }: any) => children,
  SidebarGroupContent: ({ children }: any) => children,
  SidebarMenu: ({ children }: any) => children,
  SidebarMenuItem: ({ children }: any) => children,
  SidebarMenuButton: ({ children }: any) => children,
  SidebarTrigger: () => null,
  SidebarHeader: ({ children }: any) => children,
  SidebarFooter: ({ children }: any) => children,
  SidebarMenuSub: ({ children }: any) => children,
  SidebarMenuSubItem: ({ children }: any) => children,
  SidebarMenuSubButton: ({ children }: any) => children,
  useSidebar: () => ({ open: true, setOpen: vi.fn() }),
}));

vi.mock('@/contexts/DemoModeContext', () => ({
  useDemoMode: () => ({
    isDemoMode: false,
    toggleDemoMode: vi.fn(),
    isLocked: false,
    refresh: vi.fn().mockResolvedValue(undefined),
  }),
  DemoModeProvider: ({ children }: any) => children,
}));

vi.mock('@/contexts/FavoritesContext', () => ({
  useFavorites: () => ({ favorites: [], addFavorite: vi.fn(), removeFavorite: vi.fn(), isFavorite: () => false }),
  FavoritesProvider: ({ children }: any) => children,
}));

vi.mock('@/contexts/MostUsedContext', () => ({
  useMostUsed: () => ({ pages: [], trackPage: vi.fn(), getMostUsed: () => [] }),
  MostUsedProvider: ({ children }: any) => children,
}));

vi.mock('@/contexts/UserRoleContext', () => ({
  useUserRole: () => ({
    role: 'admin',
    isAdmin: true,
    isAuthenticated: true,
    isPending: false,
    isError: false,
    canEdit: true,
    canDelete: true,
    canManageUsers: true,
    canViewExecutive: true,
    canExport: true,
  }),
  UserRoleProvider: ({ children }: any) => children,
}));

vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

vi.mock('@/components/PageHeader', () => {
  const PageHeader = ({ title }: any) => createElement('div', null, title || '');
  return { PageHeader, default: PageHeader };
});

vi.mock('@/components/Breadcrumbs', () => ({
  default: () => null,
}));

vi.mock('@/components/FavoriteButton', () => ({
  default: () => null,
  FavoriteButton: () => null,
}));

vi.mock('@/components/ExportButtons', () => ({
  default: () => null,
  ExportButtons: () => null,
}));

vi.mock('@/components/HelpTooltip', () => ({
  default: () => null,
  HelpTooltip: () => null,
}));

vi.mock('@/lib/queryClient', () => ({
  apiRequest: vi.fn().mockResolvedValue({}),
  queryClient: { invalidateQueries: vi.fn() },
  getQueryFn: () => vi.fn().mockResolvedValue([]),
  pollingInterval: () => false,
}));
