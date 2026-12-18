const DAY_MS = 86400000;

export function resolveCollectionDate(dueDate, { skipSundays = true, holidays = [] } = {}) {
  const original = String(dueDate || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(original)) return { dueDate: original, collectionDate: original, shifted: false, reason: '' };
  const holidayMap = new Map(holidays.map((h) => [String(h.holiday_date).slice(0, 10), h.holiday_name || 'Holiday']));
  let current = new Date(`${original}T12:00:00Z`);
  const firstDay = current.getUTCDay();
  const firstReason = firstDay === 0 && skipSundays ? 'Sunday' : holidayMap.get(original) || '';
  if (!firstReason) return { dueDate: original, collectionDate: original, shifted: false, reason: '' };

  for (let n = 0; n < 370; n += 1) {
    current = new Date(current.getTime() - DAY_MS);
    const iso = current.toISOString().slice(0, 10);
    if ((!skipSundays || current.getUTCDay() !== 0) && !holidayMap.has(iso)) {
      return { dueDate: original, collectionDate: iso, shifted: true, reason: firstReason };
    }
  }
  return { dueDate: original, collectionDate: original, shifted: false, reason: '' };
}
