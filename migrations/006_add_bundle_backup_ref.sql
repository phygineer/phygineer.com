ALTER TABLE experiments
  ADD COLUMN bundle_backup_record VARCHAR(32) DEFAULT NULL AFTER bundle_updated_at,
  ADD COLUMN bundle_backup_file VARCHAR(255) DEFAULT NULL AFTER bundle_backup_record;
