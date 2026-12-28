/**
 * Modul pro správu oznámení (notifikací), hlídání neuzavřených tiketů (SLA)
 * a automatické připomínky na e-mail i do aplikace.
 */

const DEFAULT_SLA_SETTINGS = {
  highHours: 4,
  normalHours: 24,
  lowHours: 72,
  reminderIntervalHours: 24,
  autoReminderEnabled: true,
};

function getSlaSettings(db) {
  const s = db?.settings?.sla || {};
  return {
    highHours: Math.max(1, Number(s.highHours) || DEFAULT_SLA_SETTINGS.highHours),
    normalHours: Math.max(1, Number(s.normalHours) || DEFAULT_SLA_SETTINGS.normalHours),
    lowHours: Math.max(1, Number(s.lowHours) || DEFAULT_SLA_SETTINGS.lowHours),
    reminderIntervalHours: Math.max(
      1,
      Number(s.reminderIntervalHours) || DEFAULT_SLA_SETTINGS.reminderIntervalHours
    ),
    autoReminderEnabled: s.autoReminderEnabled !== false,
  };
}

function getTargetHoursForPriority(priority, sla) {
  if (priority === 'Vysoká') return sla.highHours;
  if (priority === 'Nízká') return sla.lowHours;
  return sla.normalHours;
}

/**
 * Spočítá detailní přehled zdraví a SLA tiketu (stáří, nečinnost, zda je po termínu, kdo je na tahu).
 */
function computeTicketOverview(db, ticket, nowMs = Date.now()) {
  const sla = getSlaSettings(db);
  const targetHours = getTargetHoursForPriority(ticket.priority, sla);
  const createdMs = new Date(ticket.createdAt || nowMs).getTime();
  const updatedMs = new Date(ticket.updatedAt || createdMs).getTime();
  const resolvedMs = ticket.resolvedAt ? new Date(ticket.resolvedAt).getTime() : null;

  const isClosed = ticket.status === 'Vyřešeno';
  const endMs = isClosed && resolvedMs ? resolvedMs : nowMs;
  const ageMinutes = Math.max(0, Math.round((endMs - createdMs) / 60000));
  const idleMinutes = isClosed ? 0 : Math.max(0, Math.round((nowMs - updatedMs) / 60000));
  const targetMinutes = targetHours * 60;
  const remainingMinutes = isClosed ? 0 : targetMinutes - ageMinutes;

  let slaStatus = 'ok';
  if (isClosed) {
    slaStatus = 'closed';
  } else if (ageMinutes >= targetMinutes) {
    slaStatus = 'overdue';
  } else if (ageMinutes >= targetMinutes * 0.75) {
    slaStatus = 'warning';
  }

  const ticketMessages = (db.messages || []).filter((m) => m.ticketId === ticket.id);
  const publicMessages = ticketMessages.filter((m) => !m.isInternal);
  const hasStaffReply = publicMessages.some((m) => m.authorType === 'staff');
  const lastPublicMsg = [...publicMessages]
    .filter((m) => m.authorType === 'staff' || m.authorType === 'teacher')
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))[0];

  let nextActionLabel = 'Uzavřeno';
  if (!isClosed) {
    if (ticket.status === 'Čeká na učitele') {
      nextActionLabel = 'Čeká na odpověď učitele';
    } else if (!hasStaffReply) {
      nextActionLabel = 'Čeká na první reakci řešitele';
    } else if (lastPublicMsg && lastPublicMsg.authorType === 'teacher') {
      nextActionLabel = 'Na tahu: Řešitel (učitel odpověděl)';
    } else {
      nextActionLabel = 'V řešení (řešitel pracuje)';
    }
  }

  const checklist = Array.isArray(ticket.checklist) ? ticket.checklist : [];
  const checklistDone = checklist.filter((i) => i.done).length;

  return {
    isClosed,
    ageMinutes,
    idleMinutes,
    targetHours,
    remainingMinutes,
    slaStatus, // 'closed' | 'ok' | 'warning' | 'overdue'
    isOverdue: slaStatus === 'overdue',
    needsAttention: !isClosed && (slaStatus === 'overdue' || slaStatus === 'warning' || !hasStaffReply),
    hasStaffReply,
    nextActionLabel,
    checklistTotal: checklist.length,
    checklistDone,
    lastReminderAt: ticket.lastReminderAt || null,
    reminderCount: Number(ticket.reminderCount || 0),
  };
}

/**
 * Vytvoří a uloží oznámení do databáze.
 * audience: 'all' | 'admin' | 'teacher'
 */
function addNotification(
  db,
  saveDb,
  {
    type = 'info', // 'new_ticket' | 'reply' | 'status' | 'unclosed_reminder' | 'nudge' | 'assigned'
    severity = 'info', // 'info' | 'warning' | 'danger' | 'success'
    title,
    message,
    ticketId = null,
    audience = 'all',
    teacherEmail = null,
  }
) {
  if (!Array.isArray(db.notifications)) db.notifications = [];
  if (!Number.isInteger(db.nextNotificationId)) db.nextNotificationId = 1;

  const notification = {
    id: db.nextNotificationId++,
    type,
    severity,
    title: String(title || 'Oznámení'),
    message: String(message || ''),
    ticketId: ticketId ? Number(ticketId) : null,
    audience,
    teacherEmail: teacherEmail ? String(teacherEmail).trim().toLowerCase() : null,
    readByAdmin: false,
    readByTeacher: false,
    createdAt: new Date().toISOString(),
  };

  db.notifications.unshift(notification);
  // Uchováváme posledních 150 oznámení, aby databáze nerostla do nekonečna
  if (db.notifications.length > 150) {
    db.notifications = db.notifications.slice(0, 150);
  }
  if (typeof saveDb === 'function') saveDb();
  return notification;
}

