require('dotenv').config();
const express = require('express');
const path = require('path');
const { loadDb, saveDb, resetDb } = require('./src/db');
const { routeTicket } = require('./src/routing');
const {
  hashPassword,
  verifyPassword,
  createSession,
  revokeSession,
  revokeSessionsByAdminId,
  checkLoginRateLimit,
  recordFailedLogin,
  clearLoginFailures,
  extractToken,
  extractTeacherToken,
  getAuthenticatedAdmin,
  sanitizeAdmin,
  makeRequireAdmin,
  createTeacherOtp,
  verifyTeacherOtp,
  createTeacherSession,
  revokeTeacherSession,
  revokeTeacherSessionsById,
  sanitizeTeacher,
  getAuthenticatedTeacher,
  makeRequireTeacherOrAdmin,
} = require('./src/auth');
const {
  REPLY_DELIMITER,
  getConfig,
  getMailMode,
  resetTransporterCache,
  sendEmail,
  processInboundEmail,
  findMatchingTicket,
  startImapPoller,
} = require('./src/mailer');
const {
  getSlaSettings,
  computeTicketOverview,
  addNotification,
  getVisibleNotifications,
  formatDurationCzech,
  checkUnclosedTicketsAndRemind,
} = require('./src/notifications');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const requireAdmin = makeRequireAdmin(loadDb);
const requireTeacherOrAdmin = makeRequireTeacherOrAdmin(loadDb);

const AVATAR_COLORS = ['#1d63dc', '#0d9488', '#7c3aed', '#d97706', '#e11d48', '#0284c7', '#475569'];
const VALID_STATUSES = ['Nový', 'V řešení', 'Čeká na učitele', 'Vyřešeno'];
const VALID_PRIORITIES = ['Nízká', 'Normální', 'Vysoká'];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isValidEmail(email) {
  return EMAIL_RE.test(String(email || '').trim());
}

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});
app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/health', (req, res) => {
  res.json({ ok: true });
});

function enrichTicket(db, ticket, { includeInternal = true } = {}) {
  const assignee = db.employees.find((e) => e.id === ticket.assigneeId) || null;
  const category = db.categories.find((c) => c.id === ticket.categoryId);
  const messageCount = db.messages.filter(
    (m) => m.ticketId === ticket.id && (includeInternal || !m.isInternal)
  ).length;
  const overview = computeTicketOverview(db, ticket);
  return {
    ...ticket,
    categoryName: category ? category.name : ticket.categoryName,
    assignee,
    messageCount,
    checklist: includeInternal && Array.isArray(ticket.checklist) ? ticket.checklist : [],
    resolvedAt: ticket.resolvedAt || null,
    lastReminderAt: ticket.lastReminderAt || null,
    reminderCount: Number(ticket.reminderCount || 0),
    overview,
  };
}

function makeInitials(name) {
  const parts = String(name || '')
    .replace(/\b(Ing|Mgr|Bc|PhDr|RNDr|MUDr|Doc|Prof)\.\s*/gi, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }
  return String(name || '??').slice(0, 2).toUpperCase();
}

function sanitizePublicSettings(settings) {
  return {
    schoolName: settings?.schoolName || 'SPŠ dopravní Motol',
    helpdeskTitle: settings?.helpdeskTitle || 'SPŠD Helpdesk',
    helpdeskEmail: settings?.helpdeskEmail || 'podpora@sps-dopravni.cz',
  };
}

function sanitizeMailConfigForAdmin(db) {
  const cfg = getConfig(db);
  return {
    smtpHost: cfg.smtp.host,
    smtpPort: cfg.smtp.port,
    smtpSecure: cfg.smtp.secure,
    smtpUser: cfg.smtp.user,
    hasSmtpPass: Boolean(cfg.smtp.pass),
    imapHost: cfg.imap.host,
    imapPort: cfg.imap.port,
    imapSecure: cfg.imap.secure,
    imapUser: cfg.imap.user,
    hasImapPass: Boolean(cfg.imap.pass),
    imapPollSeconds: cfg.imap.pollSeconds,
    outlookCopyEmail: cfg.outlookCopyEmail,
  };
}

function isAllowedTeacherEmail(db, email) {
  const clean = String(email || '').trim().toLowerCase();
  return (db.teachers || []).find(
    (t) => t.active !== false && String(t.email || '').trim().toLowerCase() === clean
  );
}

// ==============================================================================
// API: Autentizace administrátora a učitelů (pouze povolené e-maily)
// ==============================================================================
app.post('/api/auth/login', (req, res) => {
  const clientKey = req.ip || 'unknown';
  const rateCheck = checkLoginRateLimit(clientKey);
  if (!rateCheck.allowed) {
    return res.status(429).json({
      error: `Příliš mnoho neúspěšných pokusů o přihlášení. Zkuste to znovu za ${rateCheck.retryAfterSec} s.`,
    });
  }

  const db = loadDb();
  const { username = '', password = '' } = req.body || {};
  const loginKey = String(username).trim().toLowerCase();

  const admin = (db.admins || []).find(
    (a) => a.username.toLowerCase() === loginKey || a.email.toLowerCase() === loginKey
  );

  if (!admin || !verifyPassword(password, admin.passwordHash)) {
    recordFailedLogin(clientKey);
    return res.status(401).json({ error: 'Neplatné uživatelské jméno nebo heslo.' });
  }

  clearLoginFailures(clientKey);
  const token = createSession(admin.id);
  res.json({
    token,
    admin: sanitizeAdmin(admin),
  });
});

app.post('/api/auth/logout', (req, res) => {
  revokeSession(extractToken(req));
  res.json({ ok: true });
});

app.get('/api/auth/me', (req, res) => {
  const db = loadDb();
  const admin = getAuthenticatedAdmin(req, db);
  const teacher = getAuthenticatedTeacher(req, db);
  res.json({ admin, teacher });
});

// Přihlášení učitele – Krok 1: ověření whitelistu a odeslání 6místného kódu na Outlook
app.post('/api/auth/teacher/request-code', async (req, res) => {
  try {
    const clientKey = `teacher-req:${req.ip || 'unknown'}`;
    const rateCheck = checkLoginRateLimit(clientKey);
    if (!rateCheck.allowed) {
      return res.status(429).json({
        error: `Příliš mnoho pokusů o přihlášení. Zkuste to znovu za ${rateCheck.retryAfterSec} s.`,
      });
    }

    const db = loadDb();
    const { email = '' } = req.body || {};
    const cleanEmail = String(email).trim().toLowerCase();
    if (!isValidEmail(cleanEmail)) {
      return res.status(400).json({ error: 'Zadejte prosím platnou e-mailovou adresu.' });
    }

    const teacher = isAllowedTeacherEmail(db, cleanEmail);
    if (!teacher) {
      recordFailedLogin(clientKey);
      return res.status(403).json({
        error:
          'Přístup zamítnut. Do Helpdesku se mohou přihlásit pouze povolení učitelé. Tento e-mail není na seznamu povolených účtů.',
      });
    }

    clearLoginFailures(clientKey);
    const code = createTeacherOtp(teacher);
    const mode = getMailMode(db);
    const emailRecord = await sendEmail(db, saveDb, {
      to: teacher.email,
      subject: `[${db.settings?.helpdeskTitle || 'SPŠD Helpdesk'}] Ověřovací kód pro přihlášení: ${code}`,
      body: `Dobrý den, ${teacher.name},\n\nváš jednorázový ověřovací kód pro přihlášení do školního Helpdesku je:\n\n${code}\n\nKód je platný 10 minut. Pokud jste o přihlášení nežádal(a), tento e-mail ignorujte.`,
      skipCopy: true,
    });

    const deliveredViaSmtp = Boolean(mode.smtpEnabled && emailRecord.delivered);
    res.json({
      ok: true,
      email: teacher.email,
      teacherName: teacher.name,
      deliveryMode: deliveredViaSmtp ? 'smtp' : 'demo',
      smtpError: emailRecord.smtpError || null,
      // V ostrém Outlook SMTP režimu kód do prohlížeče NEPOSÍLÁME – přijde jen na Outlook!
      demoCode: deliveredViaSmtp ? undefined : code,
    });
  } catch (err) {
    console.error('Chyba při odesílání ověřovacího kódu učiteli:', err);
    res.status(500).json({ error: 'Nepodařilo se odeslat ověřovací kód.' });
  }
});

