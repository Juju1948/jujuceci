import { recanto, uploadMedia, downloadMedia, removeMedia } from './supabase.js?v=jc1';
import { burst, hug } from './efeitos.js?v=jc1';

const $ = selector => document.querySelector(selector);
const nav = $('#recanto-nav');
const panel = $('#recanto-panel');
const flirt = $('#flirt-form');
const urls = new Set();
let session = null;
let recorder = null;

// Todo o texto das contas entra por textContent: nunca é interpretado como HTML.
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat().filter(child => child !== null && child !== undefined && child !== false));
  return node;
}

const day = value => new Date(value.length === 10 ? value + 'T12:00:00' : value).toLocaleDateString('pt-MZ', { day: 'numeric', month: 'long', year: 'numeric' });
const moment = value => new Date(value).toLocaleString('pt-MZ', { dateStyle: 'medium', timeStyle: 'short' });
const localDay = (date = new Date()) => new Date(date - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const who = item => item.meu ? 'Tu' : session.name;
const mega = bytes => Math.max(.1, bytes / 1048576).toLocaleString('pt-MZ', { maximumFractionDigits: 1 }) + ' MB';

function problem(error) {
  if (error.status === 404) return 'Este recanto ainda não está activo no Supabase.';
  if (error.status === 400) return 'Não foi aceite. Confirma o que escreveste.';
  return error.message || 'Não foi possível concluir. Tenta novamente.';
}

const humores = ['Radiante', 'Tranquilo', 'Com saudades', 'Cansado', 'Nublado'];

const tipos = {
  cantada: {
    nome: 'Cantadas', titulo: 'Cantadas à queima-roupa',
    intro: 'Curtas, atrevidas ou parvas. O campo para mandar está mesmo aqui em cima.',
    vazio: 'Ainda ninguém se atreveu. Manda a primeira.',
    item: item => el('article', { class: 'bubble' + (item.meu ? ' mine' : '') }, el('p', { text: item.texto }), foot(item)),
  },
  desejo: {
    nome: 'Bucket list', titulo: 'Nossa Bucket List',
    intro: 'Uma lista de coisas que queremos fazer juntos.',
    vazio: 'O que fazemos primeiro?',
    campos: [{ nome: 'titulo', label: 'Queremos…', max: 200, exemplo: 'Ver o nascer do sol na praia' }],
    botao: 'Juntar à lista',
    resumo: data => data.total ? `${data.feitos} de ${data.total} já feitas` : '',
    item: item => {
      const input = el('input', { type: 'checkbox' });
      input.checked = !!item.feito;
      const note = el('small', { text: item.feito ? 'Feito a ' + day(item.feito) : 'Ideia de ' + (item.meu ? 'ti' : session.name) });
      const card = el('article', { class: 'wish' + (item.feito ? ' done' : '') }, el('label', {}, input, el('span', { text: item.titulo })), note, remove(item));
      input.addEventListener('change', async () => {
        const on = input.checked;
        input.disabled = true;
        if (await run(() => recanto('alterar', null, { feito: on }, item.id))) {
          if (on) burst(input);
          refresh();
        } else { input.checked = !on; input.disabled = false; }
      });
      return card;
    },
  },
  meta: {
    nome: 'Metas', titulo: 'Metas conjuntas',
    intro: 'Objectivos que os dois querem alcançar. Mexam na barra à medida que avançam.',
    vazio: 'Escolham um objectivo para os dois.',
    campos: [
      { nome: 'titulo', label: 'A nossa meta', max: 200, exemplo: 'Juntar para a primeira viagem' },
      { nome: 'prazo', label: 'Até quando?', tipo: 'date', opcional: true },
    ],
    botao: 'Criar meta',
    item: item => {
      const value = item.dados.progresso || 0;
      const output = el('output', { text: value + '%' });
      const range = el('input', { type: 'range', min: 0, max: 100, step: 5, value, 'aria-label': 'Progresso: ' + item.titulo });
      range.style.setProperty('--p', value + '%');
      range.addEventListener('input', () => { output.textContent = range.value + '%'; range.style.setProperty('--p', range.value + '%'); });
      let saved = value;
      range.addEventListener('change', async () => {
        const next = Number(range.value);
        if (await run(() => recanto('alterar', null, { progresso: next }, item.id))) {
          saved = next;
          if (next === 100) { burst(range); say('Conseguiram!'); }
        } else { range.value = saved; range.dispatchEvent(new Event('input')); }
      });
      return el('article', { class: 'goal' }, el('h4', { text: item.titulo }),
        item.dados.prazo && el('small', { text: 'Até ' + day(item.dados.prazo) }),
        el('div', { class: 'goal-line' }, range, output), remove(item));
    },
  },
  surpresa: {
    nome: 'Surpresas', titulo: 'Surpresas com data marcada',
    intro: 'Escreve agora e escolhe o dia em que se abre. Até lá, nem o título aparece do outro lado.',
    vazio: 'Nenhuma surpresa à espera.',
    campos: [
      { nome: 'titulo', label: 'Título', max: 200, exemplo: 'Para abrires no teu dia', opcional: true },
      { nome: 'texto', label: 'Mensagem', tipo: 'textarea', max: 4000 },
      { nome: 'abre', label: 'Abre em', tipo: 'datetime-local' },
    ],
    prepara: values => {
      const date = new Date(values.abre);
      if (!(date > new Date())) throw new Error('Escolhe uma data no futuro.');
      return { ...values, abre: date.toISOString() };
    },
    botao: 'Fechar a surpresa',
    item: item => {
      if (item.fechado) {
        return el('article', { class: 'gift closed' }, gift(), el('h4', { text: 'Uma surpresa de ' + session.name }), el('p', { text: 'Abre a ' + moment(item.abre) }));
      }
      const waiting = new Date(item.abre) > new Date();
      const letter = el('div', { class: 'gift-letter' }, item.titulo && el('h4', { text: item.titulo }), el('p', { class: 'pre', text: item.texto }));
      const card = el('article', { class: 'gift' });
      if (item.novo) {
        const open = el('button', { class: 'button button-primary', type: 'button', text: 'Abrir a surpresa' });
        open.addEventListener('click', () => { burst(open); card.replaceChildren(letter, foot(item)); card.classList.add('opened'); });
        card.append(gift(), el('h4', { text: session.name + ' deixou-te isto' }), open);
      } else card.append(letter, el('small', { text: waiting ? 'Só tu vês. Abre a ' + moment(item.abre) : 'Abriu a ' + moment(item.abre) }), foot(item));
      return card;
    },
  },
  musica: {
    nome: 'Músicas', titulo: 'A nossa playlist',
    intro: 'As músicas que são nossas, e porquê.',
    vazio: 'Qual é a primeira música da lista?',
    campos: [
      { nome: 'titulo', label: 'Música e artista', max: 200 },
      { nome: 'texto', label: 'Porque é nossa', max: 300, opcional: true },
      { nome: 'link', label: 'Ligação do YouTube, Spotify…', tipo: 'url', max: 500, exemplo: 'https://', opcional: true },
    ],
    prepara: values => {
      if (values.link && !/^https:\/\/\S+$/.test(values.link)) throw new Error('A ligação tem de começar por https://');
      return values;
    },
    botao: 'Juntar à playlist',
    item: item => el('article', { class: 'track' }, el('span', { class: 'disc', 'aria-hidden': 'true' }),
      el('div', {}, el('h4', { text: item.titulo }), item.texto && el('p', { text: item.texto }), foot(item)),
      // O servidor só aceita https; confirmar outra vez antes de criar a ligação.
      /^https:\/\//.test(item.dados.link || '') && el('a', { class: 'button button-outline', href: item.dados.link, target: '_blank', rel: 'noopener noreferrer', text: 'Ouvir' })),
  },
  audio: {
    nome: 'Gravações', titulo: 'Canta para mim',
    intro: 'Grava uma música, um áudio de boa noite ou só a tua voz. Fica guardado para os dois.',
    vazio: 'Ainda não há gravações. Quem canta primeiro?',
    formulario: recorderForm,
    item: item => media(item, 'audio', 'Ouvir'),
  },
  video: {
    nome: 'Vídeos', titulo: 'Os nossos vídeos',
    intro: 'Privados como as fotografias. MP4, WebM ou MOV até 50 MB.',
    vazio: 'Ainda não há vídeos. Começa por «Um dia de sol».',
    formulario: () => fileForm('video', 'Escolhe um vídeo', 'video/mp4,video/webm,video/quicktime', 'Guardar vídeo'),
    item: item => media(item, 'video', 'Ver vídeo'),
  },
  quiz: {
    nome: 'Quiz', titulo: 'Quanto me conheces?',
    intro: 'Escreve perguntas sobre ti. A outra pessoa só tem uma tentativa em cada.',
    vazio: 'Escreve a primeira pergunta sobre ti.',
    formulario: quizForm,
    resumo: data => data.respondidas ? `Acertaste ${data.certas} de ${data.respondidas}` : '',
    item: quizItem,
  },
  diario: {
    nome: 'Diário', titulo: 'Diário dos dois',
    intro: 'O que aconteceu hoje, visto por cada um.',
    vazio: 'A primeira página está em branco.',
    campos: [
      { nome: 'dia', label: 'Dia', tipo: 'date', valor: () => localDay() },
      { nome: 'humor', label: 'Como foi?', tipo: 'select', opcoes: humores },
      { nome: 'texto', label: 'Querido diário…', tipo: 'textarea', max: 4000 },
    ],
    botao: 'Guardar no diário',
    item: item => el('article', { class: 'page' + (item.meu ? ' mine' : '') }, el('h4', { text: day(item.dados.dia) }), item.dados.humor && el('span', { class: 'mood', text: item.dados.humor }), el('p', { class: 'pre', text: item.texto }), foot(item)),
  },
};

function gift() { return el('span', { class: 'gift-box', 'aria-hidden': 'true' }, el('i')); }

function foot(item) {
  return el('div', { class: 'item-foot' }, el('small', { text: who(item) + ' · ' + moment(item.criado) }), item.novo && el('b', { class: 'new', text: 'novo' }), remove(item));
}

function remove(item) {
  if (!item.meu && !['desejo', 'meta', 'musica'].includes(session.tipo)) return null;
  return el('button', { type: 'button', class: 'remove', text: 'Apagar', 'aria-label': 'Apagar ' + (item.titulo || 'este registo'), onclick: async event => {
    if (!confirm('Apagar? Não dá para recuperar.')) return;
    const button = event.currentTarget;
    button.disabled = true;
    const result = await run(() => recanto('apagar', null, {}, item.id));
    if (!result) { button.disabled = false; return; }
    const cleaned = !result.ficheiro || (await removeMedia(result.ficheiro).catch(() => null))?.length;
    if (!session) return;
    await refresh();
    if (!cleaned) say('Saiu da lista, mas o ficheiro ficou no Storage privado.');
  } });
}

function say(message) { const status = $('#recanto-status'); if (status) status.textContent = message; }

async function run(task) {
  const state = session;
  try {
    const result = await task();
    if (state !== session) return null;
    if (result?.incompleto) { say('A segunda conta ainda não foi configurada.'); return null; }
    say('');
    return result || {};
  } catch (error) {
    if (state === session) say(error.status === undefined ? error.message : problem(error));
    return null;
  }
}

// Formulários ----------------------------------------------------------------
function field({ nome, label, tipo = 'text', max, exemplo, opcional, opcoes, valor }) {
  let input;
  if (tipo === 'textarea') input = el('textarea', { name: nome, rows: 4, maxlength: max, required: !opcional });
  else if (tipo === 'select') input = el('select', { name: nome }, opcoes.map(option => el('option', { text: option })));
  else input = el('input', { name: nome, type: tipo, maxlength: max, placeholder: exemplo, required: !opcional, value: valor?.() });
  return el('label', { class: 'field' + (tipo === 'textarea' ? ' wide' : '') }, el('span', { text: label + (opcional ? ' (opcional)' : '') }), input);
}

function submitting(form, action) {
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (form.inert) return;
    form.inert = true;
    const button = form.querySelector('[type=submit]');
    const ok = await run(action);
    form.inert = false;
    if (ok) { burst(button); refresh(true); }
  });
  return form;
}

