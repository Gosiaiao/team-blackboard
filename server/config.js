import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const ROOT_DIR = path.resolve(__dirname, '..');

const ENV_FILE = path.join(ROOT_DIR, '.env');
if (fs.existsSync(ENV_FILE) && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile(ENV_FILE);
}

export const DATA_DIR = process.env.DATA_DIR && process.env.DATA_DIR.trim()
  ? path.resolve(process.env.DATA_DIR.trim())
  : path.join(ROOT_DIR, 'data');
export const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
export const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
export const DIST_DIR = path.join(ROOT_DIR, 'dist');
export const DB_PATH = path.join(DATA_DIR, 'blackboard.db');
export const ADMIN_KEY_FILE = path.join(DATA_DIR, 'admin-key.txt');

function loadOrCreateAdminKey() {
  if (process.env.ADMIN_KEY && process.env.ADMIN_KEY.trim()) {
    return process.env.ADMIN_KEY.trim();
  }
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (fs.existsSync(ADMIN_KEY_FILE)) {
    const existing = fs.readFileSync(ADMIN_KEY_FILE, 'utf8').trim();
    if (existing) return existing;
  }
  const generated = crypto.randomBytes(12).toString('hex');
  fs.writeFileSync(ADMIN_KEY_FILE, `${generated}\n`, { mode: 0o600 });
  return generated;
}

export function generateRoomPasscode() {
  return crypto.randomBytes(6).toString('hex');
}

export const PORT = Number(process.env.PORT || 3080);
export const HOST = process.env.HOST || '0.0.0.0';
export const ADMIN_KEY = loadOrCreateAdminKey();
export const TOKEN_SECRET = process.env.BOARD_TOKEN_SECRET || `blackboard-member-${ADMIN_KEY}`;
export const ADMIN_TOKEN_SECRET = process.env.ADMIN_TOKEN_SECRET || `blackboard-admin-${ADMIN_KEY}`;
export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024; // 100MB
export const CORS_ALLOWED_ORIGINS = String(process.env.CORS_ALLOWED_ORIGINS ?? '*').trim();

// Offline email notifications (zero-dependency: SMTP / Resend / local log)
export const MAIL_OUTBOX_LOG = path.join(DATA_DIR, 'mail-outbox.log');
export const MAIL_PROVIDER = String(process.env.MAIL_PROVIDER || 'auto').trim().toLowerCase();
export const SMTP_HOST = String(process.env.SMTP_HOST || '').trim();
export const SMTP_PORT = Number(process.env.SMTP_PORT || 465);
export const SMTP_SECURE = process.env.SMTP_SECURE !== undefined && process.env.SMTP_SECURE !== ''
  ? String(process.env.SMTP_SECURE).trim().toLowerCase() === 'true'
  : SMTP_PORT === 465;
export const SMTP_USER = String(process.env.SMTP_USER || '').trim();
export const SMTP_PASS = String(process.env.SMTP_PASS || '').trim();
export const RESEND_API_KEY = String(process.env.RESEND_API_KEY || '').trim();
export const MAIL_FROM = String(process.env.MAIL_FROM || SMTP_USER || 'team-blackboard@localhost').trim();
export const APP_PUBLIC_URL = String(process.env.APP_PUBLIC_URL || '').trim().replace(/\/+$/, '');
export const MAIL_OFFLINE_GRACE_MS = Math.max(0, Number(process.env.MAIL_OFFLINE_GRACE_MS ?? 30000));
export const MAIL_BATCH_WINDOW_MS = Math.max(0, Number(process.env.MAIL_BATCH_WINDOW_MS ?? 180000));

export const ALLOWED_FILE_TYPES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.zip': 'application/zip',
  '.7z': 'application/x-7z-compressed',
  '.rar': 'application/vnd.rar',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.xls': 'application/vnd.ms-excel',
  '.csv': 'text/csv',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.doc': 'application/msword',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.json': 'application/json',
  '.psd': 'image/vnd.adobe.photoshop',
  '.ase': 'application/octet-stream',
  '.aseprite': 'application/octet-stream',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.gd': 'text/plain',
  '.tres': 'text/plain',
  '.tscn': 'text/plain',
  '.log': 'text/plain'
};

export const INLINE_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);
export const INLINE_VIDEO_EXTS = new Set(['.mp4', '.webm']);
export const INLINE_AUDIO_EXTS = new Set(['.mp3', '.wav', '.ogg']);

export const ROLES = [
  { id: 'planner', label: '策划', emoji: '📐', color: '#f6d365', noteBg: '#fff5c4', ink: '#5a4308' },
  { id: 'coder', label: '程序', emoji: '💻', color: '#7dd3fc', noteBg: '#dff3ff', ink: '#0f3d5e' },
  { id: 'artist', label: '美术', emoji: '🎨', color: '#fda4af', noteBg: '#ffe3e8', ink: '#6b1c2d' },
  { id: 'writer', label: '文案', emoji: '✍️', color: '#86efac', noteBg: '#dffce8', ink: '#144d2b' }
];

export const ROLE_MAP = Object.fromEntries(ROLES.map((r) => [r.id, r]));

export const STATUSES = [
  { id: 'todo', label: '待接取', emoji: '📝' },
  { id: 'in_progress', label: '进行中', emoji: '🔥' },
  { id: 'review', label: '待验收', emoji: '👀' },
  { id: 'done', label: '已完成', emoji: '✅' }
];

export const STATUS_MAP = Object.fromEntries(STATUSES.map((s) => [s.id, s]));

export const MEMBER_STATES = [
  { id: 'working', label: '正常推进', color: '#4ade80' },
  { id: 'waiting', label: '等待对接', color: '#facc15' },
  { id: 'blocked', label: '卡住了求支援', color: '#fb7185' },
  { id: 'away', label: '暂离 / 休息', color: '#94a3b8' }
];

export const PRIORITIES = [
  { id: 'urgent', label: '紧急阻塞' },
  { id: 'high', label: '重要' },
  { id: 'normal', label: '常规' }
];

export function isValidRole(role) {
  return Boolean(ROLE_MAP[role]);
}

export function isValidStatus(status) {
  return Boolean(STATUS_MAP[status]);
}

export function isValidPriority(priority) {
  return priority === 'urgent' || priority === 'high' || priority === 'normal';
}

export function isValidMemberState(state) {
  return state === 'working' || state === 'waiting' || state === 'blocked' || state === 'away';
}
