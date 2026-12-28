const TOKEN_KEY = 'spsd_helpdesk_admin_token';

const state = {
  adminToken: localStorage.getItem(TOKEN_KEY) || '',
  currentAdmin: null,
  settings: null,
  mailMode: null,
  employees: [],
  categories: [],
  admins: [],
  tickets: [],
  emails: [],
  stats: {},
  selectedTicketId: null,
  selectedTicketMessages: [],
  selectedEmailId: null,
  composerRole: 'staff',
  activeView: 'tickets',
  activeAdminTab: 'admins',
};

let useStaticDemoApi = Boolean(
  window.StaticDemoApi && window.StaticDemoApi.shouldUseStaticMode()
);

// ==============================================================================
// POMOCNÉ FUNKCE
// ==============================================================================
async function api(url, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  if (state.adminToken) {
    headers.Authorization = `Bearer ${state.adminToken}`;
  }
  if (useStaticDemoApi && window.StaticDemoApi) {
    try {
      return await window.StaticDemoApi.handleRequest(url, { ...options, headers });
    } catch (err) {
      if (err && err.status === 401 && state.adminToken) {
        clearAdminSession();
      }
      throw new Error((err && err.message) || 'Chyba lokálního demo režimu.');
    }
  }
  const res = await fetch(url, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && state.adminToken) {
      clearAdminSession();
    }
    throw new Error(data.error || 'Chyba při komunikaci se serverem.');
  }
  return data;
}

function setAdminSession(token, admin) {
  state.adminToken = token;
  state.currentAdmin = admin;
  localStorage.setItem(TOKEN_KEY, token);
}

function clearAdminSession() {
  state.adminToken = '';
  state.currentAdmin = null;
  localStorage.removeItem(TOKEN_KEY);
}

function normalizeCzech(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDateTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleString('cs-CZ', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function statusClass(status) {
  return `pill-status-${String(status || '').replace(/\s+/g, '-')}`;
}

function toast(message, type = 'success') {
  const container = document.getElementById('toastContainer');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 4600);
}

// ==============================================================================
// NAVIGACE MEZI POHLEDY
// ==============================================================================
function switchView(viewName) {
  state.activeView = viewName;
  document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
  const target = document.getElementById(`view-${viewName}`);
  if (target) target.classList.add('active');

  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === viewName);
  });

  if (viewName === 'new-ticket') {
    updateRoutingPreview();
  }
}

function switchAdminTab(tabName) {
  state.activeAdminTab = tabName;
  document.querySelectorAll('.admin-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.adminTab === tabName);
  });
  document.querySelectorAll('.admin-tab-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `admin-panel-${tabName}`);
  });
}

// ==============================================================================
// NAČTENÍ DAT (BOOTSTRAP)
// ==============================================================================
async function refreshAll(selectTicketId = null) {
  const data = await api('/api/bootstrap');
  state.currentAdmin = data.currentAdmin;
  if (!data.currentAdmin && state.adminToken) {
    clearAdminSession();
  }
  state.settings = data.settings;
  state.mailMode = data.mailMode;
  state.employees = data.employees;
  state.categories = data.categories;
  state.admins = data.admins || [];
  state.tickets = data.tickets;
  state.emails = data.emails;
  state.stats = data.stats;

  renderSidebarStatus();
  renderTopStats();
  populateSelects();

  if (selectTicketId) {
    state.selectedTicketId = selectTicketId;
  } else if (
    !state.selectedTicketId ||
    !state.tickets.some((t) => t.id === state.selectedTicketId)
  ) {
    state.selectedTicketId = state.tickets.length > 0 ? state.tickets[0].id : null;
  }

  renderTicketList();
  if (state.selectedTicketId) {
    await loadTicketDetail(state.selectedTicketId);
  } else {
    document.getElementById('ticketDetailPane').innerHTML = `
      <div class="empty-state" style="margin:auto;max-width:440px;">
        <h3 style="font-size:17px;color:#0f172a;margin-bottom:8px;">Helpdesk je čistý a připravený</h3>
        <p style="margin-bottom:18px;">Zatím tu nejsou žádné tikety. Můžete rovnou vyzkoušet nahlášení problému přes webový portál nebo nasimulovat příchozí e-mail od učitele.</p>
        <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;">
          <button type="button" class="btn-primary" id="btnEmptyNewTicket">+ Nahlásit první problém</button>
          <button type="button" class="btn-secondary" id="btnEmptySimEmail">Vyzkoušet e-mail</button>
        </div>
      </div>
    `;
    document.getElementById('btnEmptyNewTicket')?.addEventListener('click', () => switchView('new-ticket'));
    document.getElementById('btnEmptySimEmail')?.addEventListener('click', () => {
      switchView('email');
      document.getElementById('inboundModal').classList.remove('hidden');
    });
  }

  renderEmailView();
  renderAdminView();
}

function renderSidebarStatus() {
  if (state.settings) {
    document.getElementById('brandTitle').textContent = state.settings.helpdeskTitle || 'SPŠD Helpdesk';
    document.getElementById('brandSub').textContent = state.settings.schoolName || 'SPŠ dopravní Motol';
    document.title = `${state.settings.helpdeskTitle} – ${state.settings.schoolName}`;
  }

  document.getElementById('badgeOpenCount').textContent = state.stats.open ?? 0;
  document.getElementById('badgeEmailCount').textContent = state.stats.emailsCount ?? 0;

  const lockBadge = document.getElementById('badgeAdminLock');
  const adminBox = document.getElementById('sidebarAdminBox');

  if (state.currentAdmin) {
    lockBadge.textContent = 'Admin';
    lockBadge.className = 'nav-badge unlocked';
    adminBox.innerHTML = `
      <div class="admin-logged-row">
        <div>
          <div class="admin-logged-badge">Přihlášen Admin</div>
          <div class="admin-logged-name">${escapeHtml(state.currentAdmin.name)}</div>
        </div>
        <button type="button" class="btn-logout-mini" id="btnSidebarLogout">Odhlásit</button>
      </div>
    `;
    document.getElementById('btnSidebarLogout').addEventListener('click', handleLogout);
  } else {
    lockBadge.textContent = 'Zamčeno';
    lockBadge.className = 'nav-badge muted';
    adminBox.innerHTML = `
      <button type="button" class="btn-admin-login-side" id="btnSidebarLogin">
        Přihlásit se jako Admin
      </button>
    `;
    document.getElementById('btnSidebarLogin').addEventListener('click', () => {
      document.getElementById('adminLoginModal').classList.remove('hidden');
      document.getElementById('modalAdminPass').focus();
    });
  }

  const isLive = state.mailMode?.smtpEnabled;
  const dot = document.querySelector('#sidebarMailStatus .status-dot');
  dot.className = `status-dot ${isLive ? 'live' : 'demo'}`;
  document.getElementById('mailModeLabel').textContent = isLive
    ? 'E-mail: Aktivní SMTP'
    : 'E-mail: Demo simulátor';
  document.getElementById('helpdeskEmailLabel').textContent =
    state.mailMode?.helpdeskEmail || 'podpora@sps-dopravni.cz';
  document.getElementById('modalTargetEmail').textContent =
    state.mailMode?.helpdeskEmail || 'podpora@sps-dopravni.cz';
}

