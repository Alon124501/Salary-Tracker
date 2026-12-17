// Device shipments (שינועים): admin sends device units between employees by
// courier (Yair / WhatsApp) or Gett; the receiver confirms, then units move.
const express = require('express');
const supabase = require('../supabase');
const auth = require('../middleware/auth');
const adminAuth = require('../middleware/adminAuth');
const asyncHandler = require('../middleware/asyncHandler');
const { sendPushToUsers } = require('../lib/webPush');
const { ADMIN_PROFILE_ID } = require('../lib/adminContact');
const { ACTIVE_STATUSES, normalizePhone, activeShipmentByUnit, applyReceived } = require('../lib/shipments');

const router = express.Router();

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SETTING_KEYS = ['courier_whatsapp', 'warehouse_address'];
const PERSON = 'id, first_name, last_name, username, phone, address';
const SHIPMENT_SELECT = `id, from_user_id, to_user_id, method, pickup_at, needed_by, status, created_at, resolved_at, resolved_by,
  from_user:profiles!device_shipments_from_user_id_fkey(${PERSON}),
  to_user:profiles!device_shipments_to_user_id_fkey(${PERSON}),
  units:device_shipment_units(id, unit_id, device_id, device_name, serial_number)`;

const personName = p => (p ? `${p.first_name || ''} ${p.last_name || ''}`.trim() || p.username : 'מחסן');
const fmtWhen = iso => new Date(iso).toLocaleString('he-IL', {
  timeZone: 'Asia/Jerusalem', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit',
});
const unitsLabel = units => {
  const counts = {};
  for (const u of units) counts[u.device_name] = (counts[u.device_name] || 0) + 1;
  return Object.entries(counts).map(([n, c]) => (c > 1 ? `${n} ×${c}` : n)).join(', ');
};

async function readSettings() {
  const { data, error } = await supabase.from('app_settings').select('key, value').in('key', SETTING_KEYS);
  if (error) throw error;
  const out = { courier_whatsapp: '', warehouse_address: '' };
  for (const r of data || []) out[r.key] = r.value || '';
  return out;
}

// ── Admin ──────────────────────────────────────────────────────────────────

// GET /api/shipments/settings
router.get('/settings', auth, adminAuth, asyncHandler(async (req, res) => {
  res.json(await readSettings());
}));

// PUT /api/shipments/settings { courier_whatsapp, warehouse_address }
router.put('/settings', auth, adminAuth, asyncHandler(async (req, res) => {
  const rows = [];
  if (req.body.courier_whatsapp !== undefined) {
    const phone = normalizePhone(req.body.courier_whatsapp);
    if (req.body.courier_whatsapp && (phone.length < 11 || phone.length > 15))
      return res.status(400).json({ error: 'מספר וואטסאפ לא תקין' });
    rows.push({ key: 'courier_whatsapp', value: phone });
  }
  if (req.body.warehouse_address !== undefined) {
    const addr = String(req.body.warehouse_address || '').trim();
    if (addr.length > 300) return res.status(400).json({ error: 'כתובת ארוכה מדי' });
    rows.push({ key: 'warehouse_address', value: addr });
  }
  if (!rows.length) return res.status(400).json({ error: 'לא סופקו שדות' });
  const now = new Date().toISOString();
  const { error } = await supabase.from('app_settings').upsert(rows.map(r => ({ ...r, updated_at: now })));
  if (error) return res.status(500).json({ error: error.message });
  res.json(await readSettings());
}));

// GET /api/shipments — all shipments, newest first
router.get('/', auth, adminAuth, asyncHandler(async (req, res) => {
  const { data, error } = await supabase
    .from('device_shipments')
    .select(SHIPMENT_SELECT)
    .order('created_at', { ascending: false });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data || []);
}));

