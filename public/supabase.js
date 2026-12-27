import { config } from './config.js';

const SESSION_KEY = 'lc.session.v1';
const VERIFIER_KEY = 'lc.pkce.v1';
const BUCKET = 'our-moments';
let session = null;
let refreshPromise = null;
let requests = new AbortController();

function validConfiguration() {
  try {
    const url = new URL(config.supabaseUrl);
    const key = config.supabasePublishableKey;
    if (url.protocol !== 'https:' || !/^[a-z0-9-]+\.supabase\.co$/.test(url.hostname) || url.pathname !== '/' || url.search || url.hash || url.username || url.password) return false;
    if (key.startsWith('sb_publishable_') && key.length > 25) return true;
    // A leitura do papel serve só para rejeitar uma chave administrativa no frontend.
    // A identidade e as permissões são sempre verificadas pelo Supabase.
    return key.split('.').length === 3 && JSON.parse(atob(key.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).role === 'anon';
  } catch { return false; }
}

export const configured = validConfiguration();
const base = configured ? new URL(config.supabaseUrl).origin : '';

export class AccessError extends Error {
  constructor(message, status = 0) { super(message); this.name = 'AccessError'; this.status = status; }
}

function saveSession(data) {
  if (!data?.access_token || !data?.refresh_token || !Number.isFinite(Number(data.expires_in ?? data.expires_at))) throw new AccessError('A sessão recebida não é válida. Entra novamente.');
  session = {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: data.expires_at || Math.floor(Date.now() / 1000) + Number(data.expires_in),
  };
  // A sessão dura apenas neste separador. Nunca é guardada em localStorage.
  sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

function forgetSession() {
  requests.abort();
  requests = new AbortController();
  session = null;
  sessionStorage.removeItem(SESSION_KEY);
  sessionStorage.removeItem(VERIFIER_KEY);
}

async function raw(path, { method = 'GET', json, body, headers = {}, token, blob = false, wait = 30000 } = {}) {
  if (!configured) throw new AccessError('O acesso privado ainda está a ser preparado.');
  const controller = new AbortController();
  const scope = requests.signal;
  const cancel = () => controller.abort();
  scope.addEventListener('abort', cancel, { once: true });
  const timeout = setTimeout(cancel, wait);
  try {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: { apikey: config.supabasePublishableKey, ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: json !== undefined ? JSON.stringify(json) : body,
      cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: controller.signal,
    });
    if (!response.ok) {
      const message = response.status === 401 ? 'A tua sessão terminou. Entra novamente.' : response.status === 403 ? 'Esta conta não tem acesso a este cantinho.' : response.status === 429 ? 'Vamos dar um instante. Tenta novamente daqui a pouco.' : 'Não foi possível concluir. Verifica a ligação e tenta novamente.';
      throw new AccessError(message, response.status);
    }
    if (blob) return response.blob();
    if (response.status === 204 || response.headers.get('content-length') === '0') return null;
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  } catch (error) {
    if (error instanceof AccessError) throw error;
    if (scope.aborted) throw new AccessError('A sessão foi encerrada.', 401);
    throw new AccessError('A ligação demorou demasiado ou foi interrompida. Tenta novamente.');
  } finally {
    clearTimeout(timeout);
    scope.removeEventListener('abort', cancel);
  }
}

async function refresh() {
  if (refreshPromise) return refreshPromise;
  if (!session) throw new AccessError('Entra para abrir o nosso álbum.', 401);
  const current = session;
  refreshPromise = (async () => {
    try {
      const data = await raw('/auth/v1/token?grant_type=refresh_token', { method: 'POST', json: { refresh_token: current.refresh_token } });
      if (session !== current) throw new AccessError('A sessão foi encerrada.', 401);
      saveSession(data);
    } catch (error) {
      // Uma falha de rede é recuperável; tokens rejeitados deixam de ser usados.
      if (session === current && [400, 401, 403].includes(error.status)) {
        forgetSession();
        window.dispatchEvent(new Event('session-expired'));
      }
      throw error;
    } finally { refreshPromise = null; }
  })();
  return refreshPromise;
}

async function api(path, options = {}) {
  if (!session) throw new AccessError('Entra para abrir o nosso álbum.', 401);
  if (Number(session.expires_at) * 1000 < Date.now() + 60000) await refresh();
  try { return await raw(path, { ...options, token: session.access_token }); }
  catch (error) {
    if (error.status !== 401 || !session) throw error;
    await refresh();
    try { return await raw(path, { ...options, token: session.access_token }); }
    catch (retryError) {
      if (retryError.status === 401) { forgetSession(); window.dispatchEvent(new Event('session-expired')); }
      throw retryError;
    }
  }
}

function base64url(bytes) { return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }

export async function googleEnabled() {
  const settings = await raw('/auth/v1/settings');
  return settings.external?.google === true;
}

export async function signIn() {
  if (!configured) throw new AccessError('O acesso privado ainda está a ser preparado. Volta em breve.');
  if (!window.isSecureContext || !crypto.subtle) throw new AccessError('Abre este cantinho numa ligação HTTPS para entrar.');
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(48)));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  sessionStorage.setItem(VERIFIER_KEY, JSON.stringify({ verifier, created: Date.now() }));
  const redirect = new URL(window.location.pathname, window.location.origin).href;
  const url = new URL(`${base}/auth/v1/authorize`);
  url.search = new URLSearchParams({ provider: 'google', redirect_to: redirect, code_challenge: base64url(new Uint8Array(digest)), code_challenge_method: 's256', prompt: 'select_account' });
  window.location.assign(url.href);
}

