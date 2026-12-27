<script setup>
import { ref, computed, watch } from 'vue';
import { showToast } from '../composables/useToast.js';

const props = defineProps({
  store: { type: Object, required: true }
});

const email = ref('');
const notifyEnabled = ref(false);
const saving = ref(false);
const testing = ref(false);
const errorMsg = ref('');
const feedbackMsg = ref('');

const isOpen = computed(() => props.store.state.isMailModalOpen);
const service = computed(() => props.store.state.mailSettings?.mailService || null);

watch(
  [isOpen, () => props.store.state.mailSettings?.email, () => props.store.state.mailSettings?.email_notify],
  ([open, nextEmail, nextNotify]) => {
    if (!open) return;
    email.value = nextEmail || '';
    notifyEnabled.value = Boolean(nextNotify);
    errorMsg.value = '';
    feedbackMsg.value = '';
  },
  { immediate: true }
);

const serviceLabel = computed(() => {
  const provider = service.value?.provider || 'log';
  if (props.store.state.demoMode) {
    return '演示沙盒模式（纯前端模拟，不发送真实邮件）';
  }
  if (provider === 'smtp') {
    const host = String(service.value?.smtpHost || '').toLowerCase();
    const port = service.value?.smtpPort || 465;
    if (host.includes('qq.com')) return `已配置 QQ 邮箱 SMTP 通道（${port} SSL）`;
    return `已配置 SMTP 发信通道（${port}）`;
  }
  if (provider === 'resend') return '已配置 Resend HTTPS 发信通道';
  if (provider === 'off') return '服务端已关闭邮件发送（MAIL_PROVIDER=off）';
  return '本地日志模拟模式（未配 SMTP/Resend，将写入 data/mail-outbox.log）';
});

const serviceToneClass = computed(() => {
  const provider = service.value?.provider || 'log';
  if (!props.store.state.demoMode && (provider === 'smtp' || provider === 'resend')) return 'is-ok';
  if (provider === 'off') return 'is-off';
  return 'is-log';
});

const batchWindowMinutes = computed(() => {
  const ms = Number(service.value?.batchWindowMs ?? 180000);
  if (ms < 60000) return `${Math.round(ms / 1000)} 秒`;
  return `${Math.round(ms / 60000)} 分钟`;
});

const graceSeconds = computed(() => {
  const ms = Number(service.value?.offlineGraceMs ?? 30000);
  return `${Math.round(ms / 1000)} 秒`;
});

async function handleSave() {
  errorMsg.value = '';
  feedbackMsg.value = '';
  saving.value = true;
  try {
    await props.store.saveMailSettings({
      email: email.value.trim(),
      email_notify: notifyEnabled.value
    });
    feedbackMsg.value = notifyEnabled.value
      ? '已保存并开启离线邮箱摘要提醒'
      : '已保存邮箱设置（当前未开启离线提醒）';
    showToast(feedbackMsg.value);
  } catch (err) {
    errorMsg.value = err.message;
  } finally {
    saving.value = false;
  }
}

async function handleTest() {
  errorMsg.value = '';
  feedbackMsg.value = '';
  if (!email.value.trim()) {
    errorMsg.value = '请先填写接收邮箱';
    return;
  }
  testing.value = true;
  try {
    await props.store.saveMailSettings({
      email: email.value.trim(),
      email_notify: notifyEnabled.value
    });
    const res = await props.store.sendTestEmail();
    feedbackMsg.value = res.message || '测试邮件已提交';
    showToast(feedbackMsg.value);
  } catch (err) {
    errorMsg.value = err.message;
  } finally {
    testing.value = false;
  }
}
</script>

<template>
  <div
    v-if="isOpen"
    id="mail-modal-backdrop"
    class="modal-backdrop"
    @click.self="props.store.closeMailModal()"
  >
    <div class="modal-card mail-modal-card" role="dialog" aria-modal="true" aria-labelledby="mail-modal-title">
      <div class="modal-head">
        <div>
          <span class="solid-tag">DISPATCH // MAIL</span>
          <h2 id="mail-modal-title">离线邮箱提醒</h2>
        </div>
        <button
          id="btn-close-mail-modal"
          type="button"
          class="btn-icon"
          aria-label="关闭"
          @click="props.store.closeMailModal()"
        >
          <svg class="i"><use href="#i-x" /></svg>
        </button>
      </div>

      <form id="mail-settings-form" class="modal-body" @submit.prevent="handleSave">
        <div class="mail-status-pill" :class="serviceToneClass">
          <span class="mail-status-dot" aria-hidden="true"></span>
          <span>{{ serviceLabel }}</span>
        </div>

        <div class="field">
          <label for="mail-address-input">接收邮箱 // EMAIL（仅本人可见，不对其他成员公开）</label>
          <input
            id="mail-address-input"
            v-model="email"
            type="email"
            maxlength="120"
            placeholder="例如：name@qq.com 或 name@163.com"
            autocomplete="email"
            @input="errorMsg = ''; feedbackMsg = ''"
          />
        </div>

        <label class="mail-toggle-row" for="mail-notify-toggle">
          <input id="mail-notify-toggle" v-model="notifyEnabled" type="checkbox" />
          <div class="mail-toggle-text">
            <strong>离线时启用邮箱摘要提醒</strong>
            <span>仅当你关闭页面处于离线状态时才触发，在线期间绝不发邮件打扰。</span>
          </div>
        </label>

        <div class="mail-rules-box">
          <div class="mail-rules-title">触发范围与防打扰策略</div>
          <ul>
            <li><strong>高价值事件</strong>：新需求派发、任务转派、待你验收、退回修改、任务/群聊 <code>@提及</code>、一对一私聊</li>
            <li><strong>宽限防误发</strong>：断开连接 {{ graceSeconds }} 内重连上线（如刷新页面）不会发信</li>
            <li><strong>摘要合并</strong>：{{ batchWindowMinutes }} 内多条提醒自动合并成 <strong>1 封</strong>摘要邮件</li>
            <li><strong>不打扰范围</strong>：普通大群闲聊、验收通过、状态更新等低噪音动态不会发信</li>
          </ul>
        </div>

        <div v-if="errorMsg" id="mail-settings-error" class="form-error">{{ errorMsg }}</div>
        <div v-if="feedbackMsg" id="mail-settings-feedback" class="mail-feedback">{{ feedbackMsg }}</div>

        <div class="modal-foot mail-modal-foot">
          <button
            id="btn-mail-test"
            type="button"
            class="btn-secondary"
            :disabled="testing || saving"
            @click="handleTest"
          >
            {{ testing ? '发送中...' : '发送测试邮件' }}
          </button>
          <div class="mail-foot-right">
            <button type="button" class="btn-secondary" @click="props.store.closeMailModal()">取消</button>
            <button id="btn-mail-save" type="submit" class="btn-primary" :disabled="saving || testing">
              {{ saving ? '保存中...' : '保存设置' }}
            </button>
          </div>
        </div>
      </form>
    </div>
  </div>
</template>