function renderTopStats() {
  const s = state.stats;
  document.getElementById('topStats').innerHTML = `
    <div class="stat-pill"><strong>${s.newCount ?? 0}</strong><span>Nových</span></div>
    <div class="stat-pill"><strong>${s.open ?? 0}</strong><span>Otevřených</span></div>
    <div class="stat-pill"><strong>${s.resolved ?? 0}</strong><span>Vyřešených</span></div>
    <div class="stat-pill"><strong>${s.emailsCount ?? 0}</strong><span>E-mailů</span></div>
  `;
}

function populateSelects() {
  const filterAssignee = document.getElementById('filterAssignee');
  const prevAssignee = filterAssignee.value;
  filterAssignee.innerHTML =
    `<option value="all">Všichni řešitelé</option>` +
    state.employees
      .map((e) => `<option value="${e.id}">${escapeHtml(e.name)}</option>`)
      .join('');
  filterAssignee.value =
    prevAssignee && Array.from(filterAssignee.options).some((o) => o.value === prevAssignee)
      ? prevAssignee
      : 'all';

  const fCat = document.getElementById('fCategory');
  const prevCat = fCat.value;
  fCat.innerHTML =
    `<option value="auto">Automaticky rozpoznat podle popisu (Doporučeno)</option>` +
    state.categories
      .map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`)
      .join('');
  fCat.value =
    prevCat && Array.from(fCat.options).some((o) => o.value === prevCat) ? prevCat : 'auto';

  const empOptions = state.employees
    .map((e) => `<option value="${e.id}">${escapeHtml(e.name)} (${escapeHtml(e.role)})</option>`)
    .join('');
  document.getElementById('newCatAssignee').innerHTML = empOptions;
  document.getElementById('newCatBackup').innerHTML = empOptions;
}

// ==============================================================================
// PŘIHLÁŠENÍ A ODHLÁŠENÍ ADMINA
// ==============================================================================
async function handleLogin(username, password) {
  try {
    const res = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    setAdminSession(res.token, res.admin);
    document.getElementById('adminLoginModal').classList.add('hidden');
    document.getElementById('modalAdminPass').value = '';
    document.getElementById('inlineAdminPass').value = '';
    toast(`Přihlášen jako administrátor (${res.admin.name}).`);
    await refreshAll(state.selectedTicketId);
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function handleLogout() {
  try {
    await api('/api/auth/logout', { method: 'POST' });
  } catch (_) {}
  clearAdminSession();
  toast('Byl jste odhlášen z administrace.');
  await refreshAll(state.selectedTicketId);
}

// ==============================================================================
// VIEW 1: SEZNAM TIKETŮ + DETAIL + CHAT
// ==============================================================================
function getFilteredTickets() {
  const q = normalizeCzech(document.getElementById('ticketSearch').value.trim());
  const statusFilter = document.getElementById('filterStatus').value;
  const assigneeFilter = document.getElementById('filterAssignee').value;

  return state.tickets.filter((t) => {
    if (statusFilter === 'open' && t.status === 'Vyřešeno') return false;
    if (statusFilter !== 'all' && statusFilter !== 'open' && t.status !== statusFilter) return false;
    if (assigneeFilter !== 'all' && String(t.assigneeId) !== assigneeFilter) return false;
    if (q) {
      const hay = normalizeCzech(
        `#${t.id} ${t.title} ${t.description || ''} ${t.teacherName} ${t.teacherEmail || ''} ${t.room} ${t.categoryName} ${t.assignee?.name || ''}`
      );
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderTicketList() {
  const listEl = document.getElementById('ticketList');
  const filtered = getFilteredTickets();

  if (filtered.length === 0) {
    listEl.innerHTML = `<div class="empty-state">${
      state.tickets.length === 0
        ? 'Zatím žádné tikety. Klikněte na „Nový požadavek“ vlevo.'
        : 'Žádný tiket neodpovídá filtru.'
    }</div>`;
    return;
  }

  listEl.innerHTML = filtered
    .map((t) => {
      const emp = t.assignee || { initials: '?', color: '#64748b', name: 'Nepřiřazeno' };
      const isActive = t.id === state.selectedTicketId;
      return `
        <div class="ticket-card-item ${isActive ? 'active' : ''}" data-ticket-id="${t.id}">
          <div class="ticket-card-top">
            <span class="ticket-id">#${t.id} · ${escapeHtml(t.categoryName)}</span>
            <span class="pill ${statusClass(t.status)}">${escapeHtml(t.status)}</span>
          </div>
          <div class="ticket-card-title">${escapeHtml(t.title)}</div>
          <div class="ticket-card-meta">
            <span class="assignee-mini">
              <span class="avatar-circle" style="background:${emp.color}">${escapeHtml(emp.initials)}</span>
              ${escapeHtml(emp.name)}
            </span>
            <span>${escapeHtml(t.room)} · ${formatDateTime(t.updatedAt)}</span>
          </div>
        </div>
      `;
    })
    .join('');

  listEl.querySelectorAll('.ticket-card-item').forEach((el) => {
    el.addEventListener('click', () => {
      const id = Number(el.dataset.ticketId);
      state.selectedTicketId = id;
      renderTicketList();
      loadTicketDetail(id);
    });
  });
}

