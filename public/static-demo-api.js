/**
 * Vestavěný lokální backend pro statický hosting (např. GitHub Pages),
 * kde neběží Node.js server. Ukládá data do localStorage prohlížeče a
 * implementuje všechny endpointy helpdesku 1:1 s backendem v server.js.
 */
(function initStaticDemoApi(global) {
  const DB_STORAGE_KEY = 'spsd_helpdesk_static_db_v2';
  const SESSIONS_STORAGE_KEY = 'spsd_helpdesk_static_sessions_v2';
  const TEACHER_OTP_STORAGE_KEY = 'spsd_helpdesk_static_otps_v1';
  const REPLY_DELIMITER = '--- Odpovězte nad tento řádek ---';
  const AVATAR_COLORS = ['#1d63dc', '#0d9488', '#7c3aed', '#d97706', '#e11d48', '#0284c7', '#475569'];
  const VALID_STATUSES = ['Nový', 'V řešení', 'Čeká na učitele', 'Vyřešeno'];
  const VALID_PRIORITIES = ['Nízká', 'Normální', 'Vysoká'];
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  function isValidEmail(email) {
    return EMAIL_RE.test(String(email || '').trim());
  }

  function normalizeCzech(text) {
    return String(text || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
  }

  function escapeRegExp(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function matchesKeyword(normalizedText, normalizedKeyword) {
    if (!normalizedText || !normalizedKeyword) return false;
    const escaped = escapeRegExp(normalizedKeyword);
    const pattern =
      normalizedKeyword.length <= 3
        ? new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`)
        : new RegExp(`(?:^|[^a-z0-9])${escaped}`);
    return pattern.test(normalizedText);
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

  function createSeedData() {
    const nowIso = new Date().toISOString();
    return {
      nextTicketId: 1,
      nextMessageId: 1,
      nextEmailId: 1,
      nextCategoryId: 7,
      nextEmployeeId: 6,
      nextAdminId: 2,
      nextTeacherId: 3,
      settings: {
        schoolName: 'SPŠ dopravní Motol',
        helpdeskTitle: 'SPŠD Helpdesk',
        helpdeskEmail: 'podpora@sps-dopravni.cz',
      },
      admins: [
        {
          id: 1,
          username: 'admin',
          name: 'Hlavní administrátor',
          email: 'admin@sps-dopravni.cz',
          password: 'admin123',
          createdAt: nowIso,
        },
      ],
      teachers: [
        {
          id: 1,
          name: 'Učitel SPŠD (Bartu49220)',
          email: 'bartu49220@mot.sps-dopravni.cz',
          active: true,
          createdAt: nowIso,
        },
        {
          id: 2,
          name: 'Michal (Outlook)',
          email: 'michalbtk@outlook.com',
          active: true,
          createdAt: nowIso,
        },
      ],
      employees: [
        {
          id: 1,
          name: 'Ing. Jan Novák',
          role: 'Správce AV techniky a učeben',
          email: 'jan.novak@sps-dopravni.cz',
          initials: 'JN',
          color: '#1d63dc',
          outOfOffice: false,
        },
        {
          id: 2,
          name: 'Bc. Petra Dvořáková',
          role: 'Správce sítí a Wi-Fi (Motol)',
          email: 'petra.dvorakova@sps-dopravni.cz',
          initials: 'PD',
          color: '#0d9488',
          outOfOffice: false,
        },
        {
          id: 3,
          name: 'Tomáš Svoboda',
          role: 'Správce Bakalářů, M365 a účtů',
          email: 'tomas.svoboda@sps-dopravni.cz',
          initials: 'TS',
          color: '#7c3aed',
          outOfOffice: false,
        },
        {
          id: 4,
          name: 'Martin Kučera',
          role: 'Technik PC, tiskáren a odborného SW',
          email: 'martin.kucera@sps-dopravni.cz',
          initials: 'MK',
          color: '#d97706',
          outOfOffice: false,
        },
        {
          id: 5,
          name: 'Josef Horák',
          role: 'Správa budovy a dílen (Motol)',
          email: 'josef.horak@sps-dopravni.cz',
          initials: 'JH',
          color: '#475569',
          outOfOffice: false,
        },
      ],
      categories: [
        {
          id: 1,
          name: 'Projektor & AV technika',
          assigneeId: 1,
          backupAssigneeId: 4,
          keywords: [
            'projektor', 'dataprojektor', 'tabule', 'interaktivni', 'zvuk',
            'reproduktor', 'reproduktory', 'hdmi', 'vga', 'obraz', 'platno',
            'mikrofon', 'kamera', 'televize', 'monitor', 'ovladac',
          ],
        },
        {
          id: 2,
          name: 'Wi-Fi, internet & síť',
          assigneeId: 2,
          backupAssigneeId: 3,
          keywords: [
            'wifi', 'wi-fi', 'internet', 'sit', 'eduroam', 'pripojeni', 'router',
            'switch', 'kabel', 'lan', 'vypadek', 'pomaly', 'ip', 'vpn', 'zastrcka',
          ],
        },
        {
          id: 3,
          name: 'Bakaláři, M365 & účty',
          assigneeId: 3,
          backupAssigneeId: 2,
          keywords: [
            'bakalari', 'bakalar', 'heslo', 'ucet', 'prihlaseni', 'prihlasit',
            'teams', 'office', 'outlook', 'email', 'mail', 'onedrive', 'sharepoint',
            'pristup', 'znamky', 'rozvrh', 'tridnice', 'moodle',
          ],
        },
        {
          id: 4,
          name: 'Hardware, tiskárny & CAD/SW',
          assigneeId: 4,
          backupAssigneeId: 1,
          keywords: [
            'pocitac', 'pc', 'notebook', 'tiskarna', 'tisk', 'toner', 'papir',
            'skener', 'mys', 'klavesnice', 'windows', 'aktualizace', 'autocad',
            'cad', 'inventor', 'solidworks', 'software', 'instalace', 'program', 'modra smrt',
          ],
        },
        {
          id: 5,
          name: 'Správa budovy & dílny Motol',
          assigneeId: 5,
          backupAssigneeId: 4,
          keywords: [
            'dilna', 'dilny', 'zarovka', 'svetlo', 'topeni', 'okno', 'dvere',
            'zamek', 'klic', 'lavice', 'zidle', 'elektrika', 'zasuvka', 'voda',
            'klimatizace', 'zaluzie', 'udrzba', 'skrinka', 'vytah',
          ],
        },
        {
          id: 6,
          name: 'Ostatní / Dispečink IT',
          assigneeId: 3,
          backupAssigneeId: 4,
          keywords: [],
          isDefault: true,
        },
      ],
      tickets: [],
      messages: [],
      emails: [],
    };
  }

  function loadDb() {
    try {
      const raw = global.localStorage.getItem(DB_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.employees) && Array.isArray(parsed.categories)) {
          return parsed;
        }
      }
    } catch (_) {}
    const seed = createSeedData();
    saveDb(seed);
    return seed;
  }

  function saveDb(db) {
    try {
      global.localStorage.setItem(DB_STORAGE_KEY, JSON.stringify(db));
    } catch (_) {}
  }

  function loadSessions() {
    try {
      return JSON.parse(global.localStorage.getItem(SESSIONS_STORAGE_KEY) || '{}') || {};
    } catch (_) {
      return {};
    }
  }

  function saveSessions(sessions) {
    try {
      global.localStorage.setItem(SESSIONS_STORAGE_KEY, JSON.stringify(sessions));
    } catch (_) {}
  }

  function loadOtps() {
    try {
      return JSON.parse(global.localStorage.getItem(TEACHER_OTP_STORAGE_KEY) || '{}') || {};
    } catch (_) {
      return {};
    }
  }

  function saveOtps(otps) {
    try {
      global.localStorage.setItem(TEACHER_OTP_STORAGE_KEY, JSON.stringify(otps));
    } catch (_) {}
  }

  function sanitizeAdmin(admin) {
    if (!admin) return null;
    return {
      id: admin.id,
      username: admin.username,
      name: admin.name,
      email: admin.email,
      createdAt: admin.createdAt,
    };
  }

  function sanitizeTeacher(teacher) {
    if (!teacher) return null;
    return {
      id: teacher.id,
      name: teacher.name,
      email: teacher.email,
      active: teacher.active !== false,
      createdAt: teacher.createdAt,
    };
  }

  function getAuthAdmin(db, headers = {}) {
    const auth = headers.Authorization || headers.authorization || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    if (!token) return null;
    const sessions = loadSessions();
    const sess = sessions[token];
    if (!sess || !sess.adminId) return null;
    const admin = (db.admins || []).find((a) => a.id === sess.adminId);
    return admin ? sanitizeAdmin(admin) : null;
  }

  function getAuthTeacher(db, headers = {}) {
    const tHeader = headers['X-Teacher-Token'] || headers['x-teacher-token'] || '';
    const auth = headers.Authorization || headers.authorization || '';
    const token = tHeader || (auth.startsWith('Bearer ') ? auth.slice(7).trim() : '');
    if (!token) return null;
    const sessions = loadSessions();
    const sess = sessions[token];
    if (!sess || !sess.teacherId) return null;
    const teacher = (db.teachers || []).find(
      (t) => t.id === sess.teacherId && t.active !== false
    );
    return teacher ? sanitizeTeacher(teacher) : null;
  }

  function requireAdmin(db, headers) {
    const admin = getAuthAdmin(db, headers);
    if (!admin) {
      const err = new Error('Pro tuto akci je nutné přihlášení administrátora.');
      err.status = 401;
      throw err;
    }
    return admin;
  }

  function requireTeacherOrAdmin(db, headers) {
    const admin = getAuthAdmin(db, headers);
    const teacher = getAuthTeacher(db, headers);
    if (!admin && !teacher) {
      const err = new Error('Pro přístup do Helpdesku se musíte přihlásit jako povolený učitel nebo administrátor.');
      err.status = 401;
      throw err;
    }
    return { admin, teacher };
  }

  function isAllowedTeacherEmail(db, email) {
    const clean = String(email || '').trim().toLowerCase();
    return (db.teachers || []).find(
      (t) => t.active !== false && String(t.email || '').trim().toLowerCase() === clean
    );
  }

  function getMailMode(db) {
    const titlePart = db?.settings?.helpdeskTitle?.trim();
    const schoolPart = db?.settings?.schoolName?.trim();
    return {
      smtpEnabled: false,
      imapEnabled: false,
      helpdeskEmail: db?.settings?.helpdeskEmail || 'podpora@sps-dopravni.cz',
      helpdeskName: [titlePart, schoolPart].filter(Boolean).join(' – ') || 'Helpdesk SPŠ dopravní Motol',
    };
  }

  function pickAvailableAssignee(db, category) {
    const employees = Array.isArray(db.employees) ? db.employees : [];
    const primary = employees.find((e) => e.id === category?.assigneeId);
    const backup = employees.find((e) => e.id === category?.backupAssigneeId);

    if (primary && !primary.outOfOffice) {
      return { employee: primary, usedBackup: false, primaryName: primary.name };
    }
    if (backup && !backup.outOfOffice) {
      return {
        employee: backup,
        usedBackup: true,
        primaryName: primary ? primary.name : 'hlavní řešitel',
      };
    }
    const anyAvailable = employees.find((e) => !e.outOfOffice);
    if (anyAvailable) {
      return {
        employee: anyAvailable,
        usedBackup: true,
        primaryName: primary ? primary.name : 'hlavní řešitel',
      };
    }
    const fallback = primary || backup || employees[0] || {
      id: 0,
      name: 'Nepřiřazeno',
      role: 'Dispečink',
      email: '',
      initials: '??',
      color: '#64748b',
    };
    return { employee: fallback, usedBackup: false, primaryName: fallback.name || '' };
  }

  function routeTicket(db, { title = '', description = '', categoryId = null }) {
    const categories = Array.isArray(db.categories) ? db.categories : [];
    const defaultCategory =
      categories.find((c) => c.isDefault) ||
      categories[categories.length - 1] || {
        id: 0,
        name: 'Ostatní / Dispečink IT',
        assigneeId: null,
        backupAssigneeId: null,
        keywords: [],
      };

    if (categoryId && String(categoryId) !== 'auto') {
      const manualCat = categories.find((c) => Number(c.id) === Number(categoryId));
      if (manualCat) {
        const pick = pickAvailableAssignee(db, manualCat);
        const reason = pick.usedBackup
          ? `Vybrána kategorie „${manualCat.name}“ – ${pick.primaryName} je mimo kancelář, proto přesměrováno na záložního řešitele ${pick.employee.name}`
          : `Vybrána kategorie „${manualCat.name}“ → přiřazeno řešiteli ${pick.employee.name}`;
        return {
          category: manualCat,
          assignee: pick.employee,
          matchedKeywords: [],
          confidence: 100,
          usedBackup: pick.usedBackup,
          reason,
        };
      }
    }

    const normTitle = normalizeCzech(title);
    const normDesc = normalizeCzech(description);
    let bestCategory = null;
    let bestScore = 0;
    let bestMatches = [];

    for (const cat of categories) {
      if (!Array.isArray(cat.keywords) || cat.keywords.length === 0) continue;
      let score = 0;
      const matched = [];
      for (const rawKw of cat.keywords) {
        const kw = normalizeCzech(rawKw).trim();
        if (!kw) continue;
        const inTitle = matchesKeyword(normTitle, kw);
        const inDesc = matchesKeyword(normDesc, kw);
        if (inTitle || inDesc) {
          matched.push(String(rawKw).trim());
          score += (inTitle ? 2 : 0) + (inDesc ? 1 : 0);
        }
      }
      if (score > bestScore) {
        bestScore = score;
        bestCategory = cat;
        bestMatches = matched;
      }
    }

    if (bestCategory && bestScore > 0) {
      const pick = pickAvailableAssignee(db, bestCategory);
      const confidence = Math.min(99, 60 + bestScore * 12);
      const kwList = bestMatches.slice(0, 5).join(', ');
      const reason = pick.usedBackup
        ? `Automaticky rozpoznána klíčová slova (${kwList}) → kategorie „${bestCategory.name}“. ${pick.primaryName} má dovolenou, přesměrováno na záložního řešitele ${pick.employee.name}`
        : `Automaticky rozpoznána klíčová slova: ${kwList}`;
      return {
        category: bestCategory,
        assignee: pick.employee,
        matchedKeywords: bestMatches,
        confidence,
        usedBackup: pick.usedBackup,
        reason,
      };
    }

    const pick = pickAvailableAssignee(db, defaultCategory);
    return {
      category: defaultCategory,
      assignee: pick.employee,
      matchedKeywords: [],
      confidence: 35,
      usedBackup: pick.usedBackup,
      reason: `Nebyla rozpoznána žádná specifická klíčová slova – přiřazeno na „${defaultCategory.name}“ (${pick.employee.name})`,
    };
  }

  function enrichTicket(db, ticket) {
    const assignee = db.employees.find((e) => e.id === ticket.assigneeId) || null;
    const category = db.categories.find((c) => c.id === ticket.categoryId);
    const messageCount = db.messages.filter((m) => m.ticketId === ticket.id).length;
    return {
      ...ticket,
      categoryName: category ? category.name : ticket.categoryName,
      assignee,
      messageCount,
    };
  }

  function recordEmail(db, { to, subject, body, ticketId }) {
    const emailRecord = {
      id: db.nextEmailId++,
      ticketId: ticketId || null,
      direction: 'outbound',
      from: getMailMode(db).helpdeskEmail,
      to,
      subject,
      body,
      status: 'Simulováno (GitHub Pages Demo)',
      createdAt: new Date().toISOString(),
    };
    db.emails.unshift(emailRecord);
    return emailRecord;
  }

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
      if (idx !== -1) text = text.slice(0, idx);
    }
    text = text.replace(/\nDne\s+.+napsal.*:[\s\S]*$/i, '');
    text = text.replace(/\nOn\s+.+wrote:[\s\S]*$/i, '');
    text = text
      .split('\n')
      .filter((line) => !line.trim().startsWith('>'))
      .join('\n')
      .trim();
    return text || String(rawBody || '').trim();
  }

  function fail(status, message) {
    const err = new Error(message);
    err.status = status;
    throw err;
  }

  async function handleRequest(url, options = {}) {
    const method = String(options.method || 'GET').toUpperCase();
    const headers = options.headers || {};
    const body = options.body ? JSON.parse(options.body) : {};
    const cleanPath = String(url).split('?')[0];
    const db = loadDb();

    // AUTH
    if (method === 'POST' && cleanPath === '/api/auth/login') {
      const loginKey = String(body.username || '').trim().toLowerCase();
      const password = String(body.password || '');
      const admin = (db.admins || []).find(
        (a) => a.username.toLowerCase() === loginKey || a.email.toLowerCase() === loginKey
      );
      if (!admin || admin.password !== password) {
        fail(401, 'Neplatné uživatelské jméno nebo heslo.');
      }
      const token = `demo_${Date.now()}_${Math.random().toString(36).slice(2)}`;
      const sessions = loadSessions();
      sessions[token] = { adminId: admin.id, createdAt: Date.now() };
      saveSessions(sessions);
      return { token, admin: sanitizeAdmin(admin) };
    }

    if (method === 'POST' && cleanPath === '/api/auth/logout') {
      const auth = headers.Authorization || headers.authorization || '';
      const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
      if (token) {
        const sessions = loadSessions();
        delete sessions[token];
        saveSessions(sessions);
      }
      return { ok: true };
    }

    if (method === 'GET' && cleanPath === '/api/auth/me') {
      return {
        admin: getAuthAdmin(db, headers),
        teacher: getAuthTeacher(db, headers),
      };
    }

    if (method === 'POST' && cleanPath === '/api/auth/teacher/request-code') {
      const cleanEmail = String(body.email || '').trim().toLowerCase();
      if (!isValidEmail(cleanEmail)) {
        fail(400, 'Zadejte prosím platnou e-mailovou adresu.');
      }
      const teacher = isAllowedTeacherEmail(db, cleanEmail);
      if (!teacher) {
        fail(
          403,
          'Přístup zamítnut. Do Helpdesku se mohou přihlásit pouze povolení učitelé. Tento e-mail není na seznamu povolených účtů.'
        );
      }
      const code = String(Math.floor(100000 + Math.random() * 900000));
      const otps = loadOtps();
      otps[cleanEmail] = { code, teacherId: teacher.id, expiresAt: Date.now() + 10 * 60 * 1000 };
      saveOtps(otps);
      recordEmail(db, {
        to: teacher.email,
        subject: `[${db.settings?.helpdeskTitle || 'SPŠD Helpdesk'}] Ověřovací kód pro přihlášení: ${code}`,
        body: `Dobrý den, ${teacher.name},\n\nváš jednorázový ověřovací kód pro přihlášení je:\n\n${code}\n\n(GitHub Pages běží jako statická ukázka bez SMTP serveru – pro reálné odesílání na Outlook spusťte Node.js server s nastaveným Outlook SMTP.)`,
        ticketId: null,
      });
      saveDb(db);
      return {
        ok: true,
        email: teacher.email,
        teacherName: teacher.name,
        deliveryMode: 'demo',
        demoCode: code,
      };
    }

    if (method === 'POST' && cleanPath === '/api/auth/teacher/verify-code') {
      const cleanEmail = String(body.email || '').trim().toLowerCase();
      const teacher = isAllowedTeacherEmail(db, cleanEmail);
      if (!teacher) {
        fail(403, 'Přístup zamítnut. Tento e-mail není na seznamu povolených učitelů.');
      }
      const otps = loadOtps();
      const entry = otps[cleanEmail];
      const cleanCode = String(body.code || '').replace(/\s+/g, '');
      if (!entry || Date.now() > entry.expiresAt) {
        fail(401, 'Ověřovací kód vypršel nebo nebyl vyžádán.');
      }
      if (entry.code !== cleanCode) {
        fail(401, 'Neplatný ověřovací kód.');
      }
      delete otps[cleanEmail];
      saveOtps(otps);
      const token = `teacher_${Date.now()}_${Math.random().toString(36).slice(2)}`;
      const sessions = loadSessions();
      sessions[token] = { teacherId: teacher.id, email: cleanEmail, createdAt: Date.now() };
      saveSessions(sessions);
      return { token, teacher: sanitizeTeacher(teacher) };
    }

    if (method === 'POST' && cleanPath === '/api/auth/teacher/logout') {
      const tHeader = headers['X-Teacher-Token'] || headers['x-teacher-token'] || '';
      if (tHeader) {
        const sessions = loadSessions();
        delete sessions[tHeader];
        saveSessions(sessions);
      }
      return { ok: true };
    }

    // BOOTSTRAP
    if (method === 'GET' && cleanPath === '/api/bootstrap') {
      const currentAdmin = getAuthAdmin(db, headers);
      const currentTeacher = getAuthTeacher(db, headers);
      if (!currentAdmin && !currentTeacher) {
        return {
          authenticated: false,
          currentAdmin: null,
          currentTeacher: null,
          settings: db.settings,
          mailMode: getMailMode(db),
          employees: [],
          categories: [],
          admins: [],
          teachers: [],
          mailConfig: null,
          tickets: [],
          emails: [],
          stats: { total: 0, open: 0, newCount: 0, resolved: 0, emailsCount: 0 },
        };
      }
      const isAdmin = Boolean(currentAdmin);
      const teacherEmailLower = currentTeacher ? currentTeacher.email.toLowerCase() : '';
      const visibleRawTickets = isAdmin
        ? db.tickets
        : db.tickets.filter((t) => String(t.teacherEmail || '').toLowerCase() === teacherEmailLower);
      const tickets = visibleRawTickets
        .map((t) => enrichTicket(db, t))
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
      return {
        authenticated: true,
        currentAdmin,
        currentTeacher,
        settings: db.settings,
        mailMode: getMailMode(db),
        employees: db.employees,
        categories: db.categories,
        admins: isAdmin ? (db.admins || []).map(sanitizeAdmin) : [],
        teachers: isAdmin ? (db.teachers || []).map(sanitizeTeacher) : [],
        mailConfig: isAdmin
          ? {
              smtpHost: 'smtp.office365.com',
              smtpPort: 587,
              smtpSecure: false,
              smtpUser: '',
              hasSmtpPass: false,
              imapHost: 'outlook.office365.com',
              imapPort: 993,
              imapSecure: true,
              imapUser: '',
              hasImapPass: false,
              imapPollSeconds: 30,
              outlookCopyEmail: '',
            }
          : null,
        tickets,
        emails: visibleEmails,
        stats: {
          total: tickets.length,
          open: tickets.filter((t) => t.status !== 'Vyřešeno').length,
          newCount: tickets.filter((t) => t.status === 'Nový').length,
          resolved: tickets.filter((t) => t.status === 'Vyřešeno').length,
          emailsCount: visibleEmails.length,
        },
      };
    }

    // ROUTING PREVIEW
    if (method === 'POST' && cleanPath === '/api/routing/preview') {
      requireTeacherOrAdmin(db, headers);
      return routeTicket(db, {
        title: body.title || '',
        description: body.description || '',
        categoryId: body.categoryId || 'auto',
      });
    }

    // TICKETS
    const ticketMatch = cleanPath.match(/^\/api\/tickets\/(\d+)$/);
    if (method === 'GET' && ticketMatch) {
      const authCtx = requireTeacherOrAdmin(db, headers);
      const id = Number(ticketMatch[1]);
      const ticket = db.tickets.find((t) => t.id === id);
      if (!ticket) fail(404, 'Tiket nebyl nalezen.');
      if (
        !authCtx.admin &&
        String(ticket.teacherEmail || '').toLowerCase() !== String(authCtx.teacher.email || '').toLowerCase()
      ) {
        fail(403, 'Nemáte oprávnění zobrazit cizí tiket.');
      }
      const messages = db.messages
        .filter((m) => m.ticketId === id)
        .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
      return { ticket: enrichTicket(db, ticket), messages };
    }

    if (method === 'POST' && cleanPath === '/api/tickets') {
      const authCtx = requireTeacherOrAdmin(db, headers);
      const { title, description, teacherName, teacherEmail, room = '', categoryId = 'auto', priority = 'Normální' } = body;
      const effectiveTeacherEmail = !authCtx.admin && authCtx.teacher ? authCtx.teacher.email : teacherEmail;
      const effectiveTeacherName =
        !authCtx.admin && authCtx.teacher
          ? String(teacherName || authCtx.teacher.name || '').trim()
          : String(teacherName || '').trim();
      if (!title?.trim() || !description?.trim() || !effectiveTeacherName || !effectiveTeacherEmail?.trim()) {
        fail(400, 'Vyplňte prosím jméno učitele, e-mail, předmět i popis problému.');
      }
      if (!isValidEmail(effectiveTeacherEmail)) {
        fail(400, 'Zadejte prosím platnou e-mailovou adresu učitele.');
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
        priority: VALID_PRIORITIES.includes(priority) ? priority : 'Normální',
        source: 'Web',
        routingReason: routing.reason,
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
      recordEmail(db, {
        to: ticket.teacherEmail,
        subject: `[Tiket #${ticket.id}] ${ticket.title}`,
        body: `${REPLY_DELIMITER}\n\nDobrý den,\nváš požadavek byl přijat pod číslem #${ticket.id} a automaticky přiřazen řešiteli: ${routing.assignee.name} (${routing.category.name}).\nUčebna / místo: ${ticket.room}\n\nPro doplnění informací můžete psát do webového chatu nebo jednoduše odpovědět na tento e-mail (zachovejte prosím předmět).`,
        ticketId: ticket.id,
      });
      if (routing.assignee && routing.assignee.email) {
        recordEmail(db, {
          to: routing.assignee.email,
          subject: `[Nový tiket #${ticket.id}] ${ticket.title}`,
          body: `Dobrý den,\nbyl vám automaticky přiřazen nový tiket #${ticket.id}.\n\nZadavatel: ${ticket.teacherName} (${ticket.teacherEmail})\nUčebna / místo: ${ticket.room}\nPriorita: ${ticket.priority}\nDůvod přiřazení: ${routing.reason}\n\nPopis:\n${ticket.description}`,
          ticketId: ticket.id,
        });
      }
      saveDb(db);
      return { ticket: enrichTicket(db, ticket), routing };
    }

    const msgMatch = cleanPath.match(/^\/api\/tickets\/(\d+)\/messages$/);
    if (method === 'POST' && msgMatch) {
      const authCtx = requireTeacherOrAdmin(db, headers);
      const id = Number(msgMatch[1]);
      const ticket = db.tickets.find((t) => t.id === id);
      if (!ticket) fail(404, 'Tiket nebyl nalezen.');
      if (
        !authCtx.admin &&
        String(ticket.teacherEmail || '').toLowerCase() !== String(authCtx.teacher.email || '').toLowerCase()
      ) {
        fail(403, 'Nemáte oprávnění psát do cizího tiketu.');
      }
      const { body: msgBody, authorType = 'staff', sendEmailCopy = true } = body;
      if (!msgBody || !String(msgBody).trim()) fail(400, 'Text zprávy nemůže být prázdný.');
      const effectiveAuthorType = !authCtx.admin ? 'teacher' : authorType;
      if (effectiveAuthorType !== 'staff' && effectiveAuthorType !== 'teacher') fail(400, 'Neplatný typ autora zprávy.');

      const nowIso = new Date().toISOString();
      const assignee = db.employees.find((e) => e.id === ticket.assigneeId) || db.employees[0] || {
        name: 'Podpora',
        email: getMailMode(db).helpdeskEmail,
      };
      const isStaff = effectiveAuthorType === 'staff';
      const message = {
        id: db.nextMessageId++,
        ticketId: ticket.id,
        authorName: isStaff ? assignee.name : ticket.teacherName,
        authorEmail: isStaff ? assignee.email : ticket.teacherEmail,
        authorType: isStaff ? 'staff' : 'teacher',
        channel: 'Web',
        body: String(msgBody).trim(),
        sentToEmail: isStaff && Boolean(sendEmailCopy),
        createdAt: nowIso,
      };
      db.messages.push(message);
      ticket.updatedAt = nowIso;
      if (isStaff && ticket.status === 'Nový') ticket.status = 'V řešení';
      else if (!isStaff && (ticket.status === 'Čeká na učitele' || ticket.status === 'Vyřešeno')) {
        ticket.status = 'V řešení';
      }

      let emailRecord = null;
      if (isStaff && sendEmailCopy) {
        emailRecord = recordEmail(db, {
          to: ticket.teacherEmail,
          subject: `Re: [Tiket #${ticket.id}] ${ticket.title}`,
          body: `${REPLY_DELIMITER}\n\nDobrý den,\nřešitel ${assignee.name} přidal odpověď k vašemu tiketu #${ticket.id}:\n\n„${message.body}“\n\nAktuální stav tiketu: ${ticket.status}\nPro odpověď stačí odepsat na tento e-mail (nad čáru nahoře).`,
          ticketId: ticket.id,
        });
      } else if (!isStaff && assignee && assignee.email) {
        emailRecord = recordEmail(db, {
          to: assignee.email,
          subject: `[Nová zpráva v tiketu #${ticket.id}] ${ticket.title}`,
          body: `Učitel ${ticket.teacherName} napsal novou zprávu do tiketu #${ticket.id}:\n\n„${message.body}“`,
          ticketId: ticket.id,
        });
      }
      saveDb(db);
      return { message, ticket: enrichTicket(db, ticket), email: emailRecord };
    }

    if (method === 'PATCH' && ticketMatch) {
      requireAdmin(db, headers);
      const id = Number(ticketMatch[1]);
      const ticket = db.tickets.find((t) => t.id === id);
      if (!ticket) fail(404, 'Tiket nebyl nalezen.');
      const { status, priority, assigneeId } = body;
      if (status !== undefined && !VALID_STATUSES.includes(status)) fail(400, 'Neplatný stav tiketu.');
      if (priority !== undefined && !VALID_PRIORITIES.includes(priority)) fail(400, 'Neplatná priorita tiketu.');
      let newAssignee = null;
      if (assigneeId !== undefined) {
        newAssignee = db.employees.find((e) => e.id === Number(assigneeId));
        if (!newAssignee) fail(400, 'Vybraný řešitel neexistuje.');
      }

      const nowIso = new Date().toISOString();
      const changes = [];
      let resolvedNow = false;
      let reassignedTo = null;
      if (status && status !== ticket.status) {
        const oldStatus = ticket.status;
        ticket.status = status;
        changes.push(`stav změněn z „${oldStatus}“ na „${status}“`);
        if (status === 'Vyřešeno') resolvedNow = true;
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
      }
      if (resolvedNow) {
        recordEmail(db, {
          to: ticket.teacherEmail,
          subject: `Re: [Tiket #${ticket.id}] ${ticket.title} (Vyřešeno)`,
          body: `${REPLY_DELIMITER}\n\nDobrý den,\nváš tiket #${ticket.id} („${ticket.title}“) byl označen jako Vyřešeno.\n\nPokud problém přetrvává, stačí odpovědět na tento e-mail a tiket se automaticky znovu otevře.`,
          ticketId: ticket.id,
        });
      }
      if (reassignedTo && reassignedTo.email) {
        recordEmail(db, {
          to: reassignedTo.email,
          subject: `[Přiřazen tiket #${ticket.id}] ${ticket.title}`,
          body: `Dobrý den,\nbyl vám předán tiket #${ticket.id} od ${ticket.teacherName} (${ticket.teacherEmail}).\nUčebna / místo: ${ticket.room}\nStav: ${ticket.status} · Priorita: ${ticket.priority}\n\nOtevřete prosím webový Helpdesk pro zobrazení konverzace.`,
          ticketId: ticket.id,
        });
      }
      saveDb(db);
      return { ticket: enrichTicket(db, ticket) };
    }

    if (method === 'DELETE' && ticketMatch) {
      requireAdmin(db, headers);
      const id = Number(ticketMatch[1]);
      const idx = db.tickets.findIndex((t) => t.id === id);
      if (idx === -1) fail(404, 'Tiket nebyl nalezen.');
      db.tickets.splice(idx, 1);
      db.messages = db.messages.filter((m) => m.ticketId !== id);
      db.emails.forEach((em) => {
        if (em.ticketId === id) em.ticketId = null;
      });
      saveDb(db);
      return { ok: true };
    }

    // SIMULATE INBOUND EMAIL
    if (method === 'POST' && cleanPath === '/api/emails/simulate-inbound') {
      const authCtx = requireTeacherOrAdmin(db, headers);
      const { fromEmail, fromName, subject, body: rawBody } = body;
      const effectiveFromEmail = !authCtx.admin && authCtx.teacher ? authCtx.teacher.email : fromEmail;
      const effectiveFromName =
        !authCtx.admin && authCtx.teacher ? String(fromName || authCtx.teacher.name || '').trim() : fromName;
      if (!effectiveFromEmail?.trim() || !rawBody?.trim()) {
        fail(400, 'Zadejte prosím e-mail odesílatele a text zprávy.');
      }
      if (!isValidEmail(effectiveFromEmail)) {
        fail(400, 'Zadejte prosím platnou e-mailovou adresu odesílatele.');
      }
      const cfg = getMailMode(db);
      const cleanFrom = String(effectiveFromEmail).trim().toLowerCase();
      const cleanSubject = String(subject || '').trim() || '(Bez předmětu)';
      if (
        cleanFrom === cfg.helpdeskEmail.trim().toLowerCase() ||
        /automatick[áa]\s+odpov[ěe][ďd]|automatic\s+reply|out\s+of\s+office/i.test(cleanSubject)
      ) {
        return { ignored: true, reason: 'Ignorováno (vlastní adresa nebo automatická odpověď).' };
      }

      const cleanText = stripEmailQuote(rawBody);
      const idMatch = cleanSubject.match(/\[Tiket\s*#(\d+)\]/i);
      const ticketId = idMatch ? Number(idMatch[1]) : null;
      const explicitFromName = String(effectiveFromName || '').trim();
      const fallbackNameFromEmail = cleanFrom
        .split('@')[0]
        .split(/[._-]/)
        .map((p) => (p ? p[0].toUpperCase() + p.slice(1) : ''))
        .join(' ');
      const senderDisplayName = explicitFromName || fallbackNameFromEmail;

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
          const assignee = db.employees.find((e) => e.id === ticket.assigneeId);
          if (assignee && assignee.email) {
            recordEmail(db, {
              to: assignee.email,
              subject: `[Interní upozornění] Nová odpověď v tiketu #${ticket.id}`,
              body: `Dobrý den,\n\nučitel ${msg.authorName} odpověděl e-mailem v tiketu #${ticket.id} (${ticket.title}):\n\n„${cleanText}“\n\nOtevřete prosím webový Helpdesk pro odpověď.`,
              ticketId: ticket.id,
            });
          }
          saveDb(db);
          return { action: 'replied', ticket, message: msg, email: inboundEmail };
        }
      }

      const routing = routeTicket(db, { title: cleanSubject, description: cleanText, categoryId: 'auto' });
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
      recordEmail(db, {
        to: cleanFrom,
        subject: `[Tiket #${newTicket.id}] ${newTicket.title}`,
        body: `${REPLY_DELIMITER}\n\nDobrý den,\nváš e-mail byl přijat jako tiket #${newTicket.id} a automaticky přiřazen řešiteli: ${routing.assignee.name} (${routing.category.name}).\n\nPokud chcete doplnit další informace, jednoduše odpovězte na tento e-mail (neměňte prosím předmět).`,
        ticketId: newTicket.id,
      });
      if (routing.assignee && routing.assignee.email) {
        recordEmail(db, {
          to: routing.assignee.email,
          subject: `[Nový tiket #${newTicket.id}] ${newTicket.title}`,
          body: `Dobrý den,\nbyl vám automaticky přiřazen nový tiket #${newTicket.id} od ${senderDisplayName} (${cleanFrom}).\n\nKategorie: ${routing.category.name}\nDůvod přiřazení: ${routing.reason}\n\nZpráva:\n${cleanText}`,
          ticketId: newTicket.id,
        });
      }
      saveDb(db);
      return { action: 'created', ticket: newTicket, routing, email: inboundEmail };
    }

    // ADMIN SETTINGS
    if (method === 'PATCH' && cleanPath === '/api/settings') {
      requireAdmin(db, headers);
      const { schoolName, helpdeskTitle, helpdeskEmail } = body;
      if (helpdeskEmail?.trim() && !isValidEmail(helpdeskEmail)) {
        fail(400, 'Zadejte prosím platnou e-mailovou adresu podpory.');
      }
      if (schoolName?.trim()) db.settings.schoolName = schoolName.trim();
      if (helpdeskTitle?.trim()) db.settings.helpdeskTitle = helpdeskTitle.trim();
      if (helpdeskEmail?.trim()) db.settings.helpdeskEmail = helpdeskEmail.trim();
      saveDb(db);
      return { settings: db.settings };
    }

    if (method === 'PATCH' && cleanPath === '/api/settings/mail') {
      requireAdmin(db, headers);
      fail(
        400,
        'GitHub Pages je statický hosting a neumí sám odesílat SMTP e-maily. Pro ostré posílání přímo na Outlook spusťte server (START.bat / Node.js nebo Render.com).'
      );
    }

    if (method === 'POST' && cleanPath === '/api/settings/test-email') {
      requireAdmin(db, headers);
      fail(
        400,
        'Testovací SMTP e-mail vyžaduje běžící Node.js server (GitHub Pages běží jen v prohlížeči).'
      );
    }

    // TEACHERS WHITELIST
    if (method === 'GET' && cleanPath === '/api/teachers') {
      requireAdmin(db, headers);
      return { teachers: (db.teachers || []).map(sanitizeTeacher) };
    }

    if (method === 'POST' && cleanPath === '/api/teachers') {
      requireAdmin(db, headers);
      const { name, email } = body;
      if (!name?.trim() || !email?.trim()) fail(400, 'Vyplňte prosím jméno a e-mail učitele.');
      if (!isValidEmail(email)) fail(400, 'Zadejte prosím platnou e-mailovou adresu učitele.');
      const cleanEmail = email.trim().toLowerCase();
      if ((db.teachers || []).some((t) => String(t.email || '').toLowerCase() === cleanEmail)) {
        fail(409, 'Tento učitelský e-mail už je na seznamu povolených.');
      }
      const teacher = {
        id: (db.nextTeacherId = (db.nextTeacherId || 1) + 1) - 1,
        name: name.trim(),
        email: cleanEmail,
        active: true,
        createdAt: new Date().toISOString(),
      };
      db.teachers = db.teachers || [];
      db.teachers.push(teacher);
      saveDb(db);
      return { teacher: sanitizeTeacher(teacher) };
    }

    const teacherMatch = cleanPath.match(/^\/api\/teachers\/(\d+)$/);
    if (method === 'PATCH' && teacherMatch) {
      requireAdmin(db, headers);
      const teacher = (db.teachers || []).find((t) => t.id === Number(teacherMatch[1]));
      if (!teacher) fail(404, 'Učitel nebyl nalezen.');
      if (body.email !== undefined) {
        const cleanEmail = String(body.email).trim().toLowerCase();
        if (!isValidEmail(cleanEmail)) fail(400, 'Zadejte prosím platnou e-mailovou adresu.');
        if (db.teachers.some((t) => t.id !== teacher.id && String(t.email || '').toLowerCase() === cleanEmail)) {
          fail(409, 'Jiný záznam už tento e-mail používá.');
        }
        teacher.email = cleanEmail;
      }
      if (body.name?.trim()) teacher.name = body.name.trim();
      if (typeof body.active === 'boolean') teacher.active = body.active;
      saveDb(db);
      return { teacher: sanitizeTeacher(teacher) };
    }

    if (method === 'DELETE' && teacherMatch) {
      requireAdmin(db, headers);
      const id = Number(teacherMatch[1]);
      const idx = (db.teachers || []).findIndex((t) => t.id === id);
      if (idx === -1) fail(404, 'Učitel nebyl nalezen.');
      db.teachers.splice(idx, 1);
      saveDb(db);
      return { ok: true };
    }

    // ADMINS
    if (method === 'GET' && cleanPath === '/api/admins') {
      requireAdmin(db, headers);
      return { admins: (db.admins || []).map(sanitizeAdmin) };
    }

    if (method === 'POST' && cleanPath === '/api/admins') {
      requireAdmin(db, headers);
      const { name, username, email, password } = body;
      if (!name?.trim() || !username?.trim() || !email?.trim() || !password || String(password).length < 4) {
        fail(400, 'Vyplňte jméno, přihlašovací jméno, e-mail a heslo (min. 4 znaky).');
      }
      if (!isValidEmail(email)) fail(400, 'Zadejte prosím platnou e-mailovou adresu administrátora.');
      const cleanUser = username.trim().toLowerCase();
      const cleanEmail = email.trim().toLowerCase();
      if (db.admins.some((a) => a.username.toLowerCase() === cleanUser || a.email.toLowerCase() === cleanEmail)) {
        fail(409, 'Administrátor s tímto uživatelským jménem nebo e-mailem už existuje.');
      }
      const newAdmin = {
        id: db.nextAdminId++,
        name: name.trim(),
        username: username.trim(),
        email: cleanEmail,
        password: String(password),
        createdAt: new Date().toISOString(),
      };
      db.admins.push(newAdmin);
      saveDb(db);
      return { admin: sanitizeAdmin(newAdmin) };
    }

    const adminPassMatch = cleanPath.match(/^\/api\/admins\/(\d+)\/password$/);
    if (method === 'PATCH' && adminPassMatch) {
      requireAdmin(db, headers);
      const admin = db.admins.find((a) => a.id === Number(adminPassMatch[1]));
      if (!admin) fail(404, 'Administrátor nebyl nalezen.');
      if (!body.newPassword || String(body.newPassword).length < 4) {
        fail(400, 'Nové heslo musí mít alespoň 4 znaky.');
      }
      admin.password = String(body.newPassword);
      saveDb(db);
      return { ok: true };
    }

    const adminMatch = cleanPath.match(/^\/api\/admins\/(\d+)$/);
    if (method === 'DELETE' && adminMatch) {
      const currentAdmin = requireAdmin(db, headers);
      const id = Number(adminMatch[1]);
      if (db.admins.length <= 1) fail(400, 'Nelze smazat posledního administrátora v systému.');
      if (id === currentAdmin.id) fail(400, 'Nemůžete smazat svůj vlastní právě přihlášený účet.');
      const idx = db.admins.findIndex((a) => a.id === id);
      if (idx === -1) fail(404, 'Administrátor nebyl nalezen.');
      db.admins.splice(idx, 1);
      saveDb(db);
      return { ok: true };
    }

    // EMPLOYEES
    if (method === 'POST' && cleanPath === '/api/employees') {
      requireAdmin(db, headers);
      const { name, role, email } = body;
      if (!name?.trim() || !role?.trim() || !email?.trim()) {
        fail(400, 'Vyplňte jméno, pozici/specializaci a e-mail zaměstnance.');
      }
      if (!isValidEmail(email)) fail(400, 'Zadejte prosím platnou e-mailovou adresu zaměstnance.');
      const cleanEmail = email.trim().toLowerCase();
      if (db.employees.some((e) => e.email.toLowerCase() === cleanEmail)) {
        fail(409, 'Zaměstnanec s tímto e-mailem už v týmu existuje.');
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
      saveDb(db);
      return { employee: emp };
    }

    const empMatch = cleanPath.match(/^\/api\/employees\/(\d+)$/);
    if (method === 'PATCH' && empMatch) {
      requireAdmin(db, headers);
      const emp = db.employees.find((e) => e.id === Number(empMatch[1]));
      if (!emp) fail(404, 'Zaměstnanec nebyl nalezen.');
      if (body.email !== undefined) {
        const cleanEmail = String(body.email).trim().toLowerCase();
        if (!isValidEmail(cleanEmail)) fail(400, 'Zadejte prosím platnou e-mailovou adresu zaměstnance.');
        if (db.employees.some((e) => e.id !== emp.id && e.email.toLowerCase() === cleanEmail)) {
          fail(409, 'Jiný zaměstnanec už tento e-mail používá.');
        }
        emp.email = cleanEmail;
      }
      if (body.name?.trim()) {
        emp.name = body.name.trim();
        emp.initials = makeInitials(emp.name);
      }
      if (body.role?.trim()) emp.role = body.role.trim();
      if (typeof body.outOfOffice === 'boolean') emp.outOfOffice = body.outOfOffice;
      saveDb(db);
      return { employee: emp };
    }

    if (method === 'DELETE' && empMatch) {
      requireAdmin(db, headers);
      const id = Number(empMatch[1]);
      if (db.employees.length <= 1) fail(400, 'V systému musí zůstat alespoň jeden řešitel.');
      const idx = db.employees.findIndex((e) => e.id === id);
      if (idx === -1) fail(404, 'Zaměstnanec nebyl nalezen.');
      db.employees.splice(idx, 1);
      const fallbackId = db.employees[0].id;
      db.categories.forEach((c) => {
        if (c.assigneeId === id) c.assigneeId = fallbackId;
        if (c.backupAssigneeId === id) c.backupAssigneeId = fallbackId;
      });
      db.tickets.forEach((t) => {
        if (t.assigneeId === id) t.assigneeId = fallbackId;
      });
      saveDb(db);
      return { ok: true };
    }

    // CATEGORIES
    if (method === 'POST' && cleanPath === '/api/categories') {
      requireAdmin(db, headers);
      const { name, assigneeId, backupAssigneeId, keywords } = body;
      if (!name?.trim() || !assigneeId) fail(400, 'Vyplňte název kategorie a řešitele.');
      const mainAssigneeId = Number(assigneeId);
      const backupId = backupAssigneeId ? Number(backupAssigneeId) : mainAssigneeId;
      if (!db.employees.some((e) => e.id === mainAssigneeId)) fail(400, 'Vybraný hlavní řešitel neexistuje.');
      if (!db.employees.some((e) => e.id === backupId)) fail(400, 'Vybraný záložní řešitel neexistuje.');
      const kwArray = (Array.isArray(keywords) ? keywords : String(keywords || '').split(','))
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
      if (defaultIdx >= 0) db.categories.splice(defaultIdx, 0, cat);
      else db.categories.push(cat);
      saveDb(db);
      return { category: cat };
    }

    const catMatch = cleanPath.match(/^\/api\/categories\/(\d+)$/);
    if (method === 'PATCH' && catMatch) {
      requireAdmin(db, headers);
      const cat = db.categories.find((c) => c.id === Number(catMatch[1]));
      if (!cat) fail(404, 'Kategorie nebyla nalezena.');
      if (body.assigneeId !== undefined) {
        const nextId = Number(body.assigneeId);
        if (!db.employees.some((e) => e.id === nextId)) fail(400, 'Vybraný hlavní řešitel neexistuje.');
        cat.assigneeId = nextId;
      }
      if (body.backupAssigneeId !== undefined) {
        const nextBackupId = Number(body.backupAssigneeId);
        if (!db.employees.some((e) => e.id === nextBackupId)) fail(400, 'Vybraný záložní řešitel neexistuje.');
        cat.backupAssigneeId = nextBackupId;
      }
      if (body.name?.trim()) {
        cat.name = body.name.trim();
        db.tickets.forEach((t) => {
          if (t.categoryId === cat.id) t.categoryName = cat.name;
        });
      }
      if (body.keywords !== undefined) {
        cat.keywords = (Array.isArray(body.keywords) ? body.keywords : String(body.keywords).split(','))
          .map((k) => String(k).trim())
          .filter(Boolean);
      }
      saveDb(db);
      return { category: cat };
    }

    if (method === 'DELETE' && catMatch) {
      requireAdmin(db, headers);
      const id = Number(catMatch[1]);
      const idx = db.categories.findIndex((c) => c.id === id);
      if (idx === -1) fail(404, 'Kategorie nebyla nalezena.');
      if (db.categories[idx].isDefault) {
        fail(400, 'Výchozí kategorii „Ostatní / Dispečink IT“ nelze smazat.');
      }
      db.categories.splice(idx, 1);
      const defaultCat = db.categories.find((c) => c.isDefault) || db.categories[db.categories.length - 1];
      if (defaultCat) {
        db.tickets.forEach((t) => {
          if (t.categoryId === id) t.categoryId = defaultCat.id;
        });
      }
      saveDb(db);
      return { ok: true };
    }

    // RESET DEMO
    if (method === 'POST' && cleanPath === '/api/reset-demo') {
      requireAdmin(db, headers);
      db.tickets = [];
      db.messages = [];
      db.emails = [];
      db.nextTicketId = 1;
      db.nextMessageId = 1;
      db.nextEmailId = 1;
      saveDb(db);
      return { ok: true };
    }

    fail(404, 'API endpoint nebyl nalezen.');
  }

  global.StaticDemoApi = {
    shouldUseStaticMode() {
      const host = (global.location && global.location.hostname) || '';
      const proto = (global.location && global.location.protocol) || '';
      return host.endsWith('.github.io') || proto === 'file:';
    },
    handleRequest,
  };
})(window);
