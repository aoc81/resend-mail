const API = '/api';
const STORAGE_KEY = 'resend_api_key';
const STORAGE_FROM = 'resend_from';

// ─── Helpers ───

function getApiKey() {
  return localStorage.getItem(STORAGE_KEY) || '';
}

function setApiKey(key) {
  if (key) localStorage.setItem(STORAGE_KEY, key);
  else localStorage.removeItem(STORAGE_KEY);
}

function getSavedFrom() {
  return localStorage.getItem(STORAGE_FROM) || '';
}

function setSavedFrom(val) {
  if (val) localStorage.setItem(STORAGE_FROM, val);
}

function headers() {
  const key = getApiKey();
  const h = { 'Content-Type': 'application/json' };
  if (key) h['x-api-key'] = key;
  return h;
}

async function api(path, options = {}) {
  const res = await fetch(API + path, {
    ...options,
    headers: { ...headers(), ...options.headers },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

function escapeHtml(s) {
  if (!s) return '';
  const div = document.createElement('div');
  div.textContent = s;
  return div.innerHTML;
}

function formatDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) +
    ' ' + d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

function badgeClass(lastEvent) {
  if (!lastEvent) return 'badge';
  const e = lastEvent.toLowerCase();
  if (['delivered'].includes(e)) return 'badge delivered';
  if (['sent', 'queued'].includes(e)) return 'badge sent';
  if (['opened', 'clicked'].includes(e)) return 'badge opened';
  if (['failed', 'bounced', 'complained'].includes(e)) return 'badge failed';
  if (e === 'delivery_delayed') return 'badge delivery_delayed';
  return 'badge';
}

// ─── Toast ───

const toastContainer = document.getElementById('toastContainer');

function toast(message, type = 'info') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  toastContainer.appendChild(el);
  setTimeout(() => {
    el.classList.add('leaving');
    el.addEventListener('animationend', () => el.remove());
  }, 4000);
}

// ─── Tabs ───

const tabs = document.querySelectorAll('.tab');
const panels = {
  inbox: document.getElementById('panelInbox'),
  compose: document.getElementById('panelCompose'),
  sent: document.getElementById('panelSent'),
};

function switchTab(name) {
  tabs.forEach((t) => {
    const active = t.dataset.tab === name;
    t.classList.toggle('active', active);
    t.setAttribute('aria-selected', String(active));
  });
  Object.entries(panels).forEach(([key, panel]) => {
    const active = key === name;
    panel.classList.toggle('active', active);
    panel.hidden = !active;
  });
  if (name === 'sent') loadEmails(false);
  if (name === 'inbox') loadInbox(false);
}

tabs.forEach((t) => t.addEventListener('click', () => switchTab(t.dataset.tab)));

// ─── Body mode toggle (HTML / Plain text) ───

const toggleBtns = document.querySelectorAll('.toggle[data-mode]');
const htmlField = document.getElementById('html');
const textField = document.getElementById('text');

toggleBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    const mode = btn.dataset.mode;
    toggleBtns.forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
    htmlField.hidden = mode !== 'html';
    textField.hidden = mode !== 'text';
  });
});

// ─── Send form ───

const formSend = document.getElementById('formSend');
const sendStatus = document.getElementById('sendStatus');
const btnSend = document.getElementById('btnSend');
const fromInput = document.getElementById('from');

formSend?.addEventListener('submit', async (e) => {
  e.preventDefault();

  if (!getApiKey()) {
    toast('Set your API key in Settings first.', 'error');
    return;
  }

  sendStatus.textContent = '';
  sendStatus.className = 'form-status';
  btnSend.disabled = true;

  const fd = new FormData(formSend);
  const fromVal = fd.get('from').trim();
  const toVal = fd.get('to').trim();
  const subjectVal = fd.get('subject').trim();
  const htmlVal = fd.get('html')?.trim() || '';
  const textVal = fd.get('text')?.trim() || '';
  const ccVal = fd.get('cc')?.trim() || '';
  const replyToVal = fd.get('replyTo')?.trim() || '';

  if (!fromVal || !toVal || !subjectVal) {
    sendStatus.textContent = 'From, To, and Subject are required.';
    sendStatus.className = 'form-status error';
    btnSend.disabled = false;
    return;
  }

  if (!htmlVal && !textVal) {
    sendStatus.textContent = 'Write a body (HTML or plain text).';
    sendStatus.className = 'form-status error';
    btnSend.disabled = false;
    return;
  }

  const body = {
    from: fromVal,
    to: toVal.split(/[\s,;]+/).filter(Boolean),
    subject: subjectVal,
  };
  if (htmlVal) body.html = htmlVal;
  if (textVal) body.text = textVal;
  if (ccVal) body.cc = ccVal.split(/[\s,;]+/).filter(Boolean);
  if (replyToVal) body.replyTo = replyToVal.split(/[\s,;]+/).filter(Boolean);

  try {
    const result = await api('/send', {
      method: 'POST',
      body: JSON.stringify(body),
    });

    setSavedFrom(fromVal);
    toast('Email sent', 'success');
    sendStatus.textContent = `Sent (${result.id})`;
    sendStatus.className = 'form-status success';

    // Clear everything except From
    document.getElementById('to').value = '';
    document.getElementById('subject').value = '';
    document.getElementById('cc').value = '';
    document.getElementById('replyTo').value = '';
    htmlField.value = '';
    textField.value = '';
  } catch (err) {
    toast(err.message, 'error');
    sendStatus.textContent = err.message;
    sendStatus.className = 'form-status error';
  } finally {
    btnSend.disabled = false;
  }
});

