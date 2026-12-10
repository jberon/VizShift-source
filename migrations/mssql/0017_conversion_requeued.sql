-- Task #64 — Auto re-run past conversions when a new registry mapping
-- covers them.
--
-- Adds two new audit-log actions:
--   * `conversion_requeued`           — emitted once per job that an
--     admin re-queues from the QVD registry "affected jobs" prompt.
--     Details payload: {triggerRegistryId, registryPattern, priority,
--     previousStatus, matchedQvds[]}.
--   * `conversion_requeue_evaluated`  — emitted once per registry
--     create/edit when the affected-jobs preview was computed (even
--     when zero matches found). Details payload: {triggerRegistryId,
--     registryPattern, candidateCount, requeued, capRemaining}.
--
-- No new tables — the per-admin/hour rate cap is computed on the fly
-- from `audit_logs` (`action='conversion_requeued'` + `username` +
-- `created_at >= DATEADD(hour, -1, SYSUTCDATETIME())`).

IF EXISTS (
  SELECT 1 FROM sys.check_constraints
  WHERE name = 'audit_logs_action_chk'
    AND parent_object_id = OBJECT_ID('audit_logs')
)
BEGIN
  ALTER TABLE [audit_logs] DROP CONSTRAINT [audit_logs_action_chk];
END
GO

ALTER TABLE [audit_logs]
  ADD CONSTRAINT [audit_logs_action_chk] CHECK ([action] IN
    ('file_uploaded','conversion_started','conversion_progress','conversion_completed',
     'conversion_failed','file_downloaded','file_deleted',
     'ai_credentials_updated','ai_credentials_cleared',
     'data_sources_discovered','validation_suite_generated','validation_suite_regenerated',
     'visuals_translated',
     'watcher_ingested','qvd_registry_changed','qvd_registry_validated',
     'qvd_registry_drift_detected',
     'ai_suggestion_proposed','ai_suggestion_accepted','ai_suggestion_rejected',
     'branding_theme_updated','branding_theme_cleared',
     'measure_naming_updated','measure_naming_cleared',
     'ad_domain_updated','ad_domain_cleared','section_access_translated',
     'pbix_postprocess_enqueued','pbix_postprocess_claimed',
     'pbix_postprocess_completed','pbix_postprocess_failed',
     'visual_baseline_uploaded','visual_baseline_cleared',
     'visual_fidelity_enqueued','visual_fidelity_claimed',
     'visual_fidelity_completed','visual_fidelity_failed',
     'visual_fidelity_threshold_updated',
     'conversion_requeued','conversion_requeue_evaluated'));
GO