async function loadTicketDetail(ticketId) {
  try {
    const data = await api(`/api/tickets/${ticketId}`);
    if (state.selectedTicketId !== ticketId) return;
    state.selectedTicketMessages = data.messages;
    renderTicketDetail(data.ticket, data.messages);
  } catch (err) {
    if (state.selectedTicketId !== ticketId) return;
    document.getElementById('ticketDetailPane').innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`;
  }
}

function renderTicketDetail(ticket, messages) {
  const pane = document.getElementById('ticketDetailPane');
  const emp = ticket.assignee || { name: 'Nepřiřazeno', email: '' };

  const statusOptions = ['Nový', 'V řešení', 'Čeká na učitele', 'Vyřešeno']
    .map((s) => `<option value="${s}" ${ticket.status === s ? 'selected' : ''}>${s}</option>`)
    .join('');

  const priorityOptions = ['Nízká', 'Normální', 'Vysoká']
    .map((p) => `<option value="${p}" ${ticket.priority === p ? 'selected' : ''}>Priorita: ${p}</option>`)
    .join('');

  const assigneeOptions = state.employees
    .map(
      (e) =>
        `<option value="${e.id}" ${Number(ticket.assigneeId) === e.id ? 'selected' : ''}>${escapeHtml(e.name)}${
          e.outOfOffice ? ' (Dovolená)' : ''
        }</option>`
    )
    .join('');

  const msgHtml = messages
    .map((m) => {
      if (m.authorType === 'system') {
        return `
          <div class="msg-row system">
            <div class="msg-system-pill">${escapeHtml(m.body)} · ${formatDateTime(m.createdAt)}</div>
          </div>
        `;
      }
      const isEmail = m.channel === 'E-mail';
      return `
        <div class="msg-row ${m.authorType}">
          <div class="msg-meta">
            <strong>${escapeHtml(m.authorName)}</strong>
            <span class="pill pill-channel ${isEmail ? 'email' : ''}">${isEmail ? 'Přes E-mail' : 'Přes Web'}</span>
            <span>${formatDateTime(m.createdAt)}</span>
          </div>
          <div class="msg-bubble">${escapeHtml(m.body)}</div>
          ${
            m.sentToEmail
              ? `<div class="msg-email-tag">✓ Odesláno zároveň e-mailem učiteli (${escapeHtml(ticket.teacherEmail)})</div>`
              : ''
          }
        </div>
      `;
    })
    .join('');

  pane.innerHTML = `
    <div class="detail-header">
      <div class="detail-title-row">
        <div>
          <div style="display:flex;align-items:center;gap:8px;margin-bottom:4px;flex-wrap:wrap;">
            <span class="ticket-id" style="font-size:13px;">Tiket #${ticket.id}</span>
            <span class="pill ${statusClass(ticket.status)}">${escapeHtml(ticket.status)}</span>
            <span class="pill pill-prio-${escapeHtml(ticket.priority)}">Priorita: ${escapeHtml(ticket.priority)}</span>
            <span class="pill pill-channel ${ticket.source === 'E-mail' ? 'email' : ''}">Zdroj: ${escapeHtml(ticket.source)}</span>
          </div>
          <h2>${escapeHtml(ticket.title)}</h2>
        </div>
        <div class="detail-controls">
          <select id="detailStatusSelect" title="Změnit stav">${statusOptions}</select>
          <select id="detailPrioritySelect" title="Změnit prioritu">${priorityOptions}</select>
          <select id="detailAssigneeSelect" title="Přiřazený zaměstnanec">${assigneeOptions}</select>
          ${
            state.currentAdmin
              ? `<button type="button" class="btn-danger" id="btnDeleteTicket">Smazat</button>`
              : ''
          }
        </div>
      </div>

      <div class="detail-meta-strip">
        <span><strong>Učitel:</strong> ${escapeHtml(ticket.teacherName)} (${escapeHtml(ticket.teacherEmail)})</span>
        <span><strong>Místo:</strong> ${escapeHtml(ticket.room)}</span>
        <span><strong>Kategorie:</strong> ${escapeHtml(ticket.categoryName)}</span>
      </div>

      <div class="routing-banner">
        <strong>Auto-přiřazení:</strong> ${escapeHtml(ticket.routingReason)}
      </div>
    </div>

    <div class="chat-stream" id="chatStream">${msgHtml}</div>

    <form class="chat-composer" id="chatComposerForm">
      <div class="composer-top">
        <div class="role-switch">
          <button type="button" class="${state.composerRole === 'staff' ? 'active' : ''}" data-role="staff">
            Odepsat jako řešitel (${escapeHtml(emp.name)})
          </button>
          <button type="button" class="${state.composerRole === 'teacher' ? 'active' : ''}" data-role="teacher">
            Odepsat jako učitel (${escapeHtml(ticket.teacherName)})
          </button>
        </div>
        <label class="checkbox-label ${state.composerRole !== 'staff' ? 'hidden' : ''}" id="sendEmailWrap">
          <input type="checkbox" id="chkSendEmail" checked />
          Poslat odpověď zároveň na e-mail učitele
        </label>
      </div>
      <div class="composer-input-row">
        <textarea id="chatMessageInput" placeholder="${
          state.composerRole === 'staff'
            ? 'Napište odpověď učiteli (odejde i jako e-mail s [Tiket #' + ticket.id + '])...'
            : 'Napište doplnění za učitele do webového chatu...'
        }" required></textarea>
        <button type="submit" class="btn-primary">Odeslat</button>
      </div>
    </form>
  `;

  const chatStream = document.getElementById('chatStream');
  chatStream.scrollTop = chatStream.scrollHeight;

  document.getElementById('detailStatusSelect').addEventListener('change', async (e) => {
    try {
      await api(`/api/tickets/${ticket.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: e.target.value }),
      });
      toast(`Stav tiketu #${ticket.id} změněn na „${e.target.value}“.`);
      await refreshAll(ticket.id);
    } catch (err) {
      toast(err.message, 'error');
      await refreshAll(ticket.id);
    }
  });

  document.getElementById('detailPrioritySelect').addEventListener('change', async (e) => {
    try {
      await api(`/api/tickets/${ticket.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ priority: e.target.value }),
      });
      toast(`Priorita tiketu #${ticket.id} změněna na „${e.target.value}“.`);
      await refreshAll(ticket.id);
    } catch (err) {
      toast(err.message, 'error');
      await refreshAll(ticket.id);
    }
  });

  document.getElementById('detailAssigneeSelect').addEventListener('change', async (e) => {
    try {
      await api(`/api/tickets/${ticket.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ assigneeId: Number(e.target.value) }),
      });
      toast(`Řešitel tiketu #${ticket.id} byl přepnut.`);
      await refreshAll(ticket.id);
    } catch (err) {
      toast(err.message, 'error');
      await refreshAll(ticket.id);
    }
  });

  const delBtn = document.getElementById('btnDeleteTicket');
  if (delBtn) {
    delBtn.addEventListener('click', async () => {
      if (!confirm(`Opravdu chcete trvale smazat tiket #${ticket.id}?`)) return;
      try {
        await api(`/api/tickets/${ticket.id}`, { method: 'DELETE' });
        toast(`Tiket #${ticket.id} byl smazán.`);
        state.selectedTicketId = null;
        await refreshAll();
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  }

  pane.querySelectorAll('.role-switch button').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.composerRole = btn.dataset.role;
      pane.querySelectorAll('.role-switch button').forEach((b) => {
        b.classList.toggle('active', b.dataset.role === state.composerRole);
      });
      const emailWrap = document.getElementById('sendEmailWrap');
      if (emailWrap) emailWrap.classList.toggle('hidden', state.composerRole !== 'staff');
      const input = document.getElementById('chatMessageInput');
      if (input) {
        input.placeholder =
          state.composerRole === 'staff'
            ? `Napište odpověď učiteli (odejde i jako e-mail s [Tiket #${ticket.id}])...`
            : 'Napište doplnění za učitele do webového chatu...';
      }
    });
  });

  const chatForm = document.getElementById('chatComposerForm');
  const chatInput = document.getElementById('chatMessageInput');
  chatInput.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      chatForm.requestSubmit();
    }
  });

  chatForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = chatInput.value.trim();
    if (!body) return;
    const submitBtn = chatForm.querySelector('button[type="submit"]');
    const sendEmailCopy = document.getElementById('chkSendEmail')?.checked ?? true;

    submitBtn.disabled = true;
    try {
      await api(`/api/tickets/${ticket.id}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          body,
          authorType: state.composerRole,
          sendEmailCopy,
        }),
      });

      toast(
        state.composerRole === 'staff' && sendEmailCopy
          ? `Odpověď uložena do tiketu #${ticket.id} a odeslána učiteli na e-mail.`
          : `Zpráva byla přidána do tiketu #${ticket.id}.`
      );
      await refreshAll(ticket.id);
    } catch (err) {
      toast(err.message, 'error');
      submitBtn.disabled = false;
    }
  });
}

