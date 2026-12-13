const nodemailer = require('nodemailer');
const { z } = require('zod');
const Anthropic = require('@anthropic-ai/sdk');
const supabase = require('../supabase');
const { sendPushToUsers } = require('./webPush');
const { graphConfigured, sendMail } = require('./msGraph');
const { ADMIN_EMAIL, ADMIN_PROFILE_ID } = require('./adminContact');

// Supplier reorder agent. A rule decides WHEN to reorder (stock_qty <= reorder_threshold);
// Claude only SUGGESTS a quantity from recent consumption. Drafts are never sent to a
// supplier automatically — an admin approves each one from the dashboard.

const HISTORY_DAYS = 90;
const AI_MODEL = 'claude-opus-5-5';
// Supplier-facing name: suppliers know the company (MPCHECK), not the app (Medical Pay)
const COMPANY_NAME = 'MPCHECK';
const SIGNATURE_NAME = 'אלון מועלם';

const anthropic = process.env.ANTHROPIC_API_KEY
  ? new Anthropic({ timeout: 60_000, maxRetries: 1 })
  : null;

function supplierKey(item) {
  return item.supplier_email || item.supplier_whatsapp || item.supplier_company_id
    || item.supplier_contact_name || 'ספק לא מוגדר';
}

function mailTransport() {
  const gmailUser = process.env.GMAIL_USER;
  const gmailPass = process.env.GMAIL_APP_PASSWORD;
  if (!gmailUser || !gmailPass) return null;
  return {
    from: `Medical Pay <${gmailUser}>`,
    transporter: nodemailer.createTransport({ service: 'gmail', auth: { user: gmailUser, pass: gmailPass } }),
  };
}

// Stock-unit consumption per catalog item per week, from fulfilled employee orders.
async function loadConsumption(catalogIds) {
  const since = new Date(Date.now() - HISTORY_DAYS * 86400_000).toISOString();
  const { data, error } = await supabase
    .from('equipment_orders')
    .select('items, completed_at')
    .eq('status', 'completed')
    .gte('completed_at', since);
  if (error) throw new Error(error.message);

  const byItem = Object.fromEntries(catalogIds.map(id => [id, {}]));
  for (const order of data || []) {
    const week = Math.floor((Date.now() - new Date(order.completed_at).getTime()) / (7 * 86400_000));
    for (const line of order.items || []) {
      if (!byItem[line.catalog_id]) continue;
      byItem[line.catalog_id][week] = (byItem[line.catalog_id][week] || 0) + Number(line.quantity || 0);
    }
  }
  const weeks = Math.ceil(HISTORY_DAYS / 7);
  // index 0 = oldest week, last = current week
  return Object.fromEntries(Object.entries(byItem).map(([id, w]) =>
    [id, Array.from({ length: weeks }, (_, i) => w[weeks - 1 - i] || 0)]));
}

const SuggestionSchema = z.object({
  suggested_boxes: z.number().int().positive(),
  reason: z.string().min(1).max(500),
});

const SUGGESTION_JSON_SCHEMA = {
  type: 'object',
  properties: {
    suggested_boxes: { type: 'integer', description: 'כמות הקרטונים המומלצת להזמנה' },
    reason: { type: 'string', description: 'הסבר קצר בעברית (משפט או שניים)' },
  },
  required: ['suggested_boxes', 'reason'],
  additionalProperties: false,
};

// Draft quantity when the AI can't suggest one; the admin reviews every draft before sending anyway
const FALLBACK_QTY_BOXES = 1;