export async function restoreSession() {
  const url = new URL(window.location.href);
  const hash = new URLSearchParams(url.hash.slice(1));
  const code = url.searchParams.get('code') || hash.get('code');
  const oauthError = ['error', 'error_code', 'error_description'].some(key => url.searchParams.has(key) || hash.has(key));
  // Retirar imediatamente códigos/erros da barra e do histórico.
  if (code || oauthError || hash.has('access_token')) history.replaceState(null, '', url.pathname);
  if (!configured) return null;
  if (oauthError) {
    const reason = url.searchParams.get('error_code') || hash.get('error_code');
    forgetSession();
    if (reason === 'signup_disabled') throw new AccessError('O Supabase bloqueou o primeiro registo desta conta.');
    if (reason === 'bad_oauth_callback' || reason === 'bad_oauth_state') throw new AccessError('O regresso do Google expirou. Inicia a entrada novamente neste separador.');
    throw new AccessError('A entrada foi cancelada ou recusada pelo Supabase. Confirma que escolheste a conta convidada.');
  }
  if (code) {
    let stored;
    try { stored = JSON.parse(sessionStorage.getItem(VERIFIER_KEY)); } catch { /* invalida o fluxo */ }
    sessionStorage.removeItem(VERIFIER_KEY);
    if (!stored?.verifier || Date.now() - stored.created > 10 * 60 * 1000) throw new AccessError('Este convite de entrada expirou. Toca em Continuar com Google para tentar novamente.');
    const data = await raw('/auth/v1/token?grant_type=pkce', { method: 'POST', json: { auth_code: code, code_verifier: stored.verifier } })
      .catch(error => {
        if ([400, 401, 403, 422].includes(error.status)) throw new AccessError('O Supabase não validou o código de entrada. Tenta novamente no mesmo separador.');
        throw error;
      });
    saveSession(data);
  } else {
    if (hash.has('access_token') || sessionStorage.getItem(VERIFIER_KEY)) {
      sessionStorage.removeItem(VERIFIER_KEY);
      throw new AccessError('O site não recebeu o código de entrada. Tenta novamente no mesmo separador, a partir de jujuceci.vercel.app.');
    }
    try {
      const stored = JSON.parse(sessionStorage.getItem(SESSION_KEY));
      if (!stored?.access_token || !stored?.refresh_token || !Number.isFinite(Number(stored.expires_at))) { forgetSession(); return null; }
      session = stored;
    } catch { forgetSession(); return null; }
  }
  try {
    const user = await api('/auth/v1/user');
    const allowed = await api('/rest/v1/rpc/is_couple_member', { method: 'POST', json: {} })
      .catch(error => {
        if ([403, 404].includes(error.status)) throw new AccessError('A sessão abriu, mas a verificação de acesso ao álbum está indisponível.');
        throw error;
      });
    if (allowed !== true) {
      const account = user.email ? ' (' + user.email + ')' : '';
      const google = user.identities?.find(identity => identity.provider === 'google');
      let reason = 'Confirma o convite e as regras de acesso ao álbum no Supabase.';
      if (!user.email_confirmed_at) {
        reason = 'O Supabase ainda não confirmou o e-mail desta conta.';
      } else if (user.identities && !google) {
        reason = 'O Supabase não encontrou uma identidade Google associada a esta conta.';
      } else if (google && google.identity_data?.email?.toLowerCase() !== user.email?.toLowerCase()) {
        reason = 'O endereço da identidade Google não coincide com o da conta no Supabase.';
      } else if (user.identities?.some(i => !['email', 'google'].includes(i.provider))) {
        reason = 'Esta conta tem outro fornecedor de acesso associado além do Google e do e-mail.';
      }
      throw new AccessError('Esta conta' + account + ' não foi autorizada. ' + reason, 403);
    }
    return user;
  } catch (error) { await signOut(); throw error; }
}

