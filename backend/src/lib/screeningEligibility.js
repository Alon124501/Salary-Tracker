// Who can work a screening survey day (ימי סקר). Shared by the auto-fill
// (lib/screeningAutofill.js) and the admin detail flags (lib/screeningSurveys.js).
// Pure: no DB.

/**
 * True when an approved time-off range covers `date` (inclusive, 'YYYY-MM-DD').
 * @param {{user_id:string, start_date:string, end_date:string}[]} timeOff approved only
 */
function onTimeOff(timeOff, userId, date) {
  return timeOff.some((off) => off.user_id === userId && off.start_date <= date && date <= off.end_date);
}

/**
 * Required device ids the user does not own, in `required` order.
 * @param {Object<string, string[]>} userDevices user_id -> owned device ids
 * @param {string[]} [required]
 */
function missingDeviceIds(userDevices, userId, required) {
  const owned = new Set(userDevices[userId] || []);
  return (required || []).filter((deviceId) => !owned.has(deviceId));
}

module.exports = { onTimeOff, missingDeviceIds };
