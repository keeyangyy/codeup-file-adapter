# Codeup File Adapter

Cloudflare Worker 上的只读 MCP 服务，提供 `read_file(repository_id, file_path, ref)`。它通过云效 GetFileBlobs 读取指定仓库，并以 UTF-8 文本返回文件，用于补充已有 Codeup MCP 的文件读取能力。

- 组织及仓库由部署配置指定，服务只允许读取配置中的单个仓库。
- GitHub OAuth 用于确认授权者身份，Cloudflare OAuth Provider 为 MCP 客户端签发令牌；云效只读 PAT 用于访问文件。
- 不缓存文件正文，单文件限制 1 MiB；保留 BOM 和换行。UTF-8 解码和控制字符检查不能识别所有二进制文件。

## 配置与运行

需要 Node.js 24、Cloudflare Workers 和 KV、GitHub OAuth App 及云效 PAT。PAT 仅授予代码管理的文件只读权限。GitHub OAuth App 不需要仓库权限。

1. 运行 `npm ci`。复制 `wrangler.jsonc` 为 `wrangler.local.jsonc`，填写生产地址 `ORIGIN`、GitHub OAuth App 的 `GITHUB_CLIENT_ID`、本人 GitHub 数字 ID `ALLOWED_GITHUB_USER_ID`、云效 `CODEUP_ORGANIZATION_ID`、`CODEUP_REPOSITORY_ID` 和专用 KV ID。生产 GitHub OAuth App 的回调地址为 `ORIGIN` 加 `/callback`。`wrangler.local.jsonc` 被 Git 忽略，不要提交。
2. 创建独立的本地 GitHub OAuth App，回调为 `http://127.0.0.1:8787/callback`。运行 `pwsh -NoProfile -File ./setup-local.ps1`，按提示输入本地 App 和凭证；本地配置明文保存在被 Git 忽略的 `.dev.vars`，不要提交或粘贴到聊天。脚本不会覆盖已有文件。
3. 运行 `npm run dev` 进行本地测试。该命令使用本地配置并将 `ORIGIN` 指向本地地址；`.dev.vars` 中的本地凭证覆盖对应变量。运行 `npm test`、`npm run check`、`npm run integration` 和 `npm run bundle` 执行离线测试、类型检查、MCP 客户端测试和打包检查。
4. 使用 Wrangler 登录后，将云效 PAT 和生产 GitHub Client Secret 分别写入 Worker Secret `CODEUP_PAT` 和 `GITHUB_CLIENT_SECRET`。运行 `npx wrangler deploy --config wrangler.local.jsonc` 部署。Worker 配置不完整时返回 503；不要关闭认证。KV 存放 OAuth 客户端、授权和令牌状态。
5. 在 ChatGPT 中添加自定义 MCP，地址为生产 `ORIGIN` 加 `/mcp`，使用 OAuth、动态客户端注册和 `files:read` 权限。原有 Codeup 连接继续提供目录等功能。

## 验证与限制

本地 OAuth、真实文件读取、固定版本三方内容对照、生产匿名请求与无效令牌拒绝，以及 ChatGPT 网页文件读取和官方目录工具联动均已验证。隔离测试验证了过期访问令牌被拒绝；错误 GitHub 身份通过模拟测试验证。生产端真实过期令牌、错误账号和 MCP Inspector 检查需按需补充。

ChatGPT 模型可能对 Markdown 转义、改变排版或省略文件末尾换行。需要逐字节一致的文件时，以工具或 API 返回的原始内容为准，不应将聊天回复当作精确副本。

## 卸载

移除自定义 MCP 连接，撤销专用 PAT 与 GitHub OAuth 授权，删除本项目 Worker、专用 KV 和独立 GitHub OAuth App，并清理本地凭证。原有 Codeup 连接可继续使用。