export async function signOut() {
  const token = session?.access_token;
  forgetSession();
  // Limpar a interface antes de esperar pelo pedido de revogação remoto.
  window.dispatchEvent(new Event('session-expired'));
  if (token) { try { await raw('/auth/v1/logout?scope=local', { method: 'POST', token }); } catch { /* a cópia local já foi removida */ } }
}

export async function listMemories(offset = 0) {
  return api(`/rest/v1/memories?select=id,title,taken_on,photo_path,thumb_path,created_at&order=created_at.desc,id.desc&limit=12&offset=${Math.max(0, offset)}`);
}

export function correio(acao, dados = {}) {
  return api('/rest/v1/rpc/correio', { method: 'POST', json: { acao, ...dados } });
}

export function recanto(p_acao, p_tipo = null, p_dados = {}, p_id = null) {
  return api('/rest/v1/rpc/recanto', { method: 'POST', json: { p_acao, p_tipo, p_dados, p_id } });
}

const MEDIA = 'our-media';
const mediaPath = /^[0-9a-f-]{36}\/(audio|video)\.(webm|ogg|m4a|mp3|mp4|mov)$/;
const mediaTypes = {
  audio: { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/mpeg': 'mp3' },
  video: { 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov' },
};
const LONG = 15 * 60 * 1000; // Um vídeo numa ligação móvel pode demorar.

// Envia o ficheiro para o bucket privado e só depois o regista na lista.
export async function uploadMedia(tipo, blob, titulo) {
  const type = blob.type.split(';')[0].toLowerCase();
  const extension = mediaTypes[tipo]?.[type];
  if (!extension) throw new AccessError('Este formato não é aceite.');
  if (blob.size > 50 * 1024 * 1024) throw new AccessError('O ficheiro tem mais de 50 MB.');
  const path = `${crypto.randomUUID()}/${tipo}.${extension}`;
  await api(`/storage/v1/object/${MEDIA}/${path}`, {
    method: 'POST', body: blob, wait: LONG,
    headers: { 'Content-Type': type === 'audio/x-m4a' ? 'audio/mp4' : type, 'x-upsert': 'false', 'Cache-Control': 'no-store' },
  });
  try {
    return await recanto('criar', tipo, { titulo, ficheiro: path, tamanho: blob.size });
  } catch (error) {
    // O servidor recusa a limpeza se o registo afinal tiver ficado gravado.
    await removeMedia(path).catch(() => {});
    throw error;
  }
}

export async function downloadMedia(path) {
  if (!mediaPath.test(path)) throw new AccessError('Este ficheiro não está disponível.');
  return api(`/storage/v1/object/authenticated/${MEDIA}/${path}`, { blob: true, wait: LONG });
}

export async function removeMedia(path) {
  if (!mediaPath.test(path)) throw new AccessError('Este ficheiro não está disponível.');
  return api(`/storage/v1/object/${MEDIA}`, { method: 'DELETE', json: { prefixes: [path] } });
}

// Devolve false se a memória saiu do álbum mas os ficheiros não foram limpos.
export async function deleteMemory({ id, photo_path, thumb_path }) {
  const rows = await api(`/rest/v1/memories?id=eq.${encodeURIComponent(id)}&select=id`, { method: 'DELETE', headers: { Prefer: 'return=representation' } });
  if (!rows?.length) throw new AccessError('Não foi possível apagar esta memória.');
  try {
    const removed = await api(`/storage/v1/object/${BUCKET}`, { method: 'DELETE', json: { prefixes: [photo_path, thumb_path] } });
    return removed?.length === 2;
  } catch { return false; }
}

// Os envios pelo painel não têm registos em memories nem miniaturas.
const directImage = /^[^/\\\x00-\x1f]+\.(?:jpe?g|webp|png)$/i;
export async function listDirectPhotos(offset = 0) {
  const rows = await api(`/storage/v1/object/list/${BUCKET}`, {
    method: 'POST',
    json: { prefix: '', limit: 100, offset, sortBy: { column: 'name', order: 'asc' } },
  });
  return {
    files: rows.filter(row => row.id && directImage.test(row.name)).map(row => ({
      photo_path: row.name,
      version: JSON.stringify([row.id, row.updated_at, row.metadata?.eTag, row.metadata?.size]),
      title: row.name.replace(/\.[^.]+$/, ''),
      bytes: Number(row.metadata?.size),
    })),
    next: rows.length === 100 ? offset + rows.length : null,
  };
}

export async function savePreview(path, blob) {
  if (!/^[a-f0-9-]{36}\/thumb\.jpg$/.test(path)) throw new Error('Miniatura inválida');
  return api(`/storage/v1/object/${BUCKET}/${path}`, {
    method: 'POST', body: blob,
    headers: { 'Content-Type': 'image/jpeg', 'x-upsert': 'false', 'Cache-Control': '3600' },
  });
}

export async function downloadPhoto(path) {
  if (directImage.test(path)) {
    return api(`/storage/v1/object/authenticated/${BUCKET}/${encodeURIComponent(path)}`, { blob: true });
  }
  if (!/^[0-9a-f-]{36}\/(photo|thumb)\.jpg$/.test(path)) throw new AccessError('Esta fotografia não está disponível.');
  return api(`/storage/v1/object/authenticated/${BUCKET}/${path}`, { blob: true });
}

export async function uploadMemory({ id, title, takenOn, photo, thumb, userId }) {
  const photoPath = `${id}/photo.jpg`;
  const thumbPath = `${id}/thumb.jpg`;
  const uploaded = [];
  try {
    for (const [path, file] of [[photoPath, photo], [thumbPath, thumb]]) {
      await api(`/storage/v1/object/${BUCKET}/${path}`, { method: 'POST', body: file, headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store', 'x-upsert': 'false' } });
      uploaded.push(path);
    }
    await api('/rest/v1/memories', { method: 'POST', json: { id, title, taken_on: takenOn || null, photo_path: photoPath, thumb_path: thumbPath, created_by: userId }, headers: { Prefer: 'return=minimal' } });
  } catch (error) {
    // Uma falha de rede pode ter acontecido depois do COMMIT. Não apagar uma
    // fotografia que já tenha metadados válidos no servidor.
    try {
      const existing = await api(`/rest/v1/memories?id=eq.${id}&select=id`);
      if (existing?.length) return;
      if (uploaded.length) await api(`/storage/v1/object/${BUCKET}`, { method: 'DELETE', json: { prefixes: uploaded } });
    } catch { /* eventuais objectos órfãos continuam privados */ }
    throw error;
  }
}
