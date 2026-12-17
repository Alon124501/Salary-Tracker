-- Physical device units (one row per unit, tracked by serial number).
-- Admin-managed inventory; independent of user_devices (the employee's own
-- yes/no claim per device type). assigned_user_id NULL = in the warehouse (מחסן).
CREATE TABLE device_units (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id UUID NOT NULL REFERENCES device_catalog(id) ON DELETE CASCADE,
  serial_number TEXT,
  no_serial BOOLEAN NOT NULL DEFAULT false,
  assigned_user_id UUID REFERENCES profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX device_units_device_id_idx ON device_units (device_id);
CREATE INDEX device_units_assigned_user_id_idx ON device_units (assigned_user_id);

ALTER TABLE device_units ENABLE ROW LEVEL SECURITY;
CREATE POLICY "device_units_read" ON device_units FOR SELECT USING (auth.role() = 'authenticated');
CREATE POLICY "device_units_admin" ON device_units FOR ALL USING (auth.role() = 'service_role');

-- Backfill: one blank-serial unit per existing employee holding.
INSERT INTO device_units (device_id, assigned_user_id)
  SELECT device_id, user_id FROM user_devices;
