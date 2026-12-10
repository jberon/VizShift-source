import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, utimesSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

vi.mock('../middleware/auth', () => ({
  requireAuth: (req: Request, res: Response, next: NextFunction) => next(),
  requireRole: () => (req: Request, res: Response, next: NextFunction) => next(),
  requireMinRole: () => (req: Request, res: Response, next: NextFunction) => next(),
}));

vi.mock('../middleware/errorHandler', () => ({
  asyncHandler: (fn: Function) => fn,
}));

vi.mock('../db/provider', () => ({
  resolveDbProvider: vi.fn(() => 'sqlite'),
}));

vi.mock('../db/dataDir', () => ({
  resolveDataDir: vi.fn(() => '/tmp/does-not-matter'),
}));

// The retention setting persists via storage/app_settings; keep it out of
// these fs-focused unit tests.
vi.mock('../services/backupRetentionSettings', () => ({
  BACKUP_RETENTION_MIN_KEEP_LAST: 1,
  BACKUP_RETENTION_MAX_KEEP_LAST: 200,
  BACKUP_RETENTION_DEFAULT_KEEP_LAST: 10,
  loadBackupRetentionMeta: vi.fn(async () => ({
    configured: false,
    keepLast: 10,
    updatedAt: null,
    updatedBy: null,
  })),
  saveBackupRetention: vi.fn(async () => {}),
}));

// Task #330 — schedule + auto-status persist via storage/app_settings too.
vi.mock('../services/backupScheduleSettings', () => ({
  loadBackupScheduleMeta: vi.fn(async () => ({
    configured: false,
    enabled: false,
    updatedAt: null,
    updatedBy: null,
  })),
  saveBackupSchedule: vi.fn(async () => {}),
  loadAutoBackupStatus: vi.fn(async () => null),
  recordAutoBackupStatus: vi.fn(async () => {}),
}));

import { registerLocalBackupRoutes, listLocalBackups, pruneLocalBackups } from './localBackup';
import { loadBackupRetentionMeta, saveBackupRetention } from '../services/backupRetentionSettings';
import { saveBackupSchedule } from '../services/backupScheduleSettings';
import { resolveDbProvider } from '../db/provider';
import { resolveDataDir } from '../db/dataDir';

function createMockRes() {
  const res: any = {};
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res as Response;
}

function extractHandlers() {
  const routes: Record<string, Function> = {};
  const app: any = {};
  for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
    app[method] = vi.fn((...args: any[]) => {
      routes[`${method.toUpperCase()} ${args[0]}`] = args[args.length - 1];
    });
  }
  registerLocalBackupRoutes(app);
  return routes;
}

describe('listLocalBackups', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'vizshift-backups-'));
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('returns [] for a missing directory', () => {
    expect(listLocalBackups(join(root, 'nope'))).toEqual([]);
  });

  it('lists backup folders and legacy .db files, newest first', () => {
    // Older backup folder (with session secret)
    const older = join(root, 'vizshift-backup-20260101-000000');
    mkdirSync(older);
    writeFileSync(join(older, 'vizshift.db'), 'aaaa');
    writeFileSync(join(older, 'session-secret'), 's');
    utimesSync(join(older, 'vizshift.db'), new Date('2026-01-01T00:00:00Z'), new Date('2026-01-01T00:00:00Z'));

    // Newer legacy single-file backup (no bundled secret)
    const legacy = join(root, 'vizshift-backup-2026-02-01.db');
    writeFileSync(legacy, 'bbbbbbbb');
    utimesSync(legacy, new Date('2026-02-01T00:00:00Z'), new Date('2026-02-01T00:00:00Z'));

    // Ignored: a folder without vizshift.db and a random text file
    mkdirSync(join(root, 'random-folder'));
    writeFileSync(join(root, 'notes.txt'), 'x');

    const out = listLocalBackups(root);
    expect(out.map((b) => b.name)).toEqual([
      'vizshift-backup-2026-02-01.db',
      'vizshift-backup-20260101-000000',
    ]);
    expect(out[0]).toMatchObject({
      kind: 'file',
      sizeBytes: 8,
      includesSessionSecret: false,
    });
    expect(out[1]).toMatchObject({
      kind: 'directory',
      sizeBytes: 4,
      includesSessionSecret: true,
    });
    for (const b of out) {
      expect(b.restoreCommand).toContain('npm run db:restore -- "');
      expect(b.restoreCommand).toContain('--yes');
    }
  });
});