// ==============================================================================
// VIEW 2: NOVÝ POŽADAVEK + ŽIVÝ NÁHLED SMĚROVÁNÍ
// ==============================================================================
const PRESETS = {
  projektor: {
    room: 'Motol – učebna M-210',
    title: 'Projektor nepromítá obraz a nejde zvuk z reproduktorů',
    description:
      'Při zapojení HDMI kabelu do notebooku projektor bliká a hlásí žádný signál, navíc nejdou reproduktory u interaktivní tabule.',
    priority: 'Vysoká',
  },
  wifi: {
    room: 'Motol – učebna M-305',
    title: 'Výpadek Wi-Fi eduroam ve 3. patře',
    description:
      'V celé učebně vypadlo připojení na školní wifi eduroam, nejde internet na žádném notebooku ani telefonu.',
    priority: 'Vysoká',
  },
  bakalari: {
    room: 'Kabinet 2. patro',
    title: 'Zablokované heslo do Bakalářů a Teams',
    description:
      'Nemohu se přihlásit do Bakalářů abych zapsala známky do třídnice, systém hlásí neplatné heslo k mému účtu.',
    priority: 'Normální',
  },
  dilna: {
    room: 'Dílny – hala B',
    title: 'Prasklá zářivka a nefunkční zásuvka u pracovního stolu',
    description:
      'V dílně nesvítí světlo nad 3. ponkem a u zdi vypadla elektrika v zásuvce. Prosím o kontrolu údržbou.',
    priority: 'Normální',
  },
};

let previewTimer = null;
function scheduleRoutingPreview() {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(updateRoutingPreview, 180);
}

async function updateRoutingPreview() {
  const title = document.getElementById('fTitle').value;
  const description = document.getElementById('fDescription').value;
  const categoryId = document.getElementById('fCategory').value;
  const bodyEl = document.getElementById('routingPreviewBody');

  if (!title.trim() && !description.trim() && categoryId === 'auto') {
    bodyEl.innerHTML = `<div style="font-size:13px;color:#64748b;padding:12px 0;">Zatím nebyl zadán popis problému. Zkuste kliknout na některou z rychlých ukázek vlevo nebo napište vlastní text.</div>`;
    return;
  }

  try {
    const res = await api('/api/routing/preview', {
      method: 'POST',
      body: JSON.stringify({ title, description, categoryId }),
    });
    const emp = res.assignee;
    const kwHtml =
      res.matchedKeywords && res.matchedKeywords.length > 0
        ? `<div class="preview-kw-list">${res.matchedKeywords
            .map((k) => `<span class="kw-tag">${escapeHtml(k)}</span>`)
            .join('')}</div>`
        : '';

    bodyEl.innerHTML = `
      <div style="font-size:12px;font-weight:600;color:#475569;margin-bottom:6px;">
        Rozpoznaná oblast: <strong style="color:#0f172a;">${escapeHtml(res.category.name)}</strong>
      </div>
      <div class="preview-assignee-box">
        <div class="avatar-circle lg" style="background:${emp.color}">${escapeHtml(emp.initials)}</div>
        <div>
          <div style="font-weight:700;font-size:14px;">${escapeHtml(emp.name)}</div>
          <div style="font-size:12px;color:#52627a;">${escapeHtml(emp.role)}</div>
          <div style="font-size:11.5px;color:#0369a1;">${escapeHtml(emp.email)}</div>
        </div>
      </div>
      <div style="font-size:12.5px;color:#334155;">${escapeHtml(res.reason)}</div>
      ${kwHtml}
      <div class="confidence-bar-wrap">
        <div style="display:flex;justify-content:space-between;font-size:11.5px;color:#64748b;">
          <span>Jistota automatického zařazení</span>
          <strong>${res.confidence} %</strong>
        </div>
        <div class="confidence-bar-track">
          <div class="confidence-bar-fill" style="width:${res.confidence}%"></div>
        </div>
      </div>
    `;
  } catch (err) {
    bodyEl.innerHTML = `<div style="color:#b91c1c;font-size:12.5px;">${escapeHtml(err.message)}</div>`;
  }
}

