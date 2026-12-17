import { useState, useEffect, useRef, useCallback } from 'react';
import axios from 'axios';
import { motion } from 'motion/react';
import api from '../api.js';
import { useFetch } from '../hooks/useFetch.js';
import { useSwipeableTabs } from '../hooks/useSwipeableTabs.js';
import ScrollTabs from '../components/ScrollTabs.jsx';
import SwipeableTabsGroup from '../components/SwipeableTabsGroup.jsx';
import AnimatedModal from '../components/AnimatedModal.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { formatDate } from '../utils/date.js';
import { copyText } from '../utils/copyText.js';
import MonthlyRecap from '../components/MonthlyRecap.jsx';
import ScreeningSurveysAdmin from '../components/ScreeningSurveysAdmin.jsx';
import { ListSkeleton, Bone } from '../components/Skeleton.jsx';
import DeviceShipmentsAdmin from '../components/DeviceShipmentsAdmin.jsx';
import { formatPhone } from '../utils/phone.js';

function activityColor(shiftsPerWeek) {
  const n = parseInt(shiftsPerWeek, 10);
  if (!n || n <= 2) return 'bg-red-100 text-red-700';
  if (n <= 4)       return 'bg-yellow-100 text-yellow-700';
  return 'bg-green-100 text-green-700';
}

// Serial-number label for a physical device unit: value, "ללא מספר" (admin marked none), or red "חסר".
function UnitSerialBadge({ unit }) {
  if (unit.serial_number) return <span className="text-sm font-semibold text-slate-800 break-all" dir="ltr">{unit.serial_number}</span>;
  if (unit.no_serial) return <span className="text-xs font-semibold text-slate-400">ללא מספר סידורי</span>;
  return <span className="text-xs font-bold px-2 py-0.5 rounded-lg bg-red-100 text-red-600">חסר מספר סידורי</span>;
}

// One unit row: serial (click to edit), "ללא מספר" toggle, holder label, plus caller-supplied action buttons.
function DeviceUnitRow({ unit, holder, onPatch, children }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(unit.serial_number || '');
  function save() {
    const v = value.trim();
    setEditing(false);
    if (v !== (unit.serial_number || '')) onPatch({ serial_number: v });
  }
  return (
    <div className="flex items-center gap-2 py-2 border-b border-slate-50 last:border-0">
      <div className="flex-1 min-w-0">
        {editing ? (
          <input
            autoFocus
            value={value}
            maxLength={100}
            dir="ltr"
            onChange={e => setValue(e.target.value)}
            onBlur={save}
            onKeyDown={e => { if (e.key === 'Enter') save(); if (e.key === 'Escape') { setValue(unit.serial_number || ''); setEditing(false); } }}
            placeholder="מספר סידורי"
            className="w-full px-2 py-1 text-sm rounded-lg border border-slate-200 focus:border-brand-purple/50 focus:outline-none"
          />
        ) : (
          <button type="button" onClick={() => { setValue(unit.serial_number || ''); setEditing(true); }} className="flex items-center gap-1 text-right" title="עריכת מספר סידורי">
            <UnitSerialBadge unit={unit} />
            <span className="material-symbols-outlined text-sm text-slate-300">edit</span>
          </button>
        )}
        <div className="flex items-center gap-3 mt-0.5">
          {holder && <span className="text-[11px] text-slate-400">{holder}</span>}
          {unit.in_shipment_to && <ShipmentBadge />}
          {!unit.serial_number && (
            <label className="flex items-center gap-1 text-[11px] text-slate-500 cursor-pointer">
              <input type="checkbox" checked={!!unit.no_serial} onChange={e => onPatch({ no_serial: e.target.checked })} />
              אין למכשיר מספר סידורי
            </label>
          )}
        </div>
      </div>
      {/* Units in an open shipment are locked: no reassign / delete until it's resolved */}
      {!unit.in_shipment_to && children}
    </div>
  );
}

function ShipmentBadge() {
  return (
    <span className="inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-sky-100 text-sky-700">
      <span className="material-symbols-outlined text-[12px]">local_shipping</span>בשינוע
    </span>
  );
}

const TABS = [
  // short = label in the mobile side rail (narrow column)
  { id: 'directory',    label: 'מדריך עובדים', short: 'עובדים',  icon: 'people' },
  { id: 'equipment',    label: 'ציוד',          short: 'ציוד',    icon: 'medical_services' },
  { id: 'reports',       label: 'דוחות',         short: 'דוחות',   icon: 'assignment' },
  { id: 'notifications', label: 'התראות',        short: 'התראות',  icon: 'notifications' },
  { id: 'faq',           label: 'פורטל',         short: 'פורטל',   icon: 'hub' },
  { id: 'eq_orders',     label: 'הזמנות',        short: 'הזמנות',  icon: 'inventory' },
  { id: 'timeoff',       label: 'חופשות',        short: 'חופשות',  icon: 'event_busy' },
  { id: 'recap',         label: 'סיכום חודשי',   short: 'סיכום',   icon: 'insights' },
  { id: 'screening_surveys', label: 'ימי סקר',  short: 'ימי סקר', icon: 'how_to_vote' },
];

const TIME_OFF_CATEGORY_LABELS = { vacation: 'חופשה', sick: 'מחלה', other: 'אחר' };

const FAQ_CATEGORIES = [
  { id: 'insurance', label: 'בדיקות ביטוח' },
  { id: 'screening', label: 'בדיקות סקר' },
];

function nowMonth() {
  return new Date().toISOString().slice(0, 7);
}

function prevMonth() {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth() - 1, 15).toISOString().slice(0, 7);
}

function Field({ label, value, onChange, type = 'text', dir, placeholder, step, disabled }) {
  return (
    <div>
      <label className="block text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-1">{label}</label>
      <input
        type={type}
        value={value}
        onChange={e => onChange(e.target.value)}
        dir={dir}
        placeholder={placeholder || label}
        step={step}
        disabled={disabled}
        className="w-full px-3 py-2.5 text-sm rounded-xl border border-slate-200 focus:border-brand-purple/50 focus:outline-none bg-white disabled:bg-slate-50 disabled:text-slate-500"
      />
    </div>
  );
}