describe('pruneLocalBackups', () => {
  let root: string;

  function makeBackupDir(name: string, at: string) {
    const dir = join(root, name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'vizshift.db'), 'aaaa');
    utimesSync(join(dir, 'vizshift.db'), new Date(at), new Date(at));
  }

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'vizshift-prune-'));
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('is a no-op when the count is within the limit', () => {
    makeBackupDir('b1', '2026-01-01T00:00:00Z');
    makeBackupDir('b2', '2026-01-02T00:00:00Z');
    const out = pruneLocalBackups(root, 3);
    expect(out).toEqual({ pruned: [], errors: [] });
    expect(listLocalBackups(root)).toHaveLength(2);
  });

  it('removes only the oldest entries beyond keepLast', () => {
    makeBackupDir('b1', '2026-01-01T00:00:00Z');
    makeBackupDir('b2', '2026-01-02T00:00:00Z');
    makeBackupDir('b3', '2026-01-03T00:00:00Z');
    // Legacy file backup, oldest of all — with a sidecar secret.
    const legacy = join(root, 'old.db');
    writeFileSync(legacy, 'bbbb');
    writeFileSync(`${legacy}.session-secret`, 's');
    utimesSync(legacy, new Date('2025-12-01T00:00:00Z'), new Date('2025-12-01T00:00:00Z'));

    const out = pruneLocalBackups(root, 2);
    expect(out.errors).toEqual([]);
    expect(out.pruned.sort()).toEqual(['b1', 'old.db']);
    expect(listLocalBackups(root).map((b) => b.name)).toEqual(['b3', 'b2']);
    expect(existsSync(`${legacy}.session-secret`)).toBe(false);
  });

  it('never removes the protected (just-created) backup', () => {
    makeBackupDir('b1', '2026-01-01T00:00:00Z');
    makeBackupDir('b2', '2026-01-02T00:00:00Z');
    // Pretend b1 was just created despite its old mtime.
    const out = pruneLocalBackups(root, 1, 'b1');
    expect(out.pruned).toEqual([]);
    expect(listLocalBackups(root)).toHaveLength(2);
  });

  it('refuses to prune for a nonsensical keepLast', () => {
    makeBackupDir('b1', '2026-01-01T00:00:00Z');
    for (const bad of [0, -1, 1.5, NaN]) {
      expect(pruneLocalBackups(root, bad)).toEqual({ pruned: [], errors: [] });
    }
    expect(listLocalBackups(root)).toHaveLength(1);
  });

  it('ignores non-backup entries entirely', () => {
    makeBackupDir('b1', '2026-01-01T00:00:00Z');
    mkdirSync(join(root, 'random-folder'));
    writeFileSync(join(root, 'notes.txt'), 'x');
    const out = pruneLocalBackups(root, 1);
    expect(out.pruned).toEqual([]);
    expect(existsSync(join(root, 'notes.txt'))).toBe(true);
    expect(existsSync(join(root, 'random-folder'))).toBe(true);
  });
});

