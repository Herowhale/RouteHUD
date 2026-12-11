# RouteHUD 新手指南

[中文首页](../README_ZH.md) · [English guide](#english) · [让 Agent 帮忙部署](./AGENT_DEPLOY.md) · [升级和还原](#upgrade)

先看 Chrome 的连接，再尝试让它走一个专用节点。整个过程需要一台 Windows 10/11 x64 电脑和一个已经能联网的 mihomo 客户端。节点和订阅由客户端提供。

## 1. 下载并启动

1. 打开 [v0.5-preview 的 Assets](https://github.com/Herowhale/RouteHUD/releases/tag/v0.5-preview)，下载 **RouteHUD-windows-x64-portable.zip** 和 **SHA256SUMS.txt**。便携包自带 Node.js，GitHub 自动生成的 Source code 是给开发者的源码。
2. 在下载目录打开 PowerShell，运行下方命令。对照 `SHA256SUMS.txt` 中同名 ZIP 的 64 位校验值。若不同，请停止并重新下载。
3. 右键 ZIP，选择「全部解压」。打开解压后的 `RouteHUD` 文件夹，双击 **启动RouteHUD.bat** 或 **Start-RouteHUD.bat**。请保留 `runtime`、`demo` 和 `mihomo-override` 文件夹。
4. 打开 [本机面板](http://127.0.0.1:17080/)，查看左下角的客户端名称和连接状态。首次启动会自动打开面板。面板和胶囊会发起出口检查，详情见[网络请求说明](../README_ZH.md#隐私与网络请求)。

```powershell
Get-FileHash .\RouteHUD-windows-x64-portable.zip -Algorithm SHA256
Get-Content .\SHA256SUMS.txt
```

## 2. 先确认能看到应用

打开 Chrome，访问一个新网页。回到「实时分流」，在搜索框输入 `chrome.exe`。能看到进程、连接数和实际走向，就可以开始监控。此时客户端继续使用原有规则。

- **多个客户端**　打开「多客户端接入」→「重新检测」，选择这次要控制的客户端。自动跟随适合只有一个可用控制器的情况。
- **需要密钥**　在客户端查找外部控制器的 Secret，直接填入本地面板。手动连接需要外部控制器端口，例如 `127.0.0.1:9090`。HTTP、SOCKS、混合代理端口用于转发流量。
- **Sparkle**　优先使用自动检测，支持 Windows 命名管道。只有在客户端提供回环 HTTP 控制器时才需要手填地址。
- **应用列表为空**　检查目标应用的流量是否由该客户端接管，必要时在客户端启用 TUN 和进程识别，再新建连接。未知进程无法按名称固定。
- **FlClash 控制器未启用**　「多客户端接入」中的专用向导会退出并重启 FlClash。请在允许中断代理时使用。

## 3. 为当前订阅开启分流

> [!IMPORTANT]
> 如果只需要监控，可以跳过本节。严格覆写会把当前订阅的域名和 IP 规则替换为局域网直连、应用固定节点、固定直连和兜底规则。先确认自己接受这项变化，并保留原配置。

![Sparkle 监控模式下的启用应用分流面板](./assets/dashboard-setup.png)

1. 在「实时分流」点 **启用应用分流**，核对客户端和当前订阅。也可从「多客户端接入」选择安装目标。
2. 点 **一键添加并绑定**。如果显示「等待退出」，从客户端托盘菜单正常退出该客户端，保持 RouteHUD 后台运行。只关窗口可能会让客户端留在托盘。
3. 看到 **已绑定，等待验证** 后再打开客户端。等待可取消，最长 10 分钟。切换订阅或重启 RouteHUD 后台后需重新发起。
4. 在客户端使用 **规则模式**。确认左下角显示 8 个覆写槽位。首次绑定任务会显示「覆写已加载」。Clash for Windows 还需刷新对应在线订阅。
5. 缺少自动绑定入口时，Sparkle 可选择「在 Sparkle 中导入」并勾选当前订阅。支持兼容 JavaScript 覆写的其他客户端可复制[脚本](../mihomo-override/flclash-routelens.js)，在客户端中绑定并重载。已有自定义脚本时请先检查合并方式。

## 4. 用 Chrome 做一次验证

悬停展开胶囊，选择「固定节点」中的一项。已启用分流时选择会立即提交，应用旧连接可能断开。若之前在监控模式预选过节点，请在「实时分流」对应行点「应用」。打开新网页，等待下一次轮询。

| 已生效 | 混合出口 |
| :---: | :---: |
| <img src="./assets/island-expanded-light.png" width="380" alt="已生效的固定节点"/> | <img src="./assets/island-expanded-dark.png" width="380" alt="固定节点和直连同时出现"/> |

示例中，兜底走东京，Chrome 固定到悉尼。**固定 IP** 能探测到地址只说明节点探测成功，**实际出口** 和右上角状态说明应用连接是否命中目标。截图使用模拟连接和文档示例 IP。

| 看到的状态 | 下一步 |
| --- | --- |
| 已下发 / 待验证 | 再发起一次外网请求。即使兜底和固定节点相同，也要等连接命中固定规则。 |
| 已生效 | 固定规则和实际出口均匹配。点「跟随默认」可解除固定，也可改选「固定直连」。 |
| 待启用 / 待应用 | 检查覆写及规则模式，再回面板点「应用」或「重试」。 |
| 未生效 / 混合出口 | 对照实际出口、预期出口和命中规则。确认应用可以中断后，可在面板点该应用的「断开」，再新建连接。 |
| 设置失败 / 读取失败 | 查看胶囊提示，在面板重新检测客户端，检查节点是否仍可选及 8 个槽位是否已用完。 |
| IP 检测失败 | 优先核对实际出口。加密、远程节点或检测服务不可用时，独立探测可能失败。直连显示「直连」。 |

窗口决定显示位置，应用规则按进程匹配。同一个浏览器的两个普通窗口通常共用同一个进程名。要验证两个不同出口，可以分别用 Chrome 和 Edge。

## 5. 修改默认出口，隐藏不需要的胶囊

![待应用的兜底节点与批量检测结果](./assets/dashboard-nodes.png)

- 打开「兜底节点与测速」，点节点卡的「选为兜底」或使用下拉框，再点 **应用兜底**。看顶部「当前」是否更新。图中东京仍生效，新加坡是待应用的选择。
- 「仅测速」看延迟。「全部测速 + 纯净度」会通过支持的节点逐个访问 IPPure，可以中途停止。纯净度按 100 减风险分计算，不能保证某个网站一定可用。
- 在 Word 或画图窗口点 **隐藏此应用**。同进程的其他窗口也会隐藏，重开后仍生效。在「灵动岛设置」点 **恢复显示**。仅隐藏胶囊不会解除分流。

<a id="upgrade"></a>

## 6. 从旧版升级、退出和还原

**升级**　先取消等待中的绑定任务，在系统托盘右键「退出 RouteHUD 灵动岛」。后台和胶囊分别运行。按下方步骤停止旧后台，再将新版解压到独立目录启动。应用设置保存在本机 `%APPDATA%\RouteLens\state.json`，建议先在本机备份。旧覆写缺少新节点选项时，使用「多客户端接入」为原订阅重新绑定。

**停止后台**　在任务管理器「详细信息」中显示「命令行」和 PID。用下方命令查找监听 PID，确认该行是 `node.exe` 且完整命令行指向**旧 RouteHUD 目录中的 `demo\server.mjs`**，只结束这一项。端口归属不明时保留原进程。面板关闭后后台仍会提供本地规则集。

```powershell
Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort 17080 -State Listen |
  Select-Object LocalPort, OwningProcess
```

**恢复原规则**　永久停用前，先在客户端解除覆写，重新加载订阅并确认原规则已恢复，再退出 RouteHUD。

- Sparkle / Party 取消当前订阅的 RouteHUD 覆写。FlClash 解除脚本绑定。
- Verge Rev 退出后，用同目录 `*.routehud-backup-*` 恢复对应原脚本，先核对订阅及备份内容。
- Clash for Windows 删除 `parsers.yaml` 中对应的 RouteHUD 标记块并刷新订阅。

备份可能包含订阅和密钥。反馈问题时只提供版本、按钮操作和脱敏状态，保留本地文件和日志。

<a id="english"></a>

## English guide

[English home](../README.md) · [Agent prompt](./AGENT_DEPLOY.md#english) · [Release assets](https://github.com/Herowhale/RouteHUD/releases/tag/v0.5-preview)

1. **Install.** On Windows 10/11 x64, open an existing mihomo client. Download `RouteHUD-windows-x64-portable.zip` and `SHA256SUMS.txt`. Run the PowerShell checksum commands above in your download folder and compare all 64 hex digits. Stop on mismatch. Extract the full ZIP and double-click `Start-RouteHUD.bat`. Keep all folders together. See [external requests](../README.md#privacy-and-network-access).
2. **Monitor.** Open a fresh page in Chrome. Look for `chrome.exe` under **实时分流** at [the dashboard](http://127.0.0.1:17080/). Select a client under **多客户端接入 → 重新检测** if needed. Enter secrets locally. Use the external controller port, distinct from proxy ports. Sparkle can use its named pipe. Check TUN and process attribution if the app is missing. The optional FlClash controller wizard restarts FlClash.
3. **Enable pinning only if desired.** Strict routing replaces the profile’s domain/IP rules with LAN direct, app pins, direct apps and fallback. Review the [setup screenshot](./assets/dashboard-setup.png). Select **启用应用分流 → 一键添加并绑定**. If prompted, exit the client normally from the tray and leave RouteHUD running. Reopen it after **已绑定，等待验证** and select Rule mode. Look for eight slots. A pending job can be cancelled and expires in ten minutes. Reapply after a backend restart or profile change. Clash for Windows needs a subscription refresh. If unavailable, use compatible manual JavaScript import.
4. **Verify.** Hover over Chrome, choose **固定节点**, then open a fresh page. Existing connections may close. For drafts, click **应用** in the dashboard. **已下发** means submitted. **待验证** needs traffic or rule evidence. **已生效** confirms the observed exit and rule. **未生效** indicates a mismatch. **混合出口** indicates multiple routes. **待应用** means retry after checking the profile. For **设置失败**, check the error and available slots. If safe to interrupt the app, **断开** closes its connections for a fresh check. IP probes can fail independently.
5. **Adjust.** Choose **跟随默认** to unpin or **固定直连** for direct. Under **兜底节点与测速**, select a fallback and click **应用兜底**. **全部测速 + 纯净度** requests latency and IPPure checks. **隐藏此应用** hides every window for that process. Restore it via **灵动岛设置 → 恢复显示**.

<a id="upgrade-en"></a>

### Upgrade and rollback

Cancel any pending setup, exit the old HUD via **退出 RouteHUD 灵动岛**, then use the port lookup above. In Task Manager, confirm the listening PID belongs to `node.exe` running the old installation’s exact `demo\server.mjs` path before ending only that process. Keep a local backup of `%APPDATA%\RouteLens\state.json`. Extract the upgrade separately and launch it. Rebind the profile if its old override lacks node choices.

Before uninstalling, disable the RouteHUD override on the active Sparkle or Party profile, or unbind it in FlClash. For Verge Rev, exit and restore the matching sibling `*.routehud-backup-*` script. For Clash for Windows remove the corresponding marked parser block and refresh the subscription. Reload and verify the original rules before stopping RouteHUD. Keep backups, logs, secrets and subscription addresses private.
