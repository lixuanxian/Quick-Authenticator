# Quick Auth

[中文文档](README.zh-CN.md)

## Product overview

[Full product overview in English and Chinese](docs/product-overview.md)

Quick Auth generates two-step verification codes offline on Windows, macOS, Linux, Android, and the web. Add an account by scanning its setup QR code, choosing a QR image, pasting a setup link, or entering a setup key. Search or favorite the accounts you use most, then tap or click a code to copy it.

**Desktop layout** shows accounts side by side when there’s room. The **Layout** button in the top bar lets you choose **Automatic**, **Desktop**, or **Mobile**. Quick Auth remembers your selection on that device or browser.

![Desktop layout with two columns of verification codes, a search field, and a sidebar](docs/screenshots/desktop-codes.png)

**Mobile layout** keeps Codes, Passkeys, and Backup in the bottom bar. Use **+** to add an account and the three-dot button on any account to open its actions. In **Backup**, you can export or restore an encrypted file, sync through GitHub Gist, or transfer accounts to Google Authenticator.

<p>
  <img src="docs/screenshots/mobile-codes.png" alt="Mobile verification codes with bottom navigation and an Add Account button" width="235">
  <img src="docs/screenshots/mobile-add-account.png" alt="Mobile Add Account screen with QR camera, image, manual entry, and setup link options" width="235">
  <img src="docs/screenshots/mobile-backup.png" alt="Mobile backup screen with encrypted export, restore, and Gist sync options" width="235">
</p>

**Mobile layout on the web** uses the same single-column interface in a wide browser window. All screenshots use demo accounts.

![Mobile layout selected in a wide browser window](docs/screenshots/web-mobile-layout.png)

## Features

### OTP Codes
- TOTP (RFC 6238) — SHA1/SHA256/SHA512, 6/8 digits, 30s/60s period
- HOTP (RFC 4226) — Counter-based one-time passwords, manual refresh
- Import via `otpauth://totp/` or `otpauth://hotp/` URI
- Real-time countdown with color warning before refresh
- One-click copying, search, and favorites

### Multi-Platform Compatibility
- **Google Authenticator** — Standard TOTP/HOTP, `otpauth-migration://` batch import/export
- **Okta Verify** — Scan Okta QR code for automatic activation
- **Microsoft Authenticator** — Standard `otpauth://` format, fully compatible
- **Duo Mobile** — Scan `duo://` activation code, automatic HOTP secret retrieval

### Passkey / WebAuthn
- ECDSA P-256 key pair generation
- Private key AES-GCM encrypted storage (PBKDF2 derived key)
- Passkey master password protection
- Credential registration and challenge signing support

### Push Notifications
- Web Push API subscription management
- Service Worker background push receiving
- Approve/Deny actions within notifications
- Requires self-hosted VAPID push server

### General
- Automatic local saving and offline OTP generation
- Optional local password lock for OTP accounts
- Encrypted backup files and manual GitHub Gist sync
- QR code scanning and generation
- Automatic, desktop, and mobile layouts with light and dark themes
- Cross-platform: Windows 11, macOS, Ubuntu, Android
- Dual-stack: desktop app (Tauri) or web app (PWA)

## Backup & Sync

Quick Auth saves changes, favorites, and HOTP counters automatically. On desktop and Android it reads the existing `accounts.json` and replaces it atomically on save. The web app keeps its existing browser storage and can request persistent storage under **Backup → On this device**.

### Encrypted backups

1. Open **Backup → Backup file → Export**, enter and confirm a unique password of at least 12 characters, and create the backup.
2. Download the JSON file or copy its encrypted text. To import it on another device, open **Restore**, choose the file or paste the text, and enter the same password.

Restore adds accounts and preserves existing entries. A matching HOTP account keeps the highest counter. Quick Auth encrypts backup files on the device with AES-256-GCM and a key derived using PBKDF2-SHA-256. The backup includes OTP accounts, favorites, and counters. Passkeys and push settings stay on the original device.

### GitHub Gist sync

1. Create a GitHub token with **Gists → Read and write** permission, or a classic token scoped to **gist**. [GitHub token guide](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens)
2. Open **Backup → Gist sync**. Enter the token and a unique backup password, leave the Gist field blank, and choose **Create Gist**.
3. On another device, enter the Gist URL or ID, a token with access to the same Gist, and the same backup password. Choose **Sync now**.

