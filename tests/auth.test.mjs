// Node nativo, sem instalação. O Supabase é simulado; não são testes do RLS real.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { webcrypto } from 'node:crypto';

const source = await readFile(new URL('../public/supabase.js', import.meta.url), 'utf8');
const goodConfig = { supabaseUrl: 'https://example.supabase.co', supabasePublishableKey: 'sb_publishable_example_public_key_12345' };
const validSession = (expires = Date.now() / 1000 + 3600) => ({ access_token: 'user-access', refresh_token: 'user-refresh', expires_at: expires });
const response = (data, status = 200) => new Response(data === undefined ? null : JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

async function client({ config = goodConfig, stored, verifier, href = 'https://cantinho.example/', handler = () => response({}) } = {}) {
  const values = new Map();
  if (stored) values.set('lc.session.v1', JSON.stringify(stored));
  if (verifier) values.set('lc.pkce.v1', JSON.stringify(verifier));
  const storage = { getItem: key => values.get(key) || null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
  const events = new EventTarget();
  const calls = [];
  const redirects = [];
  const replacements = [];
  const location = new URL(href);
  location.assign = url => redirects.push(url);
  const context = vm.createContext({
    URL, URLSearchParams, AbortController, Event, atob, btoa, TextEncoder, Uint8Array,
    crypto: webcrypto, setTimeout, clearTimeout, sessionStorage: storage,
    window: Object.assign(events, { location, isSecureContext: true }),
    history: { replaceState: (...args) => replacements.push(args[2]) },
    fetch: async (url, options) => { calls.push({ url, ...options }); return handler(url, options); },
  });
  const configModule = new vm.SyntheticModule(['config'], function () { this.setExport('config', config); }, { context });
  const module = new vm.SourceTextModule(source, { context });
  await module.link(() => configModule);
  await module.evaluate();
  return { api: module.namespace, storage, calls, redirects, replacements, events };
}

test('sem configuração e com chaves administrativas, o álbum permanece fechado', async () => {
  for (const config of [
    { supabaseUrl: '', supabasePublishableKey: '' },
    { ...goodConfig, supabasePublishableKey: 'sb_secret_do_not_publish' },
    { ...goodConfig, supabaseUrl: 'https://example.supabase.co.evil.example' },
    { ...goodConfig, supabaseUrl: 'http://example.supabase.co' },
    { ...goodConfig, supabasePublishableKey: `a.${btoa(JSON.stringify({ role: 'service_role' }))}.c` },
  ]) {
    const { api, calls } = await client({ config });
    assert.equal(api.configured, false);
    await assert.rejects(api.signIn());
    await assert.rejects(api.listMemories());
    assert.equal(calls.length, 0);
  }
});

test('OAuth usa Google, PKCE S256 e redirect da própria origem', async () => {
  const { api, redirects, storage } = await client();
  await api.signIn();
  const url = new URL(redirects[0]);
  const { verifier } = JSON.parse(storage.getItem('lc.pkce.v1'));
  const digest = Buffer.from(await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))).toString('base64url');
  assert.equal(url.origin, goodConfig.supabaseUrl);
  assert.equal(url.searchParams.get('provider'), 'google');
  assert.equal(url.searchParams.get('code_challenge_method'), 's256');
  assert.equal(url.searchParams.get('code_challenge'), digest);
  assert.equal(url.searchParams.get('redirect_to'), 'https://cantinho.example/');
  assert.equal(storage.getItem('lc.session.v1'), null);
});

test('callback troca código uma vez e remove-o do histórico', async () => {
  const { api, storage, calls, replacements } = await client({
    href: 'https://cantinho.example/?code=one-time-code',
    verifier: { verifier: 'test-verifier', created: Date.now() },
    handler: url => response(url.includes('/token?') ? { ...validSession(), expires_in: 3600 } : url.endsWith('/user') ? { id: 'member-id' } : true),
  });
  assert.equal((await api.restoreSession()).id, 'member-id');
  const exchange = calls.find(call => call.url.includes('grant_type=pkce'));
  assert.deepEqual(JSON.parse(exchange.body), { auth_code: 'one-time-code', code_verifier: 'test-verifier' });
  assert.equal(storage.getItem('lc.pkce.v1'), null);
  assert.deepEqual(replacements, ['/']);
});

test('regresso sem código avisa uma vez e não abre o álbum', async () => {
  const { api, calls } = await client({ verifier: { verifier: 'pending', created: Date.now() } });
  await assert.rejects(api.restoreSession(), /não recebeu o código/);
  assert.equal(await api.restoreSession(), null);
  assert.equal(calls.length, 0);
});

test('regresso com código no fragmento valida a sessão e limpa o endereço', async () => {
  const { api, replacements } = await client({
    href: 'https://cantinho.example/#code=one-time-code',
    verifier: { verifier: 'test-verifier', created: Date.now() },
    handler: url => response(url.includes('/token?') ? validSession() : url.endsWith('/user') ? { id: 'member' } : true),
  });
  assert.equal((await api.restoreSession()).id, 'member');
  assert.deepEqual(replacements, ['/']);
});

