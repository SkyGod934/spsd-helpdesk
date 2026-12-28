const crypto = require('crypto');

const sessions = new Map(); // token -> { adminId, createdAt }
const teacherSessions = new Map(); // token -> { teacherId, email, createdAt }
const teacherOtps = new Map(); // normalizedEmail -> { code, teacherId, expiresAt, attempts }
const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hodin
const OTP_TTL_MS = 10 * 60 * 1000; // 10 minut
const OTP_MAX_ATTEMPTS = 5;

const loginAttempts = new Map(); // ip -> { count, resetAt }
const LOGIN_WINDOW_MS = 15 * 60 * 1000; // 15 minut
const LOGIN_MAX_ATTEMPTS = 10;

function cleanupExpiredSessions() {
  const now = Date.now();
  for (const [token, sess] of sessions.entries()) {
    if (now - sess.createdAt > SESSION_TTL_MS) {
      sessions.delete(token);
    }
  }
  for (const [token, sess] of teacherSessions.entries()) {
    if (now - sess.createdAt > SESSION_TTL_MS) {
      teacherSessions.delete(token);
    }
  }
  for (const [email, otp] of teacherOtps.entries()) {
    if (now > otp.expiresAt) {
      teacherOtps.delete(email);
    }
  }
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, storedHash) {
  try {
    if (!storedHash || typeof storedHash !== 'string' || !storedHash.includes(':')) return false;
    const [salt, originalHex] = storedHash.split(':');
    if (!salt || !originalHex) return false;
    const derived = crypto.scryptSync(String(password), salt, 64);
    const original = Buffer.from(originalHex, 'hex');
    if (derived.length !== original.length) return false;
    return crypto.timingSafeEqual(derived, original);
  } catch {
    return false;
  }
}

function createSession(adminId) {
  cleanupExpiredSessions();
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, { adminId, createdAt: Date.now() });
  return token;
}

function revokeSession(token) {
  if (token) sessions.delete(token);
}

function revokeSessionsByAdminId(adminId, exceptToken = null) {
  for (const [token, sess] of sessions.entries()) {
    if (sess.adminId === adminId && token !== exceptToken) {
      sessions.delete(token);
    }
  }
}

function checkLoginRateLimit(key) {
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry) return { allowed: true };
  if (now > entry.resetAt) {
    loginAttempts.delete(key);
    return { allowed: true };
  }
  if (entry.count >= LOGIN_MAX_ATTEMPTS) {
    const retryAfterSec = Math.ceil((entry.resetAt - now) / 1000);
    return { allowed: false, retryAfterSec };
  }
  return { allowed: true };
}

