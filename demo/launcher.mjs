// RouteHUD 统一启动器：
//   1. 先重启本目录的后台规则服务，确认新进程监听 127.0.0.1:17080 且健康检查通过
//   2. 仅在指定 --setup-flclash 时运行 FlClash 配置向导
//   3. 检测桌面悬浮胶囊，未启动则拉起
//   4. 可选参数 --panel 同时打开总览面板

import http from 'node:http';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { listListeners } from './client-discovery.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = 17080;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const SERVER_JS = path.join(__dirname, 'server.mjs');
const CAPSULE_PS1 = path.join(__dirname, 'hud-capsule.ps1');
const ENABLE_CTRL_JS = path.join(__dirname, 'enable-flclash-controller.mjs');
const BIND_SCRIPT_JS = path.join(__dirname, 'bind-flclash-script.mjs');

function getJson(urlPath) {
  return new Promise((resolve, reject) => {
    const req = http.get(BASE_URL + urlPath, { agent: false, timeout: urlPath === '/api/status' ? 8000 : 1500 }, (res) => {
      res.on('error', reject);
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

async function backendOwner() {
  const matches = (await listListeners()).filter(entry => entry.port === PORT && entry.host === '127.0.0.1');
  if (matches.length > 1 || matches[0]?.wildcard) {
    throw new Error('端口被其他服务占用，无法确认后台归属');
  }
  return matches[0]?.pid;
}

// 仅匹配本启动器生成的完整命令行。先固定进程句柄，再核对脚本路径和监听 PID，防止误停其他实例。
function stopBackend(pid) {
  const script = String.raw`
$ErrorActionPreference = 'Stop'
$targetId = [int]$env:RH_BACKEND_PID
$target = Get-Process -Id $targetId
$null = $target.Handle
$info = Get-CimInstance Win32_Process -Filter "ProcessId=$targetId"
$exe = [regex]::Escape($target.Path)
$file = [regex]::Escape($env:RH_SERVER_JS)
$pattern = '^\s*(?:"' + $exe + '"|' + $exe + ')\s+(?:"' + $file + '"|' + $file + ')\s*$'
if ($info.Name -ne 'node.exe' -or $info.CommandLine -notmatch $pattern) { exit 2 }
$listeners = @(Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort $env:RH_PORT -State Listen)
if ($listeners.Count -ne 1 -or $listeners[0].OwningProcess -ne $targetId -or $target.HasExited) { exit 3 }
Stop-Process -InputObject $target -ErrorAction Stop
if (-not $target.WaitForExit(4000)) { exit 4 }
`;
  try {
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true, stdio: 'ignore', timeout: 12000,
      env: { ...process.env, RH_BACKEND_PID: String(pid), RH_SERVER_JS: SERVER_JS, RH_PORT: String(PORT) },
    });
  } catch (err) {
    if (err.status === 2) throw new Error('端口由其他程序或另一目录的实例占用，已取消启动');
    throw new Error('无法确认或停止原后台，请检查进程权限和端口占用');
  }
}

async function ensureServer() {
  try {
    const oldPid = await backendOwner();
    if (oldPid) {
      console.log('[..] 检查并停止本目录的 RouteHUD 后台，PID', oldPid);
      stopBackend(oldPid);
      if (await backendOwner()) throw new Error('原端口仍被占用，已取消启动');
    }

    console.log('[..] 启动 RouteHUD 后台服务...');
    const child = spawn(process.execPath, [SERVER_JS], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    let startupError;
    child.once('error', err => { startupError = err; });
    child.unref();

    for (let i = 0; i < 25; i++) {
      await new Promise(resolve => setTimeout(resolve, 200));
      if (startupError) throw startupError;
      if (child.exitCode !== null || child.signalCode) throw new Error('新后台已提前退出');
      if (await isRouteHudHealthy() && await backendOwner() === child.pid) {
        console.log('[OK] RouteHUD 后台服务启动成功', BASE_URL, 'PID', child.pid);
        return true;
      }
    }
    throw new Error('新后台未通过健康检查');
  } catch (err) {
    console.error('[ERR] RouteHUD', BASE_URL, err.message);
    return false;
  }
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
  if (!flclash || !flclash.found || (!flclash.active && (status.connected || status.clients.some(c => c.running)))) return;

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

async function ensureCapsule() {
  try {
    const hud = await getJson('/api/hud/settings');
    if (hud && hud.hud_enabled === false) {
      console.log('[OK] 桌面悬浮胶囊已在设置中关闭（可在 Web 面板「灵动岛设置」中重新开启）');
      return;
    }
  } catch {}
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
      "Start-Process powershell -ArgumentList @('-NoProfile','-NonInteractive','-STA','-ExecutionPolicy','Bypass','-File',('\"' + $env:RH_CAPSULE_PS1 + '\"')) -WindowStyle Hidden",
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
await ensureCapsule();

if (process.argv.includes('--panel')) {
  spawn('cmd', ['/c', 'start', '', BASE_URL + '/'], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
}
