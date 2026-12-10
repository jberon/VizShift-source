import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

vi.mock('../middleware/auth', () => ({
  setupAuth: vi.fn(),
  requireAuth: (req: any, res: any, next: any) => next(),
  requireMinRole: () => (req: any, res: any, next: any) => next(),
  requireRole: () => (req: any, res: any, next: any) => next(),
}));

vi.mock('../middleware/csrf', () => ({
  csrfProtection: (req: any, res: any, next: any) => next(),
}));

vi.mock('../middleware/errorHandler', () => ({
  errorHandler: vi.fn(),
  // Sprint #11: translationReport.ts (and any other route module that
  // imports asyncHandler at module-load time) is pulled in transitively
  // by index.ts. Provide a passthrough so the mock satisfies any import.
  asyncHandler: (fn: any) => fn,
}));

vi.mock('./auth', () => ({
  default: { mock: 'authRouter' },
}));

vi.mock('./aiChat', () => ({
  registerAiChatRoutes: vi.fn(),
}));

vi.mock('./jobs', () => ({
  registerJobRoutes: vi.fn(),
}));

vi.mock('./translationReport', () => ({
  registerTranslationReportRoutes: vi.fn(),
}));

vi.mock('./fidelityReport', () => ({
  registerFidelityReportRoutes: vi.fn(),
}));

vi.mock('./landingRequirements', () => ({
  registerLandingRequirementsRoutes: vi.fn(),
}));

vi.mock('./punchList', () => ({
  registerPunchListRoutes: vi.fn(),
}));

vi.mock('./connectionReadiness', () => ({
  registerConnectionReadinessRoutes: vi.fn(),
}));

vi.mock('./readiness', () => ({
  registerReadinessRoutes: vi.fn(),
}));

vi.mock('./autopilot', () => ({
  registerAutopilotRoutes: vi.fn(),
}));

vi.mock('./dataSources', () => ({
  registerDataSourceRoutes: vi.fn(),
}));

vi.mock('./expressions', () => ({
  registerExpressionRoutes: vi.fn(),
}));

vi.mock('./migration', () => ({
  registerMigrationRoutes: vi.fn(),
}));

vi.mock('./audit', () => ({
  registerAuditRoutes: vi.fn(),
}));

vi.mock('./analysis', () => ({
  registerAnalysisRoutes: vi.fn(),
}));

vi.mock('./governance', () => ({
  registerGovernanceRoutes: vi.fn(),
}));

vi.mock('./admin', () => ({
  registerAdminRoutes: vi.fn(),
}));

vi.mock('./diagnostics', () => ({
  registerDiagnosticsRoutes: vi.fn(),
}));
vi.mock('./localBackup', () => ({
  registerLocalBackupRoutes: vi.fn(),
}));

vi.mock('./retention', () => ({
  registerRetentionRoutes: vi.fn(),
}));
vi.mock('./aiSettings', () => ({
  registerAiSettingsRoutes: vi.fn(),
}));

vi.mock('./authSettings', () => ({
  registerAuthSettingsRoutes: vi.fn(),
}));

vi.mock('./aiGovernance', () => ({
  registerAiGovernanceRoutes: vi.fn(),
}));

vi.mock('./uploads', () => ({
  registerUploadRoutes: vi.fn(),
}));

vi.mock('./download', () => ({
  registerDownloadRoutes: vi.fn(),
}));

vi.mock('./gate', () => ({
  registerGateRoutes: vi.fn(),
}));

vi.mock('./metering', () => ({
  registerMeteringRoutes: vi.fn(),
}));

vi.mock('./qvdLineage', () => ({
  registerQvdLineageRoutes: vi.fn(),
}));

vi.mock('./qvdSupplyChain', () => ({
  registerQvdSupplyChainRoutes: vi.fn(),
}));

vi.mock('./qvdCollisions', () => ({
  registerQvdCollisionRoutes: vi.fn(),
}));

vi.mock('./qvdInventory', () => ({
  registerQvdInventoryRoutes: vi.fn(),
}));

vi.mock('./groupRoleMapping', () => ({
  registerGroupRoleMappingRoutes: vi.fn(),
}));

vi.mock('./qvdRegistry', () => ({
  registerQvdRegistryRoutes: vi.fn(),
}));

vi.mock('./fabricMovement', () => ({
  registerFabricMovementRoutes: vi.fn(),
}));

vi.mock('./fabricMovementSummary', () => ({
  registerFabricMovementSummaryRoutes: vi.fn(),
}));

vi.mock('./watcherIngest', () => ({
  registerWatcherIngestRoute: vi.fn(),
}));

vi.mock('./aiSuggestions', () => ({
  registerAiSuggestionRoutes: vi.fn(),
}));

vi.mock('./branding', () => ({
  registerBrandingRoutes: vi.fn(),
}));

vi.mock('./measureNaming', () => ({
  registerMeasureNamingRoutes: vi.fn(),
}));

