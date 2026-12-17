const express = require('express');
const nodemailer = require('nodemailer');
const supabase = require('../supabase');
const auth = require('../middleware/auth');
const adminAuth = require('../middleware/adminAuth');
const asyncHandler = require('../middleware/asyncHandler');
const { currentWeek } = require('../lib/equipmentWeek');
const { activeShipmentByUnit } = require('../lib/shipments');

const router = express.Router();

const { ADMIN_EMAIL } = require('../lib/adminContact');

async function sendRecapEmail(name, deviceNames, source) {
  const gmailUser = process.env.GMAIL_USER;
  const gmailPass = process.env.GMAIL_APP_PASSWORD;
  if (!gmailUser || !gmailPass) {
    console.error('[devices] Gmail credentials not configured, skipping recap email');
    return;
  }
  const transporter = nodemailer.createTransport({ service: 'gmail', auth: { user: gmailUser, pass: gmailPass } });
  const list = deviceNames.length ? deviceNames.join(', ') : '(לא דווח על ציוד)';
  try {
    await transporter.sendMail({
      from: `Medical Pay <${gmailUser}>`,
      to: ADMIN_EMAIL,
      subject: source === 'manual' ? `עדכון ציוד ידני — ${name}` : `סיכום ציוד — ${name}`,
      text: `${name} דיווח/ה על הציוד: ${list}`,
    });
  } catch (err) {
    console.error('[devices] Failed to send recap email:', err.message);
  }
}

// GET /api/devices/catalog — all authenticated
router.get('/catalog', auth, asyncHandler(async (req, res) => {
  const { data, error } = await supabase
    .from('device_catalog')
    .select('id, name, sort_order')
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data || []);
}));

// POST /api/devices/catalog — admin
router.post('/catalog', auth, adminAuth, asyncHandler(async (req, res) => {
  const { name } = req.body;
  if (!name?.trim()) return res.status(400).json({ error: 'נדרש שם' });

  const { data, error } = await supabase
    .from('device_catalog')
    .insert({ name: name.trim() })
    .select()
    .single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
}));

// DELETE /api/devices/catalog/:id — admin
router.delete('/catalog/:id', auth, adminAuth, asyncHandler(async (req, res) => {
  const { error } = await supabase
    .from('device_catalog')
    .delete()
    .eq('id', req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ success: true });
}));

// ── Device units (physical units by serial number) — admin ────────────────
const UNIT_SELECT = 'id, device_id, serial_number, no_serial, assigned_user_id, created_at';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Validates the editable unit fields present in body. Returns { updates } or { error }.
function parseUnitFields(body) {
  const updates = {};
  if (body.serial_number !== undefined) {
    if (body.serial_number !== null && typeof body.serial_number !== 'string')
      return { error: 'מספר סידורי לא תקין' };
    const serial = (body.serial_number || '').trim();
    if (serial.length > 100) return { error: 'מספר סידורי ארוך מדי' };
    updates.serial_number = serial || null;
    if (serial) updates.no_serial = false;
  }
  if (body.no_serial !== undefined && updates.no_serial === undefined) {
    updates.no_serial = body.no_serial === true;
    if (updates.no_serial) updates.serial_number = null;
  }
  if (body.assigned_user_id !== undefined) {
    if (body.assigned_user_id !== null && !UUID_RE.test(String(body.assigned_user_id)))
      return { error: 'מזהה עובד לא תקין' };
    updates.assigned_user_id = body.assigned_user_id || null;
  }
  return { updates };
}

// GET /api/devices/units — admin
router.get('/units', auth, adminAuth, asyncHandler(async (req, res) => {
  const { data, error } = await supabase
    .from('device_units')
    .select(UNIT_SELECT)
    .order('created_at', { ascending: true });
  if (error) return res.status(500).json({ error: error.message });
  // Units in an open shipment (שינוע) carry the receiver id so the UI can badge + lock them
  const inShipment = await activeShipmentByUnit();
  res.json((data || []).map(u => ({ ...u, in_shipment_to: inShipment.get(u.id)?.to_user_id || null })));
}));

// POST /api/devices/units — admin; assigned_user_id omitted/null = warehouse
router.post('/units', auth, adminAuth, asyncHandler(async (req, res) => {
  const { device_id } = req.body;
  if (!device_id || !UUID_RE.test(String(device_id))) return res.status(400).json({ error: 'נדרש מזהה מכשיר' });
  const { updates, error: vErr } = parseUnitFields(req.body);
  if (vErr) return res.status(400).json({ error: vErr });

  const { data, error } = await supabase
    .from('device_units')
    .insert({ device_id, ...updates })
    .select(UNIT_SELECT)
    .single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
}));

