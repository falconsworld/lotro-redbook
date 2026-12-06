-- Activity-log entries no longer take Red Book numbers: those are for records only. Each entry is numbered from the
-- log's own counter instead, shown as L and six digits (L000123). The RB numbers they had are retired, never reused.
ALTER TABLE audit_events DROP COLUMN rb_id;