// Přihlášení učitele – Krok 2: ověření 6místného kódu z Outlooku
app.post('/api/auth/teacher/verify-code', (req, res) => {
  const clientKey = `teacher-ver:${req.ip || 'unknown'}`;
  const rateCheck = checkLoginRateLimit(clientKey);
  if (!rateCheck.allowed) {
    return res.status(429).json({
      error: `Příliš mnoho chybných pokusů. Zkuste to znovu za ${rateCheck.retryAfterSec} s.`,
    });
  }

  const db = loadDb();
  const { email = '', code = '' } = req.body || {};
  const cleanEmail = String(email).trim().toLowerCase();
  const teacher = isAllowedTeacherEmail(db, cleanEmail);
  if (!teacher) {
    recordFailedLogin(clientKey);
    return res.status(403).json({
      error: 'Přístup zamítnut. Tento e-mail není na seznamu povolených učitelů.',
    });
  }

  const check = verifyTeacherOtp(cleanEmail, code);
  if (!check.ok) {
    recordFailedLogin(clientKey);
    return res.status(401).json({ error: check.error });
  }

  clearLoginFailures(clientKey);
  const token = createTeacherSession(teacher);
  res.json({
    token,
    teacher: sanitizeTeacher(teacher),
  });
});

app.post('/api/auth/teacher/logout', (req, res) => {
  revokeTeacherSession(extractTeacherToken(req));
  res.json({ ok: true });
});

// ==============================================================================
// API: Přehled stavu a konfigurace
// ==============================================================================
app.get('/api/bootstrap', (req, res) => {
  const db = loadDb();
  const currentAdmin = getAuthenticatedAdmin(req, db);
  const currentTeacher = getAuthenticatedTeacher(req, db);
  const publicSettings = sanitizePublicSettings(db.settings);
  const mailMode = getMailMode(db);

  // Nepřihlášený uživatel nevidí žádné tikety, zprávy ani e-maily
  if (!currentAdmin && !currentTeacher) {
    return res.json({
      authenticated: false,
      currentAdmin: null,
      currentTeacher: null,
      settings: publicSettings,
      mailMode,
      employees: [],
      categories: [],
      admins: [],
      teachers: [],
      mailConfig: null,
      tickets: [],
      emails: [],
      notifications: [],
      unreadNotificationsCount: 0,
      slaSettings: getSlaSettings(db),
      stats: {
        total: 0,
        open: 0,
        newCount: 0,
        resolved: 0,
        overdue: 0,
        needsAttention: 0,
        highPriority: 0,
        emailsCount: 0,
      },
    });
  }

  const isAdmin = Boolean(currentAdmin);
  const teacherEmailLower = currentTeacher ? currentTeacher.email.toLowerCase() : '';

  const visibleRawTickets = isAdmin
    ? db.tickets
    : db.tickets.filter((t) => String(t.teacherEmail || '').toLowerCase() === teacherEmailLower);

  const tickets = visibleRawTickets
    .map((t) => enrichTicket(db, t, { includeInternal: isAdmin }))
    .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));

  const visibleTicketIds = new Set(tickets.map((t) => t.id));
  const visibleEmails = isAdmin
    ? db.emails
    : db.emails.filter(
        (em) =>
          (em.ticketId && visibleTicketIds.has(em.ticketId)) ||
          String(em.to || '').toLowerCase() === teacherEmailLower ||
          String(em.from || '').toLowerCase() === teacherEmailLower
      );

  const notifications = getVisibleNotifications(db, { isAdmin, teacherEmail: teacherEmailLower });
  const unreadNotificationsCount = notifications.filter((n) => !n.read).length;

  res.json({
    authenticated: true,
    currentAdmin,
    currentTeacher,
    settings: publicSettings,
    slaSettings: getSlaSettings(db),
    mailMode,
    employees: db.employees,
    categories: db.categories,
    admins: isAdmin ? (db.admins || []).map(sanitizeAdmin) : [],
    teachers: isAdmin ? (db.teachers || []).map(sanitizeTeacher) : [],
    mailConfig: isAdmin ? sanitizeMailConfigForAdmin(db) : null,
    tickets,
    emails: visibleEmails,
    notifications,
    unreadNotificationsCount,
    stats: {
      total: tickets.length,
      open: tickets.filter((t) => t.status !== 'Vyřešeno').length,
      newCount: tickets.filter((t) => t.status === 'Nový').length,
      resolved: tickets.filter((t) => t.status === 'Vyřešeno').length,
      overdue: tickets.filter((t) => t.overview?.isOverdue).length,
      needsAttention: tickets.filter((t) => t.overview?.needsAttention).length,
      highPriority: tickets.filter((t) => t.status !== 'Vyřešeno' && t.priority === 'Vysoká').length,
      emailsCount: visibleEmails.length,
    },
  });
});

app.post('/api/routing/preview', requireTeacherOrAdmin, (req, res) => {
  const db = loadDb();
  const { title = '', description = '', categoryId = 'auto' } = req.body || {};
  const result = routeTicket(db, { title, description, categoryId });
  res.json(result);
});

// ==============================================================================
// API: Tikety a zprávy (Chat)
// ==============================================================================
app.get('/api/tickets/:id', requireTeacherOrAdmin, (req, res) => {
  const db = loadDb();
  const id = Number(req.params.id);
  const ticket = db.tickets.find((t) => t.id === id);
  if (!ticket) {
    return res.status(404).json({ error: 'Tiket nebyl nalezen.' });
  }
  if (
    !req.admin &&
    String(ticket.teacherEmail || '').toLowerCase() !== String(req.teacher.email || '').toLowerCase()
  ) {
    return res.status(403).json({ error: 'Nemáte oprávnění zobrazit cizí tiket.' });
  }
  const isAdmin = Boolean(req.admin);
  const messages = db.messages
    .filter((m) => m.ticketId === id && (isAdmin || !m.isInternal))
    .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

  res.json({
    ticket: enrichTicket(db, ticket, { includeInternal: isAdmin }),
    messages,
  });
});