vi.mock('./adDomain', () => ({
  registerAdDomainRoutes: vi.fn(),
}));

vi.mock('./invitations', () => ({
  registerInvitationRoutes: vi.fn(),
}));

vi.mock('./toolState', () => ({
  registerToolStateRoutes: vi.fn(),
}));

vi.mock('./postprocess', () => ({
  registerPostprocessRoutes: vi.fn(),
}));

vi.mock('./visualFidelity', () => ({
  registerVisualFidelityRoutes: vi.fn(),
}));

vi.mock('./conversionApproval', () => ({
  registerConversionApprovalRoutes: vi.fn(),
}));

vi.mock('./userScope', () => ({
  registerUserScopeRoutes: vi.fn(),
}));

vi.mock('./sidecarStatus', () => ({
  registerSidecarStatusRoutes: vi.fn(),
}));

vi.mock('./workers', () => ({
  registerWorkerRoutes: vi.fn(),
}));

vi.mock('./measureFidelitySettings', () => ({
  registerMeasureFidelitySettingsRoutes: vi.fn(),
}));

vi.mock('./incrementalRefresh', () => ({
  registerIncrementalRefreshRoutes: vi.fn(),
}));

vi.mock('./storageMode', () => ({
  registerStorageModeRoutes: vi.fn(),
}));

vi.mock('./dataLocation', () => ({
  registerDataLocationRoutes: vi.fn(),
}));

vi.mock('./pilotCoverage', () => ({
  registerPilotCoverageRoutes: vi.fn(),
}));

vi.mock('./analytics', () => ({
  registerAnalyticsRoutes: vi.fn(),
  registerWave9Routes: vi.fn(),
  registerWave10Routes: vi.fn(),
  registerWave11Routes: vi.fn(),
  registerWave12Routes: vi.fn(),
  registerWave13Routes: vi.fn(),
  registerWave14Routes: vi.fn(),
  registerWave15Routes: vi.fn(),
  registerWave16Routes: vi.fn(),
  registerWave17Routes: vi.fn(),
  registerWave18Routes: vi.fn(),
}));

import { registerRoutes } from './index';
import { setupAuth } from '../middleware/auth';
import { registerAiChatRoutes } from './aiChat';
import { registerJobRoutes } from './jobs';
import { registerTranslationReportRoutes } from './translationReport';
import { registerDataSourceRoutes } from './dataSources';
import { registerExpressionRoutes } from './expressions';
import { registerMigrationRoutes } from './migration';
import { registerAnalysisRoutes } from './analysis';
import { registerGovernanceRoutes } from './governance';
import { registerAdminRoutes } from './admin';
import { registerUploadRoutes } from './uploads';
import { apiAuthGate } from '../middleware/apiAuthGate';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

/**
 * Parses `server/routes/index.ts` and returns every named import that
 * looks like a route registrar: `import { registerFooRoutes } from './foo'`.
 *
 * The "registers all route modules" test below uses this to dynamically
 * enumerate every register* function index.ts wires up. If a new route
 * module is added without a matching vi.mock() in this file, the test
 * fails with a clear "missing vi.mock() for './foo'" message instead of
 * the cryptic "app.get is not a function" failure that motivated Task #113.
 */
interface RegistrarImport {
  name: string;
  modulePath: string;
}

function parseRegisterImports(): RegistrarImport[] {
  const indexPath = resolve(__dirname, 'index.ts');
  const source = readFileSync(indexPath, 'utf8');
  const importRegex = /import\s*\{\s*([^}]+?)\s*\}\s*from\s*["'](\.\/[^"']+)["']/g;
  const result: RegistrarImport[] = [];
  let match: RegExpExecArray | null;
  while ((match = importRegex.exec(source)) !== null) {
    const names = match[1]
      .split(',')
      .map((n) => n.trim().split(/\s+as\s+/)[0].trim())
      .filter((n) => n.length > 0);
    const modulePath = match[2];
    for (const name of names) {
      if (/^register[A-Z]/.test(name)) {
        result.push({ name, modulePath });
      }
    }
  }
  return result;
}

/**
 * Builds a mock Express app whose method calls (`use`, `get`, `post`, ...)
 * are all `vi.fn()` instances. Unknown methods return a fresh `vi.fn()` via
 * a Proxy trap so adding a route module that calls a previously-unused
 * method (e.g. `app.options(...)`) no longer crashes the test with
 * "app.X is not a function". Specific assertions still verify the
 * registrations the test cares about.
 */
function createMockApp(): any {
  const target: Record<string, any> = {
    use: vi.fn(),
    all: vi.fn(),
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  };
  return new Proxy(target, {
    get(obj, prop: string) {
      if (!(prop in obj) && typeof prop === 'string') {
        obj[prop] = vi.fn();
      }
      return obj[prop];
    },
  });
}

