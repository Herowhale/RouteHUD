# 让 Agent 在 Windows 上部署 RouteHUD

[新手指南](./GETTING_STARTED.md) · [English prompt](#english) · [中文首页](../README_ZH.md)

把下面整段复制给能访问目标 Windows 电脑的 Agent。第一段完成安装和只读验收。需要按应用分流时，再使用第二段。面板与胶囊会访问 IPPure 等检测服务，详见[隐私说明](../README_ZH.md#隐私与网络请求)。

## 第一段　安装并验证

```text
请在本机 Windows 10/11 x64 部署 Herowhale/RouteHUD 的 v0.5-preview 便携版，先完成监控模式验收。

1. 确认系统、架构、当前用户可写目录和 127.0.0.1:17080 占用情况。若端口在用，先只读检查 /health 和监听进程归属。若已是同版本 RouteHUD，复用并验证。其他版本、目录冲突或归属不明时，保留现状并向我报告升级方案。请勿批量结束 node.exe、PowerShell 或任何代理进程。
2. 仅使用 https://github.com/Herowhale/RouteHUD/releases/tag/v0.5-preview 的两个资产 RouteHUD-windows-x64-portable.zip 和 SHA256SUMS.txt。按文件名匹配校验行，用 Get-FileHash -Algorithm SHA256 比对完整哈希。下载、校验或安全解压检查失败就停止。拒绝绝对路径、目录穿越和越界链接。
3. 将完整 ZIP 解压到当前用户的全新目录，保留 RouteHUD 目录结构。使用内置 runtime\node.exe 和 Start-RouteHUD.bat 启动一次。无需 npm install、管理员权限或全局执行策略修改。请保持代理客户端、订阅、控制器、TUN、系统代理及防火墙设置不变。不要执行 --setup-flclash，也不要自动绑定覆写。
4. 在 30 秒内重试读取 http://127.0.0.1:17080/health，核对 service=RouteHUD、ok=true、version=0.5-preview。检查面板 HTTP 200、该目录胶囊进程和 /api/status 的 connected、mode、override_ready、rl_slot_count。启动成功、控制器已连接、分流已启用是三项独立结论。已连接时仅统计 /api/apps 的应用数量。若需要密钥，请让我在本机面板输入。
5. 只报告版本、校验结果、相对安装位置、面板入口、三项验收结果和下一步操作。任何输出、截图、日志或提交均不得包含用户名、个人路径、订阅、密钥、节点、真实出口 IP、访问域名、进程列表或原始 API 响应。不要上传文件。保持服务运行。
```

## 第二段　可选的分流接入

```text
请引导我用已安装的 RouteHUD 为当前订阅启用应用分流。先只读确认客户端和覆写状态，说明严格模式会替换原域名/IP 规则、切换出口可能断开旧连接，并说明当前客户端的恢复方式。等我明确同意后再通过本机面板操作。

已启用时跳过安装。否则优先使用「启用应用分流 → 一键添加并绑定」。若提示等待退出，请让我自己从托盘退出客户端。保留 RouteHUD 后台，等「已绑定，等待验证」后提醒我手动重新打开客户端。遇到自定义脚本、订阅变化、不支持的配置或超过十分钟仍未完成时停止并说明原因。不要强退客户端、覆盖自定义脚本、修改订阅地址、读取密钥或猜测端口。

确认规则模式、override_ready=true、8 个槽位后，让我选一个应用和节点并自行发起新连接。核对胶囊的固定规则和实际出口是否匹配。「已下发」「待验证」不能报告为已生效。只反馈脱敏状态，并说明如何用「跟随默认」解除固定、如何停用覆写。
```

<a id="english"></a>

## English prompt

Paste this into an agent with access to the target Windows machine. The dashboard and HUD make [external IP checks](../README.md#privacy-and-network-access).

```text
Deploy Herowhale/RouteHUD v0.5-preview on this Windows 10/11 x64 PC and verify monitoring first.

1. Check the architecture, a user-writable destination and ownership of 127.0.0.1:17080. If occupied, read /health and verify the owner. Reuse the same verified version. For a conflict or upgrade, preserve the existing installation and report an upgrade plan. Never kill arbitrary Node, PowerShell or proxy processes.
2. Download RouteHUD-windows-x64-portable.zip and SHA256SUMS.txt only from https://github.com/Herowhale/RouteHUD/releases/tag/v0.5-preview. Match the filename and compare the full SHA-256 using Get-FileHash. Stop on failure, unsafe archive paths or escaping links.
3. Extract the complete folder into a fresh per-user directory. Launch Start-RouteHUD.bat once with its included runtime. Avoid npm install, elevation, global policy changes, --setup-flclash and automatic override binding. Preserve the proxy client, profile, TUN, system proxy and firewall.
4. Retry http://127.0.0.1:17080/health for up to 30 seconds. Check service=RouteHUD, ok=true and version=0.5-preview. Verify dashboard HTTP 200 and the local HUD process. Read connected, mode, override_ready and rl_slot_count from /api/status. If connected, only count /api/apps entries. Ask me to enter any secret locally.
5. Report checksum, version, relative location, dashboard link, startup, controller connection and routing readiness separately. Keep installation running. Redact user names, local paths, subscriptions, tokens, node names, IPs, domains, process lists and raw responses. Upload nothing.

Optional routing setup requires my separate approval after explaining rule replacement, possible connection interruption and rollback. Use the dashboard only. Let me exit and reopen the client myself. Stop for custom scripts, profile changes, unsupported layouts or a timeout. Check Rule mode, eight slots and override_ready. Let me choose the app and node. Verify new traffic and the pinned rule before reporting success. Explain how to unpin and restore the original profile.
```
