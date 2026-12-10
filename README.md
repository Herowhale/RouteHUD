<div align="center">

# RouteHUD

**Visual Per-App Routing & Dynamic Island HUD for Windows mihomo / Clash Meta Clients**

[![License: MIT](https://img.shields.io/badge/License-MIT-2563EB.svg)](./LICENSE)
[![Platform: Windows](https://img.shields.io/badge/Platform-Windows%2010%2F11-0EA5E9.svg)](#requirements)
[![Runtime: Node.js 22+](https://img.shields.io/badge/Node.js-22%2B%20%28Zero%20Deps%29-16A34A.svg)](#quick-start)
[![Release: v0.4-preview](https://img.shields.io/badge/Release-v0.4--preview-F59E0B.svg)](./CHANGELOG.md)

**English** | [简体中文](./README_ZH.md)

*See which IP every window is using at a glance. Pin Chrome to Japan, Edge to Canada, Bilibili to Direct — with zero subscription rule conflicts.*

<br/>

<img src="./docs/assets/dual-window-comparison.png" alt="RouteHUD Dual-Window Side-by-Side Comparison: Chrome on Japan ISP vs Edge on Canada ISP" width="100%"/>

*Live side-by-side verification: Chrome pinned to a Japan residential node while Edge is pinned to a Canada residential node — both windows display their own Dynamic Island HUD simultaneously.*

</div>

---

## Why RouteHUD?

When running a TUN-mode proxy client (such as **FlClash** or other **mihomo** clients) on Windows, standard rule lists often create two headaches:

1. **Unpredictable split routing**: A single app sends half its traffic through the proxy and half through Direct (e.g., domestic video apps lag on proxy, or work tools leak traffic to local ISP in rule mode).
2. **Invisible routing state**: You never really know which node or IP the active window is using without alt-tabbing into your proxy client and digging through connection logs.

**RouteHUD** solves both with a **strict 3-tier per-app routing model** on mihomo and a lightweight native **Windows Dynamic Island HUD** attached directly to your application windows.

---

## Visual Showcase — Light & Dark Themes

RouteHUD ships with **Apple Frosted White** and **Obsidian Dark** themes, rendered with ClearType crisp typography and 0.8px hairline borders.

### Expanded Dynamic Island (Hover or Click)

| Apple Frosted White (`磨砂白`) | Obsidian Dark (`暗夜黑`) |
| :---: | :---: |
| <img src="./docs/assets/island-expanded-light.png" alt="RouteHUD Expanded Light Theme" width="380"/> | <img src="./docs/assets/island-expanded-dark.png" alt="RouteHUD Expanded Dark Theme" width="380"/> |

### Compact Display Modes (Side-by-Side Comparison)

| Display Mode | Apple Frosted White (`磨砂白`) | Obsidian Dark (`暗夜黑`) | Behavior |
| :--- | :---: | :---: | :--- |
| **Always Visible** (`常驻显示`) | <img src="./docs/assets/capsule-always-light.png" alt="Always Visible Light" height="34"/> | <img src="./docs/assets/capsule-always-dark.png" alt="Always Visible Dark" height="34"/> | Full contrast pill pinned to the window's top bar |
| **Hover Fade** (`悬停淡入`, Default) | <img src="./docs/assets/capsule-fade-light.png" alt="Hover Fade Light" height="34"/> | <img src="./docs/assets/capsule-fade-dark.png" alt="Hover Fade Dark" height="34"/> | Translucent at rest, brightens & expands on hover |
| **Edge Peek** (`顶边半隐藏`) | <img src="./docs/assets/capsule-peek-light.png" alt="Edge Peek Light" height="24"/> | <img src="./docs/assets/capsule-peek-dark.png" alt="Edge Peek Dark" height="24"/> | Ultra-thin top indicator bar; stays clear of browser tab bars |

---

## Core Features

- **Strict 3-Tier Per-App Routing (mihomo Rule Providers)**
  1. **Fixed Node (`RL-Slot-1..8`)**: Pin specific apps to dedicated proxy nodes (e.g. Chrome → Japan, Edge → Canada) with 3-phase safe slot updates so a failed controller refresh never silently misroutes or kills connections.
  2. **Fixed Direct (`rl-direct`)**: Force specific apps (e.g. Douyin, Bilibili, Steam downloads, WeChat) straight to local ISP.
  3. **Configurable Fallback (`RL-Default`)**: One-click switch between **Default Proxy** (with selectable fallback node + latency test) and **Default Direct**, while preserving IPv4/IPv6 LAN direct access.
- **Native Windows Dynamic Island HUD (`WPF + Win32`)**
  - **All Windows / Active Window Toggle**: Show capsules across every visible side-by-side window simultaneously (with true Win32 Z-Order layering so occluded windows never bleed over the foreground) or restrict to the focused window only.
  - **Horizontal Dragging**: Drag the island left/right along a window's title bar to avoid overlapping browser tabs or custom menus; one-click `居中` (Center) resets position.
  - **Low Footprint**: Zero Electron overhead — uses a pure Node.js 22 backend + lightweight WPF overlay with PID caching and dirty-checked positioning.
- **Visual Web Dashboard (`http://127.0.0.1:17080/`)**
  - Live per-app connection aggregation with friendly Windows app names & observed route-deviation alerts.
  - **IPPure.com Purity Check**: Inspect exit IP, ASN, geolocation, residential vs. datacenter classification, and risk score directly in the dashboard and HUD.
  - **Fallback Node Latency Testing**: Batch-test node delays via mihomo and switch your default exit node with one click.
  - **Multi-Client Detection & Ruleset Export**: Auto-detects local controller endpoints and exports standalone YAML rulesets.

---

## How It Works

```mermaid
flowchart LR
    A["Application Windows<br/>(Chrome / Edge / Bilibili / IDE)"] -->|Per-app traffic via TUN| B["mihomo Core<br/>(FlClash / Clash Meta)"]
    B -->|HTTP Rule Providers<br/>rl-slot-1..8 & rl-direct| C["RouteHUD Local Server<br/>(Node.js 22 · 127.0.0.1:17080)"]
    C -->|External Controller API<br/>127.0.0.1:9090| B
    D["Dynamic Island HUD<br/>(WPF + Win32 Z-Order)"] <-->|Live status & 1-click route| C
    E["Web Dashboard<br/>(127.0.0.1:17080)"] <-->|Manage apps / IPPure / Speedtest| C
```

1. Your mihomo client loads the RouteHUD override script ([flclash-routelens.js](./mihomo-override/flclash-routelens.js)), creating `RL-Default`, 8 reusable node slots (`RL-Slot-1..8`), and local HTTP `rule-providers`.
2. When you change an app's route in the **Dynamic Island HUD** or **Web Dashboard**, RouteHUD updates the rule files on `127.0.0.1:17080`, triggers hot refresh via the mihomo External Controller API (without restarting your proxy client), and optionally closes stale connections for that app only after refresh succeeds.

---

## Requirements

- **OS**: Windows 10 / Windows 11 (x64)
- **Runtime**: [Node.js 22+](https://nodejs.org/) (zero `npm install` needed — uses built-in Node 22 APIs only)
- **Proxy Client**: A mihomo (Clash Meta) client with **TUN mode** + **Rule mode** + **External Controller** enabled

### Client Compatibility Matrix (`v0.4-preview`)

| Client | Status | Notes |
| :--- | :---: | :--- |
| **FlClash 0.9.5** (`mihomo v1.19.34`) | **Verified** | Full end-to-end testing (controller discovery, override script, multi-window HUD, slot switching) |
| **Clash Verge Rev** | Preview | Auto-detects config path; enable External Controller manually and apply override script |
| **Mihomo Party / Clash Party** | Preview | Auto-detects standard install path (portable paths can be entered manually in dashboard) |
| **Clash Nyanpasu / Other mihomo** | Preview | Manual `127.0.0.1:<port>` + secret entry supported in the **Multi-Client** tab |

> **Known Limitations (`v0.4-preview`)**
> - **Strict override mode** replaces your subscription's built-in domain/IP rules with LAN-direct + per-app rules + `RL-Default` fallback.
> - Subscriptions that define nodes **only** via `proxy-providers` (with an empty inline `proxies:` list) currently cannot populate fixed-node slots (`RL-Slot-1..8`). Fixed Direct and Default Fallback still work.
> - The `desktop/` folder is an **experimental Tauri skeleton** not yet packaged for release; please use the Node.js + WPF runtime for preview testing.

---

## Quick Start

### 1. Clone or Download

```bash
git clone https://github.com/Herowhale/RouteHUD.git
cd RouteHUD
```

### 2. Configure Your mihomo Client (Recommended Manual Setup)

1. **Enable External Controller** in your client (loopback only, e.g. `127.0.0.1:9090` with a secret).
2. **Add the Override Script**: Copy [mihomo-override/flclash-routelens.js](./mihomo-override/flclash-routelens.js) into your client's Scripts / Overrides section and enable it on your active profile.
3. **Switch to `Rule` Mode** and keep **TUN Mode** enabled.

> **Optional FlClash Helper Scripts**: If you use FlClash and want guided setup, you can run them explicitly from the **Multi-Client** tab in the dashboard or via CLI (`node demo/enable-flclash-controller.mjs` / `node demo/bind-flclash-script.mjs`). Note that these scripts temporarily restart FlClash and back up `database.sqlite` before modifying config. **Normal startup never modifies or restarts your proxy client.**

### 3. Launch RouteHUD

Double-click **`Start-RouteHUD.bat`** (or **`启动RouteHUD.bat`**) in the repository root — or run:

```powershell
node demo/launcher.mjs --panel
```

This starts:
- Local backend & dashboard at `http://127.0.0.1:17080/`
- The Windows Dynamic Island HUD (attached to all visible windows by default, switchable to active-window-only)

---

## Privacy, Network & Security Transparency

- **Loopback-Only Control**: RouteHUD binds strictly to `127.0.0.1:17080` and enforces loopback-only targets for mihomo controller requests, plus `Host` / `Origin` / `Content-Type` / `X-Frame-Options: DENY` checks.
- **External Requests Triggered**:
  - Opening the dashboard or HUD queries `https://my.ippure.com/v1/info` (falling back to `http://ip-api.com/json`) to display your current fallback exit IP and purity score.
  - Clicking **Speedtest** asks your local mihomo controller to probe `http://www.gstatic.com/generate_204`.
  - RouteHUD collects **zero telemetry** and sends no data to any author-operated server.
- **Local State Storage**: Routing rules and manually entered controller settings are saved locally at `%APPDATA%\RouteHUD\state.json`. **Do not share `state.json` directly in bug reports** without redacting the `secret` field.
- **Exit IP Attribution Note**: The IPPure card reflects the fallback/default outbound probe. When an app is pinned to a separate fixed node, the HUD explicitly labels the displayed IP as `兜底 IP` (Fallback IP) rather than misattributing it to the pinned slot.

---

## Stopping RouteHUD & Restoring Client Config

- **Stop the HUD**: Right-click the RouteHUD icon in the Windows system tray → **Exit (`退出 RouteHUD 灵动岛`)**.
- **Stop the Background Server**: Close the terminal or run:
  ```powershell
  Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'demo[\\/]server\.mjs' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
  ```
- **Restore Your Proxy Client**: Simply disable or remove the `RouteHUD` override script from your subscription profile in FlClash / Verge Rev / Mihomo Party, and reload the profile. Your original subscription rules return immediately. (If you used the FlClash SQLite helper, timestamped backups are kept in `%APPDATA%\com.follow\clash\database.backup-*.sqlite`.)

---

## Project Structure

```text
RouteHUD/
├── Start-RouteHUD.bat                  # One-click Windows launcher (EN)
├── 启动RouteHUD.bat                    # One-click Windows launcher (ZH)
├── demo/
│   ├── launcher.mjs                    # Safe unified launcher (backend + HUD + optional browser)
│   ├── server.mjs                      # Zero-dependency Node.js 22 backend & rule-provider server
│   ├── index.html                      # Visual web dashboard
│   ├── hud-capsule.ps1                 # Native WPF + Win32 Dynamic Island HUD (v5.4)
│   ├── enable-flclash-controller.mjs   # Optional FlClash external-controller helper
│   └── bind-flclash-script.mjs         # Optional FlClash script-binding helper
├── mihomo-override/
│   └── flclash-routelens.js            # Strict per-app routing override script for mihomo
├── docs/assets/                        # Showcase screenshots
├── desktop/                            # Experimental Tauri + React skeleton (not yet packaged)
├── CHANGELOG.md
└── LICENSE                             # MIT
```

---

## Roadmap

- [ ] Per-slot exit IP verification (probing IPPure through each pinned `RL-Slot-*` node directly)
- [ ] `proxy-providers` subscription support in the override script
- [ ] True per-client isolated rule profiles when switching between multiple mihomo clients
- [ ] Packaged standalone Windows installer (Tauri / single-binary build) with built-in i18n (EN / ZH)

---

## Contributing & Feedback

This is a **`v0.4-preview`** public preview release! Issues, PRs, and compatibility test reports (especially for Clash Verge Rev, Mihomo Party, multi-monitor / mixed-DPI setups) are very welcome.

## License

[MIT License](./LICENSE)

---

## Acknowledgements

Thanks to the [LINUX DO](https://linux.do) community — feedback and discussion are welcome.
