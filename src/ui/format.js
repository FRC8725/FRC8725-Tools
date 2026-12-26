/** 日期、時間與數量格式。日期一律以 YYYY-MM-DD 儲存，避免時區位移。 */

const LOCALE = 'zh-Hant-TW';

const dateFmt = new Intl.DateTimeFormat(LOCALE, { year: 'numeric', month: '2-digit', day: '2-digit' });
const dateShortFmt = new Intl.DateTimeFormat(LOCALE, { month: '2-digit', day: '2-digit' });
const weekdayFmt = new Intl.DateTimeFormat(LOCALE, { weekday: 'short' });
const dateTimeFmt = new Intl.DateTimeFormat(LOCALE, {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
});

export function todayISO() {
  return toISO(new Date());
}

export function toISO(date) {
  if (!date) return '';
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${month}-${day}`;
}

/** 將 YYYY-MM-DD 轉為當地時間的當天 00:00。 */
export function fromISO(iso) {
  if (!iso) return null;
  const [y, m, d] = String(iso).split('-').map(Number);
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d);
}

export function isValidISO(iso) {
  return Boolean(fromISO(iso));
}

export function formatDate(iso, { weekday = false } = {}) {
  const date = fromISO(iso);
  if (!date) return '—';
  return weekday ? `${dateFmt.format(date)}（${weekdayFmt.format(date).replace('週', '')}）` : dateFmt.format(date);
}

export function formatDateShort(iso) {
  const date = fromISO(iso);
  return date ? dateShortFmt.format(date) : '—';
}

/** Firestore Timestamp / Date / 數字 → Date。 */
export function toDate(value) {
  if (!value) return null;
  if (value instanceof Date) return value;
  if (typeof value?.toDate === 'function') return value.toDate();
  if (typeof value === 'number') return new Date(value);
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function formatDateTime(value) {
  const date = toDate(value);
  return date ? dateTimeFmt.format(date) : '—';
}

export function formatRelative(value) {
  const date = toDate(value);
  if (!date) return '—';
  const diffMs = Date.now() - date.getTime();
  const minutes = Math.round(diffMs / 60000);
  if (minutes < 1) return '剛剛';
  if (minutes < 60) return `${minutes} 分鐘前`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} 小時前`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days} 天前`;
  return dateFmt.format(date);
}

/** 距離截止日的天數：負數代表已逾期。 */
export function daysUntil(iso) {
  const date = fromISO(iso);
  if (!date) return null;
  const today = fromISO(todayISO());
  return Math.round((date - today) / 86400000);
}

export function dueLabel(iso) {
  const days = daysUntil(iso);
  if (days === null) return '未設定截止日期';
  if (days < 0) return `逾期 ${Math.abs(days)} 天`;
  if (days === 0) return '今天到期';
  if (days === 1) return '明天到期';
  if (days <= 7) return `${days} 天後到期`;
  return formatDate(iso);
}

/** 本週：週一至週日。 */
export function weekRange(base = new Date()) {
  const start = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  const weekday = (start.getDay() + 6) % 7;
  start.setDate(start.getDate() - weekday);
  const end = new Date(start);
  end.setDate(start.getDate() + 6);
  return { start: toISO(start), end: toISO(end) };
}

export function addDays(iso, amount) {
  const date = fromISO(iso);
  if (!date) return '';
  date.setDate(date.getDate() + amount);
  return toISO(date);
}

export function diffDays(fromIso, toIso) {
  const a = fromISO(fromIso);
  const b = fromISO(toIso);
  if (!a || !b) return 0;
  return Math.round((b - a) / 86400000);
}

export function isWeekend(iso) {
  const date = fromISO(iso);
  if (!date) return false;
  const day = date.getDay();
  return day === 0 || day === 6;
}

