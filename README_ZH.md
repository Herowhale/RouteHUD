<div align="center">

# RouteHUD

**面向 Windows mihomo / Clash Meta 客户端的可视化按应用分流与灵动岛 HUD**

[![License: MIT](https://img.shields.io/badge/License-MIT-2563EB.svg)](./LICENSE)
[![Platform: Windows](https://img.shields.io/badge/Platform-Windows%2010%2F11-0EA5E9.svg)](#环境要求)
[![Runtime: Node.js 22+](https://img.shields.io/badge/Node.js-22%2B%20零依赖-16A34A.svg)](#快速开始)
[![Release: v0.4-preview](https://img.shields.io/badge/Release-v0.4--preview-F59E0B.svg)](./CHANGELOG.md)

[English](./README.md) | **简体中文**

*一眼看清每个窗口正在走的出口 IP 与节点。Chrome 固定日本、Edge 固定加拿大、B 站/抖音固定直连，彻底告别规则冲突与反复切客户端。*

<br/>

<img src="./docs/assets/dual-window-comparison.png" alt="RouteHUD 双浏览器并排对比：左侧 Chrome 走日本原生住宅 IP，右侧 Edge 走加拿大原生住宅 IP" width="100%"/>

*实机双窗口并排验证：左侧 Chrome 固定日本住宅节点，右侧 Edge 固定加拿大住宅节点，两个窗口顶部同时显示各自的灵动胶囊，互不干扰。*

</div>

---

## 为什么做 RouteHUD？

在 Windows 上开启代理客户端（如 **FlClash** 或其他 **mihomo** 内核客户端）的 TUN 模式时，传统的域名/IP 规则模式经常带来两个痛点：

1. **分流不可控 / 混合走向**：想让抖音、B 站直连提速，切到规则模式后，某些需要代理的工作软件却有一部分流量走了本地直连；或者规则集偶尔不生效导致卡顿。
2. **当前窗口走哪条线路完全黑盒**：不知道眼前这个浏览器或客户端到底走的是直连还是哪个国家节点，每次都要切回代理软件翻连接日志。

**RouteHUD** 用一套基于 mihomo 的**三层严格按应用分流架构** + 附着在窗口顶部的 **Windows 原生灵动岛 HUD** 解决这两个问题。

---

## 界面展示（苹果磨砂白 / 黑曜石暗夜双主题）

灵动岛内置 **苹果磨砂白** 与 **黑曜石暗夜** 两套主题，采用 ClearType 锐利字体渲染与 0.8px 发丝边框。

### 灵动岛展开态（悬停或点击展开）

| 苹果磨砂白 (`磨砂白`) | 黑曜石暗夜 (`暗夜黑`) |
| :---: | :---: |
| <img src="./docs/assets/island-expanded-light.png" alt="RouteHUD 展开态 磨砂白主题" width="380"/> | <img src="./docs/assets/island-expanded-dark.png" alt="RouteHUD 展开态 暗夜黑主题" width="380"/> |

### 三种常驻/隐藏形态（黑白对照）

| 显示模式 | 苹果磨砂白 (`磨砂白`) | 黑曜石暗夜 (`暗夜黑`) | 使用体验 |
| :--- | :---: | :---: | :--- |
| **常驻显示** | <img src="./docs/assets/capsule-always-light.png" alt="常驻显示 磨砂白" height="34"/> | <img src="./docs/assets/capsule-always-dark.png" alt="常驻显示 暗夜黑" height="34"/> | 高对比清晰常驻于窗口标题栏顶部 |
| **悬停淡入**（默认） | <img src="./docs/assets/capsule-fade-light.png" alt="悬停淡入 磨砂白" height="34"/> | <img src="./docs/assets/capsule-fade-dark.png" alt="悬停淡入 暗夜黑" height="34"/> | 平时低透明度不抢眼，鼠标靠近立即清晰并展开 |
| **顶边半隐藏** | <img src="./docs/assets/capsule-peek-light.png" alt="顶边半隐藏 磨砂白" height="24"/> | <img src="./docs/assets/capsule-peek-dark.png" alt="顶边半隐藏 暗夜黑" height="24"/> | 缩成极细顶边条，不遮挡浏览器顶部标签与菜单栏 |

---

## 核心特性

- **严格三层按应用分流（mihomo 本地 Rule Providers）**
  1. **固定节点槽位（`RL-Slot-1..8`）**：把指定应用绑定到固定出口节点（如 Chrome → 日本、Edge → 加拿大），采用三阶段安全槽位切换机制，刷新失败时自动中止且不断开旧连接。
  2. **固定直连（`rl-direct`）**：指定应用（抖音、B 站、微信、Steam 下载等）全部流量强制直连本地宽带。
  3. **可配置兜底（`RL-Default`）**：一键切换「**默认走代理**（支持面板选兜底节点 + 批量测速）」或「**默认直连**」，并自动保留 IPv4 + IPv6 局域网直连。
- **Windows 原生灵动岛 HUD（`WPF + Win32`）**
  - **全部窗口 / 仅当前窗 一键切换**：
    - `全部窗口`：分屏并排多窗口时，每个可见窗口顶部都同时显示各自胶囊（严格按 Win32 Z-Order 叠放，被遮挡窗口的胶囊不会穿透到前景；点击副窗胶囊立即切到该窗控制分流）。
    - `仅当前窗`：只跟随当前活动主窗口，零多余浮窗。
  - **窗口顶部自由拖动**：按住胶囊可沿当前窗口顶部左右拖动，避开浏览器标签栏或按钮；一键 `居中` 复位。
  - **极低内存与 CPU 占用**：无 Electron 壳开销，纯 Node.js 22 后端 + 轻量 WPF 浮窗，PID 缓存 + 脏检查更新。
- **可视化总览面板（`http://127.0.0.1:17080/`）**
  - 实时按应用聚合活跃连接、自动识别中文应用名、标注已观测到的路由偏差与「待应用 / 重试」状态。
  - **IPPure.com 纯净度检测**：面板内一键查询当前兜底出口的 IP、ASN、归属地、原生住宅/机房属性与风险系数。
  - **兜底节点测速与切换**：批量测试节点延迟，直接在面板内切换兜底出口节点。
  - **多客户端自动发现 & YAML 规则导出**：支持多客户端扫描接入，并可导出标准 mihomo 规则集。

---

## 工作原理

```mermaid
flowchart LR
    A["桌面应用窗口<br/>(Chrome / Edge / 抖音 / IDE)"] -->|TUN 接管流量| B["mihomo 内核<br/>(FlClash 等客户端)"]
    B -->|本地 HTTP 规则集<br/>rl-slot-1..8 & rl-direct| C["RouteHUD 本地服务<br/>(Node.js 22 · 127.0.0.1:17080)"]
    C -->|外部控制器 API<br/>127.0.0.1:9090| B
    D["Windows 灵动岛 HUD<br/>(WPF + Win32 Z-Order)"] <-->|实时状态与一键切流| C
    E["可视化 Web 面板<br/>(127.0.0.1:17080)"] <-->|应用分流 / IPPure / 测速| C
```

1. 代理客户端加载 RouteHUD 覆写脚本（[flclash-routelens.js](./mihomo-override/flclash-routelens.js)），注入 `RL-Default` 兜底组、8 个固定节点槽位（`RL-Slot-1..8`）与本地 HTTP 规则集。
2. 在**灵动岛**或 **Web 面板**切换某个应用的去向时，RouteHUD 更新本地规则并通过 mihomo 外部控制器热刷新规则集，无需重启代理客户端即可生效。

---

## 环境要求

- **操作系统**：Windows 10 / Windows 11 (x64)
- **运行环境**：[Node.js 22+](https://nodejs.org/)（**零第三方 npm 依赖**，无需 `npm install`）
- **代理客户端**：任意基于 mihomo (Clash Meta) 内核、支持 **TUN 模式 + 规则模式 + 外部控制器** 的客户端

### 客户端兼容与实测状态（`v0.4-preview`）

| 客户端 | 当前状态 | 说明 |
| :--- | :---: | :--- |
| **FlClash 0.9.5**（`mihomo v1.19.34`） | **已实测通过** | 自动发现控制器、覆写脚本、8 槽固定节点、多窗口灵动岛完整联调通过 |
| **Clash Verge Rev** | 预览支持 | 支持自动扫描配置目录；需手动开启外部控制器并导入覆写脚本 |
| **Mihomo Party / Clash Party** | 预览支持 | 支持标准安装路径自动发现（便携版可在面板「多客户端接入」中手动填写地址与密钥） |
| **Clash Nyanpasu / 其他 mihomo** | 预览支持 | 支持在面板手动填写 `127.0.0.1:<端口>` 与密钥接入 |

> **当前预览版已知限制（`v0.4-preview`）**
> - **严格覆写模式**会刻意替换订阅自带的按域名/IP 规则，仅保留局域网直连 + 按应用规则 + `RL-Default` 兜底。
> - 仅通过 `proxy-providers` 加载节点、而顶层 `proxies` 为空的订阅，目前固定节点槽位（`RL-Slot-1..8`）暂不可选节点（固定直连与默认兜底不受影响）。
> - 仓库中的 `desktop/` 目录为**实验性 Tauri 骨架**，暂未打包发布；体验版请直接使用 Node.js + WPF 入口。

---

## 快速开始

### 1. 获取源码

```bash
git clone https://github.com/Herowhale/RouteHUD.git
cd RouteHUD
```

### 2. 配置代理客户端（推荐手动接入）

1. **开启外部控制器**：在代理客户端里开启回环外部控制器（如 `127.0.0.1:9090`）并设置随机密钥。
2. **启用覆写脚本**：新建覆写脚本，粘贴 [mihomo-override/flclash-routelens.js](./mihomo-override/flclash-routelens.js) 的内容，并在当前订阅中启用该覆写。
3. **切换到「规则」模式**，并保持 **TUN 模式** 开启。

> **可选 FlClash 辅助脚本**：如果你使用 FlClash，也可以在 Web 面板的「多客户端接入」页按需手动触发辅助脚本（或运行 `node demo/enable-flclash-controller.mjs` / `node demo/bind-flclash-script.mjs`）。辅助脚本执行前会备份 `database.sqlite` 并短暂重启 FlClash。**日常直接启动 RouteHUD 不会修改或重启你的代理客户端。**

### 3. 一键启动

双击仓库根目录的 **`启动RouteHUD.bat`**（或 **`Start-RouteHUD.bat`**），或在终端运行：

```powershell
node demo/launcher.mjs --panel
```

启动后将同时运行：
- 本地分流服务与 Web 面板：`http://127.0.0.1:17080/`
- Windows 灵动岛 HUD（默认「全部窗口」+「悬停淡入」+「苹果磨砂白」，可在岛底按钮或托盘右键随时切换）

---

## 隐私、外连请求与安全说明

- **仅限本机回环**：后端仅监听 `127.0.0.1:17080`，所有发往 mihomo 控制器的请求强制校验回环地址，并对入站请求校验 `Host`、`POST Origin`、`Content-Type` 与 `X-Frame-Options: DENY`。
- **外部网络请求披露**：
  - 打开 Web 面板或灵动岛时，会请求 `https://my.ippure.com/v1/info`（失败回退 `http://ip-api.com/json`）获取当前兜底出口 IP 与纯净度信息。
  - 在面板点击节点测速时，会调用本地 mihomo 控制器对 `http://www.gstatic.com/generate_204` 测延迟。
  - RouteHUD **没有任何埋点或遥测**，不会向作者服务器发送任何数据。
- **本地状态文件**：分流配置与手填控制器信息保存在 `%APPDATA%\RouteHUD\state.json`。反馈 Issue 时**请勿直接上传原始 `state.json`**，或先删除其中的 `secret` 字段。
- **出口 IP 归因说明**：IPPure 探测结果对应当前默认兜底出口；当应用绑定到独立固定节点时，灵动岛卡片会明确标注为 `兜底 IP`，避免误导。

---

## 如何停止与恢复客户端配置

- **退出灵动岛**：右键任务栏系统托盘里的 RouteHUD 图标 → 点击 **「退出 RouteHUD 灵动岛」**。
- **停止本地后台服务**：关闭控制台窗口，或在 PowerShell 运行：
  ```powershell
  Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'demo[\\/]server\.mjs' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
  ```
- **还原代理客户端**：只需在 FlClash / Verge Rev / Mihomo Party 中取消勾选或删除 `RouteHUD` 覆写脚本并重载订阅，即可立即恢复原订阅规则。（若曾运行过 FlClash SQLite 辅助脚本，原数据库已自动备份在 `%APPDATA%\com.follow\clash\database.backup-*.sqlite`。）

---

## 目录结构

```text
RouteHUD/
├── 启动RouteHUD.bat                    # Windows 一键启动入口（中文）
├── Start-RouteHUD.bat                  # Windows 一键启动入口（英文）
├── demo/
│   ├── launcher.mjs                    # 统一启动器（本地服务 + 灵动岛 + 面板）
│   ├── server.mjs                      # 零依赖 Node.js 22 后端与本地规则集服务
│   ├── index.html                      # 可视化 Web 总览面板
│   ├── hud-capsule.ps1                 # 原生 WPF + Win32 灵动岛 HUD（v5.4）
│   ├── enable-flclash-controller.mjs   # 可选 FlClash 控制器开启辅助脚本
│   └── bind-flclash-script.mjs         # 可选 FlClash 覆写绑定辅助脚本
├── mihomo-override/
│   └── flclash-routelens.js            # mihomo 严格按应用分流覆写脚本
├── docs/assets/                        # 主页展示截图
├── desktop/                            # 实验性 Tauri + React 桌面端骨架（暂未打包）
├── CHANGELOG.md
└── LICENSE                             # MIT
```

---

## 后续规划（Roadmap）

- [ ] 支持按独立固定节点槽位（`RL-Slot-*`）定向探测对应出口的 IPPure 纯净度
- [ ] 覆写脚本兼容仅含 `proxy-providers` 的订阅
- [ ] 多客户端切换时的按客户端隔离策略配置
- [ ] 独立打包 Windows 安装包（Tauri / 单文件分发）与界面中英双语切换

---

## 参与贡献

当前为 **`v0.4-preview`** 公开体验版！非常欢迎提交 Issue、PR，以及在 Clash Verge Rev、Mihomo Party、多屏混合 DPI 环境下的实测反馈。

## 开源协议

[MIT License](./LICENSE)

---

## 致谢

感谢 [LINUX DO](https://linux.do) 社区的佬友们，欢迎来帖子里交流反馈。