// ==============================================================================
// VIEW 3: E-MAILOVÁ BRÁNA
// ==============================================================================
function renderEmailView() {
  const banner = document.getElementById('emailModeBanner');
  if (state.mailMode?.smtpEnabled) {
    banner.className = 'email-banner live';
    banner.innerHTML = `
      <div><strong>Aktivní režim SMTP${state.mailMode.imapEnabled ? ' + IMAP' : ''}:</strong> E-maily odcházejí reálně přes nastavený poštovní server (${escapeHtml(state.mailMode.helpdeskEmail)}).</div>
    `;
  } else {
    banner.className = 'email-banner demo';
    banner.innerHTML = `
      <div><strong>Demo režim e-mailové brány:</strong> Všechny e-maily se zobrazují přímo zde — můžete vyzkoušet odpověď učitele z e-mailu i příjem nového e-mailu bez nastavování hesel. Pro reálné odesílání stačí doplnit <code>.env</code>.</div>
    `;
  }

  const listPane = document.getElementById('emailListPane');
  if (!state.emails.length) {
    listPane.innerHTML = `<div class="empty-state">Zatím žádné odeslané ani přijaté e-maily.</div>`;
    document.getElementById('emailDetailPane').innerHTML = `<div class="empty-state" style="margin:auto;max-width:420px;">Jakmile založíte první tiket nebo nasimulujete příchozí e-mail tlačítkem nahoře, objeví se zde kompletní e-mailová komunikace.</div>`;
    return;
  }

  if (!state.selectedEmailId || !state.emails.some((e) => e.id === state.selectedEmailId)) {
    state.selectedEmailId = state.emails[0].id;
  }

  listPane.innerHTML = state.emails
    .map((em) => {
      const active = em.id === state.selectedEmailId;
      return `
        <div class="email-item ${active ? 'active' : ''}" data-email-id="${em.id}">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px;">
            <span class="email-dir-badge ${em.direction}">${em.direction === 'outbound' ? 'Odesláno' : 'Přijato'}</span>
            <span style="font-size:11px;color:#64748b;">${formatDateTime(em.createdAt)}</span>
          </div>
          <div style="font-weight:600;font-size:13px;margin-bottom:3px;">${escapeHtml(em.subject)}</div>
          <div style="font-size:11.5px;color:#52627a;">
            ${em.direction === 'outbound' ? 'Komu: ' + escapeHtml(em.to) : 'Od: ' + escapeHtml(em.from)}
          </div>
        </div>
      `;
    })
    .join('');

  listPane.querySelectorAll('.email-item').forEach((el) => {
    el.addEventListener('click', () => {
      state.selectedEmailId = Number(el.dataset.emailId);
      renderEmailView();
    });
  });

  const selected = state.emails.find((e) => e.id === state.selectedEmailId) || state.emails[0];
  renderEmailDetail(selected);
}

function renderEmailDetail(em) {
  const pane = document.getElementById('emailDetailPane');
  if (!em) return;

  const ticketExists = Boolean(em.ticketId && state.tickets.some((t) => t.id === em.ticketId));
  const isTeacherTicketEmail =
    em.direction === 'outbound' && /\[Tiket\s*#\d+\]/i.test(em.subject) && ticketExists;

  pane.innerHTML = `
    <div class="email-detail-inner">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
        <h3 style="font-size:16.5px;">${escapeHtml(em.subject)}</h3>
        ${
          ticketExists
            ? `<button class="btn-secondary btn-sm" id="btnJumpToTicket">Otevřít Tiket #${em.ticketId}</button>`
            : ''
        }
      </div>

      <div class="email-headers">
        <div><strong>Od:</strong> ${escapeHtml(em.from)}</div>
        <div><strong>Komu:</strong> ${escapeHtml(em.to)}</div>
        <div><strong>Čas:</strong> ${formatDateTime(em.createdAt)}</div>
        <div><strong>Stav doručení:</strong> ${escapeHtml(em.status)}</div>
      </div>

      <div class="email-body-box">${escapeHtml(em.body)}</div>

      ${
        isTeacherTicketEmail
          ? `
        <form class="email-reply-sim" id="quickEmailReplyForm">
          <h4>Vyzkoušet odpověď učitele přes e-mail</h4>
          <p style="font-size:12.5px;color:#1e40af;margin-bottom:10px;">
            Napište odpověď tak, jak by ji učitel odeslal z Outlooku. Systém v předmětu najde <code>[Tiket #${em.ticketId}]</code>, ořízne starou citaci a text vloží rovnou do chatu v tiketu.
          </p>
          <textarea id="quickReplyText" rows="3" style="width:100%;margin-bottom:10px;" required placeholder="Např.: Děkuji, už jsem zkusil restartovat notebook a pořád nic. Můžete se stavit v 10:30?"></textarea>
          <button type="submit" class="btn-primary">Odeslat odpověď e-mailem (jako ${escapeHtml(em.to)})</button>
        </form>
      `
          : ''
      }
    </div>
  `;

  const jumpBtn = document.getElementById('btnJumpToTicket');
  if (jumpBtn) {
    jumpBtn.addEventListener('click', async () => {
      const targetTicket = state.tickets.find((t) => t.id === em.ticketId);
      if (targetTicket && targetTicket.status === 'Vyřešeno') {
        const statusSel = document.getElementById('filterStatus');
        if (statusSel.value === 'open') statusSel.value = 'all';
      }
      state.selectedTicketId = em.ticketId;
      switchView('tickets');
      renderTicketList();
      await loadTicketDetail(em.ticketId);
    });
  }

  const replyForm = document.getElementById('quickEmailReplyForm');
  if (replyForm) {
    replyForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const text = document.getElementById('quickReplyText').value.trim();
      if (!text) return;

      const submitBtn = replyForm.querySelector('button[type="submit"]');
      submitBtn.disabled = true;

      const rawBodyWithQuote = `${text}\n\n--- Odpovězte nad tento řádek ---\n${em.body}`;
      const replySubject = em.subject.startsWith('Re:') ? em.subject : `Re: ${em.subject}`;

      try {
        const res = await api('/api/emails/simulate-inbound', {
          method: 'POST',
          body: JSON.stringify({
            fromEmail: em.to,
            subject: replySubject,
            body: rawBodyWithQuote,
          }),
        });

        if (res.ignored) {
          toast(res.reason || 'E-mail byl ignorován.', 'error');
          submitBtn.disabled = false;
          return;
        }

        toast(`E-mailová odpověď byla zpracována a zapsána do tiketu #${res.ticket.id}!`);
        state.selectedTicketId = res.ticket.id;
        await refreshAll(res.ticket.id);
        switchView('tickets');
      } catch (err) {
        toast(err.message, 'error');
        submitBtn.disabled = false;
      }
    });
  }
}

