use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::PathBuf;

pub const SLOT_COUNT: usize = 8;
pub const RULE_SERVER_PORT: u16 = 17080;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum RouteTarget {
    Default,
    Direct,
    Node { name: String },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PersistedState {
    pub controller_url: Option<String>,
    pub secret: Option<String>,
    /// "proxy" or "direct"
    pub default_mode: String,
    /// key: process name (e.g. "bilibili.exe") or full path
    pub app_routes: BTreeMap<String, RouteTarget>,
    /// slot index ("1".."8") -> node name
    pub slots: BTreeMap<String, String>,
}

impl Default for PersistedState {
    fn default() -> Self {
        Self {
            controller_url: None,
            secret: None,
            default_mode: "proxy".to_string(),
            app_routes: BTreeMap::new(),
            slots: BTreeMap::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FlClashDetection {
    pub found: bool,
    pub config_path: Option<String>,
    pub external_controller: Option<String>,
    pub has_secret: bool,
    pub mode: Option<String>,
    pub tun_enable: Option<bool>,
    pub mixed_port: Option<u16>,
}

#[derive(Debug, Clone)]
pub struct ResolvedController {
    pub base_url: String,
    pub secret: String,
    pub source: String, // "manual" | "flclash" | "fallback"
}

pub fn state_file_path() -> PathBuf {
    let base = std::env::var("APPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from("."));
    base.join("RouteLens").join("state.json")
}

pub fn load_state() -> PersistedState {
    let path = state_file_path();
    if let Ok(content) = fs::read_to_string(&path) {
        if let Ok(parsed) = serde_json::from_str::<PersistedState>(&content) {
            return parsed;
        }
    }
    PersistedState::default()
}

pub fn save_state(state: &PersistedState) -> Result<(), String> {
    let path = state_file_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("create dir failed: {e}"))?;
    }
    let json = serde_json::to_string_pretty(state).map_err(|e| format!("serialize failed: {e}"))?;
    fs::write(&path, json).map_err(|e| format!("write state failed: {e}"))
}

fn flclash_config_path() -> Option<PathBuf> {
    let appdata = std::env::var("APPDATA").ok()?;
    let p = PathBuf::from(appdata).join("com.follow").join("clash").join("config.yaml");
    if p.exists() {
        Some(p)
    } else {
        None
    }
}

pub fn detect_flclash() -> (FlClashDetection, Option<String>) {
    let Some(path) = flclash_config_path() else {
        return (
            FlClashDetection {
                found: false,
                config_path: None,
                external_controller: None,
                has_secret: false,
                mode: None,
                tun_enable: None,
                mixed_port: None,
            },
            None,
        );
    };

    let Ok(raw) = fs::read_to_string(&path) else {
        return (
            FlClashDetection {
                found: true,
                config_path: Some(path.to_string_lossy().to_string()),
                external_controller: None,
                has_secret: false,
                mode: None,
                tun_enable: None,
                mixed_port: None,
            },
            None,
        );
    };

    let mut external_controller: Option<String> = None;
    let mut secret: Option<String> = None;
    let mut mode: Option<String> = None;
    let mut tun_enable: Option<bool> = None;
    let mut mixed_port: Option<u16> = None;

    // Lightweight line scan so we don't choke on huge 500KB proxy lists in config.yaml
    let mut in_tun = false;
    for line in raw.lines() {
        if !line.starts_with(' ') && !line.starts_with('\t') {
            in_tun = line.trim() == "tun:";
        }
        if in_tun {
            let trimmed = line.trim();
            if let Some(val) = trimmed.strip_prefix("enable:") {
                let v = val.trim().trim_matches('"');
                tun_enable = Some(v == "true");
            }
            continue;
        }
        if let Some(val) = line.strip_prefix("external-controller:") {
            let v = val.trim().trim_matches('"').trim_matches('\'').to_string();
            if !v.is_empty() {
                external_controller = Some(v);
            }
        } else if let Some(val) = line.strip_prefix("secret:") {
            let v = val.trim().trim_matches('"').trim_matches('\'').to_string();
            if !v.is_empty() {
                secret = Some(v);
            }
        } else if let Some(val) = line.strip_prefix("mode:") {
            let v = val.trim().trim_matches('"').trim_matches('\'').to_string();
            if !v.is_empty() {
                mode = Some(v);
            }
        } else if let Some(val) = line.strip_prefix("mixed-port:") {
            if let Ok(p) = val.trim().parse::<u16>() {
                mixed_port = Some(p);
            }
        }
    }

    let det = FlClashDetection {
        found: true,
        config_path: Some(path.to_string_lossy().to_string()),
        external_controller,
        has_secret: secret.is_some(),
        mode,
        tun_enable,
        mixed_port,
    };
    (det, secret)
}

pub fn resolve_controller(state: &PersistedState) -> (ResolvedController, FlClashDetection) {
    let (det, detected_secret) = detect_flclash();

    if let Some(manual_url) = state.controller_url.as_ref().filter(|s| !s.trim().is_empty()) {
        let base_url = normalize_url(manual_url);
        let secret = state.secret.clone().unwrap_or_default();
        return (
            ResolvedController {
                base_url,
                secret,
                source: "manual".to_string(),
            },
            det,
        );
    }

    if let Some(ec) = det.external_controller.as_ref() {
        let base_url = normalize_url(ec);
        let secret = state
            .secret
            .clone()
            .filter(|s| !s.is_empty())
            .or(detected_secret)
            .unwrap_or_default();
        return (
            ResolvedController {
                base_url,
                secret,
                source: "flclash".to_string(),
            },
            det,
        );
    }

    let secret = state
        .secret
        .clone()
        .filter(|s| !s.is_empty())
        .or(detected_secret)
        .unwrap_or_default();
    (
        ResolvedController {
            base_url: "http://127.0.0.1:9090".to_string(),
            secret,
            source: "fallback".to_string(),
        },
        det,
    )
}

fn normalize_url(raw: &str) -> String {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        trimmed.to_string()
    } else if trimmed.starts_with(':') {
        format!("http://127.0.0.1{trimmed}")
    } else if trimmed.starts_with("0.0.0.0:") {
        format!("http://127.0.0.1:{}", &trimmed["0.0.0.0:".len()..])
    } else {
        format!("http://{trimmed}")
    }
}

/// Synchronize slot assignments (`slots` map) with `app_routes`.
/// Returns `Ok(node -> slot_index)` or `Err` if more than `SLOT_COUNT` distinct nodes are bound.
pub fn sync_slots(state: &mut PersistedState) -> Result<HashMap<String, usize>, String> {
    let mut needed_nodes: Vec<String> = Vec::new();
    for target in state.app_routes.values() {
        if let RouteTarget::Node { name } = target {
            if !needed_nodes.contains(name) {
                needed_nodes.push(name.clone());
            }
        }
    }

    if needed_nodes.len() > SLOT_COUNT {
        return Err(format!(
            "最多同时固定 {} 个不同节点（当前需要 {} 个）",
            SLOT_COUNT,
            needed_nodes.len()
        ));
    }

    // Keep existing slot numbers for nodes that are still needed
    let mut new_slots: BTreeMap<String, String> = BTreeMap::new();
    let mut node_to_slot: HashMap<String, usize> = HashMap::new();

    for (slot_key, node_name) in &state.slots {
        if needed_nodes.contains(node_name) && !node_to_slot.contains_key(node_name) {
            if let Ok(idx) = slot_key.parse::<usize>() {
                if (1..=SLOT_COUNT).contains(&idx) {
                    new_slots.insert(slot_key.clone(), node_name.clone());
                    node_to_slot.insert(node_name.clone(), idx);
                }
            }
        }
    }

    // Assign free slots to remaining needed nodes
    for node_name in &needed_nodes {
        if node_to_slot.contains_key(node_name) {
            continue;
        }
        for idx in 1..=SLOT_COUNT {
            let key = idx.to_string();
            if !new_slots.contains_key(&key) {
                new_slots.insert(key, node_name.clone());
                node_to_slot.insert(node_name.clone(), idx);
                break;
            }
        }
    }

    state.slots = new_slots;
    Ok(node_to_slot)
}

fn format_rule_entry(process_key: &str) -> String {
    if process_key.contains('\\') || process_key.contains('/') {
        format!("PROCESS-PATH,{process_key}")
    } else {
        format!("PROCESS-NAME,{process_key}")
    }
}

pub fn build_direct_yaml(state: &PersistedState) -> String {
    let mut lines: Vec<String> = state
        .app_routes
        .iter()
        .filter(|(_, t)| matches!(t, RouteTarget::Direct))
        .map(|(k, _)| format!("  - {}", format_rule_entry(k)))
        .collect();

    if lines.is_empty() {
        lines.push("  - PROCESS-NAME,__routelens_empty__.invalid".to_string());
    }
    format!("payload:\n{}\n", lines.join("\n"))
}

pub fn build_slot_yaml(state: &PersistedState, slot_index: usize) -> String {
    let slot_key = slot_index.to_string();
    let Some(node_name) = state.slots.get(&slot_key) else {
        return "payload:\n  - PROCESS-NAME,__routelens_empty__.invalid\n".to_string();
    };

    let mut lines: Vec<String> = state
        .app_routes
        .iter()
        .filter(|(_, t)| matches!(t, RouteTarget::Node { name } if name == node_name))
        .map(|(k, _)| format!("  - {}", format_rule_entry(k)))
        .collect();

    if lines.is_empty() {
        lines.push("  - PROCESS-NAME,__routelens_empty__.invalid".to_string());
    }
    format!("payload:\n{}\n", lines.join("\n"))
}
