-- Activity-log entries get Red Book numbers too, from the same counter as every other record. Each line under an entry
-- names the RB number of the record it is about.
ALTER TABLE audit_events ADD COLUMN rb_id TEXT;

-- Number the entries already there, oldest first. The log is locked against edits, so unlock it for this one step.
ALTER TABLE audit_events DISABLE TRIGGER audit_events_locked;
DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN SELECT id FROM audit_events ORDER BY id LOOP
    UPDATE audit_events SET rb_id = rb_next_id() WHERE id = r.id;
  END LOOP;
END $$;
ALTER TABLE audit_events ENABLE TRIGGER audit_events_locked;

ALTER TABLE audit_events ALTER COLUMN rb_id SET DEFAULT rb_next_id(), ALTER COLUMN rb_id SET NOT NULL, ADD CONSTRAINT audit_events_rb_id UNIQUE (rb_id);