// ─── Email list ───

const emailList = document.getElementById('emailList');
const listEmpty = document.getElementById('listEmpty');
const btnRefresh = document.getElementById('btnRefresh');
const btnLoadMore = document.getElementById('btnLoadMore');
const sentCount = document.getElementById('sentCount');

let listAfter = null;

function renderEmailItem(email) {
  const li = document.createElement('li');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'email-item';
  btn.setAttribute('data-id', email.id);

  const toStr = (email.to || []).map(escapeHtml).join(', ');

  btn.innerHTML = `
    <div class="email-item-top">
      <span class="email-item-subject">${escapeHtml(email.subject || '(No subject)')}</span>
      <span class="${badgeClass(email.last_event)}">${escapeHtml(email.last_event || '—')}</span>
    </div>
    <div class="email-item-meta">
      <span class="addr">${escapeHtml(email.from)} → ${toStr}</span>
      <span>${formatDate(email.created_at)}</span>
    </div>
  `;

  btn.addEventListener('click', () => openEmail(email.id));
  li.appendChild(btn);
  return li;
}

async function loadEmails(append = false) {
  if (!getApiKey()) {
    listEmpty.textContent = 'Configure your API key in Settings to get started.';
    listEmpty.hidden = false;
    emailList.innerHTML = '';
    btnLoadMore.hidden = true;
    sentCount.textContent = '';
    return;
  }

  if (!append) {
    listEmpty.textContent = 'Loading…';
    listEmpty.hidden = false;
    emailList.innerHTML = '';
    listAfter = null;
    sentCount.textContent = '';
  }

  try {
    const params = new URLSearchParams({ limit: '20' });
    if (append && listAfter) params.set('after', listAfter);
    const data = await api('/emails?' + params.toString());

    const emails = data.data || [];
    listEmpty.hidden = emails.length > 0 || append;

    if (!append && emails.length === 0) {
      listEmpty.textContent = 'No sent emails yet.';
    }

    emails.forEach((email) => emailList.appendChild(renderEmailItem(email)));

    const total = emailList.children.length;
    sentCount.textContent = total > 0 ? `Showing ${total}${data.has_more ? '+' : ''} emails` : '';

    listAfter = emails.length ? emails[emails.length - 1].id : null;
    btnLoadMore.hidden = !data.has_more;
  } catch (err) {
    listEmpty.textContent = err.message;
    listEmpty.hidden = false;
    btnLoadMore.hidden = true;
  }
}

btnRefresh?.addEventListener('click', () => loadEmails(false));
btnLoadMore?.addEventListener('click', () => loadEmails(true));

// ─── Inbox (received emails) ───

const inboxList = document.getElementById('inboxList');
const inboxEmpty = document.getElementById('inboxEmpty');
const btnRefreshInbox = document.getElementById('btnRefreshInbox');
const btnLoadMoreInbox = document.getElementById('btnLoadMoreInbox');
const inboxCount = document.getElementById('inboxCount');

let inboxAfter = null;

function renderInboxItem(email) {
  const li = document.createElement('li');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'email-item';
  btn.setAttribute('data-id', email.id);

  const toStr = (email.to || []).map(escapeHtml).join(', ');
  const hasAttach = email.attachments?.length > 0;

  btn.innerHTML = `
    <div class="email-item-top">
      <span class="email-item-subject">${escapeHtml(email.subject || '(No subject)')}</span>
      ${hasAttach ? '<span class="badge">📎 ' + email.attachments.length + '</span>' : ''}
    </div>
    <div class="email-item-meta">
      <span class="addr">${escapeHtml(email.from)} → ${toStr}</span>
      <span>${formatDate(email.created_at)}</span>
    </div>
  `;

  btn.addEventListener('click', () => openReceivedEmail(email.id));
  li.appendChild(btn);
  return li;
}

