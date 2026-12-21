# ChartPulse — 美股 & 加密货币实时看盘终端

类 TradingView 风格的多资产实时看盘 Web 应用，基于 **React + TypeScript + Lightweight Charts** 构建，内置零依赖 Node.js 行情与 AI 代理服务，支持直接打包部署为轻量 **Docker 镜像**。

## 核心功能

- **多资产统一看盘**：美股（新浪/腾讯实时 + 可选 Yahoo / Finnhub WebSocket）与加密货币（币安 REST + WebSocket）统一自选池与全市场搜索（`Ctrl+K`）。
- **专业交互图表**：支持 `1m / 5m / 15m / 1H / 4H / 1D / 1W` 周期、实心/空心 K 线、折线、面积图、成交量、MA7/25/99、EMA20、BOLL(20,2)、对数/百分比/自动坐标、画线与测距工具、PNG 快照导出。
- **目标新闻主动收集监控（News Radar）**：后台定时轮询 Finnhub 美股/加密快讯与新浪美股中文快讯，支持自定义目标、关键词高亮过滤、利好/利空/重点打标、突发弹窗、提示音与桌面通知。
- **双引擎 AI 分析**：
  - **System 1（Jev · TypeSafe AI）**：70~300ms 强类型概率决策，用于目标新闻并发初筛与自选池盘面状态扫描。
  - **System 2（DeepSeek / Gemini / OpenAI GPT / 自定义 Ollama）**：一键生成基于真实 K 线、技术指标与目标新闻的交易台盘面诊断简报，并支持交互式追问与新闻中文解读。
- **终端设置中心（`Ctrl+,`）**：支持红涨绿跌 / 绿涨红跌切换、深浅主题、网格/最新价线/磁铁光标、HTTP/HTTPS 代理隧道与一键连通性测试。

## 强制 Google 登录与按账号加密隔离

OpenTape 默认**强制要求 Google 账号登录**，所有敏感数据（Finnhub Key、DeepSeek/Gemini/GPT Key、Jev Key、个人 HTTP 代理地址）与看盘偏好、新闻监控配置均**严格绑定到各自的 Google 账号**，使用 **AES-256-GCM** 加密存储在 `/app/data/users/` 目录中：
- 账号 A 与账号 B 完全隔离，互相不可见、不共享任何 Key 或代理。
- 敏感 Key 绝不存入浏览器 `localStorage`，也不会以明文返回前端（界面仅显示脱敏掩码）。
- 更换电脑或手机登录同一个 Google 账号，所有配置与密钥自动同步。

| 环境变量 | 说明 |
|---|---|
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | **必填**，Google OAuth 2.0 凭据；回调地址配置为 `https://你的域名/api/auth/google/callback` |
| `AUTH_SECRET` | **强烈建议必填**，用于签发 HttpOnly 会话 Cookie 与派生 AES-256-GCM 主加密密钥 |
| `GOOGLE_ALLOWED_EMAILS` | 可选，限制允许登录的 Gmail 白名单（逗号分隔）；留空或 `*` 允许任意 Google 账号独立隔离使用 |
| `PUBLIC_BASE_URL` | 可选，显式指定公网根地址（如 `https://tape.example.com`） |
| `DATA_DIR` | 加密用户库目录，Docker 默认 `/app/data`（请务必挂载持久卷 `-v ./data:/app/data`） |
| `PROXY_URL` | 可选，仅用于 OAuth 握手阶段服务端连接 Google（用户登录后各自使用自己账号内保存的代理） |

## 本地开发

```bash
npm install
npm run dev
```

默认访问 `http://127.0.0.1:5173/`。如需预设 Finnhub Key，可复制 `.env.example` 为 `.env.local` 并填入 `VITE_FINNHUB_API_KEY`。

## Docker 部署

### 方式一：Docker Compose（推荐）

```bash
docker compose up -d --build
```

启动后访问 `http://127.0.0.1:8080/`。

### 方式二：直接构建并运行 Docker 镜像

```bash
# 编译镜像
docker build -t chartpulse:latest .

# 启动容器（可选传入代理或 API Key）
docker run -d --name chartpulse \
  -p 8080:8080 \
  -e PROXY_URL="" \
  -e FINNHUB_API_KEY="" \
  chartpulse:latest
```

> 提示：在 Windows / macOS Docker Desktop 环境中，如需使用宿主机上的本地 HTTP 代理（如 Clash 7890），可将 `PROXY_URL` 设为 `http://host.docker.internal:7890`。

### 方式三：GitHub Actions CI 自动编译并推送镜像

项目内置了 `.github/workflows/docker.yml`，每次推送到 `main` 分支或打 `v*.*.*` 标签时会自动编译 **`linux/amd64` + `linux/arm64`** 多架构镜像：
- **GHCR（免配置自动生效）**：使用 GitHub 自带 `GITHUB_TOKEN` 自动推送至 `ghcr.io/<你的用户名>/<仓库名>:latest`：
  ```bash
  docker run -d --name chartpulse -p 8080:8080 ghcr.io/<你的用户名>/<仓库名>:latest
  ```
- **Docker Hub（可选同时推送）**：在 GitHub 仓库 `Settings → Secrets and variables → Actions` 中新增 `DOCKERHUB_USERNAME` 与 `DOCKERHUB_TOKEN`（Access Token），CI 即会自动同步推送至 Docker Hub。

### 本地生产模式运行（不经 Docker）

```bash
npm run build
npm start
```
