import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import tls from 'node:tls';
import crypto from 'node:crypto';
import {
  MAIL_OUTBOX_LOG,
  MAIL_PROVIDER,
  SMTP_HOST,
  SMTP_PORT,
  SMTP_SECURE,
  SMTP_USER,
  SMTP_PASS,
  RESEND_API_KEY,
  MAIL_FROM,
  APP_PUBLIC_URL,
  MAIL_OFFLINE_GRACE_MS,
  MAIL_BATCH_WINDOW_MS
} from './config.js';

export function resolveMailProvider() {
  if (['off', 'log', 'smtp', 'resend'].includes(MAIL_PROVIDER)) {
    if (MAIL_PROVIDER === 'smtp' && (!SMTP_HOST || !SMTP_USER || !SMTP_PASS)) {
      return 'log';
    }
    if (MAIL_PROVIDER === 'resend' && !RESEND_API_KEY) {
      return 'log';
    }
    return MAIL_PROVIDER;
  }
  if (RESEND_API_KEY) return 'resend';
  if (SMTP_HOST && SMTP_USER && SMTP_PASS) return 'smtp';
  return 'log';
}

export function getMailServiceStatus() {
  const provider = resolveMailProvider();
  return {
    provider,
    configured: provider === 'smtp' || provider === 'resend',
    smtpHost: provider === 'smtp' ? SMTP_HOST : '',
    smtpPort: provider === 'smtp' ? SMTP_PORT : 0,
    batchWindowMs: MAIL_BATCH_WINDOW_MS,
    offlineGraceMs: MAIL_OFFLINE_GRACE_MS
  };
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function extractEmailAddress(addr) {
  const raw = String(addr || '').trim();
  const match = raw.match(/<([^>]+)>/);
  return (match ? match[1] : raw).trim();
}

function encodeMimeHeaderUtf8(str) {
  return `=?UTF-8?B?${Buffer.from(String(str || ''), 'utf8').toString('base64')}?=`;
}

function wrapBase64(str) {
  const b64 = Buffer.from(String(str || ''), 'utf8').toString('base64');
  return b64.match(/.{1,76}/g)?.join('\r\n') || '';
}

function buildMimeMessage({ from, to, subject, text, html }) {
  const boundary = `bb_${crypto.randomBytes(12).toString('hex')}`;
  const fromEmail = extractEmailAddress(from);
  const toEmail = extractEmailAddress(to);
  const domain = fromEmail.split('@')[1] || 'localhost';
  const msgId = `<${Date.now()}.${crypto.randomBytes(8).toString('hex')}@${domain}>`;

  const headers = [
    `From: ${encodeMimeHeaderUtf8('需求黑板')} <${fromEmail}>`,
    `To: <${toEmail}>`,
    `Subject: ${encodeMimeHeaderUtf8(subject)}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: ${msgId}`,
    `MIME-Version: 1.0`,
    `Content-Type: multipart/alternative; boundary="${boundary}"`
  ];

  const parts = [
    `--${boundary}`,
    `Content-Type: text/plain; charset=UTF-8`,
    `Content-Transfer-Encoding: base64`,
    ``,
    wrapBase64(text),
    `--${boundary}`,
    `Content-Type: text/html; charset=UTF-8`,
    `Content-Transfer-Encoding: base64`,
    ``,
    wrapBase64(html),
    `--${boundary}--`,
    ``
  ];

  return `${headers.join('\r\n')}\r\n\r\n${parts.join('\r\n')}`;
}

function createSmtpReader(initialSocket) {
  let socket = initialSocket;
  let buffer = '';
  let closed = false;
  let pending = null;

  function onData(chunk) {
    buffer += chunk.toString('utf8');
    tryResolve();
  }

  function onError(err) {
    if (pending) {
      const p = pending;
      pending = null;
      p.reject(err);
    }
  }

  function onClose() {
    closed = true;
    if (pending) {
      const p = pending;
      pending = null;
      p.reject(new Error('SMTP 连接已提前关闭'));
    }
  }

  function attach(sock) {
    socket = sock;
    socket.on('data', onData);
    socket.on('error', onError);
    socket.on('close', onClose);
  }

  function detach() {
    if (!socket) return;
    socket.off('data', onData);
    socket.off('error', onError);
    socket.off('close', onClose);
  }

  function tryResolve() {
    if (!pending) return;
    const lines = buffer.split(/\r?\n/);
    // Keep trailing incomplete fragment
    const completeLines = lines.slice(0, -1);
    for (let i = 0; i < completeLines.length; i += 1) {
      const line = completeLines[i];
      if (/^\d{3} /.test(line)) {
        const respLines = completeLines.slice(0, i + 1);
        buffer = lines.slice(i + 1).join('\r\n');
        const code = Number(line.slice(0, 3));
        const p = pending;
        pending = null;
        p.resolve({ code, text: respLines.join('\n') });
        return;
      }
    }
  }

  function readResponse() {
    if (closed && !buffer) {
      return Promise.reject(new Error('SMTP 连接已关闭'));
    }
    return new Promise((resolve, reject) => {
      pending = { resolve, reject };
      tryResolve();
    });
  }

  function replaceSocket(nextSocket) {
    detach();
    buffer = '';
    closed = false;
    attach(nextSocket);
  }

  attach(initialSocket);

  return {
    getSocket: () => socket,
    readResponse,
    replaceSocket,
    async sendCommand(cmd, expectedCodes) {
      socket.write(`${cmd}\r\n`);
      const resp = await readResponse();
      if (!expectedCodes.includes(resp.code)) {
        throw new Error(`SMTP 响应异常 (${resp.code}): ${resp.text}`);
      }
      return resp;
    },
    destroy() {
      detach();
      try {
        socket.end();
        socket.destroy();
      } catch {}
    }
  };
}

export async function sendViaSmtp({
  host = SMTP_HOST,
  port = SMTP_PORT,
  secure = SMTP_SECURE,
  user = SMTP_USER,
  pass = SMTP_PASS,
  from = MAIL_FROM,
  to,
  subject,
  text,
  html,
  timeoutMs = 15000,
  allowPlaintext = false
}) {
  if (!host || !port || !user || !pass) {
    throw new Error('SMTP 配置不完整（需要 host / port / user / pass）');
  }

  const rawSocket = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`SMTP 连接超时 (${host}:${port})`));
    }, timeoutMs);
    const sock = secure
      ? tls.connect({ host, port, servername: host }, () => {
          clearTimeout(timer);
          resolve(sock);
        })
      : net.connect({ host, port }, () => {
          clearTimeout(timer);
          resolve(sock);
        });
    sock.setTimeout(timeoutMs, () => {
      sock.destroy(new Error(`SMTP 通信超时 (${host}:${port})`));
    });
    sock.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });

  const reader = createSmtpReader(rawSocket);
  try {
    const greet = await reader.readResponse();
    if (greet.code !== 220) {
      throw new Error(`SMTP 握手失败 (${greet.code}): ${greet.text}`);
    }

    const ehlo = await reader.sendCommand('EHLO team-blackboard.local', [250]);

    if (!secure) {
      const supportsStartTls = /STARTTLS/i.test(ehlo.text);
      if (supportsStartTls) {
        await reader.sendCommand('STARTTLS', [220]);
        const tlsSocket = await new Promise((resolve, reject) => {
          const upgraded = tls.connect({ socket: reader.getSocket(), servername: host }, () => resolve(upgraded));
          upgraded.once('error', reject);
        });
        tlsSocket.setTimeout(timeoutMs, () => {
          tlsSocket.destroy(new Error('SMTP TLS 通信超时'));
        });
        reader.replaceSocket(tlsSocket);
        await reader.sendCommand('EHLO team-blackboard.local', [250]);
      } else if (!allowPlaintext) {
        throw new Error('SMTP 服务器不支持 STARTTLS 加密传输');
      }
    }

    await reader.sendCommand('AUTH LOGIN', [334]);
    await reader.sendCommand(Buffer.from(user, 'utf8').toString('base64'), [334]);
    try {
      await reader.sendCommand(Buffer.from(pass, 'utf8').toString('base64'), [235]);
    } catch (authErr) {
      if (/535/.test(authErr.message) && /qq\.com$/i.test(host)) {
        throw new Error('QQ 邮箱 SMTP 认证失败 (535)：请确认 SMTP_PASS 填写的是 16 位授权码而非 QQ 登录密码');
      }
      throw authErr;
    }

    const fromAddr = extractEmailAddress(from || user);
    const toAddr = extractEmailAddress(to);
    try {
      await reader.sendCommand(`MAIL FROM:<${fromAddr}>`, [250]);
    } catch (fromErr) {
      if (/501/.test(fromErr.message) && /qq\.com$/i.test(host)) {
        throw new Error('QQ 邮箱拒绝发件人 (501)：MAIL_FROM 必须与 SMTP_USER 保持一致（或将 MAIL_FROM 留空）');
      }
      throw fromErr;
    }
    await reader.sendCommand(`RCPT TO:<${toAddr}>`, [250, 251]);
    await reader.sendCommand('DATA', [354]);

    const rawMime = buildMimeMessage({ from: fromAddr, to: toAddr, subject, text, html });
    // Dot-stuff lines beginning with "." per RFC 5321
    const stuffed = rawMime.replace(/\r?\n/g, '\r\n').replace(/^\./gm, '..');
    reader.getSocket().write(`${stuffed}\r\n.\r\n`);
    const dataResp = await reader.readResponse();
    if (dataResp.code !== 250) {
      throw new Error(`SMTP 投递失败 (${dataResp.code}): ${dataResp.text}`);
    }

    try {
      await reader.sendCommand('QUIT', [221, 250]);
    } catch {}
    return { provider: 'smtp', to: toAddr };
  } finally {
    reader.destroy();
  }
}

