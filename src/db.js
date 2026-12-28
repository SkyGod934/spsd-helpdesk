const fs = require('fs');
const path = require('path');
const { hashPassword } = require('./auth');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_PATH = path.join(DATA_DIR, 'helpdesk-db.json');

function createDefaultAdmin(nowIso) {
  return {
    id: 1,
    username: 'admin',
    name: 'Hlavní administrátor',
    email: 'admin@sps-dopravni.cz',
    passwordHash: hashPassword('admin123'),
    createdAt: nowIso,
  };
}

function createDefaultSettings() {
  return {
    schoolName: 'SPŠ dopravní Motol',
    helpdeskTitle: 'SPŠD Helpdesk',
    helpdeskEmail: process.env.HELPDESK_EMAIL || 'podpora@sps-dopravni.cz',
    mail: {
      smtpHost: process.env.SMTP_HOST || '',
      smtpPort: Number(process.env.SMTP_PORT || 587),
      smtpSecure: String(process.env.SMTP_SECURE || 'false') === 'true',
      smtpUser: process.env.SMTP_USER || '',
      smtpPass: process.env.SMTP_PASS || '',
      imapHost: process.env.IMAP_HOST || '',
      imapPort: Number(process.env.IMAP_PORT || 993),
      imapSecure: String(process.env.IMAP_SECURE || 'true') !== 'false',
      imapUser: process.env.IMAP_USER || '',
      imapPass: process.env.IMAP_PASS || '',
      imapPollSeconds: Number(process.env.IMAP_POLL_SECONDS || 30),
      outlookCopyEmail: process.env.OUTLOOK_COPY_EMAIL || '',
    },
    sla: {
      highHours: 4,
      normalHours: 24,
      lowHours: 72,
      reminderIntervalHours: 24,
      autoReminderEnabled: true,
    },
  };
}

function createDefaultTeachers(nowIso) {
  return [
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
  ];
}

function createSeedData() {
  const now = Date.now();
  const h = (hoursAgo) => new Date(now - hoursAgo * 3600 * 1000).toISOString();

  return {
    nextTicketId: 1,
    nextMessageId: 1,
    nextEmailId: 1,
    nextCategoryId: 7,
    nextEmployeeId: 6,
    nextAdminId: 2,
    nextTeacherId: 3,
    nextNotificationId: 1,
    settings: createDefaultSettings(),
    admins: [createDefaultAdmin(h(1))],
    teachers: createDefaultTeachers(h(1)),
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
    notifications: [],
  };
}

let dbCache = null;

function ensureDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function loadDb() {
  if (dbCache) return dbCache;
  ensureDir();
  if (!fs.existsSync(DB_PATH)) {
    dbCache = createSeedData();
    saveDb();
    return dbCache;
  }
  const raw = fs.readFileSync(DB_PATH, 'utf8');
  dbCache = JSON.parse(raw);

  // Bezpečná migrace a kontrola integrity databáze
  let migrated = false;
  if (!Array.isArray(dbCache.admins) || dbCache.admins.length === 0) {
    dbCache.admins = [createDefaultAdmin(new Date().toISOString())];
    dbCache.nextAdminId = 2;
    migrated = true;
  }
  if (!Array.isArray(dbCache.employees) || dbCache.employees.length === 0) {
    dbCache.employees = createSeedData().employees;
    migrated = true;
  }
  if (!Array.isArray(dbCache.categories) || dbCache.categories.length === 0) {
    dbCache.categories = createSeedData().categories;
    migrated = true;
  }
  if (!Array.isArray(dbCache.tickets)) {
    dbCache.tickets = [];
    migrated = true;
  }
  if (!Array.isArray(dbCache.messages)) {
    dbCache.messages = [];
    migrated = true;
  }
  if (!Array.isArray(dbCache.emails)) {
    dbCache.emails = [];
    migrated = true;
  }
  if (!Array.isArray(dbCache.notifications)) {
    dbCache.notifications = [];
    migrated = true;
  }
  if (!dbCache.settings) {
    dbCache.settings = createDefaultSettings();
    migrated = true;
  }
  if (!dbCache.settings.mail) {
    dbCache.settings.mail = createDefaultSettings().mail;
    migrated = true;
  }
  if (!dbCache.settings.sla) {
    dbCache.settings.sla = createDefaultSettings().sla;
    migrated = true;
  }
  if (!Array.isArray(dbCache.teachers)) {
    dbCache.teachers = createDefaultTeachers(new Date().toISOString());
    dbCache.nextTeacherId = 3;
    migrated = true;
  }

  const ensureNextId = (prop, arr) => {
    const minNext = Math.max(...arr.map((item) => Number(item.id) || 0), 0) + 1;
    if (!Number.isInteger(dbCache[prop]) || dbCache[prop] < minNext) {
      dbCache[prop] = minNext;
      migrated = true;
    }
  };
  ensureNextId('nextAdminId', dbCache.admins);
  ensureNextId('nextTeacherId', dbCache.teachers);
  ensureNextId('nextEmployeeId', dbCache.employees);
  ensureNextId('nextCategoryId', dbCache.categories);
  ensureNextId('nextTicketId', dbCache.tickets);
  ensureNextId('nextMessageId', dbCache.messages);
  ensureNextId('nextEmailId', dbCache.emails);
  ensureNextId('nextNotificationId', dbCache.notifications);

  if (migrated) saveDb();

  return dbCache;
}

function saveDb() {
  ensureDir();
  const payload = JSON.stringify(dbCache, null, 2);
  const tmpPath = `${DB_PATH}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, payload, 'utf8');
  try {
    fs.renameSync(tmpPath, DB_PATH);
  } catch (err) {
    // Na Windows může antivirus krátce zamknout soubor při renameSync
    fs.writeFileSync(DB_PATH, payload, 'utf8');
    try {
      fs.unlinkSync(tmpPath);
    } catch (_) {}
  }
}

function resetDb() {
  dbCache = createSeedData();
  saveDb();
  return dbCache;
}

module.exports = {
  loadDb,
  saveDb,
  resetDb,
};