function basicForm(tipo) {
  const def = tipos[tipo];
  const form = el('form', { class: 'recanto-form' }, def.campos.map(field), el('button', { class: 'button button-primary', type: 'submit', text: def.botao }));
  return submitting(form, () => {
    let values = Object.fromEntries([...new FormData(form)].map(([key, value]) => [key, value.trim()]));
    if (def.prepara) values = def.prepara(values);
    return recanto('criar', tipo, values);
  });
}

function fileForm(tipo, label, accept, action) {
  const input = el('input', { type: 'file', accept, required: true });
  const title = field({ nome: 'titulo', label: 'Título', max: 200 });
  const form = el('form', { class: 'recanto-form' }, el('label', { class: 'field' }, el('span', { text: label }), input), title, el('button', { class: 'button button-primary', type: 'submit', text: action }));
  input.addEventListener('change', () => {
    const text = title.querySelector('input');
    if (input.files[0] && !text.value) text.value = input.files[0].name.replace(/\.[^.]+$/, '').slice(0, 200);
  });
  return submitting(form, () => {
    const file = input.files[0];
    say(`A enviar ${mega(file.size)}. Mantém esta página aberta…`);
    return uploadMedia(tipo, file, title.querySelector('input').value.trim());
  });
}

function recorderForm() {
  const box = el('div', { class: 'recorder' });
  const clock = el('output', { text: '0:00' });
  const button = el('button', { type: 'button', class: 'record', 'aria-label': 'Começar a gravar' }, el('i'));
  const preview = el('div', { class: 'preview' });
  const hint = el('p', { text: 'Toca para gravar, até 5 minutos.' });
  let starting = false;
  button.addEventListener('click', async () => {
    if (recorder) { recorder.stop(); return; }
    if (starting) return;
    const state = session;
    if (!navigator.mediaDevices || !window.MediaRecorder) { say('Este navegador não consegue gravar. Podes enviar um ficheiro em baixo.'); return; }
    starting = true;
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch { say('Sem acesso ao microfone. Autoriza-o no navegador e tenta de novo.'); starting = false; return; }
    starting = false;
    const release = () => stream.getTracks().forEach(track => track.stop());
    if (state !== session || !box.isConnected) { release(); return; }
    say('');
    preview.replaceChildren();
    const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'].find(kind => MediaRecorder.isTypeSupported(kind));
    const current = new MediaRecorder(stream, type ? { mimeType: type } : {});
    recorder = current;
    const chunks = [];
    const start = Date.now();
    const timer = setInterval(() => {
      const seconds = Math.floor((Date.now() - start) / 1000);
      clock.textContent = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
      if (seconds >= 300 && current.state === 'recording') current.stop();
    }, 250);
    current.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
    current.onstop = () => {
      clearInterval(timer);
      release();
      if (recorder === current) recorder = null;
      box.classList.remove('live');
      button.setAttribute('aria-label', 'Gravar outra vez');
      if (state !== session || !box.isConnected) return;
      hint.textContent = 'Ouve antes de guardar, ou toca para gravar outra vez.';
      const blob = new Blob(chunks, { type: current.mimeType });
      if (!blob.size) { say('A gravação ficou vazia. Tenta outra vez.'); return; }
      const title = field({ nome: 'titulo', label: 'Que nome lhe damos?', max: 200 });
      const form = el('form', { class: 'recanto-form' }, el('audio', { controls: true, src: track(blob) }), title, el('button', { class: 'button button-primary', type: 'submit', text: 'Guardar gravação' }));
      preview.replaceChildren(submitting(form, () => { say('A guardar a gravação…'); return uploadMedia('audio', blob, title.querySelector('input').value.trim()); }));
    };
    current.start();
    box.classList.add('live');
    button.setAttribute('aria-label', 'Parar a gravação');
    hint.textContent = 'A gravar. Toca para parar.';
  });
  box.append(button, el('div', {}, clock, hint));
  const other = el('details', { class: 'other-file' }, el('summary', { text: 'Já tenho um ficheiro de áudio' }), fileForm('audio', 'Escolhe o áudio', 'audio/mpeg,audio/mp4,audio/x-m4a,audio/ogg,audio/webm', 'Guardar áudio'));
  return el('div', {}, box, preview, other);
}

