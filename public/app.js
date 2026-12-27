import { openPreviews, clearPreviews, previewPath } from './previews.js?v=jc1';
let previews;
import { configured, googleEnabled, signIn, restoreSession, signOut, listMemories, listDirectPhotos, downloadPhoto, savePreview, uploadMemory, deleteMemory } from './supabase.js?v=jc1';

import { startMail, stopMail } from './mail.js?v=jc1';
import { startRecantos, stopRecantos } from './recantos.js?v=jc1';
import { burst } from './efeitos.js?v=jc1';
const $ = (selector) => document.querySelector(selector);
let user = null;
let generation = 0;
let offset = 0;
let loading = false;
let toastTimer;
let photoRequest = 0;
const objectUrls = new Set();
const messages = [
  'O dia fica um bocadinho mais bonito quando falamos.',
  'Gosto desse teu jeito de me fazer sorrir sem sequer tentar.',
  'Entre um “olá” e um “fica mais um bocadinho”, gosto de nós.',
  'Se a companhia for a tua, até não fazer nada é um bom plano.',
  'Há sorrisos que ficam. O teu é um deles.',
  'Só passei para dizer: é bom ter-te por perto.',
];
let surpriseIndex = Math.floor(Math.random() * messages.length);

function toast(message) {
  $('#toast').textContent = message;
  $('#toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 5000);
}

function openLogin(message = '') {
  $('#login-status').textContent = message || (configured ? '' : 'O acesso privado ainda está a ser preparado. Volta em breve.');
  $('#google-login').disabled = !configured;
  if (!$('#login-dialog').open) $('#login-dialog').showModal();
}

document.querySelectorAll('[data-login]').forEach(button => button.addEventListener('click', () => {
  if (user) { $('#nosso').scrollIntoView({ behavior: 'smooth' }); return; }
  openLogin();
}));

document.querySelectorAll('dialog').forEach(dialog => {
  dialog.querySelector('.close-dialog')?.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
  });
});

function surprise() { $('#surprise-message').textContent = messages[surpriseIndex++ % messages.length]; }
$('#surprise-button').addEventListener('click', () => { surprise(); $('#surprise-dialog').showModal(); });
$('#another-surprise').addEventListener('click', event => { surprise(); burst(event.currentTarget); });

let paused = false;
try { paused = localStorage.getItem('lc.motion') === 'paused'; } catch { /* preferência opcional */ }
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
function updateMotion() {
  document.documentElement.classList.toggle('motion-paused', paused);
  $('#motion-toggle').textContent = reducedMotion.matches ? 'Movimento reduzido' : paused ? 'Activar animações' : 'Pausar animações';
  $('#motion-toggle').setAttribute('aria-pressed', String(paused || reducedMotion.matches));
  $('#motion-toggle').disabled = reducedMotion.matches;
}
updateMotion();
reducedMotion.addEventListener('change', updateMotion);
$('#motion-toggle').addEventListener('click', () => {
  paused = !paused;
  try { localStorage.setItem('lc.motion', paused ? 'paused' : 'active'); } catch { /* preferência opcional */ }
  updateMotion();
});
document.addEventListener('visibilitychange', () => document.documentElement.classList.toggle('page-hidden', document.hidden));

$('#google-login').addEventListener('click', async () => {
  $('#google-login').disabled = true;
  $('#login-status').textContent = 'A abrir a porta…';
  try {
    if (!await googleEnabled()) {
      $('#login-status').textContent = 'A entrada com Google ainda não está activa. Volta em breve.';
      $('#google-login').disabled = false;
      return;
    }
    await signIn();
  }
  catch (error) { $('#login-status').textContent = error.message; $('#google-login').disabled = !configured; }
});

function trackedUrl(blob) { const url = URL.createObjectURL(blob); objectUrls.add(url); return url; }
function revokeUrl(url) { if (url) { URL.revokeObjectURL(url); objectUrls.delete(url); } }

const slides = new Map();
const originals = new Map();
const downloads = new Map();
function fullSize(path) {
  if (!downloads.has(path)) {
    const task = downloadPhoto(path).finally(() => {
      if (downloads.get(path) === task) downloads.delete(path);
    });
    downloads.set(path, task);
  }
  return downloads.get(path);
}

