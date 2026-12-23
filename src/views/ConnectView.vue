<script setup>
import { ref, computed, onMounted } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import { useTheme } from '../composables/useTheme.js';
import { showToast } from '../composables/useToast.js';
import {
  useDataSource,
  normalizeBaseUrl
} from '../composables/useDataSource.js';
import { pingSupabase } from '../composables/useSupabaseAdapter.js';
import { useBoardStore } from '../composables/useBoardStore.js';
import { copyText } from '../utils/format.js';
import schemaSql from '../../supabase/schema.sql?raw';

const router = useRouter();
const { themeLabel, toggleTheme } = useTheme();
const {
  source,
  sourceBadgeText,
  applyDataSource,
  resetDataSource,
  encodeConnectionHash,
  decodeConnectionHash
} = useDataSource();

const activeTab = ref(
  source.mode === 'supabase' ? 'supabase' : source.mode === 'custom-server' ? 'custom-server' : 'supabase'
);

// Scheme C: BYO Server
const serverUrl = ref(source.mode === 'custom-server' ? source.url : '');
const serverLabel = ref(source.mode === 'custom-server' ? source.label : '');
const serverTesting = ref(false);
const serverStatus = ref('');
const serverStatusTone = ref('');
const serverShareUrl = ref('');

// Scheme A: BYO Supabase
const sbUrl = ref(source.mode === 'supabase' ? source.url : '');
const sbAnonKey = ref(source.mode === 'supabase' ? source.anonKey : '');
const sbLabel = ref(source.mode === 'supabase' ? source.label : '');
const sbTesting = ref(false);
const sbStatus = ref('');
const sbStatusTone = ref('');
const sbShareUrl = ref('');
const showSqlPreview = ref(false);

const hashBootMessage = ref('');

const currentModeLabel = computed(() => {
  if (source.mode === 'supabase') return '方案 A：BYO Supabase（数据存在你的 Supabase 项目，公共站零落盘）';
  if (source.mode === 'custom-server') return '方案 C：BYO 自托管后端（数据存在你的私有服务器，公共站零落盘）';
  return '默认模式：连接当前同源服务器（/api）';
});

function refreshLiveStore() {
  try {
    const store = useBoardStore(false);
    store.resetLiveSession();
  } catch {}
}

function handleHashBootstrap() {
  const parsed = decodeConnectionHash(window.location.hash);
  if (!parsed) return false;
  try {
    applyDataSource(parsed, { roomId: parsed.room || '' });
    refreshLiveStore();
    hashBootMessage.value =
      parsed.mode === 'supabase'
        ? '已自动应用 Supabase 数据源配置，正在跳转...'
        : `已自动连接自托管后端 ${parsed.url}，正在跳转...`;
    showToast(hashBootMessage.value);
    if (parsed.target === 'admin') {
      router.replace('/admin');
    } else if (parsed.room) {
      router.replace(`/r/${encodeURIComponent(parsed.room)}`);
    } else {
      router.replace('/');
    }
    return true;
  } catch (err) {
    hashBootMessage.value = `配置链接无效：${err.message}`;
    return false;
  }
}

