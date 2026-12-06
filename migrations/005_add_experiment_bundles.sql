ALTER TABLE experiments
  ADD COLUMN bundle_entry VARCHAR(255) DEFAULT NULL AFTER enabled,
  ADD COLUMN bundle_updated_at TIMESTAMP NULL DEFAULT NULL AFTER bundle_entry;