function original(path) {
  if (!originals.has(path)) {
    const current = generation;
    originals.set(path, fullSize(path).then(blob => {
      if (current !== generation || !user) throw new Error();
      return trackedUrl(blob);
    }).catch(error => {
      if (current === generation) originals.delete(path);
      throw error;
    }));
  }
  return originals.get(path);
}

const pending = new Set();
let working = 0;
function pump() {
  while (working < 3 && pending.size) {
    const button = pending.values().next().value;
    pending.delete(button);
    thumbnails.unobserve(button);
    working++;
    loadThumbnail(button).finally(() => { working--; pump(); });
  }
}
const thumbnails = new IntersectionObserver(entries => {
  for (const entry of entries) {
    if (entry.isIntersecting && slides.has(entry.target)) pending.add(entry.target);
    else pending.delete(entry.target);
  }
  pump();
}, { rootMargin: '280px' });

async function thumbnail(memory, current) {
  const cache = previews;
  const path = await previewPath(memory);
  const hit = await cache?.get(path);
  if (hit) return hit;
  if (current !== generation) return;
  let blob;
  try {
    blob = await downloadPhoto(path);
  } catch (error) {
    if (![400,404].includes(error.status) || current !== generation) throw error;
    const source = await fullSize(memory.photo_path);
    if (current !== generation) return;
    const bitmap = await createImageBitmap(source, { imageOrientation: 'from-image' });
    try {
      if (source.type === 'image/jpeg' && Math.max(bitmap.width, bitmap.height) <= 960) {
        blob = source;
      } else {
        blob = await jpegVersion(bitmap, 960, .88);
      }
    } finally { bitmap.close(); }
    // Outra sess?o pode ter criado esta vers?o entretanto. Nunca substituir.
    if (current === generation && !memory.thumb_path) savePreview(path, blob).catch(() => {});
  }
  if (current === generation) cache?.put(path, blob);
  return blob;
}

async function loadThumbnail(button) {
  const current = generation;
  try {
    const source = await thumbnail(slides.get(button), current);
    if (!user || current !== generation || !button.isConnected) return;
    const image = button.querySelector('img');
    image.onload = () => image.classList.add('ready');
    image.onerror = () => {
      button.dataset.error = 'true';
      button.setAttribute('aria-label', 'Tentar novamente');
      revokeUrl(image.getAttribute('src'));
    };
    image.src = trackedUrl(source);
    button.removeAttribute('data-error');
    button.setAttribute('aria-label', `Abrir fotografia: ${image.alt}`);
  } catch (error) {
    if (user && current === generation && button.isConnected) {
      button.dataset.error = 'true';
      button.setAttribute('aria-label', 'Não foi possível carregar a fotografia. Tentar novamente.');
    }
  }
}

function showPublicAlbum() {
  stopMail();
  stopRecantos();
  $('#nosso').hidden = true;
  $('#delete-photo').hidden = true;
  document.querySelectorAll('[data-member]').forEach(el => { el.hidden = true; });
  previews = null;
  pending.clear();
  downloads.clear();
  slides.clear();
  originals.clear();
  activeSlide = null;
  $('#direct-grid').replaceChildren();
  $('#direct-files').hidden = true;
  $('#direct-status').textContent = '';
  $('#direct-more').hidden = true;
  $('#entry-result').hidden = true;
  $('#entry-result').textContent = '';
  user = null;
  generation++;
  photoRequest++;
  offset = 0;
  loading = false;
  thumbnails.disconnect();
  $('#public-album').hidden = false;
  $('#private-album').hidden = true;
  $('#add-memory').hidden = true;
  $('#album-label').hidden = false;
  $('#logout-button').hidden = true;
  document.querySelectorAll('.header-login').forEach(button => { button.hidden = false; });
  $('#welcome-label').textContent = '';
  $('#memory-grid').replaceChildren();
  $('#album-status').textContent = '';
  $('#full-photo').removeAttribute('src');
  $('#full-photo').alt = '';
  $('#photo-caption').textContent = '';
  $('#upload-form').reset();
  $('#file-label').textContent = 'Escolhe uma fotografia';
  $('#upload-status').textContent = '';
  $('#upload-submit').disabled = false;
  $('#upload-submit').textContent = 'Guardar no nosso álbum';
  $('#upload-form').inert = false;
  for (const url of objectUrls) URL.revokeObjectURL(url);
  objectUrls.clear();
  for (const selector of ['#photo-dialog', '#upload-dialog']) if ($(selector).open) $(selector).close();
}
window.addEventListener('session-expired', () => { clearPreviews(); showPublicAlbum(); });