function quizForm() {
  const options = [0, 1, 2, 3].map(index => el('div', { class: 'quiz-option' },
    el('input', { type: 'radio', name: 'certa', value: index, required: true, 'aria-label': `A opção ${index + 1} é a certa` }),
    el('input', { type: 'text', maxlength: 120, required: index < 2, placeholder: 'Opção ' + (index + 1) + (index > 1 ? ' (opcional)' : ''), 'aria-label': 'Opção ' + (index + 1) })));
  const question = field({ nome: 'titulo', label: 'Pergunta', max: 200, exemplo: 'Qual é a minha comida preferida?' });
  question.classList.add('wide');
  const form = el('form', { class: 'recanto-form' }, question, el('fieldset', { class: 'wide' }, el('legend', { text: 'Respostas (marca a certa)' }), options), el('button', { class: 'button button-primary', type: 'submit', text: 'Guardar pergunta' }));
  return submitting(form, () => {
    const filled = options.map(row => ({ text: row.lastChild.value.trim(), right: row.firstChild.checked })).filter(option => option.text);
    const certa = filled.findIndex(option => option.right);
    if (filled.length < 2) throw new Error('Escreve pelo menos duas respostas.');
    if (certa < 0) throw new Error('A resposta marcada como certa está vazia.');
    return recanto('criar', 'quiz', { titulo: question.querySelector('input').value.trim(), opcoes: filled.map(option => option.text), certa });
  });
}