async function sendViaResend({ to, subject, text, html }) {
  if (!RESEND_API_KEY) {
    throw new Error('缺少 RESEND_API_KEY');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${RESEND_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from: MAIL_FROM,
        to: [extractEmailAddress(to)],
        subject,
        text,
        html
      }),
      signal: controller.signal
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(`Resend API 错误 (${res.status}): ${data.message || data.error || '发送失败'}`);
    }
    return { provider: 'resend', id: data.id || null, to: extractEmailAddress(to) };
  } finally {
    clearTimeout(timer);
  }
}

function sendViaLog({ to, subject, text, html, meta = null }) {
  fs.mkdirSync(path.dirname(MAIL_OUTBOX_LOG), { recursive: true });
  const record = {
    ts: new Date().toISOString(),
    provider: 'log',
    from: MAIL_FROM,
    to: extractEmailAddress(to),
    subject,
    text,
    html,
    meta
  };
  fs.appendFileSync(MAIL_OUTBOX_LOG, `${JSON.stringify(record)}\n`, 'utf8');
  console.log(`[mail:log] -> ${record.to} | ${subject}`);
  return { provider: 'log', to: record.to };
}

export async function sendMail({ to, subject, text, html, meta = null }) {
  const provider = resolveMailProvider();
  if (provider === 'off') {
    return { provider: 'off', skipped: true, to };
  }
  if (provider === 'resend') {
    return sendViaResend({ to, subject, text, html });
  }
  if (provider === 'smtp') {
    return sendViaSmtp({ to, subject, text, html });
  }
  return sendViaLog({ to, subject, text, html, meta });
}

