import { describe, it, expect, beforeEach, vi } from 'vitest';

// Kysely-shaped mock (was Drizzle-shaped before the SQL Server re-platform).
// `recommendationService` now calls `db.insertInto(...).values(...).execute()`
// and `db.updateTable(...).set(...).where(...).execute()`.
vi.mock('../db', () => ({
  db: {
    insertInto: vi.fn().mockReturnValue({
      values: vi.fn().mockReturnValue({
        execute: vi.fn().mockResolvedValue(undefined),
      }),
    }),
    updateTable: vi.fn().mockReturnValue({
      set: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          execute: vi.fn().mockResolvedValue(undefined),
        }),
      }),
    }),
  },
}));

vi.mock('@shared/schema', () => ({
  aiRecommendations: {
    id: 'id',
  },
  migrationProjects: {},
  conversionJobs: {},
  users: {},
}));

// Note: the legacy `vi.mock('drizzle-orm', ...)` block was removed when the
// persistence layer was re-platformed from Postgres+Drizzle to SQL Server +
// Kysely. `recommendationService` itself no longer imports drizzle-orm, so
// the mock is unnecessary; leaving it would cause vitest to fail resolving
// a non-existent dependency.

vi.mock('../index', () => ({
  log: vi.fn(),
}));

import {
  RecommendationService,
  RecommendationContext,
  RecommendationResult,
  recommendationService,
} from './recommendationService';

describe('RecommendationService', () => {
  let service: RecommendationService;

  beforeEach(() => {
    service = new RecommendationService();
    vi.clearAllMocks();
  });

  describe('constructor and singleton', () => {
    it('creates instance successfully', () => {
      expect(service).toBeInstanceOf(RecommendationService);
    });

    it('exported singleton exists', () => {
      expect(recommendationService).toBeInstanceOf(RecommendationService);
    });
  });

  describe('getRecommendations()', () => {
    it('returns recommendations for discovery stage', async () => {
      const recs = await service.getRecommendations({ currentStage: 'discovery' });
      expect(recs.length).toBeGreaterThan(0);
      expect(recs.some(r => r.id.startsWith('disc-'))).toBe(true);
    });

    it('returns recommendations for assessment stage', async () => {
      const recs = await service.getRecommendations({ currentStage: 'assessment' });
      expect(recs.length).toBeGreaterThan(0);
      expect(recs.some(r => r.id.startsWith('assess-'))).toBe(true);
    });

    it('returns recommendations for planning stage', async () => {
      const recs = await service.getRecommendations({ currentStage: 'planning' });
      expect(recs.length).toBeGreaterThan(0);
      expect(recs.some(r => r.id.startsWith('plan-'))).toBe(true);
    });

    it('returns recommendations for conversion stage', async () => {
      const recs = await service.getRecommendations({ currentStage: 'conversion' });
      expect(recs.length).toBeGreaterThan(0);
      expect(recs.some(r => r.id.startsWith('conv-'))).toBe(true);
    });

    it('returns recommendations for validation stage', async () => {
      const recs = await service.getRecommendations({ currentStage: 'validation' });
      expect(recs.length).toBeGreaterThan(0);
      expect(recs.some(r => r.id.startsWith('val-'))).toBe(true);
    });

    it('returns recommendations for deployment stage', async () => {
      const recs = await service.getRecommendations({ currentStage: 'deployment' });
      expect(recs.length).toBeGreaterThan(0);
      expect(recs.some(r => r.id.startsWith('dep-'))).toBe(true);
    });

    it('returns recommendations for adoption stage', async () => {
      const recs = await service.getRecommendations({ currentStage: 'adoption' });
      expect(recs.length).toBeGreaterThan(0);
      expect(recs.some(r => r.id.startsWith('adopt-'))).toBe(true);
    });

    it('defaults to discovery when no stage provided', async () => {
      const recs = await service.getRecommendations({});
      expect(recs.some(r => r.id.startsWith('disc-'))).toBe(true);
    });

    it('defaults to discovery for unknown stage', async () => {
      const recs = await service.getRecommendations({ currentStage: 'nonexistent_stage' });
      expect(recs.some(r => r.id.startsWith('disc-'))).toBe(true);
    });

    it('adds validation recommendation when recentActions includes conversion', async () => {
      const recs = await service.getRecommendations({
        currentStage: 'conversion',
        recentActions: ['conversion'],
      });
      expect(recs.some(r => r.id === 'context-val')).toBe(true);
    });

    it('does not add validation recommendation when recentActions does not include conversion', async () => {
      const recs = await service.getRecommendations({
        currentStage: 'conversion',
        recentActions: ['upload'],
      });
      expect(recs.some(r => r.id === 'context-val')).toBe(false);
    });

    it('returns recommendations sorted by priority (high first)', async () => {
      const recs = await service.getRecommendations({ currentStage: 'discovery' });
      const priorityOrder: Record<string, number> = { high: 0, medium: 1, low: 2 };
      for (let i = 1; i < recs.length; i++) {
        expect(priorityOrder[recs[i - 1].priority]).toBeLessThanOrEqual(
          priorityOrder[recs[i].priority]
        );
      }
    });

    it('each recommendation has required fields', async () => {
      const recs = await service.getRecommendations({ currentStage: 'discovery' });
      recs.forEach(rec => {
        expect(rec.id).toBeDefined();
        expect(rec.type).toBeDefined();
        expect(['next_step', 'tool_suggestion', 'optimization', 'risk_mitigation', 'best_practice', 'pattern_match']).toContain(rec.type);
        expect(rec.priority).toBeDefined();
        expect(['high', 'medium', 'low']).toContain(rec.priority);
        expect(typeof rec.title).toBe('string');
        expect(typeof rec.description).toBe('string');
        expect(typeof rec.confidenceScore).toBe('number');
      });
    });
  });

  describe('saveRecommendation()', () => {
    it('calls db.insert with correct values', async () => {
      const { db } = await import('../db');
      const recommendation: RecommendationResult = {
        id: 'test-1',
        type: 'next_step',
        priority: 'high',
        title: 'Test Recommendation',
        description: 'Test description',
        actionUrl: '/test',
        actionLabel: 'Test',
        toolName: 'TestTool',
        confidenceScore: 90,
      };
      const context: RecommendationContext = {
        projectId: 'proj-1',
        userId: 'user-1',
        jobId: 'job-1',
      };
      await service.saveRecommendation(recommendation, context);
      expect(db.insertInto).toHaveBeenCalled();
    });

    it('handles save errors gracefully', async () => {
      const { db } = await import('../db');
      (db.insertInto as any).mockReturnValueOnce({
        values: vi.fn().mockReturnValue({
          execute: vi.fn().mockRejectedValueOnce(new Error('DB error')),
        }),
      });
      const recommendation: RecommendationResult = {
        id: 'test-1',
        type: 'next_step',
        priority: 'high',
        title: 'Test',
        description: 'Test',
        confidenceScore: 90,
      };
      await expect(service.saveRecommendation(recommendation, {})).resolves.not.toThrow();
    });
  });

  describe('dismissRecommendation()', () => {
    it('calls db.update', async () => {
      const { db } = await import('../db');
      await service.dismissRecommendation('rec-123');
      expect(db.updateTable).toHaveBeenCalled();
    });
  });

  describe('acceptRecommendation()', () => {
    it('calls db.update', async () => {
      const { db } = await import('../db');
      await service.acceptRecommendation('rec-456');
      expect(db.updateTable).toHaveBeenCalled();
    });
  });
});