async function loadInbox(append = false) {
  if (!getApiKey()) {
    inboxEmpty.textContent = 'Configure your API key in Settings to get started.';
    inboxEmpty.hidden = false;
    inboxList.innerHTML = '';
    btnLoadMoreInbox.hidden = true;
    inboxCount.textContent = '';
    return;
  }

  if (!append) {
    inboxEmpty.textContent = 'Loading…';
    inboxEmpty.hidden = false;
    inboxList.innerHTML = '';
    inboxAfter = null;
    inboxCount.textContent = '';
  }

  try {
    const params = new URLSearchParams({ limit: '20' });
    if (append && inboxAfter) params.set('after', inboxAfter);
    const data = await api('/emails/receiving?' + params.toString());

    const emails = data.data || [];
    inboxEmpty.hidden = emails.length > 0 || append;

    if (!append && emails.length === 0) {
      inboxEmpty.textContent = 'No received emails yet. Set up receiving on your domain at resend.com.';
    }

    emails.forEach((email) => inboxList.appendChild(renderInboxItem(email)));

    const total = inboxList.children.length;
    inboxCount.textContent = total > 0 ? `Showing ${total}${data.has_more ? '+' : ''} emails` : '';

    inboxAfter = emails.length ? emails[emails.length - 1].id : null;
    btnLoadMoreInbox.hidden = !data.has_more;
  } catch (err) {
    inboxEmpty.textContent = err.message;
    inboxEmpty.hidden = false;
    btnLoadMoreInbox.hidden = true;
  }
}

btnRefreshInbox?.addEventListener('click', () => loadInbox(false));
btnLoadMoreInbox?.addEventListener('click', () => loadInbox(true));

// ─── Email detail modal ───

const modal = document.getElementById('modal');
const modalSubject = document.getElementById('modalSubject');
const modalBody = document.getElementById('modalBody');
const modalBackdrop = document.getElementById('modalBackdrop');
const btnCloseModal = document.getElementById('btnCloseModal');

function closeModal() {
  modal.setAttribute('aria-hidden', 'true');
  document.body.style.overflow = '';
}