$('#logout-button').addEventListener('click', async () => {
  await signOut();
  toast('O nosso cantinho ficou guardado. Até já.');
});

function renderMemory(memory) {
  const figure = document.createElement('figure');
  figure.className = 'memory-card';
  const button = document.createElement('button');
  button.className = 'memory-photo-button';
  slides.set(button, memory);
  if (memory.thumb_path) button.dataset.thumb = memory.thumb_path;
  button.dataset.path = memory.photo_path;
  button.setAttribute('aria-label', `Abrir fotografia: ${memory.title}`);
  const img = document.createElement('img');
  img.alt = memory.title;
  img.decoding = 'async';
  button.append(img);
  button.addEventListener('click', async () => {
    if (button.hasAttribute('data-error')) { await loadThumbnail(button); return; }
    openPhoto(button);
  });
  if (!memory.thumb_path) {
    $('#direct-grid').append(button);
    thumbnails.observe(button);
    return;
  }
  const caption = document.createElement('figcaption');
  const title = document.createElement('h3');
  title.textContent = memory.title;
  caption.append(title);
  if (memory.taken_on) {
    const time = document.createElement('time');
    time.dateTime = memory.taken_on;
    time.textContent = new Intl.DateTimeFormat('pt-MZ', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(`${memory.taken_on}T12:00:00`));
    caption.append(time);
  }
  figure.append(button, caption);
  $('#memory-grid').append(figure);
  thumbnails.observe(button);
}

async function loadAlbum(reset = false) {
  if (!user || loading) return;
  loading = true;
  const current = generation;
  $('#album-status').textContent = 'A abrir as nossas memórias…';
  $('#load-more').disabled = true;
  if (reset) {
    offset = 0;
    for (const button of document.querySelectorAll('#memory-grid button')) {
      pending.delete(button);
      thumbnails.unobserve(button);
      slides.delete(button);
      revokeUrl(button.querySelector('img').getAttribute('src'));
    }
    $('#memory-grid').replaceChildren();
  }
  try {
    const memories = await listMemories(offset);
    if (current !== generation || !user) return;
    memories.forEach(renderMemory);
    offset += memories.length;
    $('#empty-album').hidden = offset !== 0 || !$('#direct-files').hidden;
    $('#load-more').hidden = memories.length < 12;
    $('#album-status').textContent = '';
  } catch (error) {
    if (current === generation && user) {
      $('#album-status').textContent = error.message;
      $('#load-more').hidden = false;
      $('#load-more').textContent = 'Tentar novamente';
    }
  } finally {
    if (current === generation) { loading = false; $('#load-more').disabled = false; }
  }
}
$('#load-more').addEventListener('click', () => { $('#load-more').textContent = 'Ver mais momentos'; loadAlbum(); });

async function loadDirect(start = 0) {
  const current = generation;
  const more = $('#direct-more');
  more.disabled = true;
  try {
    const { files, next } = await listDirectPhotos(start);
    if (!user || generation !== current) return;
    for (const file of files) {
      renderMemory({ photo_path: file.photo_path, version: file.version, title: 'Fotografia do álbum' });
    }
    const count = $('#direct-grid').childElementCount;
    $('#direct-files').hidden = !count && next === null;
    if (count) $('#empty-album').hidden = true;
    $('#direct-status').textContent = '';
    more.hidden = next === null;
    more.textContent = 'Ver mais fotografias';
    more.onclick = () => loadDirect(next);
  } catch {
    if (!user || generation !== current) return;
    $('#direct-files').hidden = false;
    $('#direct-status').textContent = 'Não foi possível abrir as fotografias.';
    more.hidden = false;
    more.textContent = 'Tentar novamente';
    more.onclick = () => loadDirect(start);
  } finally { if (generation === current) more.disabled = false; }
}

