<div align="center">

# RouteHUD

**Per-app proxy routing and split tunneling for Windows with mihomo (Clash Meta).**

Windows 按应用分流工具，可为不同软件指定代理节点，在窗口标题栏查看实际出口和直连状态。

**English** · [简体中文](./README_ZH.md) · [Changelog](./CHANGELOG.md) · [MIT](./LICENSE)

**[Download for Windows x64](https://github.com/Herowhale/RouteHUD/releases/download/v0.5-preview/RouteHUD-windows-x64-portable.zip)**　·　[First-run guide](./docs/GETTING_STARTED.md#english)　·　[Agent deployment prompt](./docs/AGENT_DEPLOY.md#english)

Windows 10 / 11 x64　·　[v0.5-preview](https://github.com/Herowhale/RouteHUD/releases/tag/v0.5-preview)　·　Node.js included

</div>

Pin Chrome to Sydney and Edge to Toronto, send Steam directly, and let other apps follow Tokyo. Hover over Chrome’s title bar to check whether its connections actually hit the pinned rule. The preview UI is in Chinese. The guide includes the exact button labels.

| Confirmed pin | Multiple routes observed |
| :---: | :---: |
| <img src="./docs/assets/island-expanded-light.png" width="400" alt="Light HUD showing a confirmed Sydney pin and two independent IP probes"/> | <img src="./docs/assets/island-expanded-dark.png" width="400" alt="Dark HUD showing both Sydney and direct traffic for Chrome"/> |

These screenshots use the actual UI with sample nodes, documentation IPs and simulated traffic. **兜底 IP** (fallback) and **固定 IP** (pinned) are independent node probes. Click either IP to copy it. **实际出口** lists the routes mihomo observed for the app’s non-LAN connections. A node with rotating egress can return different IPs across requests.

## First run

1. Open your existing mihomo / Clash Meta client and check that it works. RouteHUD uses the nodes supplied by your client.
2. [Download the portable ZIP and checksum](https://github.com/Herowhale/RouteHUD/releases/tag/v0.5-preview). Extract the whole archive and double-click `Start-RouteHUD.bat`. The [local dashboard](http://127.0.0.1:17080/) opens automatically.
3. Look for your app under **实时分流**. If several controllers are running, select one under **多客户端接入**. Enter any required controller secret locally.
4. **For monitoring, you’re ready.** To pin an app, review the routing change below. Select **启用应用分流 → 一键添加并绑定**. If prompted, exit the proxy client normally from its tray and keep RouteHUD running. Reopen the client once **已绑定，等待验证** appears, then use Rule mode.
5. Hover over Chrome’s HUD, pick a fixed node and open a new page. **已生效** confirms that both the observed exit and the rule match. Select **跟随默认** to remove the pin.

> [!IMPORTANT]
> The strict override replaces the active profile’s domain and IP rules. It evaluates LAN direct, pinned nodes, direct apps and `RL-Default` in that order. Applying a route may disconnect the app’s old connections. Check the binding after changing profiles. Exit the previous tray HUD before an upgrade. [Upgrade and rollback](./docs/GETTING_STARTED.md#upgrade-en)

![Live routing dashboard with two pinned apps, a direct app and two apps following the default](./docs/assets/dashboard-routes.png)

## Common routing questions

### How do I use different proxies for Chrome and Edge on Windows?

Enable the RouteHUD override in your mihomo client. Choose a fixed node for `chrome.exe` and another for `msedge.exe` in the dashboard. Open a new page in each browser and check the rule and outbound in the HUD. Two Chrome windows usually share a process rule.

### How can I tell if Steam downloads are using my proxy?

Start a download and find `steam.exe` in **实时分流**. Check the row carrying the download traffic. `DIRECT` means that connection bypasses the proxy. To keep that process on a direct route, choose **固定直连** with per-app routing enabled.

### Can I check the exit IP of a pinned node?

Hover over the app’s title bar. **固定 IP** shows a probe through the pinned node. **实际出口** shows the routes observed for the app. If the HUD shows **混合出口**, open the dashboard to compare the active connections and rules.

## What changed in v0.5-preview

- **Client discovery** checks local controller ownership, including Sparkle named pipes and CokeCloud dynamic ports. It filters out Cockpit Tools and its child processes.
- **Profile setup** backs up supported configurations and can wait for a normal client exit. You can cancel while waiting. Custom scripts may require a manual merge.
- **Route feedback** distinguishes submission, pending verification, confirmed pins, failed requests and unexpected routes. In monitoring mode, save a draft and apply it from the dashboard after enabling routing.
- **Fallback and node checks** use the active `MATCH` policy. Select a node or policy and click **应用兜底**. Other rules that share a native policy group will follow its selection. Test latency and IPPure scores for one node or a batch.
- **Per-app visibility** hides all HUDs for a process with **隐藏此应用**. Restore them under **灵动岛设置**, which also offers Paint and Word shortcuts. Routing continues while hidden.

![Node latency and IPPure results with a new fallback selected for confirmation](./docs/assets/dashboard-nodes.png)

## Windows and applications

Drag the capsule along the title bar or choose **居中** to center it. Show it on all visible windows or the active window only. Rules match a process name or path, so two windows of `chrome.exe` normally share a route. Up to **eight distinct pinned nodes** can be active at once. Multiple apps can share a slot.

| Mode | Light | Dark |
| --- | :---: | :---: |
| Always visible | <img src="./docs/assets/capsule-always-light.png" width="215" alt="Light HUD"/> | <img src="./docs/assets/capsule-always-dark.png" width="215" alt="Dark HUD"/> |
| Fade on hover (default) | <img src="./docs/assets/capsule-fade-light.png" width="215" alt="Faded light HUD"/> | <img src="./docs/assets/capsule-fade-dark.png" width="215" alt="Faded dark HUD"/> |
| Edge peek | <img src="./docs/assets/capsule-peek-light.png" width="125" alt="Light edge strip"/> | <img src="./docs/assets/capsule-peek-dark.png" width="125" alt="Dark edge strip"/> |

## Client support

| Client | Verification and requirements |
| --- | --- |
| Sparkle | Named pipe access, fixed-rule matches and separate fallback and pinned IP probes verified on mihomo v1.19.30. Dashboard binding and manual import are available. |
| FlClash | Routing verified on 0.9.5 with mihomo v1.19.34. Supports local script binding. The separate controller wizard restarts FlClash. |
| CokeCloud | Dynamic controller discovery verified. Override support depends on the client. Use manual setup if the binding option is unavailable. |
| Clash Verge Rev | Dedicated profile script binding verified on a configuration copy. Shared and custom scripts require review. |
| Mihomo Party / Clash Party | Standard layout tested with fixture profiles. |
| Clash for Windows | Experimental remote profile parser. Requires a compatible core and subscription refresh. |
| Other mihomo clients | Enter the local controller manually. Per-app routing requires compatible override support and process attribution. |

Slots can include proxy providers. Encrypted or provider-only profiles and unsupported cores may only allow latency checks. TUN can help the client attribute traffic to processes. App policies are shared locally across clients. Recheck node names and rule matches after switching.

## Privacy and network access

- The dashboard listens on `127.0.0.1:17080`. Controllers use loopback HTTP or a verified Sparkle pipe. Dashboard setup checks the request origin and an ephemeral token.
- The dashboard queries `https://my.ippure.com/v1/info` and may fall back to `http://ip-api.com/json` through a verified proxy port. The dashboard’s default probe follows system routing. The HUD uses an isolated temporary core to query IPPure through supported fallback and foreground pinned nodes. Successful results are cached for five minutes. Failed checks retry after about a minute.
- Latency checks request `http://www.gstatic.com/generate_204`. Batch purity checks also query IPPure through each supported node. These services see the respective exit addresses.
- `%APPDATA%\RouteLens\state.json` may contain manually entered secrets and app policies. Keep state, profiles, backups and logs local. Redact IPs, node names, subscriptions, process paths and visited domains from reports.

## Run from source

Use Windows PowerShell and Node.js 22 with `node:sqlite` available. The portable build uses 22.24.0. The preview runtime has no npm dependencies.

```powershell
git clone https://github.com/Herowhale/RouteHUD.git
cd RouteHUD
node demo/launcher.mjs --panel
```

`demo/` contains the shipped Node.js and WPF app. `mihomo-override/` holds the [strict override](./mihomo-override/flclash-routelens.js). `desktop/` is an experimental Tauri scaffold. Run `node --test "demo/*.test.mjs"` for tests and `.\scripts\build-portable.ps1` for the Windows archive. The builder checks the pinned Node.js ZIP against its SHA-256.

[First-run guide and troubleshooting](./docs/GETTING_STARTED.md#english) · [Report an issue](https://github.com/Herowhale/RouteHUD/issues) · [MIT License](./LICENSE)

## Acknowledgements

Thanks to the [LINUX DO](https://linux.do) community — feedback and discussion are welcome.