Sync combines independent changes and prompts you when an account changes on both devices. The app remembers the Gist ID and last sync time locally. Enter the token and password again after reopening the page. GitHub receives an encrypted file in an unlisted Gist. Anyone who finds the Gist URL can access that encrypted file. [GitHub’s Gist visibility guide](https://docs.github.com/en/get-started/writing-on-github/editing-and-sharing-content-with-gists/creating-gists)

### Local password lock

Use **Backup → On this device → Enable local password lock** to encrypt the OTP accounts stored on that device. The app locks on restart, after five minutes of inactivity, or when you select the lock button. This password is separate from the password used for encrypted backups and Gist sync.

## Supported Platforms

| Platform | Architecture | Installer Format |
|----------|-------------|------------------|
| Windows 11 | x86_64 | `.msi` / `.exe` (NSIS) |
| macOS | Apple Silicon (aarch64) / Intel (x86_64) | `.dmg` / `.app` |
| Ubuntu 22.04+ | x86_64 | `.deb` / `.AppImage` |
| Android | ARM64 | `.apk` |

## Prerequisites

| Tool | Version | Notes |
|------|---------|-------|
| Rust | >= 1.89 | Required for Tauri mode |
| Node.js | 24.x | Local development and CI use the version in `.nvmrc` |
| WebView2 | Built into Windows 11 | Windows only |
| Xcode CLT | Latest | macOS only (`xcode-select --install`) |
| System libs | See below | Linux only |

### Linux Dependencies (Ubuntu/Debian)

```bash
sudo apt-get install -y libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf
```

## Quick Start

```bash
# Install dependencies
npm install

# Development mode (Tauri desktop)
npm run dev:desktop

# Development mode (Web only)
npm run dev:web

# Build desktop installer (current platform)
npm run build:desktop

# Build Web version
npm run build:web

# Verify OTP, local storage, backups, and Gist merge behavior
npm test
```

### Build Output

| Platform | Output Location |
|----------|----------------|
| Windows | `src-tauri/target/release/bundle/nsis/` |
| macOS | `src-tauri/target/release/bundle/dmg/` |
| Linux | `src-tauri/target/release/bundle/deb/` or `appimage/` |

## AI coding assistants

[AGENTS.md](AGENTS.md) contains the shared project guidance and is loaded by Codex. Claude Code imports it through [CLAUDE.md](CLAUDE.md), and Gemini CLI imports it through [GEMINI.md](GEMINI.md). Other coding assistants can use `AGENTS.md` as project context.

### OTP testing with MCP

After `npm install` with Node.js 24, configure a local stdio server named `quick-auth-otp` in your MCP client. Use `node` as the command and the absolute path to `scripts/otp-mcp.mjs` as its argument. For clients that read an `mcpServers` JSON object, the configuration looks like this.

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

1. Call `otp_fixture` with `{"timestamp":59}` to get the default six-digit TOTP test code `287082`, its enrollment URI, and the Base32 test key. Import the URI into Quick Auth or provision dedicated test accounts with the returned settings. Use the same test timestamp on both sides. Omit `timestamp` to generate a current code for a local test flow and use `expiresAt` to see when it changes.
2. Collect the code displayed or submitted on the website and the code generated or received by the service via your browser or API test. Include `accepted` when that side is a verifier. Call `otp_compare` with the fixture and the timestamp from step 1. It reports `matchesExpected` for each side and whether both passed.

```json
{
  "fixture": "totp-sha1-6",
  "timestamp": 59,
  "website": { "code": "287 082" },
  "service": { "code": "287082", "accepted": true }
}
```

The tool also offers `totp-sha1-6-60s`, `totp-sha1-8`, `totp-sha256-8`, `totp-sha512-8`, and `hotp-sha1-6`. For HOTP, pass `counter` instead of `timestamp` and use the same counter for both observations. Keep codes as strings to preserve leading zeroes.

The MCP process uses public test keys and runs locally without a network listener. Use dedicated development or test accounts. Website and service interactions run through your existing browser or API tools, which supply the observations to MCP.

## Project Structure

```
authenticator/
├── src/
│   ├── main.js              # Frontend UI (vanilla JS, no framework)
│   ├── account-store.js     # Versioned local storage and optional vault
│   ├── backup.js            # Encrypted backup format and restore
│   ├── gist-sync.js         # GitHub Gist client and account merge
│   ├── platform.js          # Platform abstraction layer (Tauri / Web dual-stack)
│   ├── web-backend.js       # Web mode backend (pure JS OTP implementation)
│   ├── tauri-backend.js     # Tauri mode backend (calls Rust)
│   ├── qr.js                # QR code scanning and generation
│   ├── google-migrate.js    # Google Authenticator import/export (protobuf)
│   ├── okta-activate.js     # Okta Verify activation
│   ├── duo-activate.js      # Duo Mobile activation
│   ├── passkey-store.js     # Passkey encrypted storage
│   ├── push-service.js      # Web Push API management
│   └── stubs/
│       └── tauri-stub.js    # Tauri API stub for Web mode
├── public/
│   ├── sw.js                # Service Worker (cache + Push)
│   ├── manifest.json        # PWA manifest
│   └── icons/               # App icons
├── index.html
├── vite.config.js           # Vite config (dual-mode build)
├── package.json
└── src-tauri/
    ├── Cargo.toml           # Rust dependencies (totp-rs, serde, etc.)
    ├── build.rs
    ├── capabilities/
    │   └── default.json     # Tauri permission config
    └── src/
        ├── main.rs          # Rust entry point
        └── lib.rs           # OTP core logic + Tauri commands
```

## Tauri Commands

| Command | Description |
|---------|-------------|
| `generate_totp(account)` | Generate current TOTP code and remaining time |
| `generate_hotp(account)` | Generate HOTP code (does not increment counter) |
| `generate_all_totp(accounts)` | Batch generate codes for all TOTP accounts |
| `parse_otpauth_uri(uri)` | Parse `otpauth://` URI (TOTP/HOTP) |
| `validate_secret(secret)` | Validate Base32 secret legality |
| `generate_new_secret()` | Generate random Base32 secret |

## Data Storage

| Mode | Platform | Storage Location |
|------|----------|-----------------|
| Tauri Desktop | Windows | `%APPDATA%\com.quick.authenticator\accounts.json` |
| Tauri Desktop | macOS | `~/Library/Application Support/com.quick.authenticator/accounts.json` |
| Tauri Desktop | Linux | `~/.local/share/com.quick.authenticator/accounts.json` |
| Web / PWA | All | `localStorage` (`totp_authenticator_accounts`) |
| Passkey Private Keys | All | `localStorage` (AES-GCM encrypted, master password protected) |
| Push Subscription | All | `localStorage` (`totp_authenticator_push_endpoint`) |

## npm Scripts

| Script | Description |
|--------|-------------|
| `npm run dev:web` | Vite dev server (Web mode, HTTPS) |
| `npm run build:web` | Production build (Web mode) |
| `npm run build` | Production build (Tauri mode) |
| `npm run dev:desktop` | Tauri desktop development |
| `npm run build:desktop` | Tauri desktop build |
