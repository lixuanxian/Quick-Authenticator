# Quick Auth development guide

Quick Auth is a multi-factor authentication client built with Tauri 2, Rust, Vite, and vanilla JavaScript. The frontend is shared by the desktop, Android, and Web/PWA builds. The app supports TOTP, HOTP, passkeys, and push notifications, with integrations for Google Authenticator, Okta Verify, and Duo Mobile.

## Development commands

Use Node.js 24 as specified in `.nvmrc`.

| Command | Purpose |
| --- | --- |
| `npm install` | Install JavaScript dependencies. |
| `npm test` | Run the Node test suite for OTP generation, account storage, backups, and Gist sync. |
| `npm run dev:web` | Start the HTTPS Web/PWA dev server on port 3020. |
| `npm run dev:desktop` | Start Tauri desktop development with the Vite server on port 3020. |
| `npm run dev:android` | Start Android development with the Android SDK and the generated Tauri project. Run `npm run init:android` if the generated project is missing. |
| `npm run build:web` | Build the web app into `dist-web/`. |
| `npm run build:desktop` | Build the desktop application for the current platform. |

See [README.md](README.md) for platform prerequisites. For changes to shared frontend code, run `npm test` and `npm run build:web`. For changes to Rust commands or Tauri capabilities, also run `cargo check --manifest-path src-tauri/Cargo.toml` with the platform prerequisites installed.

## Architecture

- `src/platform.js` detects Tauri and selects the backend. Expose platform operations through its `platform` object. Keep shared OTP and URI logic in `src/web-backend.js` and re-export it from `src/tauri-backend.js`.
- `src/tauri-backend.js` handles native account file access, clipboard, and window controls. Tauri-specific window functions have web no-ops. Vite aliases Tauri imports to `src/stubs/tauri-stub.js` in web mode. Native window, tray, and account file code lives in `src-tauri/src/`.
- `src/main.js` renders the app shell and forms. `src/home-view.js`, `src/backup-view.js`, and `src/vault-view.js` render the OTP home, backup, and vault views.
- `src/account-store.js` manages versioned account storage, serialized writes, and the local password lock. Tauri saves `accounts.json` in the app data directory with atomic replacement. The web backend uses `localStorage`. Preserve support for legacy account arrays when changing the storage format.
- `src/backup.js` handles encrypted backups and restore. `src/gist-sync.js` handles encrypted Gist sync and merges. These paths cover OTP accounts, including favorites and HOTP counters. Passkeys and push settings are stored separately.
- `src/qr.js` handles QR scanning and generation. `src/google-migrate.js` handles Google Authenticator migration payloads. `src/okta-activate.js` and `src/duo-activate.js` handle provider activation. The Okta development proxy lives in `vite.config.js`.
- `src/passkey-store.js` handles encrypted passkey storage. `src/push-service.js` handles push subscriptions. `src/pwa.js` registers the service worker in `public/sw.js`, which handles offline caching and push notifications.

## Conventions

- Use ES modules and vanilla DOM rendering. `render()` in `src/main.js` refreshes the main views. Keep CSS variables compatible with both light and dark themes. Desktop windows use custom controls with native decorations disabled.
- Add user-facing strings in both `zh-CN` and `en-US` in `src/i18n.js` or `src/ui-strings.js`. Use `t()` to read them so switching languages at runtime continues to work.
- OTP accounts carry `id`, `name`, `issuer`, `secret`, `algorithm`, `digits`, `period`, `account_type`, `counter`, `icon`, and `favorite`. `account_type` is `totp` or `hotp`. Preserve HOTP counters and favorites when updating, restoring, or syncing accounts.
- Preserve web deployments under `VITE_BASE_PATH`. Use relative paths for static assets in `index.html` and stylesheets under `public/`. Use `import.meta.env.BASE_URL` for runtime asset URLs and derive the base path inside `public/sw.js` from the worker URL.
- Use synthetic values for OTP seeds, passkey credentials, tokens, backup passwords, and enrollment QR codes in tests, logs, and screenshots. Put disposable development artifacts under the Git-ignored `.local/` directory.
