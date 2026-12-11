# Changelog

All notable changes to **RouteHUD** are documented in this file.

## [0.5-preview](https://github.com/Herowhale/RouteHUD/releases/tag/v0.5-preview) - 2026-12-11

### Added

- Windows x64 portable ZIP with an embedded, checksum-verified Node.js runtime and license.
- Controller discovery for Sparkle named pipes, CokeCloud dynamic ports and other local mihomo clients. Discovery checks ownership and filters Cockpit Tools and RouteHUD probes.
- Profile-specific setup for supported Sparkle, Party, Verge Rev, FlClash and experimental Clash for Windows layouts. Installation can wait for normal client exit, be cancelled or time out.
- Separate HUD fallback and fixed-node IP probes, observed application routes, rule verification, draft selections and persistent per-app visibility settings.
- Fallback selection from the active MATCH policy, provider-backed slots, cancellable node purity tests and latency results.

### Changed

- The launcher replaces a verified same-directory backend and reuses a running HUD. Exit the previous tray HUD before upgrading.
- A selected node alone no longer marks a pin as verified. The HUD clears stale exit details on mixed routes and client changes.
- [Getting started](./docs/GETTING_STARTED.md) and [Agent deployment](./docs/AGENT_DEPLOY.md) include upgrade, privacy and rollback guidance.

## [0.4.0-preview] - 2026-12-10

### Added
- **Windows Dynamic Island HUD (`demo/hud-capsule.ps1` v5.4)**:
  - **All Windows / Active Window toggle (`全部窗口` / `仅当前窗`)**: Simultaneous side-by-side capsules across every visible window with native Win32 Z-Order layering (occluded windows stay behind foreground windows; clicking a background pill activates that window).
  - **Dual Themes**: Apple Frosted White (`磨砂白`) and Obsidian Dark (`暗夜黑`) with ClearType crisp text rendering and 0.8px hairline borders.
  - **3 Display Modes**: Hover Fade (`悬停淡入`, default), Always Visible (`常驻显示`), and Edge Peek (`顶边半隐藏`), plus horizontal title-bar dragging & one-click center reset.
- **Strict 3-Tier Per-App Routing Engine (`demo/server.mjs` + `mihomo-override/flclash-routelens.js`)**:
  - Per-app fixed nodes via 8 reusable slots (`RL-Slot-1..8`), per-app fixed Direct (`rl-direct`), and switchable `RL-Default` fallback (Default Proxy vs Default Direct + IPv4/IPv6 LAN direct).
  - 3-phase safe slot reuse staging (`publishedState`), serial state mutation lock, atomic `state.json` writes with corrupt-file backup, and loopback-only mihomo controller enforcement.
- **Visual Web Dashboard (`demo/index.html`)**:
  - Live per-app connection aggregation, persistent pending-apply (`待应用`) badges with retry button, IPPure.com purity panel, batch node latency testing, multi-client endpoint discovery, and YAML ruleset export.
- **Unified Windows Launchers**: `Start-RouteHUD.bat` & `启动RouteHUD.bat` (safe default startup — never modifies or restarts your proxy client automatically).

### Known Limitations
- Verified end-to-end on **FlClash 0.9.5 (`mihomo v1.19.34`)**; Clash Verge Rev / Mihomo Party / Clash Nyanpasu are preview support.
- Subscriptions relying exclusively on `proxy-providers` (empty top-level `proxies`) cannot yet populate fixed-node slots.
- `desktop/` contains an experimental Tauri skeleton not packaged in this preview release.
