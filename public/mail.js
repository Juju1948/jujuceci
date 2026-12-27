import { correio } from './supabase.js?v=jc1';

const $ = selector => document.querySelector(selector);
const box = $('#letters');
const form = $('#compose');
const input = form.querySelector('textarea');
const send = form.querySelector('button');
const status = $('#mail-status');
const title = document.title;
let session;

function badge(count) {
  document.title = count ? '(' + count + ') ' + title : title;
  document.querySelectorAll('.unread').forEach(el => {
    el.textContent = count;
    el.hidden = !count;
  });
}

function problem(error) {
  return error.status === 404 ? 'As mensagens ainda não estão activas.' : 'Não foi possível ligar às mensagens. Tenta novamente.';
}

async function check() {
  const state = session;
  if (!state || document.hidden || state.checking) return;
  state.checking = true;
  try {
    const data = await correio('estado');
    if (state !== session) return;
    if (data.incompleto) {
      status.textContent = 'A segunda conta ainda não foi configurada.';
      send.disabled = true;
      return;
    }
    if (!data.nome) return;
    state.name = data.nome;
    $('#recipient').textContent = 'para ' + data.nome;
    send.disabled = state.sending;
    if (state.failed) status.textContent = '';
    state.failed = false;
    if (data.novas > state.count) {
      if (box.open) {
        $('#letters-status').textContent = 'Chegou uma mensagem. Abre novamente a conversa para a ler.';
      } else state.toast('Tens ' + (data.novas === 1 ? 'uma mensagem nova' : data.novas + ' mensagens novas') + ' de ' + data.nome + '.');
    }
    state.count = data.novas;
    badge(state.count);
  } catch (error) {
    if (session !== state) return;
    state.failed = true;
    status.textContent = problem(error);
    if (error.status === 404) clearInterval(state.timer);
  } finally { state.checking = false; }
}

// O servidor volta a confirmar os 15 minutos; aqui só se mostra o tempo que resta.
function allowEdit(article, body, note, state) {
  const end = Date.now() + note.segundos * 1000;
  const open = document.createElement('button');
  open.className = 'text-button';
  const tick = () => {
    const left = Math.ceil((end - Date.now()) / 60000);
    if (state !== session || !article.isConnected || left <= 0) { clearInterval(timer); open.remove(); return; }
    open.textContent = 'Editar (' + left + ' min)';
  };
  const timer = setInterval(tick, 5000);
  open.textContent = 'Editar (' + Math.ceil(note.segundos / 60) + ' min)';
  open.onclick = () => {
    const editor = document.createElement('form');
    editor.className = 'edit-note';
    const area = document.createElement('textarea');
    area.maxLength = 4000;
    area.required = true;
    area.rows = 4;
    area.value = body.textContent;
    area.setAttribute('aria-label', 'Editar o bilhete');
    const save = document.createElement('button');
    save.textContent = 'Guardar alteração';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = 'Cancelar';
    const hint = document.createElement('small');
    hint.setAttribute('role', 'status');
    save.className = cancel.className = 'text-button';
    const close = () => { editor.remove(); body.hidden = open.hidden = false; };
    cancel.onclick = close;
    editor.onsubmit = async event => {
      event.preventDefault();
      const texto = area.value.trim();
      if (!texto) return;
      save.disabled = true;
      try {
        await correio('editar', { texto, numero: note.id });
        if (state !== session) return;
        body.textContent = texto;
        close();
        state.toast('Bilhete alterado.');
      } catch (error) {
        save.disabled = false;
        hint.textContent = error.status === 400 ? 'Já passaram os 15 minutos. Este bilhete fica como está.' : 'Não foi possível guardar. Tenta novamente.';
      }
    };
    editor.append(area, save, cancel, hint);
    body.hidden = open.hidden = true;
    body.after(editor);
    area.focus();
  };
  article.append(open);
}

async function list(older = false) {
  const state = session;
  if (!state) return;
  const sequence = ++state.sequence;
  $('#older').hidden = true;
  if (!older) {
    $('#thread').replaceChildren();
    box.scrollTop = 0;
  }
  $('#letters-status').textContent = 'A abrir…';
  try {
    const data = await correio('listar', { numero: older ? state.cursor : null });
    if (state !== session || sequence !== state.sequence || !box.open) return;
    if (!data.itens) {
      $('#letters-status').textContent = 'A segunda conta ainda não foi configurada.';
      return;
    }
    $('#letters-status').textContent = !older && !data.itens.length ? 'Ainda não há bilhetes. Escreve o primeiro.' : '';
    for (const note of data.itens) {
      const article = document.createElement('article');
      article.className = note.meu ? 'mine' : 'theirs';
      const meta = document.createElement('small');
      meta.textContent = (note.meu ? 'Tu' : data.nome) + ' · ' + new Date(note.enviado).toLocaleString('pt-MZ', {dateStyle:'medium',timeStyle:'short'});
      const body = document.createElement('p');
      body.textContent = note.mensagem;
      if (note.editado) meta.textContent += ' · editado';
      article.append(meta, body);
      if (note.segundos > 0) allowEdit(article, body, note, state);
      if (!note.meu && !note.lido) {
        const read = document.createElement('button');
        read.className = 'text-button';
        read.textContent = 'Marcar como lida';
        read.onclick = async () => {
          read.disabled = true;
          try {
            const result = await correio('ler', {numero:note.id});
            if (state !== session) return;
            read.remove();
            state.count = result.novas;
            badge(state.count);
          } catch { read.disabled = false; read.textContent = 'Tentar marcar como lida'; }
        };
        article.append(read);
      }
      $('#thread').append(article);
      state.cursor = note.id;
    }
    $('#older').hidden = data.itens.length < 20;
  } catch (error) {
    if (session === state && sequence === state.sequence) {
      $('#letters-status').textContent = problem(error);
      $('#older').hidden = !older;
    }
  }
}

$('#mail-link').onclick = $('#inbox').onclick = () => { box.showModal(); list(); };
$('#older').onclick = () => list(true);
$('#reply').onclick = () => { box.close(); input.focus(); };
form.onsubmit = async event => {
  event.preventDefault();
  const state = session;
  if (!state || state.sending || !input.value.trim()) {
    status.textContent = 'Escreve uma mensagem antes de enviar.';
    return;
  }
  send.disabled = input.readOnly = state.sending = true;
  status.textContent = 'A enviar…';
  try {
    const result = await correio('enviar', {texto:input.value.trim()});
    if (session !== state) return;
    if (!result.nome) {
      status.textContent = 'A segunda conta ainda não foi configurada.';
      return;
    }
    form.reset();
    status.textContent = 'Bilhete enviado para ' + result.nome + '.';
  } catch (error) {
    if (session === state) status.textContent = 'Envio por confirmar. Consulta a conversa antes de reenviar.';
  } finally {
    if (session === state) send.disabled = input.readOnly = state.sending = false;
  }
};

export function startMail(toast) {
  session = {toast, count:0, sequence:0, sending:false, timer:setInterval(check, 30000)};
  $('#mail').hidden = $('#mail-link').hidden = false;
  document.addEventListener('visibilitychange', check);
  check();
}

export function stopMail() {
  clearInterval(session?.timer);
  session = null;
  document.removeEventListener('visibilitychange', check);
  box.close();
  $('#thread').replaceChildren();
  $('#mail').hidden = $('#mail-link').hidden = true;
  $('#recipient').textContent = 'para ti';
  $('#letters-status').textContent = status.textContent = '';
  $('#toast').hidden = true;
  $('#toast').textContent = '';
  form.reset();
  input.readOnly = false;
  send.disabled = true;
  badge(0);
}
