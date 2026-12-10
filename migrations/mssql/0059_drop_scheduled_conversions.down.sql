-- 0059 down — recreate `scheduled_conversions` (empty) exactly as created by
-- 0001_initial.sql. Data dropped by the up migration is NOT restored: rows
-- were inert (no executor ever consumed them) and untrusted as evidence.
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