let activeSlide = null;
const viewer = $('#photo-dialog');
function moveSlide(step) {
  const buttons = [...document.querySelectorAll('#private-album .memory-photo-button')];
  if (buttons.length && viewer.open) openPhoto(buttons[(buttons.indexOf(activeSlide) + step + buttons.length) % buttons.length]);
}
$('#previous-photo').onclick = () => moveSlide(-1);
$('#next-photo').onclick = () => moveSlide(1);
viewer.addEventListener('keydown', event => {
  if (event.key === 'ArrowLeft') moveSlide(-1);
  if (event.key === 'ArrowRight') moveSlide(1);
});
let touchStart;
viewer.addEventListener('touchstart', e => { touchStart = e.touches[0]; }, { passive: true });
viewer.addEventListener('touchend', e => {
  if (!touchStart) return;
  const dx = e.changedTouches[0].clientX - touchStart.clientX;
  const dy = e.changedTouches[0].clientY - touchStart.clientY;
  if (Math.abs(dx) > Math.max(55, Math.abs(dy))) moveSlide(dx < 0 ? 1 : -1);
  touchStart = null;
});

async function openPhoto(button) {
  const memory = slides.get(button);
  if (!user || !memory) return;
  activeSlide = button;
  const request = ++photoRequest;
  const image = $('#full-photo');
  image.removeAttribute('src');
  image.alt = memory.title;
  const buttons = [...document.querySelectorAll('#private-album .memory-photo-button')];
  for (const control of viewer.querySelectorAll('.slide-control')) control.hidden = buttons.length < 2;
  $('#photo-caption').textContent = (memory.thumb_path ? memory.title + ' · ' : '') + (buttons.indexOf(button) + 1) + ' / ' + buttons.length;
  // Só as memórias com registo se apagam aqui; as do painel gerem-se no Supabase.
  $('#delete-photo').hidden = !memory.thumb_path;
  $('#photo-status').textContent = 'A abrir a fotografia…';
  if (!viewer.open) viewer.showModal();
  try {
    const src = await original(memory.photo_path);
    if (request !== photoRequest || !user || !viewer.open) return;
    image.src = src;
    $('#photo-status').textContent = '';
  } catch (error) { if (request === photoRequest) $('#photo-status').textContent = error.message; }
}
viewer.addEventListener('close', () => {
  photoRequest++;
  activeSlide = null;
  $('#full-photo').removeAttribute('src');
});

$('#delete-photo').addEventListener('click', async () => {
  const button = activeSlide;
  const memory = slides.get(button);
  if (!user || !memory?.id || !confirm('Apagar «' + memory.title + '» e a sua fotografia? Não dá para recuperar.')) return;
  const current = generation;
  $('#delete-photo').disabled = true;
  try {
    const clean = await deleteMemory(memory);
    if (current !== generation) return;
    originals.delete(memory.photo_path);
    viewer.close();
    toast(clean ? 'A memória e a fotografia foram apagadas.' : 'A memória saiu do álbum, mas o ficheiro ficou no Storage privado.');
    await loadAlbum(true);
  } catch (error) {
    if (current === generation) $('#photo-status').textContent = error.status === 403 ? 'Apagar ainda não está activo no Supabase.' : error.message;
  } finally { $('#delete-photo').disabled = false; }
});

function openUpload() {
  if (!user) { openLogin(); return; }
  $('#upload-status').textContent = '';
  $('#upload-dialog').showModal();
}
$('#add-memory').addEventListener('click', openUpload);
$('#first-memory').addEventListener('click', openUpload);
$('#memory-file').addEventListener('change', () => {
  const file = $('#memory-file').files[0];
  $('#file-label').textContent = file ? file.name : 'Escolhe uma fotografia';
});