export default function AdminDashboard() {
  const showToast = useToast();
  // Deep link support (e.g. WhatsApp recap link: /admin?tab=recap&month=2026-09)
  const [urlParams] = useState(() => new URLSearchParams(window.location.search));
  const [activeTab, setActiveTab] = useState(() =>
    TABS.some(t => t.id === urlParams.get('tab')) ? urlParams.get('tab') : 'directory');
  const { panelMotionProps } = useSwipeableTabs({
    tabKeys: TABS.map(t => t.id),
    activeKey: activeTab,
    onSwipe: setActiveTab,
  });

  // Mobile side rail: keep the active tab visible inside the rail when it scrolls (small phones)
  const railRef = useRef(null);
  const railItemRefs = useRef({});
  useEffect(() => {
    const rail = railRef.current, item = railItemRefs.current[activeTab];
    if (!rail || !item) return;
    const top = item.offsetTop, bottom = top + item.offsetHeight;
    if (top < rail.scrollTop || bottom > rail.scrollTop + rail.clientHeight)
      rail.scrollTo({ top: top - rail.clientHeight / 2 + item.offsetHeight / 2, behavior: 'smooth' });
  }, [activeTab]);

  const { data: users = [], setData: setUsers, loading, error, reload: loadUsers } =
    useFetch('/admin/users');

  // Portal tab state
  const [portalSubTab, setPortalSubTab] = useState('faq');
  // FAQ sub-tab
  const { data: faqItems = { insurance: [], screening: [] }, setData: setFaqItems,
          loading: faqLoading, reload: loadFaq } =
    useFetch('/faq', { enabled: activeTab === 'faq' });
  const [faqCategory, setFaqCategory] = useState('insurance');
  const [addingFaq, setAddingFaq] = useState(false);
  const [newFaqQ, setNewFaqQ] = useState('');
  const [newFaqA, setNewFaqA] = useState('');
  const [editingFaqId, setEditingFaqId] = useState(null);
  const [editFaqQ, setEditFaqQ] = useState('');
  const [editFaqA, setEditFaqA] = useState('');
  const [faqSaving, setFaqSaving] = useState(false);
  // Apps sub-tab
  const { data: appCreds = [], setData: setAppCreds, loading: appCredsLoading, reload: loadAppCreds } =
    useFetch('/portal/credentials', { enabled: activeTab === 'faq' });
  const [addingApp, setAddingApp] = useState(false);
  const [newAppName, setNewAppName] = useState('');
  const [newAppUser, setNewAppUser] = useState('');
  const [newAppPass, setNewAppPass] = useState('');
  const [newAppImage, setNewAppImage] = useState(null);
  const [editingAppId, setEditingAppId] = useState(null);
  const [editAppName, setEditAppName] = useState('');
  const [editAppUser, setEditAppUser] = useState('');
  const [editAppPass, setEditAppPass] = useState('');
  const [editAppImage, setEditAppImage] = useState(null);
  const [appSaving, setAppSaving] = useState(false);

  // Contacts sub-tab
  const { data: contacts = [], setData: setContacts, loading: contactsLoading, reload: loadContacts } =
    useFetch('/contacts', { enabled: activeTab === 'faq' });
  const [addingContact, setAddingContact] = useState(false);
  const [newContact, setNewContact] = useState({ name: '', title: '', phone: '' });
  const [editingContactId, setEditingContactId] = useState(null);
  const [editContact, setEditContact] = useState({ name: '', title: '', phone: '' });
  const [contactSaving, setContactSaving] = useState(false);

  // Videos sub-tab
  const { data: tutorialVideos = [], setData: setTutorialVideos, loading: tutorialsLoading } =
    useFetch('/tutorials', { enabled: activeTab === 'faq' });
  const [addingVideo, setAddingVideo] = useState(false);
  const [newVideoTitle, setNewVideoTitle] = useState('');
  const [newVideoDeviceId, setNewVideoDeviceId] = useState('');
  const [newVideoDeviceOther, setNewVideoDeviceOther] = useState('');
  const [newVideoDesc, setNewVideoDesc] = useState('');
  const [newVideoSourceType, setNewVideoSourceType] = useState('upload');
  const [newVideoFile, setNewVideoFile] = useState(null);
  const [newVideoUrl, setNewVideoUrl] = useState('');
  const [videoSaving, setVideoSaving] = useState(false);
  const [editingVideoId, setEditingVideoId] = useState(null);
  const [editVideoTitle, setEditVideoTitle] = useState('');
  const [editVideoDeviceId, setEditVideoDeviceId] = useState('');
  const [editVideoDeviceOther, setEditVideoDeviceOther] = useState('');
  const [editVideoDesc, setEditVideoDesc] = useState('');

  // Reports state
  const [reportMonth, setReportMonth] = useState(nowMonth);
  const [reportSummary, setReportSummary] = useState(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [downloadingId, setDownloadingId] = useState(null);
  const [approvingId, setApprovingId] = useState(null);
  const [approveMsgs, setApproveMsgs] = useState({});
  const [reportSubTab, setReportSubTab] = useState('summary');
  const { data: cancelReasons = [], loading: cancelReasonsLoading, reload: loadCancelReasons } =
    useFetch('/cancellation-reasons', { enabled: activeTab === 'reports' && reportSubTab === 'cancel_reasons' });
  const [newReasonLabel, setNewReasonLabel] = useState('');
  const [editingReasonId, setEditingReasonId] = useState(null);
  const [editReasonLabel, setEditReasonLabel] = useState('');
  const { data: otherTestTypes = [], loading: otherTestTypesLoading, reload: loadOtherTestTypes } =
    useFetch('/other-test-types', { enabled: activeTab === 'reports' && reportSubTab === 'other_tests' });
  const [newOtherTypeLabel, setNewOtherTypeLabel] = useState('');
  const [editingOtherTypeId, setEditingOtherTypeId] = useState(null);
  const [editOtherTypeLabel, setEditOtherTypeLabel] = useState('');

  // Notifications tab state
  const { data: notifList = [], setData: setNotifList, loading: notifLoading, reload: loadNotifications } =
    useFetch('/notifications/admin/all', { enabled: activeTab === 'notifications' });
  const [notifForm, setNotifForm] = useState({
    title: '',
    content: '',
    requires_approval: false,
    sendMode: 'now',         // 'now' | 'schedule'
    scheduled_for: '',        // datetime-local string
    isRecurring: false,
    recurrence_days: [],      // int[] e.g. [0, 2]
    recurrence_time: '12:00', // "HH:MM" Israel time
    documentMode: 'none',    // 'none' | 'upload' | 'link'
    documentFile: null,       // File object
    documentExternalUrl: '',
    force_view_document: false,
  });
  const docFileInputRef = useRef(null);
  const [notifSubmitting, setNotifSubmitting] = useState(false);
  const [notifError, setNotifError] = useState('');
  const [complianceModal, setComplianceModal] = useState(null);

  // Equipment Orders tab state
  const { data: eqCatalog = [], setData: setEqCatalog, loading: eqCatalogLoading, reload: loadEqCatalog } =
    useFetch('/equipment/catalog/admin', { enabled: activeTab === 'eq_orders' });
  const { data: eqOrders = [], setData: setEqOrders, loading: eqOrdersLoading, reload: loadEqOrders } =
    useFetch('/equipment/orders');
  const pendingOrdersCount = eqOrders.filter(o => o.status === 'pending').length;
  const [eqSubTab, setEqSubTab] = useState('catalog');
  // Completed-order history (read-only): month filter on completed_at + client-side employee filter
  const [eqHistoryMonth, setEqHistoryMonth] = useState(() => nowMonth());
  const [eqHistoryUser, setEqHistoryUser] = useState('');
  const [eqHistoryModal, setEqHistoryModal] = useState(null);
  const [eqHistoryKind, setEqHistoryKind] = useState('employees'); // 'employees' | 'suppliers'
  const { data: eqHistory = [], loading: eqHistoryLoading } =
    useFetch(eqHistoryMonth ? `/equipment/orders/history?month=${eqHistoryMonth}` : null,
      { enabled: activeTab === 'eq_orders' && eqSubTab === 'history' && eqHistoryKind === 'employees' });
  // Supplier order history: month on created_at; status + supplier filters are client-side
  const [supHistoryMonth, setSupHistoryMonth] = useState(() => nowMonth());
  const [supHistoryStatus, setSupHistoryStatus] = useState('received'); // received | cancelled_sent | all
  const [supHistorySupplier, setSupHistorySupplier] = useState('');
  const { data: supHistory = [], loading: supHistoryLoading } =
    useFetch(supHistoryMonth ? `/equipment/supplier-orders/history?month=${supHistoryMonth}` : null,
      { enabled: activeTab === 'eq_orders' && eqSubTab === 'history' && eqHistoryKind === 'suppliers' });
  const EMPTY_PRODUCT_FORM = {
    name: '', sku: '', supplier_contact_name: '', supplier_email: '', supplier_phone: '',
    supplier_whatsapp: '', supplier_company_id: '', price_excl_vat: '', price_incl_vat: '',
    vat_amount: '', units_per_box: '', stock_qty: '',
    reorder_threshold: '', stock_unit: 'box', supplier_id: '',
  };
  const [productModal, setProductModal] = useState(null); // { id } for edit, {} for new, null closed
  const [productForm, setProductForm] = useState(EMPTY_PRODUCT_FORM);
  const [savingProduct, setSavingProduct] = useState(false);
  const [eqOrderModal, setEqOrderModal] = useState(null);
  // Quantities admin will actually supply, keyed by catalog_id (starts at the requested qty)
  const [eqEditQty, setEqEditQty] = useState({});
  const [completingOrderId, setCompletingOrderId] = useState(null);
  const { data: supplierOrders = [], loading: supplierOrdersLoading, reload: loadSupplierOrders } =
    useFetch('/equipment/supplier-orders');
  const draftSupplierOrdersCount = supplierOrders.filter(o => o.status === 'draft').length;
  const [supplierBusyId, setSupplierBusyId] = useState(null);
  const [checkingStock, setCheckingStock] = useState(false);
  const [stockCheckResult, setStockCheckResult] = useState(null); // { low: [...] } from the last manual check
  const [checkingReplies, setCheckingReplies] = useState(false);
  const [supplierQtyEdits, setSupplierQtyEdits] = useState({}); // itemId -> draft qty string
  const [composer, setComposer] = useState(null); // { order, items, channel: 'email' | 'whatsapp', text }
  const [composerSending, setComposerSending] = useState(false);
  const { data: suppliers = [], reload: loadSuppliers } =
    useFetch('/equipment/suppliers', { enabled: activeTab === 'eq_orders' });
  const EMPTY_SUPPLIER_FORM = { company_name: '', contact_name: '', email: '', phone: '', whatsapp: '', company_id: '' };
  const [supplierModal, setSupplierModal] = useState(null); // { id } for edit, {} for new, null closed
  const [supplierForm, setSupplierForm] = useState(EMPTY_SUPPLIER_FORM);
  const [savingSupplier, setSavingSupplier] = useState(false);
  const supplierLabel = (s) => s.company_name || s.contact_name || 'ספק';
  // Manual supplier order panel: pick a supplier, tick its products, set box quantities
  const [manualOpen, setManualOpen] = useState(false);
  const [manualSupplierId, setManualSupplierId] = useState('');
  const [manualQty, setManualQty] = useState({}); // catalog_id -> qty string; key present = ticked
  const [manualSaving, setManualSaving] = useState(false);
  // Same key the backend groups drafts by (lib/reorder.js supplierKey)
  const supplierOrderKey = (s) => s.email || s.whatsapp || s.company_id || s.contact_name || 'ספק לא מוגדר';

  // Time-off requests tab state
  const { data: timeOffRequests = [], setData: setTimeOffRequests, loading: timeOffLoading, error: timeOffError } =
    useFetch('/timeoff/requests');
  const pendingTimeOffCount = timeOffRequests.filter(r => r.status === 'pending').length;
  const [decidingTimeOffId, setDecidingTimeOffId] = useState(null);

  // Device recap ("Equipment" directory tab) state
  const { data: deviceCatalog = [], loading: deviceCatalogLoading, reload: loadDeviceCatalog } =
    useFetch('/devices/catalog', { enabled: activeTab === 'equipment' || activeTab === 'faq' });
  const [devSubTab, setDevSubTab] = useState('grid');
  const [gridDeviceId, setGridDeviceId] = useState('all'); // ציוד grid: show one device or all
  const [newDeviceName, setNewDeviceName] = useState('');
  // Physical device units (serial numbers). assigned_user_id null = warehouse (מחסן).
  const { data: deviceUnits = [], setData: setDeviceUnits, reload: loadDeviceUnits } =
    useFetch('/devices/units', { enabled: activeTab === 'equipment' });
  const [unitModal, setUnitModal] = useState(null); // { userId, deviceId }
  const [unitModalSerial, setUnitModalSerial] = useState('');
  const [unitModalNoSerial, setUnitModalNoSerial] = useState(false);
  const [expandedDeviceId, setExpandedDeviceId] = useState(null);
  const [catalogUnitSerial, setCatalogUnitSerial] = useState('');
  const [catalogUnitNoSerial, setCatalogUnitNoSerial] = useState(false);

  // Directory drawer state
  const [selectedUser, setSelectedUser] = useState(null);
  const [drawerEdits, setDrawerEdits] = useState({});
  const [drawerSaving, setDrawerSaving] = useState(false);
  const [currentUserId, setCurrentUserId] = useState(null);
  const [deleteConfirmUser, setDeleteConfirmUser] = useState(null);
  const [deletingUser, setDeletingUser] = useState(false);
  useEffect(() => {
    api.get('/auth/me').then(r => setCurrentUserId(r.data.id)).catch(() => {});
  }, []);

  const loadReportSummary = useCallback(async (month) => {
    setSummaryLoading(true);
    try {
      const { data } = await api.get(`/admin/reports?month=${month}`);
      setReportSummary(data);
    } catch {
      setReportSummary(null);
    } finally {
      setSummaryLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === 'reports') {
      loadReportSummary(reportMonth);
      setApproveMsgs({});
    }
  }, [activeTab, reportMonth, loadReportSummary]);

  // ── Monthly recap tab ───────────────────────────────────────────────────
  const [recapMonth, setRecapMonth] = useState(() =>
    /^\d{4}-\d{2}$/.test(urlParams.get('month') || '') ? urlParams.get('month') : prevMonth());
  const [recapData, setRecapData] = useState(null);
  const [recapLoading, setRecapLoading] = useState(false);
  const [recapSharing, setRecapSharing] = useState(false);

  useEffect(() => {
    if (activeTab !== 'recap' || !recapMonth) return;
    let cancelled = false;
    setRecapLoading(true);
    api.get(`/recap/${recapMonth}`)
      .then(({ data }) => { if (!cancelled) setRecapData(data); })
      .catch(() => { if (!cancelled) { setRecapData(null); showToast('שגיאה בטעינת הסיכום', 'error'); } })
      .finally(() => { if (!cancelled) setRecapLoading(false); });
    return () => { cancelled = true; };
  }, [activeTab, recapMonth, showToast]);

  async function getRecapLink() {
    const { data } = await api.get(`/recap/${recapMonth}/share`);
    return data;
  }

  async function shareRecapWhatsApp() {
    // Open the window synchronously so mobile popup blockers allow it.
    const win = window.open('', '_blank');
    setRecapSharing(true);
    try {
      const { text } = await getRecapLink();
      const url = `https://wa.me/?text=${encodeURIComponent(text)}`;
      if (win) win.location.href = url; else window.location.href = url;
    } catch (err) {
      win?.close();
      const msg = err?.response?.data?.error;
      showToast(typeof msg === 'string' ? msg : 'שגיאה ביצירת הקישור', 'error');
    } finally {
      setRecapSharing(false);
    }
  }

  async function copyRecapLink() {
    setRecapSharing(true);
    try {
      const { url } = await getRecapLink();
      if (!(await copyText(url))) throw new Error('copy failed');
      showToast('הקישור הועתק', 'success');
    } catch (err) {
      const msg = err?.response?.data?.error;
      showToast(typeof msg === 'string' ? msg : 'שגיאה בהעתקת הקישור', 'error');
    } finally {
      setRecapSharing(false);
    }
  }


  // ── Equipment Orders actions ───────────────────────────────────────────
  function openProductModal(item) {
    if (item) {
      setProductModal(item);
      setProductForm({
        name: item.name || '', sku: item.sku || '',
        supplier_contact_name: item.supplier_contact_name || '', supplier_email: item.supplier_email || '',
        supplier_phone: item.supplier_phone || '', supplier_whatsapp: item.supplier_whatsapp || '',
        supplier_company_id: item.supplier_company_id || '',
        price_excl_vat: item.price_excl_vat ?? '', price_incl_vat: item.price_incl_vat ?? '',
        vat_amount: item.vat_amount ?? '', units_per_box: item.units_per_box ?? '',
        stock_qty: item.stock_qty ?? '',
        reorder_threshold: item.reorder_threshold ?? '',
        stock_unit: item.stock_unit || 'box', supplier_id: item.supplier_id || '',
      });
    } else {
      setProductModal({});
      setProductForm(EMPTY_PRODUCT_FORM);
    }
  }

  async function saveProduct() {
    if (!productForm.name.trim()) return;
    setSavingProduct(true);
    try {
      if (productModal?.id) {
        await api.put(`/equipment/catalog/${productModal.id}`, productForm);
      } else {
        await api.post('/equipment/catalog', productForm);
      }
      setProductModal(null);
      loadEqCatalog();
    } catch (err) { showToast(err?.response?.data?.error || 'שמירת המוצר נכשלה'); }
    finally { setSavingProduct(false); }
  }

  async function deleteCatalogItem(id) {
    try {
      await api.delete(`/equipment/catalog/${id}`);
      loadEqCatalog();
    } catch (err) { showToast(err?.response?.data?.error || 'מחיקת הפריט נכשלה'); }
  }

  // Picking a supplier fills the product's supplier fields; "no supplier" leaves them editable
  function selectProductSupplier(id) {
    const s = suppliers.find(x => x.id === id);
    setProductForm(f => s ? {
      ...f, supplier_id: s.id,
      supplier_contact_name: s.contact_name || '', supplier_email: s.email || '',
      supplier_phone: s.phone || '', supplier_whatsapp: s.whatsapp || '',
      supplier_company_id: s.company_id || '',
    } : { ...f, supplier_id: '' });
  }

  // ── Supplier list actions ───────────────────────────────────────────────
  function openSupplierModal(s) {
    if (s) {
      setSupplierModal(s);
      setSupplierForm({
        company_name: s.company_name || '', contact_name: s.contact_name || '', email: s.email || '',
        phone: s.phone || '', whatsapp: s.whatsapp || '', company_id: s.company_id || '',
      });
    } else {
      setSupplierModal({});
      setSupplierForm(EMPTY_SUPPLIER_FORM);
    }
  }

  async function saveSupplier() {
    if (!supplierForm.company_name.trim() && !supplierForm.contact_name.trim()) return;
    setSavingSupplier(true);
    try {
      if (supplierModal?.id) {
        await api.put(`/equipment/suppliers/${supplierModal.id}`, supplierForm);
      } else {
        await api.post('/equipment/suppliers', supplierForm);
      }
      setSupplierModal(null);
      loadSuppliers();
      loadEqCatalog();
    } catch (err) { showToast(apiErrorMsg(err, 'שמירת הספק נכשלה')); }
    finally { setSavingSupplier(false); }
  }

  async function deleteSupplier(s) {
    if (!confirm(`למחוק את הספק ${supplierLabel(s)}? פרטי הספק יישארו על המוצרים, אך הם לא יהיו מקושרים אליו יותר.`)) return;
    try {
      await api.delete(`/equipment/suppliers/${s.id}`);
      loadSuppliers();
      loadEqCatalog();
    } catch (err) { showToast(apiErrorMsg(err, 'מחיקת הספק נכשלה')); }
  }

  // ── Supplier reorder actions ────────────────────────────────────────────
  function apiErrorMsg(err, fallback) {
    const msg = err?.response?.data?.error;
    return typeof msg === 'string' ? msg : fallback;
  }

  async function checkStockNow() {
    setCheckingStock(true);
    try {
      const { data } = await api.post('/equipment/supplier-orders/check-now');
      const low = data?.low || [];
      setStockCheckResult({ low });
      const count = data?.drafted?.reduce((n, d) => n + d.items.length, 0) || 0;
      showToast(
        !low.length ? 'כל הפריטים מעל הסף'
          : count ? `${low.length} פריטים מתחת לסף, נוצרו טיוטות עבור ${count}`
          : `${low.length} פריטים מתחת לסף, כולם כבר בהזמנה פתוחה`,
        'success');
      loadSupplierOrders();
    } catch (err) { showToast(apiErrorMsg(err, 'בדיקת המלאי נכשלה')); }
    finally { setCheckingStock(false); }
  }

  async function checkRepliesNow() {
    setCheckingReplies(true);
    try {
      const { data } = await api.post('/equipment/supplier-orders/check-replies');
      if (data?.skipped) showToast(`בדיקת תשובות לא זמינה: ${data.skipped}`);
      else showToast(data?.updated?.length ? `נמצאו ${data.updated.length} תשובות חדשות מספקים` : 'אין תשובות חדשות מספקים', 'success');
      loadSupplierOrders();
    } catch (err) { showToast(apiErrorMsg(err, 'בדיקת התשובות נכשלה')); }
    finally { setCheckingReplies(false); }
  }

  async function saveSupplierQty(order, item, qty) {
    const n = Number(qty);
    if (!Number.isInteger(n) || n <= 0 || n === item.qty_boxes) return;
    setSupplierBusyId(order.id);
    try {
      await api.put(`/equipment/supplier-orders/${order.id}/items/${item.id}`, { qty_boxes: n });
      setSupplierQtyEdits(e => { const { [item.id]: _, ...rest } = e; return rest; });
      loadSupplierOrders();
    } catch (err) { showToast(apiErrorMsg(err, 'עדכון הכמות נכשל')); }
    finally { setSupplierBusyId(null); }
  }

  async function removeSupplierItem(order, item) {
    setSupplierBusyId(order.id);
    try {
      await api.delete(`/equipment/supplier-orders/${order.id}/items/${item.id}`);
      loadSupplierOrders();
    } catch (err) { showToast(apiErrorMsg(err, 'הסרת הפריט נכשלה')); }
    finally { setSupplierBusyId(null); }
  }

  function supplierOrderText(order, items) {
    const greeting = order.supplier_contact_name ? `שלום ${order.supplier_contact_name},` : 'שלום,';
    const lines = items.map(i =>
      `• ${i.name}${i.sku ? ` (מק״ט ${i.sku})` : ''} — כמות: ${i.qty_boxes}`);
    return [greeting, '', 'נבקש להזמין את הפריטים הבאים:', ...lines, '', 'תודה,', 'אלון מועלם', 'MPCHECK'].join('\n');
  }

  // Saves any quantity typed but not yet saved (the send click can beat the input's blur save),
  // so the supplier never gets a stale quantity. Returns the items with final quantities.
  async function flushSupplierQtyEdits(order) {
    const items = [];
    for (const item of order.supplier_order_items) {
      const n = Number(supplierQtyEdits[item.id]);
      if (supplierQtyEdits[item.id] !== undefined && n !== item.qty_boxes) {
        if (!Number.isInteger(n) || n <= 0) throw new Error(`כמות לא תקינה עבור ${item.name}`);
        await api.put(`/equipment/supplier-orders/${order.id}/items/${item.id}`, { qty_boxes: n });
        items.push({ ...item, qty_boxes: n });
      } else {
        items.push(item);
      }
    }
    setSupplierQtyEdits(e => {
      const rest = { ...e };
      order.supplier_order_items.forEach(i => delete rest[i.id]);
      return rest;
    });
    return items;
  }

  // Opens the send dialog with the generated message, which the admin can edit before sending
  async function openComposer(order, channel) {
    setSupplierBusyId(order.id);
    try {
      const items = await flushSupplierQtyEdits(order);
      setComposer({ order, items, channel, text: supplierOrderText(order, items) });
    } catch (err) { showToast(apiErrorMsg(err, err?.message || 'עדכון הכמויות נכשל')); }
    finally { setSupplierBusyId(null); }
  }

  async function sendComposed() {
    const { order, channel, text } = composer;
    if (!text.trim()) return showToast('ההודעה ריקה');

    // Open the window synchronously so mobile popup blockers allow it (same as shareRecapWhatsApp).
    const win = channel === 'whatsapp' ? window.open('', '_blank') : null;
    setComposerSending(true);
    try {
      if (channel === 'whatsapp') {
        const digits = (order.supplier_whatsapp || order.supplier_phone || '').replace(/\D/g, '');
        const phone = digits.startsWith('0') ? '972' + digits.slice(1) : digits;
        const url = `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
        if (win) win.location.href = url; else window.location.href = url;
        await api.post(`/equipment/supplier-orders/${order.id}/mark-sent`);
      } else {
        await api.post(`/equipment/supplier-orders/${order.id}/send-email`, { text });
        showToast('ההזמנה נשלחה לספק במייל', 'success');
      }
      setComposer(null);
      loadSupplierOrders();
    } catch (err) {
      win?.close();
      showToast(apiErrorMsg(err, 'שליחת ההזמנה נכשלה'));
    } finally { setComposerSending(false); }
  }

  function manualDraftFor(supplier) {
    if (!supplier) return null;
    const key = supplierOrderKey(supplier);
    return supplierOrders.find(o => o.status === 'draft' && o.supplier_key === key) || null;
  }

  // Selecting a supplier pre-ticks whatever its open draft already holds
  function selectManualSupplier(id) {
    setManualSupplierId(id);
    const draft = manualDraftFor(suppliers.find(s => s.id === id));
    const linked = new Set(eqCatalog.filter(i => i.supplier_id === id).map(i => i.id));
    const qty = {};
    (draft?.supplier_order_items || []).forEach(i => {
      if (linked.has(i.catalog_id)) qty[i.catalog_id] = String(i.qty_boxes);
    });
    setManualQty(qty);
  }

  function closeManualOrder() {
    setManualOpen(false);
    setManualSupplierId('');
    setManualQty({});
  }

  // channel: 'email' | 'whatsapp' opens the send dialog after saving; null only saves the draft
  async function submitManualOrder(channel) {
    const lines = [];
    for (const [catalog_id, val] of Object.entries(manualQty)) {
      const n = Number(val);
      if (!Number.isInteger(n) || n <= 0) {
        const name = eqCatalog.find(i => i.id === catalog_id)?.name || '';
        return showToast(`כמות לא תקינה עבור ${name}`);
      }
      lines.push({ catalog_id, qty_boxes: n });
    }
    setManualSaving(true);
    try {
      const { data } = await api.put('/equipment/supplier-orders/manual', { supplier_id: manualSupplierId, lines });
      closeManualOrder();
      loadSupplierOrders();
      if (data?.cancelled) showToast('הטיוטה בוטלה', 'success');
      else if (channel) setComposer({ order: data, items: data.supplier_order_items, channel, text: supplierOrderText(data, data.supplier_order_items) });
      else showToast('הטיוטה נשמרה', 'success');
    } catch (err) { showToast(apiErrorMsg(err, 'שמירת ההזמנה נכשלה')); }
    finally { setManualSaving(false); }
  }

  async function receiveSupplierOrder(order) {
    setSupplierBusyId(order.id);
    try {
      const { data } = await api.post(`/equipment/supplier-orders/${order.id}/receive`);
      if (data?.unmatched_items?.length) {
        showToast(`ההזמנה התקבלה, אך המלאי לא עודכן עבור: ${data.unmatched_items.join(', ')} (הפריט הוסר מהקטלוג)`);
      } else {
        showToast('ההזמנה התקבלה והמלאי עודכן', 'success');
      }
      loadSupplierOrders();
      loadEqCatalog();
    } catch (err) { showToast(apiErrorMsg(err, 'עדכון קבלת ההזמנה נכשל')); }
    finally { setSupplierBusyId(null); }
  }

  async function cancelSupplierOrder(order) {
    setSupplierBusyId(order.id);
    try {
      await api.post(`/equipment/supplier-orders/${order.id}/cancel`);
      loadSupplierOrders();
    } catch (err) { showToast(apiErrorMsg(err, 'ביטול ההזמנה נכשל')); }
    finally { setSupplierBusyId(null); }
  }

  // ── Cancellation reason actions ─────────────────────────────────────────
  async function addCancelReason() {
    if (!newReasonLabel.trim()) return;
    try {
      await api.post('/cancellation-reasons', { label: newReasonLabel.trim() });
      setNewReasonLabel('');
      loadCancelReasons();
    } catch (err) { showToast(err?.response?.data?.error || 'הוספת הסיבה נכשלה'); }
  }

  async function updateCancelReason(id, changes) {
    if (changes.label === '') return;
    try {
      await api.patch(`/cancellation-reasons/${id}`, changes);
      setEditingReasonId(null);
      loadCancelReasons();
    } catch (err) { showToast(err?.response?.data?.error || 'עדכון הסיבה נכשל'); }
  }

  // ── "אחר" test type actions ─────────────────────────────────────────────
  async function addOtherTestType() {
    if (!newOtherTypeLabel.trim()) return;
    try {
      await api.post('/other-test-types', { label: newOtherTypeLabel.trim() });
      setNewOtherTypeLabel('');
      loadOtherTestTypes();
    } catch (err) { showToast(err?.response?.data?.error || 'הוספת סוג הבדיקה נכשלה'); }
  }

  async function updateOtherTestType(id, changes) {
    if (changes.label === '') return;
    try {
      await api.patch(`/other-test-types/${id}`, changes);
      setEditingOtherTypeId(null);
      loadOtherTestTypes();
    } catch (err) { showToast(err?.response?.data?.error || 'עדכון סוג הבדיקה נכשל'); }
  }

  // ── Device catalog actions ──────────────────────────────────────────────
  async function addDeviceCatalogItem() {
    if (!newDeviceName.trim()) return;
    try {
      await api.post('/devices/catalog', { name: newDeviceName.trim() });
      setNewDeviceName('');
      loadDeviceCatalog();
    } catch (err) { showToast(err?.response?.data?.error || 'הוספת המכשיר נכשלה'); }
  }

  async function deleteDeviceCatalogItem(id) {
    const item = deviceCatalog.find(d => d.id === id);
    const unitCount = deviceUnits.filter(u => u.device_id === id).length;
    const msg = `למחוק את המכשיר ${item?.name || ''} מהקטלוג?`
      + (unitCount ? ` יימחקו גם ${unitCount} יחידות (כולל מספרים סידוריים).` : '');
    if (!confirm(msg)) return;
    try {
      await api.delete(`/devices/catalog/${id}`);
      loadDeviceCatalog();
      applyUnits(prev => prev.filter(u => u.device_id !== id));
    } catch (err) { showToast(err?.response?.data?.error || 'מחיקת המכשיר נכשלה'); }
  }

  // ── Device unit actions ─────────────────────────────────────────────────
  // Updates the units list and mirrors it onto users[].units (the drawer's read-only list).
  function applyUnits(updater) {
    const next = updater(deviceUnits || []);
    const nameById = new Map(deviceCatalog.map(d => [d.id, d.name]));
    setDeviceUnits(next);
    setUsers(prevUsers => (prevUsers || []).map(u => ({
      ...u,
      units: next.filter(x => x.assigned_user_id === u.id)
        .map(x => ({ id: x.id, device_id: x.device_id, name: nameById.get(x.device_id) || '', serial_number: x.serial_number, no_serial: x.no_serial })),
    })));
  }

  function userLabel(userId) {
    const u = users.find(x => x.id === userId);
    if (!u) return 'עובד';
    return `${u.first_name || ''} ${u.last_name || ''}`.trim() || u.username;
  }

  async function createUnit(fields) {
    try {
      const { data } = await api.post('/devices/units', fields);
      applyUnits(prev => [...prev, data]);
      return true;
    } catch (err) { showToast(err?.response?.data?.error || 'הוספת היחידה נכשלה'); return false; }
  }

  async function patchUnit(id, fields) {
    try {
      const { data } = await api.patch(`/devices/units/${id}`, fields);
      applyUnits(prev => prev.map(u => (u.id === id ? data : u)));
    } catch (err) { showToast(err?.response?.data?.error || 'עדכון היחידה נכשל'); }
  }

  async function deleteUnit(unit) {
    const label = unit.serial_number ? `מספר סידורי ${unit.serial_number}` : 'ללא מספר סידורי';
    if (!confirm(`למחוק לצמיתות את היחידה (${label})? לאחסון במחסן השתמשו ב"החזר למחסן".`)) return;
    try {
      await api.delete(`/devices/units/${unit.id}`);
      applyUnits(prev => prev.filter(u => u.id !== unit.id));
    } catch (err) { showToast(err?.response?.data?.error || 'מחיקת היחידה נכשלה'); }
  }

  function openUnitModal(userId, deviceId) {
    setUnitModalSerial('');
    setUnitModalNoSerial(false);
    setUnitModal({ userId, deviceId });
  }

  async function addUnitFromModal() {
    const serial = unitModalSerial.trim();
    const ok = await createUnit({
      device_id: unitModal.deviceId,
      assigned_user_id: unitModal.userId,
      ...(serial ? { serial_number: serial } : { no_serial: unitModalNoSerial }),
    });
    if (ok) { setUnitModalSerial(''); setUnitModalNoSerial(false); }
  }

  async function addUnitToWarehouse(deviceId) {
    const serial = catalogUnitSerial.trim();
    const ok = await createUnit({
      device_id: deviceId,
      ...(serial ? { serial_number: serial } : { no_serial: catalogUnitNoSerial }),
    });
    if (ok) { setCatalogUnitSerial(''); setCatalogUnitNoSerial(false); }
  }

  async function deleteEmployee(user) {
    setDeletingUser(true);
    try {
      await api.delete(`/admin/users/${user.id}`);
      setUsers(prev => prev.filter(u => u.id !== user.id));
      setSelectedUser(null);
      setDeleteConfirmUser(null);
      showToast(`${user.first_name || ''} ${user.last_name || ''}`.trim() + ' נמחק/ה בהצלחה', 'success');
    } catch (err) {
      showToast(err?.response?.data?.error || 'מחיקת העובד נכשלה');
    } finally {
      setDeletingUser(false);
    }
  }

  function openEqOrder(order) {
    setEqEditQty(Object.fromEntries((order.items || []).map(i => [i.catalog_id, i.quantity])));
    setEqOrderModal(order);
  }

  async function completeOrder(order) {
    const id = order.id;
    const changed = (order.items || []).some(i => eqEditQty[i.catalog_id] !== i.quantity);
    setCompletingOrderId(id);
    try {
      const { data } = await api.delete(`/equipment/orders/${id}`,
        changed ? { params: { quantities: JSON.stringify(eqEditQty) } } : undefined);
      setEqOrders(prev => prev.filter(o => o.id !== id));
      setEqOrderModal(null);
      loadEqCatalog();
      if (data?.unmatched_items?.length) {
        showToast(`ההזמנה הושלמה, אך המלאי לא עודכן עבור: ${data.unmatched_items.join(', ')} (הפריט הוסר מהקטלוג)`);
      } else {
        showToast('ההזמנה סומנה כהושלמה', 'success');
      }
    } catch (err) { showToast(err?.response?.data?.error || 'השלמת ההזמנה נכשלה'); }
    finally { setCompletingOrderId(null); }
  }

  async function decideTimeOff(id, status) {
    setDecidingTimeOffId(id);
    try {
      const { data } = await api.put(`/timeoff/requests/${id}/decide`, { status });
      setTimeOffRequests(prev => prev.map(r => (r.id === id ? { ...r, ...data } : r)));
      showToast(status === 'approved' ? 'הבקשה אושרה' : 'הבקשה נדחתה', 'success');
    } catch (err) { showToast(err?.response?.data?.error || 'עדכון הבקשה נכשל'); }
    finally { setDecidingTimeOffId(null); }
  }

  // ── Device toggle ───────────────────────────────────────────────────────
  async function toggleDevice(userId, device, hasIt) {
    try {
      if (hasIt) {
        await api.delete(`/admin/users/${userId}/devices/${device.id}`);
      } else {
        await api.post(`/admin/users/${userId}/devices`, { device_id: device.id });
      }
      setUsers(prev => prev.map(u => {
        if (u.id !== userId) return u;
        const devices = hasIt ? u.devices.filter(d => d.id !== device.id) : [...u.devices, device];
        return { ...u, devices };
      }));
    } catch (err) { showToast(err?.response?.data?.error || 'עדכון המכשיר נכשל'); }
  }

  // ── Echo certified toggle ──────────────────────────────────────────────
  async function toggleEcho(userId, current) {
    try {
      await api.patch(`/admin/users/${userId}`, { echo_certified: !current });
      setUsers(prev => prev.map(u => u.id === userId ? { ...u, echo_certified: !current } : u));
    } catch (err) { showToast(err?.response?.data?.error || 'עדכון הסמכת אקו נכשל'); }
  }

  // ── Notifications ─────────────────────────────────────────────────────
  async function submitNotification() {
    const { title, content, requires_approval, sendMode, scheduled_for,
            isRecurring, recurrence_days, recurrence_time,
            documentMode, documentFile, documentExternalUrl, force_view_document } = notifForm;

    if (!title.trim() || !content.trim()) return;
    if (isRecurring && !recurrence_days.length) return;
    if (sendMode === 'schedule' && !isRecurring && !scheduled_for) return;

    setNotifSubmitting(true);
    setNotifError('');
    try {
      const fd = new FormData();
      fd.append('title', title.trim());
      fd.append('content', content.trim());
      fd.append('requires_approval', String(requires_approval));
      fd.append('type', isRecurring ? 'recurring' : 'manual');
      fd.append('force_view_document', String(force_view_document));

      if (isRecurring) {
        fd.append('recurrence_days', JSON.stringify(recurrence_days));
        fd.append('recurrence_time', recurrence_time);
      } else if (sendMode === 'schedule' && scheduled_for) {
        fd.append('scheduled_for', new Date(scheduled_for).toISOString());
      }

      if (documentMode === 'upload' && documentFile) {
        fd.append('document', documentFile);
      } else if (documentMode === 'link' && documentExternalUrl.trim()) {
        fd.append('document_external_url', documentExternalUrl.trim());
      }

      await api.post('/notifications', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      setNotifForm({
        title: '', content: '', requires_approval: false,
        sendMode: 'now', scheduled_for: '', isRecurring: false,
        recurrence_days: [], recurrence_time: '12:00',
        documentMode: 'none', documentFile: null, documentExternalUrl: '', force_view_document: false,
      });
      if (docFileInputRef.current) docFileInputRef.current.value = '';
      loadNotifications();
    } catch (err) {
      setNotifError(err?.response?.data?.error || 'שליחת ההתראה נכשלה. נסו שוב.');
    }
    finally { setNotifSubmitting(false); }
  }

  async function deactivateNotification(id) {
    try {
      await api.delete(`/notifications/${id}`);
      setNotifList(prev => prev.map(n => n.id === id ? { ...n, is_active: false } : n));
    } catch { /* silent */ }
  }

  async function openCompliance(notifId) {
    setComplianceModal({ loading: true });
    try {
      const { data } = await api.get(`/notifications/admin/${notifId}/compliance`);
      setComplianceModal(data);
    } catch {
      setComplianceModal(null);
    }
  }

  // ── Download Excel for a single user ──────────────────────────────────
  async function downloadReport(userId, userName) {
    setDownloadingId(userId);
    try {
      const res = await api.get(`/admin/users/${userId}/report/excel?month=${reportMonth}`, { responseType: 'blob' });
      const url = URL.createObjectURL(new Blob([res.data]));
      const [yr, mo] = reportMonth.split('-').map(Number);
      const monthLabel = new Date(yr, mo - 1).toLocaleString('he-IL', { month: 'long' });
      const a = document.createElement('a');
      a.href = url;
      a.download = `${userName} - ${monthLabel} ${yr}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) { showToast(err?.response?.data?.error || 'הורדת הדוח נכשלה'); }
    finally { setDownloadingId(null); }
  }

  // ── FAQ management ────────────────────────────────────────────────────────
  async function saveFaq() {
    if (!newFaqQ.trim() || !newFaqA.trim()) return;
    setFaqSaving(true);
    try {
      const sort_order = faqItems[faqCategory].length;
      const { data } = await api.post('/faq', { category: faqCategory, question: newFaqQ.trim(), answer: newFaqA.trim(), sort_order });
      setFaqItems(prev => ({ ...prev, [faqCategory]: [...prev[faqCategory], data] }));
      setNewFaqQ(''); setNewFaqA(''); setAddingFaq(false);
    } catch (err) { showToast(err?.response?.data?.error || 'שמירת השאלה נכשלה'); }
    finally { setFaqSaving(false); }
  }

  async function updateFaq(id) {
    if (!editFaqQ.trim() || !editFaqA.trim()) return;
    setFaqSaving(true);
    try {
      await api.patch(`/faq/${id}`, { question: editFaqQ.trim(), answer: editFaqA.trim() });
      setFaqItems(prev => ({
        ...prev,
        [faqCategory]: prev[faqCategory].map(x => x.id === id ? { ...x, question: editFaqQ.trim(), answer: editFaqA.trim() } : x),
      }));
      setEditingFaqId(null);
    } catch (err) { showToast(err?.response?.data?.error || 'עדכון השאלה נכשל'); }
    finally { setFaqSaving(false); }
  }

  async function deleteFaq(id) {
    const backup = faqItems[faqCategory];
    setFaqItems(prev => ({ ...prev, [faqCategory]: prev[faqCategory].filter(x => x.id !== id) }));
    try { await api.delete(`/faq/${id}`); }
    catch { setFaqItems(prev => ({ ...prev, [faqCategory]: backup })); }
  }

  async function moveFaq(id, direction) {
    const items = faqItems[faqCategory];
    const idx = items.findIndex(x => x.id === id);
    if (direction === 'up' && idx === 0) return;
    if (direction === 'down' && idx === items.length - 1) return;
    const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
    const newItems = [...items];
    [newItems[idx], newItems[swapIdx]] = [newItems[swapIdx], newItems[idx]];
    const reordered = newItems.map((item, i) => ({ ...item, sort_order: i }));
    setFaqItems(prev => ({ ...prev, [faqCategory]: reordered }));
    try {
      await api.post('/faq/reorder', { items: reordered.map(({ id: xid, sort_order }) => ({ id: xid, sort_order })) });
    } catch { setFaqItems(prev => ({ ...prev, [faqCategory]: items })); }
  }

  // ── App credentials management ────────────────────────────────────────
  async function saveApp() {
    if (!newAppName.trim() || !newAppUser.trim() || !newAppPass.trim()) return;
    setAppSaving(true);
    try {
      const fd = new FormData();
      fd.append('name', newAppName.trim());
      fd.append('username', newAppUser.trim());
      fd.append('password', newAppPass.trim());
      fd.append('sort_order', appCreds.length);
      if (newAppImage) fd.append('image', newAppImage);
      const { data } = await api.post('/portal/credentials', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      setAppCreds(prev => [...prev, data]);
      setNewAppName(''); setNewAppUser(''); setNewAppPass(''); setNewAppImage(null); setAddingApp(false);
    } catch (err) { showToast(err?.response?.data?.error || 'שמירת האפליקציה נכשלה'); }
    finally { setAppSaving(false); }
  }

  async function updateApp(id) {
    if (!editAppName.trim() || !editAppUser.trim() || !editAppPass.trim()) return;
    setAppSaving(true);
    try {
      const fd = new FormData();
      fd.append('name', editAppName.trim());
      fd.append('username', editAppUser.trim());
      fd.append('password', editAppPass.trim());
      if (editAppImage) fd.append('image', editAppImage);
      const { data } = await api.patch(`/portal/credentials/${id}`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      setAppCreds(prev => prev.map(x => x.id === id ? data : x));
      setEditingAppId(null); setEditAppImage(null);
    } catch (err) { showToast(err?.response?.data?.error || 'עדכון האפליקציה נכשל'); }
    finally { setAppSaving(false); }
  }

  async function deleteApp(id) {
    const backup = appCreds;
    setAppCreds(prev => prev.filter(x => x.id !== id));
    try { await api.delete(`/portal/credentials/${id}`); }
    catch { setAppCreds(backup); }
  }

  async function moveApp(id, direction) {
    const idx = appCreds.findIndex(x => x.id === id);
    if (direction === 'up' && idx === 0) return;
    if (direction === 'down' && idx === appCreds.length - 1) return;
    const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
    const newItems = [...appCreds];
    [newItems[idx], newItems[swapIdx]] = [newItems[swapIdx], newItems[idx]];
    const reordered = newItems.map((item, i) => ({ ...item, sort_order: i }));
    setAppCreds(reordered);
    try {
      await api.post('/portal/credentials/reorder', {
        items: reordered.map(({ id: xid, sort_order }) => ({ id: xid, sort_order })),
      });
    } catch { setAppCreds(appCreds); }
  }

  // ── Tutorial videos management ──────────────────────────────────────────
  async function saveVideo() {
    if (!newVideoTitle.trim()) return;
    if (newVideoSourceType === 'upload' && !newVideoFile) return;
    if (newVideoSourceType === 'link' && !newVideoUrl.trim()) return;
    setVideoSaving(true);
    try {
      let storage_path = null;
      if (newVideoSourceType === 'upload') {
        const { data: signed } = await api.post('/tutorials/upload-url', { filename: newVideoFile.name });
        await axios.put(signed.uploadUrl, newVideoFile, {
          headers: { 'Content-Type': newVideoFile.type || 'application/octet-stream' },
        });
        storage_path = signed.storagePath;
      }
      const isOther = newVideoDeviceId === '__other__';
      const { data } = await api.post('/tutorials', {
        title: newVideoTitle.trim(),
        device_id: (!isOther && newVideoDeviceId) ? newVideoDeviceId : null,
        device_name_other: isOther ? (newVideoDeviceOther.trim() || null) : null,
        description: newVideoDesc.trim() || null,
        source_type: newVideoSourceType,
        storage_path,
        external_url: newVideoSourceType === 'link' ? newVideoUrl.trim() : null,
        sort_order: tutorialVideos.length,
      });
      setTutorialVideos(prev => [...prev, data]);
      setNewVideoTitle(''); setNewVideoDeviceId(''); setNewVideoDeviceOther('');
      setNewVideoDesc(''); setNewVideoFile(null); setNewVideoUrl(''); setAddingVideo(false);
    } catch (err) { showToast(err?.response?.data?.error || 'שמירת הסרטון נכשלה'); }
    finally { setVideoSaving(false); }
  }

  async function updateVideo(id) {
    if (!editVideoTitle.trim()) return;
    setVideoSaving(true);
    try {
      const isOther = editVideoDeviceId === '__other__';
      const { data } = await api.patch(`/tutorials/${id}`, {
        title: editVideoTitle.trim(),
        device_id: (!isOther && editVideoDeviceId) ? editVideoDeviceId : null,
        device_name_other: isOther ? (editVideoDeviceOther.trim() || null) : null,
        description: editVideoDesc.trim() || null,
      });
      setTutorialVideos(prev => prev.map(x => x.id === id ? data : x));
      setEditingVideoId(null);
    } catch (err) { showToast(err?.response?.data?.error || 'עדכון הסרטון נכשל'); }
    finally { setVideoSaving(false); }
  }

  async function deleteVideo(id) {
    const backup = tutorialVideos;
    setTutorialVideos(prev => prev.filter(x => x.id !== id));
    try { await api.delete(`/tutorials/${id}`); }
    catch { setTutorialVideos(backup); }
  }

  async function moveVideo(id, direction) {
    const idx = tutorialVideos.findIndex(x => x.id === id);
    if (direction === 'up' && idx === 0) return;
    if (direction === 'down' && idx === tutorialVideos.length - 1) return;
    const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
    const newItems = [...tutorialVideos];
    [newItems[idx], newItems[swapIdx]] = [newItems[swapIdx], newItems[idx]];
    const reordered = newItems.map((item, i) => ({ ...item, sort_order: i }));
    setTutorialVideos(reordered);
    try {
      await api.post('/tutorials/reorder', {
        items: reordered.map(({ id: xid, sort_order }) => ({ id: xid, sort_order })),
      });
    } catch { setTutorialVideos(tutorialVideos); }
  }

  // ── Contacts ──────────────────────────────────────────────────────────
  async function moveContact(id, direction) {
    const idx = contacts.findIndex(x => x.id === id);
    if (direction === 'up' && idx === 0) return;
    if (direction === 'down' && idx === contacts.length - 1) return;
    const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
    const newItems = [...contacts];
    [newItems[idx], newItems[swapIdx]] = [newItems[swapIdx], newItems[idx]];
    const reordered = newItems.map((item, i) => ({ ...item, sort_order: i }));
    setContacts(reordered);
    try {
      await api.post('/contacts/reorder', {
        items: reordered.map(({ id: xid, sort_order }) => ({ id: xid, sort_order })),
      });
    } catch { setContacts(contacts); }
  }

  async function saveContact() {
    if (!newContact.name.trim() || !newContact.phone.trim()) return;
    setContactSaving(true);
    try {
      const { data } = await api.post('/contacts', {
        name: newContact.name.trim(),
        title: newContact.title.trim() || null,
        phone: newContact.phone.trim(),
        sort_order: contacts.length,
      });
      setContacts(prev => [...prev, data]);
      setNewContact({ name: '', title: '', phone: '' });
      setAddingContact(false);
    } catch (err) { showToast(err?.response?.data?.error || 'שמירת איש הקשר נכשלה'); }
    finally { setContactSaving(false); }
  }

  async function updateContact(id) {
    if (!editContact.name.trim() || !editContact.phone.trim()) return;
    setContactSaving(true);
    try {
      const { data } = await api.patch(`/contacts/${id}`, {
        name: editContact.name.trim(),
        title: editContact.title.trim() || null,
        phone: editContact.phone.trim(),
      });
      setContacts(prev => prev.map(x => x.id === id ? data : x));
      setEditingContactId(null);
    } catch (err) { showToast(err?.response?.data?.error || 'עדכון איש הקשר נכשל'); }
    finally { setContactSaving(false); }
  }

  async function deleteContact(id) {
    const backup = contacts;
    setContacts(prev => prev.filter(x => x.id !== id));
    try { await api.delete(`/contacts/${id}`); }
    catch { setContacts(backup); }
  }

  // ── Approve + email one user's report ─────────────────────────────────
  async function approveUserReport(userId) {
    setApprovingId(userId);
    setApproveMsgs(prev => ({ ...prev, [userId]: null }));
    try {
      const { data } = await api.post(`/admin/users/${userId}/report/approve`, { month: reportMonth });
      setReportSummary(prev => ({
        ...prev,
        summaries: prev.summaries.map(s =>
          s.user.id === userId ? { ...s, approved: { at: data.approvedAt } } : s
        ),
      }));
    } catch (err) {
      const status = err.response?.status;
      const raw = err.response?.data?.error;
      const text = status === 409
        ? 'הדוח כבר אושר ונשלח.'
        : (typeof raw === 'string' ? raw : 'האישור נכשל.');
      setApproveMsgs(prev => ({ ...prev, [userId]: text }));
    } finally {
      setApprovingId(null);
    }
  }

  // ── Directory drawer ───────────────────────────────────────────────────
  function openDrawer(user) {
    setSelectedUser(user);
    setDrawerEdits({
      first_name: user.first_name || '',
      last_name: user.last_name || '',
      email: user.email || '',
      id_number: user.id_number || '',
      phone: user.phone || '',
      address: user.address || '',
      vehicle_type_color: user.vehicle_type_color || '',
      vehicle_number: user.vehicle_number || '',
      shirt_size: user.shirt_size || '',
      pants_size: user.pants_size || '',
      clothing_size: user.clothing_size || '',
      uniform_sets: user.uniform_sets ?? '',
      is_admin: user.is_admin ?? false,
    });
  }

  async function saveDrawer() {
    if (!selectedUser) return;
    setDrawerSaving(true);
    try {
      const updates = { ...drawerEdits };
      if (updates.uniform_sets !== '') updates.uniform_sets = parseInt(updates.uniform_sets, 10);
      await api.patch(`/admin/users/${selectedUser.id}`, updates);
      setUsers(prev => prev.map(u => u.id === selectedUser.id ? { ...u, ...updates } : u));
      setSelectedUser(null);
    } catch (err) { showToast(err?.response?.data?.error || 'שמירת השינויים נכשלה'); }
    finally { setDrawerSaving(false); }
  }

  if (error) {
    return (
      <div className="min-h-screen pt-[72px] flex items-center justify-center">
        <p className="text-red-500 text-sm">{error}</p>
      </div>
    );
  }

  // Supplier order card, shared by the live "הזמנות ספק" list and the read-only history.
  // Manual order: supplier picker + that supplier's products (low stock first) with tick + box qty.
  // The selection becomes the supplier's whole draft; the send buttons then open the send dialog.
  function renderManualOrderPanel() {
    const supplier = suppliers.find(s => s.id === manualSupplierId);
    const draft = manualDraftFor(supplier);
    const unassigned = eqCatalog.filter(i => !i.supplier_id).length;
    const isLow = (i) => (i.stock_qty ?? 0) <= (i.reorder_threshold ?? 0); // same red rule as the catalog list
    const items = eqCatalog
      .filter(i => i.supplier_id === manualSupplierId)
      .sort((a, b) => (isLow(b) - isLow(a)) || a.name.localeCompare(b.name, 'he'));
    // catalog_id -> order number of a sent (not yet received) order holding it
    const inSent = {};
    supplierOrders.filter(o => o.status === 'sent').forEach(o =>
      (o.supplier_order_items || []).forEach(i => { if (i.catalog_id) inSent[i.catalog_id] = o.order_number; }));
    const ticked = Object.keys(manualQty);
    const total = ticked.reduce((sum, id) => {
      const item = eqCatalog.find(i => i.id === id);
      return sum + (Number(item?.price_incl_vat) || 0) * (Number(manualQty[id]) || 0);
    }, 0);
    const canEmail = !!supplier?.email;
    const canWhatsapp = !!(supplier?.whatsapp || supplier?.phone);
    // Nothing ticked is only meaningful when it empties (cancels) an existing draft
    const canSubmit = !!supplier && !manualSaving && (ticked.length > 0 || !!draft);
    const toggle = (item) => setManualQty(q => {
      const next = { ...q };
      if (item.id in next) delete next[item.id];
      else next[item.id] = String(item.reorder_qty_boxes || 1);
      return next;
    });

    return (
      <div className="bg-white rounded-2xl border border-purple-200 mb-4" style={{ boxShadow: '0 4px 14px rgba(139,53,217,0.10)' }}>
        <div className="px-4 pt-4 pb-3 flex items-center justify-between gap-2">
          <p className="text-sm font-bold text-slate-800 flex items-center gap-1.5">
            <span className="material-symbols-outlined text-base text-brand-purple">add_shopping_cart</span>
            הזמנה חדשה מספק
          </p>
          <button onClick={closeManualOrder} className="w-9 h-9 flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-50" aria-label="סגור">
            <span className="material-symbols-outlined text-base">close</span>
          </button>
        </div>

        <div className="px-4 pb-3">
          <select
            value={manualSupplierId}
            onChange={e => selectManualSupplier(e.target.value)}
            className="w-full px-3 py-3 rounded-xl border border-slate-200 text-sm bg-white focus:outline-none focus:border-brand-purple"
          >
            <option value="">בחרו ספק…</option>
            {suppliers.map(s => <option key={s.id} value={s.id}>{supplierLabel(s)}</option>)}
          </select>
          {unassigned > 0 && (
            <p className="text-xs text-amber-600 mt-2">{unassigned} מוצרים ללא ספק משויך — שייכו אותם בקטלוג</p>
          )}
          {supplier && draft && (
            <p className="text-xs text-slate-500 mt-2">לספק יש טיוטה פתוחה #{draft.order_number} — הבחירה כאן תעדכן אותה</p>
          )}
          {supplier && !canEmail && !canWhatsapp && (
            <p className="text-xs text-red-600 mt-2">לספק אין אימייל/וואטסאפ — לא ניתן לשלוח</p>
          )}
        </div>

        {supplier && (items.length === 0 ? (
          <p className="text-sm text-slate-400 text-center py-6">אין מוצרים מקושרים לספק זה</p>
        ) : (
          <ul className="border-t border-slate-100 divide-y divide-slate-100">
            {items.map(item => {
              const on = item.id in manualQty;
              const perBox = item.stock_unit === 'unit' && item.units_per_box > 1 ? item.units_per_box : null;
              return (
                <li key={item.id} className={`px-4 py-3 flex items-center gap-3 ${on ? 'bg-purple-50/50' : ''}`}>
                  <button onClick={() => toggle(item)} className="flex items-center gap-3 flex-1 min-w-0 text-right" aria-pressed={on}>
                    <span className={`material-symbols-outlined text-2xl shrink-0 ${on ? 'text-brand-purple' : 'text-slate-300'}`}>
                      {on ? 'check_box' : 'check_box_outline_blank'}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-slate-800 truncate">{item.name}</span>
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1">
                        <span className={`text-xs font-bold px-2 py-0.5 rounded-lg ${isLow(item) ? 'bg-red-50 text-red-600' : 'bg-emerald-50 text-emerald-700'}`}>
                          מלאי: {item.stock_qty ?? 0}
                        </span>
                        {item.sku && <span className="text-xs text-slate-400">{item.sku}</span>}
                        {perBox && <span className="text-xs text-slate-400">{perBox} יח' בקרטון</span>}
                        {inSent[item.id] && <span className="text-xs text-slate-400">כבר בהזמנה #{inSent[item.id]} (נשלחה)</span>}
                      </span>
                    </span>
                  </button>
                  {on && (
                    <label className="flex flex-col items-center shrink-0">
                      <input
                        type="number" inputMode="numeric" min="1" step="1"
                        value={manualQty[item.id]}
                        onChange={e => setManualQty(q => ({ ...q, [item.id]: e.target.value }))}
                        className="w-16 px-2 py-2 rounded-xl border border-slate-200 text-sm text-center focus:outline-none focus:border-brand-purple"
                      />
                      <span className="text-[10px] text-slate-400 mt-0.5">קרטונים</span>
                    </label>
                  )}
                </li>
              );
            })}
          </ul>
        ))}

        {supplier && (
          <div className="sticky bottom-0 bg-white border-t border-slate-100 rounded-b-2xl px-4 py-3">
            <p className="text-xs text-slate-500 mb-2">
              נבחרו {ticked.length}{total > 0 && ` · סה"כ משוער ₪${total.toLocaleString('he-IL', { maximumFractionDigits: 0 })}`}
            </p>
            {ticked.length === 0 && draft ? (
              <button onClick={() => submitManualOrder(null)} disabled={!canSubmit}
                className="w-full py-3 rounded-xl text-sm font-bold text-red-600 bg-red-50 active:scale-95 transition-all disabled:opacity-50">
                בטל את הטיוטה #{draft.order_number}
              </button>
            ) : (
              <div className="flex gap-2">
                {canEmail && (
                  <button onClick={() => submitManualOrder('email')} disabled={!canSubmit}
                    className="flex-1 py-3 rounded-xl text-sm font-bold text-white brand-gradient active:scale-95 transition-all flex items-center justify-center gap-1.5 disabled:opacity-50">
                    <span className="material-symbols-outlined text-base">mail</span>
                    צור ושלח במייל
                  </button>
                )}
                {canWhatsapp && (
                  <button onClick={() => submitManualOrder('whatsapp')} disabled={!canSubmit}
                    className="flex-1 py-3 rounded-xl text-sm font-bold text-white bg-emerald-500 active:scale-95 transition-all flex items-center justify-center gap-1.5 disabled:opacity-50">
                    <span className="material-symbols-outlined text-base">chat</span>
                    צור ושלח בוואטסאפ
                  </button>
                )}
                {!canEmail && !canWhatsapp && (
                  <button onClick={() => submitManualOrder(null)} disabled={!canSubmit}
                    className="flex-1 py-3 rounded-xl text-sm font-bold text-white brand-gradient active:scale-95 transition-all disabled:opacity-50">
                    צור טיוטה
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  function renderSupplierOrderCard(order, { history = false } = {}) {
      const busy = supplierBusyId === order.id;
      const isDraft = order.status === 'draft';
      const items = order.supplier_order_items || [];
      // Catalog price is per box (purchase unit), e.g. capillaries ₪7,986 per box of 2,000
      const total = items.reduce((sum, i) => sum + (Number(i.unit_price_incl_vat) || 0) * i.qty_boxes, 0);
      const statusMeta = {
        draft: { label: 'ממתין לאישור', cls: 'bg-amber-50 text-amber-700' },
        sent: { label: order.channel === 'whatsapp' ? 'נשלח בוואטסאפ' : 'נשלח במייל', cls: 'bg-blue-50 text-blue-700' },
        received: { label: 'התקבל', cls: 'bg-emerald-50 text-emerald-700' },
        cancelled: { label: 'בוטל', cls: 'bg-slate-100 text-slate-500' },
      }[order.status];
      return (
        <div key={order.id} className={`bg-white rounded-2xl border border-slate-100 px-4 py-3.5 ${!history && ['received', 'cancelled'].includes(order.status) ? 'opacity-60' : ''}`}
          style={{ boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-sm font-bold text-slate-800 truncate">{order.supplier_contact_name || order.supplier_key}</p>
              <p className="text-xs text-slate-400 mt-0.5">
                #{order.order_number} · {formatDate(order.created_at)}{total > 0 && ` · כ-₪${total.toLocaleString('he-IL', { maximumFractionDigits: 0 })}`}
              </p>
              {history && (order.sent_at || order.received_at) && (
                <p className="text-xs mt-0.5">
                  {order.sent_at && <span className="text-blue-700 font-semibold">נשלח: {formatDate(order.sent_at)}</span>}
                  {order.sent_at && order.received_at && <span className="text-slate-300"> · </span>}
                  {order.received_at && <span className="text-emerald-700 font-semibold">התקבל: {formatDate(order.received_at)}</span>}
                </p>
              )}
            </div>
            <span className={`shrink-0 text-xs font-bold px-2.5 py-1 rounded-xl ${statusMeta.cls}`}>{statusMeta.label}</span>
          </div>

          <div className="mt-3 flex flex-col gap-2">
            {items.map(item => {
              const cat = item.equipment_catalog;
              const editValue = supplierQtyEdits[item.id] ?? String(item.qty_boxes);
              const aiDiffers = item.ai_qty_boxes != null && item.ai_qty_boxes !== item.qty_boxes;
              return (
                <div key={item.id} className="rounded-xl bg-slate-50 px-3 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-800 truncate">{item.name}</p>
                      {cat && isDraft && (
                        <p className="text-[11px] text-slate-400">מלאי: {cat.stock_qty} · סף: {cat.reorder_threshold ?? '—'}</p>
                      )}
                    </div>
                    {isDraft ? (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <input
                          type="number" min="1" step="1"
                          value={editValue}
                          disabled={busy}
                          onChange={e => setSupplierQtyEdits(ed => ({ ...ed, [item.id]: e.target.value }))}
                          onBlur={() => saveSupplierQty(order, item, editValue)}
                          className="w-16 px-2 py-1.5 text-sm text-center rounded-lg border border-slate-200 bg-white focus:outline-none focus:border-brand-purple/50"
                        />
                        <button
                          onClick={() => removeSupplierItem(order, item)}
                          disabled={busy}
                          className="w-7 h-7 flex items-center justify-center rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-50 transition-all"
                        >
                          <span className="material-symbols-outlined text-base">close</span>
                        </button>
                      </div>
                    ) : (
                      <span className="text-sm font-bold text-slate-700 shrink-0">כמות: {item.qty_boxes}</span>
                    )}
                  </div>
                  {isDraft && item.ai_reason && (
                    <div className="mt-2 flex items-start gap-1.5 text-[11px] text-brand-purple">
                      <span className="material-symbols-outlined text-sm shrink-0">auto_awesome</span>
                      <p className="flex-1">
                        הצעת AI: <b>{item.ai_qty_boxes}</b> — {item.ai_reason}
                      </p>
                      {aiDiffers && (
                        <button
                          onClick={() => saveSupplierQty(order, item, item.ai_qty_boxes)}
                          disabled={busy}
                          className="shrink-0 font-bold underline"
                        >
                          השתמש בהצעה
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {order.reply_status && (() => {
            const replyMeta = {
              confirmed: { label: 'אושר', icon: 'check_circle', cls: 'bg-emerald-50 text-emerald-700' },
              partial: { label: 'אישור חלקי', icon: 'rule', cls: 'bg-amber-50 text-amber-700' },
              out_of_stock: { label: 'חסר במלאי', icon: 'error', cls: 'bg-red-50 text-red-600' },
              price_change: { label: 'שינוי מחיר', icon: 'payments', cls: 'bg-amber-50 text-amber-700' },
              question: { label: 'שאלה מהספק', icon: 'help', cls: 'bg-blue-50 text-blue-700' },
              other: { label: 'תשובה מהספק', icon: 'mail', cls: 'bg-slate-100 text-slate-600' },
            }[order.reply_status];
            return (
              <div className="mt-3 rounded-xl border border-slate-100 px-3 py-2.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className={`inline-flex items-center gap-1 text-xs font-bold px-2 py-1 rounded-lg ${replyMeta.cls}`}>
                    <span className="material-symbols-outlined text-sm">{replyMeta.icon}</span>
                    {replyMeta.label}
                  </span>
                  <span className="text-[11px] text-slate-400">{formatDate(order.reply_received_at)}</span>
                </div>
                <p className="text-xs text-slate-700 leading-relaxed">{order.reply_summary}</p>
                {order.reply_delivery_date && (
                  <p className="text-xs text-slate-500">מועד אספקה: <span className="font-semibold text-slate-700">{order.reply_delivery_date}</span></p>
                )}
                {order.reply_web_link && (
                  <a href={order.reply_web_link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-brand-purple underline">
                    פתח את המייל ב-Outlook
                    <span className="material-symbols-outlined text-sm">open_in_new</span>
                  </a>
                )}
              </div>
            );
          })()}

          {isDraft && (
            <div className="mt-3 flex flex-wrap gap-2">
              {order.supplier_email && (
                <button
                  onClick={() => openComposer(order, 'email')}
                  disabled={busy}
                  className="flex-1 min-w-[140px] py-2.5 rounded-xl text-sm font-bold text-white brand-gradient active:scale-95 transition-all flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <span className="material-symbols-outlined text-base">mail</span>
                  אשר ושלח במייל
                </button>
              )}
              {(order.supplier_whatsapp || order.supplier_phone) && (
                <button
                  onClick={() => openComposer(order, 'whatsapp')}
                  disabled={busy}
                  className="flex-1 min-w-[140px] py-2.5 rounded-xl text-sm font-bold text-white bg-emerald-500 active:scale-95 transition-all flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <span className="material-symbols-outlined text-base">chat</span>
                  שלח בוואטסאפ
                </button>
              )}
              {!order.supplier_email && !order.supplier_whatsapp && !order.supplier_phone && (
                <p className="flex-1 text-xs text-red-500 self-center">לספק אין אימייל או וואטסאפ בקטלוג</p>
              )}
              <button
                onClick={() => cancelSupplierOrder(order)}
                disabled={busy}
                className="px-4 py-2.5 rounded-xl text-sm font-semibold text-slate-500 bg-slate-100 active:scale-95 transition-all disabled:opacity-50"
              >
                בטל
              </button>
            </div>
          )}
          {order.status === 'sent' && (
            <div className="mt-3 flex gap-2">
              <button
                onClick={() => receiveSupplierOrder(order)}
                disabled={busy}
                className="flex-1 py-2.5 rounded-xl text-sm font-bold text-white brand-gradient active:scale-95 transition-all flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                <span className="material-symbols-outlined text-base">inventory</span>
                סמן כהתקבל (מעדכן מלאי)
              </button>
              <button
                onClick={() => cancelSupplierOrder(order)}
                disabled={busy}
                className="px-4 py-2.5 rounded-xl text-sm font-semibold text-slate-500 bg-slate-100 active:scale-95 transition-all disabled:opacity-50"
              >
                בטל
              </button>
            </div>
          )}
        </div>
      );
  }

  function tabBadgeCount(tabId) {
    if (tabId === 'eq_orders') return pendingOrdersCount + draftSupplierOrdersCount;
    if (tabId === 'timeoff') return pendingTimeOffCount;
    return 0;
  }

  return (
    <div className="min-h-screen bg-slate-50 pt-20 pb-24 pr-16 lg:pr-0">
      {/* Mobile side rail (below lg, where BottomNav shows). Physical right edge = RTL start. */}
      <nav ref={railRef} aria-label="לשוניות ניהול"
        className="lg:hidden fixed right-0 top-[72px] bottom-0 w-16 z-30 bg-white border-l border-slate-100 overflow-y-auto pt-2 pb-4 flex flex-col items-center gap-1"
        style={{ scrollbarWidth: 'none' }}>
        {TABS.map(tab => {
          const active = activeTab === tab.id;
          const badge = tabBadgeCount(tab.id);
          return (
            <button
              key={tab.id}
              ref={el => { railItemRefs.current[tab.id] = el; }}
              onClick={() => setActiveTab(tab.id)}
              aria-current={active ? 'page' : undefined}
              className="w-14 shrink-0 flex flex-col items-center gap-0.5 py-1 active:scale-95 transition-transform"
            >
              <span className={`relative w-10 h-10 rounded-xl flex items-center justify-center transition-all ${active ? 'brand-gradient text-white' : 'text-slate-500'}`}
                style={active ? { boxShadow: '0 4px 14px rgba(139,53,217,0.3)' } : {}}>
                <span className="material-symbols-outlined text-[22px]" style={{ fontVariationSettings: active ? "'FILL' 1" : "'FILL' 0" }}>{tab.icon}</span>
                {badge > 0 && (
                  <span className="absolute -top-1 -left-1 bg-blue-500 text-white text-[9px] font-bold min-w-[16px] h-[16px] px-1 rounded-full flex items-center justify-center leading-none border border-white">
                    {badge}
                  </span>
                )}
              </span>
              <span className={`text-[10px] leading-tight text-center ${active ? 'font-bold text-brand-purple' : 'font-semibold text-slate-500'}`}>{tab.short}</span>
            </button>
          );
        })}
      </nav>

      {/* Page header */}
      <div className="px-4 pt-6 pb-2">
        <h1 className="text-xl font-extrabold text-slate-900 tracking-tight">לוח ניהול</h1>
        {loading
          ? <Bone className="h-3 w-16 mt-1.5" />
          : <p className="text-xs text-slate-400 mt-0.5">{users.length} עובדים</p>}
      </div>

      {/* Tabs — desktop row (mobile uses the side rail above) */}
      <div className="hidden lg:block px-4 mb-4">
        <ScrollTabs activeIndex={TABS.findIndex(tab => tab.id === activeTab)}>
          {TABS.map(tab => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-1.5 px-4 py-2 rounded-2xl text-sm font-bold transition-all active:scale-95 shrink-0 ${
                  active ? 'brand-gradient text-white' : 'bg-white text-slate-500 hover:bg-slate-100'
                }`}
                style={active ? { boxShadow: '0 4px 14px rgba(139,53,217,0.3)' } : {}}
              >
                <span className="material-symbols-outlined text-base" style={{ fontVariationSettings: active ? "'FILL' 1" : "'FILL' 0" }}>{tab.icon}</span>
                {tab.label}
                {tabBadgeCount(tab.id) > 0 && (
                  <span className="bg-blue-500 text-white text-[10px] font-bold min-w-[17px] h-[17px] px-1 rounded-full flex items-center justify-center leading-none">
                    {tabBadgeCount(tab.id)}
                  </span>
                )}
              </button>
            );
          })}
        </ScrollTabs>
      </div>

      {loading ? (
        <div className="px-4">
          {activeTab === 'directory'
            ? <ListSkeleton rows={8} gap="gap-2" lead="circle" trail="icon" />
            : <ListSkeleton rows={4} />}
        </div>
      ) : (
      <SwipeableTabsGroup>
      {/* ── Tab: Directory ─────────────────────────────────────────────── */}
      {activeTab === 'directory' && (
        <motion.div key="directory" {...panelMotionProps} className="px-4 space-y-2">
          {users.map(u => {
            const name = `${u.first_name || ''} ${u.last_name || ''}`.trim() || u.username;
            const initials = (`${(u.first_name || '')[0] || ''}${(u.last_name || '')[0] || ''}`.toUpperCase()) || u.username[0]?.toUpperCase() || '?';
            return (
              <button
                key={u.id}
                onClick={() => openDrawer(u)}
                className="w-full bg-white rounded-2xl border border-slate-100 px-4 py-3.5 flex items-center gap-3 text-left active:scale-[0.99] transition-all"
                style={{ boxShadow: '0 1px 4px rgba(0,0,0,0.04)' }}
              >
                <div className="w-10 h-10 rounded-full brand-gradient flex items-center justify-center text-white font-bold text-sm flex-shrink-0">
                  {initials}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <p className="font-bold text-slate-800 text-sm">{name}</p>
                    {u.is_admin && <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full brand-gradient text-white">מנהל</span>}
                  </div>
                  <p className="text-xs text-slate-400 mt-0.5 truncate">
                    {u.email || '—'}
                  </p>
                </div>
                <span className="material-symbols-outlined text-slate-300 text-xl flex-shrink-0">chevron_left</span>
              </button>
            );
          })}
        </motion.div>
      )}

      {/* ── Tab: Equipment ─────────────────────────────────────────────── */}
      {activeTab === 'equipment' && (
        <motion.div key="equipment" {...panelMotionProps} className="px-4 space-y-4">
          {/* Sub-tab toggle */}
          <div className="flex gap-2">
            {[{ id: 'grid', label: 'טבלה', icon: 'grid_view' }, { id: 'catalog', label: 'קטלוג', icon: 'list' }, { id: 'shipments', label: 'שינועים', icon: 'local_shipping' }].map(st => (
              <button
                key={st.id}
                onClick={() => setDevSubTab(st.id)}
                className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-semibold transition-all active:scale-95 ${
                  devSubTab === st.id ? 'brand-gradient text-white' : 'bg-white border border-slate-200 text-slate-500'
                }`}
                style={devSubTab === st.id ? { boxShadow: '0 4px 14px rgba(139,53,217,0.25)' } : {}}
              >
                <span className="material-symbols-outlined text-base" style={{ fontVariationSettings: devSubTab === st.id ? "'FILL' 1" : "'FILL' 0" }}>{st.icon}</span>
                {st.label}
              </button>
            ))}
          </div>

          {/* Grid sub-tab */}
          {devSubTab === 'grid' && (() => {
            const picked = deviceCatalog.find(d => d.id === gridDeviceId); // null = הכל (also if it was deleted)
            const shownDevices = picked ? [picked] : deviceCatalog;
            // One employee × device: claim (כן/לא), assigned units, flags
            const cellInfo = (u, device) => {
              const has = u.devices.some(d => d.id === device.id);
              const units = deviceUnits.filter(x => x.device_id === device.id && x.assigned_user_id === u.id);
              const missingSerial = units.some(x => !x.serial_number && !x.no_serial);
              const mismatch = has && units.length === 0
                ? 'העובד דיווח שיש לו אך אין יחידה משויכת'
                : !has && units.length > 0 ? 'יש יחידה משויכת אך העובד לא דיווח עליה' : null;
              return { has, units, missingSerial, mismatch };
            };
            // Device picked: only employees who have it (reported it, or hold a unit of it)
            const shownUsers = picked
              ? users.filter(u => { const c = cellInfo(u, picked); return c.has || c.units.length > 0; })
              : users;
            const userName = u => `${u.first_name || ''} ${u.last_name || ''}`.trim() || u.username;
            return (
            <div className="space-y-3">
              {/* Device picker */}
              <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1" style={{ scrollbarWidth: 'none' }}>
                {[{ id: 'all', name: 'הכל' }, ...deviceCatalog].map(d => {
                  const active = (picked?.id ?? 'all') === d.id;
                  return (
                    <button key={d.id} onClick={() => setGridDeviceId(d.id)}
                      className={`shrink-0 px-3.5 py-1.5 rounded-full text-xs font-bold transition-all active:scale-95 ${active ? 'brand-gradient text-white' : 'bg-white border border-slate-200 text-slate-500'}`}
                      style={active ? { boxShadow: '0 4px 14px rgba(139,53,217,0.25)' } : {}}>
                      {d.name}
                    </button>
                  );
                })}
              </div>

              {picked && (
                <p className="text-xs text-slate-400 px-1">
                  {shownUsers.length === 0 ? `לאף עובד אין ${picked.name}` : `${shownUsers.length} עובדים עם ${picked.name}`}
                </p>
              )}

              {/* Mobile: cards */}
              <div className="lg:hidden flex flex-col gap-2">
                {shownUsers.map(u => {
                  if (picked) {
                    const device = picked;
                    const c = cellInfo(u, device);
                    return (
                      <button key={u.id} onClick={() => openUnitModal(u.id, device.id)}
                        className={`w-full text-right bg-white rounded-2xl border px-4 py-3 flex items-center gap-3 active:scale-[0.99] transition-all ${c.mismatch ? 'border-amber-300' : 'border-slate-100'}`}
                        style={{ boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-bold text-slate-800 truncate">{userName(u)}</p>
                          <p className="text-[11px] text-slate-400 truncate mt-0.5">
                            {c.units.length === 0 ? 'אין יחידה משויכת'
                              : c.units.map(x => x.serial_number || (x.no_serial ? 'ללא מספר' : 'חסר מספר')).join(' · ')}
                          </p>
                          {c.mismatch && <p className="text-[11px] text-amber-600 font-semibold mt-0.5">{c.mismatch}</p>}
                        </div>
                        <span className={`relative shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold ${c.has ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-600'}`}>
                          {c.has ? 'כן' : 'לא'}
                          {c.units.length > 0 && <span className="text-[10px] font-semibold opacity-70">{c.units.length} יח׳</span>}
                          {c.missingSerial && <span className="absolute -top-1 -left-1 w-2.5 h-2.5 rounded-full bg-red-500 border border-white" />}
                        </span>
                      </button>
                    );
                  }
                  return (
                    <div key={u.id} className="bg-white rounded-2xl border border-slate-100 px-4 py-3"
                      style={{ boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
                      <div className="flex items-center justify-between gap-2 mb-2.5">
                        <p className="text-sm font-bold text-slate-800 truncate">{userName(u)}</p>
                        <span className="text-[10px] text-slate-400 shrink-0">דיווח: {u.last_reported ? formatDate(u.last_reported) : 'מעולם לא'}</span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {deviceCatalog.map(device => {
                          const c = cellInfo(u, device);
                          return (
                            <button key={device.id} onClick={() => openUnitModal(u.id, device.id)}
                              title={[c.mismatch, c.missingSerial && 'חסר מספר סידורי'].filter(Boolean).join(' · ') || undefined}
                              className={`relative inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold active:scale-95 transition-all ${c.has ? 'bg-emerald-100 text-emerald-700' : 'bg-red-50 text-red-500'} ${c.mismatch ? 'ring-2 ring-amber-400' : ''}`}>
                              <span className="material-symbols-outlined text-[13px]">{c.has ? 'check' : 'close'}</span>
                              {device.name}
                              {c.units.length > 0 && <span className="text-[10px] font-semibold opacity-70">{c.units.length}</span>}
                              {c.missingSerial && <span className="absolute -top-1 -left-1 w-2.5 h-2.5 rounded-full bg-red-500 border border-white" />}
                            </button>
                          );
                        })}
                        <button onClick={() => toggleEcho(u.id, u.echo_certified)}
                          className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold active:scale-95 transition-all ${u.echo_certified ? 'bg-emerald-100 text-emerald-700' : 'bg-red-50 text-red-500'}`}>
                          <span className="material-symbols-outlined text-[13px]">{u.echo_certified ? 'check' : 'close'}</span>
                          הסמכת אקו
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

            <div className="hidden lg:block overflow-x-auto" style={{ touchAction: 'pan-x pan-y' }}>
              <table className="min-w-full text-xs">
                <thead>
                  <tr className="bg-slate-50 text-[10px] uppercase tracking-wide text-slate-500 font-semibold">
                    <th className="sticky right-0 z-10 bg-slate-50 text-right px-3 py-2.5 min-w-[140px]">עובד</th>
                    {shownDevices.map(d => (
                      <th key={d.id} className="text-center px-3 py-2.5 min-w-[80px]">{d.name}</th>
                    ))}
                    <th className="text-center px-3 py-2.5 min-w-[90px]">הסמכת אקו</th>
                    <th className="text-center px-3 py-2.5 min-w-[110px]">דיווח אחרון</th>
                  </tr>
                </thead>
                <tbody>
                  {shownUsers.map((u, i) => {
                    const name = `${u.first_name || ''} ${u.last_name || ''}`.trim() || u.username;
                    const rowBg = i % 2 === 0 ? 'bg-white' : 'bg-slate-50/50';
                    return (
                      <tr key={u.id} className={`${rowBg} border-b border-slate-100`}>
                        <td className={`sticky right-0 z-10 ${rowBg} px-3 py-2.5 font-semibold text-slate-800 whitespace-nowrap`}>{name}</td>
                        {shownDevices.map(device => {
                          const { has, units: cellUnits, missingSerial, mismatch } = cellInfo(u, device);
                          return (
                            <td key={device.id} className="px-3 py-2.5 text-center">
                              <button
                                onClick={() => openUnitModal(u.id, device.id)}
                                title={[mismatch, missingSerial && 'חסר מספר סידורי'].filter(Boolean).join(' · ') || undefined}
                                className={`relative inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold transition-all active:scale-95 ${has ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-600'} ${mismatch ? 'ring-2 ring-amber-400' : ''}`}
                              >
                                {has ? 'כן' : 'לא'}
                                {cellUnits.length > 0 && <span className="text-[10px] font-semibold opacity-70">{cellUnits.length} יח׳</span>}
                                {missingSerial && <span className="absolute -top-1 -left-1 w-2.5 h-2.5 rounded-full bg-red-500 border border-white" />}
                              </button>
                            </td>
                          );
                        })}
                        <td className="px-3 py-2.5 text-center">
                          <button
                            onClick={() => toggleEcho(u.id, u.echo_certified)}
                            className={`px-2 py-1 rounded-lg text-[11px] font-bold transition-all active:scale-95 ${u.echo_certified ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-600'}`}
                          >{u.echo_certified ? 'כן' : 'לא'}</button>
                        </td>
                        <td className="px-3 py-2.5 text-center text-slate-400" title="התאריך שבו העובד דיווח לאחרונה בעצמו; עריכות מנהל למעלה אינן משנות תאריך זה">
                          {u.last_reported
                            ? formatDate(u.last_reported)
                            : 'מעולם לא'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            </div>
            );
          })()}

          {/* Shipments sub-tab (שינועים) */}
          {devSubTab === 'shipments' && (
            <DeviceShipmentsAdmin
              users={users}
              deviceCatalog={deviceCatalog}
              deviceUnits={deviceUnits || []}
              onUnitsChanged={() => { loadDeviceUnits({ background: true }); loadUsers({ background: true }); }}
              showToast={showToast}
            />
          )}

          {/* Catalog sub-tab */}
          {devSubTab === 'catalog' && (
            <div>
              <div className="flex gap-2 mb-4">
                <input
                  type="text"
                  value={newDeviceName}
                  onChange={e => setNewDeviceName(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && addDeviceCatalogItem()}
                  placeholder="שם המכשיר..."
                  className="flex-1 px-3 py-2.5 text-sm rounded-xl border border-slate-200 focus:border-brand-purple/50 focus:outline-none bg-white"
                />
                <button
                  onClick={addDeviceCatalogItem}
                  className="px-4 py-2.5 rounded-xl text-sm font-bold text-white brand-gradient active:scale-95 transition-all"
                  style={{ boxShadow: '0 4px 14px rgba(139,53,217,0.25)' }}
                >
                  הוספה
                </button>
              </div>
              {deviceCatalogLoading ? (
                <ListSkeleton rows={3} />
              ) : deviceCatalog.length === 0 ? (
                <div className="bg-white rounded-2xl border border-slate-100 py-10 flex flex-col items-center gap-2 text-slate-400"
                  style={{ boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
                  <span className="material-symbols-outlined text-3xl opacity-30">devices</span>
                  <p className="text-sm">אין עדיין מכשירים בקטלוג</p>
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  {deviceCatalog.map(item => {
                    const itemUnits = deviceUnits.filter(x => x.device_id === item.id);
                    const inWarehouse = itemUnits.filter(x => !x.assigned_user_id).length;
                    const missing = itemUnits.filter(x => !x.serial_number && !x.no_serial).length;
                    const expanded = expandedDeviceId === item.id;
                    return (
                    <div key={item.id} className="bg-white rounded-2xl border border-slate-100"
                      style={{ boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
                      <div className="px-4 py-3.5 flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => { setExpandedDeviceId(expanded ? null : item.id); setCatalogUnitSerial(''); setCatalogUnitNoSerial(false); }}
                        className="flex-1 flex items-center gap-2 text-right min-w-0"
                      >
                        <span className="material-symbols-outlined text-base text-slate-400">{expanded ? 'expand_less' : 'expand_more'}</span>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-800">{item.name}</p>
                          <p className="text-[11px] text-slate-400">
                            {itemUnits.length} יחידות · {inWarehouse} במחסן
                            {missing > 0 && <span className="text-red-500 font-semibold"> · {missing} חסר מספר סידורי</span>}
                          </p>
                        </div>
                      </button>
                      <button
                        onClick={() => deleteDeviceCatalogItem(item.id)}
                        className="w-8 h-8 flex items-center justify-center rounded-xl text-slate-400 hover:text-red-500 hover:bg-red-50 transition-all"
                      >
                        <span className="material-symbols-outlined text-base">delete</span>
                      </button>
                      </div>
                      {expanded && (
                        <div className="px-4 pb-3 border-t border-slate-100">
                          {itemUnits.length === 0 && <p className="text-xs text-slate-400 py-3">אין עדיין יחידות למכשיר זה</p>}
                          {itemUnits.map(unit => (
                            <DeviceUnitRow
                              key={unit.id}
                              unit={unit}
                              holder={unit.assigned_user_id ? `אצל ${userLabel(unit.assigned_user_id)}` : 'מחסן'}
                              onPatch={fields => patchUnit(unit.id, fields)}
                            >
                              {unit.assigned_user_id && (
                                <button onClick={() => patchUnit(unit.id, { assigned_user_id: null })} title="החזר למחסן"
                                  className="w-8 h-8 flex items-center justify-center rounded-xl text-slate-400 hover:text-brand-purple hover:bg-purple-50 transition-all">
                                  <span className="material-symbols-outlined text-base">warehouse</span>
                                </button>
                              )}
                              <button onClick={() => deleteUnit(unit)} title="מחיקת יחידה"
                                className="w-8 h-8 flex items-center justify-center rounded-xl text-slate-400 hover:text-red-500 hover:bg-red-50 transition-all">
                                <span className="material-symbols-outlined text-base">delete</span>
                              </button>
                            </DeviceUnitRow>
                          ))}
                          <div className="flex items-center gap-2 pt-3">
                            <input
                              type="text"
                              value={catalogUnitSerial}
                              maxLength={100}
                              onChange={e => setCatalogUnitSerial(e.target.value)}
                              onKeyDown={e => e.key === 'Enter' && addUnitToWarehouse(item.id)}
                              placeholder="מספר סידורי ליחידה חדשה..."
                              disabled={catalogUnitNoSerial}
                              className="flex-1 min-w-0 px-3 py-2 text-sm rounded-xl border border-slate-200 focus:border-brand-purple/50 focus:outline-none bg-white disabled:bg-slate-50"
                            />
                            <button onClick={() => addUnitToWarehouse(item.id)}
                              className="px-3 py-2 rounded-xl text-xs font-bold text-white brand-gradient active:scale-95 transition-all whitespace-nowrap">
                              הוסף למחסן
                            </button>
                          </div>
                          <label className="flex items-center gap-1 text-[11px] text-slate-500 cursor-pointer mt-1.5">
                            <input type="checkbox" checked={catalogUnitNoSerial}
                              onChange={e => { setCatalogUnitNoSerial(e.target.checked); if (e.target.checked) setCatalogUnitSerial(''); }} />
                            אין למכשיר מספר סידורי
                          </label>
                        </div>
                      )}
                    </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </motion.div>
      )}

      {/* ── Tab: Reports ───────────────────────────────────────────────── */}
      {activeTab === 'reports' && (
        <motion.div key="reports" {...panelMotionProps} className="px-4 space-y-4">
          {/* Sub-tab toggle */}
          <div className="flex gap-2">
            {[{ id: 'summary', label: 'דוחות חודשיים', icon: 'assignment' }, { id: 'cancel_reasons', label: 'סיבות ביטול', icon: 'event_busy' }, { id: 'other_tests', label: 'בדיקות אחר', icon: 'biotech' }].map(st => (
              <button
                key={st.id}
                onClick={() => setReportSubTab(st.id)}
                className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-semibold transition-all active:scale-95 ${
                  reportSubTab === st.id ? 'brand-gradient text-white' : 'bg-white border border-slate-200 text-slate-500'
                }`}
                style={reportSubTab === st.id ? { boxShadow: '0 4px 14px rgba(139,53,217,0.25)' } : {}}
              >
                <span className="material-symbols-outlined text-base" style={{ fontVariationSettings: reportSubTab === st.id ? "'FILL' 1" : "'FILL' 0" }}>{st.icon}</span>
                {st.label}
              </button>
            ))}
          </div>

          {reportSubTab === 'summary' && (<>
          {/* Month picker */}
          <div className="bg-white rounded-2xl border border-slate-100 p-4 flex items-center gap-3">
            <span className="material-symbols-outlined text-slate-400">calendar_month</span>
            <input
              type="month"
              value={reportMonth}
              onChange={e => setReportMonth(e.target.value)}
              className="flex-1 text-sm font-bold text-slate-800 border-0 focus:outline-none bg-transparent"
            />
          </div>

          {summaryLoading ? (
            <ListSkeleton rows={3} />
          ) : !reportSummary || !reportSummary.summaries.some(s => s.totals.days > 0) ? (
            <div className="bg-white rounded-2xl border border-slate-100 py-12 flex flex-col items-center gap-2 text-slate-400">
              <span className="material-symbols-outlined text-4xl opacity-30">inbox</span>
              <p className="text-sm font-medium">אין רשומות לחודש זה</p>
            </div>
          ) : (
            <div className="bg-white rounded-2xl border border-slate-100 overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-100">
                <p className="text-xs font-bold text-slate-500 uppercase tracking-wide">דוחות עובדים</p>
              </div>
              {reportSummary.summaries.filter(s => s.totals.days > 0).map(s => {
                const isDownloading = downloadingId === s.user.id;
                const isApproving  = approvingId   === s.user.id;
                const errMsg       = approveMsgs[s.user.id];
                const approvedAt   = s.approved?.at
                  ? formatDate(s.approved.at)
                  : null;
                return (
                  <div key={s.user.id} className="px-4 py-3.5 border-b border-slate-50 last:border-0">
                    <div className="flex items-center justify-between gap-3 flex-wrap">
                      <div className="min-w-0">
                        <p className="font-bold text-slate-800 text-sm">{s.user.name}</p>
                        <p className="text-[11px] text-slate-400 mt-0.5">{s.totals.days} {s.totals.days !== 1 ? 'ימים' : 'יום'} · {s.totals.total_tests} {s.totals.total_tests !== 1 ? 'בדיקות' : 'בדיקה'}</p>
                        {s.foodAudit?.overBy > 0 && (
                          <p className="text-[11px] font-bold text-amber-600 mt-1 flex items-center gap-1">
                            <span className="material-symbols-outlined text-sm">warning</span>
                            אוכל: ₪{s.foodAudit.claimed.toLocaleString()} נתבע / ₪{s.foodAudit.entitlement.toLocaleString()} מותר ({s.foodAudit.qualifyingDays} {s.foodAudit.qualifyingDays !== 1 ? 'ימים מזכים' : 'יום מזכה'}) — חריגה של ₪{s.foodAudit.overBy.toLocaleString()}
                          </p>
                        )}
                        {s.tollMissingReceipts > 0 && (
                          <p className="text-[11px] font-bold text-amber-600 mt-1 flex items-center gap-1">
                            <span className="material-symbols-outlined text-sm">warning</span>
                            {s.tollMissingReceipts === 1 ? 'יום אחד' : `${s.tollMissingReceipts} ימים`} עם כביש אגרה ללא קבלה
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-2 flex-shrink-0 flex-wrap justify-end">
                        {/* Open Report */}
                        <button
                          onClick={() => downloadReport(s.user.id, s.user.name)}
                          disabled={isDownloading}
                          className="flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-slate-600 hover:border-brand-purple/40 active:scale-95 transition-all disabled:opacity-50"
                        >
                          {isDownloading
                            ? <><span className="material-symbols-outlined text-sm animate-spin">progress_activity</span> מוריד...</>
                            : <><span className="material-symbols-outlined text-sm">download</span> פתח דוח</>
                          }
                        </button>

                        {/* Approve or badge */}
                        {approvedAt ? (
                          <span className="flex items-center gap-1 text-xs font-bold text-emerald-700 bg-emerald-50 px-2.5 py-1.5 rounded-xl border border-emerald-200 whitespace-nowrap">
                            <span className="material-symbols-outlined text-sm" style={{ fontVariationSettings: "'FILL' 1" }}>check_circle</span>
                            אושר {approvedAt}
                          </span>
                        ) : (
                          <button
                            onClick={() => approveUserReport(s.user.id)}
                            disabled={isApproving}
                            className="flex items-center gap-1.5 text-xs font-bold text-white brand-gradient px-3 py-1.5 rounded-xl active:scale-95 transition-all disabled:opacity-50"
                            style={{ boxShadow: '0 2px 8px rgba(139,53,217,0.25)' }}
                          >
                            {isApproving
                              ? <><span className="material-symbols-outlined text-sm animate-spin">progress_activity</span> מאשר...</>
                              : <><span className="material-symbols-outlined text-sm">send</span> אישור</>
                            }
                          </button>
                        )}
                      </div>
                    </div>
                    {errMsg && (
                      <p className="text-xs font-semibold mt-2 text-red-500">{errMsg}</p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          </>)}

          {/* Cancellation reasons sub-tab — soft-disable only, "אחר" is built-in and locked */}
          {reportSubTab === 'cancel_reasons' && (
            <div>
              <div className="flex gap-2 mb-4">
                <input
                  type="text"
                  value={newReasonLabel}
                  onChange={e => setNewReasonLabel(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && addCancelReason()}
                  maxLength={100}
                  placeholder="סיבת ביטול חדשה..."
                  className="flex-1 px-3 py-2.5 text-sm rounded-xl border border-slate-200 focus:border-brand-purple/50 focus:outline-none bg-white"
                />
                <button
                  onClick={addCancelReason}
                  className="px-4 py-2.5 rounded-xl text-sm font-bold text-white brand-gradient active:scale-95 transition-all"
                  style={{ boxShadow: '0 4px 14px rgba(139,53,217,0.25)' }}
                >
                  הוספה
                </button>
              </div>
              {cancelReasonsLoading && cancelReasons.length === 0 ? (
                <ListSkeleton rows={3} />
              ) : (
                <div className="flex flex-col gap-2">
                  {cancelReasons.map(r => (
                    <div key={r.id} className={`bg-white rounded-2xl border border-slate-100 px-4 py-3.5 flex items-center justify-between gap-2 ${r.active ? '' : 'opacity-60'}`}
                      style={{ boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
                      {editingReasonId === r.id ? (
                        <input
                          type="text"
                          value={editReasonLabel}
                          onChange={e => setEditReasonLabel(e.target.value)}
                          onKeyDown={e => e.key === 'Enter' && updateCancelReason(r.id, { label: editReasonLabel.trim() })}
                          maxLength={100}
                          autoFocus
                          className="flex-1 px-3 py-1.5 text-sm rounded-xl border border-slate-200 focus:border-brand-purple/50 focus:outline-none bg-white"
                        />
                      ) : (
                        <div className="flex items-center gap-2 min-w-0">
                          <p className="text-sm font-semibold text-slate-800 truncate">{r.label}</p>
                          {r.is_other && <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-500">קבועה · דורשת פירוט</span>}
                          {!r.active && <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-600">מושבתת</span>}
                        </div>
                      )}
                      {!r.is_other && (
                        <div className="flex items-center gap-1 flex-shrink-0">
                          {editingReasonId === r.id ? (
                            <>
                              <button
                                onClick={() => updateCancelReason(r.id, { label: editReasonLabel.trim() })}
                                className="w-8 h-8 flex items-center justify-center rounded-xl text-green-600 hover:bg-green-50 transition-all"
                              >
                                <span className="material-symbols-outlined text-base">check</span>
                              </button>
                              <button
                                onClick={() => setEditingReasonId(null)}
                                className="w-8 h-8 flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-50 transition-all"
                              >
                                <span className="material-symbols-outlined text-base">close</span>
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                onClick={() => { setEditingReasonId(r.id); setEditReasonLabel(r.label); }}
                                className="w-8 h-8 flex items-center justify-center rounded-xl text-slate-400 hover:text-brand-purple hover:bg-purple-50 transition-all"
                                title="שינוי שם"
                              >
                                <span className="material-symbols-outlined text-base">edit</span>
                              </button>
                              <button
                                onClick={() => updateCancelReason(r.id, { active: !r.active })}
                                className="w-8 h-8 flex items-center justify-center rounded-xl text-slate-400 hover:text-amber-600 hover:bg-amber-50 transition-all"
                                title={r.active ? 'השבתה' : 'הפעלה מחדש'}
                              >
                                <span className="material-symbols-outlined text-base">{r.active ? 'visibility_off' : 'visibility'}</span>
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
              <p className="text-[11px] text-slate-400 mt-3 px-1">סיבה מושבתת לא תוצג לעובדים, אך תמשיך להופיע בדוחות של ימים שבהם נבחרה.</p>
            </div>
          )}

          {/* "אחר" test types sub-tab — types listed under "אחר" on the entry page; soft-disable only */}
          {reportSubTab === 'other_tests' && (
            <div>
              <div className="flex gap-2 mb-4">
                <input
                  type="text"
                  value={newOtherTypeLabel}
                  onChange={e => setNewOtherTypeLabel(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && addOtherTestType()}
                  maxLength={100}
                  placeholder="סוג בדיקה חדש..."
                  className="flex-1 px-3 py-2.5 text-sm rounded-xl border border-slate-200 focus:border-brand-purple/50 focus:outline-none bg-white"
                />
                <button
                  onClick={addOtherTestType}
                  className="px-4 py-2.5 rounded-xl text-sm font-bold text-white brand-gradient active:scale-95 transition-all"
                  style={{ boxShadow: '0 4px 14px rgba(139,53,217,0.25)' }}
                >
                  הוספה
                </button>
              </div>
              {otherTestTypesLoading && otherTestTypes.length === 0 ? (
                <ListSkeleton rows={3} />
              ) : (
                <div className="flex flex-col gap-2">
                  {otherTestTypes.map(t => (
                    <div key={t.id} className={`bg-white rounded-2xl border border-slate-100 px-4 py-3.5 flex items-center justify-between gap-2 ${t.active ? '' : 'opacity-60'}`}
                      style={{ boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
                      {editingOtherTypeId === t.id ? (
                        <input
                          type="text"
                          value={editOtherTypeLabel}
                          onChange={e => setEditOtherTypeLabel(e.target.value)}
                          onKeyDown={e => e.key === 'Enter' && updateOtherTestType(t.id, { label: editOtherTypeLabel.trim() })}
                          maxLength={100}
                          autoFocus
                          className="flex-1 px-3 py-1.5 text-sm rounded-xl border border-slate-200 focus:border-brand-purple/50 focus:outline-none bg-white"
                        />
                      ) : (
                        <div className="flex items-center gap-2 min-w-0">
                          <p className="text-sm font-semibold text-slate-800 truncate" dir="auto">{t.label}</p>
                          {!t.active && <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-600">מושבת</span>}
                        </div>
                      )}
                      <div className="flex items-center gap-1 flex-shrink-0">
                        {editingOtherTypeId === t.id ? (
                          <>
                            <button
                              onClick={() => updateOtherTestType(t.id, { label: editOtherTypeLabel.trim() })}
                              className="w-8 h-8 flex items-center justify-center rounded-xl text-green-600 hover:bg-green-50 transition-all"
                            >
                              <span className="material-symbols-outlined text-base">check</span>
                            </button>
                            <button
                              onClick={() => setEditingOtherTypeId(null)}
                              className="w-8 h-8 flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-50 transition-all"
                            >
                              <span className="material-symbols-outlined text-base">close</span>
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              onClick={() => { setEditingOtherTypeId(t.id); setEditOtherTypeLabel(t.label); }}
                              className="w-8 h-8 flex items-center justify-center rounded-xl text-slate-400 hover:text-brand-purple hover:bg-purple-50 transition-all"
                              title="שינוי שם"
                            >
                              <span className="material-symbols-outlined text-base">edit</span>
                            </button>
                            <button
                              onClick={() => updateOtherTestType(t.id, { active: !t.active })}
                              className="w-8 h-8 flex items-center justify-center rounded-xl text-slate-400 hover:text-amber-600 hover:bg-amber-50 transition-all"
                              title={t.active ? 'השבתה' : 'הפעלה מחדש'}
                            >
                              <span className="material-symbols-outlined text-base">{t.active ? 'visibility_off' : 'visibility'}</span>
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
              <p className="text-[11px] text-slate-400 mt-3 px-1">סוגי הבדיקות מופיעים תחת "אחר" בדף הרישום ונספרים כבדיקות. סוג מושבת לא יוצג לעובדים, אך ימשיך להופיע בדוחות של ימים שבהם נרשם.</p>
            </div>
          )}
        </motion.div>
      )}
      {/* ── Tab: Portal (FAQ + Apps) ───────────────────────────────────── */}
      {activeTab === 'faq' && (
        <motion.div key="faq" {...panelMotionProps} className="px-4 space-y-4">
          {/* Sub-tab toggle */}
          <div className="flex gap-2">
            {[{ id: 'faq', label: 'שאלות נפוצות', icon: 'quiz' }, { id: 'apps', label: 'אפליקציות', icon: 'apps' }, { id: 'contacts', label: 'אנשי קשר', icon: 'call' }, { id: 'videos', label: 'סרטונים', icon: 'smart_display' }].map(st => {
              const active = portalSubTab === st.id;
              return (
                <button key={st.id} onClick={() => { setPortalSubTab(st.id); setAddingFaq(false); setEditingFaqId(null); setAddingApp(false); setEditingAppId(null); setAddingContact(false); setEditingContactId(null); setAddingVideo(false); setEditingVideoId(null); }}
                  className={`flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-2xl text-sm font-bold transition-all active:scale-95 ${active ? 'brand-gradient text-white' : 'bg-white text-slate-500 border border-slate-200'}`}
                  style={active ? { boxShadow: '0 4px 14px rgba(139,53,217,0.3)' } : {}}>
                  <span className="material-symbols-outlined text-base" style={{ fontVariationSettings: active ? "'FILL' 1" : "'FILL' 0" }}>{st.icon}</span>
                  {st.label}
                </button>
              );
            })}
          </div>

          {/* Apps sub-tab */}
          {portalSubTab === 'apps' && (
            <div className="space-y-3">
              {appCredsLoading ? (
                <ListSkeleton rows={3} />
              ) : (
                <>
                  {appCreds.length === 0 && !addingApp && (
                    <div className="bg-white rounded-2xl border border-slate-100 py-10 flex flex-col items-center gap-2 text-slate-400">
                      <span className="material-symbols-outlined text-4xl opacity-30">apps</span>
                      <p className="text-sm font-medium">אין עדיין אפליקציות</p>
                    </div>
                  )}
                  {appCreds.map((cred, i) => {
                    const isEditing = editingAppId === cred.id;
                    return (
                      <div key={cred.id} className="bg-white rounded-2xl border border-slate-100 p-4 space-y-3">
                        {isEditing ? (
                          <>
                            <Field label="שם האפליקציה" value={editAppName} onChange={setEditAppName} />
                            <Field label="שם משתמש" value={editAppUser} onChange={setEditAppUser} />
                            <Field label="סיסמה" value={editAppPass} onChange={setEditAppPass} />
                            {/* Image picker */}
                            <div>
                              <label className="block text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-1">תמונה</label>
                              <label className={`flex items-center gap-3 p-3 rounded-xl border cursor-pointer transition-all ${editAppImage ? 'border-brand-purple/40 bg-purple-50' : 'border-slate-200 hover:border-brand-purple/30'}`}>
                                {editAppImage ? (
                                  <img src={URL.createObjectURL(editAppImage)} className="w-8 h-8 rounded-lg object-cover flex-shrink-0" alt="" />
                                ) : cred.image_signed_url ? (
                                  <img src={cred.image_signed_url} className="w-8 h-8 rounded-lg object-cover flex-shrink-0" alt="" />
                                ) : (
                                  <span className="material-symbols-outlined text-slate-400 text-xl flex-shrink-0">image</span>
                                )}
                                <span className="text-xs text-slate-500 flex-1">{editAppImage ? editAppImage.name : cred.image_signed_url ? 'החלף תמונה' : 'העלה תמונה'}</span>
                                <input type="file" accept="image/*" className="hidden" onChange={e => setEditAppImage(e.target.files[0] || null)} />
                              </label>
                            </div>
                            <div className="flex gap-2">
                              <button onClick={() => updateApp(cred.id)} disabled={appSaving || !editAppName.trim() || !editAppUser.trim() || !editAppPass.trim()}
                                className="flex-1 py-2 rounded-xl text-sm font-bold text-white brand-gradient active:scale-95 transition-all disabled:opacity-50">שמור</button>
                              <button onClick={() => { setEditingAppId(null); setEditAppImage(null); }}
                                className="flex-1 py-2 rounded-xl text-sm font-bold text-slate-600 bg-slate-100 active:scale-95 transition-all">ביטול</button>
                            </div>
                          </>
                        ) : (
                          <div className="flex items-start gap-3">
                            <div className="flex flex-col gap-1 flex-shrink-0 pt-0.5">
                              <button onClick={() => moveApp(cred.id, 'up')} disabled={i === 0}
                                className="w-8 h-8 flex items-center justify-center rounded-lg bg-slate-50 text-slate-400 hover:bg-slate-100 active:scale-95 transition-all disabled:opacity-20">
                                <span className="material-symbols-outlined text-base">arrow_upward</span>
                              </button>
                              <button onClick={() => moveApp(cred.id, 'down')} disabled={i === appCreds.length - 1}
                                className="w-8 h-8 flex items-center justify-center rounded-lg bg-slate-50 text-slate-400 hover:bg-slate-100 active:scale-95 transition-all disabled:opacity-20">
                                <span className="material-symbols-outlined text-base">arrow_downward</span>
                              </button>
                            </div>
                            {cred.image_signed_url && (
                              <img src={cred.image_signed_url} className="w-10 h-10 rounded-xl object-cover flex-shrink-0" alt={cred.name} />
                            )}
                            <div className="flex-1 min-w-0 cursor-pointer" onClick={() => { setEditingAppId(cred.id); setEditAppName(cred.name); setEditAppUser(cred.username); setEditAppPass(cred.password); setEditAppImage(null); }}>
                              <p className="text-sm font-bold text-slate-800">{cred.name}</p>
                              <p className="text-xs text-slate-400 mt-0.5">{cred.username}</p>
                              <p className="text-[10px] text-brand-purple mt-1 font-medium">הקש לעריכה</p>
                            </div>
                            <button onClick={() => deleteApp(cred.id)}
                              className="flex-shrink-0 w-8 h-8 flex items-center justify-center rounded-lg bg-red-50 text-red-400 hover:bg-red-100 active:scale-95 transition-all">
                              <span className="material-symbols-outlined text-base">delete</span>
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {addingApp ? (
                    <div className="bg-white rounded-2xl border border-brand-purple/20 p-4 space-y-3">
                      <p className="text-xs font-bold text-slate-500 uppercase tracking-wide">אפליקציה חדשה</p>
                      <Field label="שם האפליקציה" value={newAppName} onChange={setNewAppName} />
                      <Field label="שם משתמש" value={newAppUser} onChange={setNewAppUser} />
                      <Field label="סיסמה" value={newAppPass} onChange={setNewAppPass} />
                      {/* Image picker */}
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-1">תמונה</label>
                        <label className={`flex items-center gap-3 p-3 rounded-xl border cursor-pointer transition-all ${newAppImage ? 'border-brand-purple/40 bg-purple-50' : 'border-slate-200 hover:border-brand-purple/30'}`}>
                          {newAppImage ? (
                            <img src={URL.createObjectURL(newAppImage)} className="w-8 h-8 rounded-lg object-cover flex-shrink-0" alt="" />
                          ) : (
                            <span className="material-symbols-outlined text-slate-400 text-xl flex-shrink-0">image</span>
                          )}
                          <span className="text-xs text-slate-500 flex-1">{newAppImage ? newAppImage.name : 'העלה תמונה (רשות)'}</span>
                          <input type="file" accept="image/*" className="hidden" onChange={e => setNewAppImage(e.target.files[0] || null)} />
                        </label>
                      </div>
                      <div className="flex gap-2">
                        <button onClick={saveApp} disabled={appSaving || !newAppName.trim() || !newAppUser.trim() || !newAppPass.trim()}
                          className="flex-1 py-2.5 rounded-xl text-sm font-bold text-white brand-gradient active:scale-95 transition-all disabled:opacity-50">
                          {appSaving ? 'שומר...' : 'שמור'}
                        </button>
                        <button onClick={() => { setAddingApp(false); setNewAppName(''); setNewAppUser(''); setNewAppPass(''); setNewAppImage(null); }}
                          className="flex-1 py-2.5 rounded-xl text-sm font-bold text-slate-600 bg-slate-100 active:scale-95 transition-all">ביטול</button>
                      </div>
                    </div>
                  ) : (
                    <button onClick={() => { setAddingApp(true); setEditingAppId(null); }}
                      className="w-full py-3 rounded-2xl text-sm font-bold text-brand-purple border-2 border-dashed border-brand-purple/30 hover:border-brand-purple/50 bg-white active:scale-95 transition-all flex items-center justify-center gap-2">
                      <span className="material-symbols-outlined text-base">add</span>הוספת אפליקציה
                    </button>
                  )}
                </>
              )}
            </div>
          )}

          {/* FAQ sub-tab */}
          {portalSubTab === 'faq' && (
          <div className="space-y-4">
          {/* Category toggle */}
          <div className="flex gap-2">
            {FAQ_CATEGORIES.map(cat => {
              const active = faqCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  onClick={() => { setFaqCategory(cat.id); setAddingFaq(false); setEditingFaqId(null); }}
                  className={`flex-1 py-2.5 rounded-2xl text-sm font-bold transition-all active:scale-95 ${
                    active ? 'brand-gradient text-white' : 'bg-white text-slate-500 border border-slate-200'
                  }`}
                  style={active ? { boxShadow: '0 4px 14px rgba(139,53,217,0.3)' } : {}}
                  dir="rtl"
                >
                  {cat.label}
                </button>
              );
            })}
          </div>

          {faqLoading ? (
            <ListSkeleton rows={3} />
          ) : (
            <>
              {/* Question list */}
              {faqItems[faqCategory].length === 0 && !addingFaq && (
                <div className="bg-white rounded-2xl border border-slate-100 py-10 flex flex-col items-center gap-2 text-slate-400">
                  <span className="material-symbols-outlined text-4xl opacity-30">quiz</span>
                  <p className="text-sm font-medium">אין עדיין שאלות</p>
                </div>
              )}

              {faqItems[faqCategory].map((item, i) => {
                const isEditing = editingFaqId === item.id;
                const total = faqItems[faqCategory].length;
                return (
                  <div key={item.id} className="bg-white rounded-2xl border border-slate-100 p-4 space-y-3">
                    {isEditing ? (
                      <>
                        <input
                          value={editFaqQ}
                          onChange={e => setEditFaqQ(e.target.value)}
                          dir="rtl"
                          placeholder="שאלה"
                          className="w-full px-3 py-2.5 text-sm rounded-xl border border-slate-200 focus:border-brand-purple/50 focus:outline-none"
                        />
                        <textarea
                          value={editFaqA}
                          onChange={e => setEditFaqA(e.target.value)}
                          dir="rtl"
                          rows={3}
                          placeholder="תשובה"
                          className="w-full px-3 py-2.5 text-sm rounded-xl border border-slate-200 focus:border-brand-purple/50 focus:outline-none resize-none"
                        />
                        <div className="flex gap-2">
                          <button
                            onClick={() => updateFaq(item.id)}
                            disabled={faqSaving || !editFaqQ.trim() || !editFaqA.trim()}
                            className="flex-1 py-2 rounded-xl text-sm font-bold text-white brand-gradient active:scale-95 transition-all disabled:opacity-50"
                          >שמור</button>
                          <button
                            onClick={() => setEditingFaqId(null)}
                            className="flex-1 py-2 rounded-xl text-sm font-bold text-slate-600 bg-slate-100 active:scale-95 transition-all"
                          >ביטול</button>
                        </div>
                      </>
                    ) : (
                      <div className="flex items-start gap-3">
                        {/* Reorder buttons */}
                        <div className="flex flex-col gap-1 flex-shrink-0 pt-0.5">
                          <button
                            onClick={() => moveFaq(item.id, 'up')}
                            disabled={i === 0}
                            className="w-8 h-8 flex items-center justify-center rounded-lg bg-slate-50 text-slate-400 hover:bg-slate-100 active:scale-95 transition-all disabled:opacity-20"
                          >
                            <span className="material-symbols-outlined text-base">arrow_upward</span>
                          </button>
                          <button
                            onClick={() => moveFaq(item.id, 'down')}
                            disabled={i === total - 1}
                            className="w-8 h-8 flex items-center justify-center rounded-lg bg-slate-50 text-slate-400 hover:bg-slate-100 active:scale-95 transition-all disabled:opacity-20"
                          >
                            <span className="material-symbols-outlined text-base">arrow_downward</span>
                          </button>
                        </div>

                        {/* Content — tap to edit */}
                        <div
                          className="flex-1 min-w-0 cursor-pointer"
                          onClick={() => { setEditingFaqId(item.id); setEditFaqQ(item.question); setEditFaqA(item.answer); }}
                        >
                          <p className="text-sm font-semibold text-slate-800 leading-snug" dir="rtl">{item.question}</p>
                          <p className="text-xs text-slate-400 mt-1 leading-relaxed line-clamp-2" dir="rtl">{item.answer}</p>
                          <p className="text-[10px] text-brand-purple mt-1.5 font-medium">הקש לעריכה</p>
                        </div>

                        {/* Delete */}
                        <button
                          onClick={() => deleteFaq(item.id)}
                          className="flex-shrink-0 w-8 h-8 flex items-center justify-center rounded-lg bg-red-50 text-red-400 hover:bg-red-100 active:scale-95 transition-all"
                        >
                          <span className="material-symbols-outlined text-base">delete</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}

              {/* Add question form / button */}
              {addingFaq ? (
                <div className="bg-white rounded-2xl border border-brand-purple/20 p-4 space-y-3">
                  <p className="text-xs font-bold text-slate-500 uppercase tracking-wide">שאלה חדשה</p>
                  <input
                    value={newFaqQ}
                    onChange={e => setNewFaqQ(e.target.value)}
                    dir="rtl"
                    placeholder="שאלה..."
                    className="w-full px-3 py-2.5 text-sm rounded-xl border border-slate-200 focus:border-brand-purple/50 focus:outline-none"
                  />
                  <textarea
                    value={newFaqA}
                    onChange={e => setNewFaqA(e.target.value)}
                    dir="rtl"
                    rows={3}
                    placeholder="תשובה..."
                    className="w-full px-3 py-2.5 text-sm rounded-xl border border-slate-200 focus:border-brand-purple/50 focus:outline-none resize-none"
                  />
                  <div className="flex gap-2">
                    <button
                      onClick={saveFaq}
                      disabled={faqSaving || !newFaqQ.trim() || !newFaqA.trim()}
                      className="flex-1 py-2.5 rounded-xl text-sm font-bold text-white brand-gradient active:scale-95 transition-all disabled:opacity-50"
                    >
                      {faqSaving ? 'שומר...' : 'שמור'}
                    </button>
                    <button
                      onClick={() => { setAddingFaq(false); setNewFaqQ(''); setNewFaqA(''); }}
                      className="flex-1 py-2.5 rounded-xl text-sm font-bold text-slate-600 bg-slate-100 active:scale-95 transition-all"
                    >ביטול</button>
                  </div>
                </div>
              ) : (
                <button
                  onClick={() => { setAddingFaq(true); setEditingFaqId(null); }}
                  className="w-full py-3 rounded-2xl text-sm font-bold text-brand-purple border-2 border-dashed border-brand-purple/30 hover:border-brand-purple/50 bg-white active:scale-95 transition-all flex items-center justify-center gap-2"
                >
                  <span className="material-symbols-outlined text-base">add</span>
                  הוספת שאלה
                </button>
              )}
            </>
          )}
          </div>
          )}

          {/* Contacts sub-tab */}
          {portalSubTab === 'contacts' && (
            <div className="space-y-3">
              {contactsLoading ? (
                <ListSkeleton rows={3} />
              ) : (
                <>
                  {contacts.length === 0 && !addingContact && (
                    <div className="bg-white rounded-2xl border border-slate-100 py-10 flex flex-col items-center gap-2 text-slate-400">
                      <span className="material-symbols-outlined text-4xl opacity-30">call</span>
                      <p className="text-sm font-medium">אין עדיין אנשי קשר</p>
                    </div>
                  )}
                  {contacts.map((c, i) => {
                    const isEditing = editingContactId === c.id;
                    return (
                      <div key={c.id} className="bg-white rounded-2xl border border-slate-100 p-4 space-y-3">
                        {isEditing ? (
                          <>
                            <Field label="שם" value={editContact.name} onChange={v => setEditContact(p => ({ ...p, name: v }))} />
                            <Field label="תפקיד" value={editContact.title} onChange={v => setEditContact(p => ({ ...p, title: v }))} placeholder="לדוגמה: מנהל משאבי אנוש" />
                            <Field label="טלפון" value={editContact.phone} onChange={v => setEditContact(p => ({ ...p, phone: v }))} type="tel" />
                            <div className="flex gap-2">
                              <button onClick={() => updateContact(c.id)} disabled={contactSaving || !editContact.name.trim() || !editContact.phone.trim()}
                                className="flex-1 py-2 rounded-xl text-sm font-bold text-white brand-gradient active:scale-95 transition-all disabled:opacity-50">שמור</button>
                              <button onClick={() => setEditingContactId(null)}
                                className="flex-1 py-2 rounded-xl text-sm font-bold text-slate-600 bg-slate-100 active:scale-95 transition-all">ביטול</button>
                            </div>
                          </>
                        ) : (
                          <div className="flex items-center gap-3">
                            <div className="flex flex-col gap-1 flex-shrink-0">
                              <button onClick={() => moveContact(c.id, 'up')} disabled={i === 0}
                                className="w-8 h-8 flex items-center justify-center rounded-lg bg-slate-50 text-slate-400 hover:bg-slate-100 active:scale-95 transition-all disabled:opacity-20">
                                <span className="material-symbols-outlined text-base">arrow_upward</span>
                              </button>
                              <button onClick={() => moveContact(c.id, 'down')} disabled={i === contacts.length - 1}
                                className="w-8 h-8 flex items-center justify-center rounded-lg bg-slate-50 text-slate-400 hover:bg-slate-100 active:scale-95 transition-all disabled:opacity-20">
                                <span className="material-symbols-outlined text-base">arrow_downward</span>
                              </button>
                            </div>
                            <div className="w-10 h-10 rounded-full brand-gradient flex items-center justify-center text-white font-bold text-sm flex-shrink-0">
                              {(c.name[0] || '?').toUpperCase()}
                            </div>
                            <div className="flex-1 min-w-0 cursor-pointer" onClick={() => { setEditingContactId(c.id); setEditContact({ name: c.name, title: c.title || '', phone: c.phone }); }}>
                              <p className="text-sm font-bold text-slate-800">{c.name}</p>
                              {c.title && <p className="text-xs text-slate-400 mt-0.5">{c.title}</p>}
                              <p className="text-xs text-slate-500 mt-0.5" dir="ltr">{formatPhone(c.phone)}</p>
                              <p className="text-[10px] text-brand-purple mt-1 font-medium">הקש לעריכה</p>
                            </div>
                            <a href={`tel:${c.phone}`}
                              className="flex items-center gap-1.5 text-xs font-bold text-white brand-gradient px-3 py-1.5 rounded-xl active:scale-95 transition-all flex-shrink-0"
                              style={{ boxShadow: '0 2px 8px rgba(139,53,217,0.25)' }}>
                              <span className="material-symbols-outlined text-sm" style={{ fontVariationSettings: "'FILL' 1" }}>call</span>
                              התקשר
                            </a>
                            <button onClick={() => deleteContact(c.id)}
                              className="flex-shrink-0 w-8 h-8 flex items-center justify-center rounded-lg bg-red-50 text-red-400 hover:bg-red-100 active:scale-95 transition-all">
                              <span className="material-symbols-outlined text-base">delete</span>
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {addingContact ? (
                    <div className="bg-white rounded-2xl border border-brand-purple/20 p-4 space-y-3">
                      <p className="text-xs font-bold text-slate-500 uppercase tracking-wide">איש קשר חדש</p>
                      <Field label="שם" value={newContact.name} onChange={v => setNewContact(p => ({ ...p, name: v }))} />
                      <Field label="תפקיד" value={newContact.title} onChange={v => setNewContact(p => ({ ...p, title: v }))} placeholder="לדוגמה: מנהל משאבי אנוש" />
                      <Field label="טלפון" value={newContact.phone} onChange={v => setNewContact(p => ({ ...p, phone: v }))} type="tel" />
                      <div className="flex gap-2">
                        <button onClick={saveContact} disabled={contactSaving || !newContact.name.trim() || !newContact.phone.trim()}
                          className="flex-1 py-2.5 rounded-xl text-sm font-bold text-white brand-gradient active:scale-95 transition-all disabled:opacity-50">
                          {contactSaving ? 'שומר...' : 'שמור'}
                        </button>
                        <button onClick={() => { setAddingContact(false); setNewContact({ name: '', title: '', phone: '' }); }}
                          className="flex-1 py-2.5 rounded-xl text-sm font-bold text-slate-600 bg-slate-100 active:scale-95 transition-all">ביטול</button>
                      </div>
                    </div>
                  ) : (
                    <button onClick={() => { setAddingContact(true); setEditingContactId(null); }}
                      className="w-full py-3 rounded-2xl text-sm font-bold text-brand-purple border-2 border-dashed border-brand-purple/30 hover:border-brand-purple/50 bg-white active:scale-95 transition-all flex items-center justify-center gap-2">
                      <span className="material-symbols-outlined text-base">add</span>הוספת איש קשר
                    </button>
                  )}
                </>
              )}
            </div>
          )}

          {/* Videos sub-tab */}
          {portalSubTab === 'videos' && (
            <div className="space-y-3">
              {tutorialsLoading ? (
                <ListSkeleton rows={3} />
              ) : (
                <>
                  {tutorialVideos.length === 0 && !addingVideo && (
                    <div className="bg-white rounded-2xl border border-slate-100 py-10 flex flex-col items-center gap-2 text-slate-400">
                      <span className="material-symbols-outlined text-4xl opacity-30">smart_display</span>
                      <p className="text-sm font-medium">אין עדיין סרטונים</p>
                    </div>
                  )}
                  {tutorialVideos.map((v, i) => {
                    const isEditing = editingVideoId === v.id;
                    const deviceLabel = v.device_name_other || deviceCatalog.find(d => d.id === v.device_id)?.name;
                    return (
                      <div key={v.id} className="bg-white rounded-2xl border border-slate-100 p-4 space-y-3">
                        {isEditing ? (
                          <>
                            <Field label="כותרת" value={editVideoTitle} onChange={setEditVideoTitle} />
                            <div>
                              <label className="block text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-1">מכשיר</label>
                              <select
                                value={editVideoDeviceId}
                                onChange={e => setEditVideoDeviceId(e.target.value)}
                                className="w-full px-3 py-2.5 text-sm rounded-xl border border-slate-200 focus:border-brand-purple/50 focus:outline-none bg-white"
                              >
                                <option value="">ללא</option>
                                {deviceCatalog.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
                                <option value="__other__">אחר...</option>
                              </select>
                              {editVideoDeviceId === '__other__' && (
                                <input
                                  value={editVideoDeviceOther}
                                  onChange={e => setEditVideoDeviceOther(e.target.value)}
                                  placeholder="שם המכשיר"
                                  className="mt-2 w-full px-3 py-2.5 text-sm rounded-xl border border-slate-200 focus:border-brand-purple/50 focus:outline-none bg-white"
                                />
                              )}
                            </div>
                            <div>
                              <label className="block text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-1">תיאור</label>
                              <textarea
                                value={editVideoDesc}
                                onChange={e => setEditVideoDesc(e.target.value)}
                                rows={3}
                                className="w-full px-3 py-2.5 text-sm rounded-xl border border-slate-200 focus:border-brand-purple/50 focus:outline-none bg-white resize-none"
                              />
                            </div>
                            <div className="flex gap-2">
                              <button onClick={() => updateVideo(v.id)} disabled={videoSaving || !editVideoTitle.trim()}
                                className="flex-1 py-2 rounded-xl text-sm font-bold text-white brand-gradient active:scale-95 transition-all disabled:opacity-50">שמור</button>
                              <button onClick={() => setEditingVideoId(null)}
                                className="flex-1 py-2 rounded-xl text-sm font-bold text-slate-600 bg-slate-100 active:scale-95 transition-all">ביטול</button>
                            </div>
                          </>
                        ) : (
                          <div className="flex items-start gap-3">
                            <div className="flex flex-col gap-1 flex-shrink-0 pt-0.5">
                              <button onClick={() => moveVideo(v.id, 'up')} disabled={i === 0}
                                className="w-8 h-8 flex items-center justify-center rounded-lg bg-slate-50 text-slate-400 hover:bg-slate-100 active:scale-95 transition-all disabled:opacity-20">
                                <span className="material-symbols-outlined text-base">arrow_upward</span>
                              </button>
                              <button onClick={() => moveVideo(v.id, 'down')} disabled={i === tutorialVideos.length - 1}
                                className="w-8 h-8 flex items-center justify-center rounded-lg bg-slate-50 text-slate-400 hover:bg-slate-100 active:scale-95 transition-all disabled:opacity-20">
                                <span className="material-symbols-outlined text-base">arrow_downward</span>
                              </button>
                            </div>
                            <div className="w-10 h-10 rounded-xl bg-slate-100 flex items-center justify-center flex-shrink-0">
                              <span className="material-symbols-outlined text-slate-400 text-lg">{v.source_type === 'upload' ? 'movie' : 'link'}</span>
                            </div>
                            <div className="flex-1 min-w-0 cursor-pointer" onClick={() => {
                              setEditingVideoId(v.id);
                              setEditVideoTitle(v.title);
                              setEditVideoDeviceId(v.device_id || (v.device_name_other ? '__other__' : ''));
                              setEditVideoDeviceOther(v.device_name_other || '');
                              setEditVideoDesc(v.description || '');
                            }}>
                              <p className="text-sm font-bold text-slate-800">{v.title}</p>
                              {deviceLabel && <p className="text-xs text-slate-400 mt-0.5">{deviceLabel}</p>}
                              <p className="text-[10px] text-brand-purple mt-1 font-medium">הקש לעריכה</p>
                            </div>
                            <button onClick={() => deleteVideo(v.id)}
                              className="flex-shrink-0 w-8 h-8 flex items-center justify-center rounded-lg bg-red-50 text-red-400 hover:bg-red-100 active:scale-95 transition-all">
                              <span className="material-symbols-outlined text-base">delete</span>
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {addingVideo ? (
                    <div className="bg-white rounded-2xl border border-brand-purple/20 p-4 space-y-3">
                      <p className="text-xs font-bold text-slate-500 uppercase tracking-wide">סרטון חדש</p>
                      <Field label="כותרת" value={newVideoTitle} onChange={setNewVideoTitle} />
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-1">מכשיר</label>
                        <select
                          value={newVideoDeviceId}
                          onChange={e => setNewVideoDeviceId(e.target.value)}
                          className="w-full px-3 py-2.5 text-sm rounded-xl border border-slate-200 focus:border-brand-purple/50 focus:outline-none bg-white"
                        >
                          <option value="">ללא</option>
                          {deviceCatalog.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
                          <option value="__other__">אחר...</option>
                        </select>
                        {newVideoDeviceId === '__other__' && (
                          <input
                            value={newVideoDeviceOther}
                            onChange={e => setNewVideoDeviceOther(e.target.value)}
                            placeholder="שם המכשיר"
                            className="mt-2 w-full px-3 py-2.5 text-sm rounded-xl border border-slate-200 focus:border-brand-purple/50 focus:outline-none bg-white"
                          />
                        )}
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-1">תיאור</label>
                        <textarea
                          value={newVideoDesc}
                          onChange={e => setNewVideoDesc(e.target.value)}
                          rows={3}
                          className="w-full px-3 py-2.5 text-sm rounded-xl border border-slate-200 focus:border-brand-purple/50 focus:outline-none bg-white resize-none"
                        />
                      </div>
                      {/* Upload vs Link toggle */}
                      <div className="flex gap-2">
                        {[['upload', 'העלאת קובץ'], ['link', 'הדבקת קישור']].map(([mode, label]) => (
                          <button key={mode} type="button"
                            onClick={() => setNewVideoSourceType(mode)}
                            className={`flex-1 py-2 rounded-xl text-xs font-bold transition-all active:scale-95 ${
                              newVideoSourceType === mode ? 'brand-gradient text-white' : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
                            }`}
                          >{label}</button>
                        ))}
                      </div>
                      {newVideoSourceType === 'upload' ? (
                        <label className={`flex items-center gap-3 p-3 rounded-xl border cursor-pointer transition-all ${newVideoFile ? 'border-brand-purple/40 bg-purple-50' : 'border-slate-200 hover:border-brand-purple/30'}`}>
                          <span className="material-symbols-outlined text-slate-400 text-xl flex-shrink-0">movie</span>
                          <span className="text-xs text-slate-500 flex-1">{newVideoFile ? newVideoFile.name : 'בחר קובץ וידאו (עד 200MB)'}</span>
                          <input type="file" accept="video/*" className="hidden" onChange={e => setNewVideoFile(e.target.files[0] || null)} />
                        </label>
                      ) : (
                        <Field label="קישור לסרטון" value={newVideoUrl} onChange={setNewVideoUrl} placeholder="https://youtube.com/..." />
                      )}
                      <div className="flex gap-2">
                        <button onClick={saveVideo}
                          disabled={videoSaving || !newVideoTitle.trim() || (newVideoSourceType === 'upload' ? !newVideoFile : !newVideoUrl.trim()) || (newVideoFile && newVideoFile.size > 200 * 1024 * 1024)}
                          className="flex-1 py-2.5 rounded-xl text-sm font-bold text-white brand-gradient active:scale-95 transition-all disabled:opacity-50">
                          {videoSaving ? 'שומר...' : 'שמור'}
                        </button>
                        <button onClick={() => { setAddingVideo(false); setNewVideoTitle(''); setNewVideoDeviceId(''); setNewVideoDeviceOther(''); setNewVideoDesc(''); setNewVideoFile(null); setNewVideoUrl(''); }}
                          className="flex-1 py-2.5 rounded-xl text-sm font-bold text-slate-600 bg-slate-100 active:scale-95 transition-all">ביטול</button>
                      </div>
                      {newVideoFile && newVideoFile.size > 200 * 1024 * 1024 && (
                        <p className="text-xs font-semibold text-red-500">הקובץ חורג מהמגבלה של 200MB</p>
                      )}
                    </div>
                  ) : (
                    <button onClick={() => { setAddingVideo(true); setEditingVideoId(null); }}
                      className="w-full py-3 rounded-2xl text-sm font-bold text-brand-purple border-2 border-dashed border-brand-purple/30 hover:border-brand-purple/50 bg-white active:scale-95 transition-all flex items-center justify-center gap-2">
                      <span className="material-symbols-outlined text-base">add</span>הוספת סרטון
                    </button>
                  )}
                </>
              )}
            </div>
          )}
        </motion.div>
      )}

      {/* ── Tab: Notifications ────────────────────────────────────────── */}
      {activeTab === 'notifications' && (
        <motion.div key="notifications" {...panelMotionProps} className="px-4 space-y-6">

          {/* Create notification form */}
          <div className="bg-white rounded-2xl border border-slate-100 shadow-card p-5 space-y-4">
            <p className="text-xs font-bold text-slate-400 uppercase tracking-wider">התראה חדשה</p>
            <div>
              <label className="block text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-1">כותרת</label>
              <input
                value={notifForm.title}
                onChange={e => setNotifForm(p => ({ ...p, title: e.target.value }))}
                placeholder="כותרת ההתראה"
                className="w-full px-3 py-2.5 text-sm rounded-xl border border-slate-200 focus:border-brand-purple/50 focus:outline-none bg-white"
              />
            </div>
            <div>
              <label className="block text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-1">תוכן</label>
              <textarea
                value={notifForm.content}
                onChange={e => setNotifForm(p => ({ ...p, content: e.target.value }))}
                rows={4}
                placeholder="תוכן ההתראה..."
                className="w-full px-3 py-2.5 text-sm rounded-xl border border-slate-200 focus:border-brand-purple/50 focus:outline-none bg-white resize-none"
              />
            </div>
            {/* Send timing */}
            <div>
              <label className="block text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-2">מתי לשלוח</label>
              <div className="flex gap-2">
                {[['now', 'שליחה מיידית'], ['schedule', 'תזמון']].map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setNotifForm(p => ({ ...p, sendMode: mode }))}
                    className={`flex-1 py-2 rounded-xl text-xs font-bold transition-all active:scale-95 ${
                      notifForm.sendMode === mode ? 'brand-gradient text-white' : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
                    }`}
                  >{label}</button>
                ))}
              </div>
              {notifForm.sendMode === 'schedule' && !notifForm.isRecurring && (
                <input
                  type="datetime-local"
                  value={notifForm.scheduled_for}
                  onChange={e => setNotifForm(p => ({ ...p, scheduled_for: e.target.value }))}
                  min={new Date().toISOString().slice(0, 16)}
                  className="mt-2 w-full px-3 py-2.5 text-sm rounded-xl border border-slate-200 focus:border-brand-purple/50 focus:outline-none bg-white"
                />
              )}
            </div>

            {/* Repeat weekly toggle */}
            <label className="flex items-center gap-3 cursor-pointer select-none">
              <div className="relative flex-shrink-0">
                <input
                  type="checkbox"
                  checked={notifForm.isRecurring}
                  onChange={e => setNotifForm(p => ({ ...p, isRecurring: e.target.checked }))}
                  className="sr-only"
                />
                <div className={`w-10 h-6 rounded-full transition-colors ${notifForm.isRecurring ? 'brand-gradient' : 'bg-slate-200'}`} />
                <div className={`absolute top-1 w-4 h-4 bg-white rounded-full shadow transition-transform ${notifForm.isRecurring ? 'translate-x-5' : 'translate-x-1'}`} />
              </div>
              <span className="text-sm font-semibold text-slate-700">חזרה שבועית</span>
            </label>

            {notifForm.isRecurring && (
              <div className="space-y-3 pr-4 border-r-2 border-brand-purple/20">
                <div>
                  <label className="block text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-2">חזרה בימים</label>
                  <div className="flex gap-1.5 flex-wrap">
                    {['א׳','ב׳','ג׳','ד׳','ה׳','ו׳','ש׳'].map((day, i) => {
                      const active = notifForm.recurrence_days.includes(i);
                      return (
                        <button
                          key={i}
                          type="button"
                          onClick={() => setNotifForm(p => ({
                            ...p,
                            recurrence_days: active
                              ? p.recurrence_days.filter(d => d !== i)
                              : [...p.recurrence_days, i],
                          }))}
                          className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all active:scale-95 ${
                            active ? 'brand-gradient text-white' : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
                          }`}
                        >{day}</button>
                      );
                    })}
                  </div>
                </div>
                <div>
                  <label className="block text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-1">שעה (ישראל)</label>
                  <input
                    type="time"
                    value={notifForm.recurrence_time}
                    onChange={e => setNotifForm(p => ({ ...p, recurrence_time: e.target.value }))}
                    className="px-3 py-2.5 text-sm rounded-xl border border-slate-200 focus:border-brand-purple/50 focus:outline-none bg-white"
                  />
                </div>
              </div>
            )}

            {/* Requires approval toggle */}
            <label className="flex items-center gap-3 cursor-pointer select-none">
              <div className="relative flex-shrink-0">
                <input
                  type="checkbox"
                  checked={notifForm.requires_approval}
                  onChange={e => setNotifForm(p => ({ ...p, requires_approval: e.target.checked }))}
                  className="sr-only"
                />
                <div className={`w-10 h-6 rounded-full transition-colors ${notifForm.requires_approval ? 'brand-gradient' : 'bg-slate-200'}`} />
                <div className={`absolute top-1 w-4 h-4 bg-white rounded-full shadow transition-transform ${notifForm.requires_approval ? 'translate-x-5' : 'translate-x-1'}`} />
              </div>
              <span className="text-sm font-semibold text-slate-700">דורש אישור מהעובד</span>
            </label>

            {/* Document Attachment */}
            <div>
              <label className="block text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-2">צירוף מסמך <span className="normal-case font-normal">(רשות)</span></label>
              <div className="flex gap-2">
                {[['none', 'ללא'], ['upload', 'העלאת קובץ'], ['link', 'הדבקת קישור']].map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setNotifForm(p => ({ ...p, documentMode: mode, documentFile: null, documentExternalUrl: '', force_view_document: false }))}
                    className={`flex-1 py-2 rounded-xl text-xs font-bold transition-all active:scale-95 ${
                      notifForm.documentMode === mode ? 'brand-gradient text-white' : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
                    }`}
                  >{label}</button>
                ))}
              </div>

              {notifForm.documentMode === 'upload' && (
                <div className="mt-2">
                  <input
                    ref={docFileInputRef}
                    type="file"
                    accept=".pdf,.doc,.docx"
                    className="sr-only"
                    onChange={e => setNotifForm(p => ({ ...p, documentFile: e.target.files[0] || null }))}
                  />
                  <button
                    type="button"
                    onClick={() => docFileInputRef.current?.click()}
                    className="w-full flex items-center gap-3 px-3 py-3 rounded-xl border-2 border-dashed border-slate-200 hover:border-brand-purple/40 transition-colors text-left"
                  >
                    <span className="material-symbols-outlined text-slate-400 text-lg">upload_file</span>
                    <span className={`text-sm ${notifForm.documentFile ? 'text-slate-700 font-semibold' : 'text-slate-400'}`}>
                      {notifForm.documentFile ? notifForm.documentFile.name : 'בחר מסמך PDF או Word'}
                    </span>
                  </button>
                </div>
              )}

              {notifForm.documentMode === 'link' && (
                <div className="mt-2 flex items-center gap-2 px-3 py-2.5 rounded-xl border border-slate-200 focus-within:border-brand-purple/50 bg-white">
                  <span className="material-symbols-outlined text-slate-400 text-base flex-shrink-0">link</span>
                  <input
                    type="url"
                    value={notifForm.documentExternalUrl}
                    onChange={e => setNotifForm(p => ({ ...p, documentExternalUrl: e.target.value }))}
                    placeholder="https://..."
                    className="flex-1 text-sm bg-transparent focus:outline-none"
                  />
                </div>
              )}

              {notifForm.documentMode !== 'none' && (
                <label className="flex items-center gap-3 cursor-pointer select-none mt-3">
                  <div className="relative flex-shrink-0">
                    <input
                      type="checkbox"
                      checked={notifForm.force_view_document}
                      onChange={e => setNotifForm(p => ({ ...p, force_view_document: e.target.checked }))}
                      className="sr-only"
                    />
                    <div className={`w-10 h-6 rounded-full transition-colors ${notifForm.force_view_document ? 'brand-gradient' : 'bg-slate-200'}`} />
                    <div className={`absolute top-1 w-4 h-4 bg-white rounded-full shadow transition-transform ${notifForm.force_view_document ? 'translate-x-5' : 'translate-x-1'}`} />
                  </div>
                  <span className="text-sm font-semibold text-slate-700">חייב את העובד לפתוח את המסמך לפני האישור</span>
                </label>
              )}
            </div>

            <button
              onClick={submitNotification}
              disabled={notifSubmitting || !notifForm.title.trim() || !notifForm.content.trim()}
              className="w-full py-3 rounded-xl text-sm font-bold text-white brand-gradient active:scale-95 transition-all disabled:opacity-50 flex items-center justify-center gap-2"
              style={{ boxShadow: '0 4px 14px rgba(139,53,217,0.25)' }}
            >
              {notifSubmitting
                ? <><span className="material-symbols-outlined text-sm animate-spin">progress_activity</span> שולח...</>
                : <><span className="material-symbols-outlined text-sm">send</span> שליחת התראה</>
              }
            </button>
            {notifError && (
              <p className="text-xs text-red-500 text-center mt-1">{notifError}</p>
            )}
          </div>

          {/* Notifications list */}
          <div>
            <p className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-3">התראות שנשלחו</p>
            {notifLoading ? (
              <ListSkeleton rows={3} />
            ) : notifList.length === 0 ? (
              <div className="bg-white rounded-2xl border border-slate-100 py-10 flex flex-col items-center gap-2 text-slate-400">
                <span className="material-symbols-outlined text-4xl opacity-30">notifications_off</span>
                <p className="text-sm font-medium">אין עדיין התראות</p>
              </div>
            ) : (
              <div className="space-y-2">
                {notifList.map(n => (
                  <div key={n.id} className="bg-white rounded-2xl border border-slate-100 shadow-card p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap mb-1">
                          <p className="font-bold text-slate-800 text-sm">{n.title}</p>
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${n.type === 'recurring' ? 'bg-amber-100 text-amber-700' : 'bg-sky-100 text-sky-700'}`}>
                            {n.type === 'recurring' ? 'חוזר' : 'חד פעמי'}
                          </span>
                          {n.requires_approval && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-violet-100 text-violet-700">דורש אישור</span>
                          )}
                          {(n.document_file_name || n.document_external_url) && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-100 text-blue-700 flex items-center gap-0.5">
                              <span className="material-symbols-outlined text-xs">attach_file</span>
                              {n.document_file_name || 'קישור'}
                            </span>
                          )}
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${n.is_active ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-400'}`}>
                            {n.is_active ? 'פעיל' : 'לא פעיל'}
                          </span>
                        </div>
                        <p className="text-xs text-slate-400 line-clamp-2">{n.content}</p>
                        <div className="flex flex-col gap-0.5 mt-1.5">
                          <p className="text-[10px] text-slate-300">נוצר {formatDate(n.created_at)}</p>
                          {n.scheduled_for && !n.is_active && (
                            <p className="text-[10px] text-amber-500 font-semibold">
                              נשלח {new Date(n.scheduled_for).toLocaleString('he-IL', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                            </p>
                          )}
                          {n.recurrence_days?.length > 0 && n.recurrence_time && (
                            <p className="text-[10px] text-violet-500 font-semibold">
                              חוזר בימים {['א׳','ב׳','ג׳','ד׳','ה׳','ו׳','ש׳'].filter((_, i) => n.recurrence_days.includes(i)).join(', ')} בשעה {n.recurrence_time}
                            </p>
                          )}
                        </div>
                      </div>
                      <div className="flex gap-2 flex-shrink-0">
                        {n.requires_approval && (
                          <button
                            onClick={() => openCompliance(n.id)}
                            className="flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-slate-600 hover:border-brand-purple/40 active:scale-95 transition-all"
                          >
                            <span className="material-symbols-outlined text-sm">bar_chart</span>
                            עמידה בדרישה
                          </button>
                        )}
                        {n.is_active && (
                          <button
                            onClick={() => deactivateNotification(n.id)}
                            className="flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-xl border border-red-100 bg-red-50 text-red-500 hover:bg-red-100 active:scale-95 transition-all"
                          >
                            <span className="material-symbols-outlined text-sm">visibility_off</span>
                            השבתה
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </motion.div>
      )}

      {/* ── Tab: Equipment Orders ──────────────────────────────────────── */}
      {activeTab === 'eq_orders' && (
        <motion.div key="eq_orders" {...panelMotionProps} className="px-4 space-y-4">
          {/* Sub-tab toggle */}
          <div className="flex gap-2 flex-wrap">
            {[{ id: 'catalog', label: 'קטלוג', icon: 'list' }, { id: 'orders', label: 'הזמנות', icon: 'inventory' }, { id: 'history', label: 'היסטוריה', icon: 'history' }, { id: 'suppliers', label: 'הזמנות ספק', icon: 'local_shipping' }, { id: 'supplier_list', label: 'ספקים', icon: 'store' }].map(st => (
              <button
                key={st.id}
                onClick={() => setEqSubTab(st.id)}
                className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-semibold transition-all active:scale-95 ${
                  eqSubTab === st.id ? 'brand-gradient text-white' : 'bg-white border border-slate-200 text-slate-500'
                }`}
                style={eqSubTab === st.id ? { boxShadow: '0 4px 14px rgba(139,53,217,0.25)' } : {}}
              >
                <span className="material-symbols-outlined text-base" style={{ fontVariationSettings: eqSubTab === st.id ? "'FILL' 1" : "'FILL' 0" }}>{st.icon}</span>
                {st.label}
              </button>
            ))}
          </div>

          {/* Catalog sub-tab */}
          {eqSubTab === 'catalog' && (
            <div>
              <div className="flex justify-end mb-4">
                <button
                  onClick={() => openProductModal(null)}
                  className="px-4 py-2.5 rounded-xl text-sm font-bold text-white brand-gradient active:scale-95 transition-all flex items-center gap-1.5"
                  style={{ boxShadow: '0 4px 14px rgba(139,53,217,0.25)' }}
                >
                  <span className="material-symbols-outlined text-base">add</span>
                  מוצר חדש
                </button>
              </div>
              {eqCatalogLoading ? (
                <ListSkeleton rows={3} />
              ) : eqCatalog.length === 0 ? (
                <div className="bg-white rounded-2xl border border-slate-100 py-10 flex flex-col items-center gap-2 text-slate-400"
                  style={{ boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
                  <span className="material-symbols-outlined text-3xl opacity-30">list</span>
                  <p className="text-sm">אין עדיין פריטים בקטלוג</p>
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  {eqCatalog.map(item => {
                    const stock = item.stock_qty ?? 0;
                    const lowStock = stock <= (item.reorder_threshold ?? 0);
                    return (
                      <div key={item.id} className="bg-white rounded-2xl border border-slate-100 px-4 py-3.5 flex items-center justify-between"
                        style={{ boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
                        <button onClick={() => openProductModal(item)} className="flex-1 text-right min-w-0">
                          <p className="text-sm font-semibold text-slate-800 truncate">{item.name}</p>
                          {item.sku && <p className="text-xs text-slate-400 mt-0.5">{item.sku}</p>}
                          {(() => {
                            const s = suppliers.find(x => x.id === item.supplier_id);
                            if (s) return <p className="text-xs text-slate-500 mt-0.5 truncate">ספק: {supplierLabel(s)}</p>;
                            if (!item.supplier_contact_name && !item.supplier_email) return <p className="text-xs text-amber-600 mt-0.5">ללא ספק</p>;
                            return null;
                          })()}
                        </button>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className={`text-xs font-bold px-2.5 py-1 rounded-xl ${lowStock ? 'bg-red-50 text-red-600' : 'bg-emerald-50 text-emerald-700'}`}>
                            מלאי: {stock}
                          </span>
                          <button
                            onClick={() => openProductModal(item)}
                            className="w-8 h-8 flex items-center justify-center rounded-xl text-slate-400 hover:text-brand-purple hover:bg-purple-50 transition-all"
                          >
                            <span className="material-symbols-outlined text-base">edit</span>
                          </button>
                          <button
                            onClick={() => deleteCatalogItem(item.id)}
                            className="w-8 h-8 flex items-center justify-center rounded-xl text-slate-400 hover:text-red-500 hover:bg-red-50 transition-all"
                          >
                            <span className="material-symbols-outlined text-base">delete</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Supplier list sub-tab */}
          {eqSubTab === 'supplier_list' && (
            <div>
              <div className="flex justify-end mb-4">
                <button
                  onClick={() => openSupplierModal(null)}
                  className="px-4 py-2.5 rounded-xl text-sm font-bold text-white brand-gradient active:scale-95 transition-all flex items-center gap-1.5"
                  style={{ boxShadow: '0 4px 14px rgba(139,53,217,0.25)' }}
                >
                  <span className="material-symbols-outlined text-base">add</span>
                  ספק חדש
                </button>
              </div>
              {suppliers.length === 0 ? (
                <div className="bg-white rounded-2xl border border-slate-100 py-10 flex flex-col items-center gap-2 text-slate-400"
                  style={{ boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
                  <span className="material-symbols-outlined text-3xl opacity-30">store</span>
                  <p className="text-sm">אין עדיין ספקים</p>
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  {suppliers.map(s => {
                    const itemCount = eqCatalog.filter(i => i.supplier_id === s.id).length;
                    return (
                      <div key={s.id} className="bg-white rounded-2xl border border-slate-100 px-4 py-3.5 flex items-center justify-between"
                        style={{ boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
                        <button onClick={() => openSupplierModal(s)} className="flex-1 text-right min-w-0">
                          <p className="text-sm font-semibold text-slate-800 truncate">{supplierLabel(s)}</p>
                          {s.company_name && s.contact_name && s.contact_name !== s.company_name && (
                            <p className="text-xs text-slate-500 mt-0.5 truncate">איש קשר: {s.contact_name}</p>
                          )}
                          {!s.company_name && <p className="text-xs text-amber-600 mt-0.5">חסר שם חברה</p>}
                          {(s.phone || s.email) && (
                            <p className="text-xs text-slate-400 mt-0.5 truncate" dir="ltr">{[formatPhone(s.phone), s.email].filter(Boolean).join(' · ')}</p>
                          )}
                        </button>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-xs font-bold px-2.5 py-1 rounded-xl bg-slate-50 text-slate-600">
                            {itemCount} מוצרים
                          </span>
                          <button
                            onClick={() => openSupplierModal(s)}
                            className="w-8 h-8 flex items-center justify-center rounded-xl text-slate-400 hover:text-brand-purple hover:bg-purple-50 transition-all"
                          >
                            <span className="material-symbols-outlined text-base">edit</span>
                          </button>
                          <button
                            onClick={() => deleteSupplier(s)}
                            className="w-8 h-8 flex items-center justify-center rounded-xl text-slate-400 hover:text-red-500 hover:bg-red-50 transition-all"
                          >
                            <span className="material-symbols-outlined text-base">delete</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Orders sub-tab */}
          {eqSubTab === 'orders' && (
            <div>
              {eqOrdersLoading ? (
                <ListSkeleton rows={3} />
              ) : eqOrders.length === 0 ? (
                <div className="bg-white rounded-2xl border border-slate-100 py-10 flex flex-col items-center gap-2 text-slate-400"
                  style={{ boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
                  <span className="material-symbols-outlined text-3xl opacity-30">inventory</span>
                  <p className="text-sm">אין עדיין הזמנות</p>
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  {eqOrders.map(order => {
                    const profile = order.profiles;
                    const name = profile ? `${profile.first_name || ''} ${profile.last_name || ''}`.trim() || profile.username : '—';
                    const itemCount = Array.isArray(order.items) ? order.items.length : 0;
                    return (
                      <button
                        key={order.id}
                        onClick={() => openEqOrder(order)}
                        className="bg-white rounded-2xl border border-slate-100 px-4 py-3.5 flex items-center justify-between text-left w-full active:scale-[0.99] transition-all"
                        style={{ boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}
                      >
                        <div>
                          <p className="text-sm font-bold text-slate-800">{name}</p>
                          <p className="text-xs text-slate-400 mt-0.5">
                            {itemCount} {itemCount !== 1 ? 'פריטים' : 'פריט'} · {formatDate(order.created_at)}
                          </p>
                          <p className="text-xs font-semibold text-brand-purple mt-0.5">
                            נדרש: {order.needed_date ? formatDate(order.needed_date) : '—'}
                          </p>
                          {order.note && (
                            <p className="text-xs font-semibold text-amber-700 mt-0.5 flex items-center gap-1">
                              <span className="material-symbols-outlined text-sm">sticky_note_2</span>
                              יש הערה
                            </p>
                          )}
                        </div>
                        <span className={`text-xs font-bold px-2.5 py-1 rounded-xl ${order.status === 'completed' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>
                          {order.status === 'completed' ? 'הושלם' : 'ממתין'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* History sub-tab: employees (completed orders) / suppliers (received/cancelled), read-only */}
          {eqSubTab === 'history' && (
            <div className="flex bg-slate-100 rounded-xl p-1 gap-1">
              {[{ id: 'employees', label: 'עובדים', icon: 'group' }, { id: 'suppliers', label: 'ספקים', icon: 'local_shipping' }].map(k => (
                <button
                  key={k.id}
                  onClick={() => setEqHistoryKind(k.id)}
                  className={`flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg text-sm font-semibold transition-all ${
                    eqHistoryKind === k.id ? 'bg-white text-brand-purple shadow-sm' : 'text-slate-500'
                  }`}
                >
                  <span className="material-symbols-outlined text-base">{k.icon}</span>
                  {k.label}
                </button>
              ))}
            </div>
          )}

          {eqSubTab === 'history' && eqHistoryKind === 'suppliers' && (() => {
            const supplierLabel = o => o.supplier_contact_name || o.supplier_key || '—';
            const orderTotal = o => (o.supplier_order_items || [])
              .reduce((sum, i) => sum + (Number(i.unit_price_incl_vat) || 0) * i.qty_boxes, 0);
            const byStatus = supHistory.filter(o =>
              supHistoryStatus === 'all' ? true
              : supHistoryStatus === 'cancelled_sent' ? o.status === 'cancelled' && !!o.sent_at
              : o.status === 'received');
            const suppliers = [...new Map(byStatus.map(o => [o.supplier_key, supplierLabel(o)])).entries()]
              .sort((a, b) => a[1].localeCompare(b[1], 'he'));
            const shown = supHistorySupplier ? byStatus.filter(o => o.supplier_key === supHistorySupplier) : byStatus;
            const receivedTotal = shown.filter(o => o.status === 'received').reduce((s, o) => s + orderTotal(o), 0);
            return (
              <div className="space-y-3">
                <div className="bg-white rounded-2xl border border-slate-100 p-4 space-y-3"
                  style={{ boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
                  <div className="flex items-center gap-3">
                    <span className="material-symbols-outlined text-slate-400">calendar_month</span>
                    <input
                      type="month"
                      value={supHistoryMonth}
                      max={nowMonth()}
                      onChange={e => { setSupHistoryMonth(e.target.value); setSupHistorySupplier(''); }}
                      className="flex-1 text-sm font-bold text-slate-800 border-0 focus:outline-none bg-transparent"
                    />
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="material-symbols-outlined text-slate-400">filter_list</span>
                    <select
                      value={supHistoryStatus}
                      onChange={e => { setSupHistoryStatus(e.target.value); setSupHistorySupplier(''); }}
                      className="flex-1 text-sm font-semibold text-slate-800 border-0 focus:outline-none bg-transparent"
                    >
                      <option value="received">התקבל</option>
                      <option value="cancelled_sent">בוטל אחרי שליחה</option>
                      <option value="all">הכל (כולל טיוטות שבוטלו)</option>
                    </select>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="material-symbols-outlined text-slate-400">store</span>
                    <select
                      value={supHistorySupplier}
                      onChange={e => setSupHistorySupplier(e.target.value)}
                      className="flex-1 text-sm font-semibold text-slate-800 border-0 focus:outline-none bg-transparent"
                    >
                      <option value="">כל הספקים</option>
                      {suppliers.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                    </select>
                  </div>
                </div>
                {!supHistoryLoading && shown.length > 0 && (
                  <p className="text-xs font-semibold text-slate-500 px-1">
                    {shown.length} {shown.length !== 1 ? 'הזמנות' : 'הזמנה'}
                    {receivedTotal > 0 && ` · כ-₪${receivedTotal.toLocaleString('he-IL', { maximumFractionDigits: 0 })} התקבל`}
                  </p>
                )}
                {supHistoryLoading ? (
                  <ListSkeleton rows={3} />
                ) : shown.length === 0 ? (
                  <div className="bg-white rounded-2xl border border-slate-100 py-10 flex flex-col items-center gap-2 text-slate-400"
                    style={{ boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
                    <span className="material-symbols-outlined text-3xl opacity-30">history</span>
                    <p className="text-sm">אין הזמנות ספק בחודש זה</p>
                  </div>
                ) : (
                  <div className="flex flex-col gap-3">
                    {shown.map(o => renderSupplierOrderCard(o, { history: true }))}
                  </div>
                )}
              </div>
            );
          })()}

          {eqSubTab === 'history' && eqHistoryKind === 'employees' && (() => {
            const nameOf = p => p ? `${p.first_name || ''} ${p.last_name || ''}`.trim() || p.username : '—';
            const employees = [...new Map(eqHistory.map(o => [o.user_id, nameOf(o.profiles)])).entries()]
              .sort((a, b) => a[1].localeCompare(b[1], 'he'));
            const shown = eqHistoryUser ? eqHistory.filter(o => o.user_id === eqHistoryUser) : eqHistory;
            const unitsSupplied = shown.reduce((sum, o) =>
              sum + (o.items || []).reduce((s, i) => s + (Number(i.quantity) || 0), 0), 0);
            return (
              <div className="space-y-3">
                <div className="bg-white rounded-2xl border border-slate-100 p-4 space-y-3"
                  style={{ boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
                  <div className="flex items-center gap-3">
                    <span className="material-symbols-outlined text-slate-400">calendar_month</span>
                    <input
                      type="month"
                      value={eqHistoryMonth}
                      max={nowMonth()}
                      onChange={e => { setEqHistoryMonth(e.target.value); setEqHistoryUser(''); }}
                      className="flex-1 text-sm font-bold text-slate-800 border-0 focus:outline-none bg-transparent"
                    />
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="material-symbols-outlined text-slate-400">person</span>
                    <select
                      value={eqHistoryUser}
                      onChange={e => setEqHistoryUser(e.target.value)}
                      className="flex-1 text-sm font-semibold text-slate-800 border-0 focus:outline-none bg-transparent"
                    >
                      <option value="">כל העובדים</option>
                      {employees.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                    </select>
                  </div>
                </div>
                {!eqHistoryLoading && shown.length > 0 && (
                  <p className="text-xs font-semibold text-slate-500 px-1">
                    {shown.length} {shown.length !== 1 ? 'הזמנות' : 'הזמנה'} · {unitsSupplied} יח' סופקו
                  </p>
                )}
                {eqHistoryLoading ? (
                  <ListSkeleton rows={3} />
                ) : shown.length === 0 ? (
                  <div className="bg-white rounded-2xl border border-slate-100 py-10 flex flex-col items-center gap-2 text-slate-400"
                    style={{ boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
                    <span className="material-symbols-outlined text-3xl opacity-30">history</span>
                    <p className="text-sm">אין הזמנות שהושלמו בחודש זה</p>
                  </div>
                ) : (
                  <div className="flex flex-col gap-2">
                    {shown.map(order => {
                      const itemCount = Array.isArray(order.items) ? order.items.length : 0;
                      return (
                        <button
                          key={order.id}
                          onClick={() => setEqHistoryModal(order)}
                          className="bg-white rounded-2xl border border-slate-100 px-4 py-3.5 flex items-center justify-between text-right w-full active:scale-[0.99] transition-all"
                          style={{ boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}
                        >
                          <div>
                            <p className="text-sm font-bold text-slate-800">{nameOf(order.profiles)}</p>
                            <p className="text-xs text-slate-400 mt-0.5">
                              {itemCount} {itemCount !== 1 ? 'פריטים' : 'פריט'} · הוזמן {formatDate(order.created_at)}
                            </p>
                            <p className="text-xs font-semibold text-emerald-700 mt-0.5">
                              הושלם: {order.completed_at ? formatDate(order.completed_at) : '—'}
                            </p>
                            {order.note && (
                              <p className="text-xs font-semibold text-amber-700 mt-0.5 flex items-center gap-1">
                                <span className="material-symbols-outlined text-sm">sticky_note_2</span>
                                יש הערה
                              </p>
                            )}
                          </div>
                          <span className="text-xs font-bold px-2.5 py-1 rounded-xl bg-emerald-50 text-emerald-700">הושלם</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })()}

          {/* Suppliers sub-tab: reorder drafts created when stock drops to the threshold */}
          {eqSubTab === 'suppliers' && (
            <div>
              <div className="flex items-center justify-between mb-4 gap-3">
                <p className="text-xs text-slate-400">'הזמנה חדשה' — בוחרים ספק ומסמנים מוצרים וכמויות. 'בדוק מלאי עכשיו' מציג מוצרים מתחת לסף ויוצר טיוטות, 'בדוק תשובות' קורא תשובות ספקים מהמייל. שום הזמנה לא נשלחת בלי אישור.</p>
                <div className="flex gap-2 shrink-0 flex-wrap justify-end">
                  <button
                    onClick={() => (manualOpen ? closeManualOrder() : setManualOpen(true))}
                    className="px-4 py-2.5 rounded-xl text-sm font-bold text-white brand-gradient active:scale-95 transition-all flex items-center gap-1.5"
                    style={{ boxShadow: '0 4px 14px rgba(139,53,217,0.25)' }}
                  >
                    <span className="material-symbols-outlined text-base">add_shopping_cart</span>
                    הזמנה חדשה
                  </button>
                  <button
                    onClick={checkRepliesNow}
                    disabled={checkingReplies}
                    className="px-4 py-2.5 rounded-xl text-sm font-bold text-brand-purple bg-white border border-purple-200 active:scale-95 transition-all flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <span className={`material-symbols-outlined text-base ${checkingReplies ? 'animate-spin' : ''}`}>{checkingReplies ? 'progress_activity' : 'mark_email_unread'}</span>
                    בדוק תשובות
                  </button>
                  <button
                    onClick={checkStockNow}
                    disabled={checkingStock}
                    className="px-4 py-2.5 rounded-xl text-sm font-bold text-white brand-gradient active:scale-95 transition-all flex items-center gap-1.5 disabled:opacity-50"
                    style={{ boxShadow: '0 4px 14px rgba(139,53,217,0.25)' }}
                  >
                    <span className={`material-symbols-outlined text-base ${checkingStock ? 'animate-spin' : ''}`}>{checkingStock ? 'progress_activity' : 'inventory_2'}</span>
                    בדוק מלאי עכשיו
                  </button>
                </div>
              </div>
              {manualOpen && renderManualOrderPanel()}
              {stockCheckResult && (
                <div className={`rounded-2xl border p-4 mb-4 ${stockCheckResult.low.length ? 'bg-amber-50 border-amber-200' : 'bg-emerald-50 border-emerald-200'}`}>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <p className={`text-sm font-bold flex items-center gap-1.5 ${stockCheckResult.low.length ? 'text-amber-800' : 'text-emerald-700'}`}>
                      <span className="material-symbols-outlined text-base">{stockCheckResult.low.length ? 'warning' : 'check_circle'}</span>
                      {stockCheckResult.low.length ? `${stockCheckResult.low.length} פריטים מתחת לסף` : 'כל הפריטים מעל הסף'}
                    </p>
                    <button onClick={() => setStockCheckResult(null)} className="text-slate-400 hover:text-slate-600" aria-label="סגור">
                      <span className="material-symbols-outlined text-base">close</span>
                    </button>
                  </div>
                  {stockCheckResult.low.length > 0 && (
                    <ul className="mt-2 space-y-1.5">
                      {stockCheckResult.low.map(i => (
                        <li key={i.id} className="flex items-center justify-between gap-2 text-sm">
                          <span className="text-slate-700">{i.name}</span>
                          <span className="flex items-center gap-2 shrink-0">
                            <span className="text-xs text-slate-500">במלאי {i.stock_qty} / סף {i.reorder_threshold}</span>
                            <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${i.status === 'new' ? 'bg-purple-100 text-brand-purple' : 'bg-slate-100 text-slate-500'}`}>
                              {i.status === 'new' ? 'טיוטה חדשה' : 'כבר בהזמנה פתוחה'}
                            </span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
              {supplierOrdersLoading ? (
                <ListSkeleton rows={3} />
              ) : supplierOrders.length === 0 ? (
                <div className="bg-white rounded-2xl border border-slate-100 py-10 flex flex-col items-center gap-2 text-slate-400"
                  style={{ boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
                  <span className="material-symbols-outlined text-3xl opacity-30">local_shipping</span>
                  <p className="text-sm">אין הזמנות מספקים</p>
                  <p className="text-xs">הגדירו "סף להזמנה חוזרת" למוצרים בקטלוג כדי להפעיל</p>
                </div>
              ) : (
                <div className="flex flex-col gap-3">
                  {supplierOrders.map(order => renderSupplierOrderCard(order))}
                </div>
              )}
            </div>
          )}
        </motion.div>
      )}

      {/* ── Tab: Time Off Requests ─────────────────────────────────────── */}
      {activeTab === 'timeoff' && (
        <motion.div key="timeoff" {...panelMotionProps} className="px-4 space-y-4">
          {timeOffLoading ? (
            <ListSkeleton rows={3} />
          ) : timeOffError ? (
            <div className="bg-rose-50 rounded-2xl border border-rose-100 py-10 flex flex-col items-center gap-2 text-rose-600">
              <span className="material-symbols-outlined text-3xl opacity-50">error</span>
              <p className="text-sm font-bold">טעינת בקשות החופשה נכשלה</p>
              <p className="text-xs text-rose-500">{timeOffError}</p>
            </div>
          ) : timeOffRequests.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-100 py-10 flex flex-col items-center gap-2 text-slate-400"
              style={{ boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
              <span className="material-symbols-outlined text-3xl opacity-30">event_busy</span>
              <p className="text-sm">אין עדיין בקשות חופשה</p>
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {timeOffRequests.map(r => {
                const profile = r.profiles;
                const name = profile ? `${profile.first_name || ''} ${profile.last_name || ''}`.trim() || profile.username : '—';
                const catLabel = TIME_OFF_CATEGORY_LABELS[r.category] || r.category;
                const deciding = decidingTimeOffId === r.id;
                return (
                  <div key={r.id} className="bg-white rounded-2xl border border-slate-100 px-4 py-3.5"
                    style={{ boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-sm font-bold text-slate-800">{name} · {catLabel}</p>
                        <p className="text-xs text-slate-400 mt-0.5">
                          {formatDate(r.start_date)}
                          {' — '}
                          {formatDate(r.end_date)}
                        </p>
                      </div>
                      <span className={`text-xs font-bold px-2.5 py-1 rounded-xl ${
                        r.status === 'approved' ? 'bg-emerald-50 text-emerald-700'
                          : r.status === 'rejected' ? 'bg-rose-50 text-rose-700'
                          : 'bg-amber-50 text-amber-700'
                      }`}>
                        {r.status === 'approved' ? 'אושר' : r.status === 'rejected' ? 'נדחה' : 'ממתין'}
                      </span>
                    </div>
                    {r.note && <p className="text-xs text-slate-500 mt-2">{r.note}</p>}
                    {r.status === 'pending' && (
                      <div className="flex gap-2 mt-3">
                        <button
                          onClick={() => decideTimeOff(r.id, 'approved')}
                          disabled={deciding}
                          className="flex-1 py-2 rounded-xl text-sm font-bold text-white brand-gradient active:scale-95 transition-all disabled:opacity-50"
                        >
                          אישור
                        </button>
                        <button
                          onClick={() => decideTimeOff(r.id, 'rejected')}
                          disabled={deciding}
                          className="flex-1 py-2 rounded-xl text-sm font-bold text-rose-600 bg-rose-50 active:scale-95 transition-all disabled:opacity-50"
                        >
                          דחייה
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </motion.div>
      )}

      {/* ── Tab: Monthly recap ─────────────────────────────────────────── */}
      {activeTab === 'recap' && (
        <motion.div key="recap" {...panelMotionProps} className="px-4 space-y-4">
          <div className="bg-white rounded-2xl border border-slate-100 p-4 space-y-3">
            <div className="flex items-center gap-3">
              <span className="material-symbols-outlined text-slate-400">calendar_month</span>
              <input
                type="month"
                value={recapMonth}
                max={nowMonth()}
                onChange={e => setRecapMonth(e.target.value)}
                className="flex-1 text-sm font-bold text-slate-800 border-0 focus:outline-none bg-transparent"
              />
            </div>
            <div className="flex gap-2">
              <button
                onClick={shareRecapWhatsApp}
                disabled={recapSharing || !recapData}
                className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-sm font-bold text-white bg-[#25D366] active:scale-95 transition-all disabled:opacity-50"
              >
                <span className="material-symbols-outlined text-base">share</span>
                שתף בוואטסאפ
              </button>
              <button
                onClick={copyRecapLink}
                disabled={recapSharing || !recapData}
                className="flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl text-sm font-bold text-slate-600 bg-slate-100 active:scale-95 transition-all disabled:opacity-50"
              >
                <span className="material-symbols-outlined text-base">link</span>
                העתק קישור
              </button>
            </div>
            <p className="text-[11px] text-slate-400">הקישור פותח את לוח הניהול על הסיכום של החודש הנבחר. הצפייה דורשת כניסה עם חשבון מנהל.</p>
          </div>

          {recapLoading ? (
            <ListSkeleton rows={3} />
          ) : recapData ? (
            <MonthlyRecap
              data={recapData}
              loadDrilldown={async (userId) => (await api.get(`/recap/${recapMonth}/user/${userId}`)).data.days}
            />
          ) : null}
        </motion.div>
      )}

      {/* ── Tab: Screening surveys ─────────────────────────────────────── */}
      {activeTab === 'screening_surveys' && (
        <motion.div key="screening_surveys" {...panelMotionProps} className="px-4 space-y-4">
          <ScreeningSurveysAdmin />
        </motion.div>
      )}
      </SwipeableTabsGroup>
      )}

      {/* ── Compliance Modal ──────────────────────────────────────────────── */}
      <AnimatedModal open={!!complianceModal} onBackdropClick={() => setComplianceModal(null)} zIndex={40}>
        {complianceModal && (
          <div className="relative z-50 bg-white rounded-3xl flex flex-col w-full max-w-lg shadow-2xl" style={{ maxHeight: '85vh' }}>
            <div className="px-5 py-4 flex items-center justify-between flex-shrink-0 border-b border-slate-100">
              <div className="min-w-0 flex-1">
                <h2 className="text-base font-extrabold text-slate-900 truncate">
                  {complianceModal.loading ? 'טוען...' : complianceModal.notification?.title}
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">סטטוס אישור עובדים</p>
              </div>
              <button onClick={() => setComplianceModal(null)} className="w-8 h-8 flex items-center justify-center rounded-xl bg-slate-100 text-slate-500 ms-3 flex-shrink-0">
                <span className="material-symbols-outlined text-base">close</span>
              </button>
            </div>
            {complianceModal.loading ? (
              <ListSkeleton rows={3} />
            ) : (
              <div className="overflow-y-auto flex-1">
                {(complianceModal.compliance || []).length === 0 ? (
                  <div className="flex flex-col items-center gap-2 py-10 text-slate-400">
                    <span className="material-symbols-outlined text-4xl opacity-30">group</span>
                    <p className="text-sm font-medium">לא נמצאו עובדים</p>
                  </div>
                ) : (
                  <div>
                    {(() => {
                      const hasDocument = !!(complianceModal.notification?.document_storage_path || complianceModal.notification?.document_external_url);
                      return (complianceModal.compliance || []).map(t => {
                        const name = `${t.first_name || ''} ${t.last_name || ''}`.trim() || t.username;
                        return (
                          <div key={t.user_id} className="px-5 py-3.5 flex items-center justify-between gap-3 border-b border-slate-50 last:border-0">
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-slate-800 truncate">{name}</p>
                              <p className="text-[11px] text-slate-400">{t.username}</p>
                            </div>
                            <div className="flex flex-col gap-1 items-end flex-shrink-0">
                              {t.approved_at ? (
                                <span className="flex items-center gap-1.5 text-xs font-bold text-emerald-700 bg-emerald-50 px-2.5 py-1.5 rounded-xl border border-emerald-100 whitespace-nowrap">
                                  <span className="material-symbols-outlined text-sm" style={{ fontVariationSettings: "'FILL' 1" }}>check_circle</span>
                                  {formatDate(t.approved_at)}
                                </span>
                              ) : (
                                <span className="flex items-center gap-1.5 text-xs font-bold text-slate-400 bg-slate-100 px-2.5 py-1.5 rounded-xl whitespace-nowrap">
                                  <span className="material-symbols-outlined text-sm">schedule</span>
                                  ממתין
                                </span>
                              )}
                              {hasDocument && (
                                t.document_opened_at ? (
                                  <span className="flex items-center gap-1 text-xs font-bold text-blue-700 bg-blue-50 px-2.5 py-1.5 rounded-xl border border-blue-100 whitespace-nowrap">
                                    <span className="material-symbols-outlined text-sm" style={{ fontVariationSettings: "'FILL' 1" }}>visibility</span>
                                    נפתח {formatDate(t.document_opened_at)}
                                  </span>
                                ) : (
                                  <span className="flex items-center gap-1 text-xs font-bold text-slate-400 bg-slate-100 px-2.5 py-1.5 rounded-xl whitespace-nowrap">
                                    <span className="material-symbols-outlined text-sm">visibility_off</span>
                                    לא נפתח
                                  </span>
                                )
                              )}
                            </div>
                          </div>
                        );
                      });
                    })()}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </AnimatedModal>

      {/* ── Equipment Order Modal ──────────────────────────────────────── */}
      {/* Completed order detail (history, read-only) */}
      {/* ── Device units modal (employee × device type) ── */}
      <AnimatedModal open={!!unitModal} onBackdropClick={() => setUnitModal(null)} zIndex={40}>
        {unitModal && (() => {
          const device = deviceCatalog.find(d => d.id === unitModal.deviceId);
          const user = users.find(u => u.id === unitModal.userId);
          if (!device || !user) return null;
          const has = user.devices.some(d => d.id === device.id);
          const mine = deviceUnits.filter(x => x.device_id === device.id && x.assigned_user_id === user.id);
          const others = deviceUnits.filter(x => x.device_id === device.id && x.assigned_user_id !== user.id)
            .sort((a, b) => (a.assigned_user_id ? 1 : 0) - (b.assigned_user_id ? 1 : 0));
          return (
            <div className="relative z-50 bg-white rounded-3xl w-[min(28rem,calc(100vw-2rem))] shadow-2xl" style={{ maxHeight: '85vh', display: 'flex', flexDirection: 'column' }}>
              <div className="px-5 py-4 flex items-center justify-between border-b border-slate-100 flex-shrink-0">
                <div>
                  <h2 className="text-base font-extrabold text-slate-900">{device.name}</h2>
                  <p className="text-xs text-slate-400 mt-0.5">{userLabel(user.id)}</p>
                </div>
                <button onClick={() => setUnitModal(null)} className="w-8 h-8 flex items-center justify-center rounded-xl bg-slate-100 text-slate-500">
                  <span className="material-symbols-outlined text-base">close</span>
                </button>
              </div>
              <div className="overflow-y-auto flex-1 px-5 py-4 space-y-5">
                <section className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-semibold text-slate-800">דיווח העובד</p>
                    <p className="text-[11px] text-slate-400">האם העובד מחזיק במכשיר מסוג זה</p>
                  </div>
                  <button
                    onClick={() => toggleDevice(user.id, device, has)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all active:scale-95 ${has ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-600'}`}
                  >{has ? 'כן' : 'לא'}</button>
                </section>

                <section>
                  <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">יחידות אצל העובד</p>
                  {has !== (mine.length > 0) && (
                    <p className="text-[11px] font-semibold text-amber-700 bg-amber-50 rounded-lg px-2 py-1 mb-1">
                      {has ? 'העובד דיווח שיש לו אך אין יחידה משויכת' : 'יש יחידה משויכת אך העובד לא דיווח עליה'}
                    </p>
                  )}
                  {mine.length === 0 && <p className="text-xs text-slate-400 py-2">אין יחידות משויכות</p>}
                  {mine.map(unit => (
                    <DeviceUnitRow key={unit.id} unit={unit} onPatch={fields => patchUnit(unit.id, fields)}>
                      <button onClick={() => patchUnit(unit.id, { assigned_user_id: null })}
                        className="px-2 py-1 rounded-lg text-[11px] font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 transition-all whitespace-nowrap">
                        החזר למחסן
                      </button>
                      <button onClick={() => deleteUnit(unit)} title="מחיקת יחידה"
                        className="w-8 h-8 flex items-center justify-center rounded-xl text-slate-400 hover:text-red-500 hover:bg-red-50 transition-all">
                        <span className="material-symbols-outlined text-base">delete</span>
                      </button>
                    </DeviceUnitRow>
                  ))}
                </section>

                <section>
                  <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">שיוך יחידה קיימת</p>
                  {others.length === 0 && <p className="text-xs text-slate-400 py-2">אין יחידות נוספות מסוג זה</p>}
                  {others.map(unit => (
                    <div key={unit.id} className="flex items-center gap-2 py-2 border-b border-slate-50 last:border-0">
                      <div className="flex-1 min-w-0">
                        <UnitSerialBadge unit={unit} />
                        <p className="text-[11px] text-slate-400">{unit.assigned_user_id ? `אצל ${userLabel(unit.assigned_user_id)}` : 'מחסן'}</p>
                      </div>
                      {unit.in_shipment_to ? <ShipmentBadge /> : <button onClick={() => patchUnit(unit.id, { assigned_user_id: user.id })}
                        className="px-2 py-1 rounded-lg text-[11px] font-bold text-brand-purple bg-purple-50 hover:bg-purple-100 transition-all whitespace-nowrap">
                        {unit.assigned_user_id ? 'העבר לעובד' : 'שייך'}
                      </button>}
                    </div>
                  ))}
                </section>

                <section>
                  <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-2">יחידה חדשה</p>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={unitModalSerial}
                      maxLength={100}
                      onChange={e => setUnitModalSerial(e.target.value)}
                      onKeyDown={e => e.key === 'Enter' && addUnitFromModal()}
                      placeholder="מספר סידורי..."
                      disabled={unitModalNoSerial}
                      className="flex-1 min-w-0 px-3 py-2 text-sm rounded-xl border border-slate-200 focus:border-brand-purple/50 focus:outline-none bg-white disabled:bg-slate-50"
                    />
                    <button onClick={addUnitFromModal}
                      className="px-3 py-2 rounded-xl text-xs font-bold text-white brand-gradient active:scale-95 transition-all whitespace-nowrap">
                      הוספה
                    </button>
                  </div>
                  <label className="flex items-center gap-1 text-[11px] text-slate-500 cursor-pointer mt-1.5">
                    <input type="checkbox" checked={unitModalNoSerial}
                      onChange={e => { setUnitModalNoSerial(e.target.checked); if (e.target.checked) setUnitModalSerial(''); }} />
                    אין למכשיר מספר סידורי
                  </label>
                </section>
              </div>
            </div>
          );
        })()}
      </AnimatedModal>

      <AnimatedModal open={!!eqHistoryModal} onBackdropClick={() => setEqHistoryModal(null)} zIndex={40}>
        {eqHistoryModal && (
          <div className="relative z-50 bg-white rounded-3xl w-full max-w-md shadow-2xl" style={{ maxHeight: '80vh', display: 'flex', flexDirection: 'column' }}>
            <div className="px-5 py-4 flex items-center justify-between border-b border-slate-100 flex-shrink-0">
              <div>
                {(() => {
                  const p = eqHistoryModal.profiles;
                  const name = p ? `${p.first_name || ''} ${p.last_name || ''}`.trim() || p.username : '—';
                  return <h2 className="text-base font-extrabold text-slate-900">{name}</h2>;
                })()}
                <p className="text-xs text-slate-400 mt-0.5">
                  נשלח: {formatDate(eqHistoryModal.created_at)}
                </p>
                <p className="text-xs font-semibold text-brand-purple mt-0.5">
                  תאריך נדרש: {eqHistoryModal.needed_date ? formatDate(eqHistoryModal.needed_date) : '—'}
                </p>
                <p className="text-xs font-semibold text-emerald-700 mt-0.5">
                  הושלם: {eqHistoryModal.completed_at ? formatDate(eqHistoryModal.completed_at) : '—'}
                </p>
              </div>
              <button onClick={() => setEqHistoryModal(null)} className="w-8 h-8 flex items-center justify-center rounded-xl bg-slate-100 text-slate-500">
                <span className="material-symbols-outlined text-base">close</span>
              </button>
            </div>
            <div className="overflow-y-auto flex-1 px-5 py-4 space-y-2">
              {eqHistoryModal.note && (
                <div className="bg-amber-50 border border-amber-100 rounded-2xl px-4 py-3 mb-2">
                  <p className="text-xs font-bold text-amber-700 flex items-center gap-1 mb-1">
                    <span className="material-symbols-outlined text-sm">chat</span>
                    הערת העובד
                  </p>
                  <p className="text-sm text-slate-800 whitespace-pre-wrap break-words">{eqHistoryModal.note}</p>
                </div>
              )}
              {(eqHistoryModal.items || []).map((item, i) => (
                <div key={i} className="flex items-center justify-between py-2.5 border-b border-slate-50 last:border-0">
                  <div>
                    <p className={`text-sm ${item.quantity === 0 ? 'text-slate-400 line-through' : 'text-slate-700'}`}>{item.name}</p>
                    {item.requested_quantity != null && item.requested_quantity !== item.quantity && (
                      <p className="text-[11px] text-amber-700 mt-0.5">הוזמן: {item.requested_quantity}</p>
                    )}
                  </div>
                  <span className="text-sm font-bold text-slate-800">{item.quantity}</span>
                </div>
              ))}
            </div>
            <div className="px-5 py-4 border-t border-slate-100 flex-shrink-0">
              <button
                onClick={() => setEqHistoryModal(null)}
                className="w-full py-3 rounded-2xl text-sm font-bold text-slate-600 bg-slate-100 active:scale-[0.98] transition-all"
              >
                סגור
              </button>
            </div>
          </div>
        )}
      </AnimatedModal>

      <AnimatedModal open={!!eqOrderModal} onBackdropClick={() => setEqOrderModal(null)} zIndex={40}>
        {eqOrderModal && (
          <div className="relative z-50 bg-white rounded-3xl w-full max-w-md shadow-2xl" style={{ maxHeight: '80vh', display: 'flex', flexDirection: 'column' }}>
            <div className="px-5 py-4 flex items-center justify-between border-b border-slate-100 flex-shrink-0">
              <div>
                {(() => {
                  const p = eqOrderModal.profiles;
                  const name = p ? `${p.first_name || ''} ${p.last_name || ''}`.trim() || p.username : '—';
                  return <h2 className="text-base font-extrabold text-slate-900">{name}</h2>;
                })()}
                <p className="text-xs text-slate-400 mt-0.5">
                  נשלח: {formatDate(eqOrderModal.created_at)}
                </p>
                <p className="text-xs font-semibold text-brand-purple mt-0.5">
                  תאריך נדרש: {eqOrderModal.needed_date ? formatDate(eqOrderModal.needed_date) : '—'}
                </p>
              </div>
              <button onClick={() => setEqOrderModal(null)} className="w-8 h-8 flex items-center justify-center rounded-xl bg-slate-100 text-slate-500">
                <span className="material-symbols-outlined text-base">close</span>
              </button>
            </div>
            <div className="overflow-y-auto flex-1 px-5 py-4 space-y-2">
              {eqOrderModal.note && (
                <div className="bg-amber-50 border border-amber-100 rounded-2xl px-4 py-3 mb-2">
                  <p className="text-xs font-bold text-amber-700 flex items-center gap-1 mb-1">
                    <span className="material-symbols-outlined text-sm">chat</span>
                    הערת העובד
                  </p>
                  <p className="text-sm text-slate-800 whitespace-pre-wrap break-words">{eqOrderModal.note}</p>
                </div>
              )}
              {(eqOrderModal.items || []).map((item, i) => {
                const qty = eqEditQty[item.catalog_id] ?? item.quantity;
                const setQty = n => setEqEditQty(q => ({ ...q, [item.catalog_id]: Math.min(item.quantity, Math.max(0, n)) }));
                const cat = eqCatalog.find(c => c.id === item.catalog_id);
                const stock = cat ? Number(cat.stock_qty || 0) : null;
                return (
                  <div key={i} className="flex items-center justify-between py-2.5 border-b border-slate-50 last:border-0">
                    <div>
                      <p className={`text-sm ${qty === 0 ? 'text-slate-400 line-through' : 'text-slate-700'}`}>{item.name}</p>
                      {stock !== null && (
                        <p className={`text-[11px] mt-0.5 ${qty > stock ? 'text-red-600 font-semibold' : 'text-slate-400'}`}>
                          במלאי: {stock} {cat.stock_unit === 'unit' ? "יח'" : 'חבילות'}
                        </p>
                      )}
                      {qty !== item.quantity && (
                        <p className="text-[11px] text-amber-700 mt-0.5">הוזמן: {item.quantity}</p>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => setQty(qty - 1)}
                        className="w-8 h-8 flex items-center justify-center rounded-xl bg-slate-100 text-slate-600 font-bold active:scale-95 transition-all"
                      >−</button>
                      <input
                        type="number"
                        min="0"
                        max={item.quantity}
                        inputMode="numeric"
                        value={qty}
                        onChange={e => {
                          const n = parseInt(e.target.value, 10);
                          setQty(Number.isFinite(n) ? n : 0);
                        }}
                        onFocus={e => e.target.select()}
                        className="w-12 text-center text-sm font-bold text-slate-800 rounded-xl border border-slate-200 py-1 focus:outline-none focus:ring-2 focus:ring-brand-purple/30"
                      />
                      <button
                        onClick={() => setQty(qty + 1)}
                        disabled={qty >= item.quantity}
                        className="w-8 h-8 flex items-center justify-center rounded-xl bg-slate-100 text-slate-600 font-bold active:scale-95 transition-all disabled:opacity-30"
                      >+</button>
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="px-5 py-4 border-t border-slate-100 flex-shrink-0 space-y-2">
              <p className="text-[11px] text-slate-400 text-center">סימון כהושלם יפחית מהמלאי את הכמויות שסופקו</p>
              <button
                onClick={() => completeOrder(eqOrderModal)}
                disabled={completingOrderId === eqOrderModal.id}
                className="w-full py-3 rounded-2xl text-sm font-bold text-white brand-gradient active:scale-[0.98] transition-all disabled:opacity-50"
                style={{ boxShadow: '0 4px 14px rgba(139,53,217,0.3)' }}
              >
                {completingOrderId === eqOrderModal.id ? 'שומר...' : 'סימון כהושלם'}
              </button>
            </div>
          </div>
        )}
      </AnimatedModal>

      {/* ── Supplier order send dialog: review and edit the message before it goes out ── */}
      <AnimatedModal open={!!composer} onBackdropClick={() => !composerSending && setComposer(null)} zIndex={40}>
        {composer && (
          <div className="relative z-50 bg-white rounded-3xl w-full max-w-md shadow-2xl" style={{ maxHeight: '85vh', display: 'flex', flexDirection: 'column' }}>
            <div className="px-5 py-4 flex items-center justify-between border-b border-slate-100 flex-shrink-0">
              <h2 className="text-base font-extrabold text-slate-900">
                {composer.channel === 'email' ? 'שליחת הזמנה במייל' : 'שליחת הזמנה בוואטסאפ'}
              </h2>
              <button onClick={() => setComposer(null)} disabled={composerSending} className="w-8 h-8 flex items-center justify-center rounded-xl bg-slate-100 text-slate-500">
                <span className="material-symbols-outlined text-base">close</span>
              </button>
            </div>
            <div className="overflow-y-auto flex-1 px-5 py-4 space-y-3">
              <p className="text-xs text-slate-500">
                אל: <span className="font-semibold text-slate-700">{composer.order.supplier_contact_name || composer.order.supplier_key}</span>
                {' '}
                <span dir="ltr">({composer.channel === 'email' ? composer.order.supplier_email : (composer.order.supplier_whatsapp || composer.order.supplier_phone)})</span>
              </p>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label htmlFor="supplier-message" className="block text-[10px] font-semibold text-slate-400 uppercase tracking-wider">תוכן ההודעה</label>
                  <button
                    onClick={() => setComposer(c => ({ ...c, text: supplierOrderText(c.order, c.items) }))}
                    disabled={composerSending}
                    className="text-[11px] font-semibold text-brand-purple underline"
                  >
                    שחזר טקסט מקורי
                  </button>
                </div>
                <textarea
                  id="supplier-message"
                  value={composer.text}
                  onChange={e => setComposer(c => ({ ...c, text: e.target.value }))}
                  disabled={composerSending}
                  rows={12}
                  className="w-full px-3 py-2.5 text-sm leading-relaxed rounded-xl border border-slate-200 focus:border-brand-purple/50 focus:outline-none bg-white resize-y"
                />
              </div>
              {composer.channel === 'whatsapp' && (
                <p className="text-[11px] text-slate-400">וואטסאפ ייפתח עם ההודעה מוכנה, והשליחה עצמה נעשית מהטלפון.</p>
              )}
            </div>
            <div className="px-5 py-4 border-t border-slate-100 flex-shrink-0">
              <button
                onClick={sendComposed}
                disabled={composerSending || !composer.text.trim()}
                className={`w-full py-3 rounded-2xl text-sm font-bold text-white active:scale-[0.98] transition-all disabled:opacity-50 flex items-center justify-center gap-1.5 ${composer.channel === 'email' ? 'brand-gradient' : 'bg-emerald-500'}`}
              >
                <span className="material-symbols-outlined text-base">{composer.channel === 'email' ? 'send' : 'chat'}</span>
                {composerSending ? 'שולח...' : composer.channel === 'email' ? 'שלח לספק' : 'פתח וואטסאפ'}
              </button>
            </div>
          </div>
        )}
      </AnimatedModal>

      {/* ── Product Modal (equipment catalog: SKU/supplier/pricing/stock) ── */}
      <AnimatedModal open={!!productModal} onBackdropClick={() => setProductModal(null)} zIndex={40}>
        {productModal && (
          <div className="relative z-50 bg-white rounded-3xl w-full max-w-md shadow-2xl" style={{ maxHeight: '85vh', display: 'flex', flexDirection: 'column' }}>
            <div className="px-5 py-4 flex items-center justify-between border-b border-slate-100 flex-shrink-0">
              <h2 className="text-base font-extrabold text-slate-900">{productModal.id ? 'עריכת מוצר' : 'מוצר חדש'}</h2>
              <button onClick={() => setProductModal(null)} className="w-8 h-8 flex items-center justify-center rounded-xl bg-slate-100 text-slate-500">
                <span className="material-symbols-outlined text-base">close</span>
              </button>
            </div>
            <div className="overflow-y-auto flex-1 px-5 py-4 space-y-3">
              <Field label="שם המוצר" value={productForm.name} onChange={v => setProductForm(f => ({ ...f, name: v }))} />
              <Field label="מק״ט / SKU" value={productForm.sku} onChange={v => setProductForm(f => ({ ...f, sku: v }))} />
              <div className="grid grid-cols-2 gap-3">
                <Field label="כמות במלאי" type="number" value={productForm.stock_qty} onChange={v => setProductForm(f => ({ ...f, stock_qty: v }))} />
                <Field label="יחידות בקופסה" type="number" value={productForm.units_per_box} onChange={v => setProductForm(f => ({ ...f, units_per_box: v }))} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Field label="מחיר לפני מע״מ" type="number" step="0.01" value={productForm.price_excl_vat} onChange={v => setProductForm(f => ({ ...f, price_excl_vat: v }))} />
                <Field label="מחיר כולל מע״מ" type="number" step="0.01" value={productForm.price_incl_vat} onChange={v => setProductForm(f => ({ ...f, price_incl_vat: v }))} />
              </div>
              <Field label="סכום מע״מ" type="number" step="0.01" value={productForm.vat_amount} onChange={v => setProductForm(f => ({ ...f, vat_amount: v }))} />
              <div className="pt-2 mt-1 border-t border-slate-100">
                <p className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-1">הזמנה חוזרת מספק</p>
                <p className="text-[11px] text-slate-400 mb-2">כשהמלאי יורד לסף, נוצרת טיוטת הזמנה לאישורך. השאירו ריק כדי לכבות.</p>
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-1">יחידת מלאי</label>
                <select
                  value={productForm.stock_unit}
                  onChange={e => setProductForm(f => ({ ...f, stock_unit: e.target.value }))}
                  className="w-full px-3 py-2.5 text-sm rounded-xl border border-slate-200 focus:border-brand-purple/50 focus:outline-none bg-white"
                >
                  <option value="box">חבילה / קרטון (המלאי נספר בחבילות)</option>
                  <option value="unit">יחידה בודדת (חבילה = יחידות בקופסה)</option>
                </select>
              </div>
              <Field label="סף להזמנה חוזרת" type="number" value={productForm.reorder_threshold} onChange={v => setProductForm(f => ({ ...f, reorder_threshold: v }))} />
              <div className="pt-2 mt-1 border-t border-slate-100">
                <p className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-2">פרטי ספק</p>
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-1">בחירת ספק</label>
                <select
                  value={productForm.supplier_id}
                  onChange={e => selectProductSupplier(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm rounded-xl border border-slate-200 focus:border-brand-purple/50 focus:outline-none bg-white"
                >
                  <option value="">ללא ספק (הזנה ידנית)</option>
                  {suppliers.map(s => <option key={s.id} value={s.id}>{supplierLabel(s)}</option>)}
                </select>
                {productForm.supplier_id && (
                  <p className="text-[11px] text-slate-400 mt-1">הפרטים נלקחים מהספק. לעריכתם — לשונית ״ספקים״.</p>
                )}
              </div>
              <Field label="איש קשר" disabled={!!productForm.supplier_id} value={productForm.supplier_contact_name} onChange={v => setProductForm(f => ({ ...f, supplier_contact_name: v }))} />
              <div className="grid grid-cols-2 gap-3">
                <Field label="טלפון" disabled={!!productForm.supplier_id} value={productForm.supplier_phone} onChange={v => setProductForm(f => ({ ...f, supplier_phone: v }))} dir="ltr" />
                <Field label="וואטסאפ" disabled={!!productForm.supplier_id} value={productForm.supplier_whatsapp} onChange={v => setProductForm(f => ({ ...f, supplier_whatsapp: v }))} dir="ltr" />
              </div>
              <Field label="אימייל" type="email" disabled={!!productForm.supplier_id} value={productForm.supplier_email} onChange={v => setProductForm(f => ({ ...f, supplier_email: v }))} dir="ltr" />
              <Field label="ח.פ. הספק" disabled={!!productForm.supplier_id} value={productForm.supplier_company_id} onChange={v => setProductForm(f => ({ ...f, supplier_company_id: v }))} />
            </div>
            <div className="px-5 py-4 border-t border-slate-100 flex-shrink-0">
              <button
                onClick={saveProduct}
                disabled={savingProduct || !productForm.name.trim()}
                className="w-full py-3 rounded-2xl text-sm font-bold text-white brand-gradient active:scale-[0.98] transition-all disabled:opacity-50"
                style={{ boxShadow: '0 4px 14px rgba(139,53,217,0.3)' }}
              >
                {savingProduct ? 'שומר...' : 'שמירה'}
              </button>
            </div>
          </div>
        )}
      </AnimatedModal>

      {/* ── Supplier Modal (shared supplier list) ── */}
      <AnimatedModal open={!!supplierModal} onBackdropClick={() => setSupplierModal(null)} zIndex={40}>
        {supplierModal && (
          <div className="relative z-50 bg-white rounded-3xl w-full max-w-md shadow-2xl" style={{ maxHeight: '85vh', display: 'flex', flexDirection: 'column' }}>
            <div className="px-5 py-4 flex items-center justify-between border-b border-slate-100 flex-shrink-0">
              <h2 className="text-base font-extrabold text-slate-900">{supplierModal.id ? 'עריכת ספק' : 'ספק חדש'}</h2>
              <button onClick={() => setSupplierModal(null)} className="w-8 h-8 flex items-center justify-center rounded-xl bg-slate-100 text-slate-500">
                <span className="material-symbols-outlined text-base">close</span>
              </button>
            </div>
            <div className="overflow-y-auto flex-1 px-5 py-4 space-y-3">
              <Field label="שם חברה" value={supplierForm.company_name} onChange={v => setSupplierForm(f => ({ ...f, company_name: v }))} />
              <Field label="איש קשר" value={supplierForm.contact_name} onChange={v => setSupplierForm(f => ({ ...f, contact_name: v }))} />
              <div className="grid grid-cols-2 gap-3">
                <Field label="טלפון" value={supplierForm.phone} onChange={v => setSupplierForm(f => ({ ...f, phone: v }))} dir="ltr" />
                <Field label="וואטסאפ" value={supplierForm.whatsapp} onChange={v => setSupplierForm(f => ({ ...f, whatsapp: v }))} dir="ltr" />
              </div>
              <Field label="אימייל" type="email" value={supplierForm.email} onChange={v => setSupplierForm(f => ({ ...f, email: v }))} dir="ltr" />
              <Field label="ח.פ. הספק" value={supplierForm.company_id} onChange={v => setSupplierForm(f => ({ ...f, company_id: v }))} />
              {supplierModal.id && (
                <p className="text-[11px] text-slate-400">שינוי הפרטים יעודכן בכל המוצרים המקושרים לספק זה.</p>
              )}
            </div>
            <div className="px-5 py-4 border-t border-slate-100 flex-shrink-0">
              <button
                onClick={saveSupplier}
                disabled={savingSupplier || (!supplierForm.company_name.trim() && !supplierForm.contact_name.trim())}
                className="w-full py-3 rounded-2xl text-sm font-bold text-white brand-gradient active:scale-[0.98] transition-all disabled:opacity-50"
                style={{ boxShadow: '0 4px 14px rgba(139,53,217,0.3)' }}
              >
                {savingSupplier ? 'שומר...' : 'שמירה'}
              </button>
            </div>
          </div>
        )}
      </AnimatedModal>

      {/* ── User Detail Drawer ─────────────────────────────────────────── */}
      {selectedUser && (
        <>
          <div className="fixed inset-0 z-40 bg-black/40 flex items-center justify-center p-4" onClick={e => { if (e.target === e.currentTarget) setSelectedUser(null); }}>
          <div className="relative z-50 bg-white rounded-3xl flex flex-col w-full max-w-lg shadow-2xl" style={{ maxHeight: '85vh' }}>
            <div className="flex justify-center pt-3 pb-1 flex-shrink-0" />
            <div className="px-5 py-3 flex items-center justify-between flex-shrink-0 border-b border-slate-100">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-extrabold text-slate-900">
                    {`${selectedUser.first_name || ''} ${selectedUser.last_name || ''}`.trim() || selectedUser.username}
                  </h2>
                  {selectedUser.is_admin && <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full brand-gradient text-white">מנהל</span>}
                </div>
                <p className="text-xs text-slate-400 mt-0.5">{selectedUser.username}</p>
              </div>
              <button onClick={() => setSelectedUser(null)} className="w-8 h-8 flex items-center justify-center rounded-xl bg-slate-100 text-slate-500">
                <span className="material-symbols-outlined text-base">close</span>
              </button>
            </div>
            <div className="overflow-y-auto flex-1 px-5 py-4 space-y-5">
              <section>
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-3">פרטים אישיים</p>
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="שם פרטי" value={drawerEdits.first_name} onChange={v => setDrawerEdits(p => ({...p, first_name: v}))} />
                    <Field label="שם משפחה" value={drawerEdits.last_name} onChange={v => setDrawerEdits(p => ({...p, last_name: v}))} />
                  </div>
                  <Field label="אימייל" value={drawerEdits.email} onChange={v => setDrawerEdits(p => ({...p, email: v}))} type="email" />
                  <Field label="תעודת זהות" value={drawerEdits.id_number} onChange={v => setDrawerEdits(p => ({...p, id_number: v}))} />
                  <Field label="טלפון" value={drawerEdits.phone} onChange={v => setDrawerEdits(p => ({...p, phone: v}))} type="tel" />
                  <Field label="כתובת מגורים" value={drawerEdits.address} onChange={v => setDrawerEdits(p => ({...p, address: v}))} dir="rtl" placeholder="רחוב, עיר" />
                </div>
              </section>
              <section>
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-3">עבודה</p>
                <div className="space-y-3">
                  <Field label="מידת חולצה" value={drawerEdits.shirt_size} onChange={v => setDrawerEdits(p => ({...p, shirt_size: v}))} placeholder="M" />
                  <Field label="מידת מכנס" value={drawerEdits.pants_size} onChange={v => setDrawerEdits(p => ({...p, pants_size: v}))} placeholder="M" />
                  {selectedUser.profession_document_signed_url && (
                    <a href={selectedUser.profession_document_signed_url} target="_blank" rel="noopener noreferrer"
                      className="flex items-center gap-2 text-xs font-semibold text-brand-purple">
                      <span className="material-symbols-outlined text-sm">description</span>צפייה במסמך המקצוע
                    </a>
                  )}
                </div>
              </section>
              <section>
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-3">פרטי רכב</p>
                <div className="space-y-3">
                  <Field label="סוג רכב וצבע" value={drawerEdits.vehicle_type_color} onChange={v => setDrawerEdits(p => ({...p, vehicle_type_color: v}))} dir="rtl" />
                  <Field label="מספר רכב" value={drawerEdits.vehicle_number} onChange={v => setDrawerEdits(p => ({...p, vehicle_number: v}))} dir="rtl" />
                </div>
              </section>
              <section>
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-3">מדים</p>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="מידה" value={drawerEdits.clothing_size} onChange={v => setDrawerEdits(p => ({...p, clothing_size: v}))} placeholder="M" />
                  <Field label="כמות ערכות" value={String(drawerEdits.uniform_sets)} onChange={v => setDrawerEdits(p => ({...p, uniform_sets: v}))} type="number" />
                </div>
              </section>
              <section>
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-3">הרשאות</p>
                <label className={`flex items-center gap-3 p-4 rounded-2xl select-none ${selectedUser.id === currentUserId ? 'opacity-40 pointer-events-none bg-slate-50' : 'bg-red-50 cursor-pointer'}`}>
                  <div
                    className={`w-12 h-6 rounded-full transition-colors flex items-center px-0.5 ${drawerEdits.is_admin ? 'bg-red-500' : 'bg-slate-200'}`}
                    onClick={() => {
                      if (selectedUser.id === currentUserId) return;
                      if (!drawerEdits.is_admin && !confirm(`להעניק ל${selectedUser.first_name || selectedUser.username} הרשאות מנהל מלאות?`)) return;
                      setDrawerEdits(p => ({ ...p, is_admin: !p.is_admin }));
                    }}
                  >
                    <div className={`w-5 h-5 rounded-full bg-white shadow transition-transform ${drawerEdits.is_admin ? 'translate-x-6' : 'translate-x-0'}`} />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-slate-800">הרשאת ניהול</p>
                    <p className="text-xs text-slate-400">
                      {selectedUser.id === currentUserId ? 'לא ניתן לשנות את הסטטוס שלך' : 'גישה מלאה ללוח הניהול'}
                    </p>
                  </div>
                </label>
              </section>

              <section>
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-3">ציוד</p>
                <div className="flex flex-wrap gap-2">
                  {selectedUser.devices.length === 0 && (
                    <span className="text-xs font-bold px-2.5 py-1 rounded-xl border bg-slate-50 text-slate-400 border-slate-200">
                      לא דווח ציוד
                    </span>
                  )}
                  {selectedUser.devices.map(d => (
                    <span key={d.id} className="text-xs font-bold px-2.5 py-1 rounded-xl border bg-emerald-50 text-emerald-700 border-emerald-200">
                      {d.name}
                    </span>
                  ))}
                  <span className={`text-xs font-bold px-2.5 py-1 rounded-xl border ${selectedUser.echo_certified ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-50 text-slate-400 border-slate-200'}`}>
                    מוסמך אקו
                  </span>
                </div>
                {(selectedUser.units || []).length > 0 && (
                  <div className="mt-3 space-y-1">
                    <p className="text-[11px] font-semibold text-slate-500">יחידות משויכות</p>
                    {selectedUser.units.map(u => (
                      <p key={u.id} className="text-xs text-slate-700">
                        {u.name} — {u.serial_number
                          ? <span dir="ltr">{u.serial_number}</span>
                          : u.no_serial
                            ? <span className="text-slate-400">ללא מספר סידורי</span>
                            : <span className="font-bold text-red-600">חסר מספר סידורי</span>}
                      </p>
                    ))}
                  </div>
                )}
              </section>
            </div>
            <div className="px-5 py-4 border-t border-slate-100 flex-shrink-0 flex items-center gap-3">
              {selectedUser?.id !== currentUserId && (
                <button
                  onClick={() => setDeleteConfirmUser(selectedUser)}
                  className="flex items-center gap-1.5 px-4 py-3 rounded-2xl text-sm font-bold text-red-600 bg-red-50 hover:bg-red-100 active:scale-[0.98] transition-all"
                >
                  <span className="material-symbols-outlined text-base">delete</span>
                  מחיקה
                </button>
              )}
              <button
                onClick={saveDrawer}
                disabled={drawerSaving}
                className="flex-1 py-3 rounded-2xl text-sm font-bold text-white brand-gradient active:scale-[0.98] transition-all disabled:opacity-50"
                style={{ boxShadow: '0 4px 14px rgba(139,53,217,0.3)' }}
              >
                {drawerSaving ? 'שומר...' : 'שמור שינויים'}
              </button>
            </div>
          </div>
          </div>
        </>
      )}

      {/* ── Delete Employee Confirmation Modal ────────────────────────────── */}
      <AnimatedModal open={!!deleteConfirmUser} zIndex={50} backdropClassName="bg-black/50">
        {deleteConfirmUser && (
          <div className="bg-white rounded-3xl w-full max-w-sm p-6 shadow-2xl">
            <div className="w-12 h-12 bg-red-100 rounded-2xl flex items-center justify-center mb-4">
              <span className="material-symbols-outlined text-red-600" style={{ fontVariationSettings: "'FILL' 1" }}>warning</span>
            </div>
            <h3 className="text-lg font-bold text-slate-800 mb-1">מחיקת עובד</h3>
            <p className="text-sm text-slate-500 mb-6">
              פעולה זו תמחק לצמיתות את{' '}
              <span className="font-bold text-slate-700">
                {`${deleteConfirmUser.first_name || ''} ${deleteConfirmUser.last_name || ''}`.trim() || deleteConfirmUser.username}
              </span>{' '}
              ואת כל הנתונים שלו/שלה. לא ניתן לבטל פעולה זו.
            </p>
            <div className="flex gap-3">
              <button
                onClick={() => setDeleteConfirmUser(null)}
                disabled={deletingUser}
                className="flex-1 px-4 py-2.5 rounded-2xl text-sm font-bold bg-slate-100 text-slate-600 hover:bg-slate-200 transition-all disabled:opacity-50"
              >
                ביטול
              </button>
              <button
                onClick={() => deleteEmployee(deleteConfirmUser)}
                disabled={deletingUser}
                className="flex-1 px-4 py-2.5 rounded-2xl text-sm font-bold bg-red-500 text-white hover:bg-red-600 transition-all disabled:opacity-50"
              >
                {deletingUser ? 'מוחק…' : 'מחיקה'}
              </button>
            </div>
          </div>
        )}
      </AnimatedModal>
    </div>
  );
}