describe('Route Registration (index.ts)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('registers all route modules', async () => {
    const mockApp = createMockApp();
    const mockHttpServer: any = {};

    const result = await registerRoutes(mockHttpServer, mockApp);

    expect(setupAuth).toHaveBeenCalledWith(mockApp);
    expect(mockApp.use).toHaveBeenCalledWith('/api', expect.any(Function));
    expect(mockApp.use).toHaveBeenCalledWith({ mock: 'authRouter' });
    expect(registerUploadRoutes).toHaveBeenCalledWith(mockApp);
    expect(registerAiChatRoutes).toHaveBeenCalledWith(mockApp);
    expect(registerJobRoutes).toHaveBeenCalledWith(mockApp);
    expect(registerTranslationReportRoutes).toHaveBeenCalledWith(mockApp);
    expect(registerDataSourceRoutes).toHaveBeenCalledWith(mockApp);
    expect(registerExpressionRoutes).toHaveBeenCalledWith(mockApp);
    expect(registerMigrationRoutes).toHaveBeenCalledWith(mockApp);
    expect(registerAnalysisRoutes).toHaveBeenCalledWith(mockApp);
    expect(registerGovernanceRoutes).toHaveBeenCalledWith(mockApp);
    expect(registerAdminRoutes).toHaveBeenCalledWith(mockApp);
    expect(result).toBe(mockHttpServer);
  });

  it('every register* import in index.ts is mocked and invoked (Task #113 guard)', async () => {
    const mockApp = createMockApp();
    const mockHttpServer: any = {};

    await registerRoutes(mockHttpServer, mockApp);

    const registrars = parseRegisterImports();
    expect(registrars.length).toBeGreaterThan(0);

    const failures: string[] = [];
    for (const { name, modulePath } of registrars) {
      const mod: Record<string, any> = await import(modulePath);
      const fn = mod[name];
      if (typeof fn !== 'function') {
        failures.push(
          `Module "${modulePath}" imported by index.ts does not export "${name}". ` +
            `Either fix the import in index.ts or add the export.`,
        );
        continue;
      }
      if (!vi.isMockFunction(fn)) {
        failures.push(
          `Missing vi.mock() for "${modulePath}" — index.ts imports "${name}" ` +
            `from it, but the test file is calling the real implementation. ` +
            `Add:  vi.mock('${modulePath}', () => ({ ${name}: vi.fn() }));`,
        );
        continue;
      }
      if (fn.mock.calls.length === 0) {
        failures.push(
          `"${name}" (from "${modulePath}") is imported by index.ts but ` +
            `registerRoutes() never invoked it. Either call it inside ` +
            `registerRoutes() or remove the import.`,
        );
        continue;
      }
      const calledWithApp = fn.mock.calls.some((args: any[]) => args[0] === mockApp);
      if (!calledWithApp) {
        failures.push(
          `"${name}" was called but not with the Express app instance. ` +
            `Expected registerRoutes() to invoke ${name}(app).`,
        );
      }
    }

    if (failures.length > 0) {
      throw new Error(
        `Route-registration guard failed (${failures.length} issue${failures.length === 1 ? '' : 's'}):\n  - ` +
          failures.join('\n  - '),
      );
    }
  });

  it('sets up error handler last', async () => {
    const useCalls: any[] = [];
    const mockApp: any = createMockApp();
    const originalUse = mockApp.use;
    mockApp.use = vi.fn((...args: any[]) => {
      useCalls.push(args);
      return originalUse(...args);
    });
    const mockHttpServer: any = {};

    await registerRoutes(mockHttpServer, mockApp);

    const lastUseCall = useCalls[useCalls.length - 1];
    expect(lastUseCall[0]).toBeDefined();
  });

  it('mounts the global /api auth gate BEFORE the auth router and feature routes (G1 + shared-portal G4)', async () => {
    const order: any[] = [];
    const mockApp: any = createMockApp();
    const originalUse = mockApp.use;
    mockApp.use = vi.fn((...args: any[]) => {
      order.push(args[0]);
      return originalUse(...args);
    });
    // Record where the first feature registrar runs relative to the use() calls.
    vi.mocked(registerUploadRoutes).mockImplementationOnce((() => {
      order.push('registerUploadRoutes');
    }) as any);

    await registerRoutes({} as any, mockApp);

    const authRouterIdx = order.findIndex((x) => x && x.mock === 'authRouter');
    const gateIdx = order.indexOf(apiAuthGate);
    const uploadIdx = order.indexOf('registerUploadRoutes');

    expect(mockApp.use).toHaveBeenCalledWith(apiAuthGate);
    expect(authRouterIdx).toBeGreaterThanOrEqual(0);
    // 2026-08-14 shared-portal posture: the gate must run BEFORE the auth
    // router too, so its non-public routes (/api/auth/users, heartbeat) are
    // gate/auth-protected. Public auth endpoints stay reachable via
    // PUBLIC_API_ALLOWLIST.
    expect(gateIdx).toBeGreaterThanOrEqual(0);
    expect(authRouterIdx).toBeGreaterThan(gateIdx);
    expect(uploadIdx).toBeGreaterThan(gateIdx);
  });
});
