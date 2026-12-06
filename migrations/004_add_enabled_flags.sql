ALTER TABLE categories
  ADD COLUMN enabled TINYINT(1) NOT NULL DEFAULT 1 AFTER sort_order,
  ADD INDEX idx_categories_enabled (enabled);

ALTER TABLE experiments
  ADD COLUMN enabled TINYINT(1) NOT NULL DEFAULT 1 AFTER sort_order,
  ADD INDEX idx_experiments_enabled (enabled);
