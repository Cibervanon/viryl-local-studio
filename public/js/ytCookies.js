// YouTube cookie panel: shows auto-detected browser profiles and manages a manual cookies.txt.
// Cookie values never reach the browser: the server only reports counts and encryption prefixes.

const state = {
  status: null,
  loading: false,
  error: null,
  msg: '',
  msgTone: '',
  mounted: false,
  delegated: false,
};

const TEMPLATE = `
<details class="yt-cookie-box" data-cookie-box>
  <summary>
    <span class="cookie-title">🍪 Cookies de YouTube</span>
    <span class="cookie-pill" data-cookie-pill>Comprobando…</span>
  </summary>
  <div class="cookie-body">
    <p class="cookie-help">Se usan solas al importar de YouTube. Se leen solo en este equipo y nunca salen de aquí.</p>
    <div class="cookie-list" data-cookie-list></div>
    <div class="cookie-manual">
      <div class="cookie-manual-head">
        <strong>cookies.txt manual</strong>
        <span class="cookie-manual-state" data-cookie-manual-state></span>
      </div>
      <div class="cookie-manual-actions">
        <label class="btn btn-secondary btn-sm cookie-file-btn">
          📄 Subir cookies.txt
          <input type="file" accept=".txt,text/plain" data-cookie-file hidden />
        </label>
        <button type="button" class="btn btn-ghost btn-sm" data-cookie-remove hidden>Quitar</button>
        <button type="button" class="btn btn-ghost btn-sm" data-cookie-refresh>↻ Volver a detectar</button>
      </div>
      <textarea data-cookie-paste rows="2" spellcheck="false" placeholder="…o pega aquí el contenido de cookies.txt (formato Netscape)"></textarea>
      <button type="button" class="btn btn-secondary btn-sm" data-cookie-save>Guardar cookies pegadas</button>
    </div>
    <div class="cookie-msg" data-cookie-msg></div>
    <p class="cookie-help">Chrome/Edge recientes cifran sus cookies de un modo que yt-dlp no siempre puede leer. Si ves «cifrado no compatible», exporta cookies.txt desde una pestaña de youtube.com con tu sesión iniciada (extensión tipo «Get cookies.txt LOCALLY») y súbelo aquí. También ayuda cerrar el navegador y pulsar «Volver a detectar».</p>
  </div>
</details>`;

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function mountPanels() {
  document.querySelectorAll('[data-yt-cookie]').forEach((host) => {
    if (host.dataset.cookieReady === '1') return;
    host.innerHTML = TEMPLATE;
    host.dataset.cookieReady = '1';
  });
}

function describeProfile(p) {
  if (p.locked) return { tone: 'warn', text: 'en uso por el navegador · ciérralo y vuelve a detectar' };
  if (!p.accessible) return { tone: 'bad', text: 'no se pudo leer su base de cookies' };
  const v20 = Array.isArray(p.encPrefixes) && p.encPrefixes.includes('v20');
  if (p.authValidCount > 0 && !v20) {
    return { tone: 'ok', text: `${p.ytCount} cookies de YouTube · sesión activa · compatible con yt-dlp` };
  }
  if (p.authValidCount > 0 && v20) {
    return { tone: 'warn', text: `${p.ytCount} cookies de YouTube · sesión activa · cifrado v20 no compatible con yt-dlp` };
  }
  if (p.authExpiredCount > 0) return { tone: 'muted', text: `${p.ytCount} cookies de YouTube · sesión caducada` };
  return { tone: 'muted', text: `${p.ytCount} cookies de YouTube · sin sesión iniciada` };
}

function pillInfo() {
  const s = state.status;
  if (!s) {
    if (state.loading) return { tone: '', text: 'Comprobando…' };
    return { tone: 'bad', text: state.error || 'No disponible' };
  }
  if (s.manual?.valid) return { tone: 'ok', text: 'cookies.txt activo' };
  if (s.hasReliableBrowserCandidate) return { tone: 'ok', text: 'Automáticas listas' };
  if (s.candidates?.length) return { tone: 'warn', text: 'Cifrado no compatible · usa cookies.txt' };
  if (s.profiles?.some((p) => p.locked)) return { tone: 'warn', text: 'Cierra el navegador para leer sus cookies' };
  return { tone: 'muted', text: 'Sin cookies de YouTube' };
}

