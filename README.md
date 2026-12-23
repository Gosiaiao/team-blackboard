# 需求黑板 // WORKSPACE OS

面向 **策划 / 程序 / 美术 / 文案**（同一职能支持多位成员）的多房间轻量团队协作黑板。前端基于 **Vue 3 + Vue Router + Vite** 构建，服务端保持 **Node.js 22 零外部运行时依赖**（仅使用内置 `node:http` 与 `node:sqlite`），支持桌面端、移动端与白昼 / 警戒暗色双主题切换。

## 核心功能

- **多房间与管理员控制台 (`/admin`)**：
  - 首次启动自动生成 24 位随机管理员密钥并写入 `data/admin-key.txt`（可通过 `ADMIN_KEY` 指定）。
  - 创建、重命名、删除房间，查看 / 修改 / 随机重置房间口令，复制直达链接 (`/?room=<id>`)，管理成员（改职能、重置密码、删除）。
- **独立项目概览首页 (`/home`) 与隔离演示沙盒 (`/demo`)**：
  - `/home` 提供项目介绍、架构流程与内嵌 `.mp4` 演示视频预览，方便对外展示与课程交付。
  - `/demo`（含 `/demo/mine`、`/demo/team`、`/demo/chat`）为纯前端隔离沙盒，零后端写入，预置 3 条客观流转任务、历史轨迹与演示视频/架构图，支持一键切换策划 / 程序 / 美术 / 文案四视角与重置沙盒。
- **角色优先队列与搜索 / 筛选 / 排序**：
  - 默认展示「需要我处理」待办（待验收 / 待认领 / 待接取 / 进行中）。
  - 支持按关键词、优先级（紧急 / 重要 / 常规）、仅看卡点实时筛选，并切换「重要度优先 / 最近更新 / 最新创建 / 低优先级优先」排序。
- **单任务全链路历史轨迹**：
  - 详情抽屉底部支持切换 `LOG 讨论` 与 `HISTORY 历史轨迹`，基于 `activities` 表只读还原从创建、接取、规格更新、标卡点、传附件、转派到交付验收的完整时间线。
- **多媒体附件内联流式预览**：
  - 服务端原生支持 HTTP `Range` (`206 Partial Content` / `416`) 分片传输，任务内可直接播放 `.mp4` / `.webm` 视频、试听 `.mp3` / `.wav` / `.ogg` 音频、预览图片与下载各类源文件（单文件上限 100 MB）。
- **全队进度与团队对话**：
  - `/team` 按四职能列展示在线状态、今日在做与任务（桌面端拖拽转派，手机端四职能快捷 Tab 与横滑同步）。
  - `/chat` 提供房间内全队大群与严格隔离的一对一私聊，支持 `@` 提及、粘贴或相册发图与 SSE 实时推送。

## 页面路由

| 路径 | 说明 |
| --- | --- |
| `/`、`/?room=<id>` | 成员认证门户与工作台入口（已登录直入） |
| `/mine`、`/team`、`/chat` | 工作台嵌套视图：需要我处理 / 全队进度 / 团队对话 |
| `/home` | 独立项目概览首页（含演示视频） |
| `/demo`、`/demo/mine`、`/demo/team`、`/demo/chat` | 纯前端隔离演示沙盒（零后端写请求） |
| `/admin` | 管理员控制台（创建房间、口令与成员管理） |

## 本地开发与生产构建

要求 **Node.js >= 22.5.0**。

### 生产构建启动

```bash
git clone https://github.com/Gosiaiao/team-blackboard.git
cd team-blackboard
npm install
npm run build
npm start
```

- 项目首页：`http://localhost:3080/home`
- 演示沙盒：`http://localhost:3080/demo`
- 成员工作台：`http://localhost:3080`
- 管理员控制台：`http://localhost:3080/admin`

> 服务端优先托管 `dist/` 构建产物；若未执行 `npm run build`，仍会自动回退使用保留的旧版 `public/` 静态页面。

### 前后端开发联调

终端 1（启动后端 API 与 SSE 服务，监听 `3080`）：

```bash
npm run dev:server
```

终端 2（启动 Vite 热更新开发服务器，默认 `5173`，已代理 `/api` 与 `/uploads`）：

```bash
npm run dev:client
```

## Docker 部署（两阶段构建）

仓库 `Dockerfile` 使用两阶段 `node:22-slim` 构建，最终运行镜像仅包含 `server/` 与构建产物 `dist/`（无前端构建依赖）：

```bash
cp .env.example .env
# 可按需编辑 .env 中的 ADMIN_KEY 与 PORT
docker compose up -d --build
```

持久化数据挂载到 `./data:/data`（包含 `blackboard.db`、`admin-key.txt` 与 `uploads/`）。

## Railway 部署

已包含 `Dockerfile` 与 `railway.json`：

1. 为服务挂载 **Volume** 到 `/data`（必选）。
2. 在 **Variables** 中配置 `DATA_DIR=/data` 与 `ADMIN_KEY=<强密钥>`。
3. 在 **Settings → Networking** 生成公网域名或绑定子域名。

## 环境变量

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `HOST` | `0.0.0.0` | 监听地址 |
| `PORT` | `3080` | 监听端口 |
| `DATA_DIR` | `./data`（Docker 内为 `/data`） | 持久化目录 |
| `ADMIN_KEY` | 首次启动自动随机生成 | 管理员控制台登录密钥 |
| `BOARD_TOKEN_SECRET` | 基于 `ADMIN_KEY` 派生 | 成员会话签名密钥 |
| `ADMIN_TOKEN_SECRET` | 基于 `ADMIN_KEY` 派生 | 管理员会话签名密钥 |

## 反向代理说明

- SSE 实时推送接口 `GET /api/events` 需关闭代理缓冲（Caddy：`flush_interval -1`；Nginx：`proxy_buffering off;`）。
- 上传附件最大支持 `100 MB`，Nginx 需设置 `client_max_body_size 100m;`。
- 应用全部采用相对路径，可直接部署在根域名或任意子域名下。