async function jpegVersion(source, maxSide, quality) {
  const scale = Math.min(1, maxSide / Math.max(source.width, source.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(source.width * scale));
  canvas.height = Math.max(1, Math.round(source.height * scale));
  const context = canvas.getContext('2d');
  context.fillStyle = '#f8f4ed';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  // Re-encodar remove EXIF (incluindo localização), além de reduzir o ficheiro.
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Não foi possível preparar esta fotografia.')), 'image/jpeg', quality));
}

let uploading = false;
$('#upload-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (!user || uploading) return;
  const current = generation;
  const currentUser = user;
  const file = $('#memory-file').files[0];
  const title = $('#memory-title').value.trim();
  const takenOn = $('#memory-date').value;
  if (!file || !title) { $('#upload-status').textContent = 'Escolhe uma fotografia e escreve uma pequena legenda.'; return; }
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 25 * 1024 * 1024) { $('#upload-status').textContent = 'Escolhe uma imagem JPG, PNG ou WebP com até 25 MB.'; return; }
  uploading = true;
  $('#upload-submit').disabled = true;
  $('#upload-submit').textContent = 'A preparar o instante…';
  $('#upload-form').inert = true;
  let bitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    if (bitmap.width * bitmap.height > 50000000) throw new Error('Esta imagem é muito grande. Escolhe uma versão com menos de 50 megapíxeis.');
    const photo = await jpegVersion(bitmap, 1600, .8);
    const thumb = await jpegVersion(bitmap, 480, .72);
    if (current !== generation || !user) return;
    $('#upload-submit').textContent = 'A guardar com carinho…';
    await uploadMemory({ id: crypto.randomUUID(), title, takenOn, photo, thumb, userId: currentUser.id });
    if (current !== generation || !user) return;
    $('#upload-dialog').close();
    $('#upload-form').reset();
    $('#file-label').textContent = 'Escolhe uma fotografia';
    toast('Mais um instante guardado no nosso cantinho.');
    await loadAlbum(true);
  } catch (error) {
    if (current === generation && user) $('#upload-status').textContent = error.message || 'Não foi possível guardar. Tenta outra fotografia.';
  } finally {
    bitmap?.close();
    uploading = false;
    if (current === generation) {
      $('#upload-submit').disabled = false;
      $('#upload-submit').textContent = 'Guardar no nosso álbum';
      $('#upload-form').inert = false;
    }
  }
});

// Impedir que o histórico restaure imagens privadas de uma sessão encerrada.
window.addEventListener('pagehide', () => {
  showPublicAlbum();
});
window.addEventListener('pageshow', event => { if (event.persisted) window.location.reload(); });

async function initialize() {
  try {
    const returning = /[?#&](code|error|error_code|access_token)=/.test(location.href);
    if (returning) {
      openLogin('A confirmar a tua entrada…');
      $('#google-login').disabled = true;
    }
    const member = await restoreSession();
    if (!member) { clearPreviews(); return; }
    if ($('#login-dialog').open) $('#login-dialog').close();
    user = member;
    generation++;
    previews = openPreviews(member.id);
    $('#nosso').hidden = false;
    document.querySelectorAll('[data-member]').forEach(el => { el.hidden = false; });
    startMail(toast);
    startRecantos(toast);
    $('#public-album').hidden = true;
    $('#private-album').hidden = false;
    $('#add-memory').hidden = false;
    $('#album-label').hidden = true;
    $('#logout-button').hidden = false;
    document.querySelectorAll('.header-login').forEach(button => { button.hidden = true; });
    const firstName = member.user_metadata?.given_name || member.user_metadata?.full_name?.split(' ')[0] || 'tu';
    $('#welcome-label').textContent = `Olá, ${firstName}.`;
    if (returning) history.replaceState(null, '', location.pathname + '#nosso');
    $('#nosso').scrollIntoView({ behavior: 'instant' });
    await Promise.all([loadAlbum(), loadDirect()]);
  } catch (error) {
    showPublicAlbum();
    $('#entry-result').textContent = 'Não foi possível abrir o álbum. Escolhe «O nosso lugar» para tentar novamente.';
    $('#entry-result').hidden = false;
    openLogin(error.message);
  }
}
initialize();
