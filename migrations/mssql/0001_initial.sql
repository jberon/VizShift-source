-- =====================================================================
-- QlikShift — Initial MSSQL schema (SQL Server 2016+)
-- =====================================================================
-- Generated as part of the Postgres -> SQL Server re-platforming
-- (see .local/tasks/sqlserver-port.md). Mirrors shared/schema.ts table
-- structure with the following type translations:
--
--   varchar PK with gen_random_uuid()  -> UNIQUEIDENTIFIER DEFAULT NEWID()
--   varchar FK                         -> UNIQUEIDENTIFIER
--   text                               -> NVARCHAR(MAX)
--   integer                            -> INT
--   timestamp                          -> DATETIME2(3) DEFAULT SYSUTCDATETIME()
--   timestamp(withTimezone:true)       -> DATETIMEOFFSET(3) DEFAULT SYSDATETIMEOFFSET()
--   jsonb                              -> NVARCHAR(MAX) + optional CHECK (ISJSON(col)=1)
--   text[].array()                     -> NVARCHAR(MAX) JSON array (helpers in storage layer)
--   pgEnum                             -> NVARCHAR(40) + CHECK constraint
--   serial                             -> INT IDENTITY(1,1)
--
-- MSSQL refuses multiple cascade paths that converge on the same child.
-- Where two FKs from the same logical root would both cascade to a child
-- (e.g. validation_results -> validation_rules -> conversion_jobs AND
-- validation_results -> conversion_jobs), the secondary FK is demoted to
-- ON DELETE NO ACTION; the storage layer cleans those rows up explicitly
-- inside the same transaction. Each demotion is annotated inline.
-- =====================================================================
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

-- ---------------------------------------------------------------------
-- Sessions table for connect-mssql-v2 (default schema).
-- ---------------------------------------------------------------------
CREATE TABLE [sessions] (
  [sid]     NVARCHAR(255) NOT NULL PRIMARY KEY,
  [session] NVARCHAR(MAX) NOT NULL,
  [expires] DATETIME      NOT NULL
);
CREATE INDEX [sessions_expires_idx] ON [sessions]([expires]);
GO