app.post('/api/tickets', requireTeacherOrAdmin, async (req, res) => {
  try {
    const db = loadDb();
    const {
      title,
      description,
      teacherName,
      teacherEmail,
      room = '',
      categoryId = 'auto',
      priority = 'Normální',
    } = req.body || {};

    // Přihlášený učitel (ne-admin) může zakládat tikety jen pod svým ověřeným e-mailem
    const effectiveTeacherEmail = !req.admin && req.teacher ? req.teacher.email : teacherEmail;
    const effectiveTeacherName =
      !req.admin && req.teacher
        ? String(teacherName || req.teacher.name || '').trim()
        : String(teacherName || '').trim();

    if (!title?.trim() || !description?.trim() || !effectiveTeacherName || !effectiveTeacherEmail?.trim()) {
      return res.status(400).json({
        error: 'Vyplňte prosím jméno učitele, e-mail, předmět i popis problému.',
      });
    }
    if (!isValidEmail(effectiveTeacherEmail)) {
      return res.status(400).json({ error: 'Zadejte prosím platnou e-mailovou adresu učitele.' });
    }

    const routing = routeTicket(db, { title, description, categoryId });
    const nowIso = new Date().toISOString();

    const ticket = {
      id: db.nextTicketId++,
      title: title.trim(),
      description: description.trim(),
      teacherName: effectiveTeacherName,
      teacherEmail: effectiveTeacherEmail.trim(),
      room: room.trim() || 'Neuvedeno',
      categoryId: routing.category.id,
      categoryName: routing.category.name,
      assigneeId: routing.assignee.id,
      status: 'Nový',
      priority: ['Nízká', 'Normální', 'Vysoká'].includes(priority) ? priority : 'Normální',
      source: 'Web',
      routingReason: routing.reason,
      checklist: [],
      resolvedAt: null,
      lastReminderAt: null,
      reminderCount: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    db.tickets.unshift(ticket);

    db.messages.push({
      id: db.nextMessageId++,
      ticketId: ticket.id,
      authorName: ticket.teacherName,
      authorEmail: ticket.teacherEmail,
      authorType: 'teacher',
      channel: 'Web',
      body: ticket.description,
      sentToEmail: false,
      createdAt: nowIso,
    });

    db.messages.push({
      id: db.nextMessageId++,
      ticketId: ticket.id,
      authorName: 'Systém',
      authorEmail: getMailMode(db).helpdeskEmail,
      authorType: 'system',
      channel: 'Systém',
      body: `Tiket #${ticket.id} byl automaticky zařazen do kategorie „${routing.category.name}“ a přiřazen řešiteli ${routing.assignee.name}. (${routing.reason})`,
      sentToEmail: false,
      createdAt: nowIso,
    });

    addNotification(db, null, {
      type: 'new_ticket',
      severity: ticket.priority === 'Vysoká' ? 'danger' : 'info',
      title: `Nový tiket #${ticket.id} (${ticket.priority})`,
      message: `${ticket.teacherName}: ${ticket.title} → přiřazeno: ${routing.assignee.name}`,
      ticketId: ticket.id,
      audience: 'all',
      teacherEmail: ticket.teacherEmail,
    });

    saveDb();

    await sendEmail(db, saveDb, {
      to: ticket.teacherEmail,
      subject: `[Tiket #${ticket.id}] ${ticket.title}`,
      body: `${REPLY_DELIMITER}\n\nDobrý den,\nváš požadavek byl přijat pod číslem #${ticket.id} a automaticky přiřazen řešiteli: ${routing.assignee.name} (${routing.category.name}).\nUčebna / místo: ${ticket.room}\n\nPro doplnění informací můžete psát do webového chatu nebo jednoduše odpovědět na tento e-mail (zachovejte prosím předmět).`,
      ticketId: ticket.id,
    });

    if (routing.assignee && routing.assignee.email) {
      await sendEmail(db, saveDb, {
        to: routing.assignee.email,
        subject: `[Tiket #${ticket.id}] ${ticket.title}`,
        body: `${REPLY_DELIMITER}\n\nDobrý den,\nbyl vám automaticky přiřazen nový tiket #${ticket.id}.\n\nZadavatel: ${ticket.teacherName} (${ticket.teacherEmail})\nUčebna / místo: ${ticket.room}\nPriorita: ${ticket.priority}\nDůvod přiřazení: ${routing.reason}\n\nPopis:\n${ticket.description}\n\nMůžete odpovědět přímo na tento e-mail (nad čáru nahoře) – vaše odpověď se automaticky zapíše do tiketu #${ticket.id} a odešle se učiteli.`,
        ticketId: ticket.id,
      });
    }

    res.status(201).json({
      ticket: enrichTicket(db, ticket),
      routing,
    });
  } catch (err) {
    console.error('Chyba při vytváření tiketu:', err);
    res.status(500).json({ error: 'Nepodařilo se uložit tiket.' });
  }
});

app.post('/api/tickets/:id/messages', requireTeacherOrAdmin, async (req, res) => {
  try {
    const db = loadDb();
    const id = Number(req.params.id);
    const ticket = db.tickets.find((t) => t.id === id);
    if (!ticket) {
      return res.status(404).json({ error: 'Tiket nebyl nalezen.' });
    }
    if (
      !req.admin &&
      String(ticket.teacherEmail || '').toLowerCase() !== String(req.teacher.email || '').toLowerCase()
    ) {
      return res.status(403).json({ error: 'Nemáte oprávnění psát do cizího tiketu.' });
    }

    const { body, authorType = 'staff', sendEmailCopy = true, isInternal = false } = req.body || {};
    if (!body || !String(body).trim()) {
      return res.status(400).json({ error: 'Text zprávy nemůže být prázdný.' });
    }
    const effectiveAuthorType = !req.admin ? 'teacher' : authorType;
    if (effectiveAuthorType !== 'staff' && effectiveAuthorType !== 'teacher') {
      return res.status(400).json({ error: 'Neplatný typ autora zprávy.' });
    }

    const nowIso = new Date().toISOString();
    const assignee = db.employees.find((e) => e.id === ticket.assigneeId) || db.employees[0] || {
      name: 'Podpora',
      email: getMailMode(db).helpdeskEmail,
    };
    const isStaff = effectiveAuthorType === 'staff';
    const internalNote = Boolean(req.admin && isStaff && isInternal);

    const message = {
      id: db.nextMessageId++,
      ticketId: ticket.id,
      authorName: isStaff ? assignee.name : ticket.teacherName,
      authorEmail: isStaff ? assignee.email : ticket.teacherEmail,
      authorType: isStaff ? 'staff' : 'teacher',
      channel: internalNote ? 'Interní' : 'Web',
      body: String(body).trim(),
      isInternal: internalNote,
      sentToEmail: !internalNote && isStaff && Boolean(sendEmailCopy),
      createdAt: nowIso,
    };

    db.messages.push(message);
    ticket.updatedAt = nowIso;

    if (!internalNote) {
      if (isStaff && ticket.status === 'Nový') {
        ticket.status = 'V řešení';
      } else if (!isStaff && (ticket.status === 'Čeká na učitele' || ticket.status === 'Vyřešeno')) {
        ticket.status = 'V řešení';
        ticket.resolvedAt = null;
      }

      addNotification(db, null, {
        type: 'reply',
        severity: isStaff ? 'info' : 'warning',
        title: isStaff
          ? `Řešitel odpověděl v tiketu #${ticket.id}`
          : `Nová zpráva učitele v tiketu #${ticket.id}`,
        message: `${message.authorName}: ${message.body.slice(0, 120)}${message.body.length > 120 ? '…' : ''}`,
        ticketId: ticket.id,
        audience: 'all',
        teacherEmail: ticket.teacherEmail,
      });
    }

    saveDb();

    let emailRecord = null;
    if (!internalNote && isStaff && sendEmailCopy) {
      emailRecord = await sendEmail(db, saveDb, {
        to: ticket.teacherEmail,
        subject: `Re: [Tiket #${ticket.id}] ${ticket.title}`,
        body: `${REPLY_DELIMITER}\n\nDobrý den,\nřešitel ${assignee.name} přidal odpověď k vašemu tiketu #${ticket.id}:\n\n„${message.body}“\n\nAktuální stav tiketu: ${ticket.status}\nPro odpověď stačí odepsat na tento e-mail (nad čáru nahoře).`,
        ticketId: ticket.id,
      });
    } else if (!internalNote && !isStaff && assignee && assignee.email) {
      emailRecord = await sendEmail(db, saveDb, {
        to: assignee.email,
        subject: `Re: [Tiket #${ticket.id}] ${ticket.title}`,
        body: `${REPLY_DELIMITER}\n\nDobrý den,\nučitel ${ticket.teacherName} napsal novou zprávu do tiketu #${ticket.id}:\n\n„${message.body}“\n\nMůžete odpovědět přímo na tento e-mail (nad čáru nahoře) – vaše odpověď se zapíše do tiketu #${ticket.id} a přepošle se učiteli.`,
        ticketId: ticket.id,
      });
    }

    res.status(201).json({
      message,
      ticket: enrichTicket(db, ticket, { includeInternal: Boolean(req.admin) }),
      email: emailRecord,
    });
  } catch (err) {
    console.error('Chyba při odesílání zprávy:', err);
    res.status(500).json({ error: 'Nepodařilo se uložit zprávu.' });
  }
});

app.patch('/api/tickets/:id', requireAdmin, async (req, res) => {
  try {
    const db = loadDb();
    const id = Number(req.params.id);
    const ticket = db.tickets.find((t) => t.id === id);
    if (!ticket) {
      return res.status(404).json({ error: 'Tiket nebyl nalezen.' });
    }

    const { status, priority, assigneeId, checklist } = req.body || {};
    if (status !== undefined && !VALID_STATUSES.includes(status)) {
      return res.status(400).json({ error: 'Neplatný stav tiketu.' });
    }
    if (priority !== undefined && !VALID_PRIORITIES.includes(priority)) {
      return res.status(400).json({ error: 'Neplatná priorita tiketu.' });
    }
    if (checklist !== undefined && !Array.isArray(checklist)) {
      return res.status(400).json({ error: 'Neplatný formát kontrolního seznamu.' });
    }

    let newAssignee = null;
    if (assigneeId !== undefined) {
      newAssignee = db.employees.find((e) => e.id === Number(assigneeId));
      if (!newAssignee) {
        return res.status(400).json({ error: 'Vybraný řešitel neexistuje.' });
      }
    }

    const nowIso = new Date().toISOString();
    const changes = [];
    let resolvedNow = false;
    let reassignedTo = null;
    let checklistChanged = false;

    if (status && status !== ticket.status) {
      const oldStatus = ticket.status;
      ticket.status = status;
      changes.push(`stav změněn z „${oldStatus}“ na „${status}“`);
      if (status === 'Vyřešeno') {
        resolvedNow = true;
        ticket.resolvedAt = nowIso;
      } else if (oldStatus === 'Vyřešeno') {
        ticket.resolvedAt = null;
      }
    }

    if (priority && priority !== ticket.priority) {
      ticket.priority = priority;
      changes.push(`priorita změněna na „${priority}“`);
    }

    if (newAssignee && newAssignee.id !== Number(ticket.assigneeId)) {
      ticket.assigneeId = newAssignee.id;
      changes.push(`řešitel ručně přepnut na ${newAssignee.name}`);
      reassignedTo = newAssignee;
    }

    if (checklist !== undefined) {
      ticket.checklist = checklist
        .map((item, idx) => ({
          id: String(item?.id || `step-${Date.now()}-${idx}`),
          text: String(item?.text || '').trim().slice(0, 200),
          done: Boolean(item?.done),
        }))
        .filter((item) => item.text.length > 0);
      checklistChanged = true;
    }

    if (changes.length > 0) {
      ticket.updatedAt = nowIso;
      db.messages.push({
        id: db.nextMessageId++,
        ticketId: ticket.id,
        authorName: 'Systém',
        authorEmail: getMailMode(db).helpdeskEmail,
        authorType: 'system',
        channel: 'Systém',
        body: `Aktualizace tiketu: ${changes.join(', ')}.`,
        sentToEmail: false,
        createdAt: nowIso,
      });
      addNotification(db, null, {
        type: resolvedNow ? 'status' : reassignedTo ? 'assigned' : 'status',
        severity: resolvedNow ? 'success' : 'info',
        title: resolvedNow
          ? `Tiket #${ticket.id} byl vyřešen`
          : `Aktualizace tiketu #${ticket.id}`,
        message: `${ticket.title} – ${changes.join(', ')}.`,
        ticketId: ticket.id,
        audience: 'all',
        teacherEmail: ticket.teacherEmail,
      });
      saveDb();
    } else if (checklistChanged) {
      ticket.updatedAt = nowIso;
      saveDb();
    }

    if (resolvedNow) {
      await sendEmail(db, saveDb, {
        to: ticket.teacherEmail,
        subject: `Re: [Tiket #${ticket.id}] ${ticket.title} (Vyřešeno)`,
        body: `${REPLY_DELIMITER}\n\nDobrý den,\nváš tiket #${ticket.id} („${ticket.title}“) byl označen jako Vyřešeno.\n\nPokud problém přetrvává, stačí odpovědět na tento e-mail a tiket se automaticky znovu otevře.`,
        ticketId: ticket.id,
      });
    }

    if (reassignedTo && reassignedTo.email) {
      await sendEmail(db, saveDb, {
        to: reassignedTo.email,
        subject: `[Tiket #${ticket.id}] ${ticket.title}`,
        body: `${REPLY_DELIMITER}\n\nDobrý den,\nbyl vám předán tiket #${ticket.id} od ${ticket.teacherName} (${ticket.teacherEmail}).\nUčebna / místo: ${ticket.room}\nStav: ${ticket.status} · Priorita: ${ticket.priority}\n\nMůžete odpovědět přímo na tento e-mail (nad čáru nahoře) nebo v Helpdesku – vaše odpověď se zapíše do tiketu #${ticket.id} a odešle se učiteli.`,
        ticketId: ticket.id,
      });
    }

    res.json({ ticket: enrichTicket(db, ticket) });
  } catch (err) {
    console.error('Chyba při aktualizaci tiketu:', err);
    res.status(500).json({ error: 'Nepodařilo se aktualizovat tiket.' });
  }
});

// Ruční upomínka (připomínka neuzavřeného tiketu) – Admin i Učitel (u vlastního tiketu)
app.post('/api/tickets/:id/remind', requireTeacherOrAdmin, async (req, res) => {
  try {
    const db = loadDb();
    const id = Number(req.params.id);
    const ticket = db.tickets.find((t) => t.id === id);
    if (!ticket) {
      return res.status(404).json({ error: 'Tiket nebyl nalezen.' });
    }
    if (
      !req.admin &&
      String(ticket.teacherEmail || '').toLowerCase() !== String(req.teacher.email || '').toLowerCase()
    ) {
      return res.status(403).json({ error: 'Nemáte oprávnění poslat upomínku k cizímu tiketu.' });
    }
    if (ticket.status === 'Vyřešeno') {
      return res.status(400).json({ error: 'Tiket už je vyřešený a uzavřený.' });
    }

    const nowIso = new Date().toISOString();
    const overview = computeTicketOverview(db, ticket);
    const assignee = db.employees.find((e) => e.id === ticket.assigneeId) || null;
    const isAdminAction = Boolean(req.admin);
    const targetTeacher = isAdminAction && ticket.status === 'Čeká na učitele';
    const actorName = isAdminAction ? req.admin.name : req.teacher.name;
    const ageStr = formatDurationCzech(overview.ageMinutes);

    ticket.lastReminderAt = nowIso;
    ticket.reminderCount = Number(ticket.reminderCount || 0) + 1;
    ticket.updatedAt = nowIso;

    const noteText = targetTeacher
      ? `Odeslána upomínka učiteli (${ticket.teacherName}) – tiket #${ticket.id} stále není uzavřen (čeká na doplnění od učitele, otevřený ${ageStr}).`
      : `Odeslána upomínka k neuzavřenému tiketu #${ticket.id} pro řešitele ${assignee ? assignee.name : 'podporu'} (vyžádal: ${actorName}, otevřený ${ageStr}).`;

    db.messages.push({
      id: db.nextMessageId++,
      ticketId: ticket.id,
      authorName: 'Systém',
      authorEmail: getMailMode(db).helpdeskEmail,
      authorType: 'system',
      channel: 'Systém',
      body: noteText,
      sentToEmail: false,
      createdAt: nowIso,
    });

    addNotification(db, null, {
      type: 'nudge',
      severity: 'warning',
      title: `Upomínka: neuzavřený tiket #${ticket.id}`,
      message: noteText,
      ticketId: ticket.id,
      audience: 'all',
      teacherEmail: ticket.teacherEmail,
    });

    saveDb();

    let emailRecord = null;
    if (targetTeacher && ticket.teacherEmail) {
      emailRecord = await sendEmail(db, saveDb, {
        to: ticket.teacherEmail,
        subject: `[Připomínka – Neuzavřený tiket #${ticket.id}] ${ticket.title}`,
        body: `${REPLY_DELIMITER}\n\nDobrý den, ${ticket.teacherName},\n\nváš tiket #${ticket.id} („${ticket.title}“) stále není uzavřen a čeká na vaše doplnění nebo potvrzení.\n\nOtevřený již: ${ageStr}\nŘešitel: ${assignee ? assignee.name : 'IT podpora'}\n\nStačí odpovědět na tento e-mail (nad čáru nahoře) a tiket posuneme k vyřešení.`,
        ticketId: ticket.id,
      });
    } else if (assignee && assignee.email) {
      emailRecord = await sendEmail(db, saveDb, {
        to: assignee.email,
        subject: `[Upomínka – Neuzavřený tiket #${ticket.id}] ${ticket.title}`,
        body: `${REPLY_DELIMITER}\n\nDobrý den, ${assignee.name},\n\n${actorName} posílá připomínku k neuzavřenému tiketu #${ticket.id} („${ticket.title}“).\n\nStav: ${ticket.status} · Priorita: ${ticket.priority}\nOtevřený již: ${ageStr}\nZadavatel: ${ticket.teacherName} (${ticket.teacherEmail})\nUčebna / místo: ${ticket.room}\n\nProsíme o reakci v Helpdesku nebo přímou odpovědí na tento e-mail.`,
        ticketId: ticket.id,
      });
    }

    res.json({
      ok: true,
      ticket: enrichTicket(db, ticket, { includeInternal: isAdminAction }),
      email: emailRecord,
      target: targetTeacher ? 'teacher' : 'assignee',
    });
  } catch (err) {
    console.error('Chyba při odesílání upomínky:', err);
    res.status(500).json({ error: 'Nepodařilo se odeslat upomínku.' });
  }
});

// Oznámení: označit jako přečtené
app.post('/api/notifications/read', requireTeacherOrAdmin, (req, res) => {
  const db = loadDb();
  const isAdmin = Boolean(req.admin);
  const teacherEmailLower = req.teacher ? req.teacher.email.toLowerCase() : '';
  const { id = null, all = false } = req.body || {};

  let changed = false;
  (db.notifications || []).forEach((n) => {
    const visible = isAdmin
      ? n.audience === 'all' || n.audience === 'admin'
      : n.audience !== 'admin' && n.teacherEmail === teacherEmailLower;
    if (!visible) return;
    if (all || Number(n.id) === Number(id)) {
      if (isAdmin && !n.readByAdmin) {
        n.readByAdmin = true;
        changed = true;
      } else if (!isAdmin && !n.readByTeacher) {
        n.readByTeacher = true;
        changed = true;
      }
    }
  });
  if (changed) saveDb();

  const notifications = getVisibleNotifications(db, { isAdmin, teacherEmail: teacherEmailLower });
  res.json({
    ok: true,
    unreadNotificationsCount: notifications.filter((n) => !n.read).length,
  });
});

// Kontrola neuzavřených tiketů a odeslání připomínek (Admin)
app.post('/api/notifications/check-unclosed', requireAdmin, async (req, res) => {
  try {
    const db = loadDb();
    const force = Boolean(req.body?.force);
    const result = await checkUnclosedTicketsAndRemind(db, saveDb, sendEmail, { force });
    res.json({ ok: true, ...result });
  } catch (err) {
    console.error('Chyba při kontrole neuzavřených tiketů:', err);
    res.status(500).json({ error: 'Nepodařilo se zkontrolovat neuzavřené tikety.' });
  }
});

// Nastavení SLA limitů a automatických připomínek (Admin)
app.patch('/api/settings/sla', requireAdmin, (req, res) => {
  const db = loadDb();
  if (!db.settings.sla) db.settings.sla = getSlaSettings(db);
  const { highHours, normalHours, lowHours, reminderIntervalHours, autoReminderEnabled } = req.body || {};

  if (highHours !== undefined) db.settings.sla.highHours = Math.max(1, Math.min(720, Number(highHours) || 4));
  if (normalHours !== undefined) db.settings.sla.normalHours = Math.max(1, Math.min(720, Number(normalHours) || 24));
  if (lowHours !== undefined) db.settings.sla.lowHours = Math.max(1, Math.min(720, Number(lowHours) || 72));
  if (reminderIntervalHours !== undefined) {
    db.settings.sla.reminderIntervalHours = Math.max(1, Math.min(720, Number(reminderIntervalHours) || 24));
  }
  if (typeof autoReminderEnabled === 'boolean') {
    db.settings.sla.autoReminderEnabled = autoReminderEnabled;
  }

  saveDb();
  res.json({ slaSettings: getSlaSettings(db) });
});

// Smazání tiketu – pouze Admin
app.delete('/api/tickets/:id', requireAdmin, (req, res) => {
  const db = loadDb();
  const id = Number(req.params.id);
  const idx = db.tickets.findIndex((t) => t.id === id);
  if (idx === -1) return res.status(404).json({ error: 'Tiket nebyl nalezen.' });

  db.tickets.splice(idx, 1);
  db.messages = db.messages.filter((m) => m.ticketId !== id);
  db.emails.forEach((em) => {
    if (em.ticketId === id) em.ticketId = null;
  });
  db.notifications = (db.notifications || []).filter((n) => n.ticketId !== id);
  saveDb();
  res.json({ ok: true });
});

// ==============================================================================
// API: E-mailová brána (Simulátor příchozího e-mailu)
// ==============================================================================
app.post('/api/emails/simulate-inbound', requireTeacherOrAdmin, async (req, res) => {
  try {
    const db = loadDb();
    const { fromEmail, fromName, subject, body, inReplyTo = null, references = [] } = req.body || {};
    const effectiveFromEmail = !req.admin && req.teacher ? req.teacher.email : fromEmail;
    const effectiveFromName =
      !req.admin && req.teacher ? String(fromName || req.teacher.name || '').trim() : fromName;
    if (!effectiveFromEmail?.trim() || !body?.trim()) {
      return res.status(400).json({ error: 'Zadejte prosím e-mail odesílatele a text zprávy.' });
    }
    if (!isValidEmail(effectiveFromEmail)) {
      return res.status(400).json({ error: 'Zadejte prosím platnou e-mailovou adresu odesílatele.' });
    }
    if (!req.admin && req.teacher) {
      const targetTicket = findMatchingTicket(db, {
        subject,
        fromEmail: effectiveFromEmail,
        inReplyTo,
        references,
      });
      if (
        targetTicket &&
        String(targetTicket.teacherEmail || '').trim().toLowerCase() !==
          String(req.teacher.email || '').trim().toLowerCase()
      ) {
        return res.status(403).json({ error: 'Nemáte oprávnění odpovídat do cizího tiketu.' });
      }
    }
    const result = await processInboundEmail(db, saveDb, {
      fromEmail: effectiveFromEmail,
      fromName: effectiveFromName,
      subject,
      body,
      inReplyTo,
      references,
    });
    res.json(result);
  } catch (err) {
    console.error('Chyba při zpracování příchozího e-mailu:', err);
    res.status(500).json({ error: 'Nepodařilo se zpracovat e-mail.' });
  }
});

// ==============================================================================
// API: ADMINISTRACE (Všechny níže uvedené endpointy vyžadují přihlášení Admina)
// ==============================================================================

// 1. Nastavení školy / helpdesku a Outlook SMTP/IMAP
app.patch('/api/settings', requireAdmin, (req, res) => {
  const db = loadDb();
  const { schoolName, helpdeskTitle, helpdeskEmail } = req.body || {};
  if (helpdeskEmail?.trim() && !isValidEmail(helpdeskEmail)) {
    return res.status(400).json({ error: 'Zadejte prosím platnou e-mailovou adresu podpory.' });
  }
  if (schoolName?.trim()) db.settings.schoolName = schoolName.trim();
  if (helpdeskTitle?.trim()) db.settings.helpdeskTitle = helpdeskTitle.trim();
  if (helpdeskEmail?.trim()) db.settings.helpdeskEmail = helpdeskEmail.trim();
  saveDb();
  res.json({ settings: sanitizePublicSettings(db.settings) });
});

app.patch('/api/settings/mail', requireAdmin, (req, res) => {
  const db = loadDb();
  if (!db.settings.mail) db.settings.mail = {};
  const m = db.settings.mail;
  const {
    smtpHost,
    smtpPort,
    smtpSecure,
    smtpUser,
    smtpPass,
    imapHost,
    imapPort,
    imapSecure,
    imapUser,
    imapPass,
    imapPollSeconds,
    outlookCopyEmail,
  } = req.body || {};

  if (outlookCopyEmail !== undefined) {
    const cleanCopy = String(outlookCopyEmail || '').trim();
    if (cleanCopy && !isValidEmail(cleanCopy)) {
      return res.status(400).json({ error: 'Zadejte prosím platnou Outlook adresu pro kopie e-mailů.' });
    }
    m.outlookCopyEmail = cleanCopy;
  }
  if (smtpHost !== undefined) m.smtpHost = String(smtpHost || '').trim();
  if (smtpPort !== undefined) m.smtpPort = Number(smtpPort) || 587;
  if (typeof smtpSecure === 'boolean') m.smtpSecure = smtpSecure;
  if (smtpUser !== undefined) m.smtpUser = String(smtpUser || '').trim();
  if (typeof smtpPass === 'string' && smtpPass.length > 0) m.smtpPass = smtpPass;

  if (imapHost !== undefined) m.imapHost = String(imapHost || '').trim();
  if (imapPort !== undefined) m.imapPort = Number(imapPort) || 993;
  if (typeof imapSecure === 'boolean') m.imapSecure = imapSecure;
  if (imapUser !== undefined) m.imapUser = String(imapUser || '').trim();
  if (typeof imapPass === 'string' && imapPass.length > 0) m.imapPass = imapPass;
  if (imapPollSeconds !== undefined) m.imapPollSeconds = Math.max(15, Number(imapPollSeconds) || 30);

  saveDb();
  resetTransporterCache();

  if (imapTimer) {
    clearInterval(imapTimer);
    imapTimer = null;
  }
  imapTimer = startImapPoller(loadDb, saveDb);

  res.json({
    mailMode: getMailMode(db),
    mailConfig: sanitizeMailConfigForAdmin(db),
  });
});

app.post('/api/settings/test-email', requireAdmin, async (req, res) => {
  try {
    const db = loadDb();
    const { to } = req.body || {};
    if (!isValidEmail(to)) {
      return res.status(400).json({ error: 'Zadejte prosím platnou cílovou Outlook adresu pro test.' });
    }
    const mode = getMailMode(db);
    if (!mode.smtpEnabled) {
      return res.status(400).json({
        error: 'Nejdříve vyplňte a uložte Outlook SMTP údaje (server, účet a heslo / heslo aplikace).',
      });
    }
    const record = await sendEmail(db, saveDb, {
      to: String(to).trim(),
      subject: `[Test Outlook] ${db.settings?.helpdeskTitle || 'SPŠD Helpdesk'} – propojení funguje`,
      body: `Dobrý den,\n\ntoto je testovací e-mail ze školního Helpdesku (${db.settings?.schoolName || 'SPŠ dopravní Motol'}).\nPropojení s Outlookem (SMTP: ${mode.smtpHost}) funguje správně!\n\nOd teď budou na Outlook chodit ověřovací kódy učitelů i oznámení o tiketech.`,
      skipCopy: true,
    });
    if (!record.delivered) {
      return res.status(502).json({
        error: `Outlook SMTP odmítl odeslání: ${record.smtpError || 'Neznámá chyba'}`,
        email: record,
      });
    }
    res.json({ ok: true, email: record });
  } catch (err) {
    res.status(500).json({ error: `Chyba při testování e-mailu: ${err.message}` });
  }
});

// 1b. Správa povolených učitelů (whitelist pro přihlášení)
app.get('/api/teachers', requireAdmin, (req, res) => {
  const db = loadDb();
  res.json({ teachers: (db.teachers || []).map(sanitizeTeacher) });
});

app.post('/api/teachers', requireAdmin, (req, res) => {
  const db = loadDb();
  const { name, email } = req.body || {};
  if (!name?.trim() || !email?.trim()) {
    return res.status(400).json({ error: 'Vyplňte prosím jméno a e-mail učitele.' });
  }
  if (!isValidEmail(email)) {
    return res.status(400).json({ error: 'Zadejte prosím platnou e-mailovou adresu učitele.' });
  }
  const cleanEmail = email.trim().toLowerCase();
  if ((db.teachers || []).some((t) => String(t.email || '').toLowerCase() === cleanEmail)) {
    return res.status(409).json({ error: 'Tento učitelský e-mail už je na seznamu povolených.' });
  }
  const teacher = {
    id: db.nextTeacherId++,
    name: name.trim(),
    email: cleanEmail,
    active: true,
    createdAt: new Date().toISOString(),
  };
  db.teachers.push(teacher);
  saveDb();
  res.status(201).json({ teacher: sanitizeTeacher(teacher) });
});

app.patch('/api/teachers/:id', requireAdmin, (req, res) => {
  const db = loadDb();
  const teacher = (db.teachers || []).find((t) => t.id === Number(req.params.id));
  if (!teacher) return res.status(404).json({ error: 'Učitel nebyl nalezen.' });

  if (req.body.email !== undefined) {
    const cleanEmail = String(req.body.email).trim().toLowerCase();
    if (!isValidEmail(cleanEmail)) {
      return res.status(400).json({ error: 'Zadejte prosím platnou e-mailovou adresu.' });
    }
    if (db.teachers.some((t) => t.id !== teacher.id && String(t.email || '').toLowerCase() === cleanEmail)) {
      return res.status(409).json({ error: 'Jiný záznam už tento e-mail používá.' });
    }
    teacher.email = cleanEmail;
  }
  if (req.body.name?.trim()) teacher.name = req.body.name.trim();
  if (typeof req.body.active === 'boolean') {
    teacher.active = req.body.active;
    if (!teacher.active) revokeTeacherSessionsById(teacher.id);
  }
  saveDb();
  res.json({ teacher: sanitizeTeacher(teacher) });
});

app.delete('/api/teachers/:id', requireAdmin, (req, res) => {
  const db = loadDb();
  const id = Number(req.params.id);
  const idx = (db.teachers || []).findIndex((t) => t.id === id);
  if (idx === -1) return res.status(404).json({ error: 'Učitel nebyl nalezen.' });
  db.teachers.splice(idx, 1);
  revokeTeacherSessionsById(id);
  saveDb();
  res.json({ ok: true });
});

// 2. Správa administrátorů (přidávání dalších adminů, změna hesla, mazání)
app.get('/api/admins', requireAdmin, (req, res) => {
  const db = loadDb();
  res.json({ admins: (db.admins || []).map(sanitizeAdmin) });
});

app.post('/api/admins', requireAdmin, (req, res) => {
  const db = loadDb();
  const { name, username, email, password } = req.body || {};
  if (!name?.trim() || !username?.trim() || !email?.trim() || !password || String(password).length < 4) {
    return res.status(400).json({
      error: 'Vyplňte jméno, přihlašovací jméno, e-mail a heslo (min. 4 znaky).',
    });
  }
  if (!isValidEmail(email)) {
    return res.status(400).json({ error: 'Zadejte prosím platnou e-mailovou adresu administrátora.' });
  }
  const cleanUser = username.trim().toLowerCase();
  const cleanEmail = email.trim().toLowerCase();
  const exists = db.admins.some(
    (a) => a.username.toLowerCase() === cleanUser || a.email.toLowerCase() === cleanEmail
  );
  if (exists) {
    return res.status(409).json({
      error: 'Administrátor s tímto uživatelským jménem nebo e-mailem už existuje.',
    });
  }

  const newAdmin = {
    id: db.nextAdminId++,
    name: name.trim(),
    username: username.trim(),
    email: cleanEmail,
    passwordHash: hashPassword(password),
    createdAt: new Date().toISOString(),
  };
  db.admins.push(newAdmin);
  saveDb();
  res.status(201).json({ admin: sanitizeAdmin(newAdmin) });
});

app.patch('/api/admins/:id/password', requireAdmin, (req, res) => {
  const db = loadDb();
  const admin = db.admins.find((a) => a.id === Number(req.params.id));
  if (!admin) return res.status(404).json({ error: 'Administrátor nebyl nalezen.' });
  const { newPassword } = req.body || {};
  if (!newPassword || String(newPassword).length < 4) {
    return res.status(400).json({ error: 'Nové heslo musí mít alespoň 4 znaky.' });
  }
  admin.passwordHash = hashPassword(newPassword);
  revokeSessionsByAdminId(admin.id, extractToken(req));
  saveDb();
  res.json({ ok: true });
});

app.delete('/api/admins/:id', requireAdmin, (req, res) => {
  const db = loadDb();
  const id = Number(req.params.id);
  if (db.admins.length <= 1) {
    return res.status(400).json({ error: 'Nelze smazat posledního administrátora v systému.' });
  }
  if (id === req.admin.id) {
    return res.status(400).json({ error: 'Nemůžete smazat svůj vlastní právě přihlášený účet.' });
  }
  const idx = db.admins.findIndex((a) => a.id === id);
  if (idx === -1) return res.status(404).json({ error: 'Administrátor nebyl nalezen.' });
  db.admins.splice(idx, 1);
  revokeSessionsByAdminId(id);
  saveDb();
  res.json({ ok: true });
});

// 3. Správa zaměstnanců / řešitelů
app.post('/api/employees', requireAdmin, (req, res) => {
  const db = loadDb();
  const { name, role, email } = req.body || {};
  if (!name?.trim() || !role?.trim() || !email?.trim()) {
    return res.status(400).json({ error: 'Vyplňte jméno, pozici/specializaci a e-mail zaměstnance.' });
  }
  if (!isValidEmail(email)) {
    return res.status(400).json({ error: 'Zadejte prosím platnou e-mailovou adresu zaměstnance.' });
  }
  const cleanEmail = email.trim().toLowerCase();
  if (db.employees.some((e) => e.email.toLowerCase() === cleanEmail)) {
    return res.status(409).json({ error: 'Zaměstnanec s tímto e-mailem už v týmu existuje.' });
  }
  const emp = {
    id: db.nextEmployeeId++,
    name: name.trim(),
    role: role.trim(),
    email: cleanEmail,
    initials: makeInitials(name),
    color: AVATAR_COLORS[db.employees.length % AVATAR_COLORS.length],
    outOfOffice: false,
  };
  db.employees.push(emp);
  saveDb();
  res.status(201).json({ employee: emp });
});

app.patch('/api/employees/:id', requireAdmin, (req, res) => {
  const db = loadDb();
  const emp = db.employees.find((e) => e.id === Number(req.params.id));
  if (!emp) return res.status(404).json({ error: 'Zaměstnanec nebyl nalezen.' });

  if (req.body.email !== undefined) {
    const cleanEmail = String(req.body.email).trim().toLowerCase();
    if (!isValidEmail(cleanEmail)) {
      return res.status(400).json({ error: 'Zadejte prosím platnou e-mailovou adresu zaměstnance.' });
    }
    if (db.employees.some((e) => e.id !== emp.id && e.email.toLowerCase() === cleanEmail)) {
      return res.status(409).json({ error: 'Jiný zaměstnanec už tento e-mail používá.' });
    }
    emp.email = cleanEmail;
  }
  if (req.body.name?.trim()) {
    emp.name = req.body.name.trim();
    emp.initials = makeInitials(emp.name);
  }
  if (req.body.role?.trim()) emp.role = req.body.role.trim();
  if (typeof req.body.outOfOffice === 'boolean') {
    emp.outOfOffice = req.body.outOfOffice;
  }
  saveDb();
  res.json({ employee: emp });
});

app.delete('/api/employees/:id', requireAdmin, (req, res) => {
  const db = loadDb();
  const id = Number(req.params.id);
  if (db.employees.length <= 1) {
    return res.status(400).json({ error: 'V systému musí zůstat alespoň jeden řešitel.' });
  }
  const idx = db.employees.findIndex((e) => e.id === id);
  if (idx === -1) return res.status(404).json({ error: 'Zaměstnanec nebyl nalezen.' });

  db.employees.splice(idx, 1);
  const fallbackId = db.employees[0].id;
  db.categories.forEach((c) => {
    if (c.assigneeId === id) c.assigneeId = fallbackId;
    if (c.backupAssigneeId === id) c.backupAssigneeId = fallbackId;
  });
  db.tickets.forEach((t) => {
    if (t.assigneeId === id) t.assigneeId = fallbackId;
  });

  saveDb();
  res.json({ ok: true });
});

// 4. Správa kategorií / pravidel směrování
app.post('/api/categories', requireAdmin, (req, res) => {
  const db = loadDb();
  const { name, assigneeId, backupAssigneeId, keywords } = req.body || {};
  if (!name?.trim() || !assigneeId) {
    return res.status(400).json({ error: 'Vyplňte název kategorie a řešitele.' });
  }
  const mainAssigneeId = Number(assigneeId);
  const backupId = backupAssigneeId ? Number(backupAssigneeId) : mainAssigneeId;
  if (!db.employees.some((e) => e.id === mainAssigneeId)) {
    return res.status(400).json({ error: 'Vybraný hlavní řešitel neexistuje.' });
  }
  if (!db.employees.some((e) => e.id === backupId)) {
    return res.status(400).json({ error: 'Vybraný záložní řešitel neexistuje.' });
  }
  const kwArray = (
    Array.isArray(keywords)
      ? keywords
      : String(keywords || '').split(',')
  )
    .map((k) => String(k).trim())
    .filter(Boolean);

  const cat = {
    id: db.nextCategoryId++,
    name: name.trim(),
    assigneeId: mainAssigneeId,
    backupAssigneeId: backupId,
    keywords: kwArray,
  };
  const defaultIdx = db.categories.findIndex((c) => c.isDefault);
  if (defaultIdx >= 0) {
    db.categories.splice(defaultIdx, 0, cat);
  } else {
    db.categories.push(cat);
  }
  saveDb();
  res.status(201).json({ category: cat });
});

app.patch('/api/categories/:id', requireAdmin, (req, res) => {
  const db = loadDb();
  const cat = db.categories.find((c) => c.id === Number(req.params.id));
  if (!cat) return res.status(404).json({ error: 'Kategorie nebyla nalezena.' });

  if (req.body.assigneeId !== undefined) {
    const nextAssigneeId = Number(req.body.assigneeId);
    if (!db.employees.some((e) => e.id === nextAssigneeId)) {
      return res.status(400).json({ error: 'Vybraný hlavní řešitel neexistuje.' });
    }
    cat.assigneeId = nextAssigneeId;
  }
  if (req.body.backupAssigneeId !== undefined) {
    const nextBackupId = Number(req.body.backupAssigneeId);
    if (!db.employees.some((e) => e.id === nextBackupId)) {
      return res.status(400).json({ error: 'Vybraný záložní řešitel neexistuje.' });
    }
    cat.backupAssigneeId = nextBackupId;
  }
  if (req.body.name?.trim()) {
    cat.name = req.body.name.trim();
    db.tickets.forEach((t) => {
      if (t.categoryId === cat.id) t.categoryName = cat.name;
    });
  }
  if (req.body.keywords !== undefined) {
    cat.keywords = (
      Array.isArray(req.body.keywords)
        ? req.body.keywords
        : String(req.body.keywords).split(',')
    )
      .map((k) => String(k).trim())
      .filter(Boolean);
  }

  saveDb();
  res.json({ category: cat });
});

app.delete('/api/categories/:id', requireAdmin, (req, res) => {
  const db = loadDb();
  const id = Number(req.params.id);
  const idx = db.categories.findIndex((c) => c.id === id);
  if (idx === -1) return res.status(404).json({ error: 'Kategorie nebyla nalezena.' });
  if (db.categories[idx].isDefault) {
    return res.status(400).json({ error: 'Výchozí kategorii „Ostatní / Dispečink IT“ nelze smazat.' });
  }
  db.categories.splice(idx, 1);
  const defaultCat = db.categories.find((c) => c.isDefault) || db.categories[db.categories.length - 1];
  if (defaultCat) {
    db.tickets.forEach((t) => {
      if (t.categoryId === id) {
        t.categoryId = defaultCat.id;
      }
    });
  }
  saveDb();
  res.json({ ok: true });
});

// 5. Vyčištění všech tiketů a e-mailů (zachová adminy, tým a pravidla) – pouze Admin
app.post('/api/reset-demo', requireAdmin, (req, res) => {
  const db = loadDb();
  db.tickets = [];
  db.messages = [];
  db.emails = [];
  db.notifications = [];
  db.nextTicketId = 1;
  db.nextMessageId = 1;
  db.nextEmailId = 1;
  db.nextNotificationId = 1;
  saveDb();
  res.json({ ok: true });
});

// Neexistující API endpoint vrací JSON 404 místo HTML
app.use('/api', (req, res) => {
  res.status(404).json({ error: 'API endpoint nebyl nalezen.' });
});

// Ošetření neplatného JSON v těle požadavku
app.use((err, req, res, next) => {
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Neplatný formát JSON v požadavku.' });
  }
  console.error('Neočekávaná chyba serveru:', err);
  res.status(500).json({ error: 'Interní chyba serveru.' });
});

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

let imapTimer = null;
let slaTimer = null;
const server = app.listen(PORT, HOST, () => {
  const db = loadDb();
  const mode = getMailMode(db);
  console.log(`\n=============================================================`);
  console.log(`  Helpdesk SPŠ dopravní Motol běží na http://localhost:${PORT}`);
  console.log(`  E-mail brána: ${mode.smtpEnabled ? 'AKTIVNÍ SMTP' : 'DEMO REŽIM (vestavěný simulátor)'}`);
  console.log(`  Výchozí Admin: uživatel "admin" / heslo "admin123"`);
  console.log(`=============================================================\n`);
  imapTimer = startImapPoller(loadDb, saveDb);
  // Automatická kontrola neuzavřených tiketů každých 5 minut
  slaTimer = setInterval(() => {
    checkUnclosedTicketsAndRemind(loadDb(), saveDb, sendEmail).catch((err) => {
      console.error('[SLA] Chyba kontroly neuzavřených tiketů:', err.message);
    });
  }, 5 * 60 * 1000);
});

function shutdown() {
  if (imapTimer) clearInterval(imapTimer);
  if (slaTimer) clearInterval(slaTimer);
  server.close(() => process.exit(0));
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
