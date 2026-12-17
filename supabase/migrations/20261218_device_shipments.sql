-- Device shipments (שינועים): admin sends specific device units from an
-- employee or the warehouse (from_user_id NULL) to an employee, by courier
-- (Yair, via WhatsApp) or Gett. The receiver confirms in the app; only then
-- do the units move (device_units.assigned_user_id) and user_devices sync.

-- Small key/value store for admin settings (courier_whatsapp, warehouse_address).
CREATE TABLE app_settings (
  key TEXT PRIMARY KEY,
  value TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE device_shipments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  from_user_id UUID REFERENCES profiles(id) ON DELETE SET NULL,   -- NULL = מחסן
  to_user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  method TEXT NOT NULL CHECK (method IN ('yair', 'gett')),
  needed_by TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'received', 'not_received', 'cancelled')),
  created_by UUID REFERENCES profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ,
  resolved_by UUID REFERENCES profiles(id) ON DELETE SET NULL      -- receiver, or admin on their behalf
);

CREATE TABLE device_shipment_units (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_id UUID NOT NULL REFERENCES device_shipments(id) ON DELETE CASCADE,
  unit_id UUID REFERENCES device_units(id) ON DELETE SET NULL,
  -- snapshot so history survives unit/catalog deletes
  device_id UUID,
  device_name TEXT NOT NULL,
  serial_number TEXT
);

CREATE INDEX device_shipments_to_status_idx ON device_shipments (to_user_id, status);
CREATE INDEX device_shipments_status_idx ON device_shipments (status);
CREATE INDEX device_shipment_units_shipment_idx ON device_shipment_units (shipment_id);
CREATE INDEX device_shipment_units_unit_idx ON device_shipment_units (unit_id);

ALTER TABLE app_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "app_settings_read" ON app_settings FOR SELECT USING (auth.role() = 'authenticated');
CREATE POLICY "app_settings_admin" ON app_settings FOR ALL USING (auth.role() = 'service_role');

ALTER TABLE device_shipments ENABLE ROW LEVEL SECURITY;
CREATE POLICY "device_shipments_read" ON device_shipments FOR SELECT USING (auth.role() = 'authenticated');
CREATE POLICY "device_shipments_admin" ON device_shipments FOR ALL USING (auth.role() = 'service_role');

ALTER TABLE device_shipment_units ENABLE ROW LEVEL SECURITY;
CREATE POLICY "device_shipment_units_read" ON device_shipment_units FOR SELECT USING (auth.role() = 'authenticated');
CREATE POLICY "device_shipment_units_admin" ON device_shipment_units FOR ALL USING (auth.role() = 'service_role');

-- Pickup date+time (added same day; nullable so the column add is safe).
ALTER TABLE device_shipments ADD COLUMN pickup_at TIMESTAMPTZ;