async function testCustomServer() {
  serverStatus.value = '';
  serverStatusTone.value = '';
  let clean;
  try {
    clean = normalizeBaseUrl(serverUrl.value);
    if (!clean) throw new Error('请输入服务器地址');
  } catch (err) {
    serverStatus.value = err.message;
    serverStatusTone.value = 'is-err';
    return false;
  }
  serverTesting.value = true;
  try {
    const res = await fetch(`${clean}/api/ping`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json().catch(() => ({}));
    if (!data?.ok) throw new Error('响应格式不匹配，请确认目标为需求黑板后端');
    serverStatus.value = `✓ 连接成功（服务：${data.service || 'team-blackboard'} v${data.version || '2.0'}）`;
    serverStatusTone.value = 'is-ok';
    serverShareUrl.value = encodeConnectionHash({
      mode: 'custom-server',
      url: clean,
      label: serverLabel.value.trim()
    });
    return true;
  } catch (err) {
    serverStatus.value = `连接失败：${err.message}（请检查 HTTPS/CORS 配置与地址是否正确）`;
    serverStatusTone.value = 'is-err';
    return false;
  } finally {
    serverTesting.value = false;
  }
}

async function saveCustomServer(goTo = '/admin?mode=create') {
  try {
    const clean = normalizeBaseUrl(serverUrl.value);
    if (!clean) throw new Error('请输入服务器地址');
    applyDataSource({
      mode: 'custom-server',
      url: clean,
      label: serverLabel.value.trim()
    });
    refreshLiveStore();
    serverShareUrl.value = encodeConnectionHash({
      mode: 'custom-server',
      url: clean,
      label: serverLabel.value.trim()
    });
    serverStatus.value = `✓ 已切换至自托管后端：${clean}`;
    serverStatusTone.value = 'is-ok';
    showToast('已切换数据源为自托管后端');
    if (goTo) router.push(goTo);
  } catch (err) {
    serverStatus.value = err.message;
    serverStatusTone.value = 'is-err';
  }
}

async function testSupabase() {
  sbStatus.value = '';
  sbStatusTone.value = '';
  let clean;
  try {
    clean = normalizeBaseUrl(sbUrl.value);
    if (!clean) throw new Error('请输入 Supabase Project URL');
    if (!sbAnonKey.value.trim()) throw new Error('请输入 Supabase Anon Key');
  } catch (err) {
    sbStatus.value = err.message;
    sbStatusTone.value = 'is-err';
    return false;
  }
  sbTesting.value = true;
  try {
    const data = await pingSupabase(clean, sbAnonKey.value.trim());
    sbStatus.value = `✓ 连接成功且 schema.sql 已就绪（${data?.service || 'supabase'} v${data?.version || '2.0'}）`;
    sbStatusTone.value = 'is-ok';
    sbShareUrl.value = encodeConnectionHash({
      mode: 'supabase',
      url: clean,
      anonKey: sbAnonKey.value.trim(),
      label: sbLabel.value.trim()
    });
    return true;
  } catch (err) {
    sbStatus.value = err.message;
    sbStatusTone.value = 'is-err';
    return false;
  } finally {
    sbTesting.value = false;
  }
}

async function saveSupabase(goTo = '/admin?mode=create') {
  try {
    const clean = normalizeBaseUrl(sbUrl.value);
    if (!clean) throw new Error('请输入 Supabase Project URL');
    const cleanKey = sbAnonKey.value.trim();
    if (!cleanKey) throw new Error('请输入 Supabase Anon Key');
    applyDataSource({
      mode: 'supabase',
      url: clean,
      anonKey: cleanKey,
      label: sbLabel.value.trim()
    });
    refreshLiveStore();
    sbShareUrl.value = encodeConnectionHash({
      mode: 'supabase',
      url: clean,
      anonKey: cleanKey,
      label: sbLabel.value.trim()
    });
    sbStatus.value = `✓ 已切换至你的 Supabase 项目：${clean}`;
    sbStatusTone.value = 'is-ok';
    showToast('已切换数据源为 BYO Supabase');
    if (goTo) router.push(goTo);
  } catch (err) {
    sbStatus.value = err.message;
    sbStatusTone.value = 'is-err';
  }
}

function switchToDefaultOrigin() {
  resetDataSource();
  refreshLiveStore();
  serverStatus.value = '';
  sbStatus.value = '';
  showToast('已切回默认同源服务器');
}

async function handleCopySql() {
  const ok = await copyText(schemaSql);
  if (ok) showToast('已复制 supabase/schema.sql');
}

function handleDownloadSql() {
  const blob = new Blob([schemaSql], { type: 'application/sql;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'team-blackboard-schema.sql';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast('已下载 schema.sql');
}

async function handleCopy(text, okMsg) {
  const ok = await copyText(text);
  if (ok) showToast(okMsg);
}

onMounted(() => {
  handleHashBootstrap();
});
</script>

<template>
  <div class="home-shell connect-shell">
    <header class="topbar">
      <div class="topbar-group topbar-left">
        <div class="brand">
          <span class="brand-box" aria-hidden="true"><span class="brand-box-pip"></span></span>
          <div class="brand-stack">
            <span class="brand-name">数据源接入</span>
            <span class="brand-code">CONNECT // {{ sourceBadgeText }}</span>
          </div>
        </div>
        <nav class="nav-tabs" aria-label="主导航">
          <RouterLink to="/home" class="nav-tab" style="text-decoration:none;">
            <span class="nav-idx">01</span><span>项目概览</span>
          </RouterLink>
          <RouterLink to="/connect" class="nav-tab active" style="text-decoration:none;">
            <span class="nav-idx">02</span><span>数据源接入</span>
          </RouterLink>
          <RouterLink to="/demo" class="nav-tab" style="text-decoration:none;">
            <span class="nav-idx">03</span><span>交互沙盒</span>
          </RouterLink>
          <RouterLink to="/" class="nav-tab" style="text-decoration:none;">
            <span class="nav-idx">04</span><span>工作台</span>
          </RouterLink>
        </nav>
      </div>
      <div class="topbar-group topbar-right">
        <button type="button" class="btn-secondary btn-sm js-theme-toggle" @click="toggleTheme">
          THEME: <span class="js-theme-label">{{ themeLabel }}</span>
        </button>
      </div>
    </header>

    <main class="home-main connect-main">
      <section v-if="hashBootMessage" class="connect-banner is-ok">
        {{ hashBootMessage }}
      </section>

      <section class="home-panel">
        <div class="dossier-kicker">
          <i class="sq"></i>
          <span>BRING YOUR OWN BACKEND (BYOB) // 零主站数据存储</span>
        </div>
        <h1 class="home-title" style="font-size:clamp(22px,4vw,30px);margin:8px 0;">
          连接你自己的数据库或后端
        </h1>
        <p class="home-lead" style="margin-bottom:14px;">
          本站点可作为纯公共前端外壳使用。通过 <strong>#c= 锚点链接</strong> 分享配置时，浏览器不会将密钥或连接串发送给本站点服务器，你的团队数据完全掌握在你自己的 Supabase 或自托管服务器中。
        </p>

        <div class="connect-current-bar">
          <div>
            <span class="connect-current-label">CURRENT DATA SOURCE //</span>
            <strong>{{ currentModeLabel }}</strong>
          </div>
          <button
            v-if="source.mode !== 'origin'"
            id="btn-reset-origin"
            type="button"
            class="btn-secondary btn-sm"
            @click="switchToDefaultOrigin"
          >
            切回默认同源服务器
          </button>
        </div>
      </section>

      <section class="connect-tabs" role="tablist" aria-label="接入方案">
        <button
          id="connect-tab-supabase"
          type="button"
          role="tab"
          class="connect-tab"
          :class="{ active: activeTab === 'supabase' }"
          @click="activeTab = 'supabase'"
        >
          <strong>方案 A · BYO Supabase</strong>
          <span>免服务器 · 免费 500MB 库 + 1GB 附件 + 实时同步</span>
        </button>
        <button
          id="connect-tab-server"
          type="button"
          role="tab"
          class="connect-tab"
          :class="{ active: activeTab === 'custom-server' }"
          @click="activeTab = 'custom-server'"
        >
          <strong>方案 C · BYO 自托管后端</strong>
          <span>Docker / NAS / VPS 私有部署 · 跨源直连你自己的 Node 服务</span>
        </button>
      </section>

      <!-- 方案 A: BYO Supabase -->
      <section v-if="activeTab === 'supabase'" class="home-panel connect-card">
        <div class="connect-steps">
          <div class="connect-step">
            <span class="connect-step-num">STEP 01</span>
            <div>
              <strong>创建免费 Supabase 项目并运行建表脚本</strong>
              <p class="muted-text" style="margin:4px 0 10px;">
                前往 Supabase 控制台新建项目 → 打开左侧 <strong>SQL Editor</strong> → 粘贴并运行下方脚本（可重复执行，自动建表、启用 RLS 隔离、Realtime 广播与 <code>bb-uploads</code> 存储桶）。
              </p>
              <div class="connect-action-row">
                <button id="btn-copy-sql" type="button" class="btn-primary btn-sm" @click="handleCopySql">
                  一键复制 schema.sql
                </button>
                <button id="btn-download-sql" type="button" class="btn-secondary btn-sm" @click="handleDownloadSql">
                  下载 schema.sql
                </button>
                <button type="button" class="btn-secondary btn-sm" @click="showSqlPreview = !showSqlPreview">
                  {{ showSqlPreview ? '收起预览' : '预览 SQL' }}
                </button>
              </div>
              <pre v-if="showSqlPreview" class="connect-sql-preview"><code>{{ schemaSql }}</code></pre>
            </div>
          </div>

          <div class="connect-step">
            <span class="connect-step-num">STEP 02</span>
            <div style="flex:1;min-width:0;">
              <strong>填入你的 Project URL 与 Anon Key</strong>
              <div class="connect-form-grid">
                <div class="field">
                  <label for="sb-url-input">Supabase Project URL</label>
                  <input
                    id="sb-url-input"
                    v-model="sbUrl"
                    type="url"
                    placeholder="https://xxxxxxxx.supabase.co"
                    autocomplete="off"
                  />
                </div>
                <div class="field">
                  <label for="sb-label-input">显示备注（可选）</label>
                  <input
                    id="sb-label-input"
                    v-model="sbLabel"
                    type="text"
                    maxlength="40"
                    placeholder="例如：我的课程小组"
                  />
                </div>
                <div class="field connect-full">
                  <label for="sb-key-input">Supabase Anon Public Key</label>
                  <input
                    id="sb-key-input"
                    v-model="sbAnonKey"
                    type="password"
                    placeholder="eyJhbGciOiJIUzI1NiIs..."
                    autocomplete="off"
                  />
                </div>
              </div>

              <div v-if="sbStatus" id="sb-connect-status" class="room-lookup-status" :class="sbStatusTone" style="margin-top:10px;">
                <span>{{ sbStatus }}</span>
              </div>

              <div class="connect-action-row" style="margin-top:14px;">
                <button id="btn-test-sb" type="button" class="btn-secondary" :disabled="sbTesting" @click="testSupabase">
                  {{ sbTesting ? '测试中...' : '测试连接并检查表结构' }}
                </button>
                <button id="btn-save-sb" type="button" class="btn-primary" @click="saveSupabase('/admin?mode=create')">
                  保存并前往创建房间 →
                </button>
                <button type="button" class="btn-secondary" @click="saveSupabase('/')">
                  保存并前往登录页
                </button>
              </div>

              <div v-if="sbShareUrl" class="connect-share-box">
                <span class="secret-label">免配置分享链接（仅包含 URL 锚点 #c=，不会发送给本站服务器）</span>
                <div class="secret-val-row">
                  <code id="sb-share-url">{{ sbShareUrl }}</code>
                  <button type="button" class="btn-secondary btn-sm" @click="handleCopy(sbShareUrl, '已复制免配置链接')">
                    复制链接
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- 方案 C: BYO Server -->
      <section v-else class="home-panel connect-card">
        <div class="connect-steps">
          <div class="connect-step">
            <span class="connect-step-num">STEP 01</span>
            <div>
              <strong>启动你自己的需求黑板后端（Node 22 / Docker）</strong>
              <p class="muted-text" style="margin:4px 0 8px;">
                使用本仓库 <code>docker-compose up -d</code> 或 <code>npm start</code> 部署到你的 NAS / VPS / 电脑，并确保公网通过 HTTPS 访问。默认已启用 <code>CORS_ALLOWED_ORIGINS=*</code>（也可收紧为白名单域名）。
              </p>
            </div>
          </div>

          <div class="connect-step">
            <span class="connect-step-num">STEP 02</span>
            <div style="flex:1;min-width:0;">
              <strong>填入你的自托管后端地址</strong>
              <div class="connect-form-grid">
                <div class="field">
                  <label for="srv-url-input">后端地址 // SERVER URL</label>
                  <input
                    id="srv-url-input"
                    v-model="serverUrl"
                    type="url"
                    placeholder="https://bb-api.example.com"
                    autocomplete="off"
                  />
                </div>
                <div class="field">
                  <label for="srv-label-input">显示备注（可选）</label>
                  <input
                    id="srv-label-input"
                    v-model="serverLabel"
                    type="text"
                    maxlength="40"
                    placeholder="例如：家里 NAS"
                  />
                </div>
              </div>

              <div v-if="serverStatus" id="srv-connect-status" class="room-lookup-status" :class="serverStatusTone" style="margin-top:10px;">
                <span>{{ serverStatus }}</span>
              </div>

              <div class="connect-action-row" style="margin-top:14px;">
                <button id="btn-test-srv" type="button" class="btn-secondary" :disabled="serverTesting" @click="testCustomServer">
                  {{ serverTesting ? '探测中...' : '测试连接 (/api/ping)' }}
                </button>
                <button id="btn-save-srv" type="button" class="btn-primary" @click="saveCustomServer('/admin?mode=create')">
                  保存并前往创建房间 →
                </button>
                <button type="button" class="btn-secondary" @click="saveCustomServer('/')">
                  保存并前往登录页
                </button>
              </div>

              <div v-if="serverShareUrl" class="connect-share-box">
                <span class="secret-label">免配置分享链接（仅包含 URL 锚点 #c=，不会发送给本站服务器）</span>
                <div class="secret-val-row">
                  <code id="srv-share-url">{{ serverShareUrl }}</code>
                  <button type="button" class="btn-secondary btn-sm" @click="handleCopy(serverShareUrl, '已复制免配置链接')">
                    复制链接
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>
    </main>
  </div>
</template>
