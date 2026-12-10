mod mihomo;
mod rule_server;
mod state;

use mihomo::{MihomoClient, ProxySummary};
use serde::{Deserialize, Serialize};
use state::{
    load_state, resolve_controller, save_state, sync_slots, FlClashDetection, PersistedState,
    RouteTarget, SLOT_COUNT,
};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;
use tauri::State;
use tokio::sync::RwLock;

const OVERRIDE_SCRIPT: &str = include_str!("../../../mihomo-override/flclash-routelens.js");

pub struct SharedApp {
    pub persisted: Arc<RwLock<PersistedState>>,
    /// Remember recently seen apps during this session even after connections close
    pub seen_apps: Arc<RwLock<BTreeMap<String, String>>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StatusPayload {
    pub connected: bool,
    pub error: Option<String>,
    pub controller_url: String,
    pub controller_source: String,
    pub has_secret: bool,
    pub version: Option<String>,
    pub mode: Option<String>,
    pub tun_enable: Option<bool>,
    pub override_ready: bool,
    pub rl_default_now: Option<String>,
    pub rl_slot_count: usize,
    pub default_mode: String,
    pub nodes: Vec<String>,
    pub groups: Vec<String>,
    pub flclash: FlClashDetection,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppRouteItem {
    pub process_name: String,
    pub process_path: String,
    pub active_connections: usize,
    pub upload_bytes: u64,
    pub download_bytes: u64,
    pub actual_outbounds: Vec<String>,
    pub hit_rules: Vec<String>,
    pub sample_hosts: Vec<String>,
    pub configured_route: RouteTarget,
    pub leak_warning: Option<String>,
}

fn is_lan_ip(ip: &str) -> bool {
    ip.starts_with("127.")
        || ip.starts_with("10.")
        || ip.starts_with("192.168.")
        || ip.starts_with("169.254.")
        || ip == "::1"
        || ip.starts_with("172.")
            && ip
                .split('.')
                .nth(1)
                .and_then(|s| s.parse::<u8>().ok())
                .map(|o| (16..=31).contains(&o))
                .unwrap_or(false)
}

async fn make_client(app: &SharedApp) -> (MihomoClient, String, String, bool, FlClashDetection) {
    let guard = app.persisted.read().await;
    let (resolved, det) = resolve_controller(&guard);
    let has_secret = !resolved.secret.is_empty();
    let client = MihomoClient::new(resolved.base_url.clone(), resolved.secret.clone());
    (client, resolved.base_url, resolved.source, has_secret, det)
}

#[tauri::command]
async fn get_status(app: State<'_, SharedApp>) -> Result<StatusPayload, String> {
    let (client, controller_url, controller_source, has_secret, flclash) =
        make_client(&app).await;
    let default_mode = app.persisted.read().await.default_mode.clone();

    match client.get_version().await {
        Ok(ver) => {
            let cfg = client.get_configs().await.ok();
            let mode = cfg
                .as_ref()
                .and_then(|c| c.get("mode"))
                .and_then(|v| v.as_str())
                .map(String::from)
                .or_else(|| flclash.mode.clone());
            let tun_enable = cfg
                .as_ref()
                .and_then(|c| c.get("tun"))
                .and_then(|t| t.get("enable"))
                .and_then(|v| v.as_bool())
                .or(flclash.tun_enable);

            let proxies: Option<ProxySummary> = client.get_proxies().await.ok();
            let (override_ready, rl_default_now, rl_slot_count, nodes, groups) = match proxies {
                Some(p) => (
                    p.has_rl_default && p.rl_slot_count > 0,
                    p.rl_default_now,
                    p.rl_slot_count,
                    p.nodes,
                    p.groups,
                ),
                None => (false, None, 0, vec![], vec![]),
            };

            Ok(StatusPayload {
                connected: true,
                error: None,
                controller_url,
                controller_source,
                has_secret,
                version: Some(ver.version),
                mode,
                tun_enable,
                override_ready,
                rl_default_now,
                rl_slot_count,
                default_mode,
                nodes,
                groups,
                flclash,
            })
        }
        Err(err) => Ok(StatusPayload {
            connected: false,
            error: Some(err),
            controller_url,
            controller_source,
            has_secret,
            version: None,
            mode: flclash.mode.clone(),
            tun_enable: flclash.tun_enable,
            override_ready: false,
            rl_default_now: None,
            rl_slot_count: 0,
            default_mode,
            nodes: vec![],
            groups: vec![],
            flclash,
        }),
    }
}

#[tauri::command]
async fn get_apps(app: State<'_, SharedApp>) -> Result<Vec<AppRouteItem>, String> {
    let (client, _, _, _, _) = make_client(&app).await;
    let conns_resp = client.get_connections().await?;
    let conns = conns_resp.connections.unwrap_or_default();

    struct Acc {
        process_path: String,
        active_connections: usize,
        upload_bytes: u64,
        download_bytes: u64,
        outbounds: BTreeSet<String>,
        non_lan_outbounds: BTreeSet<String>,
        rules: BTreeSet<String>,
        hosts: BTreeSet<String>,
    }

    let mut map: BTreeMap<String, Acc> = BTreeMap::new();

    for c in conns {
        let proc_name = c
            .metadata
            .process
            .clone()
            .filter(|s| !s.is_empty())
            .or_else(|| {
                c.metadata
                    .process_path
                    .as_deref()
                    .and_then(|p| p.rsplit(['\\', '/']).next())
                    .filter(|s| !s.is_empty())
                    .map(String::from)
            })
            .unwrap_or_else(|| "未知进程".to_string());

        let proc_path = c.metadata.process_path.clone().unwrap_or_default();
        let entry = map.entry(proc_name.clone()).or_insert_with(|| Acc {
            process_path: proc_path.clone(),
            active_connections: 0,
            upload_bytes: 0,
            download_bytes: 0,
            outbounds: BTreeSet::new(),
            non_lan_outbounds: BTreeSet::new(),
            rules: BTreeSet::new(),
            hosts: BTreeSet::new(),
        });
        if entry.process_path.is_empty() && !proc_path.is_empty() {
            entry.process_path = proc_path;
        }

        entry.active_connections += 1;
        entry.upload_bytes += c.upload.unwrap_or(0);
        entry.download_bytes += c.download.unwrap_or(0);

        // chains[0] in mihomo is the final outbound node (e.g. "JP-01" or "DIRECT")
        let outbound = c
            .chains
            .as_ref()
            .and_then(|ch| ch.first())
            .cloned()
            .unwrap_or_else(|| "UNKNOWN".to_string());
        entry.outbounds.insert(outbound.clone());

        let dst_ip = c.metadata.destination_ip.as_deref().unwrap_or("");
        if !is_lan_ip(dst_ip) {
            entry.non_lan_outbounds.insert(outbound);
        }

        if let Some(rule) = c.rule.as_deref().filter(|s| !s.is_empty()) {
            let payload = c.rule_payload.as_deref().unwrap_or("");
            let formatted = if payload.is_empty() {
                rule.to_string()
            } else {
                format!("{rule}({payload})")
            };
            entry.rules.insert(formatted);
        }

        if let Some(host) = c
            .metadata
            .host
            .as_deref()
            .filter(|s| !s.is_empty())
            .or(c.metadata.destination_ip.as_deref().filter(|s| !s.is_empty()))
        {
            if entry.hosts.len() < 6 {
                entry.hosts.insert(host.to_string());
            }
        }
    }

    // Update session seen_apps cache
    {
        let mut seen = app.seen_apps.write().await;
        for (name, acc) in &map {
            if name != "未知进程" {
                seen.entry(name.clone())
                    .or_insert_with(|| acc.process_path.clone());
            }
        }
    }

    let persisted = app.persisted.read().await.clone();
    let seen_snapshot = app.seen_apps.read().await.clone();

    // Ensure all configured apps and recently seen apps also appear in the list
    for key in persisted.app_routes.keys() {
        map.entry(key.clone()).or_insert_with(|| Acc {
            process_path: seen_snapshot.get(key).cloned().unwrap_or_default(),
            active_connections: 0,
            upload_bytes: 0,
            download_bytes: 0,
            outbounds: BTreeSet::new(),
            non_lan_outbounds: BTreeSet::new(),
            rules: BTreeSet::new(),
            hosts: BTreeSet::new(),
        });
    }
    for (name, path) in seen_snapshot {
        map.entry(name).or_insert_with(|| Acc {
            process_path: path,
            active_connections: 0,
            upload_bytes: 0,
            download_bytes: 0,
            outbounds: BTreeSet::new(),
            non_lan_outbounds: BTreeSet::new(),
            rules: BTreeSet::new(),
            hosts: BTreeSet::new(),
        });
    }

    let mut result: Vec<AppRouteItem> = map
        .into_iter()
        .map(|(process_name, acc)| {
            let configured = persisted
                .app_routes
                .get(&process_name)
                .cloned()
                .unwrap_or(RouteTarget::Default);

            // Detect leak / mixed routing on non-LAN traffic
            let leak_warning = if acc.non_lan_outbounds.len() > 1 {
                Some(format!(
                    "混合走向：同时走了 {}",
                    acc.non_lan_outbounds
                        .iter()
                        .cloned()
                        .collect::<Vec<_>>()
                        .join(" / ")
                ))
            } else if let Some(only) = acc.non_lan_outbounds.iter().next() {
                match &configured {
                    RouteTarget::Direct if only != "DIRECT" => {
                        Some(format!("预期直连，实际走了 {only}"))
                    }
                    RouteTarget::Node { name } if only != name => {
                        Some(format!("预期 {name}，实际走了 {only}"))
                    }
                    RouteTarget::Default
                        if persisted.default_mode == "proxy" && only == "DIRECT" =>
                    {
                        Some("默认走代理，但有非局域网流量走了直连".to_string())
                    }
                    _ => None,
                }
            } else {
                None
            };

            AppRouteItem {
                process_name,
                process_path: acc.process_path,
                active_connections: acc.active_connections,
                upload_bytes: acc.upload_bytes,
                download_bytes: acc.download_bytes,
                actual_outbounds: acc.outbounds.into_iter().collect(),
                hit_rules: acc.rules.into_iter().collect(),
                sample_hosts: acc.hosts.into_iter().collect(),
                configured_route: configured,
                leak_warning,
            }
        })
        .collect();

    // Sort: bound apps first, then active connections descending, then name
    result.sort_by(|a, b| {
        let a_bound = !matches!(a.configured_route, RouteTarget::Default);
        let b_bound = !matches!(b.configured_route, RouteTarget::Default);
        b_bound
            .cmp(&a_bound)
            .then(b.active_connections.cmp(&a.active_connections))
            .then(a.process_name.to_lowercase().cmp(&b.process_name.to_lowercase()))
    });

    Ok(result)
}

#[tauri::command]
async fn set_app_route(
    app: State<'_, SharedApp>,
    process_name: String,
    target: RouteTarget,
    close_existing: bool,
) -> Result<String, String> {
    let slots_snapshot: BTreeMap<String, String>;
    {
        let mut guard = app.persisted.write().await;
        match &target {
            RouteTarget::Default => {
                guard.app_routes.remove(&process_name);
            }
            _ => {
                guard.app_routes.insert(process_name.clone(), target.clone());
            }
        }
        sync_slots(&mut guard)?;
        save_state(&guard)?;
        slots_snapshot = guard.slots.clone();
    }

    let (client, _, _, _, _) = make_client(&app).await;
    let mut notes: Vec<String> = Vec::new();

    // Try syncing with mihomo (non-fatal if override script isn't loaded yet, so state is still saved)
    if let Ok(proxies) = client.get_proxies().await {
        if proxies.has_rl_default && proxies.rl_slot_count > 0 {
            // Update slot proxy selections
            for (slot_key, node_name) in &slots_snapshot {
                let group = format!("RL-Slot-{slot_key}");
                if let Err(e) = client.select_proxy(&group, node_name).await {
                    notes.push(format!("槽位 {group} 选节点失败: {e}"));
                }
            }
            // Refresh rl-direct and all rl-slot-1..N rule providers
            if let Err(e) = client.refresh_rule_provider("rl-direct").await {
                notes.push(format!("刷新 rl-direct 失败: {e}"));
            }
            for i in 1..=SLOT_COUNT.min(proxies.rl_slot_count) {
                let pname = format!("rl-slot-{i}");
                if let Err(e) = client.refresh_rule_provider(&pname).await {
                    notes.push(format!("刷新 {pname} 失败: {e}"));
                }
            }

            if close_existing {
                if let Ok(conns) = client.get_connections().await {
                    let mut closed = 0usize;
                    for c in conns.connections.unwrap_or_default() {
                        let matches_proc = c
                            .metadata
                            .process
                            .as_deref()
                            .map(|p| p.eq_ignore_ascii_case(&process_name))
                            .unwrap_or(false)
                            || c.metadata
                                .process_path
                                .as_deref()
                                .map(|p| p.eq_ignore_ascii_case(&process_name))
                                .unwrap_or(false);
                        if matches_proc && client.close_connection(&c.id).await.is_ok() {
                            closed += 1;
                        }
                    }
                    if closed > 0 {
                        notes.push(format!("已断开 {closed} 条旧连接"));
                    }
                }
            }
        } else {
            notes.push("已保存配置；请在 FlClash 启用 RouteLens 覆写脚本后生效".to_string());
        }
    } else {
        notes.push("已保存配置；当前未连接 FlClash 外部控制器".to_string());
    }

    if notes.is_empty() {
        Ok("已更新并热刷新规则".to_string())
    } else {
        Ok(notes.join("；"))
    }
}

#[tauri::command]
async fn set_default_mode(app: State<'_, SharedApp>, mode: String) -> Result<String, String> {
    if mode != "proxy" && mode != "direct" {
        return Err("mode 必须是 proxy 或 direct".to_string());
    }
    {
        let mut guard = app.persisted.write().await;
        guard.default_mode = mode.clone();
        save_state(&guard)?;
    }

    let (client, _, _, _, _) = make_client(&app).await;
    let proxies = client.get_proxies().await?;
    if !proxies.has_rl_default {
        return Err("未检测到 RL-Default 分组，请先在 FlClash 启用 RouteLens 覆写脚本".to_string());
    }

    let target = if mode == "direct" {
        "DIRECT".to_string()
    } else {
        proxies
            .rl_default_proxy_group
            .or_else(|| proxies.groups.first().cloned())
            .ok_or_else(|| "未找到可用的代理组".to_string())?
    };

    client.select_proxy("RL-Default", &target).await?;
    Ok(format!("默认兜底已切换为：{target}"))
}

#[tauri::command]
async fn set_mihomo_mode(app: State<'_, SharedApp>, mode: String) -> Result<(), String> {
    let (client, _, _, _, _) = make_client(&app).await;
    client.patch_mode(&mode).await
}

#[tauri::command]
async fn close_app_connections(
    app: State<'_, SharedApp>,
    process_name: String,
) -> Result<usize, String> {
    let (client, _, _, _, _) = make_client(&app).await;
    let conns = client.get_connections().await?;
    let mut closed = 0usize;
    for c in conns.connections.unwrap_or_default() {
        let matches_proc = c
            .metadata
            .process
            .as_deref()
            .map(|p| p.eq_ignore_ascii_case(&process_name))
            .unwrap_or(false);
        if matches_proc && client.close_connection(&c.id).await.is_ok() {
            closed += 1;
        }
    }
    Ok(closed)
}

#[tauri::command]
async fn save_controller_config(
    app: State<'_, SharedApp>,
    controller_url: String,
    secret: String,
) -> Result<(), String> {
    let mut guard = app.persisted.write().await;
    guard.controller_url = if controller_url.trim().is_empty() {
        None
    } else {
        Some(controller_url.trim().to_string())
    };
    guard.secret = if secret.is_empty() {
        None
    } else {
        Some(secret)
    };
    save_state(&guard)
}

#[tauri::command]
fn get_override_script() -> String {
    OVERRIDE_SCRIPT.to_string()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let initial = load_state();
    let persisted = Arc::new(RwLock::new(initial));
    let seen_apps = Arc::new(RwLock::new(BTreeMap::new()));

    let server_state = persisted.clone();

    tauri::Builder::default()
        .manage(SharedApp {
            persisted,
            seen_apps,
        })
        .setup(move |_app| {
            tauri::async_runtime::spawn(async move {
                rule_server::start_rule_server(server_state).await;
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_status,
            get_apps,
            set_app_route,
            set_default_mode,
            set_mihomo_mode,
            close_app_connections,
            save_controller_config,
            get_override_script,
        ])
        .run(tauri::generate_context!())
        .expect("error while running RouteLens");
}
