const crypto = require('crypto');

const sessions = new Map(); // token -> { adminId, createdAt }
const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hodin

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
  getAuthenticatedAdmin,
  sanitizeAdmin,
  makeRequireAdmin,
};