-- ---------------------------------------------------------------------
-- Identity / RBAC
-- ---------------------------------------------------------------------
CREATE TABLE [users] (
  [id]         UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [username]   NVARCHAR(255)    NOT NULL UNIQUE,
  [password]   NVARCHAR(MAX)    NOT NULL,
  [role]       NVARCHAR(20)     NOT NULL DEFAULT 'viewer'
               CONSTRAINT [users_role_chk] CHECK ([role] IN ('admin','analyst','viewer')),
  [email]      NVARCHAR(255)    NULL,
  [department] NVARCHAR(255)    NULL,
  [created_at] DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

CREATE TABLE [notification_preferences] (
  [id]                        UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [user_id]                   UNIQUEIDENTIFIER NULL,
  [email_enabled]             NVARCHAR(10)     NOT NULL DEFAULT 'true',
  [email_address]             NVARCHAR(255)    NULL,
  [notify_on_complete]        NVARCHAR(10)     NOT NULL DEFAULT 'true',
  [notify_on_failed]          NVARCHAR(10)     NOT NULL DEFAULT 'true',
  [notify_on_risk_alert]      NVARCHAR(10)     NOT NULL DEFAULT 'true',
  [notify_on_certification]   NVARCHAR(10)     NOT NULL DEFAULT 'true',
  [slack_webhook]             NVARCHAR(MAX)    NULL,
  [slack_enabled]             NVARCHAR(10)     NOT NULL DEFAULT 'false',
  [created_at]                DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  [updated_at]                DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

-- ---------------------------------------------------------------------
-- Conversion job pipeline
-- ---------------------------------------------------------------------
CREATE TABLE [scheduled_conversions] (
  [id]                UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [name]              NVARCHAR(MAX)    NOT NULL,
  [source_file_name]  NVARCHAR(MAX)    NOT NULL,
  [source_file_size]  INT              NOT NULL,
  [source_file_path]  NVARCHAR(MAX)    NOT NULL,
  [priority]          NVARCHAR(20)     NOT NULL DEFAULT 'normal'
                      CONSTRAINT [scheduled_conversions_priority_chk] CHECK ([priority] IN ('critical','high','normal','low')),
  [department]        NVARCHAR(255)    NULL,
  [submitted_by]      NVARCHAR(255)    NULL,
  [scheduled_for]     DATETIME2(3)     NOT NULL,
  [status]            NVARCHAR(40)     NOT NULL DEFAULT 'scheduled',
  [created_at]        DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

CREATE TABLE [conversion_jobs] (
  [id]                UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [name]              NVARCHAR(MAX)    NOT NULL,
  [status]            NVARCHAR(20)     NOT NULL DEFAULT 'pending'
                      CONSTRAINT [conversion_jobs_status_chk] CHECK ([status] IN
                        ('pending','claimed','parsing','converting','generating','completed','failed')),
  [priority]          NVARCHAR(20)     NOT NULL DEFAULT 'normal'
                      CONSTRAINT [conversion_jobs_priority_chk] CHECK ([priority] IN ('critical','high','normal','low')),
  [progress]          INT              NOT NULL DEFAULT 0,
  [source_file_name]  NVARCHAR(MAX)    NOT NULL,
  [source_file_size]  INT              NOT NULL,
  [source_file_type]  NVARCHAR(10)     NOT NULL
                      CONSTRAINT [conversion_jobs_file_type_chk] CHECK ([source_file_type] IN ('qvd','qvw','qvf')),
  [source_file_path]  NVARCHAR(MAX)    NOT NULL,
  [output_file_name]  NVARCHAR(MAX)    NULL,
  [output_file_path]  NVARCHAR(MAX)    NULL,
  [record_count]      INT              NULL,
  [field_count]       INT              NULL,
  [error_message]     NVARCHAR(MAX)    NULL,
  [conversion_report] NVARCHAR(MAX)    NULL CHECK ([conversion_report] IS NULL OR ISJSON([conversion_report])=1),
  [department]        NVARCHAR(255)    NULL,
  [submitted_by]      NVARCHAR(255)    NULL,
  [tags]              NVARCHAR(MAX)    NULL CHECK ([tags] IS NULL OR ISJSON([tags])=1),
  [category]          NVARCHAR(255)    NULL,
  [worker_id]         NVARCHAR(255)    NULL,
  [claimed_at]        DATETIME2(3)     NULL,
  [attempt_count]     INT              NOT NULL DEFAULT 0,
  [available_at]      DATETIME2(3)     NULL,
  [terminal_reason]   NVARCHAR(20)     NULL
                      CONSTRAINT [conversion_jobs_terminal_reason_chk] CHECK
                        ([terminal_reason] IS NULL OR [terminal_reason] IN ('error','crashed','exhausted','cancelled')),
  [created_at]        DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  [updated_at]        DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  [completed_at]      DATETIME2(3)     NULL
);
CREATE INDEX [conversion_jobs_created_at_idx]      ON [conversion_jobs]([created_at] DESC);
CREATE INDEX [conversion_jobs_status_idx]          ON [conversion_jobs]([status]);
CREATE INDEX [conversion_jobs_priority_created_idx] ON [conversion_jobs]([priority], [created_at] DESC);
CREATE INDEX [conversion_jobs_claimed_at_idx]      ON [conversion_jobs]([claimed_at]);
CREATE INDEX [conversion_jobs_available_at_idx]    ON [conversion_jobs]([available_at]);
GO

-- ---------------------------------------------------------------------
-- Audit log (tamper-evident hash chain)
-- ---------------------------------------------------------------------
CREATE TABLE [audit_logs] (
  [id]         UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [job_id]     UNIQUEIDENTIFIER NULL,
  [action]     NVARCHAR(40)     NOT NULL
               CONSTRAINT [audit_logs_action_chk] CHECK ([action] IN
                 ('file_uploaded','conversion_started','conversion_progress','conversion_completed',
                  'conversion_failed','file_downloaded','file_deleted',
                  'ai_credentials_updated','ai_credentials_cleared',
                  'data_sources_discovered','validation_suite_generated','validation_suite_regenerated',
                  'visuals_translated')),
  [details]    NVARCHAR(MAX)    NULL CHECK ([details] IS NULL OR ISJSON([details])=1),
  [ip_address] NVARCHAR(64)     NULL,
  [user_agent] NVARCHAR(MAX)    NULL,
  [user_id]    UNIQUEIDENTIFIER NULL,
  [username]   NVARCHAR(255)    NULL,
  [prev_hash]  NVARCHAR(128)    NULL,
  [row_hash]   NVARCHAR(128)    NOT NULL DEFAULT '',
  [created_at] DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [audit_logs_job_fk] FOREIGN KEY ([job_id]) REFERENCES [conversion_jobs]([id]) ON DELETE CASCADE
);
CREATE INDEX [audit_logs_created_at_idx] ON [audit_logs]([created_at] DESC);
CREATE INDEX [audit_logs_job_id_idx]     ON [audit_logs]([job_id]);
CREATE INDEX [audit_logs_user_id_idx]    ON [audit_logs]([user_id]);
GO

CREATE TABLE [data_mappings] (
  [id]             UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [job_id]         UNIQUEIDENTIFIER NOT NULL,
  [source_field]   NVARCHAR(MAX)    NOT NULL,
  [source_type]    NVARCHAR(MAX)    NOT NULL,
  [target_field]   NVARCHAR(MAX)    NOT NULL,
  [target_type]    NVARCHAR(MAX)    NOT NULL,
  [transformation] NVARCHAR(MAX)    NULL,
  [warning]        NVARCHAR(MAX)    NULL,
  CONSTRAINT [data_mappings_job_fk] FOREIGN KEY ([job_id]) REFERENCES [conversion_jobs]([id]) ON DELETE CASCADE
);
GO

-- ---------------------------------------------------------------------
-- Data sources / dependencies
-- ---------------------------------------------------------------------
CREATE TABLE [data_sources] (
  [id]                 UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [name]               NVARCHAR(MAX)    NOT NULL,
  [type]               NVARCHAR(40)     NOT NULL
                       CONSTRAINT [data_sources_type_chk] CHECK ([type] IN
                         ('sql_server','oracle','postgresql','mysql','rest_api','odbc','qvd_file','excel','sharepoint','other')),
  [connection_string]  NVARCHAR(MAX)    NULL,
  [host]               NVARCHAR(255)    NULL,
  [port]               INT              NULL,
  [database]           NVARCHAR(255)    NULL,
  [schema]             NVARCHAR(255)    NULL,
  [credential_status]  NVARCHAR(20)     NOT NULL DEFAULT 'pending'
                       CONSTRAINT [data_sources_cred_status_chk] CHECK ([credential_status] IN ('configured','pending','expired','not_required')),
  [description]        NVARCHAR(MAX)    NULL,
  [owner]              NVARCHAR(255)    NULL,
  [last_validated]     DATETIME2(3)     NULL,
  [is_active]          INT              NOT NULL DEFAULT 1,
  [metadata]           NVARCHAR(MAX)    NULL CHECK ([metadata] IS NULL OR ISJSON([metadata])=1),
  [created_at]         DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  [updated_at]         DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

CREATE TABLE [dependencies] (
  [id]             UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [job_id]         UNIQUEIDENTIFIER NOT NULL,
  [data_source_id] UNIQUEIDENTIFIER NOT NULL,
  [usage_type]     NVARCHAR(40)     NULL,
  [table_name]     NVARCHAR(255)    NULL,
  [query_text]     NVARCHAR(MAX)    NULL,
  [is_required]    INT              NOT NULL DEFAULT 1,
  [created_at]     DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [dependencies_job_fk]    FOREIGN KEY ([job_id])         REFERENCES [conversion_jobs]([id]) ON DELETE CASCADE,
  CONSTRAINT [dependencies_source_fk] FOREIGN KEY ([data_source_id]) REFERENCES [data_sources]([id])    ON DELETE CASCADE
);
GO

-- ---------------------------------------------------------------------
-- Expressions
-- ---------------------------------------------------------------------
CREATE TABLE [expressions] (
  [id]                  UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [job_id]              UNIQUEIDENTIFIER NULL,
  [name]                NVARCHAR(MAX)    NOT NULL,
  [qlik_expression]     NVARCHAR(MAX)    NOT NULL,
  [dax_expression]      NVARCHAR(MAX)    NULL,
  [expression_type]     NVARCHAR(40)     NOT NULL
                        CONSTRAINT [expressions_type_chk] CHECK ([expression_type] IN
                          ('set_analysis','aggregation','variable','script','calculated_field','master_item')),
  [translation_status]  NVARCHAR(40)     NOT NULL DEFAULT 'needs_review'
                        CONSTRAINT [expressions_status_chk] CHECK ([translation_status] IN
                          ('translated','needs_review','manual_required','not_translatable')),
  [complexity]          NVARCHAR(40)     NULL,
  [notes]               NVARCHAR(MAX)    NULL,
  [usage_count]         INT              NOT NULL DEFAULT 1,
  [is_reusable]         INT              NOT NULL DEFAULT 0,
  [created_at]          DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  [updated_at]          DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [expressions_job_fk] FOREIGN KEY ([job_id]) REFERENCES [conversion_jobs]([id]) ON DELETE SET NULL
);
CREATE INDEX [expressions_created_at_idx] ON [expressions]([created_at] DESC);
CREATE INDEX [expressions_job_id_idx]     ON [expressions]([job_id]);
GO

-- ---------------------------------------------------------------------
-- Migration phases / assignments
-- ---------------------------------------------------------------------
CREATE TABLE [migration_phases] (
  [id]                UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [name]              NVARCHAR(MAX)    NOT NULL,
  [description]       NVARCHAR(MAX)    NULL,
  [wave_number]       INT              NOT NULL,
  [status]            NVARCHAR(20)     NOT NULL DEFAULT 'planning'
                      CONSTRAINT [migration_phases_status_chk] CHECK ([status] IN ('planning','in_progress','validation','completed','on_hold')),
  [target_start_date] DATETIME2(3)     NULL,
  [target_end_date]   DATETIME2(3)     NULL,
  [actual_start_date] DATETIME2(3)     NULL,
  [actual_end_date]   DATETIME2(3)     NULL,
  [owner]             NVARCHAR(255)    NULL,
  [stakeholders]      NVARCHAR(MAX)    NULL CHECK ([stakeholders] IS NULL OR ISJSON([stakeholders])=1),
  [notes]             NVARCHAR(MAX)    NULL,
  [created_at]        DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  [updated_at]        DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

CREATE TABLE [phase_assignments] (
  [id]             UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [job_id]         UNIQUEIDENTIFIER NOT NULL,
  [phase_id]       UNIQUEIDENTIFIER NOT NULL,
  [assigned_at]    DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  [signoff_status] NVARCHAR(20)     NOT NULL DEFAULT 'pending'
                   CONSTRAINT [phase_assignments_signoff_chk] CHECK ([signoff_status] IN ('pending','approved','rejected','conditional')),
  [signoff_by]     NVARCHAR(255)    NULL,
  [signoff_date]   DATETIME2(3)     NULL,
  [signoff_notes]  NVARCHAR(MAX)    NULL,
  CONSTRAINT [phase_assignments_job_fk]   FOREIGN KEY ([job_id])   REFERENCES [conversion_jobs]([id])   ON DELETE CASCADE,
  CONSTRAINT [phase_assignments_phase_fk] FOREIGN KEY ([phase_id]) REFERENCES [migration_phases]([id]) ON DELETE CASCADE
);
GO

-- ---------------------------------------------------------------------
-- Integrations: Qlik Cloud / Power BI
-- ---------------------------------------------------------------------
CREATE TABLE [integration_connections] (
  [id]                          UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [name]                        NVARCHAR(255)    NOT NULL,
  [type]                        NVARCHAR(40)     NOT NULL
                                CONSTRAINT [integration_connections_type_chk] CHECK ([type] IN ('qlik_cloud','qlik_sense_enterprise','power_bi')),
  [status]                      NVARCHAR(20)     NOT NULL DEFAULT 'disconnected'
                                CONSTRAINT [integration_connections_status_chk] CHECK ([status] IN ('connected','disconnected','error','testing')),
  [qlik_tenant_url]             NVARCHAR(MAX)    NULL,
  [qlik_api_key]                NVARCHAR(MAX)    NULL,
  [powerbi_tenant_id]           NVARCHAR(255)    NULL,
  [powerbi_client_id]           NVARCHAR(255)    NULL,
  [powerbi_client_secret]       NVARCHAR(MAX)    NULL,
  [powerbi_default_workspace_id] NVARCHAR(255)   NULL,
  [access_token]                NVARCHAR(MAX)    NULL,
  [refresh_token]               NVARCHAR(MAX)    NULL,
  [token_expires_at]            DATETIME2(3)     NULL,
  [last_connected_at]           DATETIME2(3)     NULL,
  [last_error]                  NVARCHAR(MAX)    NULL,
  [metadata]                    NVARCHAR(MAX)    NULL CHECK ([metadata] IS NULL OR ISJSON([metadata])=1),
  [created_at]                  DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  [updated_at]                  DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

CREATE TABLE [qlik_apps] (
  [id]               UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [connection_id]    UNIQUEIDENTIFIER NOT NULL,
  [qlik_app_id]      NVARCHAR(255)    NOT NULL,
  [name]             NVARCHAR(MAX)    NOT NULL,
  [description]      NVARCHAR(MAX)    NULL,
  [owner]            NVARCHAR(255)    NULL,
  [last_reload_time] DATETIME2(3)     NULL,
  [publish_time]     DATETIME2(3)     NULL,
  [space_id]         NVARCHAR(255)    NULL,
  [space_name]       NVARCHAR(255)    NULL,
  [thumbnail]        NVARCHAR(MAX)    NULL,
  [metadata]         NVARCHAR(MAX)    NULL CHECK ([metadata] IS NULL OR ISJSON([metadata])=1),
  [last_synced_at]   DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [qlik_apps_conn_fk] FOREIGN KEY ([connection_id]) REFERENCES [integration_connections]([id]) ON DELETE CASCADE
);
GO

CREATE TABLE [powerbi_workspaces] (
  [id]                       UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [connection_id]            UNIQUEIDENTIFIER NOT NULL,
  [workspace_id]             NVARCHAR(255)    NOT NULL,
  [name]                     NVARCHAR(MAX)    NOT NULL,
  [type]                     NVARCHAR(40)     NULL,
  [is_read_only]             INT              NULL DEFAULT 0,
  [is_on_dedicated_capacity] INT              NULL DEFAULT 0,
  [metadata]                 NVARCHAR(MAX)    NULL CHECK ([metadata] IS NULL OR ISJSON([metadata])=1),
  [last_synced_at]           DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [powerbi_workspaces_conn_fk] FOREIGN KEY ([connection_id]) REFERENCES [integration_connections]([id]) ON DELETE CASCADE
);
GO

CREATE TABLE [deployments] (
  [id]                  UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [job_id]              UNIQUEIDENTIFIER NOT NULL,
  [connection_id]       UNIQUEIDENTIFIER NOT NULL,
  [workspace_id]        NVARCHAR(255)    NOT NULL,
  [workspace_name]      NVARCHAR(MAX)    NULL,
  [status]              NVARCHAR(20)     NOT NULL DEFAULT 'pending'
                        CONSTRAINT [deployments_status_chk] CHECK ([status] IN ('pending','uploading','processing','completed','failed')),
  [powerbi_dataset_id]  NVARCHAR(255)    NULL,
  [powerbi_report_id]   NVARCHAR(255)    NULL,
  [error_message]       NVARCHAR(MAX)    NULL,
  [deployed_at]         DATETIME2(3)     NULL,
  [deployed_by]         NVARCHAR(255)    NULL,
  [created_at]          DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [deployments_job_fk]  FOREIGN KEY ([job_id])        REFERENCES [conversion_jobs]([id])         ON DELETE CASCADE,
  CONSTRAINT [deployments_conn_fk] FOREIGN KEY ([connection_id]) REFERENCES [integration_connections]([id]) ON DELETE CASCADE
);
GO

-- ---------------------------------------------------------------------
-- Validation engine
-- ---------------------------------------------------------------------
CREATE TABLE [validation_rules] (
  [id]                   UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [job_id]               UNIQUEIDENTIFIER NULL,
  [name]                 NVARCHAR(MAX)    NOT NULL,
  [description]          NVARCHAR(MAX)    NULL,
  [validation_type]      NVARCHAR(40)     NOT NULL
                         CONSTRAINT [validation_rules_type_chk] CHECK ([validation_type] IN
                           ('row_count','aggregation','kpi','distinct_count','null_check','range_check','custom_query')),
  [source_query]         NVARCHAR(MAX)    NULL,
  [target_query]         NVARCHAR(MAX)    NULL,
  [field_name]           NVARCHAR(255)    NULL,
  [aggregation_function] NVARCHAR(40)     NULL,
  [expected_value]       NVARCHAR(MAX)    NULL,
  [tolerance_percent]    INT              NULL DEFAULT 0,
  [is_active]            INT              NOT NULL DEFAULT 1,
  [priority]             INT              NOT NULL DEFAULT 1,
  [source]               NVARCHAR(20)     NOT NULL DEFAULT 'manual'
                         CONSTRAINT [validation_rules_source_chk] CHECK ([source] IN ('auto','manual')),
  [created_at]           DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  [updated_at]           DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [validation_rules_job_fk] FOREIGN KEY ([job_id]) REFERENCES [conversion_jobs]([id]) ON DELETE CASCADE
);
CREATE INDEX [validation_rules_job_source_idx] ON [validation_rules]([job_id], [source]);
GO

CREATE TABLE [validation_results] (
  [id]                   UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [rule_id]              UNIQUEIDENTIFIER NOT NULL,
  [job_id]               UNIQUEIDENTIFIER NULL,
  [status]               NVARCHAR(20)     NOT NULL
                         CONSTRAINT [validation_results_status_chk] CHECK ([status] IN ('pending','running','passed','failed','warning','error')),
  [source_value]         NVARCHAR(MAX)    NULL,
  [target_value]         NVARCHAR(MAX)    NULL,
  [discrepancy]          NVARCHAR(MAX)    NULL,
  [discrepancy_percent]  INT              NULL,
  [execution_time_ms]    INT              NULL,
  [error_message]        NVARCHAR(MAX)    NULL,
  [run_at]               DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [validation_results_rule_fk] FOREIGN KEY ([rule_id]) REFERENCES [validation_rules]([id]) ON DELETE CASCADE,
  -- Demoted: cascade arrives via rule_id->validation_rules->conversion_jobs
  CONSTRAINT [validation_results_job_fk]  FOREIGN KEY ([job_id])  REFERENCES [conversion_jobs]([id])  ON DELETE NO ACTION
);
GO

-- ---------------------------------------------------------------------
-- Section Access -> Power BI RLS
-- ---------------------------------------------------------------------
CREATE TABLE [section_access_rules] (
  [id]                UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [job_id]            UNIQUEIDENTIFIER NULL,
  [access_type]       NVARCHAR(20)     NOT NULL
                      CONSTRAINT [section_access_rules_type_chk] CHECK ([access_type] IN ('user','group','ntname','userid','omit','reduction')),
  [access_field]      NVARCHAR(255)    NOT NULL,
  [access_value]      NVARCHAR(MAX)    NULL,
  [reduction_fields]  NVARCHAR(MAX)    NULL CHECK ([reduction_fields] IS NULL OR ISJSON([reduction_fields])=1),
  [omit_fields]       NVARCHAR(MAX)    NULL CHECK ([omit_fields] IS NULL OR ISJSON([omit_fields])=1),
  [original_script]   NVARCHAR(MAX)    NULL,
  [is_active]         INT              NOT NULL DEFAULT 1,
  [notes]             NVARCHAR(MAX)    NULL,
  [created_at]        DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [section_access_rules_job_fk] FOREIGN KEY ([job_id]) REFERENCES [conversion_jobs]([id]) ON DELETE CASCADE
);
GO

CREATE TABLE [rls_mappings] (
  [id]                 UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [section_access_id]  UNIQUEIDENTIFIER NULL,
  [job_id]             UNIQUEIDENTIFIER NULL,
  [role_name]          NVARCHAR(255)    NOT NULL,
  [table_name]         NVARCHAR(255)    NOT NULL,
  [dax_filter]         NVARCHAR(MAX)    NOT NULL,
  [user_mapping]       NVARCHAR(MAX)    NULL CHECK ([user_mapping] IS NULL OR ISJSON([user_mapping])=1),
  [conversion_status]  NVARCHAR(40)     NOT NULL DEFAULT 'needs_review'
                       CONSTRAINT [rls_mappings_status_chk] CHECK ([conversion_status] IN ('converted','needs_review','manual_required','incompatible')),
  [confidence_score]   INT              NOT NULL DEFAULT 50,
  [warnings]           NVARCHAR(MAX)    NULL CHECK ([warnings] IS NULL OR ISJSON([warnings])=1),
  [notes]              NVARCHAR(MAX)    NULL,
  [created_at]         DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  [updated_at]         DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [rls_mappings_section_fk] FOREIGN KEY ([section_access_id]) REFERENCES [section_access_rules]([id]) ON DELETE CASCADE,
  -- Demoted: cascade arrives via section_access_id->section_access_rules->conversion_jobs
  CONSTRAINT [rls_mappings_job_fk]     FOREIGN KEY ([job_id])            REFERENCES [conversion_jobs]([id])     ON DELETE NO ACTION
);
GO

-- ---------------------------------------------------------------------
-- Load script analyzer
-- ---------------------------------------------------------------------
CREATE TABLE [load_scripts] (
  [id]                UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [job_id]            UNIQUEIDENTIFIER NULL,
  [name]              NVARCHAR(MAX)    NOT NULL,
  [script_type]       NVARCHAR(20)     NOT NULL
                      CONSTRAINT [load_scripts_type_chk] CHECK ([script_type] IN ('qvs','qvw_script','qvf_script','inline')),
  [original_content]  NVARCHAR(MAX)    NOT NULL,
  [parsed_structure]  NVARCHAR(MAX)    NULL CHECK ([parsed_structure] IS NULL OR ISJSON([parsed_structure])=1),
  [table_count]       INT              NULL DEFAULT 0,
  [variable_count]    INT              NULL DEFAULT 0,
  [include_count]     INT              NULL DEFAULT 0,
  [created_at]        DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  [updated_at]        DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [load_scripts_job_fk] FOREIGN KEY ([job_id]) REFERENCES [conversion_jobs]([id]) ON DELETE CASCADE
);
GO

CREATE TABLE [script_transformations] (
  [id]                  UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [script_id]           UNIQUEIDENTIFIER NOT NULL,
  [transformation_type] NVARCHAR(20)     NOT NULL
                        CONSTRAINT [script_transformations_type_chk] CHECK ([transformation_type] IN
                          ('load','join','concatenate','mapping','inline','resident','preceding','qualify','drop','rename','applymap','interval_match','generic','crosstable','hierarchy')),
  [table_name]          NVARCHAR(255)    NULL,
  [original_code]       NVARCHAR(MAX)    NOT NULL,
  [power_query_m]       NVARCHAR(MAX)    NULL,
  [dataflow_json]       NVARCHAR(MAX)    NULL,
  [conversion_status]   NVARCHAR(40)     NOT NULL DEFAULT 'manual_required'
                        CONSTRAINT [script_transformations_status_chk] CHECK ([conversion_status] IN ('converted','partial','manual_required','not_supported')),
  [confidence_score]    INT              NULL DEFAULT 50,
  [line_number]         INT              NULL,
  [dependencies]        NVARCHAR(MAX)    NULL CHECK ([dependencies] IS NULL OR ISJSON([dependencies])=1),
  [notes]               NVARCHAR(MAX)    NULL,
  [created_at]          DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [script_transformations_script_fk] FOREIGN KEY ([script_id]) REFERENCES [load_scripts]([id]) ON DELETE CASCADE
);
GO

CREATE TABLE [data_lineage] (
  [id]                          UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [job_id]                      UNIQUEIDENTIFIER NULL,
  [source_table]                NVARCHAR(255)    NOT NULL,
  [source_field]                NVARCHAR(255)    NULL,
  [source_type]                 NVARCHAR(255)    NULL,
  [target_table]                NVARCHAR(255)    NOT NULL,
  [target_field]                NVARCHAR(255)    NULL,
  [target_type]                 NVARCHAR(255)    NULL,
  [transformation_description]  NVARCHAR(MAX)    NULL,
  [transformation_id]           UNIQUEIDENTIFIER NULL,
  [lineage_level]               INT              NOT NULL DEFAULT 0,
  [created_at]                  DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  -- Demoted: cascade arrives via transformation_id->script_transformations->load_scripts->conversion_jobs
  CONSTRAINT [data_lineage_job_fk]   FOREIGN KEY ([job_id])             REFERENCES [conversion_jobs]([id])         ON DELETE NO ACTION,
  CONSTRAINT [data_lineage_xform_fk] FOREIGN KEY ([transformation_id])  REFERENCES [script_transformations]([id])  ON DELETE SET NULL
);
GO

-- ---------------------------------------------------------------------
-- Visual / chart mapper
-- ---------------------------------------------------------------------
CREATE TABLE [visual_mappings] (
  [id]                       UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [job_id]                   UNIQUEIDENTIFIER NULL,
  [qlik_object_id]           NVARCHAR(255)    NULL,
  [qlik_chart_type]          NVARCHAR(40)     NOT NULL
                             CONSTRAINT [visual_mappings_qlik_type_chk] CHECK ([qlik_chart_type] IN
                               ('bar_chart','line_chart','combo_chart','pie_chart','scatter_chart','treemap','pivot_table','straight_table',
                                'kpi','gauge','text_object','list_box','filter_pane','button','container','map','waterfall','boxplot',
                                'distribution_plot','histogram','mekko_chart','custom_extension')),
  [powerbi_visual_type]      NVARCHAR(40)     NOT NULL
                             CONSTRAINT [visual_mappings_pbi_type_chk] CHECK ([powerbi_visual_type] IN
                               ('clusteredBarChart','clusteredColumnChart','stackedBarChart','stackedColumnChart','lineChart','areaChart',
                                'lineStackedColumnComboChart','pieChart','donutChart','scatterChart','treemap','matrix','table','card',
                                'multiRowCard','gauge','textbox','slicer','shape','azureMap','filledMap','waterfallChart','boxWhisker',
                                'ribbon','funnel','decompositionTree','keyInfluencers','customVisual')),
  [title]                    NVARCHAR(MAX)    NULL,
  [dimensions]               NVARCHAR(MAX)    NULL CHECK ([dimensions] IS NULL OR ISJSON([dimensions])=1),
  [measures]                 NVARCHAR(MAX)    NULL CHECK ([measures] IS NULL OR ISJSON([measures])=1),
  [sort_order]               NVARCHAR(MAX)    NULL CHECK ([sort_order] IS NULL OR ISJSON([sort_order])=1),
  [conditional_formatting]   NVARCHAR(MAX)    NULL CHECK ([conditional_formatting] IS NULL OR ISJSON([conditional_formatting])=1),
  [position_x]               INT              NULL,
  [position_y]               INT              NULL,
  [width]                    INT              NULL,
  [height]                   INT              NULL,
  [sheet_name]               NVARCHAR(255)    NULL,
  [conversion_notes]         NVARCHAR(MAX)    NULL,
  [requires_custom_visual]   INT              NULL DEFAULT 0,
  [created_at]               DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [visual_mappings_job_fk] FOREIGN KEY ([job_id]) REFERENCES [conversion_jobs]([id]) ON DELETE CASCADE
);
GO

CREATE TABLE [theme_definitions] (
  [id]                  UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [job_id]              UNIQUEIDENTIFIER NULL,
  [name]                NVARCHAR(255)    NOT NULL,
  [primary_color]       NVARCHAR(40)     NULL,
  [secondary_colors]    NVARCHAR(MAX)    NULL CHECK ([secondary_colors] IS NULL OR ISJSON([secondary_colors])=1),
  [font_family]         NVARCHAR(255)    NULL,
  [font_size]           INT              NULL,
  [background_color]    NVARCHAR(40)     NULL,
  [foreground_color]    NVARCHAR(40)     NULL,
  [chart_colors]        NVARCHAR(MAX)    NULL CHECK ([chart_colors] IS NULL OR ISJSON([chart_colors])=1),
  [powerbi_theme_json]  NVARCHAR(MAX)    NULL,
  [created_at]          DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [theme_definitions_job_fk] FOREIGN KEY ([job_id]) REFERENCES [conversion_jobs]([id]) ON DELETE CASCADE
);
GO

-- ---------------------------------------------------------------------
-- Performance optimization
-- ---------------------------------------------------------------------
CREATE TABLE [model_analysis] (
  [id]                            UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [job_id]                        UNIQUEIDENTIFIER NULL,
  [total_tables]                  INT              NULL DEFAULT 0,
  [total_relationships]           INT              NULL DEFAULT 0,
  [total_columns]                 INT              NULL DEFAULT 0,
  [total_measures]                INT              NULL DEFAULT 0,
  [estimated_row_count]           INT              NULL,
  [estimated_size_mb]             INT              NULL,
  [is_star_schema]                INT              NULL DEFAULT 0,
  [has_circular_relationships]    INT              NULL DEFAULT 0,
  [has_inactive_relationships]    INT              NULL DEFAULT 0,
  [calculated_columns_count]      INT              NULL DEFAULT 0,
  [complex_measures_count]        INT              NULL DEFAULT 0,
  [model_structure]               NVARCHAR(MAX)    NULL CHECK ([model_structure] IS NULL OR ISJSON([model_structure])=1),
  [analysis_notes]                NVARCHAR(MAX)    NULL,
  [overall_score]                 INT              NULL,
  [analyzed_at]                   DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [model_analysis_job_fk] FOREIGN KEY ([job_id]) REFERENCES [conversion_jobs]([id]) ON DELETE CASCADE
);
GO

CREATE TABLE [optimization_recommendations] (
  [id]                              UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [analysis_id]                     UNIQUEIDENTIFIER NOT NULL,
  [job_id]                          UNIQUEIDENTIFIER NULL,
  [recommendation_type]             NVARCHAR(40)     NOT NULL
                                    CONSTRAINT [optimization_recommendations_type_chk] CHECK ([recommendation_type] IN
                                      ('star_schema','aggregation_table','column_removal','measure_optimization','relationship_fix',
                                       'calculated_to_measure','data_type_change','index_suggestion','partition_suggestion',
                                       'incremental_refresh','query_folding')),
  [priority]                        NVARCHAR(20)     NOT NULL
                                    CONSTRAINT [optimization_recommendations_priority_chk] CHECK ([priority] IN ('critical','high','medium','low')),
  [title]                           NVARCHAR(MAX)    NOT NULL,
  [description]                     NVARCHAR(MAX)    NOT NULL,
  [impact_description]              NVARCHAR(MAX)    NULL,
  [estimated_improvement_percent]   INT              NULL,
  [table_name]                      NVARCHAR(255)    NULL,
  [column_name]                     NVARCHAR(255)    NULL,
  [suggested_action]                NVARCHAR(MAX)    NULL,
  [suggested_code]                  NVARCHAR(MAX)    NULL,
  [is_implemented]                  INT              NULL DEFAULT 0,
  [implemented_at]                  DATETIME2(3)     NULL,
  [created_at]                      DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [optimization_recommendations_analysis_fk] FOREIGN KEY ([analysis_id]) REFERENCES [model_analysis]([id]) ON DELETE CASCADE,
  -- Demoted: cascade arrives via analysis_id->model_analysis->conversion_jobs
  CONSTRAINT [optimization_recommendations_job_fk]      FOREIGN KEY ([job_id])      REFERENCES [conversion_jobs]([id]) ON DELETE NO ACTION
);
GO

-- ---------------------------------------------------------------------
-- Regression testing
-- ---------------------------------------------------------------------
CREATE TABLE [regression_tests] (
  [id]                 UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [job_id]             UNIQUEIDENTIFIER NULL,
  [name]               NVARCHAR(MAX)    NOT NULL,
  [description]        NVARCHAR(MAX)    NULL,
  [test_type]          NVARCHAR(40)     NOT NULL
                       CONSTRAINT [regression_tests_type_chk] CHECK ([test_type] IN
                         ('kpi_comparison','row_count','aggregation_match','visual_comparison','query_result','data_quality')),
  [qlik_query]         NVARCHAR(MAX)    NULL,
  [powerbi_query]      NVARCHAR(MAX)    NULL,
  [expected_value]     NVARCHAR(MAX)    NULL,
  [tolerance_percent]  INT              NULL DEFAULT 0,
  [kpi_name]           NVARCHAR(255)    NULL,
  [table_name]         NVARCHAR(255)    NULL,
  [field_name]         NVARCHAR(255)    NULL,
  [is_active]          INT              NOT NULL DEFAULT 1,
  [last_run_at]        DATETIME2(3)     NULL,
  [last_status]        NVARCHAR(20)     NULL
                       CONSTRAINT [regression_tests_last_status_chk] CHECK
                         ([last_status] IS NULL OR [last_status] IN ('pending','running','passed','failed','warning','error')),
  [created_at]         DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  [updated_at]         DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [regression_tests_job_fk] FOREIGN KEY ([job_id]) REFERENCES [conversion_jobs]([id]) ON DELETE CASCADE
);
GO

CREATE TABLE [test_runs] (
  [id]                  UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [test_id]             UNIQUEIDENTIFIER NOT NULL,
  [job_id]              UNIQUEIDENTIFIER NULL,
  [status]              NVARCHAR(20)     NOT NULL
                        CONSTRAINT [test_runs_status_chk] CHECK ([status] IN ('pending','running','passed','failed','warning','error')),
  [qlik_value]          NVARCHAR(MAX)    NULL,
  [powerbi_value]       NVARCHAR(MAX)    NULL,
  [discrepancy]         NVARCHAR(MAX)    NULL,
  [discrepancy_percent] INT              NULL,
  [execution_time_ms]   INT              NULL,
  [error_message]       NVARCHAR(MAX)    NULL,
  [screenshot_qlik]     NVARCHAR(MAX)    NULL,
  [screenshot_powerbi]  NVARCHAR(MAX)    NULL,
  [run_at]              DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [test_runs_test_fk] FOREIGN KEY ([test_id]) REFERENCES [regression_tests]([id]) ON DELETE CASCADE,
  -- Demoted: cascade arrives via test_id->regression_tests->conversion_jobs
  CONSTRAINT [test_runs_job_fk]  FOREIGN KEY ([job_id])  REFERENCES [conversion_jobs]([id])  ON DELETE NO ACTION
);
GO

CREATE TABLE [test_schedules] (
  [id]                   UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [name]                 NVARCHAR(MAX)    NOT NULL,
  [description]          NVARCHAR(MAX)    NULL,
  [job_id]               UNIQUEIDENTIFIER NULL,
  [test_ids]             NVARCHAR(MAX)    NULL CHECK ([test_ids] IS NULL OR ISJSON([test_ids])=1),
  [frequency]            NVARCHAR(20)     NOT NULL
                         CONSTRAINT [test_schedules_freq_chk] CHECK ([frequency] IN ('once','hourly','daily','weekly','monthly')),
  [cron_expression]      NVARCHAR(255)    NULL,
  [is_active]            INT              NOT NULL DEFAULT 1,
  [last_run_at]          DATETIME2(3)     NULL,
  [next_run_at]          DATETIME2(3)     NULL,
  [notify_on_failure]    INT              NULL DEFAULT 1,
  [notification_email]   NVARCHAR(255)    NULL,
  [created_at]           DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  [updated_at]           DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [test_schedules_job_fk] FOREIGN KEY ([job_id]) REFERENCES [conversion_jobs]([id]) ON DELETE CASCADE
);
GO

-- ---------------------------------------------------------------------
-- Executive metrics / ROI / adoption / compliance / risk
-- ---------------------------------------------------------------------
CREATE TABLE [migration_metrics] (
  [id]                       UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [date]                     DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  [total_dashboards]         INT              NOT NULL DEFAULT 0,
  [completed_dashboards]     INT              NOT NULL DEFAULT 0,
  [in_progress_dashboards]   INT              NOT NULL DEFAULT 0,
  [pending_dashboards]       INT              NOT NULL DEFAULT 0,
  [failed_dashboards]        INT              NOT NULL DEFAULT 0,
  [by_department]            NVARCHAR(MAX)    NULL CHECK ([by_department] IS NULL OR ISJSON([by_department])=1),
  [by_wave]                  NVARCHAR(MAX)    NULL CHECK ([by_wave] IS NULL OR ISJSON([by_wave])=1),
  [by_priority]              NVARCHAR(MAX)    NULL CHECK ([by_priority] IS NULL OR ISJSON([by_priority])=1),
  [risk_summary]             NVARCHAR(MAX)    NULL CHECK ([risk_summary] IS NULL OR ISJSON([risk_summary])=1),
  [created_at]               DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

CREATE TABLE [roi_tracking] (
  [id]                        UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [job_id]                    UNIQUEIDENTIFIER NULL,
  [type]                      NVARCHAR(40)     NOT NULL
                              CONSTRAINT [roi_tracking_type_chk] CHECK ([type] IN ('hours_saved','license_cost','resource_utilization','custom')),
  [description]               NVARCHAR(MAX)    NULL,
  [qlik_cost]                 INT              NULL,
  [powerbi_cost]              INT              NULL,
  [estimated_hours_saved]     INT              NULL,
  [actual_hours_saved]        INT              NULL,
  [conversion_time_minutes]   INT              NULL,
  [manual_effort_minutes]     INT              NULL,
  [notes]                     NVARCHAR(MAX)    NULL,
  [recorded_at]               DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [roi_tracking_job_fk] FOREIGN KEY ([job_id]) REFERENCES [conversion_jobs]([id]) ON DELETE CASCADE
);
GO

CREATE TABLE [adoption_analytics] (
  [id]                     UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [job_id]                 UNIQUEIDENTIFIER NULL,
  [dashboard_name]         NVARCHAR(MAX)    NOT NULL,
  [department]             NVARCHAR(255)    NULL,
  [qlik_view_count]        INT              NULL DEFAULT 0,
  [powerbi_view_count]     INT              NULL DEFAULT 0,
  [qlik_last_accessed]     DATETIME2(3)     NULL,
  [powerbi_last_accessed]  DATETIME2(3)     NULL,
  [unique_users]           INT              NULL DEFAULT 0,
  [adoption_rate]          INT              NULL DEFAULT 0,
  [training_completed]     INT              NULL DEFAULT 0,
  [training_needed]        INT              NULL DEFAULT 0,
  [notes]                  NVARCHAR(MAX)    NULL,
  [updated_at]             DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [adoption_analytics_job_fk] FOREIGN KEY ([job_id]) REFERENCES [conversion_jobs]([id]) ON DELETE CASCADE
);
GO

CREATE TABLE [compliance_certifications] (
  [id]                     UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [job_id]                 UNIQUEIDENTIFIER NULL,
  [phase_id]               UNIQUEIDENTIFIER NULL,
  [certification_type]     NVARCHAR(255)    NOT NULL,
  [name]                   NVARCHAR(MAX)    NOT NULL,
  [description]            NVARCHAR(MAX)    NULL,
  [status]                 NVARCHAR(20)     NOT NULL DEFAULT 'pending'
                           CONSTRAINT [compliance_certifications_status_chk] CHECK ([status] IN ('pending','in_review','approved','rejected','expired')),
  [reviewed_by]            NVARCHAR(255)    NULL,
  [reviewed_at]            DATETIME2(3)     NULL,
  [approved_by]            NVARCHAR(255)    NULL,
  [approved_at]            DATETIME2(3)     NULL,
  [expires_at]             DATETIME2(3)     NULL,
  [document_path]          NVARCHAR(MAX)    NULL,
  [audit_findings]         NVARCHAR(MAX)    NULL CHECK ([audit_findings] IS NULL OR ISJSON([audit_findings])=1),
  [hipaa_controls]         NVARCHAR(MAX)    NULL CHECK ([hipaa_controls] IS NULL OR ISJSON([hipaa_controls])=1),
  [notes]                  NVARCHAR(MAX)    NULL,
  [created_at]             DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  [updated_at]             DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [compliance_certifications_job_fk]   FOREIGN KEY ([job_id])   REFERENCES [conversion_jobs]([id])   ON DELETE CASCADE,
  CONSTRAINT [compliance_certifications_phase_fk] FOREIGN KEY ([phase_id]) REFERENCES [migration_phases]([id]) ON DELETE CASCADE
);
GO

CREATE TABLE [risk_scores] (
  [id]                       UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [job_id]                   UNIQUEIDENTIFIER NULL,
  [overall_score]            INT              NOT NULL,
  [risk_level]               NVARCHAR(20)     NOT NULL
                             CONSTRAINT [risk_scores_level_chk] CHECK ([risk_level] IN ('critical','high','medium','low','minimal')),
  [complexity_score]         INT              NULL DEFAULT 0,
  [dependency_score]         INT              NULL DEFAULT 0,
  [security_score]           INT              NULL DEFAULT 0,
  [data_volume_score]        INT              NULL DEFAULT 0,
  [expression_score]         INT              NULL DEFAULT 0,
  [unconverted_expressions]  INT              NULL DEFAULT 0,
  [custom_visuals]           INT              NULL DEFAULT 0,
  [critical_dependencies]    INT              NULL DEFAULT 0,
  [risk_factors]             NVARCHAR(MAX)    NULL CHECK ([risk_factors] IS NULL OR ISJSON([risk_factors])=1),
  [mitigation_steps]         NVARCHAR(MAX)    NULL CHECK ([mitigation_steps] IS NULL OR ISJSON([mitigation_steps])=1),
  [last_calculated_at]       DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  [created_at]               DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [risk_scores_job_fk] FOREIGN KEY ([job_id]) REFERENCES [conversion_jobs]([id]) ON DELETE CASCADE
);
GO

-- ---------------------------------------------------------------------
-- Communications / checklists / training
-- ---------------------------------------------------------------------
CREATE TABLE [communications] (
  [id]               UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [type]             NVARCHAR(40)     NOT NULL
                     CONSTRAINT [communications_type_chk] CHECK ([type] IN ('notification','announcement','go_live_checklist','training_schedule','status_update')),
  [status]           NVARCHAR(20)     NOT NULL DEFAULT 'draft'
                     CONSTRAINT [communications_status_chk] CHECK ([status] IN ('draft','scheduled','sent','completed','cancelled')),
  [title]            NVARCHAR(MAX)    NOT NULL,
  [content]          NVARCHAR(MAX)    NULL,
  [department]       NVARCHAR(255)    NULL,
  [phase_id]         UNIQUEIDENTIFIER NULL,
  [target_audience]  NVARCHAR(MAX)    NULL CHECK ([target_audience] IS NULL OR ISJSON([target_audience])=1),
  [scheduled_at]     DATETIME2(3)     NULL,
  [sent_at]          DATETIME2(3)     NULL,
  [sent_by]          NVARCHAR(255)    NULL,
  [recipients]       NVARCHAR(MAX)    NULL CHECK ([recipients] IS NULL OR ISJSON([recipients])=1),
  [checklist_items]  NVARCHAR(MAX)    NULL CHECK ([checklist_items] IS NULL OR ISJSON([checklist_items])=1),
  [training_details] NVARCHAR(MAX)    NULL CHECK ([training_details] IS NULL OR ISJSON([training_details])=1),
  [created_at]       DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  [updated_at]       DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [communications_phase_fk] FOREIGN KEY ([phase_id]) REFERENCES [migration_phases]([id]) ON DELETE CASCADE
);
GO

CREATE TABLE [checklist_items] (
  [id]                UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [communication_id]  UNIQUEIDENTIFIER NULL,
  [phase_id]          UNIQUEIDENTIFIER NULL,
  [department]        NVARCHAR(255)    NULL,
  [title]             NVARCHAR(MAX)    NOT NULL,
  [description]       NVARCHAR(MAX)    NULL,
  [is_completed]      INT              NULL DEFAULT 0,
  [completed_by]      NVARCHAR(255)    NULL,
  [completed_at]      DATETIME2(3)     NULL,
  [due_date]          DATETIME2(3)     NULL,
  [assigned_to]       NVARCHAR(255)    NULL,
  [sort_order]        INT              NULL DEFAULT 0,
  [created_at]        DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [checklist_items_communication_fk] FOREIGN KEY ([communication_id]) REFERENCES [communications]([id])    ON DELETE CASCADE,
  -- Demoted: cascade arrives via communication_id->communications->migration_phases
  -- as well as directly via phase_id, so a single migration_phases delete would
  -- reach checklist_items through two cascade paths. The direct phase_fk is
  -- demoted; deleteMigrationPhase() cleans phase-linked checklist_items explicitly.
  CONSTRAINT [checklist_items_phase_fk]         FOREIGN KEY ([phase_id])         REFERENCES [migration_phases]([id]) ON DELETE NO ACTION
);
GO

CREATE TABLE [training_schedules] (
  [id]                    UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [title]                 NVARCHAR(MAX)    NOT NULL,
  [description]           NVARCHAR(MAX)    NULL,
  [department]            NVARCHAR(255)    NULL,
  [phase_id]              UNIQUEIDENTIFIER NULL,
  [instructor]            NVARCHAR(255)    NULL,
  [location]              NVARCHAR(MAX)    NULL,
  [is_virtual]            INT              NULL DEFAULT 0,
  [meeting_link]          NVARCHAR(MAX)    NULL,
  [scheduled_at]          DATETIME2(3)     NOT NULL,
  [duration_minutes]      INT              NULL DEFAULT 60,
  [status]                NVARCHAR(20)     NOT NULL DEFAULT 'scheduled'
                          CONSTRAINT [training_schedules_status_chk] CHECK ([status] IN ('scheduled','in_progress','completed','cancelled')),
  [max_attendees]         INT              NULL,
  [registered_attendees]  INT              NULL DEFAULT 0,
  [attendees]             NVARCHAR(MAX)    NULL CHECK ([attendees] IS NULL OR ISJSON([attendees])=1),
  [materials]             NVARCHAR(MAX)    NULL CHECK ([materials] IS NULL OR ISJSON([materials])=1),
  [notes]                 NVARCHAR(MAX)    NULL,
  [created_at]            DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  [updated_at]            DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [training_schedules_phase_fk] FOREIGN KEY ([phase_id]) REFERENCES [migration_phases]([id]) ON DELETE CASCADE
);
GO

CREATE TABLE [export_history] (
  [id]                  UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [job_id]              UNIQUEIDENTIFIER NULL,
  [export_type]         NVARCHAR(20)     NOT NULL
                        CONSTRAINT [export_history_type_chk] CHECK ([export_type] IN ('pbix','pdf','excel','html_slides','readme','bulk_download')),
  [file_name]           NVARCHAR(MAX)    NOT NULL,
  [file_size]           INT              NULL,
  [file_path]           NVARCHAR(MAX)    NULL,
  [download_count]      INT              NOT NULL DEFAULT 1,
  [exported_by]         NVARCHAR(255)    NULL,
  [ip_address]          NVARCHAR(64)     NULL,
  [metadata]            NVARCHAR(MAX)    NULL CHECK ([metadata] IS NULL OR ISJSON([metadata])=1),
  [created_at]          DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  [last_downloaded_at]  DATETIME2(3)     NULL,
  CONSTRAINT [export_history_job_fk] FOREIGN KEY ([job_id]) REFERENCES [conversion_jobs]([id]) ON DELETE SET NULL
);
GO

-- ---------------------------------------------------------------------
-- Data lineage module
-- ---------------------------------------------------------------------
CREATE TABLE [source_systems] (
  [id]                       UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [name]                     NVARCHAR(MAX)    NOT NULL,
  [category]                 NVARCHAR(40)     NOT NULL
                             CONSTRAINT [source_systems_category_chk] CHECK ([category] IN ('database','cloud_app','file_source','external_provider')),
  [vendor]                   NVARCHAR(255)    NULL,
  [system_type]              NVARCHAR(255)    NULL,
  [connection_string]        NVARCHAR(MAX)    NULL,
  [host]                     NVARCHAR(255)    NULL,
  [port]                     INT              NULL,
  [database]                 NVARCHAR(255)    NULL,
  [schema]                   NVARCHAR(255)    NULL,
  [auth_method]              NVARCHAR(40)     NULL,
  [credential_owner]         NVARCHAR(255)    NULL,
  [credential_expiry]        DATETIME2(3)     NULL,
  [connection_method]        NVARCHAR(40)     NOT NULL DEFAULT 'unknown'
                             CONSTRAINT [source_systems_conn_method_chk] CHECK ([connection_method] IN
                               ('native_connector','gateway_required','custom_api','file_import','dataflow','not_supported','unknown')),
  [powerbi_connector_name]   NVARCHAR(255)    NULL,
  [gateway_required]         INT              NOT NULL DEFAULT 0,
  [migration_readiness]      NVARCHAR(40)     NOT NULL DEFAULT 'unknown'
                             CONSTRAINT [source_systems_readiness_chk] CHECK ([migration_readiness] IN
                               ('ready','needs_gateway','needs_development','not_compatible','unknown')),
  [readiness_score]          INT              NULL,
  [readiness_notes]          NVARCHAR(MAX)    NULL,
  [description]              NVARCHAR(MAX)    NULL,
  [department]               NVARCHAR(255)    NULL,
  [owner]                    NVARCHAR(255)    NULL,
  [contact_email]            NVARCHAR(255)    NULL,
  [documentation_url]        NVARCHAR(MAX)    NULL,
  [dashboard_count]          INT              NOT NULL DEFAULT 0,
  [last_accessed_at]         DATETIME2(3)     NULL,
  [is_active]                INT              NOT NULL DEFAULT 1,
  [created_at]               DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  [updated_at]               DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

CREATE TABLE [data_lineage_nodes] (
  [id]                 UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [node_type]          NVARCHAR(40)     NOT NULL
                       CONSTRAINT [data_lineage_nodes_type_chk] CHECK ([node_type] IN
                         ('source_system','source_table','qvd_file','intermediate_table','dashboard','visualization','power_bi_dataset','power_bi_report')),
  [name]               NVARCHAR(MAX)    NOT NULL,
  [display_name]       NVARCHAR(MAX)    NULL,
  [source_system_id]   UNIQUEIDENTIFIER NULL,
  [job_id]             UNIQUEIDENTIFIER NULL,
  [table_name]         NVARCHAR(255)    NULL,
  [file_path]          NVARCHAR(MAX)    NULL,
  [query_text]         NVARCHAR(MAX)    NULL,
  [position_x]         INT              NULL,
  [position_y]         INT              NULL,
  [layer]              INT              NOT NULL DEFAULT 0,
  [record_count]       INT              NULL,
  [field_count]        INT              NULL,
  [last_refreshed]     DATETIME2(3)     NULL,
  [refresh_frequency]  NVARCHAR(40)     NULL,
  [metadata]           NVARCHAR(MAX)    NULL CHECK ([metadata] IS NULL OR ISJSON([metadata])=1),
  [created_at]         DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  [updated_at]         DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [data_lineage_nodes_source_fk] FOREIGN KEY ([source_system_id]) REFERENCES [source_systems]([id])    ON DELETE SET NULL,
  CONSTRAINT [data_lineage_nodes_job_fk]    FOREIGN KEY ([job_id])           REFERENCES [conversion_jobs]([id]) ON DELETE SET NULL
);
GO

CREATE TABLE [data_lineage_edges] (
  [id]                       UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [source_node_id]           UNIQUEIDENTIFIER NOT NULL,
  [target_node_id]           UNIQUEIDENTIFIER NOT NULL,
  [transformation_type]      NVARCHAR(40)     NULL,
  [transformation_details]   NVARCHAR(MAX)    NULL,
  [records_transferred]      INT              NULL,
  [data_volume_bytes]        INT              NULL,
  [created_at]               DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [data_lineage_edges_source_fk] FOREIGN KEY ([source_node_id]) REFERENCES [data_lineage_nodes]([id]) ON DELETE CASCADE,
  -- Demoted: would create multiple cascade paths from data_lineage_nodes
  CONSTRAINT [data_lineage_edges_target_fk] FOREIGN KEY ([target_node_id]) REFERENCES [data_lineage_nodes]([id]) ON DELETE NO ACTION
);
GO

CREATE TABLE [dashboard_source_mappings] (
  [id]                UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [job_id]            UNIQUEIDENTIFIER NOT NULL,
  [source_system_id]  UNIQUEIDENTIFIER NOT NULL,
  [table_name]        NVARCHAR(255)    NULL,
  [query_text]        NVARCHAR(MAX)    NULL,
  [usage_type]        NVARCHAR(40)     NULL,
  [is_required]       INT              NOT NULL DEFAULT 1,
  [impact_level]      NVARCHAR(20)     NULL,
  [is_used]           INT              NOT NULL DEFAULT 1,
  [last_used_at]      DATETIME2(3)     NULL,
  [created_at]        DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [dashboard_source_mappings_job_fk]    FOREIGN KEY ([job_id])           REFERENCES [conversion_jobs]([id]) ON DELETE CASCADE,
  CONSTRAINT [dashboard_source_mappings_source_fk] FOREIGN KEY ([source_system_id]) REFERENCES [source_systems]([id])  ON DELETE CASCADE
);
GO

CREATE TABLE [credential_inventory] (
  [id]                     UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [source_system_id]       UNIQUEIDENTIFIER NOT NULL,
  [credential_type]        NVARCHAR(40)     NOT NULL,
  [account_name]           NVARCHAR(255)    NULL,
  [qlik_configured]        INT              NOT NULL DEFAULT 1,
  [powerbi_configured]     INT              NOT NULL DEFAULT 0,
  [needs_new_credential]   INT              NOT NULL DEFAULT 0,
  [needs_gateway]          INT              NOT NULL DEFAULT 0,
  [gateway_name]           NVARCHAR(255)    NULL,
  [expiry_date]            DATETIME2(3)     NULL,
  [rotation_frequency]     NVARCHAR(40)     NULL,
  [last_rotated]           DATETIME2(3)     NULL,
  [owner]                  NVARCHAR(255)    NULL,
  [owner_email]            NVARCHAR(255)    NULL,
  [department]             NVARCHAR(255)    NULL,
  [notes]                  NVARCHAR(MAX)    NULL,
  [created_at]             DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  [updated_at]             DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [credential_inventory_source_fk] FOREIGN KEY ([source_system_id]) REFERENCES [source_systems]([id]) ON DELETE CASCADE
);
GO

CREATE TABLE [source_system_impact] (
  [id]                            UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [source_system_id]              UNIQUEIDENTIFIER NOT NULL,
  [affected_dashboards]           INT              NOT NULL DEFAULT 0,
  [affected_visualizations]       INT              NOT NULL DEFAULT 0,
  [affected_users]                INT              NOT NULL DEFAULT 0,
  [downstream_qvds]               NVARCHAR(MAX)    NULL CHECK ([downstream_qvds] IS NULL OR ISJSON([downstream_qvds])=1),
  [downstream_dashboards]         NVARCHAR(MAX)    NULL CHECK ([downstream_dashboards] IS NULL OR ISJSON([downstream_dashboards])=1),
  [business_criticality]          NVARCHAR(40)     NULL,
  [estimated_downtime_impact]     NVARCHAR(MAX)    NULL,
  [computed_at]                   DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [source_system_impact_source_fk] FOREIGN KEY ([source_system_id]) REFERENCES [source_systems]([id]) ON DELETE CASCADE
);
GO

CREATE TABLE [orphaned_data] (
  [id]                       UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [node_id]                  UNIQUEIDENTIFIER NULL,
  [source_system_id]         UNIQUEIDENTIFIER NULL,
  [orphan_type]              NVARCHAR(40)     NOT NULL,
  [name]                     NVARCHAR(MAX)    NOT NULL,
  [file_path]                NVARCHAR(MAX)    NULL,
  [loaded_by]                NVARCHAR(MAX)    NULL CHECK ([loaded_by] IS NULL OR ISJSON([loaded_by])=1),
  [consumed_by]              NVARCHAR(MAX)    NULL CHECK ([consumed_by] IS NULL OR ISJSON([consumed_by])=1),
  [recommendation]           NVARCHAR(40)     NULL,
  [estimated_savings_bytes]  INT              NULL,
  [detected_at]              DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  [reviewed_at]              DATETIME2(3)     NULL,
  [reviewed_by]              NVARCHAR(255)    NULL,
  [review_notes]             NVARCHAR(MAX)    NULL,
  CONSTRAINT [orphaned_data_node_fk]   FOREIGN KEY ([node_id])          REFERENCES [data_lineage_nodes]([id]) ON DELETE CASCADE,
  -- Demoted: cascade already arrives via node_id->data_lineage_nodes->source_systems,
  -- so the direct source_systems->orphaned_data path is a second cascade path.
  CONSTRAINT [orphaned_data_source_fk] FOREIGN KEY ([source_system_id]) REFERENCES [source_systems]([id])     ON DELETE NO ACTION
);
GO

-- ---------------------------------------------------------------------
-- AI chatbot persistence
-- ---------------------------------------------------------------------
CREATE TABLE [chat_conversations] (
  [id]               UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [user_id]          UNIQUEIDENTIFIER NULL,
  [title]            NVARCHAR(MAX)    NULL,
  [is_active]        INT              NOT NULL DEFAULT 1,
  [last_message_at]  DATETIME2(3)     NULL,
  [message_count]    INT              NOT NULL DEFAULT 0,
  [metadata]         NVARCHAR(MAX)    NULL CHECK ([metadata] IS NULL OR ISJSON([metadata])=1),
  [created_at]       DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  [updated_at]       DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [chat_conversations_user_fk] FOREIGN KEY ([user_id]) REFERENCES [users]([id]) ON DELETE CASCADE
);
GO

CREATE TABLE [chat_messages] (
  [id]               UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [conversation_id]  UNIQUEIDENTIFIER NOT NULL,
  [role]             NVARCHAR(20)     NOT NULL
                     CONSTRAINT [chat_messages_role_chk] CHECK ([role] IN ('user','assistant','system')),
  [content]          NVARCHAR(MAX)    NOT NULL,
  [suggestions]     NVARCHAR(MAX)    NULL CHECK ([suggestions] IS NULL OR ISJSON([suggestions])=1),
  [feedback_rating]  INT              NULL,
  [feedback_note]    NVARCHAR(MAX)    NULL,
  [metadata]         NVARCHAR(MAX)    NULL CHECK ([metadata] IS NULL OR ISJSON([metadata])=1),
  [created_at]       DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [chat_messages_conv_fk] FOREIGN KEY ([conversation_id]) REFERENCES [chat_conversations]([id]) ON DELETE CASCADE
);
GO

CREATE TABLE [user_preferences] (
  [id]                          UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [user_id]                     UNIQUEIDENTIFIER NULL,
  [chatbot_voice_enabled]       INT              NOT NULL DEFAULT 0,
  [chatbot_auto_suggestions]    INT              NOT NULL DEFAULT 1,
  [chatbot_proactive_alerts]    INT              NOT NULL DEFAULT 1,
  [custom_terminology]          NVARCHAR(MAX)    NULL CHECK ([custom_terminology] IS NULL OR ISJSON([custom_terminology])=1),
  [learned_patterns]            NVARCHAR(MAX)    NULL CHECK ([learned_patterns] IS NULL OR ISJSON([learned_patterns])=1),
  [favorite_actions]            NVARCHAR(MAX)    NULL CHECK ([favorite_actions] IS NULL OR ISJSON([favorite_actions])=1),
  [recent_pages]                NVARCHAR(MAX)    NULL CHECK ([recent_pages] IS NULL OR ISJSON([recent_pages])=1),
  [dashboard_layout]            NVARCHAR(MAX)    NULL CHECK ([dashboard_layout] IS NULL OR ISJSON([dashboard_layout])=1),
  [pinned_metrics]              NVARCHAR(MAX)    NULL CHECK ([pinned_metrics] IS NULL OR ISJSON([pinned_metrics])=1),
  [created_at]                  DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  [updated_at]                  DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [user_preferences_user_fk] FOREIGN KEY ([user_id]) REFERENCES [users]([id]) ON DELETE CASCADE
);
GO

CREATE TABLE [smart_alerts] (
  [id]               UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [alert_type]       NVARCHAR(40)     NOT NULL
                     CONSTRAINT [smart_alerts_type_chk] CHECK ([alert_type] IN
                       ('stalled_job','failed_job','approaching_deadline','high_complexity','data_quality_issue',
                        'performance_degradation','capacity_warning','compliance_risk')),
  [severity]         NVARCHAR(20)     NOT NULL
                     CONSTRAINT [smart_alerts_severity_chk] CHECK ([severity] IN ('info','warning','critical')),
  [status]           NVARCHAR(20)     NOT NULL DEFAULT 'active'
                     CONSTRAINT [smart_alerts_status_chk] CHECK ([status] IN ('active','acknowledged','resolved','dismissed')),
  [title]            NVARCHAR(MAX)    NOT NULL,
  [message]          NVARCHAR(MAX)    NOT NULL,
  [action_url]       NVARCHAR(MAX)    NULL,
  [action_label]     NVARCHAR(MAX)    NULL,
  [job_id]           UNIQUEIDENTIFIER NULL,
  [phase_id]         UNIQUEIDENTIFIER NULL,
  [detected_at]      DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  [acknowledged_at]  DATETIME2(3)     NULL,
  [acknowledged_by]  NVARCHAR(255)    NULL,
  [resolved_at]      DATETIME2(3)     NULL,
  [metadata]         NVARCHAR(MAX)    NULL CHECK ([metadata] IS NULL OR ISJSON([metadata])=1),
  CONSTRAINT [smart_alerts_job_fk]   FOREIGN KEY ([job_id])   REFERENCES [conversion_jobs]([id])   ON DELETE SET NULL,
  CONSTRAINT [smart_alerts_phase_fk] FOREIGN KEY ([phase_id]) REFERENCES [migration_phases]([id]) ON DELETE SET NULL
);
GO

CREATE TABLE [chat_wizards] (
  [id]               UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [conversation_id]  UNIQUEIDENTIFIER NULL,
  [user_id]          UNIQUEIDENTIFIER NULL,
  [wizard_type]      NVARCHAR(255)    NOT NULL,
  [current_step]     INT              NOT NULL DEFAULT 1,
  [total_steps]      INT              NOT NULL,
  [status]           NVARCHAR(20)     NOT NULL DEFAULT 'in_progress'
                     CONSTRAINT [chat_wizards_status_chk] CHECK ([status] IN ('in_progress','completed','abandoned')),
  [step_data]        NVARCHAR(MAX)    NULL CHECK ([step_data] IS NULL OR ISJSON([step_data])=1),
  [started_at]       DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  [completed_at]     DATETIME2(3)     NULL,
  CONSTRAINT [chat_wizards_conv_fk] FOREIGN KEY ([conversation_id]) REFERENCES [chat_conversations]([id]) ON DELETE CASCADE,
  -- Demoted: cascade arrives via conversation_id->chat_conversations->users
  CONSTRAINT [chat_wizards_user_fk] FOREIGN KEY ([user_id])         REFERENCES [users]([id])              ON DELETE NO ACTION
);
GO

CREATE TABLE [shared_conversations] (
  [id]              UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [conversation_id] UNIQUEIDENTIFIER NOT NULL,
  [share_token]     NVARCHAR(255)    NOT NULL UNIQUE,
  [shared_by]       UNIQUEIDENTIFIER NULL,
  [expires_at]      DATETIME2(3)     NULL,
  [access_count]    INT              NOT NULL DEFAULT 0,
  [allow_comments]  INT              NOT NULL DEFAULT 0,
  [is_public]       INT              NOT NULL DEFAULT 0,
  [created_at]      DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [shared_conversations_conv_fk]   FOREIGN KEY ([conversation_id]) REFERENCES [chat_conversations]([id]) ON DELETE CASCADE,
  CONSTRAINT [shared_conversations_sharer_fk] FOREIGN KEY ([shared_by])       REFERENCES [users]([id])              ON DELETE NO ACTION
);
GO

-- ---------------------------------------------------------------------
-- Migration Command Center & enterprise features
-- ---------------------------------------------------------------------
CREATE TABLE [migration_projects] (
  [id]                  UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [name]                NVARCHAR(MAX)    NOT NULL,
  [description]         NVARCHAR(MAX)    NULL,
  [current_stage]       NVARCHAR(20)     NOT NULL DEFAULT 'discovery'
                        CONSTRAINT [migration_projects_stage_chk] CHECK ([current_stage] IN
                          ('discovery','assessment','planning','conversion','validation','deployment','adoption','completed')),
  [stage_progress]      NVARCHAR(MAX)    NULL CHECK ([stage_progress] IS NULL OR ISJSON([stage_progress])=1),
  [overall_progress]    INT              NOT NULL DEFAULT 0,
  [target_start_date]   DATETIME2(3)     NULL,
  [target_end_date]     DATETIME2(3)     NULL,
  [actual_start_date]   DATETIME2(3)     NULL,
  [actual_end_date]     DATETIME2(3)     NULL,
  [owner]               NVARCHAR(255)    NULL,
  [team_members]        NVARCHAR(MAX)    NULL CHECK ([team_members] IS NULL OR ISJSON([team_members])=1),
  [stakeholders]        NVARCHAR(MAX)    NULL CHECK ([stakeholders] IS NULL OR ISJSON([stakeholders])=1),
  [total_apps]          INT              NOT NULL DEFAULT 0,
  [converted_apps]      INT              NOT NULL DEFAULT 0,
  [validated_apps]      INT              NOT NULL DEFAULT 0,
  [deployed_apps]       INT              NOT NULL DEFAULT 0,
  [high_risk_count]     INT              NULL DEFAULT 0,
  [blocker_count]       INT              NULL DEFAULT 0,
  [settings]            NVARCHAR(MAX)    NULL CHECK ([settings] IS NULL OR ISJSON([settings])=1),
  [metadata]            NVARCHAR(MAX)    NULL CHECK ([metadata] IS NULL OR ISJSON([metadata])=1),
  [created_at]          DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  [updated_at]          DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

CREATE TABLE [conversion_results] (
  [id]                       UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [job_id]                   UNIQUEIDENTIFIER NULL,
  [project_id]               UNIQUEIDENTIFIER NULL,
  [expression_name]          NVARCHAR(MAX)    NULL,
  [original_expression]      NVARCHAR(MAX)    NOT NULL,
  [converted_expression]     NVARCHAR(MAX)    NULL,
  [expression_type]          NVARCHAR(40)     NULL,
  [confidence_level]         NVARCHAR(20)     NOT NULL DEFAULT 'medium'
                             CONSTRAINT [conversion_results_confidence_chk] CHECK ([confidence_level] IN ('high','medium','low','manual')),
  [confidence_score]         INT              NULL,
  [confidence_factors]       NVARCHAR(MAX)    NULL CHECK ([confidence_factors] IS NULL OR ISJSON([confidence_factors])=1),
  [is_validated]             INT              NULL DEFAULT 0,
  [validation_result]        NVARCHAR(20)     NULL,
  [validation_notes]         NVARCHAR(MAX)    NULL,
  [conversion_steps]         NVARCHAR(MAX)    NULL CHECK ([conversion_steps] IS NULL OR ISJSON([conversion_steps])=1),
  [patterns_used]            NVARCHAR(MAX)    NULL CHECK ([patterns_used] IS NULL OR ISJSON([patterns_used])=1),
  [warnings]                 NVARCHAR(MAX)    NULL CHECK ([warnings] IS NULL OR ISJSON([warnings])=1),
  [manual_review_required]   INT              NULL DEFAULT 0,
  [manual_review_notes]      NVARCHAR(MAX)    NULL,
  [previous_versions]        NVARCHAR(MAX)    NULL CHECK ([previous_versions] IS NULL OR ISJSON([previous_versions])=1),
  [created_at]               DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  [updated_at]               DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [conversion_results_job_fk]     FOREIGN KEY ([job_id])     REFERENCES [conversion_jobs]([id])    ON DELETE CASCADE,
  CONSTRAINT [conversion_results_project_fk] FOREIGN KEY ([project_id]) REFERENCES [migration_projects]([id]) ON DELETE SET NULL
);
GO

CREATE TABLE [ai_recommendations] (
  [id]                  UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [project_id]          UNIQUEIDENTIFIER NULL,
  [job_id]              UNIQUEIDENTIFIER NULL,
  [user_id]             UNIQUEIDENTIFIER NULL,
  [type]                NVARCHAR(40)     NOT NULL
                        CONSTRAINT [ai_recommendations_type_chk] CHECK ([type] IN
                          ('next_step','tool_suggestion','optimization','risk_mitigation','best_practice','pattern_match')),
  [priority]            NVARCHAR(20)     NOT NULL DEFAULT 'medium'
                        CONSTRAINT [ai_recommendations_priority_chk] CHECK ([priority] IN ('high','medium','low')),
  [title]               NVARCHAR(MAX)    NOT NULL,
  [description]         NVARCHAR(MAX)    NOT NULL,
  [action_url]          NVARCHAR(MAX)    NULL,
  [action_label]        NVARCHAR(MAX)    NULL,
  [tool_name]           NVARCHAR(255)    NULL,
  [context]             NVARCHAR(MAX)    NULL CHECK ([context] IS NULL OR ISJSON([context])=1),
  [related_patterns]    NVARCHAR(MAX)    NULL CHECK ([related_patterns] IS NULL OR ISJSON([related_patterns])=1),
  [is_accepted]         INT              NULL,
  [accepted_at]         DATETIME2(3)     NULL,
  [is_dismissed]        INT              NULL DEFAULT 0,
  [dismissed_at]        DATETIME2(3)     NULL,
  [feedback_rating]     INT              NULL,
  [feedback_notes]      NVARCHAR(MAX)    NULL,
  [model_version]       NVARCHAR(40)     NULL,
  [confidence_score]    INT              NULL,
  [created_at]          DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  [expires_at]          DATETIME2(3)     NULL,
  CONSTRAINT [ai_recommendations_project_fk] FOREIGN KEY ([project_id]) REFERENCES [migration_projects]([id]) ON DELETE CASCADE,
  CONSTRAINT [ai_recommendations_job_fk]     FOREIGN KEY ([job_id])     REFERENCES [conversion_jobs]([id])    ON DELETE CASCADE,
  CONSTRAINT [ai_recommendations_user_fk]    FOREIGN KEY ([user_id])    REFERENCES [users]([id])              ON DELETE SET NULL
);
GO

CREATE TABLE [comments] (
  [id]                 UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [entity_type]        NVARCHAR(40)     NOT NULL,
  [entity_id]          UNIQUEIDENTIFIER NOT NULL,
  [content]            NVARCHAR(MAX)    NOT NULL,
  [author_id]          UNIQUEIDENTIFIER NULL,
  [author_name]        NVARCHAR(255)    NULL,
  [parent_comment_id]  UNIQUEIDENTIFIER NULL,
  [mentions]           NVARCHAR(MAX)    NULL CHECK ([mentions] IS NULL OR ISJSON([mentions])=1),
  [is_edited]          INT              NULL DEFAULT 0,
  [is_resolved]        INT              NULL DEFAULT 0,
  [resolved_by]        UNIQUEIDENTIFIER NULL,
  [resolved_at]        DATETIME2(3)     NULL,
  [created_at]         DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  [updated_at]         DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [comments_author_fk] FOREIGN KEY ([author_id]) REFERENCES [users]([id]) ON DELETE SET NULL
);
GO

CREATE TABLE [activity_feed] (
  [id]              UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [project_id]      UNIQUEIDENTIFIER NULL,
  [activity_type]   NVARCHAR(40)     NOT NULL
                    CONSTRAINT [activity_feed_type_chk] CHECK ([activity_type] IN
                      ('job_created','job_completed','job_failed','expression_converted','validation_passed','validation_failed',
                       'comment_added','approval_requested','approval_granted','approval_rejected','deployment_started',
                       'deployment_completed','stage_changed','team_member_added','document_exported')),
  [title]           NVARCHAR(MAX)    NOT NULL,
  [description]     NVARCHAR(MAX)    NULL,
  [actor_id]        UNIQUEIDENTIFIER NULL,
  [actor_name]      NVARCHAR(255)    NULL,
  [entity_type]     NVARCHAR(40)     NULL,
  [entity_id]       UNIQUEIDENTIFIER NULL,
  [entity_name]     NVARCHAR(MAX)    NULL,
  [action_url]      NVARCHAR(MAX)    NULL,
  [metadata]        NVARCHAR(MAX)    NULL CHECK ([metadata] IS NULL OR ISJSON([metadata])=1),
  [created_at]      DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [activity_feed_project_fk] FOREIGN KEY ([project_id]) REFERENCES [migration_projects]([id]) ON DELETE CASCADE,
  CONSTRAINT [activity_feed_actor_fk]   FOREIGN KEY ([actor_id])   REFERENCES [users]([id])              ON DELETE SET NULL
);
GO

CREATE TABLE [approval_workflows] (
  [id]                 UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [project_id]         UNIQUEIDENTIFIER NULL,
  [job_id]             UNIQUEIDENTIFIER NULL,
  [name]               NVARCHAR(MAX)    NOT NULL,
  [description]        NVARCHAR(MAX)    NULL,
  [current_stage]      NVARCHAR(40)     NOT NULL DEFAULT 'technical_review'
                       CONSTRAINT [approval_workflows_stage_chk] CHECK ([current_stage] IN
                         ('technical_review','business_validation','security_review','final_approval')),
  [status]             NVARCHAR(40)     NOT NULL DEFAULT 'pending'
                       CONSTRAINT [approval_workflows_status_chk] CHECK ([status] IN
                         ('pending','in_review','approved','rejected','changes_requested')),
  [stages]             NVARCHAR(MAX)    NULL CHECK ([stages] IS NULL OR ISJSON([stages])=1),
  [requested_by]       UNIQUEIDENTIFIER NULL,
  [requested_at]       DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  [current_assignee]   UNIQUEIDENTIFIER NULL,
  [resolved_at]        DATETIME2(3)     NULL,
  [resolved_by]        UNIQUEIDENTIFIER NULL,
  [resolution_notes]   NVARCHAR(MAX)    NULL,
  [due_date]           DATETIME2(3)     NULL,
  [created_at]         DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  [updated_at]         DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [approval_workflows_project_fk]   FOREIGN KEY ([project_id])       REFERENCES [migration_projects]([id]) ON DELETE CASCADE,
  CONSTRAINT [approval_workflows_job_fk]       FOREIGN KEY ([job_id])           REFERENCES [conversion_jobs]([id])    ON DELETE CASCADE,
  CONSTRAINT [approval_workflows_requester_fk] FOREIGN KEY ([requested_by])     REFERENCES [users]([id])              ON DELETE SET NULL,
  -- Demoted: requester_fk already provides a users->approval_workflows SET NULL
  -- path; a second SET NULL path on the same table is disallowed by MSSQL.
  CONSTRAINT [approval_workflows_assignee_fk]  FOREIGN KEY ([current_assignee]) REFERENCES [users]([id])              ON DELETE NO ACTION
);
GO

CREATE TABLE [task_assignments] (
  [id]              UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [project_id]      UNIQUEIDENTIFIER NULL,
  [job_id]          UNIQUEIDENTIFIER NULL,
  [title]           NVARCHAR(MAX)    NOT NULL,
  [description]     NVARCHAR(MAX)    NULL,
  [priority]        NVARCHAR(20)     NOT NULL DEFAULT 'medium'
                    CONSTRAINT [task_assignments_priority_chk] CHECK ([priority] IN ('urgent','high','medium','low')),
  [status]          NVARCHAR(20)     NOT NULL DEFAULT 'todo'
                    CONSTRAINT [task_assignments_status_chk] CHECK ([status] IN ('todo','in_progress','blocked','completed','cancelled')),
  [assignee_id]     UNIQUEIDENTIFIER NULL,
  [assignee_name]   NVARCHAR(255)    NULL,
  [assigned_by]     UNIQUEIDENTIFIER NULL,
  [due_date]        DATETIME2(3)     NULL,
  [started_at]      DATETIME2(3)     NULL,
  [completed_at]    DATETIME2(3)     NULL,
  [entity_type]     NVARCHAR(40)     NULL,
  [entity_id]       UNIQUEIDENTIFIER NULL,
  [tags]            NVARCHAR(MAX)    NULL CHECK ([tags] IS NULL OR ISJSON([tags])=1),
  [created_at]      DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  [updated_at]      DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [task_assignments_project_fk]  FOREIGN KEY ([project_id])  REFERENCES [migration_projects]([id]) ON DELETE CASCADE,
  CONSTRAINT [task_assignments_job_fk]      FOREIGN KEY ([job_id])      REFERENCES [conversion_jobs]([id])    ON DELETE SET NULL,
  CONSTRAINT [task_assignments_assignee_fk] FOREIGN KEY ([assignee_id]) REFERENCES [users]([id])              ON DELETE SET NULL,
  CONSTRAINT [task_assignments_assigner_fk] FOREIGN KEY ([assigned_by]) REFERENCES [users]([id])              ON DELETE NO ACTION
);
GO

CREATE TABLE [migration_templates] (
  [id]                    UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [name]                  NVARCHAR(MAX)    NOT NULL,
  [description]           NVARCHAR(MAX)    NULL,
  [category]              NVARCHAR(40)     NOT NULL
                          CONSTRAINT [migration_templates_category_chk] CHECK ([category] IN
                            ('sales_dashboard','financial_reporting','healthcare_analytics','supply_chain','hr_analytics',
                             'marketing','operations','executive','custom')),
  [stage_checklist]       NVARCHAR(MAX)    NULL CHECK ([stage_checklist] IS NULL OR ISJSON([stage_checklist])=1),
  [expression_patterns]   NVARCHAR(MAX)    NULL CHECK ([expression_patterns] IS NULL OR ISJSON([expression_patterns])=1),
  [visual_mappings]       NVARCHAR(MAX)    NULL CHECK ([visual_mappings] IS NULL OR ISJSON([visual_mappings])=1),
  [data_model_patterns]   NVARCHAR(MAX)    NULL CHECK ([data_model_patterns] IS NULL OR ISJSON([data_model_patterns])=1),
  [estimated_duration]    NVARCHAR(40)     NULL,
  [complexity_level]      NVARCHAR(40)     NULL,
  [usage_count]           INT              NOT NULL DEFAULT 0,
  [rating]                INT              NULL,
  [created_by]            UNIQUEIDENTIFIER NULL,
  [is_public]             INT              NULL DEFAULT 1,
  [created_at]            DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  [updated_at]            DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [migration_templates_creator_fk] FOREIGN KEY ([created_by]) REFERENCES [users]([id]) ON DELETE SET NULL
);
GO

CREATE TABLE [expression_patterns] (
  [id]                  UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [name]                NVARCHAR(MAX)    NOT NULL,
  [category]            NVARCHAR(40)     NOT NULL,
  [subcategory]         NVARCHAR(40)     NULL,
  [qlik_pattern]        NVARCHAR(MAX)    NOT NULL,
  [dax_pattern]         NVARCHAR(MAX)    NOT NULL,
  [description]         NVARCHAR(MAX)    NULL,
  [qlik_example]        NVARCHAR(MAX)    NULL,
  [dax_example]         NVARCHAR(MAX)    NULL,
  [confidence_level]    NVARCHAR(20)     NOT NULL DEFAULT 'high'
                        CONSTRAINT [expression_patterns_confidence_chk] CHECK ([confidence_level] IN ('high','medium','low','manual')),
  [complexity]          NVARCHAR(20)     NULL,
  [notes]               NVARCHAR(MAX)    NULL,
  [caveats]             NVARCHAR(MAX)    NULL CHECK ([caveats] IS NULL OR ISJSON([caveats])=1),
  [usage_count]         INT              NOT NULL DEFAULT 0,
  [success_rate]        INT              NULL,
  [keywords]            NVARCHAR(MAX)    NULL CHECK ([keywords] IS NULL OR ISJSON([keywords])=1),
  [created_at]          DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  [updated_at]          DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

CREATE TABLE [user_behavior] (
  [id]               UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
  [user_id]          UNIQUEIDENTIFIER NULL,
  [session_id]       NVARCHAR(255)    NULL,
  [action_type]      NVARCHAR(40)     NOT NULL,
  [action_target]    NVARCHAR(MAX)    NULL,
  [action_data]      NVARCHAR(MAX)    NULL CHECK ([action_data] IS NULL OR ISJSON([action_data])=1),
  [project_id]       UNIQUEIDENTIFIER NULL,
  [migration_stage]  NVARCHAR(40)     NULL,
  [duration]         INT              NULL,
  [created_at]       DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [user_behavior_user_fk]    FOREIGN KEY ([user_id])    REFERENCES [users]([id])              ON DELETE CASCADE,
  CONSTRAINT [user_behavior_project_fk] FOREIGN KEY ([project_id]) REFERENCES [migration_projects]([id]) ON DELETE SET NULL
);
GO

-- ---------------------------------------------------------------------
-- SAML request cache + admin app settings
-- ---------------------------------------------------------------------
CREATE TABLE [saml_request_cache] (
  [key]        NVARCHAR(255)      NOT NULL PRIMARY KEY,
  [value]      NVARCHAR(MAX)      NOT NULL,
  [created_at] DATETIMEOFFSET(3)  NOT NULL DEFAULT SYSDATETIMEOFFSET()
);
CREATE INDEX [saml_request_cache_created_at_idx] ON [saml_request_cache]([created_at]);
GO

CREATE TABLE [app_settings] (
  [key]        NVARCHAR(255)      NOT NULL PRIMARY KEY,
  [value]      NVARCHAR(MAX)      NOT NULL,
  [updated_at] DATETIMEOFFSET(3)  NOT NULL DEFAULT SYSDATETIMEOFFSET(),
  [updated_by] UNIQUEIDENTIFIER   NULL
);
GO

-- ---------------------------------------------------------------------
-- Legacy chat models (shared/models/chat.ts) — IDENTITY PKs
-- ---------------------------------------------------------------------
CREATE TABLE [conversations] (
  [id]         INT           NOT NULL IDENTITY(1,1) PRIMARY KEY,
  [title]      NVARCHAR(MAX) NOT NULL,
  [created_at] DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

CREATE TABLE [messages] (
  [id]              INT           NOT NULL IDENTITY(1,1) PRIMARY KEY,
  [conversation_id] INT           NOT NULL,
  [role]            NVARCHAR(20)  NOT NULL,
  [content]         NVARCHAR(MAX) NOT NULL,
  [created_at]      DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [messages_conv_fk] FOREIGN KEY ([conversation_id]) REFERENCES [conversations]([id]) ON DELETE CASCADE
);
GO
