import { describe, it, expect, vi } from 'vitest';

vi.mock('../db', () => {
  const mockReturning = vi.fn().mockResolvedValue([{ id: '1' }]);
  const mockLimit = vi.fn().mockResolvedValue([{ id: '1' }]);
  const mockWhere = vi.fn().mockReturnValue({ returning: mockReturning, orderBy: vi.fn().mockReturnValue({ limit: mockLimit }) });
  const mockOrderBy = vi.fn().mockResolvedValue([]);
  const mockFrom = vi.fn().mockReturnValue({ where: mockWhere, orderBy: mockOrderBy, groupBy: vi.fn().mockResolvedValue([]) });
  const mockValues = vi.fn().mockReturnValue({ returning: mockReturning });
  const mockSet = vi.fn().mockReturnValue({ where: mockWhere });

  return {
    db: {
      select: vi.fn().mockReturnValue({ from: mockFrom }),
      insert: vi.fn().mockReturnValue({ values: mockValues }),
      update: vi.fn().mockReturnValue({ set: mockSet }),
      delete: vi.fn().mockReturnValue({ where: vi.fn().mockResolvedValue([]) }),
    },
  };
});

describe('storage/index', () => {
  it('exports storage object with all IStorage methods', { timeout: 15000 }, async () => {
    const { storage } = await import('./index');

    const expectedMethods = [
      'getUser', 'getUsers', 'getUserByUsername', 'createUser',
      'getConversionJobs', 'getConversionJobsCount', 'getConversionJob', 'listObjectPathSubmitters', 'createConversionJob', 'updateConversionJob', 'deleteConversionJob', 'deleteConversionJobs',
      'completeConversionJobWithSuite',
      'getValidationSuiteSummary', 'getValidationSuiteAggregate', 'regenerateAutoValidationRules',
      'getAuditLogs', 'getAuditLogsCount', 'createAuditLog',
      'getDataMappings', 'createDataMapping', 'createDataMappings',
      'getDashboardStats',
      'getDataSources', 'getDataSource', 'createDataSource', 'updateDataSource', 'deleteDataSource',
      'getDependencies', 'getDependenciesByJob', 'getDependenciesBySource', 'createDependency', 'deleteDependency',
      'getExpressions', 'getExpressionsCount', 'getExpression', 'getExpressionsByJob', 'createExpression', 'updateExpression', 'deleteExpression',
      'getMigrationPhases', 'getMigrationPhase', 'createMigrationPhase', 'updateMigrationPhase', 'deleteMigrationPhase',
      'getPhaseAssignments', 'getPhaseAssignmentsByPhase', 'getPhaseAssignmentByJob', 'createPhaseAssignment', 'updatePhaseAssignment', 'deletePhaseAssignment',
      'getIntegrationConnections', 'getIntegrationConnection', 'getIntegrationConnectionByType', 'createIntegrationConnection', 'updateIntegrationConnection', 'deleteIntegrationConnection',
      'getQlikApps', 'createQlikApp', 'deleteQlikAppsByConnection',
      'getPowerbiWorkspaces', 'createPowerbiWorkspace', 'deletePowerbiWorkspacesByConnection',
      'getDeployments', 'getDeploymentsByJob', 'createDeployment', 'updateDeployment',
      'getValidationRules', 'getValidationRulesByJob', 'getValidationRule', 'createValidationRule', 'updateValidationRule', 'deleteValidationRule',
      'getValidationResults', 'createValidationResult',
      'getSectionAccessRules', 'getSectionAccessRulesByJob', 'getSectionAccessRule', 'createSectionAccessRule', 'updateSectionAccessRule', 'deleteSectionAccessRule',
      'getRlsMappings', 'getRlsMappingsByJob', 'getRlsMapping', 'createRlsMapping', 'updateRlsMapping', 'deleteRlsMapping',
      'getLoadScripts', 'getLoadScriptsByJob', 'getLoadScript', 'createLoadScript', 'updateLoadScript', 'deleteLoadScript',
      'getScriptTransformations', 'getScriptTransformation', 'createScriptTransformation', 'updateScriptTransformation',
      'getDataLineage', 'createDataLineage',
      'getVisualMappings', 'getVisualMapping', 'createVisualMapping', 'updateVisualMapping',
      'getThemeDefinitions', 'getThemeDefinition', 'createThemeDefinition', 'updateThemeDefinition',
      'getModelAnalysis', 'getModelAnalysisById', 'createModelAnalysis', 'updateModelAnalysis',
      'getOptimizationRecommendations', 'getOptimizationRecommendation', 'createOptimizationRecommendation', 'updateOptimizationRecommendation',
      'getRegressionTests', 'getRegressionTestsByJob', 'getRegressionTest', 'createRegressionTest', 'updateRegressionTest', 'deleteRegressionTest',
      'getTestRuns', 'createTestRun',
      'getTestSchedules', 'getTestSchedule', 'createTestSchedule', 'updateTestSchedule', 'deleteTestSchedule',
      'getMigrationMetrics', 'getLatestMigrationMetrics', 'createMigrationMetrics', 'calculateMigrationMetrics',
      'getRoiTracking', 'getRoiTrackingByJob', 'createRoiTracking', 'updateRoiTracking', 'deleteRoiTracking', 'getRoiSummary',
      'getAdoptionAnalytics', 'getAdoptionAnalyticsByJob', 'createAdoptionAnalytics', 'updateAdoptionAnalytics', 'deleteAdoptionAnalytics', 'getAdoptionSummary',
      'getComplianceCertifications', 'getComplianceCertification', 'createComplianceCertification', 'updateComplianceCertification', 'deleteComplianceCertification',
      'getRiskScores', 'getRiskScoreByJob', 'createRiskScore', 'updateRiskScore', 'deleteRiskScore', 'calculateRiskScore',
      'getCommunications', 'getCommunication', 'createCommunication', 'updateCommunication', 'deleteCommunication',
      'getChecklistItems', 'createChecklistItem', 'updateChecklistItem', 'deleteChecklistItem',
      'getTrainingSchedules', 'getTrainingSchedule', 'createTrainingSchedule', 'updateTrainingSchedule', 'deleteTrainingSchedule',
      'getNotificationPreferences', 'upsertNotificationPreferences',
      'getExportHistory', 'getExportHistoryById', 'createExportHistory', 'incrementExportDownloadCount',
      'getChatConversations', 'getChatConversation', 'createChatConversation', 'updateChatConversation', 'deleteChatConversation',
      'getChatMessages', 'createChatMessage', 'updateChatMessageFeedback',
      'getUserPreferences', 'upsertUserPreferences', 'updateCustomTerminology', 'addRecentPage',
      'getSmartAlerts', 'getSmartAlertByJobId', 'createSmartAlert', 'acknowledgeSmartAlert', 'resolveSmartAlert', 'dismissSmartAlert',
      'getChatWizards', 'getChatWizard', 'createChatWizard', 'updateChatWizard',
      'createSharedConversation', 'getSharedConversation', 'getSharedConversationById',
      'getSharedConversationsForConversation', 'deleteSharedConversation', 'incrementSharedConversationAccess',
    ];

    for (const method of expectedMethods) {
      expect(typeof (storage as any)[method]).toBe('function');
    }
  });

  it('storage object has no undefined methods', async () => {
    const { storage } = await import('./index');
    const keys = Object.keys(storage);
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) {
      expect((storage as any)[key]).toBeDefined();
    }
  });
});
