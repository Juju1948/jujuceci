// A chave fica apenas no separador. A Cache API guarda exclusivamente bytes cifrados.
const keyName = 'lc.preview-key.v1';
const prefix = 'lc-previews-';
const encoder = new TextEncoder();

export async function previewPath(memory) {
  if (memory.thumb_path) return memory.thumb_path;
  const input = encoder.encode(JSON.stringify(['preview-v1', memory.photo_path, memory.version]));
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', input));
  const hex = Array.from(bytes.slice(0, 16), b => b.toString(16).padStart(2, '0')).join('');
  return hex.replace(/^(........)(....)(....)(....)(.*)$/, '$1-$2-$3-$4-$5') + '/thumb.jpg';
}

export function openPreviews(uid) {
  let state;
  try {
    if (!window.caches || !crypto.subtle) return null;
    state = JSON.parse(sessionStorage.getItem(keyName));
    if (state?.uid !== uid) {
      clearPreviews();
      state = { uid, id: Date.now() + '-' + crypto.randomUUID(), bytes: Array.from(crypto.getRandomValues(new Uint8Array(32))) };
      sessionStorage.setItem(keyName, JSON.stringify(state));
      // Separadores fechados sem terminar sessão deixam apenas dados cifrados.
      caches.keys().then(names => Promise.all(names.filter(name =>
        name.startsWith(prefix) && Number(name.slice(prefix.length).split('-')[0]) < Date.now() - 86400000
      ).map(name => caches.delete(name)))).catch(() => {});
    }
  } catch { return null; }
  const name = prefix + state.id;
  const ready = Promise.all([
    caches.open(name),
    crypto.subtle.importKey('raw', new Uint8Array(state.bytes), 'AES-GCM', false, ['encrypt', 'decrypt']),
  ]).catch(() => null);
  const url = path => location.origin + '/_preview/' + path;
  return {
    async get(path) {
      try {
        const [cache, key] = await ready;
        const hit = await cache.match(url(path));
        if (!hit) return null;
        const bytes = new Uint8Array(await hit.arrayBuffer());
        const data = await crypto.subtle.decrypt({
          name: 'AES-GCM', iv: bytes.slice(0,12), additionalData: encoder.encode(path),
        }, key, bytes.slice(12));
        return new Blob([data], { type: 'image/jpeg' });
      } catch { return null; }
    },
    async put(path, blob) {
      try {
        const [cache, key] = await ready;
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const bytes = await crypto.subtle.encrypt({
          name: 'AES-GCM', iv, additionalData: encoder.encode(path),
        }, key, await blob.arrayBuffer());
        await cache.put(url(path), new Response(new Blob([iv, bytes])));
        const keys = await cache.keys();
        for (const old of keys.slice(0, Math.max(0, keys.length - 100))) await cache.delete(old);
      } catch { /* A galeria continua disponível sem espaço local. */ }
    },
  };
}

export function clearPreviews() {
  try {
    const value = sessionStorage.getItem(keyName);
    sessionStorage.removeItem(keyName);
    const id = JSON.parse(value)?.id;
    if (id && window.caches) caches.delete(prefix + id).catch(() => {});
  } catch { /* Armazenamento local indisponível. */ }
}