// POST /api/shipments { from_user_id|null, to_user_id, unit_ids[], method, pickup_at, needed_by }
router.post('/', auth, adminAuth, asyncHandler(async (req, res) => {
  const { from_user_id = null, to_user_id, unit_ids, method, pickup_at, needed_by } = req.body;
  if (from_user_id !== null && !UUID_RE.test(String(from_user_id))) return res.status(400).json({ error: 'מקור לא תקין' });
  if (!to_user_id || !UUID_RE.test(String(to_user_id))) return res.status(400).json({ error: 'יש לבחור עובד מקבל' });
  if (from_user_id === to_user_id) return res.status(400).json({ error: 'המקור והיעד זהים' });
  if (!['yair', 'gett'].includes(method)) return res.status(400).json({ error: 'יש לבחור דרך שינוע' });
  const when = new Date(needed_by);
  if (!needed_by || Number.isNaN(when.getTime())) return res.status(400).json({ error: 'יש לבחור מתי צריך להגיע' });
  const pickup = new Date(pickup_at);
  if (!pickup_at || Number.isNaN(pickup.getTime())) return res.status(400).json({ error: 'יש לבחור מתי לאסוף' });
  if (pickup > when) return res.status(400).json({ error: 'זמן האיסוף מאוחר מזמן ההגעה' });
  if (!Array.isArray(unit_ids) || unit_ids.length === 0 || unit_ids.length > 50 || !unit_ids.every(id => UUID_RE.test(String(id))))
    return res.status(400).json({ error: 'יש לבחור לפחות יחידה אחת' });
  const ids = [...new Set(unit_ids)];

  const { data: units, error: uErr } = await supabase
    .from('device_units')
    .select('id, device_id, serial_number, assigned_user_id, device_catalog(name)')
    .in('id', ids);
  if (uErr) return res.status(500).json({ error: uErr.message });
  if (units.length !== ids.length) return res.status(400).json({ error: 'יחידה לא נמצאה' });
  if (units.some(u => (u.assigned_user_id || null) !== from_user_id))
    return res.status(409).json({ error: 'חלק מהיחידות כבר אינן אצל המקור' });
  const locked = await activeShipmentByUnit(ids);
  if (locked.size) return res.status(409).json({ error: 'חלק מהיחידות כבר בשינוע' });

  const { data: people, error: pErr } = await supabase
    .from('profiles').select(PERSON).in('id', [to_user_id, from_user_id].filter(Boolean));
  if (pErr) return res.status(500).json({ error: pErr.message });
  const toUser = people.find(p => p.id === to_user_id);
  const fromUser = from_user_id ? people.find(p => p.id === from_user_id) : null;
  if (!toUser || (from_user_id && !fromUser)) return res.status(400).json({ error: 'עובד לא נמצא' });

  const { data: shipment, error: sErr } = await supabase
    .from('device_shipments')
    .insert({ from_user_id, to_user_id, method, pickup_at: pickup.toISOString(), needed_by: when.toISOString(), created_by: req.userId })
    .select('id')
    .single();
  if (sErr) return res.status(500).json({ error: sErr.message });

  const snap = units.map(u => ({
    shipment_id: shipment.id, unit_id: u.id, device_id: u.device_id,
    device_name: u.device_catalog?.name || 'מכשיר', serial_number: u.serial_number,
  }));
  const { error: suErr } = await supabase.from('device_shipment_units').insert(snap);
  if (suErr) {
    await supabase.from('device_shipments').delete().eq('id', shipment.id);
    return res.status(500).json({ error: suErr.message });
  }

  const what = unitsLabel(snap);
  const by = fmtWhen(when.toISOString());
  sendPushToUsers([to_user_id], { title: 'ציוד בדרך אליך', body: `${what} מ${personName(fromUser)} · עד ${by}. אשר/י קבלה באפליקציה.` }).catch(() => {});
  if (from_user_id) {
    sendPushToUsers([from_user_id], { title: 'איסוף ציוד ממך', body: `${what} ייאסף ממך ב-${fmtWhen(pickup.toISOString())} עבור ${personName(toUser)}` }).catch(() => {});
  }

  const { data: full, error: fErr } = await supabase.from('device_shipments').select(SHIPMENT_SELECT).eq('id', shipment.id).single();
  if (fErr) return res.status(500).json({ error: fErr.message });
  res.json(full);
}));