function quizItem(item) {
  const { opcoes, certa, resposta } = item.dados;
  const answered = resposta !== undefined;
  const card = el('article', { class: 'quiz' }, el('h4', { text: item.titulo }));
  const list = el('div', { class: 'answers' }, opcoes.map((text, index) => {
    const state = certa === index ? ' right' : answered && resposta === index ? ' wrong' : '';
    return el('button', { type: 'button', class: 'answer' + state, disabled: item.meu || answered, onclick: async event => {
      const button = event.currentTarget;
      list.inert = true;
      const result = await run(() => recanto('responder', null, { resposta: index }, item.id));
      if (!result) { list.inert = false; return; }
      if (result.certa === index) burst(button);
      await refresh();
      say(result.certa === index ? 'Certo! Conheces mesmo.' : 'Errado. Dá para conversar sobre isso.');
    } }, el('span', { text }), certa === index && el('em', { text: 'certa' }), answered && resposta === index && el('em', { text: item.meu ? 'escolha de ' + session.name : 'a tua escolha' }));
  }));
  card.append(list, foot(item));
  return card;
}

// Áudio e vídeo --------------------------------------------------------------
function track(blob) { const url = URL.createObjectURL(blob); urls.add(url); return url; }

function media(item, kind, action) {
  const stage = el('div', { class: 'stage' });
  const button = el('button', { type: 'button', class: 'button button-primary', text: `${action} (${mega(item.dados.tamanho)})` });
  button.addEventListener('click', async () => {
    const state = session;
    button.disabled = true;
    button.textContent = 'A carregar…';
    try {
      const blob = await downloadMedia(item.dados.ficheiro);
      if (state !== session || !stage.isConnected) return;
      const player = el(kind, { controls: true, playsinline: true, src: track(blob) });
      player.addEventListener('error', () => say('Este navegador não reproduz este formato.'));
      stage.replaceChildren(player);
      player.play().catch(() => {});
    } catch (error) {
      if (state !== session) return;
      say(problem(error));
      button.disabled = false;
      button.textContent = 'Tentar novamente';
    }
  });
  stage.append(button);
  return el('article', { class: 'media ' + kind }, el('h4', { text: item.titulo }), stage, foot(item));
}