// PATCH /api/devices/units/:id — admin; edit serial / no_serial / holder (null = return to warehouse)
router.patch('/units/:id', auth, adminAuth, asyncHandler(async (req, res) => {
  const { updates, error: vErr } = parseUnitFields(req.body);
  if (vErr) return res.status(400).json({ error: vErr });
  if (Object.keys(updates).length === 0) return res.status(400).json({ error: 'לא סופקו שדות תקינים' });
  if (updates.assigned_user_id !== undefined && (await activeShipmentByUnit([req.params.id])).size)
    return res.status(409).json({ error: 'היחידה בשינוע — בטל/י את השינוע קודם' });

  const { data, error } = await supabase
    .from('device_units')
    .update(updates)
    .eq('id', req.params.id)
    .select(UNIT_SELECT)
    .maybeSingle();
  if (error) return res.status(500).json({ error: error.message });
  if (!data) return res.status(404).json({ error: 'יחידה לא נמצאה' });
  res.json(data);
}));

// DELETE /api/devices/units/:id — admin; permanent (lost/broken unit)
router.delete('/units/:id', auth, adminAuth, asyncHandler(async (req, res) => {
  if ((await activeShipmentByUnit([req.params.id])).size)
    return res.status(409).json({ error: 'היחידה בשינוע — בטל/י את השינוע קודם' });
  const { error } = await supabase.from('device_units').delete().eq('id', req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ success: true });
}));

// GET /api/devices/mine — authenticated employee
router.get('/mine', auth, asyncHandler(async (req, res) => {
  const week = currentWeek();
  const [{ data: devices, error: devErr }, { data: report, error: repErr }, { data: anyReport, error: anyErr }] = await Promise.all([
    supabase.from('user_devices').select('device_id').eq('user_id', req.userId),
    supabase.from('equipment_reports').select('id').eq('user_id', req.userId).eq('week', week).maybeSingle(),
    supabase.from('equipment_reports').select('submitted_at').eq('user_id', req.userId).order('submitted_at', { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (devErr) return res.status(500).json({ error: devErr.message });
  if (repErr) return res.status(500).json({ error: repErr.message });
  if (anyErr) return res.status(500).json({ error: anyErr.message });

  res.json({
    deviceIds: (devices || []).map(d => d.device_id),
    submittedThisWeek: !!report,
    everSubmitted: !!anyReport,
    lastSubmittedAt: anyReport?.submitted_at || null,
  });
}));

// POST /api/devices/report — authenticated employee
router.post('/report', auth, asyncHandler(async (req, res) => {
  const { deviceIds, source } = req.body;
  if (!Array.isArray(deviceIds)) return res.status(400).json({ error: 'נדרש מערך מזהי מכשירים' });

  const [{ data: profile, error: pErr }, { data: catalog, error: cErr }] = await Promise.all([
    supabase.from('profiles').select('first_name, last_name, username').eq('id', req.userId).single(),
    supabase.from('device_catalog').select('id, name'),
  ]);
  if (pErr) return res.status(500).json({ error: pErr.message });
  if (cErr) return res.status(500).json({ error: cErr.message });

  const catalogById = new Map((catalog || []).map(c => [c.id, c.name]));
  const validIds = deviceIds.filter(id => catalogById.has(id));

  const { error: delErr } = await supabase.from('user_devices').delete().eq('user_id', req.userId);
  if (delErr) {
    console.error('[devices/report] delete failed:', delErr);
    return res.status(500).json({ error: delErr.message });
  }

  if (validIds.length > 0) {
    const rows = validIds.map(device_id => ({ user_id: req.userId, device_id }));
    const { error: insErr } = await supabase.from('user_devices').insert(rows);
    if (insErr) {
      console.error('[devices/report] insert failed:', insErr);
      return res.status(500).json({ error: insErr.message });
    }
  }

  const week = currentWeek();
  const submittedAt = new Date().toISOString();
  const { error: repErr } = await supabase.from('equipment_reports')
    .upsert({ user_id: req.userId, week, submitted_at: submittedAt }, { onConflict: 'user_id,week' });
  if (repErr) {
    console.error('[devices/report] equipment_reports upsert failed:', repErr);
    return res.status(500).json({ error: repErr.message });
  }

  const name = `${profile.first_name || ''} ${profile.last_name || ''}`.trim() || profile.username;
  const deviceNames = validIds.map(id => catalogById.get(id));
  await sendRecapEmail(name, deviceNames, source);

  res.json({ success: true, week, submittedAt });
}));

module.exports = router;