/**
 * Vrátí oznámení viditelná pro aktuálního uživatele (Admin nebo konkrétní Učitel).
 */
function getVisibleNotifications(db, { isAdmin, teacherEmail = '' }) {
  const list = Array.isArray(db.notifications) ? db.notifications : [];
  const cleanEmail = String(teacherEmail || '').trim().toLowerCase();

  return list
    .filter((n) => {
      if (isAdmin) {
        return n.audience === 'all' || n.audience === 'admin';
      }
      if (!cleanEmail) return false;
      if (n.audience === 'admin') return false;
      return n.teacherEmail === cleanEmail;
    })
    .map((n) => ({
      ...n,
      read: isAdmin ? Boolean(n.readByAdmin) : Boolean(n.readByTeacher),
    }));
}

function formatDurationCzech(minutes) {
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const remM = m % 60;
  if (h < 24) return remM > 0 ? `${h} h ${remM} min` : `${h} h`;
  const d = Math.floor(h / 24);
  const remH = h % 24;
  return remH > 0 ? `${d} d ${remH} h` : `${d} d`;
}

/**
 * Projede všechny otevřené tikety a pro neuzavřené tikety po limitu (nebo na vyžádání)
 * vytvoří oznámení a odešle e-mailovou připomínku řešiteli.
 */
async function checkUnclosedTicketsAndRemind(db, saveDb, sendEmail, { force = false } = {}) {
  const sla = getSlaSettings(db);
  if (!force && !sla.autoReminderEnabled) {
    return { checked: 0, reminded: 0, reminders: [] };
  }

  const nowMs = Date.now();
  const minGapMs = force ? 0 : sla.reminderIntervalHours * 3600 * 1000;
  const openTickets = (db.tickets || []).filter((t) => t.status !== 'Vyřešeno');
  const reminders = [];

  for (const ticket of openTickets) {
    const overview = computeTicketOverview(db, ticket, nowMs);
    const shouldRemind = force
      ? overview.isOverdue || overview.slaStatus === 'warning' || !overview.hasStaffReply
      : overview.isOverdue;

    if (!shouldRemind) continue;

    const lastRemMs = ticket.lastReminderAt ? new Date(ticket.lastReminderAt).getTime() : 0;
    if (!force && lastRemMs && nowMs - lastRemMs < minGapMs) {
      continue;
    }

    const assignee = (db.employees || []).find((e) => e.id === ticket.assigneeId) || null;
    const nowIso = new Date().toISOString();
    ticket.lastReminderAt = nowIso;
    ticket.reminderCount = Number(ticket.reminderCount || 0) + 1;

    const ageStr = formatDurationCzech(overview.ageMinutes);
    const reasonText = overview.isOverdue
      ? `Tiket #${ticket.id} („${ticket.title}“) stále není uzavřen (${ageStr}, limit ${overview.targetHours} h pro prioritu ${ticket.priority}).`
      : `Tiket #${ticket.id} („${ticket.title}“) stále čeká na vyřešení (${ageStr}, stav: ${ticket.status}).`;

    // Systémová poznámka v tiketu
    db.messages.push({
      id: db.nextMessageId++,
      ticketId: ticket.id,
      authorName: 'Systém',
      authorEmail: db.settings?.helpdeskEmail || 'podpora@sps-dopravni.cz',
      authorType: 'system',
      channel: 'Systém',
      body: `Připomínka neuzavřeného tiketu: ${reasonText}`,
      sentToEmail: false,
      createdAt: nowIso,
    });

    // Oznámení v aplikaci pro adminy + informaci pro učitele
    addNotification(db, null, {
      type: 'unclosed_reminder',
      severity: overview.isOverdue ? 'danger' : 'warning',
      title: `Neuzavřený tiket #${ticket.id}`,
      message: `${reasonText} Řešitel: ${assignee ? assignee.name : 'Nepřiřazeno'}.`,
      ticketId: ticket.id,
      audience: 'admin',
      teacherEmail: ticket.teacherEmail,
    });

    saveDb();

    if (assignee && assignee.email && typeof sendEmail === 'function') {
      await sendEmail(db, saveDb, {
        to: assignee.email,
        subject: `[Připomínka – Neuzavřený tiket #${ticket.id}] ${ticket.title}`,
        body: `Dobrý den, ${assignee.name},\n\ntoto je automatická připomínka ze školního Helpdesku.\n\n${reasonText}\n\nStav tiketu: ${ticket.status}\nPriorita: ${ticket.priority}\nZadavatel: ${ticket.teacherName} (${ticket.teacherEmail})\nUčebna / místo: ${ticket.room}\nCo je potřeba: ${overview.nextActionLabel}\n\nProsíme o aktualizaci stavu nebo uzavření tiketu po vyřešení. Odpovědět můžete přímo na tento e-mail.`,
        ticketId: ticket.id,
      });
    }

    reminders.push({
      ticketId: ticket.id,
      title: ticket.title,
      assigneeName: assignee?.name || 'Nepřiřazeno',
      slaStatus: overview.slaStatus,
    });
  }

  return {
    checked: openTickets.length,
    reminded: reminders.length,
    reminders,
  };
}

module.exports = {
  DEFAULT_SLA_SETTINGS,
  getSlaSettings,
  computeTicketOverview,
  addNotification,
  getVisibleNotifications,
  formatDurationCzech,
  checkUnclosedTicketsAndRemind,
};