// Returns { suggested_boxes, reason } or null (no key, no history, API failure, refusal).
// Null means the draft line starts at FALLBACK_QTY_BOXES.
async function suggestQuantity(item, weeklyUsage) {
  if (!anthropic) return null;
  if (!weeklyUsage.some(n => n > 0)) return null;

  const unitsPerBox = item.stock_unit === 'unit' ? (item.units_per_box || 1) : 1;
  const prompt = [
    'אתה עוזר לניהול מלאי ציוד רפואי מתכלה בחברה קטנה. החלט כמה קרטונים להזמין מהספק.',
    `פריט: ${item.name}`,
    `יחידת מלאי: ${item.stock_unit === 'unit' ? 'יחידה בודדת' : 'קרטון'}`,
    `יחידות בקרטון: ${unitsPerBox}`,
    `מלאי נוכחי (ביחידות מלאי): ${item.stock_qty}`,
    `סף הזמנה חוזרת (ביחידות מלאי): ${item.reorder_threshold}`,
    `צריכה שבועית ב-${weeklyUsage.length} השבועות האחרונים (ביחידות מלאי, מהישן לחדש): ${weeklyUsage.join(', ')}`,
    '',
    'המטרה: מלאי שיספיק לכ-4 שבועות קדימה מעל הסף, בלי להזמין יותר מדי.',
    'כתוב את ההסבר בעברית.',
  ].join('\n');

  try {
    const response = await anthropic.beta.messages.create({
      model: AI_MODEL,
      max_tokens: 4000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: {
        effort: 'low',
        format: { type: 'json_schema', schema: SUGGESTION_JSON_SCHEMA },
      },
      messages: [{ role: 'user', content: prompt }],
    });
    if (response.stop_reason !== 'end_turn') {
      console.error('[reorder] AI suggestion stopped early:', response.stop_reason);
      return null;
    }
    const text = response.content.find(b => b.type === 'text')?.text;
    const parsed = SuggestionSchema.safeParse(JSON.parse(text));
    if (!parsed.success) {
      console.error('[reorder] AI suggestion failed validation:', parsed.error.issues[0]?.message);
      return null;
    }
    return parsed.data;
  } catch (err) {
    if (err instanceof Anthropic.APIError) {
      console.error(`[reorder] AI suggestion API error ${err.status}:`, err.message);
    } else {
      console.error('[reorder] AI suggestion failed:', err.message);
    }
    return null;
  }
}

// Run manually from the admin dashboard ("בדוק מלאי עכשיו"). Finds every item at or under its
// threshold, drafts orders (one per supplier) for those not already in an open supplier order,
// and — when anything is low — emails ADMIN_EMAIL and pushes to ADMIN_PROFILE_ID.
// Returns { low: [{ id, name, stock_qty, reorder_threshold, status: 'new'|'open' }],
//           drafted: [{ order_id, supplier_key, items }] }.
async function runStockCheck() {
  const { data: catalog, error: catErr } = await supabase
    .from('equipment_catalog')
    .select('*')
    .not('reorder_threshold', 'is', null);
  if (catErr) throw new Error(catErr.message);

  const lowItems = (catalog || []).filter(i =>
    i.stock_qty <= i.reorder_threshold);
  if (!lowItems.length) return { low: [], drafted: [] };

  const { alreadyOrdered, drafted } = await draftOrders(lowItems);
  const low = lowItems.map(i => ({
    id: i.id,
    name: i.name,
    stock_qty: i.stock_qty,
    reorder_threshold: i.reorder_threshold,
    status: alreadyOrdered.has(i.id) ? 'open' : 'new',
  }));

  await notifyAdmin(low);
  return { low, drafted };
}

async function draftOrders(low) {
  // Skip items already in a draft or sent (not yet received) order
  const { data: openOrders, error: openErr } = await supabase
    .from('supplier_orders')
    .select('id, supplier_key, status, supplier_order_items(catalog_id)')
    .in('status', ['draft', 'sent']);
  if (openErr) throw new Error(openErr.message);

  const alreadyOrdered = new Set(
    (openOrders || []).flatMap(o => o.supplier_order_items.map(i => i.catalog_id)));
  const toOrder = low.filter(i => !alreadyOrdered.has(i.id));
  if (!toOrder.length) return { alreadyOrdered, drafted: [] };

  const consumption = await loadConsumption(toOrder.map(i => i.id));

  const groups = new Map();
  for (const item of toOrder) {
    const key = supplierKey(item);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }

  const drafted = [];
  for (const [key, items] of groups) {
    let orderId = (openOrders || []).find(o => o.status === 'draft' && o.supplier_key === key)?.id;
    if (!orderId) {
      const s = items[0];
      const { data: order, error } = await supabase
        .from('supplier_orders')
        .insert({
          supplier_key: key,
          supplier_contact_name: s.supplier_contact_name,
          supplier_email: s.supplier_email,
          supplier_whatsapp: s.supplier_whatsapp,
          supplier_phone: s.supplier_phone,
          supplier_company_id: s.supplier_company_id,
        })
        .select('id')
        .single();
      if (error) throw new Error(error.message);
      orderId = order.id;
    }

    const lines = await Promise.all(items.map(async item => {
      const ai = await suggestQuantity(item, consumption[item.id] || []);
      return {
        order_id: orderId,
        catalog_id: item.id,
        name: item.name,
        sku: item.sku,
        rule_qty_boxes: FALLBACK_QTY_BOXES,
        ai_qty_boxes: ai?.suggested_boxes ?? null,
        ai_reason: ai?.reason ?? null,
        qty_boxes: ai?.suggested_boxes ?? FALLBACK_QTY_BOXES,
        unit_price_incl_vat: item.price_incl_vat,
      };
    }));

    const { error: itemsErr } = await supabase.from('supplier_order_items').insert(lines);
    if (itemsErr) throw new Error(itemsErr.message);
    drafted.push({ order_id: orderId, supplier_key: key, items: lines.map(l => l.name) });
  }

  return { alreadyOrdered, drafted };
}

