use crate::state::{build_direct_yaml, build_slot_yaml, PersistedState, RULE_SERVER_PORT, SLOT_COUNT};
use std::sync::Arc;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::sync::RwLock;

pub async fn start_rule_server(state: Arc<RwLock<PersistedState>>) {
    let addr = format!("127.0.0.1:{RULE_SERVER_PORT}");
    let listener = match TcpListener::bind(&addr).await {
        Ok(l) => l,
        Err(e) => {
            eprintln!("[RouteLens] rule server bind {addr} failed: {e}");
            return;
        }
    };

    loop {
        let Ok((mut socket, _)) = listener.accept().await else {
            continue;
        };
        let state = state.clone();
        tokio::spawn(async move {
            let mut buf = [0u8; 2048];
            let Ok(n) = socket.read(&mut buf).await else {
                return;
            };
            if n == 0 {
                return;
            }
            let req = String::from_utf8_lossy(&buf[..n]);
            let path = req
                .lines()
                .next()
                .and_then(|line| line.split_whitespace().nth(1))
                .unwrap_or("/");
            let clean_path = path.split('?').next().unwrap_or(path);

            let (status, content_type, body) = match clean_path {
                "/health" => ("200 OK", "text/plain; charset=utf-8", "ok\n".to_string()),
                "/rules/direct.yaml" => {
                    let guard = state.read().await;
                    ("200 OK", "text/yaml; charset=utf-8", build_direct_yaml(&guard))
                }
                p if p.starts_with("/rules/slot-") && p.ends_with(".yaml") => {
                    let num_str = &p["/rules/slot-".len()..p.len() - ".yaml".len()];
                    if let Ok(idx) = num_str.parse::<usize>() {
                        if (1..=SLOT_COUNT).contains(&idx) {
                            let guard = state.read().await;
                            ("200 OK", "text/yaml; charset=utf-8", build_slot_yaml(&guard, idx))
                        } else {
                            ("404 Not Found", "text/plain", "slot out of range\n".to_string())
                        }
                    } else {
                        ("404 Not Found", "text/plain", "invalid slot\n".to_string())
                    }
                }
                _ => ("404 Not Found", "text/plain", "not found\n".to_string()),
            };

            let resp = format!(
                "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            let _ = socket.write_all(resp.as_bytes()).await;
        });
    }
}
