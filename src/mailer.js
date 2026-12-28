const { routeTicket } = require('./routing');
const { addNotification } = require('./notifications');

const REPLY_DELIMITER = '--- Odpovězte nad tento řádek ---';

function getConfig(db = null) {
  const titlePart = db?.settings?.helpdeskTitle?.trim();
  const schoolPart = db?.settings?.schoolName?.trim();
  const composedName = [titlePart, schoolPart].filter(Boolean).join(' – ');
  const m = db?.settings?.mail || {};

  const smtpHost = (m.smtpHost || process.env.SMTP_HOST || '').trim();
  const smtpPort = Number(m.smtpPort || process.env.SMTP_PORT || 587);
  const smtpSecure =
    typeof m.smtpSecure === 'boolean' && m.smtpHost
      ? m.smtpSecure
      : String(process.env.SMTP_SECURE || 'false') === 'true';
  const smtpUser = (m.smtpUser || process.env.SMTP_USER || '').trim();
  const smtpPass = m.smtpPass || process.env.SMTP_PASS || '';

  const imapHost = (m.imapHost || process.env.IMAP_HOST || '').trim();
  const imapPort = Number(m.imapPort || process.env.IMAP_PORT || 993);
  const imapSecure =
    typeof m.imapSecure === 'boolean' && m.imapHost
      ? m.imapSecure
      : String(process.env.IMAP_SECURE || 'true') !== 'false';
  const imapUser = (m.imapUser || process.env.IMAP_USER || '').trim();
  const imapPass = m.imapPass || process.env.IMAP_PASS || '';
  const imapPollSeconds = Number(m.imapPollSeconds || process.env.IMAP_POLL_SECONDS || 30);

  return {
    helpdeskEmail: db?.settings?.helpdeskEmail || process.env.HELPDESK_EMAIL || 'podpora@sps-dopravni.cz',
    helpdeskName: composedName || process.env.HELPDESK_NAME || 'Helpdesk SPŠ dopravní Motol',
    outlookCopyEmail: (m.outlookCopyEmail || process.env.OUTLOOK_COPY_EMAIL || '').trim(),
    smtp: {
      host: smtpHost,
      port: smtpPort,
      secure: smtpSecure,
      user: smtpUser,
      pass: smtpPass,
    },
    imap: {
      host: imapHost,
      port: imapPort,
      secure: imapSecure,
      user: imapUser,
      pass: imapPass,
      pollSeconds: imapPollSeconds,
    },
  };
}

function getMailMode(db = null) {
  const cfg = getConfig(db);
  return {
    smtpEnabled: Boolean(cfg.smtp.host && cfg.smtp.user && cfg.smtp.pass),
    imapEnabled: Boolean(cfg.imap.host && cfg.imap.user && cfg.imap.pass),
    smtpHost: cfg.smtp.host,
    smtpUser: cfg.smtp.user,
    helpdeskEmail: cfg.helpdeskEmail,
    helpdeskName: cfg.helpdeskName,
  };
}

let transporterCache = null;
let transporterFingerprint = '';

function resetTransporterCache() {
  transporterCache = null;
  transporterFingerprint = '';
}

function getTransporter(db = null) {
  const cfg = getConfig(db);
  if (!cfg.smtp.host || !cfg.smtp.user || !cfg.smtp.pass) return null;
  const fp = `${cfg.smtp.host}|${cfg.smtp.port}|${cfg.smtp.secure}|${cfg.smtp.user}|${cfg.smtp.pass.length}`;
  if (!transporterCache || transporterFingerprint !== fp) {
    const nodemailer = require('nodemailer');
    transporterCache = nodemailer.createTransport({
      host: cfg.smtp.host,
      port: cfg.smtp.port,
      secure: cfg.smtp.secure,
      requireTLS: !cfg.smtp.secure,
      auth: {
        user: cfg.smtp.user,
        pass: cfg.smtp.pass,
      },
      tls: {
        minVersion: 'TLSv1.2',
      },
    });
    transporterFingerprint = fp;
  }
  return transporterCache;
}