function recordFailedLogin(key) {
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry || now > entry.resetAt) {
    loginAttempts.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

function clearLoginFailures(key) {
  loginAttempts.delete(key);
}

function extractToken(req) {
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  return null;
}

function extractTeacherToken(req) {
  const headerToken = req.headers['x-teacher-token'];
  if (typeof headerToken === 'string' && headerToken.trim()) {
    return headerToken.trim();
  }
  return extractToken(req);
}

function createTeacherOtp(teacher) {
  cleanupExpiredSessions();
  const cleanEmail = String(teacher.email || '').trim().toLowerCase();
  const code = String(crypto.randomInt(100000, 1000000));
  teacherOtps.set(cleanEmail, {
    code,
    teacherId: teacher.id,
    expiresAt: Date.now() + OTP_TTL_MS,
    attempts: 0,
  });
  return code;
}

function verifyTeacherOtp(email, submittedCode) {
  cleanupExpiredSessions();
  const cleanEmail = String(email || '').trim().toLowerCase();
  const entry = teacherOtps.get(cleanEmail);
  if (!entry) {
    return { ok: false, error: 'Ověřovací kód vypršel nebo nebyl vyžádán. Požádejte prosím o nový kód.' };
  }
  if (Date.now() > entry.expiresAt) {
    teacherOtps.delete(cleanEmail);
    return { ok: false, error: 'Platnost ověřovacího kódu vypršela. Požádejte prosím o nový kód.' };
  }
  if (entry.attempts >= OTP_MAX_ATTEMPTS) {
    teacherOtps.delete(cleanEmail);
    return { ok: false, error: 'Příliš mnoho chybných pokusů. Požádejte prosím o nový ověřovací kód.' };
  }
  const cleanCode = String(submittedCode || '').replace(/\s+/g, '');
  const expectedBuf = Buffer.from(entry.code);
  const actualBuf = Buffer.from(cleanCode);
  const match =
    expectedBuf.length === actualBuf.length && crypto.timingSafeEqual(expectedBuf, actualBuf);
  if (!match) {
    entry.attempts += 1;
    return { ok: false, error: 'Neplatný ověřovací kód. Zkontrolujte kód z e-mailu.' };
  }
  teacherOtps.delete(cleanEmail);
  return { ok: true, teacherId: entry.teacherId };
}

function createTeacherSession(teacher) {
  cleanupExpiredSessions();
  const token = crypto.randomBytes(32).toString('hex');
  teacherSessions.set(token, {
    teacherId: teacher.id,
    email: String(teacher.email || '').trim().toLowerCase(),
    createdAt: Date.now(),
  });
  return token;
}

function revokeTeacherSession(token) {
  if (token) teacherSessions.delete(token);
}

function revokeTeacherSessionsById(teacherId) {
  for (const [token, sess] of teacherSessions.entries()) {
    if (sess.teacherId === teacherId) {
      teacherSessions.delete(token);
    }
  }
}

function sanitizeTeacher(teacher) {
  return {
    id: teacher.id,
    name: teacher.name,
    email: teacher.email,
    active: teacher.active !== false,
    createdAt: teacher.createdAt,
  };
}

function getAuthenticatedTeacher(req, db) {
  const token = extractTeacherToken(req);
  if (!token) return null;
  const sess = teacherSessions.get(token);
  if (!sess) return null;
  if (Date.now() - sess.createdAt > SESSION_TTL_MS) {
    teacherSessions.delete(token);
    return null;
  }
  const teacher = (db.teachers || []).find(
    (t) => t.id === sess.teacherId && t.active !== false
  );
  if (!teacher) {
    teacherSessions.delete(token);
    return null;
  }
  return sanitizeTeacher(teacher);
}

function getAuthenticatedAdmin(req, db) {
  const token = extractToken(req);
  if (!token) return null;
  const sess = sessions.get(token);
  if (!sess) return null;
  if (Date.now() - sess.createdAt > SESSION_TTL_MS) {
    sessions.delete(token);
    return null;
  }
  const admin = (db.admins || []).find((a) => a.id === sess.adminId);
  if (!admin) {
    sessions.delete(token);
    return null;
  }
  return {
    id: admin.id,
    username: admin.username,
    name: admin.name,
    email: admin.email,
    createdAt: admin.createdAt,
  };
}

function sanitizeAdmin(admin) {
  return {
    id: admin.id,
    username: admin.username,
    name: admin.name,
    email: admin.email,
    createdAt: admin.createdAt,
  };
}

function makeRequireAdmin(loadDb) {
  return (req, res, next) => {
    const db = loadDb();
    const admin = getAuthenticatedAdmin(req, db);
    if (!admin) {
      return res.status(401).json({
        error: 'Pro tuto akci musíte být přihlášen jako administrátor.',
      });
    }
    req.admin = admin;
    next();
  };
}

function makeRequireTeacherOrAdmin(loadDb) {
  return (req, res, next) => {
    const db = loadDb();
    const admin = getAuthenticatedAdmin(req, db);
    const teacher = getAuthenticatedTeacher(req, db);
    if (!admin && !teacher) {
      return res.status(401).json({
        error: 'Pro přístup do Helpdesku se musíte přihlásit jako povolený učitel nebo administrátor.',
      });
    }
    req.admin = admin;
    req.teacher = teacher;
    next();
  };
}

module.exports = {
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
};