const badRequest = (msg) => Object.assign(new Error(msg), { status: 400 });

// Manual order: the admin picks a supplier and the exact lines they want. The supplier's open
// draft (same supplier_key as the stock check uses) is synced to them: quantities are replaced,
// unticked lines of this supplier's products are removed, new ones added. An empty selection cancels the
// draft. Returns { orderId } or { cancelled: true }. No AI, no notification.
async function setManualDraft(supplierId, snapshot, lines) {
  const key = supplierKey(snapshot);
  const ids = lines.map(l => l.catalog_id);

  let catalog = [];
  if (ids.length) {
    const { data, error } = await supabase
      .from('equipment_catalog')
      .select('id, name, sku, supplier_id, price_incl_vat')
      .in('id', ids);
    if (error) throw new Error(error.message);
    catalog = data || [];
    if (catalog.length !== ids.length) throw badRequest('מוצר לא נמצא בקטלוג');
    if (catalog.some(c => c.supplier_id !== supplierId)) throw badRequest('מוצר לא שייך לספק הנבחר');
  }
  const byId = new Map(catalog.map(c => [c.id, c]));

  const { data: drafts, error: draftErr } = await supabase
    .from('supplier_orders')
    .select('id, supplier_order_items(id, catalog_id)')
    .eq('status', 'draft')
    .eq('supplier_key', key)
    .order('created_at', { ascending: true })
    .limit(1);
  if (draftErr) throw new Error(draftErr.message);
  const draft = drafts?.[0];

  if (!draft && !lines.length) throw badRequest('לא נבחרו מוצרים');

  let orderId = draft?.id;
  if (!orderId) {
    const { data: order, error } = await supabase
      .from('supplier_orders')
      .insert({ supplier_key: key, ...snapshot })
      .select('id')
      .single();
    if (error) throw new Error(error.message);
    orderId = order.id;
  }

  const existing = draft?.supplier_order_items || [];
  const wanted = new Map(lines.map(l => [l.catalog_id, l.qty_boxes]));
  const existingIds = new Set(existing.map(i => i.catalog_id));

  // Unticked lines go, but only for products linked to this supplier (the ones the admin saw in
  // the picker). Lines for deleted products or legacy items without supplier_id stay.
  const { data: linked, error: linkedErr } = await supabase
    .from('equipment_catalog').select('id').eq('supplier_id', supplierId);
  if (linkedErr) throw new Error(linkedErr.message);
  const linkedIds = new Set((linked || []).map(c => c.id));
  const toDelete = existing
    .filter(i => linkedIds.has(i.catalog_id) && !wanted.has(i.catalog_id))
    .map(i => i.id);
  if (toDelete.length) {
    const { error } = await supabase.from('supplier_order_items').delete().in('id', toDelete);
    if (error) throw new Error(error.message);
  }

  for (const item of existing) {
    if (!item.catalog_id || !wanted.has(item.catalog_id)) continue;
    const { error } = await supabase
      .from('supplier_order_items')
      .update({ qty_boxes: wanted.get(item.catalog_id) })
      .eq('id', item.id);
    if (error) throw new Error(error.message);
  }

  const toInsert = lines
    .filter(l => !existingIds.has(l.catalog_id))
    .map(l => {
      const c = byId.get(l.catalog_id);
      return {
        order_id: orderId,
        catalog_id: c.id,
        name: c.name,
        sku: c.sku,
        rule_qty_boxes: l.qty_boxes,
        ai_qty_boxes: null,
        ai_reason: null,
        qty_boxes: l.qty_boxes,
        unit_price_incl_vat: c.price_incl_vat,
      };
    });
  if (toInsert.length) {
    const { error } = await supabase.from('supplier_order_items').insert(toInsert);
    if (error) throw new Error(error.message);
  }

  const remaining = existing.length - toDelete.length + toInsert.length;
  if (!remaining) {
    const { error } = await supabase
      .from('supplier_orders').update({ status: 'cancelled' }).eq('id', orderId).eq('status', 'draft');
    if (error) throw new Error(error.message);
    return { cancelled: true };
  }
  return { orderId };
}