// Navegação e lista ----------------------------------------------------------
function release() {
  if (recorder?.state === 'recording') recorder.stop();
  recorder = null;
  urls.forEach(url => URL.revokeObjectURL(url));
  urls.clear();
}

function open(tipo) {
  release();
  const def = tipos[tipo];
  session.tipo = tipo;
  nav.querySelectorAll('button').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.tipo === tipo)));
  const form = def.formulario ? def.formulario() : def.campos ? basicForm(tipo) : null;
  panel.dataset.tipo = tipo;
  panel.replaceChildren(...[
    el('div', { class: 'panel-head' }, el('h3', { text: def.titulo }), el('span', { id: 'recanto-score' })),
    el('p', { class: 'panel-intro', text: def.intro }), form,
    el('p', { id: 'recanto-status', class: 'status', role: 'status' }),
    el('div', { id: 'recanto-list', class: 'recanto-list' }),
    el('button', { id: 'recanto-more', type: 'button', class: 'button button-outline', hidden: true, text: 'Ver mais', onclick: () => load(true) }),
  ].filter(Boolean));
  load();
}

// Recarrega; com o formulário limpo depois de guardar.
function refresh(clean = false) {
  if (clean) { open(session.tipo); return; }
  return load();
}

async function load(more = false) {
  const state = session;
  const tipo = state.tipo;
  const sequence = ++state.sequence;
  const button = $('#recanto-more');
  button.disabled = true;
  const data = await run(() => recanto('listar', tipo, more ? { antes: state.cursor } : {}));
  if (state !== session || sequence !== state.sequence) return;
  button.disabled = false;
  if (!data?.itens) return;
  state.name = data.nome;
  const def = tipos[tipo];
  const list = $('#recanto-list');
  const nodes = data.itens.map(def.item);
  if (more) list.append(...nodes);
  else list.replaceChildren(...(nodes.length ? nodes : [el('p', { class: 'nothing', text: def.vazio })]));
  $('#recanto-score').textContent = def.resumo?.(data) || '';
  if (data.itens.length) state.cursor = data.itens.at(-1).criado;
  button.hidden = data.itens.length < 40;
  mark(tipo, 0);
}