test('callback expirado não pede tokens ao servidor', async () => {
  const { api, calls } = await client({ href: 'https://cantinho.example/?code=expired', verifier: { verifier: 'old', created: Date.now() - 700000 } });
  await assert.rejects(api.restoreSession(), /expirou/);
  assert.equal(calls.length, 0);
});

test('uma terceira conta é recusada pelo resultado do servidor e a sessão é removida', async () => {
  const { api, storage, calls } = await client({ stored: validSession(), handler: url => response(url.endsWith('/user') ? { id: 'outsider' } : url.includes('/rpc/') ? false : undefined, url.includes('/logout') ? 204 : 200) });
  await assert.rejects(api.restoreSession(), /não foi autorizada/);
  assert.equal(storage.getItem('lc.session.v1'), null);
  await assert.rejects(api.listMemories());
  assert.equal(calls.some(call => call.url.includes('/memories?')), false);
});

test('recusa identifica a conta usada sem permitir leitura nem guardar a sessão', async () => {
  const account = { email: 'teste@example.invalid', email_confirmed_at: '2026-01-01', app_metadata: { provider: 'google' }, identities: [{ provider: 'google', identity_data: { email: 'teste@example.invalid' } }] };
  const { api, calls, storage } = await client({ stored: validSession(), handler: url => response(url.endsWith('/user') ? account : false) });
  await assert.rejects(api.restoreSession(), /teste@example\.invalid.*convite/);
  assert.equal(storage.getItem('lc.session.v1'), null);
  assert.ok(!calls.some(call => call.url.includes('/storage/') || call.url.includes('/memories?')));
});

test('fotografias usam rota autenticada, JWT e cache no-store', async () => {
  const { api, calls } = await client({ stored: validSession(), handler: url => url.includes('/storage/') ? new Response('jpeg') : response(url.endsWith('/user') ? { id: 'member' } : true) });
  await api.restoreSession();
  await api.downloadPhoto('12345678-1234-1234-1234-123456789012/thumb.jpg');
  const call = calls.at(-1);
  assert.match(call.url, /\/storage\/v1\/object\/authenticated\/our-moments\//);
  assert.equal(call.headers.Authorization, 'Bearer user-access');
  assert.equal(call.cache, 'no-store');
  assert.equal(call.credentials, 'omit');
  await assert.rejects(api.downloadPhoto('../private.jpg'));
});

test('token expirado é renovado antes dos pedidos e usa a nova credencial', async () => {
  const { api, calls } = await client({ stored: validSession(1), handler: url => response(url.includes('/token?') ? { access_token: 'new-access', refresh_token: 'new-refresh', expires_in: 3600 } : url.endsWith('/user') ? { id: 'member' } : true) });
  await api.restoreSession();
  assert.match(calls[0].url, /grant_type=refresh_token/);
  assert.equal(calls.find(call => call.url.endsWith('/user')).headers.Authorization, 'Bearer new-access');
});

test('logout elimina a sessão mesmo se a rede falhar', async () => {
  const { api, storage } = await client({ stored: validSession(), handler: url => { if (url.includes('/logout')) throw new Error('offline'); return response(url.endsWith('/user') ? { id: 'member' } : true); } });
  await api.restoreSession();
  await api.signOut();
  assert.equal(storage.getItem('lc.session.v1'), null);
  await assert.rejects(api.downloadPhoto('12345678-1234-1234-1234-123456789012/photo.jpg'));
});

test('upload falhado limpa objectos órfãos privados', async () => {
  let count = 0;
  const { api, calls } = await client({ stored: validSession(), handler: (url, options) => {
    if (url.endsWith('/user')) return response({ id: 'member' });
    if (url.includes('/rpc/')) return response(true);
    if (url.includes('/storage/') && options.method === 'POST') return ++count === 1 ? response({}) : response({}, 500);
    if (url.includes('/memories?')) return response([]);
    return response({});
  } });
  await api.restoreSession();
  await assert.rejects(api.uploadMemory({ id: '12345678-1234-1234-1234-123456789012', title: 'Instante', photo: new Blob(['a']), thumb: new Blob(['b']), userId: 'member' }));
  const cleanup = calls.find(call => call.method === 'DELETE');
  assert.equal(JSON.parse(cleanup.body).prefixes.length, 1);
});

test('resposta perdida após gravar metadados não apaga uma memória concluída', async () => {
  const { api, calls } = await client({ stored: validSession(), handler: (url, options) => {
    if (url.endsWith('/user')) return response({ id: 'member' });
    if (url.includes('/rpc/')) return response(true);
    if (url.endsWith('/memories') && options.method === 'POST') throw new Error('response lost');
    if (url.includes('/memories?')) return response([{ id: 'saved' }]);
    return response({});
  } });
  await api.restoreSession();
  await api.uploadMemory({ id: '12345678-1234-1234-1234-123456789012', title: 'Instante', photo: new Blob(['a']), thumb: new Blob(['b']), userId: 'member' });
  assert.equal(calls.some(call => call.method === 'DELETE'), false);
});
