/** Turns the stored documents into one state object (the same shape as the app's JSON backup). */
export function assembleState(docs) {
  const meta = docs.find(d => d.k === 'meta' && !d.del);
  const tx = docs.filter(d => d.k.startsWith('tx_') && !d.del).flatMap(d => d.data.tx || []);
  tx.sort((a, b) => String(b.d).localeCompare(String(a.d)) || String(b.id).localeCompare(String(a.id)));
  return { app: 'kharcha', exported: new Date().toISOString(), ...(meta ? meta.data : {}), tx };
}

/** One JSON object per line, one entity per object. Easy to load into a lake, a notebook or `jq`. */
export function toNdjson(state) {
  const out = [];
  const line = (type, o) => out.push(JSON.stringify({ _type: type, ...o }));
  line('profile', { me: state.me || {}, rules: state.rules || {}, exported: state.exported });
  for (const [type, key] of [['category', 'cats'], ['goal', 'goals'], ['loan', 'loans'], ['card', 'cards'], ['policy', 'pols'], ['asset', 'assets']]) {
    (state[key] || []).forEach(x => line(type, x));
  }
  (state.tx || []).forEach(t => line('tx', t));
  return out.join('\n') + '\n';
}
