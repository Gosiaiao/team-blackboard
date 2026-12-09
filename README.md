# 需求黑板 // WORKSPACE OS

面向 **策划 / 程序 / 美术 / 文案**（同一职能支持多位成员）的多房间轻量团队协作黑板。零外部 npm 依赖，基于 Node.js 内置 `node:http` 与 `node:sqlite`，开箱支持桌面端、移动端与白昼/暗色主题切换。

## 核心功能

- **多房间与管理员控制台 (`/admin`)**：
  - 首次启动会自动生成 24 位随机管理员密钥并写入 `data/admin-key.txt`（也可通过环境变量 `ADMIN_KEY` 指定）。
  - 管理员可在 `/admin` 创建、重命名、删除房间，查看/自定义/随机重置房间口令，复制房间直达链接 (`/?room=<id>`)，并管理成员（修改职能、重置密码、删除成员）。
  - 各房间的成员、任务、附件、聊天与 SSE 推送完全隔离。
- **成员独立密码 + 房间口令**：
  - 新成员首次加入房间需填写房间口令并设置个人密码；之后直接凭「房间 + 职能 + 昵称 + 个人密码」登录，支持电脑与手机同时在线。
- **角色优先视角（「需要我处理」）**：
  - 聚合当前轮到自己处理的事项：待验收、待认领（职能组公共池，先接先得）、待接取、进行中。
  - 状态流转：**发起人派发 (`待接取/待认领`) → 执行人确认接取 (`进行中`) → 交付验收 (`待验收`) → 发起人确认完成 (`已完成`) 或退回修改**。
  - 权限约束：他人任务只读；接收他人任务不可修改原标题、说明与优先级，仅可执行标卡点、上传附件、转派和交付。
- **全队进度**：按策划 / 程序 / 美术 / 文案 4 列展示成员在线状态、今日在做与任务卡片（桌面端支持拖拽转派，手机端提供四职能快捷切换栏与整页横滑同步）。
- **团队对话**：支持房间内 **全队大群** 与 **一对一私聊**（严格隔离，非参与者无法读取或接收推送），支持粘贴或相册选图与未读提醒。
- **附件与讨论**：支持图片预览与常见压缩包、文档、音频、工程源文件上传，单文件上限 100 MB，流式读写降低内存占用。

## 方式一：直接在自己电脑上运行（无需 `npm install`）

要求 **Node.js >= 22.5.0**。

```bash
git clone https://github.com/Gosiaiao/team-blackboard.git
cd team-blackboard
npm start
```

- 成员入口：`http://localhost:3080`
- 管理员控制台：`http://localhost:3080/admin`
- 首次启动的管理员密钥会打印在终端，并保存在 `data/admin-key.txt`。进入 `/admin` 创建第一个房间后，把网址和房间口令发给队友即可。

### 让队友连到你的电脑

1. **同一局域网（办公室 / 宿舍 / 同一 Wi-Fi）**：
   - 服务默认监听 `0.0.0.0:3080`。
   - 放行本机防火墙的 TCP `3080` 端口（Windows 需在防火墙入站规则允许端口或 `node.exe`）。
   - 队友在浏览器访问 `http://<你的局域网IP>:3080`。
2. **远程公网访问（无公网 IP，推荐 Cloudflare Tunnel）**：
   - 保持本机 `npm start` 运行，另开终端执行：
     ```bash
     cloudflared tunnel --url http://127.0.0.1:3080
     ```
   - 会返回一个自带 HTTPS 的临时公网链接（支持 SSE 实时推送）；如需固定域名，可在 Cloudflare Zero Trust 控制台创建命名 Tunnel。
3. **虚拟局域网（不暴露公网）**：
   - 团队成员安装 Tailscale 或 ZeroTier 组网后，直接通过虚拟 IP + `:3080` 访问。

> 注意：运行在个人电脑上时，电脑关机、休眠或断网后网站会离线；所有数据保存在本地 `data/` 目录。

## 方式二：Docker Compose 自部署（本机或 VPS）

```bash
cp .env.example .env
# 可按需编辑 .env 中的 ADMIN_KEY 与 PORT
docker compose up -d --build
```

数据会持久化挂载到当前目录的 `./data`（对应容器内 `/data`）。

## 方式三：Railway（绑定 GitHub 仓库部署）

仓库已包含 `Dockerfile` 与 `railway.json`，在 Railway 导入仓库后：

1. 为服务挂载一个 **Volume**，挂载路径填 `/data`（**必须挂载**，否则重启/重新部署会清空数据库和附件）。
2. 在 **Variables** 中配置：
   - `DATA_DIR=/data`
   - `ADMIN_KEY=<自定义强管理员密钥>`
3. 在 **Settings → Networking** 生成公网域名（或绑定自定义域名）。

> 如部署到其他容器平台（Fly.io、Render 等），同样需要确保挂载持久化磁盘到 `DATA_DIR` 所指路径。

## 环境变量说明

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `HOST` | `0.0.0.0` | 监听地址 |
| `PORT` | `3080` | 监听端口（PaaS 平台注入的 `PORT` 会自动生效） |
| `DATA_DIR` | `./data`（Docker 内为 `/data`） | 数据目录，存放 `blackboard.db`、`admin-key.txt` 和 `uploads/` |
| `ADMIN_KEY` | 首次启动自动随机生成 | 管理员控制台 `/admin` 登录密钥 |
| `BOARD_TOKEN_SECRET` | 基于 `ADMIN_KEY` 派生 | 成员登录 Token 签名密钥 |
| `ADMIN_TOKEN_SECRET` | 基于 `ADMIN_KEY` 派生 | 管理员会话 Token 签名密钥 |

## 反向代理注意（Nginx / Caddy）

本应用使用 **SSE (`/api/events`)** 推送实时更新，配置反向代理时请关闭响应缓冲（例如 Caddy 设置 `flush_interval -1`，Nginx 设置 `proxy_buffering off;` 并放宽 `client_max_body_size 100m;`）。

## 数据备份与迁移

所有持久化数据都在 `DATA_DIR`（默认 `data/`）内，包含 `blackboard.db`（WAL 模式下请先停服或连同 `-wal`/`-shm` 一起复制）、`admin-key.txt` 与 `uploads/`。备份或换机器时直接拷贝该目录即可。
