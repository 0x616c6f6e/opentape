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

## 安全部署与账号登录（公网服务器推荐）

在公网服务器（如 1Panel / VPS）部署时，强烈建议设置 `AUTH_PASSWORD` 开启内置登录鉴权，并将敏感 Key 交给服务端环境变量托管：

| 环境变量 | 说明 |
|---|---|
| `AUTH_USERNAME` | 登录用户名（默认 `admin`） |
| `AUTH_PASSWORD` | 登录密码；**设置非空即自动开启全站与 `/api/*` 登录保护**（HttpOnly HMAC-SHA256 会话，含防爆破限流） |
| `AUTH_SECRET` | 可选，用于签发会话 Cookie 的自定义密钥 |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | 可选，配置后开启 **Google OAuth 2.0 一键登录**（可单独使用或与账号密码并存），回调地址填写 `https://你的域名/api/auth/google/callback` |
| `GOOGLE_ALLOWED_EMAILS` | 允许登录的 Google 邮箱白名单（逗号分隔，如 `you@gmail.com`；未设置时默认拦截防止公网陌生人登录） |
| `PUBLIC_BASE_URL` | 可选，显式指定站点公网根地址（如 `https://tape.example.com`），不填则自动从反代请求头识别 |
| `FINNHUB_API_KEY` | 服务端托管的 Finnhub Key（新闻采集自动使用，不暴露给浏览器） |
| `AI_API_KEY` / `AI_BASE_URL` / `AI_MODEL` | 服务端托管的 DeepSeek / Gemini / GPT 接口配置（不暴露给浏览器） |
| `TYPESAFE_API_KEY` | 服务端托管的 Jev (TypeSafe AI) Key（不暴露给浏览器） |
| `PROXY_URL` | 可选 HTTP/HTTPS 代理地址 |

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
