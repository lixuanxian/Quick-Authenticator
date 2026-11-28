# Passkey（WebAuthn/FIDO2）原理图（注册 + 登录）

## 参与方

| 角色 | 说明 |
|------|------|
| **用户** | 操作者，通过生物识别/PIN 完成本地验证 |
| **客户端** | 浏览器/APP + 系统 Passkey 管理器（iOS Keychain / Android / Windows Hello） |
| **认证器** | 平台安全硬件（SE/TPM）或外置安全钥匙，私钥永不离开此处 |
| **服务器（RP）** | 网站/应用（Relying Party），只保存公钥 |

---

## A. 注册（Create Credential）

```mermaid
sequenceDiagram
    autonumber
    actor 用户
    participant 客户端 as 客户端<br/>(浏览器/APP + 系统)
    participant 认证器 as 认证器<br/>(私钥所在)
    participant 服务器 as 服务器 (RP)

    用户->>客户端: 点击「创建 Passkey」
    客户端->>服务器: 请求注册参数
    服务器-->>客户端: 返回 challenge、rpId、userId、策略等
    客户端->>认证器: 调用 WebAuthn create()
    Note over 认证器: 生成密钥对<br/>私钥永久保留在认证器<br/>公钥可导出
    认证器-->>客户端: 返回 credentialId + 公钥 + attestation（可选）
    客户端->>服务器: 提交注册数据
    Note over 服务器: 校验 attestation 及 challenge<br/>存储：用户ID ↔ credentialId ↔ 公钥
    服务器-->>客户端: 注册成功
    客户端-->>用户: Passkey 创建完成
```

> **关键点：** 服务器只保存「公钥 + credentialId」，私钥从不离开设备/认证器。

---

## B. 登录（Get Assertion）

```mermaid
sequenceDiagram
    autonumber
    actor 用户
    participant 客户端 as 客户端<br/>(浏览器/APP + 系统)
    participant 认证器 as 认证器<br/>(私钥所在)
    participant 服务器 as 服务器 (RP)

    用户->>客户端: 点击「用 Passkey 登录」
    客户端->>服务器: 请求登录参数
    服务器-->>客户端: 返回 challenge、allowCredentials（可选）
    客户端->>认证器: 调用 WebAuthn get()
    Note over 认证器: 本地用户验证<br/>指纹 / 人脸 / PIN / 触摸
    Note over 认证器: 用私钥签名<br/>sign(challenge + rpId绑定 + 其他数据)
    认证器-->>客户端: 返回 assertion<br/>(credentialId + 签名 + authenticatorData + clientDataJSON)
    客户端->>服务器: 提交 assertion
    Note over 服务器: 用已存公钥验签，并校验：<br/>challenge 匹配（防重放）<br/>origin/rpId 匹配（防钓鱼）<br/>计数器/设备状态
    服务器-->>客户端: 验证通过，建立会话 / 签发 Token
    客户端-->>用户: 登录成功
```

---

## 核心安全特性

```mermaid
flowchart LR
    A[非对称密钥] --> B[私钥不出设备]
    A --> C[公钥存服务器]
    D[域名绑定] --> E[rpId 强绑定<br/>防止钓鱼网站]
    F[随机 Challenge] --> G[每次不同<br/>防止重放攻击]
    H[无密码] --> I[无密码数据库<br/>防止拖库]
```

---

## 一句话总结

> **Passkey = 服务器存公钥、设备存私钥；登录时对服务器随机 challenge 做签名并验签。**
> 替代密码，天然抗钓鱼、抗重放、抗拖库。