// POST /api/shipments/:id/cancel — no push (decided); units unlock
router.post('/:id/cancel', auth, adminAuth, asyncHandler(async (req, res) => {
  const { data, error } = await supabase
    .from('device_shipments')
    .update({ status: 'cancelled', resolved_at: new Date().toISOString(), resolved_by: req.userId })
    .eq('id', req.params.id)
    .in('status', ACTIVE_STATUSES)
    .select('id')
    .maybeSingle();
  if (error) return res.status(500).json({ error: error.message });
  if (!data) return res.status(409).json({ error: 'השינוע כבר טופל או לא נמצא' });
  res.json({ success: true });
}));

// POST /api/shipments/:id/mark-received — admin on the receiver's behalf
router.post('/:id/mark-received', auth, adminAuth, asyncHandler(async (req, res) => {
  const r = await applyReceived(req.params.id, req.userId, ACTIVE_STATUSES);
  if (r.error) return res.status(r.status).json({ error: r.error });
  res.json({ success: true });
}));

// ── Employee (receiver) ────────────────────────────────────────────────────

// GET /api/shipments/mine — my shipments waiting for confirmation
router.get('/mine', auth, asyncHandler(async (req, res) => {
  const { data, error } = await supabase
    .from('device_shipments')
    .select(`id, method, needed_by, status, created_at,
      from_user:profiles!device_shipments_from_user_id_fkey(first_name, last_name, username),
      units:device_shipment_units(id, device_name, serial_number)`)
    .eq('to_user_id', req.userId)
    .eq('status', 'pending')
    .order('needed_by', { ascending: true });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data || []);
}));

async function ownPending(req, res) {
  const { data, error } = await supabase
    .from('device_shipments').select('id, to_user_id, status').eq('id', req.params.id).maybeSingle();
  if (error) { res.status(500).json({ error: error.message }); return null; }
  if (!data) { res.status(404).json({ error: 'השינוע לא נמצא' }); return null; }
  if (data.to_user_id !== req.userId) { res.status(403).json({ error: 'אין הרשאה' }); return null; }
  return data;
}

// POST /api/shipments/:id/confirm — "קיבלתי"
router.post('/:id/confirm', auth, asyncHandler(async (req, res) => {
  if (!(await ownPending(req, res))) return;
  const r = await applyReceived(req.params.id, req.userId, ['pending']);
  if (r.error) return res.status(r.status).json({ error: r.error });
  res.json({ success: true });
}));

// POST /api/shipments/:id/reject — "לא קיבלתי": flag for admin, units stay put
router.post('/:id/reject', auth, asyncHandler(async (req, res) => {
  if (!(await ownPending(req, res))) return;
  const { data, error } = await supabase
    .from('device_shipments')
    .update({ status: 'not_received', resolved_at: new Date().toISOString(), resolved_by: req.userId })
    .eq('id', req.params.id)
    .eq('status', 'pending')
    .select('id, units:device_shipment_units(device_name), to_user:profiles!device_shipments_to_user_id_fkey(first_name, last_name, username)')
    .maybeSingle();
  if (error) return res.status(500).json({ error: error.message });
  if (!data) return res.status(409).json({ error: 'השינוע כבר טופל' });
  sendPushToUsers([ADMIN_PROFILE_ID], {
    title: 'שינוע לא התקבל',
    body: `${personName(data.to_user)} דיווח/ה שלא קיבל/ה: ${unitsLabel(data.units || [])}`,
  }).catch(() => {});
  res.json({ success: true });
}));

module.exports = router;
