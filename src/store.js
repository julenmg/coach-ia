// store.js — Lo que se guarda en Cloudflare KV.
export function kvStore(env) {
  const kv = env.COACH_KV;
  if (!kv) return null;
  return {
    get: (id) => kv.get(`done:${id}`),
    add: async (id) => kv.put(`done:${id}`, new Date().toISOString(), { expirationTtl: 60 * 60 * 24 * 90 }),
    getJson: (key) => kv.get(key, "json"),
    putJson: (key, value, ttl) => kv.put(key, JSON.stringify(value), ttl ? { expirationTtl: ttl } : {}),
    borra: (key) => kv.delete(key),
    async borraPrefijo(prefix) {
      let cursor;
      do {
        const r = await kv.list({ prefix, cursor });
        await Promise.all(r.keys.map((k) => kv.delete(k.name)));
        cursor = r.list_complete ? null : r.cursor;
      } while (cursor);
    },
  };
}
