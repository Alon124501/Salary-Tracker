// Display an Israeli phone stored in international form (+972…) the local way:
// "+972 50-123-4567" → "050-1234567". Anything else is returned unchanged.
// Display only: stored values and tel:/wa.me links keep the original number.
export function formatPhone(raw) {
  if (!raw) return raw;
  const s = String(raw).trim();
  const digits = s.replace(/\D/g, '');
  if (!/^\+?\s*972/.test(s) && !/^00972/.test(digits)) return s;
  const local = '0' + digits.replace(/^(00)?972/, '').replace(/^0/, '');
  // Mobile 05X-XXXXXXX; landlines 0X-XXXXXXX
  if (/^05\d{8}$/.test(local)) return `${local.slice(0, 3)}-${local.slice(3)}`;
  if (/^0[2-9]\d{7}$/.test(local)) return `${local.slice(0, 2)}-${local.slice(2)}`;
  return local;
}
