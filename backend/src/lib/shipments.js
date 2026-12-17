// Device shipments (שינועים): shared rules for routes/shipments.js and the
// unit lock in routes/devices.js.
// Lazy so unit tests can load the pure helpers without Supabase env vars.
const db = () => require('../supabase');

const ACTIVE_STATUSES = ['pending', 'not_received'];

// Israeli phone → wa.me digits (972…). Returns '' if nothing usable.
function normalizePhone(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('972')) return digits;
  if (digits.startsWith('0')) return '972' + digits.slice(1);
  return digits;
}

// Which user_devices claims change once a shipment is received.
//  receivedDeviceIds: device type ids of the shipped units
//  sourceRemainingDeviceIds: device type ids of units the source still holds after the move
//  fromUserId: null = warehouse (no claims to remove)
// → { add: ids to give the receiver, remove: ids to take from the source }
function claimChanges({ fromUserId, receivedDeviceIds, sourceRemainingDeviceIds }) {
  const add = [...new Set(receivedDeviceIds.filter(Boolean))];
  if (!fromUserId) return { add, remove: [] };
  const left = new Set(sourceRemainingDeviceIds);
  return { add, remove: add.filter(id => !left.has(id)) };
}

// unit_id → shipment row, for units in a pending / not_received shipment.
async function activeShipmentByUnit(unitIds) {
  let q = db()
    .from('device_shipment_units')
    .select('unit_id, device_shipments!inner(id, status, to_user_id)')
    .in('device_shipments.status', ACTIVE_STATUSES)
    .not('unit_id', 'is', null);
  if (unitIds) q = q.in('unit_id', unitIds);
  const { data, error } = await q;
  if (error) throw error;
  const map = new Map();
  for (const r of data || []) map.set(r.unit_id, r.device_shipments);
  return map;
}

// Marks a shipment received and moves its units. Idempotent: the conditional
// status update only succeeds once, so a double tap can't move units twice.
// Returns { ok: true } or { error, status }.
async function applyReceived(shipmentId, actorId, allowedFrom) {
  const { data: shipment, error: upErr } = await db()
    .from('device_shipments')
    .update({ status: 'received', resolved_at: new Date().toISOString(), resolved_by: actorId })
    .eq('id', shipmentId)
    .in('status', allowedFrom)
    .select('id, from_user_id, to_user_id')
    .maybeSingle();
  if (upErr) return { error: upErr.message, status: 500 };
  if (!shipment) return { error: 'השינוע כבר טופל או לא נמצא', status: 409 };

  const { data: rows, error: rowsErr } = await db()
    .from('device_shipment_units')
    .select('unit_id, device_id')
    .eq('shipment_id', shipmentId);
  if (rowsErr) return { error: rowsErr.message, status: 500 };

  const unitIds = rows.map(r => r.unit_id).filter(Boolean); // deleted units drop out
  if (unitIds.length) {
    const { error } = await db()
      .from('device_units')
      .update({ assigned_user_id: shipment.to_user_id })
      .in('id', unitIds);
    if (error) return { error: error.message, status: 500 };
  }

  let sourceRemaining = [];
  if (shipment.from_user_id) {
    const { data, error } = await db()
      .from('device_units')
      .select('device_id')
      .eq('assigned_user_id', shipment.from_user_id);
    if (error) return { error: error.message, status: 500 };
    sourceRemaining = data.map(r => r.device_id);
  }

  // Only types still in the catalog (a deleted type has no claim to keep)
  const { data: catalog, error: catErr } = await db().from('device_catalog').select('id');
  if (catErr) return { error: catErr.message, status: 500 };
  const inCatalog = new Set(catalog.map(c => c.id));

  const { add, remove } = claimChanges({
    fromUserId: shipment.from_user_id,
    receivedDeviceIds: rows.map(r => r.device_id).filter(id => inCatalog.has(id)),
    sourceRemainingDeviceIds: sourceRemaining,
  });
  if (add.length) {
    const { error } = await db()
      .from('user_devices')
      .upsert(add.map(device_id => ({ user_id: shipment.to_user_id, device_id })),
        { onConflict: 'user_id,device_id', ignoreDuplicates: true });
    if (error) return { error: error.message, status: 500 };
  }
  if (remove.length) {
    const { error } = await db()
      .from('user_devices')
      .delete()
      .eq('user_id', shipment.from_user_id)
      .in('device_id', remove);
    if (error) return { error: error.message, status: 500 };
  }
  return { ok: true };
}

module.exports = { ACTIVE_STATUSES, normalizePhone, claimChanges, activeShipmentByUnit, applyReceived };
