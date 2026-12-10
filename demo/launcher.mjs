// RouteHUD 统一启动器：
//   1. 检测后台规则服务 (127.0.0.1:17080)，校验 service === 'RouteHUD'，未启动则静默拉起
//   2. 检测 FlClash 外部控制器与覆写脚本：已就绪则直接跳过；首次使用自动一键配置（带备份）
//   3. 检测桌面悬浮胶囊，未启动则拉起
//   4. 可选参数 --panel 同时打开总览面板

import http from 'node:http';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_JS = path.join(__dirname, 'server.mjs');
const CAPSULE_PS1 = path.join(__dirname, 'hud-capsule.ps1');
const ENABLE_CTRL_JS = path.join(__dirname, 'enable-flclash-controller.mjs');
const BIND_SCRIPT_JS = path.join(__dirname, 'bind-flclash-script.mjs');

function getJson(urlPath) {
  return new Promise((resolve, reject) => {
    const req = http.get(`http://127.0.0.1:17080${urlPath}`, { timeout: 1500 }, (res) => {
      let d = '';
      res.on('data', (c) => (d += c));
      res.on('end', () => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          return reject(new Error(`HTTP ${res.statusCode}`));
        }
        try { resolve(JSON.parse(d)); } catch { reject(new Error('non-json response')); }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('timeout')));
  });
}

async function isRouteHudHealthy() {
  try {
    const h = await getJson('/health');
    return h && h.service === 'RouteHUD' && h.ok === true;
  } catch {
    return false;
  }
}

async function ensureServer() {
  if (await isRouteHudHealthy()) {
    console.log('[OK] RouteHUD 后台服务已在运行 (http://127.0.0.1:17080/)');
    return true;
  }

  console.log('[..] 启动 RouteHUD 后台服务...');
  const child = spawn(process.execPath, [SERVER_JS], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  child.unref();

  for (let i = 0; i < 25; i++) {
    await new Promise((r) => setTimeout(r, 200));
    if (await isRouteHudHealthy()) {
      console.log('[OK] RouteHUD 后台服务启动成功 (http://127.0.0.1:17080/)');
      return true;
    }
  }
  console.error('[ERR] RouteHUD 后台服务启动超时（请检查 17080 端口是否被其他程序占用）');
  return false;
}

async function ensureFlClashReady() {
  let status;
  try {
    status = await getJson('/api/status');
  } catch {
    return;
  }

  if (status.connected && status.override_ready) {
    console.log(`[OK] ${status.client_name || 'FlClash'} 已就绪 (${status.version || ''}, 模式: ${status.mode}, ${status.rl_slot_count} 槽位)`);
    return;
  }

  // 仅当当前活动客户端就是 FlClash 时才自动配置 FlClash，避免误改其他客户端
  const flclash = (status.clients || []).find((c) => c.id === 'flclash');
  if (!flclash || !flclash.found || !flclash.active) return;

  if (!status.connected && !flclash.controller_configured) {
    console.log('[..] 首次配置：正在开启 FlClash 外部控制器...');
    execFileSync(process.execPath, [ENABLE_CTRL_JS], { stdio: 'inherit' });
    await new Promise((r) => setTimeout(r, 3500));
    status = await getJson('/api/status').catch(() => status);
  }

  if (status.connected && !status.override_ready) {
    console.log('[..] 首次配置：正在绑定 RouteHUD 分流覆写脚本...');
    try {
      execFileSync(process.execPath, ['--no-warnings', BIND_SCRIPT_JS], { stdio: 'inherit' });
    } catch {
      console.log('[!] 自动绑定跳过（可在面板「多客户端接入」中手动配置）');
    }
  }
}

function isCapsuleRunning() {
  try {
    const out = execFileSync(
      'powershell',
      [
        '-NoProfile',
        '-Command',
        "Get-CimInstance Win32_Process -Filter \"Name='powershell.exe'\" | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -match '-File\\s+.*hud-capsule\\.ps1' } | Select-Object -First 1 -ExpandProperty ProcessId",
      ],
      { encoding: 'utf8', windowsHide: true }
    ).trim();
    return /^\d+$/.test(out);
  } catch {
    return false;
  }
}

function ensureCapsule() {
  if (isCapsuleRunning()) {
    console.log('[OK] RouteHUD 悬浮胶囊已在运行');
    return;
  }
  console.log('[..] 启动 RouteHUD 桌面悬浮胶囊...');
  execFileSync(
    'powershell',
    [
      '-NoProfile',
      '-Command',
      "Start-Process powershell -ArgumentList @('-NoProfile','-STA','-ExecutionPolicy','Bypass','-File',('\"' + $env:RH_CAPSULE_PS1 + '\"')) -WindowStyle Minimized",
    ],
    { windowsHide: true, env: { ...process.env, RH_CAPSULE_PS1: CAPSULE_PS1 } }
  );
  console.log('[OK] RouteHUD 悬浮胶囊已启动');
}

const serverOk = await ensureServer();
if (!serverOk) process.exit(1);

// 默认启动绝不强退或改写用户代理客户端；仅在显式传入 --setup-flclash 时执行一键配置
if (process.argv.includes('--setup-flclash')) {
  await ensureFlClashReady();
}
ensureCapsule();

if (process.argv.includes('--panel')) {
  spawn('cmd', ['/c', 'start', '', 'http://127.0.0.1:17080/'], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
}