describe('local backup routes', () => {
  let handlers: Record<string, Function>;
  let dataDir: string;

  beforeEach(() => {
    vi.clearAllMocks();
    dataDir = mkdtempSync(join(tmpdir(), 'vizshift-data-'));
    vi.mocked(resolveDataDir).mockReturnValue(dataDir);
    vi.mocked(resolveDbProvider).mockReturnValue('sqlite');
    handlers = extractHandlers();
  });
  afterEach(() => {
    rmSync(dataDir, { recursive: true, force: true });
  });

  it('GET reports localMode:false (and no paths) on non-sqlite installs', async () => {
    vi.mocked(resolveDbProvider).mockReturnValue('mssql');
    const res = createMockRes();
    await handlers['GET /api/admin/local-backups']({} as Request, res);
    expect(res.json).toHaveBeenCalledWith({ localMode: false, backups: [] });
  });

  it('GET returns dirs and the (possibly empty) backup list on sqlite installs', async () => {
    const res = createMockRes();
    await handlers['GET /api/admin/local-backups']({} as Request, res);
    expect(res.json).toHaveBeenCalledWith({
      localMode: true,
      dataDir,
      backupsDir: join(dataDir, 'backups'),
      backups: [],
      retention: {
        configured: false,
        keepLast: 10,
        updatedAt: null,
        updatedBy: null,
      },
      schedule: {
        configured: false,
        enabled: false,
        updatedAt: null,
        updatedBy: null,
      },
      autoBackupStatus: null,
    });
  });

  it('PUT schedule rejects non-boolean payloads', async () => {
    for (const bad of [undefined, 'yes', 1, null]) {
      const res = createMockRes();
      await handlers['PUT /api/admin/local-backups/schedule'](
        { body: { enabled: bad } } as any,
        res,
      );
      expect(res.status).toHaveBeenCalledWith(400);
    }
    expect(saveBackupSchedule).not.toHaveBeenCalled();
  });

  it('PUT schedule saves the toggle with the acting username', async () => {
    const res = createMockRes();
    await handlers['PUT /api/admin/local-backups/schedule'](
      { body: { enabled: true }, user: { username: 'admin' } } as any,
      res,
    );
    expect(saveBackupSchedule).toHaveBeenCalledWith(true, 'admin');
    expect(vi.mocked(res.json).mock.calls[0][0].ok).toBe(true);
  });

  it('PUT schedule refuses on non-sqlite installs', async () => {
    vi.mocked(resolveDbProvider).mockReturnValue('mssql');
    const res = createMockRes();
    await handlers['PUT /api/admin/local-backups/schedule'](
      { body: { enabled: true } } as any,
      res,
    );
    expect(res.status).toHaveBeenCalledWith(409);
    expect(saveBackupSchedule).not.toHaveBeenCalled();
  });

  it('PUT retention refuses with 409 on non-sqlite installs', async () => {
    vi.mocked(resolveDbProvider).mockReturnValue('mssql');
    const res = createMockRes();
    await handlers['PUT /api/admin/local-backups/retention'](
      { body: { keepLast: 5 } } as any,
      res,
    );
    expect(res.status).toHaveBeenCalledWith(409);
    expect(saveBackupRetention).not.toHaveBeenCalled();
  });

  it('PUT retention rejects non-integer / out-of-range keepLast', async () => {
    for (const bad of [0, -1, 1.5, 201, '5', null, undefined]) {
      const res = createMockRes();
      await handlers['PUT /api/admin/local-backups/retention'](
        { body: { keepLast: bad } } as any,
        res,
      );
      expect(res.status).toHaveBeenCalledWith(400);
    }
    expect(saveBackupRetention).not.toHaveBeenCalled();
  });

  it('PUT retention saves a valid keepLast with the caller username', async () => {
    const res = createMockRes();
    await handlers['PUT /api/admin/local-backups/retention'](
      { body: { keepLast: 5 }, user: { username: 'admin' } } as any,
      res,
    );
    expect(saveBackupRetention).toHaveBeenCalledWith(5, 'admin');
    expect(vi.mocked(res.json).mock.calls[0][0].ok).toBe(true);
  });

  it('POST refuses with 409 on non-sqlite installs', async () => {
    vi.mocked(resolveDbProvider).mockReturnValue('mssql');
    const res = createMockRes();
    await handlers['POST /api/admin/local-backups']({} as Request, res);
    expect(res.status).toHaveBeenCalledWith(409);
  });

  it('DELETE refuses with 409 on non-sqlite installs', async () => {
    vi.mocked(resolveDbProvider).mockReturnValue('mssql');
    const res = createMockRes();
    await handlers['DELETE /api/admin/local-backups/:name']({ params: { name: 'x' } } as any, res);
    expect(res.status).toHaveBeenCalledWith(409);
  });

  it('DELETE rejects names containing path separators or ..', async () => {
    for (const bad of ['../evil', 'a/b', 'a\\b', '..', '']) {
      const res = createMockRes();
      await handlers['DELETE /api/admin/local-backups/:name']({ params: { name: bad } } as any, res);
      expect(res.status).toHaveBeenCalledWith(400);
    }
  });

  it('DELETE 404s for names not present in the listing', async () => {
    const res = createMockRes();
    await handlers['DELETE /api/admin/local-backups/:name']({ params: { name: 'nope' } } as any, res);
    expect(res.status).toHaveBeenCalledWith(404);
  });

  it('DELETE removes a backup folder that the listing returns', async () => {
    const backupsDir = join(dataDir, 'backups');
    const dir = join(backupsDir, 'vizshift-backup-20260101-000000');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'vizshift.db'), 'aaaa');
    writeFileSync(join(dir, 'session-secret'), 's');

    const res = createMockRes();
    await handlers['DELETE /api/admin/local-backups/:name'](
      { params: { name: 'vizshift-backup-20260101-000000' } } as any,
      res,
    );
    expect(res.json).toHaveBeenCalledWith({ deleted: 'vizshift-backup-20260101-000000' });
    expect(listLocalBackups(backupsDir)).toEqual([]);
  });

  it('DELETE removes a legacy .db file and its session-secret sidecar', async () => {
    const backupsDir = join(dataDir, 'backups');
    mkdirSync(backupsDir, { recursive: true });
    const legacy = join(backupsDir, 'vizshift-backup-2026-02-01.db');
    writeFileSync(legacy, 'bbbb');
    writeFileSync(`${legacy}.session-secret`, 's');

    const res = createMockRes();
    await handlers['DELETE /api/admin/local-backups/:name'](
      { params: { name: 'vizshift-backup-2026-02-01.db' } } as any,
      res,
    );
    expect(res.json).toHaveBeenCalledWith({ deleted: 'vizshift-backup-2026-02-01.db' });
    expect(listLocalBackups(backupsDir)).toEqual([]);
    const { existsSync } = await import('node:fs');
    expect(existsSync(`${legacy}.session-secret`)).toBe(false);
  });

  it('POST refuses with 409 when there is no durable database file', async () => {
    // resolveSqlitePath() honors SQLITE_DB_PATH; point it at a missing file.
    const prev = process.env.SQLITE_DB_PATH;
    process.env.SQLITE_DB_PATH = join(dataDir, 'missing.db');
    try {
      const res = createMockRes();
      await handlers['POST /api/admin/local-backups']({} as Request, res);
      expect(res.status).toHaveBeenCalledWith(409);
      expect(vi.mocked(res.json).mock.calls[0][0].error).toMatch(/No durable database/);
    } finally {
      if (prev === undefined) delete process.env.SQLITE_DB_PATH;
      else process.env.SQLITE_DB_PATH = prev;
    }
  });
});
