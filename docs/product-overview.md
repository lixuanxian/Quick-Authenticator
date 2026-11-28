# Quick Auth

[中文](#中文) · [English](#english) · [界面截图 / Screenshots](#screenshots)

## 中文

Quick Auth 是一款跨平台两步验证工具，用于管理账户并离线生成 TOTP 和 HOTP 动态码。它可在 Windows、macOS、Linux、Android 和 Web 上使用，Web 版首次加载后可离线使用。

- **添加账户**。扫描服务提供的验证器二维码，也可以选择二维码图片、粘贴设置链接或手动输入设置密钥。支持 Google Authenticator 批量迁移，以及兼容的 Microsoft Authenticator、Okta Verify 和 Duo Mobile 设置流程。
- **查找并复制动态码**。按服务或账户名搜索，将常用账户加入收藏，点击动态码即可复制。TOTP 显示剩余时间，HOTP 可手动生成下一个码。
- **选择界面布局**。在顶部「界面布局」中选择「自动」「桌面」或「手机」。宽屏桌面布局使用侧边导航和双列账户卡片。手机布局使用单列卡片和底部导航，账户操作从底部弹出。桌面应用和 Web 版均可切换，当前页面、已填表单及布局偏好会保留。
- **备份和迁移**。在「备份」中导出或恢复加密文件，或通过 GitHub Gist 手动同步动态码账户。迁移到 Google Authenticator 时，使用同页的「迁移账户」生成二维码。可为此设备设置本地密码锁。
- **管理通行密钥和推送**。在「通行密钥」页创建凭据并签署服务提供的验证挑战。在支持 Web Push 的环境中，可连接自建 VAPID 推送服务，在通知中批准或拒绝请求。通行密钥和推送设置保存在当前设备。

第一次使用时，打开服务的两步验证设置，找到验证器二维码。在 Quick Auth 中选择「添加账户」并扫码，回到动态码列表后点击新账户的动态码即可复制。

## English

Quick Auth manages two-step verification accounts and generates TOTP and HOTP codes offline. It runs on Windows, macOS, Linux, Android, and the web. The web app works offline after its first load.

- **Add an account.** Scan an authenticator setup QR code, choose a QR image, paste a setup link, or enter the setup key. Quick Auth supports batch migration with Google Authenticator and compatible setup flows from Microsoft Authenticator, Okta Verify, and Duo Mobile.
- **Find and copy a code.** Search by service or account name, favorite your most-used accounts, and tap or click a code to copy it. TOTP codes show a countdown. HOTP codes have a button to generate the next code.
- **Choose a layout.** Open **Layout** in the top bar and select **Automatic**, **Desktop**, or **Mobile**. Wide desktop windows show a sidebar and two columns of account cards. Mobile uses a single column, bottom navigation, and a bottom sheet for account actions. Switching in the desktop or web app preserves your current page and form entries. Quick Auth remembers your layout preference.
- **Back up and transfer accounts.** In **Backup**, export or restore an encrypted file or sync your OTP accounts manually through GitHub Gist. Use **Transfer accounts** to generate QR codes for Google Authenticator. You can also enable a password lock for the accounts on this device.
- **Manage passkeys and push.** Open **Passkeys** to create a credential and sign a challenge from a service. On platforms with Web Push, connect a self-hosted VAPID server to approve or deny requests from notifications. Passkeys and push settings are stored on the current device.

To get started, find the authenticator QR code in your service’s two-step verification settings. Choose **Add Account** in Quick Auth, scan the QR code, then select the new account’s code to copy it.

## Screenshots

以下截图均使用演示账户。 All screenshots use demo accounts.

### 桌面布局 / Desktop layout

![Desktop layout with a sidebar, search, favorites, and two columns of codes](screenshots/desktop-codes.png)

### 手机布局 / Mobile layout

<p>
  <img src="screenshots/mobile-codes.png" alt="动态码和底部导航 / Verification codes and bottom navigation" width="235">
  <img src="screenshots/mobile-add-account.png" alt="添加账户 / Add an account with a QR code, setup key, or setup link" width="235">
  <img src="screenshots/mobile-backup.png" alt="备份与同步 / Encrypted backup and Gist sync" width="235">
</p>

### 宽屏 Web 中的手机布局 / Mobile layout on a wide browser window

![The mobile layout selected in a wide browser window](screenshots/web-mobile-layout.png)
