import crypto from 'node:crypto';
import { ADMIN_KEY, TOKEN_SECRET, ADMIN_TOKEN_SECRET, isValidRole, ROLE_MAP } from './config.js';

function base64UrlEncode(str) {
  return Buffer.from(str, 'utf8').toString('base64url');
}

function base64UrlDecode(str) {
  return Buffer.from(str, 'base64url').toString('utf8');
}

function sign(encodedPayload, secret) {
  return crypto
    .createHmac('sha256', secret)
    .update(encodedPayload)
    .digest('base64url');
}

export function verifySecret(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string') return false;
  const a = Buffer.from(expected.trim(), 'utf8');
  const b = Buffer.from(provided.trim(), 'utf8');
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function verifyAdminKey(key) {
  return verifySecret(key, ADMIN_KEY);
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password, storedHash) {
  if (typeof password !== 'string' || typeof storedHash !== 'string') return false;
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, hex] = parts;
  try {
    const expected = Buffer.from(hex, 'hex');
    const actual = crypto.scryptSync(password, salt, expected.length);
    if (expected.length !== actual.length) return false;
    return crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

export function createToken({ id, room_id, role, name }) {
  const safeName = String(name || '').trim().slice(0, 20) || ROLE_MAP[role].label;
  const payload = {
    id: String(id),
    room_id: String(room_id),
    role,
    name: safeName,
    iat: Date.now()
  };
  const encoded = base64UrlEncode(JSON.stringify(payload));
  const sig = sign(encoded, TOKEN_SECRET);
  return `${encoded}.${sig}`;
}

export function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = sign(encoded, TOKEN_SECRET);
  if (!verifySecret(sig, expectedSig)) return null;
  try {
    const payload = JSON.parse(base64UrlDecode(encoded));
    if (!payload || !payload.id || !payload.room_id || !isValidRole(payload.role)) return null;
    return {
      id: String(payload.id),
      room_id: String(payload.room_id),
      role: payload.role,
      name: String(payload.name || ROLE_MAP[payload.role].label).slice(0, 20)
    };
  } catch {
    return null;
  }
}

export function generateRoomAdminKey(roomId) {
  return `rmk_${String(roomId)}_${crypto.randomBytes(12).toString('hex')}`;
}

export function parseRoomAdminKeyRoomId(rawKey) {
  const cleaned = String(rawKey || '').trim();
  const m = cleaned.match(/^rmk_(r_[a-zA-Z0-9_-]+)_[a-f0-9]{16,}$/i);
  return m ? m[1] : null;
}

export function createAdminToken({ scope = 'super', room_id = null } = {}) {
  const normalizedScope = scope === 'room' ? 'room' : 'super';
  const payload = {
    admin: true,
    scope: normalizedScope,
    room_id: normalizedScope === 'room' ? String(room_id || '') : null,
    iat: Date.now()
  };
  const encoded = base64UrlEncode(JSON.stringify(payload));
  const sig = sign(encoded, ADMIN_TOKEN_SECRET);
  return `${encoded}.${sig}`;
}

export function verifyAdminToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = sign(encoded, ADMIN_TOKEN_SECRET);
  if (!verifySecret(sig, expectedSig)) return null;
  try {
    const payload = JSON.parse(base64UrlDecode(encoded));
    if (!payload || payload.admin !== true) return null;
    if (payload.scope === 'room') {
      if (!payload.room_id) return null;
      return { scope: 'room', room_id: String(payload.room_id) };
    }
    return { scope: 'super', room_id: null };
  } catch {
    return null;
  }
}
