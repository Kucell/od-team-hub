# od-team-hub

[![CI](https://github.com/Kucell/od-team-hub/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Kucell/od-team-hub/actions/workflows/ci.yml)

[English](README.md) | 简体中文

面向 [OpenDesign](https://github.com) 的团队协作控制台。od-team-hub 提供成员与角色、项目权限、设备密钥、网页设计工作台、页面历史、组件级协作、评审流程，以及让浏览器通过 MCP 或 SSH 调用成员本机 CLI 工具的桥接能力。

## 功能

- **大页面** — HTML 与 HTM 页面支持最大 8 MiB 的 UTF-8 正文，覆盖编辑、历史与单页评审。上传前先从 `list_design_catalog` 读取 `maxPageBytes`；旧服务端没有该字段时按 512 KiB 处理。其他文本写入仍限 512 KiB。网页与 MCP 的页面请求上限为 48 MiB 加 64 KiB，足以容纳合规页面的最坏 JSON 转义。上游文件服务须接受该请求，MCP 客户端须把 stdio 读取缓冲调到 SDK 默认 10 MiB 以上。
- **账号与团队** — 邀请制注册，支持查看者、设计人员、管理员三种角色，团队权限与项目权限分离。
- **项目** — 共享或受限项目，按成员控制访问权限。
- **团队设计工作台** — 打开项目中的 HTML 包，切换页面、预览、编辑组件、锁定组件并保存。
- **版本历史** — 查看修改人、对比快照、恢复整页或单个组件。
- **组件协作** — 用 `data-od-component` 命名区域拆分页面，服务端合并不同成员对组件的修改。
- **评审流程** — 送审页面、记录决策，并按设计目录条目保留评审历史。
- **文件管理** — 浏览与搜索文件、管理目录、上传受控资产、移入回收站（30 天可恢复），每次写入都有审计。
- **交互预览** — 发布带版本的 HTML 包，并以沙箱方式向有权限的成员展示。
- **本机工具桥接** — 用 Ed25519 SSH 密钥连接成员电脑，在网页控制台调用 Codex、Claude Code 或其他 MCP 客户端，支持设备审批与会话限制。
- **个人模型设置** — 使用个人 API Key 让浏览器直连 OpenAI 兼容服务商，或先测试服务商连通性。

## 环境要求

- Node.js 24 或更高版本（使用 `node:sqlite`）。
- 依赖由 `package-lock.json` 安装。
- 可选：内嵌 Studio 视图需要上游 OpenDesign 网页构建产物（设置 `OD_PROJECTS` / `OD_API_TOKEN`）；本机工具桥接需要成员电脑安装 OpenSSH。

## 快速开始

```bash
npm ci --ignore-scripts --omit=optional
npm test
```

准备数据目录与首位管理员：

```bash
TEAM_DATA=./state node src/server.mjs init
TEAM_DATA=./state node src/server.mjs bootstrap admin@example.com
```

`bootstrap` 会打印首位管理员的一次性邀请链接。启动服务：

```bash
TEAM_DATA=./state TEAM_HOST=127.0.0.1 TEAM_PORT=7457 TEAM_SSH_PORT=7458 node src/server.mjs
```

控制台通过 HTTPS 提供在 `https://<TEAM_HOST>:<TEAM_PORT>/`。数据目录必须包含 `host`（SSH 主机密钥）以及 `tls.crt` / `tls.key`（TLS 证书与私钥），并保持私有权限（`0700`）。

## 配置

| 环境变量 | 默认值 | 用途 |
| --- | --- | --- |
| `TEAM_DATA` | `state` | 私有数据目录，保存 SQLite 数据库与密钥。 |
| `TEAM_HOST` | `127.0.0.1` | 监听地址与来源主机名。 |
| `TEAM_PORT` | `7457` | HTTPS 控制台端口。 |
| `TEAM_SSH_PORT` | `7458` | MCP / CLI 网关的 SSH 协议端口。 |
| `OD_PROJECTS` | — | 上游 OpenDesign 项目目录路径。 |
| `OD_API_TOKEN` | — | 上游 OpenDesign 服务令牌。 |

## 架构

od-team-hub 是单进程 Node.js 24 服务，包含浏览器界面，无构建步骤。

| 模块 | 职责 |
| --- | --- |
| `src/server.mjs` | HTTPS 服务、静态资源、进程初始化、后台清理。 |
| `src/api.mjs` | 请求路由、认证、会话、限流、审计。 |
| `src/store.mjs` | SQLite 表结构、通用辅助函数（`check`、`hash`、`secret`）、密码哈希。 |
| `src/gateway.mjs` / `src/design-client.mjs` | SSH 服务、MCP 工具面、本机 CLI 桥接。 |
| `src/projects.mjs` / `src/file-ops.mjs` | 项目树、文件、上传、回收站、目录关联。 |
| `src/workspaces.mjs` / `src/provisioning.mjs` | 团队空间、项目权限、账号开通。 |
| `src/revisions.mjs` / `src/components.mjs` | 页面快照、组件区域与锁。 |
| `src/design-pages.mjs` / `src/design-reviews.mjs` | 设计目录绑定、评审提案与决策。 |
| `src/preview.mjs` / `src/preview-store.mjs` / `src/preview-shell.mjs` | 交互预览发布、启动票据、沙箱化展示。 |
| `src/context-assembly.mjs` / `src/product-taxonomy.mjs` | 模型提示上下文的有界装配与不可信数据包裹。 |
| `src/studio.mjs` / `web/studio-bridge.js` | 内嵌 OpenDesign Studio 视图。 |
| `web/team.js` / `web/app.js` / `web/history.js` / `web/style.css` | 浏览器控制台界面（简体中文文案）。 |
| `web/guide/` / `web/guide.js` / `docs/LLM.md` | 成员接入指南与 Agent 模板。 |

## 安全模型

- 密码使用加盐 scrypt 哈希保存；登录令牌、邀请与验证挑战只保存摘要。
- 设备密钥通过一次性命令验证，由第二位管理员审批，并可随时撤销。
- 平台不接收成员私钥或本机登录文件。浏览器只处理私钥路径，连接器运行在成员自己的电脑上。
- 禁用账号会移除团队成员关系、清空项目权限、撤销设备密钥并注销网页会话。
- 每次写入都在服务端检查角色、版本与锁冲突。交互预览运行在沙箱帧中，并带有限制性 Content-Security-Policy。
- 个人模型代理拒绝非 HTTPS、回环、私网与链路本地地址，且不回显上游响应正文或密钥。

漏洞报告流程与加固说明见 [SECURITY.md](SECURITY.md)。

## 开发

```bash
npm ci --ignore-scripts --omit=optional
npm test
npm run check:public
```

- `npm test` 使用 `node --test` 运行策略与后端测试（91 项通过；一项可选夹具测试在未设置 `OD_PREVIEW_R1` 时跳过）。
- `npm run check:public` 扫描受跟踪文件中的密钥、私钥、私网 IP 字面量与本地状态文件。可设置 `PUBLIC_TREE_DENYLIST`（逗号分隔的正则列表）在本地扩展检查。

### 贡献者与 AI Agent

- [AGENTS.md](AGENTS.md) — AI 编码代理的项目规则：开源约束、模块地图、安全不变量与完成定义。
- [CONTRIBUTING.md](CONTRIBUTING.md) — 开发环境、Conventional Commits、DCO 签收与提交卫生。
- `.agents/skills/development/SKILL.md` — 实现指南与模块地图。
- `.agents/skills/code-review/SKILL.md` — 安全与兼容性审查清单。
- `.agents/skills/release/SKILL.md` — 发布步骤与公开树检查。
- `.agents/workflows/develop.md`、`review.md`、`release.md` — 持续开发与持续发布的步骤化工作流。
- `.github/workflows/ci.yml` — 每次推送与 Pull Request 运行测试与公开树检查。
- `.github/workflows/release.yml` — 推送 `v*` tag 时复测并创建 GitHub Release。

## 测试

```bash
npm test
```

测试覆盖策略规则与后端：身份、授权、路径校验、版本历史、预览处理、账号开通与 MCP 客户端配置。

## 文档

- [docs/LLM.md](docs/LLM.md) — 控制台用于新成员与 AI Agent 的接入指南模板。
- [CHANGELOG.md](CHANGELOG.md) — 发布历史。
- [SECURITY.md](SECURITY.md) — 安全策略。
- [CONTRIBUTING.md](CONTRIBUTING.md) — 贡献规则。
- [AGENTS.md](AGENTS.md) — Agent 规则与项目地图。
- [README.md](README.md) — English README。

## 许可

本项目采用 [MIT License](LICENSE)。