function renderPanel(host) {
  const pill = host.querySelector('[data-cookie-pill]');
  const list = host.querySelector('[data-cookie-list]');
  const manualState = host.querySelector('[data-cookie-manual-state]');
  const removeBtn = host.querySelector('[data-cookie-remove]');
  const refreshBtn = host.querySelector('[data-cookie-refresh]');
  const msgEl = host.querySelector('[data-cookie-msg]');
  if (!pill) return;

  const info = pillInfo();
  pill.className = `cookie-pill ${info.tone}`.trim();
  pill.textContent = info.text;

  const s = state.status;
  if (!s) {
    list.innerHTML = `<p class="cookie-help">${esc(state.error || 'No se pudo comprobar el estado de las cookies.')}</p>`;
  } else if (state.error) {
    list.innerHTML = `<p class="cookie-help">${esc(state.error)}</p>`;
  } else {
    const shown = (s.profiles || []).filter((p) => p.ytCount > 0 || p.locked || p.authValidCount > 0);
    const max = 4;
    const rows = shown.slice(0, max).map((p) => {
      const d = describeProfile(p);
      return `<div class="cookie-row"><span class="cookie-dot ${d.tone}"></span><span><strong>${esc(p.label)}</strong><span class="cookie-row-text">${esc(d.text)}</span></span></div>`;
    });
    if (shown.length > max) rows.push(`<div class="cookie-more">y ${shown.length - max} perfil(es) más con cookies de YouTube</div>`);
    if (!rows.length) rows.push('<p class="cookie-help">No encontré cookies de YouTube en los navegadores instalados (Chrome, Edge, Brave, Firefox, Opera…).</p>');
    list.innerHTML = rows.join('');
  }

  if (s?.manual?.present && s.manual.valid) {
    manualState.className = 'cookie-manual-state ok';
    manualState.textContent = `✓ ${s.manual.youtubeLines} cookies de YouTube/Google (${s.manual.validYoutubeLines} vigentes)`;
  } else if (s?.manual?.present) {
    manualState.className = 'cookie-manual-state';
    manualState.textContent = 'archivo presente pero caducado o sin cookies de YouTube';
  } else {
    manualState.className = 'cookie-manual-state';
    manualState.textContent = 'no configurado';
  }
  removeBtn.hidden = !s?.manual?.present;
  refreshBtn.disabled = state.loading;
  if (refreshBtn.disabled) refreshBtn.textContent = 'Comprobando…';
  else refreshBtn.textContent = '↻ Volver a detectar';

  msgEl.className = `cookie-msg ${state.msgTone}`.trim();
  msgEl.textContent = state.msg || '';
}

function renderAll() {
  document.querySelectorAll('[data-yt-cookie]').forEach(renderPanel);
}

export async function refreshYoutubeCookies({ force = false, clearMsg = false } = {}) {
  mountPanels();
  if (clearMsg) {
    state.msg = '';
    state.msgTone = '';
  }
  state.loading = true;
  state.error = null;
  renderAll();
  try {
    const res = await fetch(`/api/youtube/cookies/status${force ? '?refresh=1' : ''}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'No se pudo comprobar las cookies.');
    state.status = data;
  } catch (err) {
    state.error = err?.message || 'No se pudo comprobar las cookies.';
  } finally {
    state.loading = false;
    renderAll();
  }
}

async function saveManualCookies(content) {
  if (!String(content || '').trim()) {
    state.msg = 'Pega el contenido de cookies.txt o elige un archivo.';
    state.msgTone = 'error';
    renderAll();
    return;
  }
  state.msg = 'Guardando cookies…';
  state.msgTone = '';
  renderAll();
  try {
    const res = await fetch('/api/youtube/cookies/manual', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: String(content) }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'No se pudo guardar cookies.txt.');
    state.msg = `✓ ${data.message || 'cookies.txt guardado.'}`;
    state.msgTone = 'ok';
    document.querySelectorAll('[data-cookie-paste]').forEach((ta) => { ta.value = ''; });
    await refreshYoutubeCookies({ force: true });
    renderAll();
  } catch (err) {
    state.msg = err?.message || 'No se pudo guardar cookies.txt.';
    state.msgTone = 'error';
    renderAll();
  }
}

async function removeManualCookies() {
  state.msg = 'Quitando cookies.txt…';
  state.msgTone = '';
  renderAll();
  try {
    const res = await fetch('/api/youtube/cookies/manual', { method: 'DELETE' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'No se pudo quitar cookies.txt.');
    state.msg = 'cookies.txt eliminado.';
    state.msgTone = 'ok';
    await refreshYoutubeCookies({ force: true });
    renderAll();
  } catch (err) {
    state.msg = err?.message || 'No se pudo quitar cookies.txt.';
    state.msgTone = 'error';
    renderAll();
  }
}

export function openYoutubeCookiesPanel() {
  document.querySelectorAll('[data-yt-cookie]').forEach((host) => {
    const box = host.querySelector('[data-cookie-box]');
    if (box) box.open = true;
  });
  const visible = [...document.querySelectorAll('[data-yt-cookie] [data-cookie-box]')].find((el) => el.offsetParent !== null);
  if (visible) visible.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  refreshYoutubeCookies();
}

function bindDelegatedEvents() {
  if (state.delegated) return;
  state.delegated = true;

  document.addEventListener('click', (e) => {
    const host = e.target.closest?.('[data-yt-cookie]');
    if (!host) return;
    if (e.target.closest('[data-cookie-refresh]')) {
      refreshYoutubeCookies({ force: true, clearMsg: true });
    } else if (e.target.closest('[data-cookie-remove]')) {
      removeManualCookies();
    } else if (e.target.closest('[data-cookie-save]')) {
      const ta = host.querySelector('[data-cookie-paste]');
      saveManualCookies(ta?.value || '');
    }
  });

  document.addEventListener('change', async (e) => {
    const input = e.target.closest?.('[data-cookie-file]');
    if (!input) return;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      await saveManualCookies(text);
    } catch {
      state.msg = 'No se pudo leer el archivo seleccionado.';
      state.msgTone = 'error';
      renderAll();
    }
  });
}

export function initYoutubeCookies() {
  mountPanels();
  bindDelegatedEvents();
  refreshYoutubeCookies();
}