function openEmail(id) {
  if (!getApiKey()) return;

  modalSubject.textContent = 'Loading…';
  modalBody.innerHTML = '<div class="modal-loading">Loading…</div>';
  modal.setAttribute('aria-hidden', 'false');
  document.body.style.overflow = 'hidden';

  api('/emails/' + encodeURIComponent(id))
    .then((email) => {
      modalSubject.textContent = email.subject || '(No subject)';

      let html = `<dl class="modal-meta">
        <dt>From</dt><dd>${escapeHtml(email.from)}</dd>
        <dt>To</dt><dd>${(email.to || []).map(escapeHtml).join(', ')}</dd>`;

      if (email.cc?.length) {
        html += `<dt>CC</dt><dd>${email.cc.map(escapeHtml).join(', ')}</dd>`;
      }
      if (email.reply_to?.length) {
        html += `<dt>Reply-To</dt><dd>${email.reply_to.map(escapeHtml).join(', ')}</dd>`;
      }

      html += `<dt>Date</dt><dd>${formatDate(email.created_at)}</dd>
        <dt>Status</dt><dd><span class="${badgeClass(email.last_event)}">${escapeHtml(email.last_event || '—')}</span></dd>
      </dl>`;

      if (email.html) {
        html += '<div class="modal-preview"><iframe sandbox="" id="emailPreviewFrame"></iframe></div>';
      }
      if (email.text) {
        html += `<pre class="modal-body-text">${escapeHtml(email.text)}</pre>`;
      }
      if (!email.html && !email.text) {
        html += '<p style="color:var(--text-muted)">No body content.</p>';
      }

      modalBody.innerHTML = html;

      // Use srcdoc to render HTML inside the sandboxed iframe.
      // sandbox="" blocks scripts; srcdoc works without same-origin access.
      if (email.html) {
        const iframe = document.getElementById('emailPreviewFrame');
        const wrapper = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{font-family:sans-serif;font-size:14px;margin:12px;color:#222;}</style></head><body>${email.html}</body></html>`;
        iframe.srcdoc = wrapper;
      }
    })
    .catch((err) => {
      modalBody.innerHTML = `<p style="color:var(--error)">${escapeHtml(err.message)}</p>`;
    });
}

function openReceivedEmail(id) {
  if (!getApiKey()) return;

  modalSubject.textContent = 'Loading…';
  modalBody.innerHTML = '<div class="modal-loading">Loading…</div>';
  modal.setAttribute('aria-hidden', 'false');
  document.body.style.overflow = 'hidden';

  api('/emails/receiving/' + encodeURIComponent(id))
    .then((email) => {
      modalSubject.textContent = email.subject || '(No subject)';

      let html = `<dl class="modal-meta">
        <dt>From</dt><dd>${escapeHtml(email.from)}</dd>
        <dt>To</dt><dd>${(email.to || []).map(escapeHtml).join(', ')}</dd>`;

      if (email.cc?.length) {
        html += `<dt>CC</dt><dd>${email.cc.map(escapeHtml).join(', ')}</dd>`;
      }
      if (email.reply_to?.length) {
        html += `<dt>Reply-To</dt><dd>${email.reply_to.map(escapeHtml).join(', ')}</dd>`;
      }

      html += `<dt>Date</dt><dd>${formatDate(email.created_at)}</dd>`;

      if (email.attachments?.length) {
        const names = email.attachments.map((a) => escapeHtml(a.filename || 'attachment')).join(', ');
        html += `<dt>Attachments</dt><dd>${names}</dd>`;
      }

      html += `</dl>`;

      if (email.html) {
        html += '<div class="modal-preview"><iframe sandbox="" id="emailPreviewFrame"></iframe></div>';
      }
      if (email.text) {
        html += `<pre class="modal-body-text">${escapeHtml(email.text)}</pre>`;
      }
      if (!email.html && !email.text) {
        html += '<p style="color:var(--text-muted)">No body content available. Use the Resend dashboard to view the raw email.</p>';
      }

      modalBody.innerHTML = html;

      if (email.html) {
        const iframe = document.getElementById('emailPreviewFrame');
        const wrapper = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{font-family:sans-serif;font-size:14px;margin:12px;color:#222;}</style></head><body>${email.html}</body></html>`;
        iframe.srcdoc = wrapper;
      }
    })
    .catch((err) => {
      modalBody.innerHTML = `<p style="color:var(--error)">${escapeHtml(err.message)}</p>`;
    });
}

modalBackdrop?.addEventListener('click', closeModal);
btnCloseModal?.addEventListener('click', closeModal);

// ─── Settings drawer ───

const drawer = document.getElementById('drawer');
const drawerBackdrop = document.getElementById('drawerBackdrop');
const btnSettings = document.getElementById('btnSettings');
const btnCloseDrawer = document.getElementById('btnCloseDrawer');
const apiKeyInput = document.getElementById('apiKey');
const btnSaveKey = document.getElementById('btnSaveKey');
const keyStatus = document.getElementById('keyStatus');
const btnToggleKey = document.getElementById('btnToggleKey');

function openDrawer() {
  apiKeyInput.value = getApiKey();
  keyStatus.textContent = '';
  keyStatus.className = 'form-status';
  drawer.setAttribute('aria-hidden', 'false');
  document.body.style.overflow = 'hidden';
  setTimeout(() => apiKeyInput.focus(), 260);
}

function closeDrawer() {
  drawer.setAttribute('aria-hidden', 'true');
  document.body.style.overflow = '';
}

btnSettings?.addEventListener('click', openDrawer);
btnCloseDrawer?.addEventListener('click', closeDrawer);
drawerBackdrop?.addEventListener('click', closeDrawer);

btnToggleKey?.addEventListener('click', () => {
  const show = apiKeyInput.type === 'password';
  apiKeyInput.type = show ? 'text' : 'password';
  btnToggleKey.title = show ? 'Hide key' : 'Show key';
  btnToggleKey.setAttribute('aria-label', show ? 'Hide key' : 'Show key');
});

btnSaveKey?.addEventListener('click', () => {
  const key = apiKeyInput.value.trim();
  setApiKey(key);

  if (key) {
    keyStatus.textContent = 'Saved';
    keyStatus.className = 'form-status success';
    toast('API key saved', 'success');
  } else {
    keyStatus.textContent = 'Cleared';
    keyStatus.className = 'form-status success';
  }

  if (panels.sent.classList.contains('active')) loadEmails(false);
});

// ─── Keyboard ───

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (modal.getAttribute('aria-hidden') === 'false') {
      closeModal();
    } else if (drawer.getAttribute('aria-hidden') === 'false') {
      closeDrawer();
    }
  }
});

// ─── Init ───

async function init() {
  // Load server config (default From address)
  try {
    const config = await fetch(API + '/config').then((r) => r.json());
    if (config.defaultFrom && fromInput) {
      fromInput.placeholder = config.defaultFrom;
      const saved = getSavedFrom();
      fromInput.value = saved || config.defaultFrom;
    }
  } catch (_) {}

  // Restore saved From if we didn't get a server default
  if (!fromInput.value) {
    fromInput.value = getSavedFrom();
  }
}

init();