function mark(tipo, count) {
  const badge = nav.querySelector(`[data-tipo="${tipo}"] b`);
  if (badge) { badge.textContent = count; badge.hidden = !count; }
}

async function check() {
  const state = session;
  if (!state || document.hidden || state.checking) return;
  state.checking = true;
  try {
    const data = await recanto('resumo');
    if (state !== session || !data.novos) return;
    state.name = data.nome;
    $('#quick-status').textContent = '';
    for (const tipo of Object.keys(tipos)) mark(tipo, data.novos[tipo] || 0);
    if (data.novos.abraco) {
      const { abracos, nome } = await recanto('receber');
      if (state === session && abracos) hug(abracos === 1 ? `Chegou um abraço de ${nome}` : `Chegaram ${abracos} abraços de ${nome}`);
    }
  } catch (error) {
    if (state !== session) return;
    if (error.status === 404) { clearInterval(state.timer); $('#quick-status').textContent = problem(error); }
  } finally { state.checking = false; }
}

for (const [tipo, def] of Object.entries(tipos)) {
  nav.append(el('button', { type: 'button', 'data-tipo': tipo, 'aria-pressed': 'false', onclick: event => {
    if (!session) return;
    open(tipo);
    event.currentTarget.scrollIntoView({ block: 'nearest', inline: 'center' });
  } }, el('span', { text: def.nome }), el('b', { hidden: true, 'aria-label': 'novos' })));
}

$('#hug-button').addEventListener('click', async event => {
  const state = session;
  const button = event.currentTarget;
  if (!state) return;
  button.disabled = true;
  try {
    const data = await recanto('criar', 'abraco');
    if (state !== session) return;
    if (data.incompleto) { $('#quick-status').textContent = 'A segunda conta ainda não foi configurada.'; return; }
    $('#quick-status').textContent = '';
    hug(`O teu abraço vai a caminho de ${data.nome}`);
  } catch (error) { if (state === session) $('#quick-status').textContent = problem(error); }
  finally { button.disabled = false; }
});

flirt.addEventListener('submit', async event => {
  event.preventDefault();
  const state = session;
  const input = flirt.elements.texto;
  const button = flirt.querySelector('button');
  const texto = input.value.trim();
  if (!state || !texto || button.disabled) return;
  button.disabled = true;
  try {
    const data = await recanto('criar', 'cantada', { texto });
    if (state !== session) return;
    if (data.incompleto) { $('#quick-status').textContent = 'A segunda conta ainda não foi configurada.'; return; }
    flirt.reset();
    count();
    $('#quick-status').textContent = `Cantada enviada para ${data.nome}.`;
    burst(button);
    if (state.tipo === 'cantada') load();
  } catch (error) { if (state === session) $('#quick-status').textContent = problem(error); }
  finally { button.disabled = false; }
});
function count() { $('#flirt-count').textContent = 160 - flirt.elements.texto.value.length; }
flirt.elements.texto.addEventListener('input', count);

export function startRecantos(toast) {
  session = { toast, name: 'a outra pessoa', sequence: 0, timer: setInterval(check, 45000) };
  document.addEventListener('visibilitychange', check);
  // Primeiro o resumo, para os avisos de novidades não se perderem ao abrir a lista.
  const state = session;
  check().then(() => { if (state === session) open('cantada'); });
}

export function stopRecantos() {
  clearInterval(session?.timer);
  session = null;
  document.removeEventListener('visibilitychange', check);
  release();
  panel.replaceChildren();
  nav.querySelectorAll('b').forEach(badge => { badge.hidden = true; });
  flirt.reset();
  count();
  $('#quick-status').textContent = '';
}
