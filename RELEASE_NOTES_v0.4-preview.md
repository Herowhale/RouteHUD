# RouteHUD v0.4-preview — Public Preview Release / 公开体验版

## Highlights / 核心亮点

- **Side-by-Side Multi-Window Dynamic Island HUD / 多窗口并排灵动岛**
  - Pin Chrome to Japan, Edge to Canada, and Bilibili/Douyin to Direct — with every visible window displaying its own live capsule simultaneously (strict Win32 Z-Order layering, no foreground bleed-through).
  - One-click switch between **All Windows (`全部窗口`)** and **Active Window Only (`仅当前窗`)**.
- **Apple Frosted White & Obsidian Dark Themes / 苹果磨砂白与黑曜石暗夜双主题**
  - ClearType crisp typography, 0.8px hairline borders, and 3 display modes: **Hover Fade (`悬停淡入`)**, **Always Visible (`常驻显示`)**, and **Edge Peek (`顶边半隐藏`)**.
  - Drag horizontally along any window's title bar to stay clear of browser tabs.
- **Zero-Dependency Local Backend & Dashboard / 零依赖本地面板**
  - Pure Node.js 22+ (`http://127.0.0.1:17080/`): live per-app routing, IPPure.com purity inspection, fallback node batch speedtest, multi-client discovery, and YAML ruleset export.
  - Safe 3-phase slot switching: failed controller refreshes stop before disconnecting existing sessions and surface a retryable `待应用` status.

## Quick Start / 快速上手

1. Install **Node.js 22+** on Windows 10/11.
2. Enable **External Controller** (`127.0.0.1:<port>`), **Rule Mode**, and **TUN Mode** in your mihomo client (verified on **FlClash 0.9.5 / mihomo v1.19.34**).
3. Load `mihomo-override/flclash-routelens.js` as your profile override script.
4. Double-click **`Start-RouteHUD.bat`** or **`启动RouteHUD.bat`**.

## Notes for Preview Testers / 体验版说明

- **Strict override mode** replaces your subscription's built-in domain/IP rules with LAN-direct + per-app rules + `RL-Default` fallback. Disable the override script at any time to restore original rules.
- Subscriptions using only `proxy-providers` (no inline `proxies`) currently support Fixed Direct and Fallback only; fixed-node slot support for `proxy-providers` is on the roadmap.
- Feedback & test reports on **Clash Verge Rev**, **Mihomo Party**, and **multi-monitor / mixed-DPI** setups are very welcome!