const LOW_STATUS_LABEL = { new: 'טיוטה חדשה', open: 'כבר בהזמנה פתוחה' };

// Push (short) + email (full list) to the one admin. Failures are logged, never thrown:
// the drafts already exist and the dashboard shows the same list.
async function notifyAdmin(low) {
  if (!low.length) return;
  const names = low.map(i => i.name);
  const shown = names.slice(0, 3).join(', ');
  const pushBody = `${low.length} פריטים מתחת לסף: ${shown}${names.length > 3 ? ' ועוד' : ''}`;

  await sendPushToUsers([ADMIN_PROFILE_ID], { title: 'מלאי נמוך', body: pushBody.slice(0, 120) })
    .catch(err => console.error('[reorder] push failed:', err.message));

  const mail = mailTransport();
  if (!mail) return;
  const lines = low.map(i =>
    `• ${i.name} — במלאי ${i.stock_qty}, סף ${i.reorder_threshold} (${LOW_STATUS_LABEL[i.status]})`).join('\n');
  try {
    await mail.transporter.sendMail({
      from: mail.from,
      to: ADMIN_EMAIL,
      subject: `מלאי נמוך — ${low.length} פריטים מתחת לסף`,
      text: `הפריטים הבאים נמצאים במלאי מתחת לסף או בדיוק בסף:\n\n${lines}\n\nטיוטות הזמנה מחכות לאישור בלשונית "ספקים" בלוח הניהול.`,
    });
  } catch (err) {
    console.error('[reorder] admin email failed:', err.message);
  }
}

function buildOrderText(order, items) {
  const greeting = order.supplier_contact_name ? `שלום ${order.supplier_contact_name},` : 'שלום,';
  const lines = items.map(i =>
    `• ${i.name}${i.sku ? ` (מק״ט ${i.sku})` : ''} — כמות: ${i.qty_boxes}`);
  return [greeting, '', 'נבקש להזמין את הפריטים הבאים:', ...lines, '', 'תודה,', SIGNATURE_NAME, COMPANY_NAME].join('\n');
}

// Order number in the subject lets the reply check match a supplier's reply to its order
function orderSubject(order) {
  return `הזמנת ציוד #${order.order_number} — ${COMPANY_NAME}`;
}

// customText: the message as the admin edited it in the send dialog; falls back to the generated text.
// Sent from alonm@mpcheck.co.il via Microsoft Graph once the MS_* env vars exist, else from Gmail.
async function sendOrderEmail(order, items, customText) {
  if (!order.supplier_email) throw new Error('לספק אין כתובת אימייל');
  const subject = orderSubject(order);
  const text = customText || buildOrderText(order, items);

  if (graphConfigured()) {
    await sendMail({
      to: order.supplier_email,
      replyTo: process.env.SUPPLIER_SENDER_EMAIL,
      subject,
      text,
    });
    return;
  }

  const mail = mailTransport();
  if (!mail) throw new Error('GMAIL_USER או GMAIL_APP_PASSWORD אינם מוגדרים');
  await mail.transporter.sendMail({
    from: `${COMPANY_NAME} <${process.env.GMAIL_USER}>`,
    to: order.supplier_email,
    cc: ADMIN_EMAIL,
    replyTo: ADMIN_EMAIL,
    subject,
    text,
  });
}

module.exports = { runStockCheck, setManualDraft, suggestQuantity, buildOrderText, sendOrderEmail, supplierKey, anthropic, AI_MODEL };