function escapeHtmlBasic(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function buildOutlookHtml(subject, body, helpdeskName) {
  const formattedBody = escapeHtmlBasic(body).replace(/\n/g, '<br />');
  return `<!DOCTYPE html>
<html lang="cs">
<head><meta charset="UTF-8" /></head>
<body style="margin:0;padding:20px;background:#f4f6fa;font-family:'Segoe UI',Arial,sans-serif;color:#0f172a;">
  <div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
    <div style="background:#0f2542;color:#ffffff;padding:16px 22px;">
      <div style="font-size:15px;font-weight:700;">${escapeHtmlBasic(helpdeskName)}</div>
      <div style="font-size:12px;color:#93c5fd;margin-top:2px;">${escapeHtmlBasic(subject)}</div>
    </div>
    <div style="padding:20px 22px;font-size:14px;line-height:1.65;color:#1e293b;">
      ${formattedBody}
    </div>
    <div style="padding:12px 22px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:11.5px;color:#64748b;">
      Automatická zpráva ze školního Helpdesku (${escapeHtmlBasic(helpdeskName)}).
    </div>
  </div>
</body>
</html>`;
}

function getEmailDomain(email) {
  const clean = String(email || '').trim();
  const at = clean.lastIndexOf('@');
  const domain = at !== -1 ? clean.slice(at + 1).replace(/[^a-z0-9.-]/gi, '') : '';
  return domain || 'helpdesk.local';
}

function generateMessageId(ticketId, fromEmail) {
  const domain = getEmailDomain(fromEmail);
  const rand = Math.random().toString(36).slice(2, 10);
  const prefix = ticketId ? `ticket-${ticketId}` : 'mail';
  return `<${prefix}-${Date.now()}-${rand}@${domain}>`;
}

function normalizeMessageId(id) {
  return String(id || '').trim().toLowerCase();
}

function collectTicketThreadHeaders(db, ticketId) {
  if (!ticketId || !Array.isArray(db?.emails)) {
    return { inReplyTo: null, references: [] };
  }
  const ids = [];
  for (let i = db.emails.length - 1; i >= 0; i -= 1) {
    const em = db.emails[i];
    if (em.ticketId === ticketId && em.messageId) {
      if (!ids.includes(em.messageId)) {
        ids.push(em.messageId);
      }
    }
  }
  if (ids.length === 0) {
    return { inReplyTo: null, references: [] };
  }
  return {
    inReplyTo: ids[ids.length - 1],
    references: ids.slice(-10),
  };
}

/**
 * Odešle e-mail (přes Outlook / SMTP pokud je nastaveno, jinak uloží v Demo režimu)
 * a zapíše ho do logu v databázi.
 */
async function sendEmail(db, saveDb, { to, subject, body, html = null, ticketId = null, skipCopy = false }) {
  const cfg = getConfig(db);
  const transporter = getTransporter(db);
  let status = 'Simulováno (Demo režim)';
  let delivered = false;
  let smtpError = null;

  const fromAddr = cfg.smtp.user || cfg.helpdeskEmail;
  const replyToAddr = cfg.imap.user || cfg.helpdeskEmail || fromAddr;
  const messageId = generateMessageId(ticketId, fromAddr);
  const thread = collectTicketThreadHeaders(db, ticketId);

  if (transporter) {
    try {
      const safeName = String(cfg.helpdeskName || 'Helpdesk').replace(/["\r\n]/g, '').trim();
      const mailOptions = {
        from: `"${safeName}" <${fromAddr}>`,
        replyTo: replyToAddr,
        to,
        subject,
        text: body,
        html: html || buildOutlookHtml(subject, body, cfg.helpdeskName),
        messageId,
      };
      if (thread.inReplyTo) {
        mailOptions.inReplyTo = thread.inReplyTo;
      }
      if (thread.references.length > 0) {
        mailOptions.references = thread.references;
      }
      if (
        !skipCopy &&
        cfg.outlookCopyEmail &&
        cfg.outlookCopyEmail.toLowerCase() !== String(to || '').trim().toLowerCase()
      ) {
        mailOptions.bcc = cfg.outlookCopyEmail;
      }
      await transporter.sendMail(mailOptions);
      status = 'Odesláno na Outlook (SMTP)';
      delivered = true;
    } catch (err) {
      smtpError = err.message;
      status = `Chyba SMTP (${err.message}) – uloženo lokálně`;
    }
  }

  const emailRecord = {
    id: db.nextEmailId++,
    ticketId: ticketId || null,
    direction: 'outbound',
    from: fromAddr,
    to,
    subject,
    body,
    messageId,
    inReplyTo: thread.inReplyTo,
    status,
    delivered,
    smtpError,
    createdAt: new Date().toISOString(),
  };

  db.emails.unshift(emailRecord);
  saveDb();
  return emailRecord;
}

/**
 * Ořízne citaci předchozí konverzace z těla odpovědi e-mailu.
 */
function stripEmailQuote(rawBody) {
  let text = String(rawBody || '').replace(/\r\n/g, '\n');

  const splitMarkers = [
    REPLY_DELIMITER,
    '\nOd:',
    '\nFrom:',
    '\n-----Original Message-----',
    '\n-----Původní zpráva-----',
    '\n________________________________',
  ];

  for (const marker of splitMarkers) {
    const idx = text.indexOf(marker);
    if (idx !== -1) {
      text = text.slice(0, idx);
    }
  }

  // Oříznutí typické Gmail/Outlook řádky „Dne 16. 12. 2026 ... napsal(a):“
  text = text.replace(/\nDne\s+.+napsal.*:[\s\S]*$/i, '');
  text = text.replace(/\nOn\s+.+wrote:[\s\S]*$/i, '');

  // Odstranění citovaných řádků začínajících >
  text = text
    .split('\n')
    .filter((line) => !line.trim().startsWith('>'))
    .join('\n')
    .trim();

  return text || String(rawBody || '').trim();
}

/**
 * Vytáhne číslo tiketu z předmětu (např. [Tiket #104], [Nový tiket #104], [Přiřazen tiket #104], tiketu #104).
 */
function extractTicketId(subject) {
  const str = String(subject || '');
  const bracketMatch = str.match(/\[[^\]]*tiket[u]?\s*#(\d+)[^\]]*\]/i);
  if (bracketMatch) return Number(bracketMatch[1]);
  const plainMatch = str.match(/\btiket[u]?\s*#(\d+)\b/i);
  return plainMatch ? Number(plainMatch[1]) : null;
}

function normalizeSubjectForThread(subject) {
  return String(subject || '')
    .replace(/^(?:\s*(?:re|fw|fwd|aw|odp|odpov[ěe][ďd])\s*:\s*)+/gi, '')
    .replace(/\[[^\]]*tiket[u]?\s*#\d+[^\]]*\]\s*/gi, '')
    .replace(/\s*\(Vyřešeno\)\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Najde existující tiket podle:
 * 1) čísla tiketu v předmětu ([Tiket #ID])
 * 2) e-mailových hlaviček In-Reply-To / References
 * 3) shodného předmětu u odpovědi (Re:/Fwd:) od účastníka daného tiketu
 */
function findMatchingTicket(db, { subject, fromEmail, inReplyTo = null, references = [] }) {
  const bySubjectId = extractTicketId(subject);
  if (bySubjectId) {
    const found = (db.tickets || []).find((t) => t.id === bySubjectId);
    if (found) return found;
  }

  // 2) Párování podle hlaviček vlákna (In-Reply-To / References)
  const refIds = new Set(
    [inReplyTo, ...(Array.isArray(references) ? references : references ? [references] : [])]
      .filter(Boolean)
      .map(normalizeMessageId)
  );
  if (refIds.size > 0 && Array.isArray(db.emails)) {
    const matchedEmail = db.emails.find(
      (em) => em.ticketId && em.messageId && refIds.has(normalizeMessageId(em.messageId))
    );
    if (matchedEmail) {
      const found = (db.tickets || []).find((t) => t.id === matchedEmail.ticketId);
      if (found) return found;
    }
  }

  // 3) Fallback: odpověď (Re:/Odp:/Fwd:) se shodným normalizovaným předmětem
  const isReplySubject = /^\s*(?:re|fw|fwd|aw|odp|odpov[ěe][ďd])\s*:/i.test(String(subject || ''));
  const normSubj = normalizeSubjectForThread(subject);
  if (isReplySubject && normSubj.length >= 3) {
    const cleanFrom = String(fromEmail || '').trim().toLowerCase();
    const isStaffSender =
      (db.employees || []).some((e) => String(e.email || '').trim().toLowerCase() === cleanFrom) ||
      (db.admins || []).some((a) => String(a.email || '').trim().toLowerCase() === cleanFrom);

    const candidates = (db.tickets || []).filter((t) => {
      if (normalizeSubjectForThread(t.title) !== normSubj) return false;
      const isTicketTeacher = String(t.teacherEmail || '').trim().toLowerCase() === cleanFrom;
      return isTicketTeacher || isStaffSender;
    });
    if (candidates.length > 0) {
      candidates.sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
      return candidates[0];
    }
  }

  return null;
}

/**
 * Zpracuje příchozí e-mail (buď z reálného IMAP, nebo ze simulátoru ve webu):
 * - Pokud patří do existujícího tiketu (podle [Tiket #ID], In-Reply-To/References nebo Re: předmětu)
 *   → připíše zprávu do chatu daného tiketu a automaticky přepošle protistraně (učitel ↔ řešitel).
 * - Pokud ne → založí nový tiket a automaticky ho přiřadí správnému řešiteli.
 */
async function processInboundEmail(
  db,
  saveDb,
  { fromEmail, fromName, subject, body, messageId = null, inReplyTo = null, references = [] }
) {
  const cfg = getConfig(db);
  const cleanFrom = String(fromEmail || '').trim().toLowerCase();
  const cleanSubject = String(subject || '').trim() || '(Bez předmětu)';

  // Ochrana proti zacyklení
  const ownAddresses = [cfg.helpdeskEmail, cfg.smtp.user, cfg.imap.user]
    .filter(Boolean)
    .map((addr) => addr.trim().toLowerCase());
  if (
    !cleanFrom ||
    ownAddresses.includes(cleanFrom) ||
    /automatick[áa]\s+odpov[ěe][ďd]|automatic\s+reply|out\s+of\s+office/i.test(cleanSubject)
  ) {
    return { ignored: true, reason: 'Ignorováno (vlastní adresa nebo automatická odpověď).' };
  }

  // Deduplikace podle Message-ID (ochrana proti dvojímu stažení stejného e-mailu přes IMAP)
  const normMsgId = normalizeMessageId(messageId);
  if (normMsgId && (db.emails || []).some((em) => normalizeMessageId(em.messageId) === normMsgId)) {
    return { ignored: true, reason: 'Ignorováno (tento e-mail už byl dříve zpracován).' };
  }

  const cleanText = stripEmailQuote(body);
  const explicitFromName = String(fromName || '').trim();
  const fallbackNameFromEmail = cleanFrom
    .split('@')[0]
    .split(/[._-]/)
    .map((p) => (p ? p[0].toUpperCase() + p.slice(1) : ''))
    .join(' ');
  const senderDisplayName = explicitFromName || fallbackNameFromEmail;

  // A) Odpověď do existujícího tiketu (učitel i řešitel v jednom vlákně!)
  const ticket = findMatchingTicket(db, {
    subject: cleanSubject,
    fromEmail: cleanFrom,
    inReplyTo,
    references,
  });

  if (ticket) {
    const nowIso = new Date().toISOString();
    const ticketTeacherEmail = String(ticket.teacherEmail || '').trim().toLowerCase();
    const matchedEmployee = (db.employees || []).find(
      (e) => String(e.email || '').trim().toLowerCase() === cleanFrom
    );
    const matchedAdmin = (db.admins || []).find(
      (a) => String(a.email || '').trim().toLowerCase() === cleanFrom
    );

    // Pokud nepíše samotný učitel z tiketu, ale řešitel (zaměstnanec/admin), jde o odpověď podpory
    const isStaffReply = cleanFrom !== ticketTeacherEmail && Boolean(matchedEmployee || matchedAdmin);
    const authorType = isStaffReply ? 'staff' : 'teacher';

    let authorName;
    if (isStaffReply) {
      authorName = matchedEmployee?.name || matchedAdmin?.name || senderDisplayName;
    } else {
      const matchedTeacher = !explicitFromName && cleanFrom === ticketTeacherEmail;
      authorName = matchedTeacher ? ticket.teacherName : senderDisplayName || ticket.teacherName;
    }

    const msg = {
      id: db.nextMessageId++,
      ticketId: ticket.id,
      authorName,
      authorEmail: cleanFrom,
      authorType,
      channel: 'E-mail',
      body: cleanText,
      sentToEmail: true,
      createdAt: nowIso,
    };
    db.messages.push(msg);

    let statusNote = null;
    if (isStaffReply && ticket.status === 'Nový') {
      ticket.status = 'V řešení';
      statusNote = `Řešitel ${authorName} odpověděl e-mailem – stav tiketu byl přepnut na „V řešení“.`;
    } else if (!isStaffReply && (ticket.status === 'Čeká na učitele' || ticket.status === 'Vyřešeno')) {
      ticket.status = 'V řešení';
      ticket.resolvedAt = null;
      statusNote = 'Učitel odpověděl e-mailem – stav tiketu byl automaticky přepnut na „V řešení“.';
    }
    ticket.updatedAt = nowIso;

    if (statusNote) {
      db.messages.push({
        id: db.nextMessageId++,
        ticketId: ticket.id,
        authorName: 'Systém',
        authorEmail: cfg.helpdeskEmail,
        authorType: 'system',
        channel: 'Systém',
        body: statusNote,
        sentToEmail: false,
        createdAt: nowIso,
      });
    }

    const inboundEmail = {
      id: db.nextEmailId++,
      ticketId: ticket.id,
      direction: 'inbound',
      from: cleanFrom,
      to: cfg.imap.user || cfg.helpdeskEmail,
      subject: cleanSubject,
      body: cleanText,
      messageId: messageId || generateMessageId(ticket.id, cleanFrom),
      inReplyTo: inReplyTo || null,
      status: isStaffReply
        ? `Odpověď řešitele přiřazena k tiketu #${ticket.id}`
        : `Odpověď učitele přiřazena k tiketu #${ticket.id}`,
      createdAt: nowIso,
    };
    db.emails.unshift(inboundEmail);
    addNotification(db, null, {
      type: 'reply',
      severity: isStaffReply ? 'info' : 'warning',
      title: isStaffReply
        ? `Odpověď řešitele u tiketu #${ticket.id}`
        : `Nová e-mailová odpověď u tiketu #${ticket.id}`,
      message: `${authorName}: ${cleanText.slice(0, 120)}${cleanText.length > 120 ? '…' : ''}`,
      ticketId: ticket.id,
      audience: 'all',
      teacherEmail: ticket.teacherEmail,
    });
    saveDb();

    // Obousměrné přeposlání protistraně v jednom vlákně [Tiket #ID]
    if (isStaffReply) {
      if (ticket.teacherEmail) {
        await sendEmail(db, saveDb, {
          to: ticket.teacherEmail,
          subject: `Re: [Tiket #${ticket.id}] ${ticket.title}`,
          body: `${REPLY_DELIMITER}\n\nDobrý den,\nřešitel ${authorName} odpověděl k vašemu tiketu #${ticket.id}:\n\n„${cleanText}“\n\nAktuální stav tiketu: ${ticket.status}\nPro pokračování v konverzaci stačí odpovědět na tento e-mail (nad čáru nahoře).`,
          ticketId: ticket.id,
        });
      }
    } else {
      const assignee = (db.employees || []).find((e) => e.id === ticket.assigneeId);
      if (assignee && assignee.email && assignee.email.trim().toLowerCase() !== cleanFrom) {
        await sendEmail(db, saveDb, {
          to: assignee.email,
          subject: `Re: [Tiket #${ticket.id}] ${ticket.title}`,
          body: `${REPLY_DELIMITER}\n\nDobrý den,\nučitel ${msg.authorName} odpověděl e-mailem v tiketu #${ticket.id} (${ticket.title}):\n\n„${cleanText}“\n\nMůžete odpovědět přímo na tento e-mail (nad čáru nahoře) – vaše odpověď se automaticky zapíše do tiketu #${ticket.id} a odešle se učiteli.`,
          ticketId: ticket.id,
        });
      }
    }

    return { action: 'replied', authorType, ticket, message: msg, email: inboundEmail };
  }

  // B) Úplně nový tiket založený přes e-mail
  const routing = routeTicket(db, {
    title: cleanSubject,
    description: cleanText,
    categoryId: 'auto',
  });

  const nowIso = new Date().toISOString();
  const newTicket = {
    id: db.nextTicketId++,
    title: cleanSubject,
    description: cleanText,
    teacherName: senderDisplayName,
    teacherEmail: cleanFrom,
    room: 'Neuvedeno (zasláno e-mailem)',
    categoryId: routing.category.id,
    categoryName: routing.category.name,
    assigneeId: routing.assignee.id,
    status: 'Nový',
    priority: 'Normální',
    source: 'E-mail',
    routingReason: routing.reason,
    checklist: [],
    resolvedAt: null,
    lastReminderAt: null,
    reminderCount: 0,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  db.tickets.unshift(newTicket);

  db.messages.push({
    id: db.nextMessageId++,
    ticketId: newTicket.id,
    authorName: senderDisplayName,
    authorEmail: cleanFrom,
    authorType: 'teacher',
    channel: 'E-mail',
    body: cleanText,
    sentToEmail: false,
    createdAt: nowIso,
  });

  db.messages.push({
    id: db.nextMessageId++,
    ticketId: newTicket.id,
    authorName: 'Systém',
    authorEmail: cfg.helpdeskEmail,
    authorType: 'system',
    channel: 'Systém',
    body: `Tiket #${newTicket.id} založen z příchozího e-mailu. ${routing.reason}.`,
    sentToEmail: false,
    createdAt: nowIso,
  });

  const inboundEmail = {
    id: db.nextEmailId++,
    ticketId: newTicket.id,
    direction: 'inbound',
    from: cleanFrom,
    to: cfg.imap.user || cfg.helpdeskEmail,
    subject: cleanSubject,
    body: cleanText,
    messageId: messageId || generateMessageId(newTicket.id, cleanFrom),
    inReplyTo: inReplyTo || null,
    status: `Vytvořen nový tiket #${newTicket.id}`,
    createdAt: nowIso,
  };
  db.emails.unshift(inboundEmail);
  addNotification(db, null, {
    type: 'new_ticket',
    severity: 'info',
    title: `Nový tiket #${newTicket.id} z e-mailu`,
    message: `${senderDisplayName}: ${newTicket.title} → ${routing.assignee.name}`,
    ticketId: newTicket.id,
    audience: 'all',
    teacherEmail: newTicket.teacherEmail,
  });
  saveDb();

  // Automatické potvrzení učiteli s [Tiket #ID]
  await sendEmail(db, saveDb, {
    to: cleanFrom,
    subject: `[Tiket #${newTicket.id}] ${newTicket.title}`,
    body: `${REPLY_DELIMITER}\n\nDobrý den,\nváš e-mail byl přijat jako tiket #${newTicket.id} a automaticky přiřazen řešiteli: ${routing.assignee.name} (${routing.category.name}).\n\nPokud chcete doplnit další informace, jednoduše odpovězte na tento e-mail (neměňte prosím předmět).`,
    ticketId: newTicket.id,
  });

  // Notifikace přiřazenému zaměstnanci se shodným [Tiket #ID], aby mohl odpovídat přímo z Outlooku
  if (routing.assignee && routing.assignee.email) {
    await sendEmail(db, saveDb, {
      to: routing.assignee.email,
      subject: `[Tiket #${newTicket.id}] ${newTicket.title}`,
      body: `${REPLY_DELIMITER}\n\nDobrý den,\nbyl vám automaticky přiřazen nový tiket #${newTicket.id} od ${senderDisplayName} (${cleanFrom}).\n\nKategorie: ${routing.category.name}\nDůvod přiřazení: ${routing.reason}\n\nZpráva:\n${cleanText}\n\nMůžete odpovědět přímo na tento e-mail (nad čáru nahoře) – vaše odpověď se zapíše do tiketu #${newTicket.id} a přepošle se učiteli.`,
      ticketId: newTicket.id,
    });
  }

  return { action: 'created', ticket: newTicket, email: inboundEmail };
}

function stripHtmlTags(html) {
  return String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Volitelný IMAP poller pro čtení skutečné poštovní schránky (když jsou v .env vyplněny IMAP_*).
 */
function startImapPoller(loadDb, saveDb) {
  const cfg = getConfig(loadDb());
  if (!cfg.imap.host || !cfg.imap.user || !cfg.imap.pass) {
    return null;
  }

  const { ImapFlow } = require('imapflow');
  const { simpleParser } = require('mailparser');

  let running = false;
  const poll = async () => {
    if (running) return;
    running = true;
    const client = new ImapFlow({
      host: cfg.imap.host,
      port: cfg.imap.port,
      secure: cfg.imap.secure,
      auth: { user: cfg.imap.user, pass: cfg.imap.pass },
      logger: false,
    });
    client.on('error', (err) => {
      console.error('[IMAP] Chyba spojení:', err.message);
    });

    try {
      await client.connect();
      const lock = await client.getMailboxLock('INBOX');
      try {
        const uids = await client.search({ seen: false }, { uid: true });
        for (const uid of uids) {
          const msg = await client.fetchOne(uid, { source: true }, { uid: true });
          if (!msg || !msg.source) continue;
          const parsed = await simpleParser(msg.source);
          const fromObj = parsed.from?.value?.[0];
          const textBody = parsed.text || stripHtmlTags(parsed.html);
          const references = Array.isArray(parsed.references)
            ? parsed.references
            : parsed.references
            ? [parsed.references]
            : [];
          const db = loadDb();
          await processInboundEmail(db, saveDb, {
            fromEmail: fromObj?.address || '',
            fromName: fromObj?.name || '',
            subject: parsed.subject || '',
            body: textBody || '(Prázdný e-mail)',
            messageId: parsed.messageId || null,
            inReplyTo: parsed.inReplyTo || null,
            references,
          });
          await client.messageFlagsAdd(uid, ['\\Seen'], { uid: true });
        }
      } finally {
        lock.release();
      }
      await client.logout();
    } catch (err) {
      console.error('[IMAP] Chyba při stahování pošty:', err.message);
    } finally {
      running = false;
    }
  };

  const intervalMs = Math.max(15, cfg.imap.pollSeconds) * 1000;
  console.log(`[IMAP] Aktivní sledování schránky ${cfg.imap.user} každých ${intervalMs / 1000}s`);
  poll();
  return setInterval(poll, intervalMs);
}

module.exports = {
  REPLY_DELIMITER,
  getConfig,
  getMailMode,
  resetTransporterCache,
  sendEmail,
  processInboundEmail,
  stripEmailQuote,
  extractTicketId,
  findMatchingTicket,
  startImapPoller,
};
