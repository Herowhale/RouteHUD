import { useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  AlertTriangle,
  Check,
  Copy,
  Plus,
  RefreshCw,
  Settings,
  ShieldAlert,
  Unplug,
  X,
} from "lucide-react";

type RouteTarget =
  | { kind: "default" }
  | { kind: "direct" }
  | { kind: "node"; name: string };

interface FlClashDetection {
  found: boolean;
  config_path: string | null;
  external_controller: string | null;
  has_secret: boolean;
  mode: string | null;
  tun_enable: boolean | null;
  mixed_port: number | null;
}

interface StatusPayload {
  connected: boolean;
  error: string | null;
  controller_url: string;
  controller_source: string;
  has_secret: boolean;
  version: string | null;
  mode: string | null;
  tun_enable: boolean | null;
  override_ready: boolean;
  rl_default_now: string | null;
  rl_slot_count: number;
  default_mode: string;
  nodes: string[];
  groups: string[];
  flclash: FlClashDetection;
}

interface AppRouteItem {
  process_name: string;
  process_path: string;
  active_connections: number;
  upload_bytes: number;
  download_bytes: number;
  actual_outbounds: string[];
  hit_rules: string[];
  sample_hosts: string[];
  configured_route: RouteTarget;
  leak_warning: string | null;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function routeToValue(route: RouteTarget): string {
  if (route.kind === "default") return "default";
  if (route.kind === "direct") return "direct";
  return `node:${route.name}`;
}

function valueToRoute(val: string): RouteTarget {
  if (val === "default") return { kind: "default" };
  if (val === "direct") return { kind: "direct" };
  if (val.startsWith("node:")) return { kind: "node", name: val.slice(5) };
  return { kind: "default" };
}

export default function App() {
  const [status, setStatus] = useState<StatusPayload | null>(null);
  const [apps, setApps] = useState<AppRouteItem[]>([]);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"all" | "bound" | "leak">("all");
  const [manualApp, setManualApp] = useState("");
  const [showSetup, setShowSetup] = useState(false);
  const [overrideScript, setOverrideScript] = useState("");
  const [copied, setCopied] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // Manual controller override fields
  const [ctrlUrl, setCtrlUrl] = useState("");
  const [ctrlSecret, setCtrlSecret] = useState("");

  const notify = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3500);
  }, []);

  const refreshAll = useCallback(async () => {
    try {
      const s = await invoke<StatusPayload>("get_status");
      setStatus(s);
      if (s.connected) {
        const list = await invoke<AppRouteItem[]>("get_apps");
        setApps(list);
      }
    } catch (e) {
      notify(`刷新失败: ${String(e)}`);
    }
  }, [notify]);

  useEffect(() => {
    refreshAll();
    const timer = setInterval(refreshAll, 2000);
    return () => clearInterval(timer);
  }, [refreshAll]);

  useEffect(() => {
    if (showSetup && !overrideScript) {
      invoke<string>("get_override_script").then(setOverrideScript).catch(() => {});
    }
  }, [showSetup, overrideScript]);

  const handleRouteChange = async (processName: string, val: string) => {
    try {
      const msg = await invoke<string>("set_app_route", {
        processName,
        target: valueToRoute(val),
        closeExisting: true,
      });
      notify(`${processName}: ${msg}`);
      await refreshAll();
    } catch (e) {
      notify(`设置失败: ${String(e)}`);
    }
  };

  const handleDefaultMode = async (mode: "proxy" | "direct") => {
    try {
      const msg = await invoke<string>("set_default_mode", { mode });
      notify(msg);
      await refreshAll();
    } catch (e) {
      notify(`切换失败: ${String(e)}`);
    }
  };

  const handleSwitchToRuleMode = async () => {
    try {
      await invoke("set_mihomo_mode", { mode: "rule" });
      notify("已将 FlClash 切换为「规则模式」");
      await refreshAll();
    } catch (e) {
      notify(`切换模式失败: ${String(e)}`);
    }
  };

  const handleCloseConns = async (processName: string) => {
    try {
      const count = await invoke<number>("close_app_connections", { processName });
      notify(`已断开 ${processName} 的 ${count} 条连接`);
      await refreshAll();
    } catch (e) {
      notify(`断开失败: ${String(e)}`);
    }
  };

  const handleAddManualApp = async () => {
    const name = manualApp.trim();
    if (!name) return;
    await handleRouteChange(name, "direct");
    setManualApp("");
  };

  const handleCopyScript = async () => {
    try {
      await navigator.clipboard.writeText(overrideScript);
      setCopied(true);
      notify("覆写脚本已复制到剪贴板");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      notify("复制失败，请手动全选复制");
    }
  };

  const handleSaveController = async () => {
    try {
      await invoke("save_controller_config", {
        controllerUrl: ctrlUrl,
        secret: ctrlSecret,
      });
      notify("控制器配置已保存，正在重连…");
      await refreshAll();
    } catch (e) {
      notify(`保存失败: ${String(e)}`);
    }
  };

  const filteredApps = useMemo(() => {
    const q = search.trim().toLowerCase();
    return apps.filter((item) => {
      if (filter === "bound" && item.configured_route.kind === "default") return false;
      if (filter === "leak" && !item.leak_warning) return false;
      if (!q) return true;
      return (
        item.process_name.toLowerCase().includes(q) ||
        item.process_path.toLowerCase().includes(q) ||
        item.sample_hosts.some((h) => h.toLowerCase().includes(q))
      );
    });
  }, [apps, search, filter]);

  const leakCount = useMemo(() => apps.filter((a) => a.leak_warning).length, [apps]);
  const boundCount = useMemo(
    () => apps.filter((a) => a.configured_route.kind !== "default").length,
    [apps]
  );

  const activeDefaultMode =
    status?.rl_default_now === "DIRECT"
      ? "direct"
      : status?.rl_default_now
      ? "proxy"
      : status?.default_mode ?? "proxy";

  return (
    <div className="app">
      {/* Top Status Bar */}
      <header className="topbar">
        <div className="brand">
          <div>
            <div className="brand-title">RouteLens</div>
            <div className="brand-sub">可视化应用分流面板 · FlClash / mihomo</div>
          </div>
        </div>

        <div className="status-pills">
          {status?.connected ? (
            <span className="pill ok" title={status.controller_url}>
              <span className="dot" />
              已连接 {status.version ? `(${status.version})` : ""}
            </span>
          ) : (
            <button className="pill err" onClick={() => setShowSetup(true)}>
              <span className="dot" />
              未连接控制器 · 点击配置
            </button>
          )}

          {status?.mode && (
            <button
              className={`pill ${status.mode === "rule" ? "ok" : "warn"}`}
              onClick={status.mode !== "rule" && status.connected ? handleSwitchToRuleMode : undefined}
              title={status.mode !== "rule" ? "点击一键切到规则模式" : "当前为规则模式"}
            >
              模式: {status.mode === "rule" ? "规则" : status.mode === "global" ? "全局（点此切规则）" : status.mode}
            </button>
          )}

          <span className={`pill ${status?.tun_enable ? "ok" : "warn"}`}>
            TUN: {status?.tun_enable ? "已开启" : "未开启"}
          </span>

          <button
            className={`pill ${status?.override_ready ? "ok" : "warn"}`}
            onClick={() => setShowSetup(true)}
          >
            覆写: {status?.override_ready ? `就绪 (${status.rl_slot_count} 槽位)` : "未启用 · 点此获取"}
          </button>

          <button className="btn sm" onClick={refreshAll} title="立即刷新">
            <RefreshCw size={13} />
          </button>
          <button className="btn sm" onClick={() => setShowSetup(true)} title="连接与覆写设置">
            <Settings size={13} />
          </button>
        </div>
      </header>

      {/* Banners when setup incomplete */}
      {status && !status.connected && (
        <div className="banner error">
          <div>
            <div className="banner-text">
              尚未连接到 FlClash 外部控制器（当前尝试：{status.controller_url}）
            </div>
            <div className="banner-sub">
              {status.flclash.found && !status.flclash.external_controller
                ? "检测到本机 FlClash 的 external-controller 为空。请在 FlClash「工具 → 进阶配置/基础设置」里开启外部控制器（127.0.0.1:9090），无需重启电脑。"
                : status.error || "请检查 FlClash 是否运行以及外部控制器端口/密钥。"}
            </div>
          </div>
          <button className="btn primary" onClick={() => setShowSetup(true)}>
            查看开启步骤
          </button>
        </div>
      )}

      {status?.connected && !status.override_ready && (
        <div className="banner">
          <div>
            <div className="banner-text">
              已连上 FlClash！现在可以实时监控每个应用的走向；要启用「下拉切换线路」，还差一步启用覆写脚本。
            </div>
            <div className="banner-sub">
              本地规则服务已在 127.0.0.1:17080 运行，把 RouteLens 覆写脚本粘贴进 FlClash 即可热更新分流。
            </div>
          </div>
          <button className="btn primary" onClick={() => setShowSetup(true)}>
            一键复制覆写脚本
          </button>
        </div>
      )}

      {/* Global Mode Toggle + Filters */}
      <section className="controls">
        <div className="segmented" title="切换所有未单独绑定应用的默认走向">
          <button
            className={activeDefaultMode === "proxy" ? "active" : ""}
            onClick={() => handleDefaultMode("proxy")}
          >
            默认走代理（少数直连）
          </button>
          <button
            className={activeDefaultMode === "direct" ? "active" : ""}
            onClick={() => handleDefaultMode("direct")}
          >
            默认直连（少数走代理）
          </button>
        </div>

        <div className="toolbar-right">
          <div className="segmented">
            <button className={filter === "all" ? "active" : ""} onClick={() => setFilter("all")}>
              全部 ({apps.length})
            </button>
            <button className={filter === "bound" ? "active" : ""} onClick={() => setFilter("bound")}>
              已绑定 ({boundCount})
            </button>
            <button className={filter === "leak" ? "active" : ""} onClick={() => setFilter("leak")}>
              异常 ({leakCount})
            </button>
          </div>

          <input
            className="input"
            placeholder="搜索进程名 / 路径 / 域名…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ width: 200 }}
          />

          <div className="form-row">
            <input
              className="input"
              placeholder="手动添加如 bilibili.exe"
              value={manualApp}
              onChange={(e) => setManualApp(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleAddManualApp()}
              style={{ width: 165 }}
            />
            <button className="btn" onClick={handleAddManualApp} title="添加并设为直连">
              <Plus size={13} />
              添加
            </button>
          </div>
        </div>
      </section>

      {/* Main App Table */}
      <main className="main">
        {filteredApps.length === 0 ? (
          <div className="empty">
            {status?.connected
              ? "当前没有匹配的活跃应用连接。打开任意软件或网页后会自动出现在这里。"
              : "连接 FlClash 外部控制器后，所有正在联网的应用会自动列在这里。"}
          </div>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th style={{ width: "26%" }}>应用 / 进程</th>
                <th style={{ width: "24%" }}>实际走向（实时）</th>
                <th style={{ width: "16%" }}>连接 / 流量</th>
                <th style={{ width: "24%" }}>路由策略</th>
                <th style={{ width: "10%" }}>操作</th>
              </tr>
            </thead>
            <tbody>
              {filteredApps.map((item) => (
                <tr key={item.process_name}>
                  <td>
                    <div className="app-name">
                      <span>{item.process_name}</span>
                      {item.leak_warning && (
                        <span title={item.leak_warning} style={{ color: "var(--red)", display: "inline-flex" }}>
                          <ShieldAlert size={14} />
                        </span>
                      )}
                    </div>
                    {item.process_path && (
                      <div className="app-path" title={item.process_path}>
                        {item.process_path}
                      </div>
                    )}
                    {item.sample_hosts.length > 0 && (
                      <div className="hosts" title={item.sample_hosts.join(", ")}>
                        {item.sample_hosts.slice(0, 3).join(" · ")}
                      </div>
                    )}
                  </td>

                  <td>
                    <div className="badges">
                      {item.actual_outbounds.length === 0 ? (
                        <span className="badge" style={{ color: "var(--muted)" }}>
                          无活跃连接
                        </span>
                      ) : (
                        item.actual_outbounds.map((ob) => (
                          <span
                            key={ob}
                            className={`badge ${ob === "DIRECT" ? "direct" : "proxy"}`}
                          >
                            {ob}
                          </span>
                        ))
                      )}
                      {item.leak_warning && (
                        <span className="badge leak" title={item.leak_warning}>
                          <AlertTriangle size={11} style={{ marginRight: 3 }} />
                          {item.leak_warning}
                        </span>
                      )}
                    </div>
                    {item.hit_rules.length > 0 && (
                      <div className="hosts" style={{ marginTop: 3 }} title={item.hit_rules.join(", ")}>
                        规则: {item.hit_rules.slice(0, 2).join(", ")}
                      </div>
                    )}
                  </td>

                  <td>
                    <div>{item.active_connections} 条连接</div>
                    <div className="app-path">
                      ↑ {formatBytes(item.upload_bytes)} · ↓ {formatBytes(item.download_bytes)}
                    </div>
                  </td>

                  <td>
                    <select
                      className="select"
                      value={routeToValue(item.configured_route)}
                      onChange={(e) => handleRouteChange(item.process_name, e.target.value)}
                    >
                      <option value="default">
                        跟随默认（{activeDefaultMode === "direct" ? "直连" : "代理"}）
                      </option>
                      <option value="direct">固定直连 (DIRECT)</option>
                      {status && status.nodes.length > 0 && (
                        <optgroup label="固定走某个节点">
                          {status.nodes.map((node) => (
                            <option key={node} value={`node:${node}`}>
                              节点: {node}
                            </option>
                          ))}
                        </optgroup>
                      )}
                    </select>
                  </td>

                  <td>
                    <button
                      className="btn sm"
                      onClick={() => handleCloseConns(item.process_name)}
                      disabled={item.active_connections === 0}
                      title="断开该应用现有连接，让新线路立刻生效"
                    >
                      <Unplug size={12} />
                      断开
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </main>

      {/* Setup / Settings Modal */}
      {showSetup && (
        <div className="modal-backdrop" onClick={() => setShowSetup(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <strong>FlClash 连接与覆写向导</strong>
              <button className="btn sm" onClick={() => setShowSetup(false)}>
                <X size={14} />
              </button>
            </div>
            <div className="modal-body">
              <div className="step-box">
                <div className="step-title">第 1 步：在 FlClash 里开启外部控制器</div>
                <div className="banner-sub">
                  打开 FlClash → <strong>工具 → 进阶配置 / 基础配置</strong> → 找到「外部控制器 (External Controller)」，填入{" "}
                  <code>127.0.0.1:9090</code> 并保存。RouteLens 会自动从 FlClash 配置读取密钥。
                </div>
                <div className="form-row" style={{ marginTop: 10 }}>
                  <input
                    className="input"
                    placeholder={`自定义地址（默认自动检测: ${status?.controller_url ?? "127.0.0.1:9090"}）`}
                    value={ctrlUrl}
                    onChange={(e) => setCtrlUrl(e.target.value)}
                    style={{ flex: 1 }}
                  />
                  <input
                    className="input"
                    type="password"
                    placeholder="密钥（留空自动读 FlClash）"
                    value={ctrlSecret}
                    onChange={(e) => setCtrlSecret(e.target.value)}
                    style={{ width: 190 }}
                  />
                  <button className="btn primary" onClick={handleSaveController}>
                    保存并重连
                  </button>
                </div>
              </div>

              <div className="step-box">
                <div
                  className="step-title"
                  style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}
                >
                  <span>第 2 步：在 FlClash 里启用 RouteLens 覆写脚本（一次性）</span>
                  <button className="btn primary sm" onClick={handleCopyScript}>
                    {copied ? <Check size={13} /> : <Copy size={13} />}
                    {copied ? "已复制" : "复制脚本"}
                  </button>
                </div>
                <div className="banner-sub" style={{ marginBottom: 8 }}>
                  FlClash → <strong>工具 → 脚本</strong> → 新建脚本并粘贴下面内容；再到你的订阅配置里启用该脚本，把模式切到「规则」，TUN 保持开启。之后所有应用分流都在本面板点选，无需再改脚本。
                </div>
                <pre className="code-block">{overrideScript || "加载中…"}</pre>
              </div>
            </div>
          </div>
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
