<div align="center">

# RouteHUD

**RouteHUD 是一款配合 mihomo（Clash Meta）使用的 Windows 按应用分流工具。给不同软件指定代理节点，在窗口标题栏查看实际出口和直连状态。**

[English](./README.md) · **简体中文** · [更新记录](./CHANGELOG.md) · [MIT](./LICENSE)

**[下载 Windows x64 便携版](https://github.com/Herowhale/RouteHUD/releases/download/v0.5-preview/RouteHUD-windows-x64-portable.zip)**　·　[图解新手指南](./docs/GETTING_STARTED.md)　·　[复制 Agent 部署提示词](./docs/AGENT_DEPLOY.md)

Windows 10 / 11 x64　·　[v0.5-preview 预发布版](https://github.com/Herowhale/RouteHUD/releases/tag/v0.5-preview)　·　内含 Node.js 运行时

</div>

例如，Chrome 固定走悉尼，Edge 固定走多伦多，Steam 直连，其余应用走东京。把鼠标移到 Chrome 标题栏，就能看到固定节点是否生效，哪些连接还走了其他出口。

| 固定规则已命中 | 同时观测到两个出口 |
| :---: | :---: |
| <img src="./docs/assets/island-expanded-light.png" width="400" alt="Chrome 已命中悉尼固定规则，兜底和固定 IP 各自显示"/> | <img src="./docs/assets/island-expanded-dark.png" width="400" alt="Chrome 同时使用悉尼与直连，胶囊显示混合出口"/> |

截图取自实际界面，使用示例节点、测试地址和模拟连接。**兜底 IP** 与 **固定 IP** 来自独立节点探测，点击可复制。**实际出口** 来自 mihomo 观测到的应用外网连接。多出口节点可能为不同请求分配不同 IP。

## 第一次使用

1. 先打开已有的 mihomo / Clash Meta 客户端，确认能正常访问网络。RouteHUD 使用你已有的节点。
2. [下载便携包和校验文件](https://github.com/Herowhale/RouteHUD/releases/tag/v0.5-preview)，完整解压，双击 `启动RouteHUD.bat`。面板在 [127.0.0.1:17080](http://127.0.0.1:17080/) 打开。
3. 在「实时分流」查看应用连接。多个控制器同时运行时，到「多客户端接入」选择目标。需要密钥时，在本机面板填写。
4. **只看连接，到这里就可以了。** 如果要固定应用，先阅读下方的规则变化，再点「启用应用分流」→「一键添加并绑定」。按提示从托盘正常退出客户端，保留 RouteHUD 运行。看到「已绑定，等待验证」后重新打开客户端，切换到规则模式。
5. 展开 Chrome 胶囊，选择固定节点，再打开一个新网页。显示「已生效」代表固定规则和实际出口均已匹配。要解除固定，点「跟随默认」。

> [!IMPORTANT]
> 启用严格覆写会替换当前订阅的域名和 IP 分流规则。优先级依次为局域网直连、固定节点、固定直连、`RL-Default` 兜底。换线路可能断开该应用的旧连接。切换订阅后请检查绑定。升级前请先从托盘退出旧胶囊，详见[更新与还原](./docs/GETTING_STARTED.md#upgrade)。

![实时应用分流面板，展示两个固定节点、直连和跟随默认](./docs/assets/dashboard-routes.png)

## 常见分流问题

### Windows 上怎么让 Chrome 和 Edge 分别走不同的代理节点？

在 mihomo 客户端启用 RouteHUD 覆写后，打开「实时分流」，分别给 `chrome.exe` 和 `msedge.exe` 选择固定节点。两个浏览器各打开一个新网页，看胶囊是否显示「已生效」。同一个 Chrome 的多个窗口通常共用一条进程规则。

### 怎么看 Steam 下载游戏有没有走代理？怎么让它直连？

开始下载后，在「实时分流」搜索 `steam.exe`，找到下载流量正在增长的那一行。实际走向显示 `DIRECT`，表示这条连接走直连。想让这个进程以后也直连，可以在启用应用分流后选择「固定直连」。

### Clash 固定节点后，怎么看出口 IP 和分流规则是否生效？

把鼠标移到应用标题栏。「固定 IP」是通过指定节点探测到的地址，「实际出口」是客户端观测到的应用线路。若显示「混合出口」，打开面板对照该应用正在使用的线路和命中规则。

## v0.5-preview 有哪些变化

- **客户端自动发现**。优先检查本地控制器及进程归属，识别 Sparkle 命名管道和 CokeCloud 动态端口，排除 Cockpit Tools 及其子进程。
- **覆写安装**。支持的客户端可在面板绑定当前订阅。写入前备份，运行中等待正常退出，等待期间可以取消。已有自定义脚本时请按提示处理。
- **设置结果可见**。区分「已下发」「待验证」「已生效」「待应用」「设置失败」及路由偏差。监控模式可以预选，启用后到面板点「应用」。
- **兜底与测速**。从生效的 `MATCH` 策略中选择节点或策略组，再点「应用兜底」。可单测或批量测延迟与 IPPure 纯净度。使用客户端原有策略组时，其他引用该组的规则也会受影响。
- **按应用隐藏**。在胶囊点「隐藏此应用」，同进程的所有窗口都会隐藏。在「灵动岛设置」可恢复显示，或直接隐藏画图、Word。原分流规则继续生效。

![选择新加坡作为待应用的兜底，并查看每个节点的延迟和纯净度](./docs/assets/dashboard-nodes.png)

## 窗口与应用

胶囊可沿窗口标题栏左右拖动，点击「居中」复位。支持「全部窗口」或「仅当前窗」。分流按进程名或进程路径匹配，同一个 `chrome.exe` 的多个窗口通常共享规则。最多同时固定 **8 个不同节点**，多个应用可共用同一槽位。

| 显示模式 | 磨砂白 | 暗夜黑 |
| --- | :---: | :---: |
| 常驻显示 | <img src="./docs/assets/capsule-always-light.png" width="215" alt="常驻白色胶囊"/> | <img src="./docs/assets/capsule-always-dark.png" width="215" alt="常驻深色胶囊"/> |
| 悬停淡入（默认） | <img src="./docs/assets/capsule-fade-light.png" width="215" alt="淡入白色胶囊"/> | <img src="./docs/assets/capsule-fade-dark.png" width="215" alt="淡入深色胶囊"/> |
| 顶边半隐藏 | <img src="./docs/assets/capsule-peek-light.png" width="125" alt="浅色细条"/> | <img src="./docs/assets/capsule-peek-dark.png" width="125" alt="深色细条"/> |

## 客户端支持范围

| 客户端 | 已验证的范围与条件 |
| --- | --- |
| Sparkle | 已在 mihomo v1.19.30 实测命名管道连接、固定规则命中、兜底与固定 IP 探测。支持面板绑定或手动导入。 |
| FlClash | 0.9.5 / mihomo v1.19.34 已实测分流。支持本地脚本绑定。单独的控制器向导会重启 FlClash。 |
| CokeCloud | 已验证自动识别动态控制端口。覆写能力取决于客户端，面板没有自动绑定入口时需手动接入。 |
| Clash Verge Rev | 在配置副本验证了当前订阅独立扩展脚本的绑定。共享或自定义脚本需手动检查。 |
| Mihomo Party / Clash Party | 用模拟配置验证标准目录布局的覆写绑定。 |
| Clash for Windows | 实验支持在线订阅预处理，需兼容内核并刷新订阅。 |
| 其他 mihomo 客户端 | 可手填本机外部控制器。按应用分流还需支持兼容的覆写与进程识别。 |

支持节点提供器的槽位选择。加密订阅、仅远程提供器或缺少可用检测内核时，可能只能测速。建议开启 TUN 以便客户端获取进程归属。不同客户端共用本地应用策略，切换后请核对节点名和规则命中。

## 隐私与网络请求

- 本地服务监听 `127.0.0.1:17080`。控制器使用回环 HTTP 或已核对归属的 Sparkle 命名管道。面板绑定操作校验来源与临时令牌。
- 面板会访问 `https://my.ippure.com/v1/info`，失败时可经已核对的代理端口回退到 `http://ip-api.com/json`。面板默认探测受系统路由影响。胶囊会通过独立临时内核对支持的兜底和前台固定节点分别访问 IPPure，成功缓存 5 分钟，失败后约 1 分钟重试。
- 测延迟会访问 `http://www.gstatic.com/generate_204`。「全部测速 + 纯净度」还会通过每个支持的节点请求 IPPure。检测服务能看到相应出口 IP。
- `%APPDATA%\RouteLens\state.json` 可能包含手填密钥和应用策略。请将状态、配置、备份和日志留在本机。提交 Issue 前遮挡真实 IP、节点名、订阅、进程路径和访问域名。

## 从源码启动

Windows PowerShell 和 Node.js 22（建议使用便携包同版本 22.24.0，含 `node:sqlite`）。运行预览版无需安装 npm 依赖。

```powershell
git clone https://github.com/Herowhale/RouteHUD.git
cd RouteHUD
node demo/launcher.mjs --panel
```

`demo/` 是当前发布的 Node.js + WPF 应用。`mihomo-override/` 包含[严格覆写脚本](./mihomo-override/flclash-routelens.js)。`desktop/` 是实验性 Tauri 骨架。运行 `node --test "demo/*.test.mjs"` 执行测试，运行 `.\scripts\build-portable.ps1` 构建便携包。构建脚本核验 Node.js 压缩包的 SHA-256。

[查看新手指南与常见问题](./docs/GETTING_STARTED.md) · [提交问题](https://github.com/Herowhale/RouteHUD/issues) · [MIT 开源协议](./LICENSE)

## 致谢

感谢 [LINUX DO](https://linux.do) 社区的佬友们，欢迎来帖子里交流反馈。
