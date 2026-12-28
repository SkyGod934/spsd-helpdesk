const { routeTicket } = require('./routing');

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

  if (transporter) {
    try {
      const safeName = String(cfg.helpdeskName || 'Helpdesk').replace(/["\r\n]/g, '').trim();
      const fromAddr = cfg.smtp.user || cfg.helpdeskEmail;
      const mailOptions = {
        from: `"${safeName}" <${fromAddr}>`,
        replyTo: cfg.helpdeskEmail || fromAddr,
        to,
        subject,
        text: body,
        html: html || buildOutlookHtml(subject, body, cfg.helpdeskName),
      };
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
    from: cfg.smtp.user || cfg.helpdeskEmail,
    to,
    subject,
    body,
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
 * Vytáhne číslo tiketu z předmětu ve tvaru [Tiket #104].
 */
function extractTicketId(subject) {
  const match = String(subject || '').match(/\[Tiket\s*#(\d+)\]/i);
  return match ? Number(match[1]) : null;
}

/**
 * Zpracuje příchozí e-mail (buď z reálného IMAP, nebo ze simulátoru ve webu):
 * - Pokud předmět obsahuje [Tiket #ID] → připíše zprávu do chatu daného tiketu.
 * - Pokud ne → založí nový tiket a automaticky ho přiřadí správnému řešiteli.
 */
async function processInboundEmail(db, saveDb, { fromEmail, fromName, subject, body }) {
  const cfg = getConfig(db);
  const cleanFrom = String(fromEmail || '').trim().toLowerCase();
  const cleanSubject = String(subject || '').trim() || '(Bez předmětu)';

  // Ochrana proti zacyklení
  const ownAddresses = [cfg.helpdeskEmail, cfg.smtp.user]
    .filter(Boolean)
    .map((addr) => addr.trim().toLowerCase());
  if (
    !cleanFrom ||
    ownAddresses.includes(cleanFrom) ||
    /automatick[áa]\s+odpov[ěe][ďd]|automatic\s+reply|out\s+of\s+office/i.test(cleanSubject)
  ) {
    return { ignored: true, reason: 'Ignorováno (vlastní adresa nebo automatická odpověď).' };
  }

  const cleanText = stripEmailQuote(body);
  const ticketId = extractTicketId(cleanSubject);
  const explicitFromName = String(fromName || '').trim();
  const fallbackNameFromEmail = cleanFrom
    .split('@')[0]
    .split(/[._-]/)
    .map((p) => (p ? p[0].toUpperCase() + p.slice(1) : ''))
    .join(' ');
  const senderDisplayName = explicitFromName || fallbackNameFromEmail;

  // A) Odpověď do existujícího tiketu
  if (ticketId) {
    const ticket = db.tickets.find((t) => t.id === ticketId);
    if (ticket) {
      const nowIso = new Date().toISOString();
      const matchedTeacher =
        !explicitFromName && cleanFrom === String(ticket.teacherEmail || '').trim().toLowerCase();
      const authorName = matchedTeacher ? ticket.teacherName : senderDisplayName || ticket.teacherName;

      const msg = {
        id: db.nextMessageId++,
        ticketId: ticket.id,
        authorName,
        authorEmail: cleanFrom,
        authorType: 'teacher',
        channel: 'E-mail',
        body: cleanText,
        sentToEmail: false,
        createdAt: nowIso,
      };
      db.messages.push(msg);

      let reopened = false;
      if (ticket.status === 'Čeká na učitele' || ticket.status === 'Vyřešeno') {
        ticket.status = 'V řešení';
        reopened = true;
      }
      ticket.updatedAt = nowIso;

      if (reopened) {
        db.messages.push({
          id: db.nextMessageId++,
          ticketId: ticket.id,
          authorName: 'Systém',
          authorEmail: cfg.helpdeskEmail,
          authorType: 'system',
          channel: 'Systém',
          body: 'Učitel odpověděl e-mailem – stav tiketu byl automaticky přepnut na „V řešení“.',
          sentToEmail: false,
          createdAt: nowIso,
        });
      }

      const inboundEmail = {
        id: db.nextEmailId++,
        ticketId: ticket.id,
        direction: 'inbound',
        from: cleanFrom,
        to: cfg.helpdeskEmail,
        subject: cleanSubject,
        body: cleanText,
        status: `Přiřazeno k tiketu #${ticket.id}`,
        createdAt: nowIso,
      };
      db.emails.unshift(inboundEmail);
      saveDb();

      // Notifikace řešiteli na jeho pracovní e-mail
      const assignee = db.employees.find((e) => e.id === ticket.assigneeId);
      if (assignee) {
        await sendEmail(db, saveDb, {
          to: assignee.email,
          subject: `[Interní upozornění] Nová odpověď v tiketu #${ticket.id}`,
          body: `Dobrý den,\n\nučitel ${msg.authorName} odpověděl e-mailem v tiketu #${ticket.id} (${ticket.title}):\n\n„${cleanText}“\n\nOtevřete prosím webový Helpdesk pro odpověď.`,
          ticketId: ticket.id,
        });
      }

      return { action: 'replied', ticket, message: msg, email: inboundEmail };
    }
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
    to: cfg.helpdeskEmail,
    subject: cleanSubject,
    body: cleanText,
    status: `Vytvořen nový tiket #${newTicket.id}`,
    createdAt: nowIso,
  };
  db.emails.unshift(inboundEmail);
  saveDb();

  // Automatické potvrzení učiteli s [Tiket #ID]
  await sendEmail(db, saveDb, {
    to: cleanFrom,
    subject: `[Tiket #${newTicket.id}] ${newTicket.title}`,
    body: `${REPLY_DELIMITER}\n\nDobrý den,\nváš e-mail byl přijat jako tiket #${newTicket.id} a automaticky přiřazen řešiteli: ${routing.assignee.name} (${routing.category.name}).\n\nPokud chcete doplnit další informace, jednoduše odpovězte na tento e-mail (neměňte prosím předmět).`,
    ticketId: newTicket.id,
  });

  // Notifikace přiřazenému zaměstnanci
  if (routing.assignee && routing.assignee.email) {
    await sendEmail(db, saveDb, {
      to: routing.assignee.email,
      subject: `[Nový tiket #${newTicket.id}] ${newTicket.title}`,
      body: `Dobrý den,\nbyl vám automaticky přiřazen nový tiket #${newTicket.id} od ${senderDisplayName} (${cleanFrom}).\n\nKategorie: ${routing.category.name}\nDůvod přiřazení: ${routing.reason}\n\nZpráva:\n${cleanText}`,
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
          const db = loadDb();
          await processInboundEmail(db, saveDb, {
            fromEmail: fromObj?.address || '',
            fromName: fromObj?.name || '',
            subject: parsed.subject || '',
            body: textBody || '(Prázdný e-mail)',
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
  startImapPoller,
};
