# Codeup File Adapter

Cloudflare Worker 上的只读 MCP 服务，提供 `read_file(repository_id, file_path, ref)`。它通过云效 GetFileBlobs 读取指定仓库，并以 UTF-8 文本返回文件，用于补充已有 Codeup MCP 的文件读取能力。

- 组织及仓库由部署配置指定，服务只允许读取配置中的单个仓库。
- GitHub OAuth 用于确认授权者身份，Cloudflare OAuth Provider 为 MCP 客户端签发令牌；云效只读 PAT 用于访问文件。
- 不缓存文件正文，单文件限制 1 MiB；保留 BOM 和换行。UTF-8 解码和控制字符检查不能识别所有二进制文件。

## 第三方客户端接入

已部署的服务支持 Streamable HTTP、OAuth 动态客户端注册和 PKCE S256。将示例域名替换为部署方提供的域名。客户端不需要上游密钥，也不要配置静态 Authorization 请求头。

以 Reasonix Studio 为例，在 TOML 配置中添加以下条目。

```toml
[[plugins]]
name = "codeup-file-adapter"
type = "http"
url = "https://worker.example/mcp"
```

1. 重新加载配置，在 MCP 面板发起登录，或运行 `reasonix mcp auth codeup-file-adapter`。其他支持上述协议的客户端选择 OAuth 自动发现。若需手填范围，使用 `files:read`。
2. 核对浏览器中显示的回调地址和访问范围。客户端名称由申请方自报，只批准自己刚发起的连接。使用部署方允许的 GitHub 账号登录。
3. 在 MCP 面板重连。调用 `read_file` 读取已配置仓库指定分支的 README.md，核对返回正文。

支持注册的 HTTPS 回调和本机 HTTP 回调（127.0.0.1、localhost、[::1]），包括动态端口。注册时和授权时的完整地址必须一致。仅支持自定义 URI 协议或静态令牌的客户端无法直接使用此流程。GitHub OAuth App 的回调始终为 Worker 的 `/callback`。

## 配置与运行

需要 Node.js 24、Cloudflare Workers 和 KV、GitHub OAuth App 及云效 PAT。PAT 仅授予代码管理的文件只读权限。GitHub OAuth App 不需要仓库权限。

1. 运行 `npm ci`。在 [GitHub OAuth Apps](https://github.com/settings/developers) 创建生产应用：主页填 `ORIGIN`，回调填 `ORIGIN` 加 `/callback`。运行 `npx wrangler kv namespace create codeup-file-adapter-oauth`，记下返回的 KV ID。
2. 复制 `wrangler.jsonc` 为 `wrangler.local.jsonc`（已被 Git 忽略，不要提交），填写 vars 与 KV 绑定（`kv_namespaces[0].id`，binding 保持 `OAUTH_KV`）：

| 字段 | 填写内容 |
| --- | --- |
| `kv_namespaces[0].id` | 第 1 步创建的专用 KV ID |
| `ORIGIN` | 生产 Worker 地址，仅 HTTPS、无末尾斜杠 |
| `GITHUB_CLIENT_ID` | 第 1 步创建的 GitHub OAuth App Client ID |
| `ALLOWED_GITHUB_USER_ID` | 允许登录的 GitHub 数字 ID 字符串，可用 `gh api user --jq .id` 查询 |
| `CODEUP_ORGANIZATION_ID` | 云效组织 ID（字母、数字、下划线或连字符），可在云效组织/代码库设置中确认 |
| `CODEUP_REPOSITORY_ID` | 云效代码库数字 ID；服务只允许读取该仓库，`read_file` 的 `repository_id` 必须与之一致 |
| `CODEUP_API_BASE` | 云效 Codeup OpenAPI 基址，默认 `https://openapi-rdc.aliyuncs.com/oapi/v1/codeup`；换源时修改，须为不含查询参数和锚点的 HTTPS 地址 |

3. 创建独立的本地 GitHub OAuth App，回调为 `http://127.0.0.1:8787/callback`。运行 `pwsh -NoProfile -File ./setup-local.ps1`，按提示输入本地 App 和凭证；本地配置明文保存在被 Git 忽略的 `.dev.vars`，不要提交或粘贴到聊天。脚本不会覆盖已有文件。
4. 运行 `npm run dev` 进行本地测试。该命令使用本地配置并将 `ORIGIN` 指向本地地址；`.dev.vars` 中的本地凭证覆盖对应变量。运行 `npm test`、`npm run check`、`npm run integration` 和 `npm run bundle` 执行离线测试、类型检查、MCP 客户端测试和打包检查。
5. 使用 Wrangler 登录后，写入两个 Worker Secret：`CODEUP_PAT`（云效只读 PAT）和 `GITHUB_CLIENT_SECRET`（生产 GitHub OAuth App 的 Client Secret）。运行 `npx wrangler deploy --config wrangler.local.jsonc` 部署。Worker 配置或密钥缺失、不完整时返回 503；不要关闭认证。KV 存放 OAuth 客户端、授权和令牌状态。
6. 在 ChatGPT 中添加自定义 MCP，地址为生产 `ORIGIN` 加 `/mcp`，使用 OAuth、动态客户端注册和 `files:read` 权限。原有 Codeup 连接继续提供目录等功能。

## 验证与限制

本地 OAuth、真实文件读取、固定版本三方内容对照、生产匿名请求与无效令牌拒绝，以及 ChatGPT 网页文件读取和官方目录工具联动均已验证。隔离测试验证了过期访问令牌被拒绝；错误 GitHub 身份通过模拟测试验证。生产端真实过期令牌、错误账号和 MCP Inspector 检查需按需补充。

ChatGPT 模型可能对 Markdown 转义、改变排版或省略文件末尾换行。需要逐字节一致的文件时，以工具或 API 返回的原始内容为准，不应将聊天回复当作精确副本。

## 卸载

移除自定义 MCP 连接，撤销专用 PAT 与 GitHub OAuth 授权，删除本项目 Worker、专用 KV 和独立 GitHub OAuth App，并清理本地凭证。原有 Codeup 连接可继续使用。
