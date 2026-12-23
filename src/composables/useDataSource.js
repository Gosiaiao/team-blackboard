import { reactive, computed } from 'vue';
import { TOKEN_KEY, ADMIN_TOKEN_KEY, LAST_ROOM_KEY } from '../utils/format.js';

export const DATA_SOURCE_KEY = 'silin_data_source_v1';

const DEFAULT_SOURCE = {
  mode: 'origin', // 'origin' | 'custom-server' | 'supabase'
  url: '',
  anonKey: '',
  label: ''
};

export function normalizeBaseUrl(raw) {
  const trimmed = String(raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('请输入合法的 URL（以 http:// 或 https:// 开头）');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('服务器地址仅支持 http:// 或 https://');
  }
  return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
}

function loadStoredSource() {
  try {
    const raw = localStorage.getItem(DATA_SOURCE_KEY);
    if (!raw) return { ...DEFAULT_SOURCE };
    const parsed = JSON.parse(raw);
    if (!parsed || !['origin', 'custom-server', 'supabase'].includes(parsed.mode)) {
      return { ...DEFAULT_SOURCE };
    }
    if (parsed.mode === 'origin') return { ...DEFAULT_SOURCE };
    const cleanUrl = normalizeBaseUrl(parsed.url || '');
    if (!cleanUrl) return { ...DEFAULT_SOURCE };
    if (parsed.mode === 'supabase' && !String(parsed.anonKey || '').trim()) {
      return { ...DEFAULT_SOURCE };
    }
    return {
      mode: parsed.mode,
      url: cleanUrl,
      anonKey: parsed.mode === 'supabase' ? String(parsed.anonKey || '').trim() : '',
      label: String(parsed.label || '').trim().slice(0, 40)
    };
  } catch {
    return { ...DEFAULT_SOURCE };
  }
}

const source = reactive(loadStoredSource());
const listeners = new Set();

