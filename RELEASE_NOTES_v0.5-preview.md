## Windows x64 便携版 / Portable release

下载 **RouteHUD-windows-x64-portable.zip** 和 **SHA256SUMS.txt**，核验 SHA-256 后全部解压。先打开你的 mihomo 客户端，再双击 `启动RouteHUD.bat`。便携包内置 Node.js 22.24.0。GitHub 自动生成的源码压缩包需要另装 Node.js。

[图解新手指南](https://github.com/Herowhale/RouteHUD/blob/v0.5-preview/docs/GETTING_STARTED.md) · [Agent 部署提示词](https://github.com/Herowhale/RouteHUD/blob/v0.5-preview/docs/AGENT_DEPLOY.md) · [客户端支持与隐私说明](https://github.com/Herowhale/RouteHUD/blob/v0.5-preview/README_ZH.md)

### 本次更新

- 胶囊分别显示兜底 IP、固定 IP 与应用实际出口。固定规则和观测出口均匹配才显示「已生效」。修复混合出口时残留旧直连信息的问题。
- 增强 Sparkle 命名管道、CokeCloud 动态端口等本机控制器识别，排除 Cockpit Tools 及其子进程。
- 支持在面板为兼容客户端绑定当前订阅的覆写。写入前备份，可等待正常退出或取消。客户端和配置格式的验证范围见中文首页。
- 选择并应用兜底策略，单独或批量检测延迟和 IPPure 纯净度。支持隐藏指定应用的胶囊，之后可从面板恢复。
- 启动器核对进程和端口归属后更新同目录后台。升级前请先退出旧胶囊并按指南停止旧后台。

**启用前请注意**　监控模式可以单独使用。严格覆写会替换当前订阅的域名和 IP 规则，切换线路可能断开目标应用旧连接。出口探测会请求外部检测服务。仅远程提供器、加密配置或缺少兼容内核时，可能只能测延迟。

## English

Download the portable ZIP and checksum under Assets. Verify the SHA-256, extract everything and run `Start-RouteHUD.bat` with your mihomo client open. The portable package includes Node.js. Exit the old HUD and stop its verified backend before upgrading.

This preview adds separate fallback and pinned IP probes, observed rule verification, client discovery, profile-specific setup, fallback selection, batch latency and IPPure checks, and per-app visibility. The UI is in Chinese. The English guide includes the button labels.

Monitoring works independently. The optional strict override replaces profile domain/IP routing. Applying an app route can interrupt old connections. Probes contact external services and depend on readable local nodes and a compatible core.

[First-run guide and rollback](https://github.com/Herowhale/RouteHUD/blob/v0.5-preview/docs/GETTING_STARTED.md#english) · [Agent prompt](https://github.com/Herowhale/RouteHUD/blob/v0.5-preview/docs/AGENT_DEPLOY.md#english) · [Compatibility and privacy](https://github.com/Herowhale/RouteHUD/blob/v0.5-preview/README.md)