// ==============================================================================
// VIEW 4: ADMINISTRACE (ADMINI, TÝM, PRAVIDLA, NASTAVENÍ)
// ==============================================================================
function renderAdminView() {
  const locked = document.getElementById('adminLockedView');
  const unlocked = document.getElementById('adminUnlockedView');

  if (!state.currentAdmin) {
    locked.classList.remove('hidden');
    unlocked.classList.add('hidden');
    return;
  }

  locked.classList.add('hidden');
  unlocked.classList.remove('hidden');

  // 1. Tabulka administrátorů
  const adminsBody = document.getElementById('adminsTableBody');
  adminsBody.innerHTML = state.admins
    .map((a) => {
      const isMe = a.id === state.currentAdmin.id;
      return `
        <tr data-admin-id="${a.id}">
          <td><strong>${escapeHtml(a.name)}</strong> ${isMe ? '<span class="pill pill-channel email">Vy</span>' : ''}</td>
          <td><code>${escapeHtml(a.username)}</code></td>
          <td>${escapeHtml(a.email)}</td>
          <td style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" class="btn-secondary btn-sm btn-change-pass">Změnit heslo</button>
            ${
              !isMe && state.admins.length > 1
                ? `<button type="button" class="btn-danger btn-delete-admin">Odebrat</button>`
                : ''
            }
          </td>
        </tr>
      `;
    })
    .join('');

  adminsBody.querySelectorAll('.btn-change-pass').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tr = btn.closest('tr');
      const id = Number(tr.dataset.adminId);
      const adminObj = state.admins.find((a) => a.id === id);
      document.getElementById('changePassAdminId').value = String(id);
      document.getElementById('changePassAdminName').textContent = adminObj ? adminObj.name : `#${id}`;
      document.getElementById('changePassInput').value = '';
      document.getElementById('changePassConfirm').value = '';
      document.getElementById('changePasswordModal').classList.remove('hidden');
      document.getElementById('changePassInput').focus();
    });
  });

  adminsBody.querySelectorAll('.btn-delete-admin').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.closest('tr').dataset.adminId);
      if (!confirm('Opravdu chcete odebrat tohoto administrátora?')) return;
      try {
        await api(`/api/admins/${id}`, { method: 'DELETE' });
        toast('Administrátor byl odebrán.');
        await refreshAll(state.selectedTicketId);
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  });

  // 2. Karty zaměstnanců / řešitelů (editace, dovolená, mazání)
  const teamGrid = document.getElementById('teamGrid');
  teamGrid.innerHTML = state.employees
    .map(
      (e) => `
      <div class="team-card ${e.outOfOffice ? 'ooo' : ''}" data-emp-id="${e.id}">
        <div class="team-card-top">
          <div class="avatar-circle lg" style="background:${e.color}">${escapeHtml(e.initials)}</div>
          <div style="min-width:0;flex:1;">
            <div class="team-name">${escapeHtml(e.name)}</div>
            <div class="team-role">${escapeHtml(e.role)}</div>
            <div class="team-email">${escapeHtml(e.email)}</div>
          </div>
        </div>
        <div class="team-edit-fields">
          <input type="text" class="emp-edit-name" value="${escapeHtml(e.name)}" placeholder="Jméno" />
          <input type="text" class="emp-edit-role" value="${escapeHtml(e.role)}" placeholder="Role / Specializace" />
          <input type="email" class="emp-edit-email" value="${escapeHtml(e.email)}" placeholder="E-mail" />
        </div>
        <button type="button" class="ooo-toggle-btn ${e.outOfOffice ? 'is-ooo' : ''}" data-ooo="${e.outOfOffice}">
          ${e.outOfOffice ? 'Mimo kancelář (Přesměrovává na zástup)' : 'Dostupný v práci (Přepnout na dovolenou)'}
        </button>
        <div class="team-card-actions">
          <button type="button" class="btn-secondary btn-sm btn-save-emp" style="flex:1;">Uložit změny</button>
          ${
            state.employees.length > 1
              ? `<button type="button" class="btn-danger btn-del-emp">Smazat</button>`
              : ''
          }
        </div>
      </div>
    `
    )
    .join('');

  teamGrid.querySelectorAll('.ooo-toggle-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.closest('.team-card').dataset.empId);
      const nextOoo = btn.dataset.ooo !== 'true';
      try {
        await api(`/api/employees/${id}`, {
          method: 'PATCH',
          body: JSON.stringify({ outOfOffice: nextOoo }),
        });
        toast(
          nextOoo
            ? 'Zaměstnanec označen jako Mimo kancelář – nové tikety půjdou jeho zástupu.'
            : 'Zaměstnanec je opět dostupný.'
        );
        await refreshAll(state.selectedTicketId);
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  });

  teamGrid.querySelectorAll('.btn-save-emp').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const card = btn.closest('.team-card');
      const id = Number(card.dataset.empId);
      try {
        await api(`/api/employees/${id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            name: card.querySelector('.emp-edit-name').value,
            role: card.querySelector('.emp-edit-role').value,
            email: card.querySelector('.emp-edit-email').value,
          }),
        });
        toast('Údaje zaměstnance byly uloženy.');
        await refreshAll(state.selectedTicketId);
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  });

  teamGrid.querySelectorAll('.btn-del-emp').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.closest('.team-card').dataset.empId);
      if (!confirm('Opravdu chcete smazat tohoto zaměstnance? Jeho tikety a pravidla se převedou na jiného řešitele.')) return;
      try {
        await api(`/api/employees/${id}`, { method: 'DELETE' });
        toast('Zaměstnanec byl smazán.');
        await refreshAll(state.selectedTicketId);
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  });

  // 3. Pravidla směrování (editace i mazání)
  const tbody = document.getElementById('rulesTableBody');
  tbody.innerHTML = state.categories
    .map((c) => {
      const empOpts = (selId) =>
        state.employees
          .map(
            (e) =>
              `<option value="${e.id}" ${Number(selId) === e.id ? 'selected' : ''}>${escapeHtml(e.name)}</option>`
          )
          .join('');
      return `
        <tr data-cat-id="${c.id}">
          <td>
            <input type="text" class="cat-name" value="${escapeHtml(c.name)}" />
            ${c.isDefault ? '<div style="margin-top:4px;"><span class="pill pill-channel">Výchozí dispečink</span></div>' : ''}
          </td>
          <td><select class="cat-assignee">${empOpts(c.assigneeId)}</select></td>
          <td><select class="cat-backup">${empOpts(c.backupAssigneeId)}</select></td>
          <td>
            <input type="text" class="cat-keywords" value="${escapeHtml((c.keywords || []).join(', '))}" ${
        c.isDefault ? 'placeholder="(chytá vše ostatní)"' : ''
      } />
          </td>
          <td style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" class="btn-secondary btn-sm btn-save-cat">Uložit</button>
            ${
              !c.isDefault
                ? `<button type="button" class="btn-danger btn-del-cat">Smazat</button>`
                : ''
            }
          </td>
        </tr>
      `;
    })
    .join('');

  tbody.querySelectorAll('.btn-save-cat').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const tr = btn.closest('tr');
      const id = Number(tr.dataset.catId);
      try {
        await api(`/api/categories/${id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            name: tr.querySelector('.cat-name').value,
            assigneeId: Number(tr.querySelector('.cat-assignee').value),
            backupAssigneeId: Number(tr.querySelector('.cat-backup').value),
            keywords: tr.querySelector('.cat-keywords').value,
          }),
        });
        toast('Pravidlo směrování bylo uloženo.');
        await refreshAll(state.selectedTicketId);
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  });

  tbody.querySelectorAll('.btn-del-cat').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.closest('tr').dataset.catId);
      if (!confirm('Opravdu chcete smazat toto pravidlo směrování?')) return;
      try {
        await api(`/api/categories/${id}`, { method: 'DELETE' });
        toast('Pravidlo směrování bylo smazáno.');
        await refreshAll(state.selectedTicketId);
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  });

  // 4. Nastavení školy
  if (state.settings) {
    document.getElementById('setHelpdeskTitle').value = state.settings.helpdeskTitle || '';
    document.getElementById('setSchoolName').value = state.settings.schoolName || '';
    document.getElementById('setHelpdeskEmail').value = state.settings.helpdeskEmail || '';
  }
}

