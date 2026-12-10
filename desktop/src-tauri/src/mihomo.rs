use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::time::Duration;

#[derive(Clone)]
pub struct MihomoClient {
    http: Client,
    base_url: String,
    secret: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VersionResp {
    pub version: String,
    pub meta: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProxySummary {
    pub nodes: Vec<String>,
    pub groups: Vec<String>,
    pub has_rl_default: bool,
    pub rl_default_now: Option<String>,
    pub rl_default_proxy_group: Option<String>,
    pub rl_slot_count: usize,
    pub slot_selections: HashMap<usize, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConnectionMetadata {
    pub host: Option<String>,
    #[serde(rename = "destinationIP")]
    pub destination_ip: Option<String>,
    #[serde(rename = "destinationPort")]
    pub destination_port: Option<String>,
    pub process: Option<String>,
    #[serde(rename = "processPath")]
    pub process_path: Option<String>,
    #[serde(rename = "inboundName")]
    pub inbound_name: Option<String>,
    pub network: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConnectionItem {
    pub id: String,
    pub metadata: ConnectionMetadata,
    pub upload: Option<u64>,
    pub download: Option<u64>,
    pub chains: Option<Vec<String>>,
    pub rule: Option<String>,
    #[serde(rename = "rulePayload")]
    pub rule_payload: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConnectionsResp {
    pub connections: Option<Vec<ConnectionItem>>,
    #[serde(rename = "uploadTotal")]
    pub upload_total: Option<u64>,
    #[serde(rename = "downloadTotal")]
    pub download_total: Option<u64>,
}

impl MihomoClient {
    pub fn new(base_url: String, secret: String) -> Self {
        let http = Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(4))
            .build()
            .expect("reqwest client build");
        Self {
            http,
            base_url: base_url.trim_end_matches('/').to_string(),
            secret,
        }
    }

    fn auth(&self, req: reqwest::RequestBuilder) -> reqwest::RequestBuilder {
        if self.secret.is_empty() {
            req
        } else {
            req.header("Authorization", format!("Bearer {}", self.secret))
        }
    }

    pub async fn get_version(&self) -> Result<VersionResp, String> {
        let url = format!("{}/version", self.base_url);
        let resp = self
            .auth(self.http.get(&url))
            .send()
            .await
            .map_err(|e| format!("无法连接外部控制器 ({url}): {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("控制器返回 HTTP {}（请检查密钥）", resp.status()));
        }
        resp.json::<VersionResp>()
            .await
            .map_err(|e| format!("解析 /version 失败: {e}"))
    }

    pub async fn get_configs(&self) -> Result<Value, String> {
        let url = format!("{}/configs", self.base_url);
        let resp = self
            .auth(self.http.get(&url))
            .send()
            .await
            .map_err(|e| format!("读取 /configs 失败: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("/configs HTTP {}", resp.status()));
        }
        resp.json::<Value>()
            .await
            .map_err(|e| format!("解析 /configs 失败: {e}"))
    }

    pub async fn patch_mode(&self, mode: &str) -> Result<(), String> {
        let url = format!("{}/configs", self.base_url);
        let resp = self
            .auth(self.http.patch(&url))
            .json(&serde_json::json!({ "mode": mode }))
            .send()
            .await
            .map_err(|e| format!("切换模式失败: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("切换模式返回 HTTP {}", resp.status()));
        }
        Ok(())
    }

    pub async fn get_proxies(&self) -> Result<ProxySummary, String> {
        let url = format!("{}/proxies", self.base_url);
        let resp = self
            .auth(self.http.get(&url))
            .send()
            .await
            .map_err(|e| format!("读取 /proxies 失败: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("/proxies HTTP {}", resp.status()));
        }
        let val: Value = resp
            .json()
            .await
            .map_err(|e| format!("解析 /proxies 失败: {e}"))?;

        let mut nodes: Vec<String> = Vec::new();
        let mut groups: Vec<String> = Vec::new();
        let mut has_rl_default = false;
        let mut rl_default_now: Option<String> = None;
        let mut rl_default_proxy_group: Option<String> = None;
        let mut rl_slot_count = 0usize;
        let mut slot_selections: HashMap<usize, String> = HashMap::new();

        const GROUP_TYPES: &[&str] = &[
            "Selector",
            "URLTest",
            "Fallback",
            "LoadBalance",
            "Relay",
            "Direct",
            "Reject",
            "RejectDrop",
            "Compatible",
            "Pass",
        ];

        if let Some(map) = val.get("proxies").and_then(|v| v.as_object()) {
            for (name, info) in map {
                let ptype = info.get("type").and_then(|v| v.as_str()).unwrap_or("");
                if name == "RL-Default" {
                    has_rl_default = true;
                    rl_default_now = info.get("now").and_then(|v| v.as_str()).map(String::from);
                    if let Some(all) = info.get("all").and_then(|v| v.as_array()) {
                        for item in all {
                            if let Some(s) = item.as_str() {
                                if s != "DIRECT" && s != "REJECT" {
                                    rl_default_proxy_group = Some(s.to_string());
                                    break;
                                }
                            }
                        }
                    }
                    continue;
                }
                if let Some(rest) = name.strip_prefix("RL-Slot-") {
                    if let Ok(idx) = rest.parse::<usize>() {
                        rl_slot_count += 1;
                        if let Some(now) = info.get("now").and_then(|v| v.as_str()) {
                            slot_selections.insert(idx, now.to_string());
                        }
                        continue;
                    }
                }
                if name == "GLOBAL" || name == "DIRECT" || name == "REJECT" {
                    continue;
                }
                if GROUP_TYPES.contains(&ptype) {
                    if matches!(ptype, "Selector" | "URLTest" | "Fallback" | "LoadBalance") {
                        groups.push(name.clone());
                    }
                } else {
                    nodes.push(name.clone());
                }
            }
        }

        nodes.sort();
        groups.sort();

        Ok(ProxySummary {
            nodes,
            groups,
            has_rl_default,
            rl_default_now,
            rl_default_proxy_group,
            rl_slot_count,
            slot_selections,
        })
    }

    pub async fn select_proxy(&self, group: &str, target: &str) -> Result<(), String> {
        let encoded = urlencoding::encode(group);
        let url = format!("{}/proxies/{encoded}", self.base_url);
        let resp = self
            .auth(self.http.put(&url))
            .json(&serde_json::json!({ "name": target }))
            .send()
            .await
            .map_err(|e| format!("切换分组 {group} 失败: {e}"))?;
        if !resp.status().is_success() {
            let status = resp.status();
            let text = resp.text().await.unwrap_or_default();
            return Err(format!("切换分组 {group} -> {target} 返回 HTTP {status}: {text}"));
        }
        Ok(())
    }

    pub async fn refresh_rule_provider(&self, name: &str) -> Result<(), String> {
        let encoded = urlencoding::encode(name);
        let url = format!("{}/providers/rules/{encoded}", self.base_url);
        let resp = self
            .auth(self.http.put(&url))
            .send()
            .await
            .map_err(|e| format!("刷新规则集 {name} 失败: {e}"))?;
        if !resp.status().is_success() {
            let status = resp.status();
            let text = resp.text().await.unwrap_or_default();
            return Err(format!("刷新规则集 {name} 返回 HTTP {status}: {text}"));
        }
        Ok(())
    }

    pub async fn get_connections(&self) -> Result<ConnectionsResp, String> {
        let url = format!("{}/connections", self.base_url);
        let resp = self
            .auth(self.http.get(&url))
            .send()
            .await
            .map_err(|e| format!("读取 /connections 失败: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("/connections HTTP {}", resp.status()));
        }
        resp.json::<ConnectionsResp>()
            .await
            .map_err(|e| format!("解析 /connections 失败: {e}"))
    }

    pub async fn close_connection(&self, id: &str) -> Result<(), String> {
        let encoded = urlencoding::encode(id);
        let url = format!("{}/connections/{encoded}", self.base_url);
        let resp = self
            .auth(self.http.delete(&url))
            .send()
            .await
            .map_err(|e| format!("关闭连接 {id} 失败: {e}"))?;
        if !resp.status().is_success() && resp.status().as_u16() != 404 {
            return Err(format!("关闭连接返回 HTTP {}", resp.status()));
        }
        Ok(())
    }
}
