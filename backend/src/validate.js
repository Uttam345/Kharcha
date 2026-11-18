export const DOC_KEY = /^(meta|tx_\d{4}-(0[1-9]|1[0-2]))$/;
const ID = /^[A-Za-z0-9_-]{1,40}$/;
const META_LISTS = ['cats', 'goals', 'loans', 'cards', 'pols', 'assets'];

/** Rejects keys MongoDB treats as operators or paths. Data is stored under one field, but never trust nested keys. */
function safeKeys(v, depth = 0) {
  if (depth > 8) return false;
  if (Array.isArray(v)) return v.length <= 20000 && v.every(x => safeKeys(x, depth + 1));
  if (v && typeof v === 'object') {
    return Object.entries(v).every(([k, x]) => !k.startsWith('$') && !k.includes('.') && k.length <= 60 && safeKeys(x, depth + 1));
  }
  return v === null || ['string', 'number', 'boolean'].includes(typeof v) ? (typeof v !== 'string' || v.length <= 4000) && (typeof v !== 'number' || Number.isFinite(v)) : false;
}

/** Light structural checks. The client owns the shape; the server only refuses things that would break other clients. */
export function validDoc(k, data) {
  if (!DOC_KEY.test(k)) return false;
  if (data === null) return true;
  if (typeof data !== 'object' || Array.isArray(data) || !safeKeys(data)) return false;
  if (k === 'meta') return META_LISTS.every(x => data[x] === undefined || Array.isArray(data[x]));
  const month = k.slice(3);
  if (!Array.isArray(data.tx) || data.tx.length > 5000) return false;
  if (data.del !== undefined && (!Array.isArray(data.del) || data.del.length > 5000 || !data.del.every(d => d && ID.test(d.id) && Number.isFinite(d.t)))) return false;
  return data.tx.every(t => t && typeof t === 'object' && ID.test(String(t.id)) && /^\d{4}-\d{2}-\d{2}$/.test(String(t.d)) && String(t.d).slice(0, 7) === month && Number.isFinite(t.amt));
}

export const monthOf = d => String(d).slice(0, 7);