export function onDataSourceChanged(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function notifyChanged() {
  for (const fn of listeners) {
    try {
      fn({ ...source });
    } catch {}
  }
}

export function applyDataSource(nextConfig, { preserveAuth = false, roomId = '' } = {}) {
  const mode = ['origin', 'custom-server', 'supabase'].includes(nextConfig?.mode)
    ? nextConfig.mode
    : 'origin';

  let normalized = { ...DEFAULT_SOURCE };
  if (mode !== 'origin') {
    const cleanUrl = normalizeBaseUrl(nextConfig?.url || '');
    if (!cleanUrl) throw new Error('请填写有效的地址');
    const cleanKey = mode === 'supabase' ? String(nextConfig?.anonKey || '').trim() : '';
    if (mode === 'supabase' && !cleanKey) throw new Error('请填写 Supabase Anon Key');
    normalized = {
      mode,
      url: cleanUrl,
      anonKey: cleanKey,
      label: String(nextConfig?.label || '').trim().slice(0, 40)
    };
  }

  const changed =
    source.mode !== normalized.mode ||
    source.url !== normalized.url ||
    source.anonKey !== normalized.anonKey;

  source.mode = normalized.mode;
  source.url = normalized.url;
  source.anonKey = normalized.anonKey;
  source.label = normalized.label;

  try {
    if (source.mode === 'origin') {
      localStorage.removeItem(DATA_SOURCE_KEY);
    } else {
      localStorage.setItem(DATA_SOURCE_KEY, JSON.stringify({ ...normalized }));
    }
  } catch {}

  if (changed && !preserveAuth) {
    try {
      localStorage.removeItem(TOKEN_KEY);
      sessionStorage.removeItem(ADMIN_TOKEN_KEY);
    } catch {}
  }

  if (roomId) {
    try {
      localStorage.setItem(LAST_ROOM_KEY, String(roomId).trim());
    } catch {}
  }

  if (changed) notifyChanged();
  return { ...source };
}

export function resetDataSource() {
  return applyDataSource({ mode: 'origin' });
}

export function getApiBaseUrl() {
  return source.mode === 'custom-server' ? source.url : '';
}

export function resolveAssetUrl(url) {
  const str = String(url || '');
  if (!str) return '';
  if (/^https?:\/\//i.test(str) || str.startsWith('data:') || str.startsWith('blob:')) {
    return str;
  }
  if (str.startsWith('/uploads/') && source.mode === 'custom-server' && source.url) {
    return `${source.url}${str}`;
  }
  return str;
}

function bytesToBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(b64u) {
  const padded = b64u.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64u.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function encodeConnectionHash(config = source, extra = {}) {
  if (!config || (config.mode !== 'custom-server' && config.mode !== 'supabase')) {
    if (extra.target === 'admin') return `${window.location.origin}/admin`;
    if (extra.room) return `${window.location.origin}/r/${encodeURIComponent(extra.room)}`;
    return `${window.location.origin}/`;
  }
  const payload = {
    v: 1,
    mode: config.mode,
    url: normalizeBaseUrl(config.url),
    ...(config.mode === 'supabase' && config.anonKey ? { anonKey: String(config.anonKey).trim() } : {}),
    ...(config.label ? { label: String(config.label).trim().slice(0, 40) } : {}),
    ...(extra.room ? { room: String(extra.room).trim() } : {}),
    ...(extra.target ? { target: String(extra.target).trim() } : {})
  };
  const encoded = bytesToBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  return `${window.location.origin}/connect#c=${encoded}`;
}

export function decodeConnectionHash(hashStr) {
  const raw = String(hashStr || '').replace(/^#/, '').trim();
  if (!raw) return null;
  const match = raw.match(/(?:^|&)c=([A-Za-z0-9_-]+)/);
  if (!match) return null;
  try {
    const json = new TextDecoder().decode(base64UrlToBytes(match[1]));
    const parsed = JSON.parse(json);
    if (!parsed || (parsed.mode !== 'custom-server' && parsed.mode !== 'supabase')) return null;
    const cleanUrl = normalizeBaseUrl(parsed.url || '');
    if (!cleanUrl) return null;
    if (parsed.mode === 'supabase' && !String(parsed.anonKey || '').trim()) return null;
    return {
      mode: parsed.mode,
      url: cleanUrl,
      anonKey: parsed.mode === 'supabase' ? String(parsed.anonKey || '').trim() : '',
      label: String(parsed.label || '').trim().slice(0, 40),
      room: parsed.room ? String(parsed.room).trim() : '',
      target: parsed.target ? String(parsed.target).trim() : ''
    };
  } catch {
    return null;
  }
}

export function buildInviteUrl(roomId) {
  if (source.mode === 'origin') {
    return `${window.location.origin}/r/${encodeURIComponent(roomId)}`;
  }
  return encodeConnectionHash(source, { room: roomId });
}

export function buildAdminEntryUrl() {
  if (source.mode === 'origin') {
    return `${window.location.origin}/admin`;
  }
  return encodeConnectionHash(source, { target: 'admin' });
}

export function useDataSource() {
  const isOrigin = computed(() => source.mode === 'origin');
  const isCustomServer = computed(() => source.mode === 'custom-server');
  const isSupabase = computed(() => source.mode === 'supabase');
  const sourceBadgeText = computed(() => {
    if (source.mode === 'supabase') {
      return source.label ? `SUPABASE · ${source.label}` : 'BYO SUPABASE';
    }
    if (source.mode === 'custom-server') {
      if (source.label) return `SERVER · ${source.label}`;
      try {
        return `SERVER · ${new URL(source.url).host}`;
      } catch {
        return 'BYO SERVER';
      }
    }
    return 'DEFAULT NODE';
  });

  return {
    source,
    isOrigin,
    isCustomServer,
    isSupabase,
    sourceBadgeText,
    applyDataSource,
    resetDataSource,
    getApiBaseUrl,
    resolveAssetUrl,
    encodeConnectionHash,
    decodeConnectionHash,
    buildInviteUrl,
    buildAdminEntryUrl
  };
}