function formatClock(ts) {
  const d = new Date(ts || Date.now());
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function buildDigestContent({ roomId = '', roomName, items, baseUrl }) {
  const cleanUrl = String(baseUrl || APP_PUBLIC_URL || '').replace(/\/+$/, '');
  const roomUrl = cleanUrl
    ? (roomId ? `${cleanUrl}/r/${encodeURIComponent(roomId)}` : `${cleanUrl}/`)
    : '';
  const count = items.length;
  const subject = count === 1
    ? `[需求黑板] ${roomName} · ${items[0].category}`
    : `[需求黑板] ${roomName} · 你离线期间有 ${count} 条新提醒`;

  const textLines = [
    `你在「${roomName}」离线期间收到 ${count} 条高价值提醒：`,
    ''
  ];
  for (const it of items) {
    textLines.push(`- [${it.category}] ${it.summary}${it.detail ? ` — ${it.detail}` : ''} (${formatClock(it.createdAt)})`);
  }
  if (roomUrl) {
    textLines.push('', `直达房间：${roomUrl}`);
  }
  textLines.push('', '如需关闭或修改接收邮箱，可在工作台右上角「邮箱提醒」图标中随时调整。');

  const htmlItems = items
    .map(
      (it) => `
      <li style="margin:0 0 10px;padding:10px 12px;border:1px solid #e4e4e7;border-left:3px solid #ff7b00;background:#fafafa;list-style:none;">
        <div style="font-size:11px;font-weight:700;color:#ff7b00;margin-bottom:3px;">${escapeHtml(it.category)} · ${escapeHtml(formatClock(it.createdAt))}</div>
        <div style="font-size:14px;color:#18181b;font-weight:600;">${escapeHtml(it.summary)}</div>
        ${it.detail ? `<div style="font-size:13px;color:#52525b;margin-top:4px;white-space:pre-wrap;">${escapeHtml(it.detail)}</div>` : ''}
      </li>`
    )
    .join('');

  const linkHtml = roomUrl
    ? `<p style="margin:18px 0 0;"><a href="${escapeHtml(roomUrl)}" style="display:inline-block;padding:10px 16px;background:#18181b;color:#ffffff;text-decoration:none;font-size:13px;font-weight:700;">直达房间工作台 →</a></p>`
    : '';

  const html = `<!doctype html>
<html lang="zh-CN">
<body style="margin:0;padding:24px;background:#f4f4f5;font-family:'PingFang SC','Microsoft YaHei',system-ui,sans-serif;color:#18181b;">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #d4d4d8;padding:24px;">
    <div style="font-size:11px;letter-spacing:0.08em;color:#71717a;font-weight:700;">BLACKBOARD // OFFLINE DIGEST</div>
    <h1 style="margin:8px 0 6px;font-size:20px;">${escapeHtml(roomName)}</h1>
    <p style="margin:0 0 16px;font-size:14px;color:#3f3f46;">你离线期间收到 <strong>${count}</strong> 条需要关注的提醒：</p>
    <ul style="margin:0;padding:0;">${htmlItems}</ul>
    ${linkHtml}
    <p style="margin:20px 0 0;padding-top:12px;border-top:1px solid #e4e4e7;font-size:12px;color:#71717a;">
      如需关闭离线邮件提醒或更换邮箱，请在工作台右上角信封图标「邮箱提醒」中修改。
    </p>
  </div>
</body>
</html>`;

  return { subject, text: textLines.join('\n'), html };
}

export function createOfflineNotifier({ isMemberOnline, getLastDisconnectedAt, getRoomById, getTargets }) {
  const pendingByMember = new Map();

  function clearEntry(memberId) {
    const entry = pendingByMember.get(memberId);
    if (entry?.timer) {
      clearTimeout(entry.timer);
    }
    pendingByMember.delete(memberId);
  }

  function scheduleFlush(memberId, delayMs) {
    const entry = pendingByMember.get(memberId);
    if (!entry) return;
    if (entry.timer) clearTimeout(entry.timer);
    entry.timer = setTimeout(() => {
      flush(memberId).catch((err) => {
        console.error('[mail] flush failed:', err.message);
      });
    }, Math.max(0, delayMs));
    if (typeof entry.timer.unref === 'function') {
      entry.timer.unref();
    }
  }

  async function flush(memberId) {
    const entry = pendingByMember.get(memberId);
    if (!entry) return;

    if (isMemberOnline(memberId)) {
      clearEntry(memberId);
      return;
    }

    const lastOff = getLastDisconnectedAt(memberId);
    if (lastOff && MAIL_OFFLINE_GRACE_MS > 0) {
      const elapsed = Date.now() - lastOff;
      if (elapsed < MAIL_OFFLINE_GRACE_MS) {
        scheduleFlush(memberId, MAIL_OFFLINE_GRACE_MS - elapsed);
        return;
      }
    }

    pendingByMember.delete(memberId);
    if (entry.timer) clearTimeout(entry.timer);

    const targets = getTargets(entry.roomId, [memberId]);
    if (!targets.length || !entry.items.length) return;
    const target = targets[0];
    const room = getRoomById(entry.roomId);
    const roomName = room?.name || '需求黑板';
    const { subject, text, html } = buildDigestContent({
      roomId: entry.roomId,
      roomName,
      items: entry.items,
      baseUrl: APP_PUBLIC_URL
    });

    await sendMail({
      to: target.email,
      subject,
      text,
      html,
      meta: {
        kind: 'offline_digest',
        roomId: entry.roomId,
        memberId,
        itemCount: entry.items.length,
        categories: entry.items.map((i) => i.category)
      }
    });
  }

  function enqueue(roomId, recipientIds, event) {
    if (resolveMailProvider() === 'off') return;
    const offlineIds = [...new Set((recipientIds || []).filter(Boolean).map(String))]
      .filter((id) => !isMemberOnline(id));
    if (!offlineIds.length) return;

    const targets = getTargets(roomId, offlineIds);
    if (!targets.length) return;

    const item = {
      category: String(event.category || '提醒'),
      summary: String(event.summary || '').trim(),
      detail: String(event.detail || '').trim().slice(0, 240),
      cardId: event.cardId || null,
      actorName: String(event.actorName || ''),
      createdAt: event.createdAt || Date.now()
    };

    for (const target of targets) {
      let entry = pendingByMember.get(target.id);
      if (!entry) {
        entry = { roomId, items: [], timer: null };
        pendingByMember.set(target.id, entry);
      }
      if (entry.items.length < 20) {
        entry.items.push(item);
      }
      if (!entry.timer) {
        scheduleFlush(target.id, Math.max(MAIL_BATCH_WINDOW_MS, 0));
      }
    }
  }

  function onMemberConnected(memberId) {
    clearEntry(memberId);
  }

  async function sendTestMail(member, email, room, originUrl = '') {
    const roomName = room?.name || '需求黑板';
    const baseUrl = APP_PUBLIC_URL || String(originUrl || '').replace(/\/+$/, '');
    const { subject, text, html } = buildDigestContent({
      roomId: room?.id || '',
      roomName,
      items: [
        {
          category: '测试邮件',
          summary: `${member.name}，你的离线邮箱提醒通道已联通`,
          detail: '当你在黑板处于离线状态时，派单、转派、待验收、退回修改、@提及 和私聊将在聚合窗口内合并成一封摘要发送至此邮箱。',
          createdAt: Date.now()
        }
      ],
      baseUrl
    });

    const result = await sendMail({
      to: email,
      subject: `[需求黑板] 测试邮件 · ${roomName}`,
      text,
      html,
      meta: { kind: 'test', roomId: room?.id || '', memberId: member.id }
    });

    if (result.provider === 'off') {
      return {
        ok: false,
        provider: 'off',
        to: email,
        message: '当前服务端已关闭邮件发送（MAIL_PROVIDER=off）'
      };
    }

    return {
      ok: true,
      provider: result.provider,
      to: result.to,
      message: result.provider === 'log'
        ? '当前为本地模拟模式，测试邮件已写入 data/mail-outbox.log'
        : `测试邮件已通过 ${result.provider.toUpperCase()} 发送至 ${result.to}`
    };
  }

  return {
    enqueue,
    onMemberConnected,
    sendTestMail,
    getPendingCount: (memberId) => pendingByMember.get(memberId)?.items.length || 0
  };
}
