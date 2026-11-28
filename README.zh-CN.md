# Quick Auth

[English](README.md)

## 产品简介

[完整中英文产品简介](docs/product-overview.md#中文)

Quick Auth 可以在 Windows、macOS、Linux、Android 和 Web 上离线生成两步验证动态码。扫描服务提供的二维码、选择二维码图片、粘贴设置链接，或手动输入密钥即可添加账户。常用账户可以收藏，也可以直接搜索。点击动态码即可复制。

**桌面布局**在宽窗口中并排显示账户。点开顶部的「界面布局」，可选择「自动」「桌面」或「手机」。应用会在当前设备或浏览器记住选择。

![桌面布局，左侧是主导航，右侧双列显示动态码](docs/screenshots/desktop-codes.png)

**手机布局**把动态码、通行密钥和备份放在底部导航。点右下角的 **+** 添加账户，点账户上的三点按钮打开操作菜单。在「备份」里可以导出或恢复加密文件、通过 GitHub Gist 同步，或将账户迁移到 Google Authenticator。

<p>
  <img src="docs/screenshots/mobile-codes.png" alt="手机动态码页，底部是导航和添加账户按钮" width="235">
  <img src="docs/screenshots/mobile-add-account.png" alt="手机添加账户页，支持扫码、选择图片、手动输入和设置链接" width="235">
  <img src="docs/screenshots/mobile-backup.png" alt="手机备份页，支持加密导出、恢复和 Gist 同步" width="235">
</p>

**宽屏 Web 窗口**也可以切换成同样的单列手机布局。截图使用演示账户。

![宽屏浏览器中启用手机布局](docs/screenshots/web-mobile-layout.png)

## 功能

### OTP 验证码
- TOTP（RFC 6238）— SHA1/SHA256/SHA512，6/8 位，30s/60s 周期
- HOTP（RFC 4226）— 基于计数器的一次性密码，手动刷新
- 通过 `otpauth://totp/` 或 `otpauth://hotp/` URI 导入
- 实时倒计时，颜色警示即将刷新
- 一键复制验证码，支持搜索和收藏账户

### 多平台兼容
- **Google Authenticator** — 标准 TOTP/HOTP，`otpauth-migration://` 批量导入导出
- **Okta Verify** — 扫描 Okta QR 码自动激活
- **Microsoft Authenticator** — 标准 `otpauth://` 格式，完全兼容
- **Duo Mobile** — 扫描 `duo://` 激活码，自动获取 HOTP 密钥

### Passkey / WebAuthn
- ECDSA P-256 密钥对生成
- 私钥 AES-GCM 加密存储（PBKDF2 派生密钥）
- Passkey 使用独立的主密码保护
- 支持注册凭证、签名挑战

### Push 通知
- Web Push API 订阅管理
- Service Worker 后台接收推送
- 通知内批准/拒绝操作
- 需自建 VAPID 推送服务器

### 通用
- 自动保存账户，可离线生成动态码
- 可选的本地密码锁
- 加密备份文件和手动 GitHub Gist 同步
- QR 码扫描与生成
- 自动、桌面和手机布局，支持亮色和暗色主题
- 跨平台：Windows 11、macOS、Ubuntu、Android
- 双栈运行：桌面应用（Tauri）或 Web 应用（PWA）

## 备份与同步

Quick Auth 自动保存账户、收藏和 HOTP 计数器。桌面端和 Android 端可读取原有的 `accounts.json`，保存时会完整写入新文件再替换旧文件。Web 版沿用原有浏览器存储，可在「备份 → 本地存储」申请持久存储权限。

### 加密备份

1. 打开「备份 → 备份文件 → 导出」，填写并确认至少 12 个字符的独立密码，然后生成加密备份。
2. 下载 JSON 文件或复制加密文本。在其他设备打开「恢复」，选择文件或粘贴文本，然后输入相同密码。

恢复只添加缺少的账户。匹配的 HOTP 账户会保留较大的计数器。备份使用 AES-256-GCM 加密，密钥由 PBKDF2-SHA-256 从密码派生。备份包含动态码账户、收藏和计数器。通行密钥和推送设置留在原设备。

### GitHub Gist 同步

1. 创建具有 **Gists 读写权限**的 GitHub 访问令牌，或仅启用 **gist** 权限的经典令牌。 [GitHub 访问令牌文档](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens)
2. 打开「备份 → Gist 同步」，填写令牌和独立的备份密码，留空 Gist 字段并点击「创建 Gist」。
3. 在另一台设备输入同一个 Gist 链接或 ID、有权限的令牌和备份密码，然后点击「立即同步」。

同步会合并独立的更改。若同一账户在两端都修改过，应用会请你选择保留的版本。应用只保存 Gist ID 和上次同步时间等连接记录，重新打开页面后需要再次输入令牌和密码。GitHub 存放加密文件，知道 Gist 链接的人可以访问该密文。 [GitHub Gist 可见性文档](https://docs.github.com/en/get-started/writing-on-github/editing-and-sharing-content-with-gists/creating-gists)

### 本地密码锁

用「备份 → 本地存储 → 启用本地密码锁」加密此设备上的动态码账户。重启、闲置五分钟或点击锁定按钮后，应用会要求输入本地密码。此密码与加密备份及 Gist 同步使用的密码分开管理。

## 支持平台

| 平台 | 架构 | 安装包格式 |
|------|------|-----------|
| Windows 11 | x86_64 | `.msi` / `.exe` (NSIS) |
| macOS | Apple Silicon (aarch64) / Intel (x86_64) | `.dmg` / `.app` |
| Ubuntu 22.04+ | x86_64 | `.deb` / `.AppImage` |
| Android | ARM64 | `.apk` |

## 环境要求

| 工具 | 版本 | 说明 |
|------|------|------|
| Rust | >= 1.89 | Tauri 模式必需 |
| Node.js | 24.x | 本地开发和 CI 使用 `.nvmrc` 中指定的版本 |
| WebView2 | Windows 11 内置 | 仅 Windows |
| Xcode CLT | 最新版 | 仅 macOS（`xcode-select --install`） |
| 系统依赖 | 见下方 | 仅 Linux |

### Linux 依赖（Ubuntu/Debian）

```bash
sudo apt-get install -y libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf
```

## 快速开始

```bash
# 安装依赖
npm install

# 开发模式（Tauri 桌面）
npm run dev:desktop

# 开发模式（纯 Web）
npm run dev:web

# 构建桌面安装包（当前平台）
npm run build:desktop

# 构建 Web 版本
npm run build:web
```

### 构建产物

| 平台 | 输出路径 |
|------|---------|
| Windows | `src-tauri/target/release/bundle/nsis/` |
| macOS | `src-tauri/target/release/bundle/dmg/` |
| Linux | `src-tauri/target/release/bundle/deb/` 或 `appimage/` |

## AI 编程助手

[AGENTS.md](AGENTS.md) 集中维护项目开发指引，由 Codex 加载。Claude Code 通过 [CLAUDE.md](CLAUDE.md) 导入，Gemini CLI 通过 [GEMINI.md](GEMINI.md) 导入。其他编程助手也可以将 `AGENTS.md` 用作项目上下文。

### 用 MCP 调试 OTP

使用 Node.js 24 执行 `npm install`，然后在 MCP 客户端中配置名为 `quick-auth-otp` 的本地 stdio 服务。命令为 `node`，参数为 `scripts/otp-mcp.mjs` 的绝对路径。使用 `mcpServers` JSON 配置的客户端可以参考下面的示例。

```json
{
  "mcpServers": {
    "quick-auth-otp": {
      "command": "node",
      "args": ["E:/projects/quick-authenticator/scripts/otp-mcp.mjs"]
    }
  }
}
```

1. 调用 `otp_fixture`，传入 `{"timestamp":59}`，可得到默认的六位 TOTP 测试码 `287082`、导入链接和 Base32 测试密钥。可以把链接导入 Quick Auth，或按返回的参数配置专用测试账号。固定时间测试时，两端应使用同一个时间戳。需要在本地页面实时测试时，可以省略 `timestamp`，并根据返回的 `expiresAt` 判断验证码何时轮换。
2. 通过浏览器或 API 测试，记录网页显示或提交的验证码，以及服务端生成或收到的验证码。对于负责校验的一端，可同时提供 `accepted`。调用 `otp_compare` 时传入上一步的样例和时间戳，返回值会分别给出两端的 `matchesExpected`，以及整体是否通过。

```json
{
  "fixture": "totp-sha1-6",
  "timestamp": 59,
  "website": { "code": "287 082" },
  "service": { "code": "287082", "accepted": true }
}
```

还可以使用 `totp-sha1-6-60s`、`totp-sha1-8`、`totp-sha256-8`、`totp-sha512-8` 和 `hotp-sha1-6`。HOTP 用 `counter` 指定计数器，两端应使用同一个值。验证码请用字符串传入，以保留前导零。

MCP 进程使用公开测试密钥，在本地运行且不监听网络端口。请使用专用开发或测试账号。网站和服务端操作由已有的浏览器或 API 工具执行，MCP 接收这些工具得到的结果来做比对。

## 项目结构

```
authenticator/
├── src/
│   ├── main.js              # 前端 UI（纯 JS，无框架）
│   ├── platform.js          # 平台抽象层（Tauri / Web 双栈）
│   ├── web-backend.js       # Web 模式后端（纯 JS OTP 实现）
│   ├── tauri-backend.js     # Tauri 模式后端（调用 Rust）
│   ├── qr.js                # QR 码扫描与生成
│   ├── google-migrate.js    # Google Authenticator 导入导出（protobuf）
│   ├── okta-activate.js     # Okta Verify 激活
│   ├── duo-activate.js      # Duo Mobile 激活
│   ├── passkey-store.js     # Passkey 加密存储
│   ├── push-service.js      # Web Push API 管理
│   └── stubs/
│       └── tauri-stub.js    # Web 模式下 Tauri API 桩
├── public/
│   ├── sw.js                # Service Worker（缓存 + Push）
│   ├── manifest.json        # PWA manifest
│   └── icons/               # 应用图标
├── index.html
├── vite.config.js           # Vite 配置（双模式构建）
├── package.json
└── src-tauri/
    ├── Cargo.toml           # Rust 依赖（totp-rs, serde, etc.）
    ├── build.rs
    ├── capabilities/
    │   └── default.json     # Tauri 权限配置
    └── src/
        ├── main.rs          # Rust 入口
        └── lib.rs           # OTP 核心逻辑 + Tauri 命令
```

## Tauri 命令

| 命令 | 说明 |
|------|------|
| `generate_totp(account)` | 生成当前 TOTP 码及剩余时间 |
| `generate_hotp(account)` | 生成 HOTP 码（不递增计数器） |
| `generate_all_totp(accounts)` | 批量生成所有 TOTP 账户的验证码 |
| `parse_otpauth_uri(uri)` | 解析 `otpauth://` URI（TOTP/HOTP） |
| `validate_secret(secret)` | 验证 Base32 密钥合法性 |
| `generate_new_secret()` | 生成随机 Base32 密钥 |

## 数据存储

| 模式 | 平台 | 存储位置 |
|------|------|----------|
| Tauri 桌面 | Windows | `%APPDATA%\com.quick.authenticator\accounts.json` |
| Tauri 桌面 | macOS | `~/Library/Application Support/com.quick.authenticator/accounts.json` |
| Tauri 桌面 | Linux | `~/.local/share/com.quick.authenticator/accounts.json` |
| Web / PWA | 全部 | `localStorage`（`totp_authenticator_accounts`） |
| Passkey 私钥 | 全部 | `localStorage`（AES-GCM 加密，主密码保护） |
| Push 订阅 | 全部 | `localStorage`（`totp_authenticator_push_endpoint`） |

## npm 脚本

| 脚本 | 说明 |
|------|------|
| `npm run dev:web` | Vite 开发服务器（Web 模式，HTTPS） |
| `npm run build:web` | 生产构建（Web 模式） |
| `npm run build` | 生产构建（Tauri 模式） |
| `npm run dev:desktop` | Tauri 桌面开发 |
| `npm run build:desktop` | Tauri 桌面构建 |
