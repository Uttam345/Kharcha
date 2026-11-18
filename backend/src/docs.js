/** Every write takes the next number from a per-user counter. Clients ask "what changed since N" and send the number they last saw for a document. */
export async function nextRev(users, uid) {
  const r = await users.findOneAndUpdate({ _id: uid }, { $inc: { rev: 1 } }, { returnDocument: 'after' });
  return r.rev;
}

/** Optimistic write: succeeds only if `base` is the revision the client last saw. Null data stores a tombstone. */
export async function putDoc({ users, docs }, uid, k, data, base) {
  const cur = await docs.findOne({ u: uid, k });
  if (cur && cur.rev !== base) return { conflict: cur };
  const rev = await nextRev(users, uid);
  const body = { data, del: data === null, rev, t: new Date() };
  if (cur) {
    const r = await docs.updateOne({ u: uid, k, rev: cur.rev }, { $set: body });
    if (!r.matchedCount) return { conflict: await docs.findOne({ u: uid, k }) };
  } else {
    try { await docs.insertOne({ u: uid, k, ...body }); }
    catch (e) {
      if (e && e.code === 11000) return { conflict: await docs.findOne({ u: uid, k }) };
      throw e;
    }
  }
  return { rev };
}

export const wire = d => ({ k: d.k, rev: d.rev, del: !!d.del, data: d.data ?? null });