// ==============================================================================
// INICIALIZACE UDÁLOSTÍ
// ==============================================================================
function initEvents() {
  document.querySelectorAll('[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });

  document.querySelectorAll('.admin-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchAdminTab(btn.dataset.adminTab));
  });

  // Přihlášení admina (inline i modal)
  document.getElementById('inlineAdminLoginForm').addEventListener('submit', (e) => {
    e.preventDefault();
    handleLogin(
      document.getElementById('inlineAdminUser').value,
      document.getElementById('inlineAdminPass').value
    );
  });

  const adminModal = document.getElementById('adminLoginModal');
  const closeAdminModal = () => adminModal.classList.add('hidden');
  document.getElementById('btnCloseAdminModal').addEventListener('click', closeAdminModal);
  document.getElementById('btnCancelAdminModal').addEventListener('click', closeAdminModal);
  adminModal.addEventListener('click', (e) => {
    if (e.target === adminModal) closeAdminModal();
  });
  document.getElementById('modalAdminLoginForm').addEventListener('submit', (e) => {
    e.preventDefault();
    handleLogin(
      document.getElementById('modalAdminUser').value,
      document.getElementById('modalAdminPass').value
    );
  });

  // Modal: změna hesla administrátora
  const changePassModal = document.getElementById('changePasswordModal');
  const closeChangePassModal = () => changePassModal.classList.add('hidden');
  document.getElementById('btnCloseChangePassModal').addEventListener('click', closeChangePassModal);
  document.getElementById('btnCancelChangePass').addEventListener('click', closeChangePassModal);
  changePassModal.addEventListener('click', (e) => {
    if (e.target === changePassModal) closeChangePassModal();
  });
  document.getElementById('changePasswordForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = Number(document.getElementById('changePassAdminId').value);
    const newPassword = document.getElementById('changePassInput').value;
    const confirmPassword = document.getElementById('changePassConfirm').value;
    if (newPassword !== confirmPassword) {
      toast('Zadaná hesla se neshodují.', 'error');
      return;
    }
    const submitBtn = e.target.querySelector('button[type="submit"]');
    submitBtn.disabled = true;
    try {
      await api(`/api/admins/${id}/password`, {
        method: 'PATCH',
        body: JSON.stringify({ newPassword }),
      });
      closeChangePassModal();
      toast('Heslo administrátora bylo změněno.');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      submitBtn.disabled = false;
    }
  });

  // Zavření otevřených modálů klávesou Escape
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      document.querySelectorAll('.modal-backdrop:not(.hidden)').forEach((m) => m.classList.add('hidden'));
    }
  });

  // Filtry tiketů
  ['ticketSearch', 'filterStatus', 'filterAssignee'].forEach((id) => {
    document.getElementById(id).addEventListener('input', renderTicketList);
    document.getElementById(id).addEventListener('change', renderTicketList);
  });

  // Živý náhled při psaní nového požadavku
  ['fTitle', 'fDescription', 'fCategory'].forEach((id) => {
    document.getElementById(id).addEventListener('input', scheduleRoutingPreview);
    document.getElementById(id).addEventListener('change', scheduleRoutingPreview);
  });

  document.querySelectorAll('.chip-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = PRESETS[btn.dataset.preset];
      if (!p) return;
      if (!document.getElementById('fTeacherName').value.trim()) {
        document.getElementById('fTeacherName').value = 'Mgr. Testovací Učitel';
      }
      if (!document.getElementById('fTeacherEmail').value.trim()) {
        document.getElementById('fTeacherEmail').value = 'ucitel@sps-dopravni.cz';
      }
      document.getElementById('fRoom').value = p.room;
      document.getElementById('fTitle').value = p.title;
      document.getElementById('fDescription').value = p.description;
      document.getElementById('fPriority').value = p.priority;
      document.getElementById('fCategory').value = 'auto';
      updateRoutingPreview();
    });
  });

  // Odeslání nového tiketu
  document.getElementById('newTicketForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const submitBtn = e.target.querySelector('button[type="submit"]');
    const payload = {
      teacherName: document.getElementById('fTeacherName').value,
      teacherEmail: document.getElementById('fTeacherEmail').value,
      room: document.getElementById('fRoom').value,
      priority: document.getElementById('fPriority').value,
      categoryId: document.getElementById('fCategory').value,
      title: document.getElementById('fTitle').value,
      description: document.getElementById('fDescription').value,
    };

    submitBtn.disabled = true;
    try {
      const res = await api('/api/tickets', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      toast(`Tiket #${res.ticket.id} založen a automaticky přiřazen řešiteli ${res.routing.assignee.name}!`);
      document.getElementById('fTitle').value = '';
      document.getElementById('fDescription').value = '';
      document.getElementById('fRoom').value = '';
      document.getElementById('fCategory').value = 'auto';
      await refreshAll(res.ticket.id);
      switchView('tickets');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      submitBtn.disabled = false;
    }
  });

  // Modal: simulace nového příchozího e-mailu
  const modal = document.getElementById('inboundModal');
  const closeModal = () => modal.classList.add('hidden');
  document.getElementById('btnOpenInboundModal').addEventListener('click', () => modal.classList.remove('hidden'));
  document.getElementById('btnCloseInboundModal').addEventListener('click', closeModal);
  document.getElementById('btnCancelInbound').addEventListener('click', closeModal);
  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeModal();
  });

  document.getElementById('inboundEmailForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const submitBtn = e.target.querySelector('button[type="submit"]');
    submitBtn.disabled = true;
    try {
      const res = await api('/api/emails/simulate-inbound', {
        method: 'POST',
        body: JSON.stringify({
          fromName: document.getElementById('inFromName').value,
          fromEmail: document.getElementById('inFromEmail').value,
          subject: document.getElementById('inSubject').value,
          body: document.getElementById('inBody').value,
        }),
      });
      if (res.ignored) {
        toast(res.reason, 'error');
        return;
      }
      e.target.reset();
      closeModal();
      toast(
        res.action === 'created'
          ? `Z e-mailu byl založen nový tiket #${res.ticket.id} a automaticky přiřazen!`
          : `Odpověď z e-mailu byla přiřazena k tiketu #${res.ticket.id}!`
      );
      await refreshAll(res.ticket.id);
      switchView('tickets');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      submitBtn.disabled = false;
    }
  });

  // Admin: Přidání nového administrátora
  const addAdminForm = document.getElementById('addAdminForm');
  document.getElementById('btnToggleNewAdmin').addEventListener('click', () => addAdminForm.classList.toggle('hidden'));
  document.getElementById('btnCancelNewAdmin').addEventListener('click', () => addAdminForm.classList.add('hidden'));
  addAdminForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/api/admins', {
        method: 'POST',
        body: JSON.stringify({
          name: document.getElementById('newAdminName').value,
          email: document.getElementById('newAdminEmail').value,
          username: document.getElementById('newAdminUsername').value,
          password: document.getElementById('newAdminPassword').value,
        }),
      });
      addAdminForm.reset();
      addAdminForm.classList.add('hidden');
      toast('Nový administrátor byl přidán – může se ihned přihlásit.');
      await refreshAll(state.selectedTicketId);
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  // Admin: Přidání nového zaměstnance
  const addEmpForm = document.getElementById('addEmployeeForm');
  document.getElementById('btnToggleNewEmployee').addEventListener('click', () => addEmpForm.classList.toggle('hidden'));
  document.getElementById('btnCancelNewEmployee').addEventListener('click', () => addEmpForm.classList.add('hidden'));
  addEmpForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/api/employees', {
        method: 'POST',
        body: JSON.stringify({
          name: document.getElementById('newEmpName').value,
          role: document.getElementById('newEmpRole').value,
          email: document.getElementById('newEmpEmail').value,
        }),
      });
      addEmpForm.reset();
      addEmpForm.classList.add('hidden');
      toast('Nový zaměstnanec byl přidán do řešitelského týmu.');
      await refreshAll(state.selectedTicketId);
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  // Admin: Přidání nové kategorie
  const addCatForm = document.getElementById('addCategoryForm');
  document.getElementById('btnToggleNewCategory').addEventListener('click', () => addCatForm.classList.toggle('hidden'));
  document.getElementById('btnCancelNewCategory').addEventListener('click', () => addCatForm.classList.add('hidden'));
  addCatForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/api/categories', {
        method: 'POST',
        body: JSON.stringify({
          name: document.getElementById('newCatName').value,
          assigneeId: Number(document.getElementById('newCatAssignee').value),
          backupAssigneeId: Number(document.getElementById('newCatBackup').value),
          keywords: document.getElementById('newCatKeywords').value,
        }),
      });
      addCatForm.reset();
      addCatForm.classList.add('hidden');
      toast('Nové pravidlo automatického směrování bylo přidáno.');
      await refreshAll(state.selectedTicketId);
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  // Admin: Nastavení školy
  document.getElementById('settingsForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/api/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          helpdeskTitle: document.getElementById('setHelpdeskTitle').value,
          schoolName: document.getElementById('setSchoolName').value,
          helpdeskEmail: document.getElementById('setHelpdeskEmail').value,
        }),
      });
      toast('Nastavení školy a helpdesku bylo uloženo.');
      await refreshAll(state.selectedTicketId);
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  // Admin: Vyčistit všechny tikety a e-maily
  document.getElementById('btnResetDemo').addEventListener('click', async () => {
    if (!confirm('Opravdu chcete vymazat všechny tikety a e-maily a vrátit čistý stav?')) return;
    try {
      await api('/api/reset-demo', { method: 'POST' });
      state.selectedTicketId = null;
      state.selectedEmailId = null;
      toast('Všechny tikety a e-maily byly vyčištěny.');
      await refreshAll();
    } catch (err) {
      toast(err.message, 'error');
    }
  });
}

initEvents();
refreshAll().catch((err) => toast(err.message, 'error'));
