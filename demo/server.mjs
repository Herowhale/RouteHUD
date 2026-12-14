// RouteHUD 本地后端与规则热刷新服务（Node 22+ 零依赖）
// 支持：
//   - 多客户端自动扫描与一键接入：FlClash / Clash Verge Rev / Mihomo Party / Clash Nyanpasu / 自定义 mihomo
//   - IPPure.com 原生纯净度检测（fraudScore / isResidential / isBroadcast / ASN）+ ip-api 兜底
//   - 兜底出口节点切换 + 节点批量测速 (mihomo /delay) + 节点纯净度缓存
//   - 规则集热刷新 (127.0.0.1:17080/rules/*.yaml) + 规则导出 + 友好应用名识别

import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import { randomUUID } from 'node:crypto';
import { clientRunning, createInstaller, inspectOverrides, installerClients } from './override-installer.mjs';
import { getAppNodes, getFallbackSelection, matchesAppRule } from './routing-options.mjs';
import { checkNodePurity, createExitProbe, probeNodes } from './node-probe.mjs';
import { APP_VERSION, REPO_URL, createUpdater } from './updater.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { discoverClients, listListeners, parseEndpoint, resolveWithManual, SPARKLE_PIPE, sparklePipeOwner, windowsInventory, windowsProcesses } from './client-discovery.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = 17080;
const SLOT_COUNT = 8;

const STATE_PATH = path.join(process.env.APPDATA || '.', 'RouteLens', 'state.json');
const OVERRIDE_PATH = path.resolve(__dirname, '../mihomo-override/flclash-routelens.js');
const CAPSULE_PS1 = path.join(__dirname, 'hud-capsule.ps1');
const HTML_PATH = path.join(__dirname, 'index.html');
let capsuleLaunching = false;
function launchCapsuleIfStopped() {
  if (process.platform !== 'win32' || capsuleLaunching || !fs.existsSync(CAPSULE_PS1)) return;
  capsuleLaunching = true;
  const child = spawn(
    'powershell',
    ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', CAPSULE_PS1],
    { detached: true, stdio: 'ignore', windowsHide: true }
  );
  child.unref();
  setTimeout(() => { capsuleLaunching = false; }, 2000).unref();
}
const setupToken = randomUUID();
const installer = createInstaller(process.env.APPDATA, () => fs.readFileSync(OVERRIDE_PATH, 'utf8'),
  async id => clientRunning(id, await windowsProcesses()), process.env.USERPROFILE);
setInterval(() => { void installer.check(); }, 2000).unref();
const updater = createUpdater({
  installDir: path.resolve(__dirname, '..'),
  currentVersion: APP_VERSION,
  onBeforeRestart: () => { try { server.close(); } catch {} },
});
setTimeout(() => { void updater.check(false); }, 3000).unref();

let bindingsCache = { at: 0, value: [] };
function readOverrideBindings(force = false) {
  const now = Date.now();
  if (!force && now - bindingsCache.at < 3000) return bindingsCache.value;
  bindingsCache = { at: now, value: inspectOverrides(process.env.APPDATA, process.env.USERPROFILE) };
  return bindingsCache.value;
}
function setupStatus(force = false) {
  return {
    clients: installerClients(process.env.APPDATA, process.env.USERPROFILE),
    bindings: readOverrideBindings(force),
    task: installer.status(),
  };
}

const seenApps = new Map();
const friendlyNameCache = new Map();
const pendingMetaPaths = new Set();
const pendingApps = new Set(); // 记录已保存但尚未在内核生效的应用

// 节点测速缓存 & 节点纯净度缓存
const nodeDelayCache = new Map();   // nodeName -> { delay: number|null, testedAt: number }
const nodePurityCache = new Map();  // nodeName -> ipPureResult

const hudProbe = createExitProbe((ctrl, names, publish, signal) =>
  checkNodePurity(ctrl, names, queryIpPure, publish, signal));
let nodeTest = null;
let ipEpoch = 0;
let ipCache = {
  checkedAt: 0,
  nodeKey: '',
  data: null,
  error: null,
};

// 规则集服务发布态：与 state.json 持久化期望态分离，实现槽位复用三阶段无错配发布
let publishedState = null;

const KNOWN_APPS = {
  'msedge.exe': 'Microsoft Edge',
  'chrome.exe': 'Google Chrome',
  'firefox.exe': 'Firefox',
  'qq.exe': 'QQ',
  'wechat.exe': '微信',
  'weixin.exe': '微信',
  'wechatappex.exe': '微信小程序',
  'chatgpt.exe': 'ChatGPT',
  'codex.exe': 'OpenAI Codex',
  'douyin.exe': '抖音',
  'bilibili.exe': '哔哩哔哩',
  'code.exe': 'VS Code',
  'cursor.exe': 'Cursor',
  'steam.exe': 'Steam',
  'discord.exe': 'Discord',
  'telegram.exe': 'Telegram',
  'flclash.exe': 'FlClash',
  'flclashcore.exe': 'FlClash 内核',
  'mihomo.exe': 'Mihomo 内核',
  'svchost.exe': 'Windows 系统服务',
  'ctfmon.exe': 'Windows 输入法',
  'clash-verge.exe': 'Clash Verge Rev',
  'wps.exe': 'WPS Office',
  'feishu.exe': '飞书',
  'dingtalk.exe': '钉钉',
  'cloudmusic.exe': '网易云音乐',
  'qqmusic.exe': 'QQ 音乐',
  'spotify.exe': 'Spotify',
  'obs64.exe': 'OBS Studio',
  'node.exe': 'Node.js',
  'python.exe': 'Python',
  'git.exe': 'Git',
};

function resolveFriendlyName(processName, processPath) {
  const lower = (processName || '').toLowerCase();
  const pathLower = (processPath || '').toLowerCase();

  if (pathLower.includes('\\antigravity\\')) return 'Antigravity';
  if (pathLower.includes('\\cockpit tools\\') || pathLower.includes('\\cockpit-tools\\')) return 'Cockpit Tools';
  if (pathLower.includes('\\deskgo\\')) return '腾讯桌面整理';
  if (pathLower.includes('\\quarkupdater\\')) return '夸克更新器';
  if (pathLower.includes('\\alienware\\')) return 'Alienware 控制中心';
  if (pathLower.includes('\\dell\\supportassist')) return 'Dell SupportAssist';
  if (pathLower.includes('\\windows defender\\')) return 'Windows Defender';
  if (pathLower.includes('openai.codex')) return 'ChatGPT / Codex';

  if (KNOWN_APPS[lower]) return KNOWN_APPS[lower];
  if (processPath && friendlyNameCache.has(processPath)) return friendlyNameCache.get(processPath);

  // 跳过 UNC 远程路径，避免触发网络文件系统探测；通过环境变量传递路径，杜绝 PowerShell 引号注入
  if (processPath && !processPath.startsWith('\\\\') && fs.existsSync(processPath) && !pendingMetaPaths.has(processPath)) {
    pendingMetaPaths.add(processPath);
    const ps = "$v=(Get-Item -LiteralPath $env:RH_TARGET_PATH).VersionInfo; if($v.FileDescription){$v.FileDescription}elseif($v.ProductName){$v.ProductName}";
    execFile('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true, timeout: 3000, env: { ...process.env, RH_TARGET_PATH: processPath } }, (err, stdout) => {
      pendingMetaPaths.delete(processPath);
      const val = !err && stdout ? stdout.trim() : '';
      friendlyNameCache.set(processPath, val || processName);
    });
  }
  return processName;
}

function defaultState() {
  return {
    active_client: 'auto',
    controller_url: null,
    secret: null,
    default_mode: 'proxy',
    hud_enabled: true,
    hud_scope: 'active',
    hidden_apps: [],
    route_drafts: {},
    app_routes: {},
    slots: {},
  };
}

function validHudApp(name) {
  return typeof name === 'string' && name.length <= 255 && name.trim() === name &&
    /^[^<>:"/\\|?*\x00-\x1f]+\.exe$/i.test(name);
}

function loadState() {
  try {
    const parsed = JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
    if (!parsed || typeof parsed !== 'object') throw new Error('state root is not object');
    return {
      ...defaultState(),
      ...parsed,
      hud_enabled: typeof parsed.hud_enabled === 'boolean' ? parsed.hud_enabled : true,
      hud_scope: parsed.hud_scope === 'all' || parsed.hud_scope === 'active' ? parsed.hud_scope : 'active',
      route_drafts: parsed.route_drafts && typeof parsed.route_drafts === 'object' ? parsed.route_drafts : {},
      hidden_apps: Array.isArray(parsed.hidden_apps)
        ? [...new Set(parsed.hidden_apps.filter(validHudApp).map(name => name.toLowerCase()))] : [],
      app_routes: parsed.app_routes && typeof parsed.app_routes === 'object' ? parsed.app_routes : {},
      slots: parsed.slots && typeof parsed.slots === 'object' ? parsed.slots : {},
    };
  } catch (err) {
    if (err && err.code !== 'ENOENT' && fs.existsSync(STATE_PATH)) {
      // 损坏的 state.json 自动改名备份，绝不静默丢弃用户历史配置
      const backup = `${STATE_PATH}.corrupt-${Date.now()}.bak`;
      try {
        fs.renameSync(STATE_PATH, backup);
        console.error(`[RouteHUD] state.json 已损坏，已备份至 ${backup}`);
      } catch {}
    }
    return defaultState();
  }
}

function getPublishedState() {
  if (!publishedState) publishedState = loadState();
  return publishedState;
}

// 串行变更队列：保证并发的兜底切换 / 应用路由 / 客户端切换不会互相覆盖 state.json
let stateMutationQueue = Promise.resolve();
function withStateLock(fn) {
  const run = stateMutationQueue.then(fn, fn);
  stateMutationQueue = run.catch(() => {});
  return run;
}

function saveState(state) {
  fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true });
  const tmpPath = `${STATE_PATH}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tmpPath, STATE_PATH);
}

function parseClashYamlMeta(cfgPath) {
  if (!cfgPath || !fs.existsSync(cfgPath)) return null;
  const raw = fs.readFileSync(cfgPath, 'utf8');
  let external_controller = null;
  let secret = '';
  let mode = null;
  let tun_enable = null;
  let mixed_port = null;
  const proxy_ports = [];
  let inTun = false;

  for (const line of raw.split(/\r?\n/)) {
    if (!line.startsWith(' ') && !line.startsWith('\t')) inTun = line.trim() === 'tun:';
    if (inTun) {
      const m = line.trim().match(/^enable:\s*(true|false)/);
      if (m) tun_enable = m[1] === 'true';
      continue;
    }
    const inbound = line.match(/^(?:port|socks-port|redir-port|tproxy-port):\s*(\d+)/);
    if (inbound) proxy_ports.push(Number(inbound[1]));
    if (line.startsWith('external-controller:')) {
      const v = line.slice('external-controller:'.length).trim().replace(/^["']|["']$/g, '');
      if (v) external_controller = v;
    } else if (line.startsWith('secret:')) {
      secret = line.slice('secret:'.length).trim().replace(/^["']|["']$/g, '');
    } else if (line.startsWith('mode:')) {
      mode = line.slice('mode:'.length).trim().replace(/^["']|["']$/g, '');
    } else if (line.startsWith('mixed-port:')) {
      const n = parseInt(line.slice('mixed-port:'.length).trim(), 10);
      if (!Number.isNaN(n)) mixed_port = n;
    }
  }
  return { config_path: cfgPath, external_controller, has_secret: !!secret, mode, tun_enable, mixed_port, proxy_ports, _secret: secret };
}

function configuredClients() {
  const available = installerClients(process.env.APPDATA, process.env.USERPROFILE);
  const specs = [
    ['cokecloud', 'CokeCloud', ['cokecloud/config.yaml'], '识别 CokeCloudCore 的动态控制端口'],
    ['sparkle', 'Sparkle', ['sparkle/mihomo.yaml', 'sparkle/work/config.yaml'], '支持 Sparkle 的 Windows 命名管道和本机 HTTP 控制器'],
    ['flclash', 'FlClash', ['com.follow/clash/config.yaml'], '支持本地检测和手动配置向导'],
    ['clash-verge-rev', 'Clash Verge Rev', ['io.github.clash-verge-rev.clash-verge-rev/clash-verge.yaml', 'io.github.clash-verge-rev.clash-verge-rev/config.yaml'], '请在客户端中启用本地外部控制器'],
    ['mihomo-party', 'Mihomo Party / Clash Party', ['mihomo-party/mihomo.yaml', 'mihomo-party/work/config.yaml', 'mihomo-party/config.yaml', 'clash-party/mihomo.yaml', 'clash-party/work/config.yaml'], '按运行中的内核识别控制端口'],
    ['clash-nyanpasu', 'Clash Nyanpasu', ['clash-nyanpasu/config.yaml'], '按运行中的内核识别控制端口'],
  ];
  return specs.map(([id, name, paths, desc]) => {
    const configs = [];
    for (const rel of paths) {
      try {
        const meta = parseClashYamlMeta(path.join(process.env.APPDATA || '.', rel));
        if (meta) configs.push(meta);
      } catch { /* A locked/unreadable file is not evidence of a running controller. */ }
    }
    const meta = configs.find(c => c.external_controller) || configs[0] || {};
    return {
      id, name, desc, found: !!configs.length, canAutoSetup: available.some(c => c.id === id),
      controller_configured: !!meta.external_controller,
      ...meta,
    };
  });
}

const connectionMessages = {
  auth: '控制器需要密钥，请使用客户端提供的 Secret 连接。',
  blocked: '已阻止连接。该端口属于 Cockpit Tools、归属已变更或无法核实，请重新选择。',
  offline: '请先打开代理客户端。RouteHUD 会自动重新检测。',
  invalid: '该端口没有返回有效的 mihomo 版本信息，请检查是否误填了代理端口。',
  ambiguous: '检测到多个候选控制器，请在多客户端接入中指定目标。',
  'no-controller': '客户端正在运行，尚未找到可用的外部控制器。',
  unavailable: '暂时无法读取本机进程和端口归属，已暂停连接。',
};

let scanTask;
let scanUntil = 0;
let activeIdentity = '';
let routingReady = false;
let fallbackRules;
async function scanClients(force = false) {
  if (!scanTask || (scanUntil && (force || Date.now() >= scanUntil))) {
    scanUntil = 0;
    scanTask = windowsInventory()
      .then(inv => discoverClients(configuredClients(), inv))
      .catch(() => null)
      .then(snapshot => {
        scanUntil = Date.now() + (snapshot ? 6000 : 750);
        return snapshot;
      });
  }
  return scanTask;
}

async function resolveController(state, force = false) {
  const scan = await scanClients(force);
  if (!scan) return { status: 'unavailable', mode: 'auto', clientName: '自动识别', clients: [], baseUrl: '' };
  const ctrl = await resolveWithManual(scan, state);
  ctrl.identity = [ctrl.source, ctrl.pid, ctrl.baseUrl].join('|');
  return ctrl;
}

function setActiveIdentity(ctrl) {
  if (ctrl.identity === activeIdentity) return;
  nodeTest?.abort.abort();
  nodeTest = null;
  activeIdentity = ctrl.identity;
  routingReady = false;
  fallbackRules = null;
  ipEpoch++;
  ipCache = { checkedAt: 0, nodeKey: '', data: null, error: null };
  nodeDelayCache.clear();
  nodePurityCache.clear();
  hudProbe.reset();
  seenApps.clear();
}

async function selectController(input) {
  const id = input.clientId || 'custom';
  const next = loadState();
  next.active_client = id;
  next.selection_mode = id === 'custom' ? 'manual' : id === 'auto' ? 'auto' : 'pinned';
  next.controller_url = null;
  next.controller_owner = null;
  next.secret = null;
  if (id === 'custom') {
    const ep = parseEndpoint(input.controllerUrl);
    if (!ep) throw new Error('请填写本机 HTTP 控制器地址和有效端口。');
    next.controller_url = (ep.host === '::1' ? '[::1]' : ep.host) + ':' + ep.port;
    next.secret = typeof input.secret === 'string' ? input.secret : null;
  }
  const ctrl = await resolveController(next, true);
  if (id !== 'auto') {
    if (!['ready', 'auth'].includes(ctrl.status)) throw new Error(connectionMessages[ctrl.status]);
    const version = await mihomoReq(ctrl, 'GET', '/version');
    if (typeof version.version !== 'string' || !version.version) throw new Error('控制器版本响应无效。');
  }
  if (id === 'custom') next.controller_owner = ctrl.ownerId;
  saveState(next);
  setActiveIdentity(ctrl);
  return { message: id === 'auto' ? '已开启自动跟随' : '已连接 ' + ctrl.clientName, baseUrl: ctrl.baseUrl };
}

async function mihomoReq(ctrl, method, urlPath, bodyObj = null, timeoutMs = 4500) {
  if (ctrl.status !== 'ready' && !(ctrl.status === 'auth' && ctrl.secret)) {
    throw new Error(connectionMessages[ctrl.status] || '控制器不可用');
  }
  if (ctrl.socketPath) {
    if (ctrl.socketPath !== SPARKLE_PIPE || ctrl.source !== 'sparkle') throw new Error('拒绝未知命名管道');
    // 写入前重新核实管道归属，避免扫描缓存期间客户端切换。
    if (method !== 'GET' && await sparklePipeOwner().catch(() => null) !== ctrl.pid) {
      if (scanUntil) scanUntil = 1;
      throw new Error('Sparkle 管道归属已变化，正在重新识别。');
    }
  } else {
    if (!['127.0.0.1', '::1'].includes(ctrl.host) || !Number.isInteger(ctrl.port) || ctrl.port < 1 || ctrl.port > 65535) {
      throw new Error('控制器必须是本机回环地址和有效端口。');
    }
    // Never keep talking to a stale port after it has been taken over by a different process.
    if (!ctrl.ownerCheck || method !== 'GET' || Date.now() - ctrl.ownerCheckedAt > 600) {
      ctrl.ownerCheckedAt = Date.now();
      ctrl.ownerCheck = listListeners().then(rows => {
        if (!rows.some(row => row.host === ctrl.host && row.port === ctrl.port && row.pid === ctrl.pid)) {
          if (scanUntil) scanUntil = 1;
          throw new Error('控制端口归属已变化，正在重新识别。');
        }
      });
    }
    await ctrl.ownerCheck;
  }
  return new Promise((resolve, reject) => {
    const payload = bodyObj ? JSON.stringify(bodyObj) : null;
    const headers = {};
    if (ctrl.secret) headers['Authorization'] = `Bearer ${ctrl.secret}`;
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(payload);
    }
    const req = http.request(
      { ...(ctrl.socketPath ? { socketPath: ctrl.socketPath } : { host: ctrl.host, port: ctrl.port }),
        path: urlPath, method, headers, timeout: timeoutMs, agent: false },
      (res) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('error', reject);
        res.on('data', (c) => (data += c));
        res.on('end', () => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            if (!data) return resolve({});
            try { resolve(JSON.parse(data)); } catch { resolve({ raw: data }); }
          } else {
            reject(new Error('HTTP ' + res.statusCode));
          }
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error('请求超时')));
    req.on('error', (err) => reject(err));
    if (payload) req.write(payload);
    req.end();
  });
}

// 优先调用 ippure.com 官方 JSON API（https://my.ippure.com/v1/info）获取真实纯净度与风险系数
function queryIpPure(port, signal) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      {
        host: port ? '127.0.0.1' : 'my.ippure.com', port: port || 443,
        path: '/v1/info', servername: 'my.ippure.com', agent: false,
        headers: { Host: 'my.ippure.com', 'User-Agent': 'RouteHUD/0.5-preview', Accept: 'application/json' },
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000),
      },
      (res) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('error', reject);
        res.on('data', c => {
          data += c;
          if (data.length > 65536) req.destroy(new Error('IPPure 响应过大'));
        });
        res.on('end', () => {
          if (res.statusCode !== 200) return reject(new Error(`IPPure HTTP ${res.statusCode}`));
          try {
            const j = JSON.parse(data);
            const fraud = j.fraudScore;
            if (!isIP(j.ip) || !Number.isFinite(fraud) || fraud < 0 || fraud > 100) {
              return reject(new Error('IPPure 缺少有效的出口地址或评分'));
            }
            const isRes = !!j.isResidential;
            const isBcast = !!j.isBroadcast;
            let envLabel = isRes ? '原生住宅 IP' : '机房 / 商业 IP';
            if (isRes && isBcast) envLabel = '广播住宅 IP';
            let envLevel = 'clean';
            if (fraud >= 50) { envLevel = 'risk'; envLabel = `高风险 (${fraud})`; }
            else if (fraud >= 25 || !isRes) { envLevel = 'datacenter'; }
            resolve({
              source: 'ippure.com',
              ip: j.ip,
              country: j.country || '',
              countryCode: j.countryCode || '',
              region: j.region || '',
              city: j.city || '',
              timezone: j.timezone || '',
              isp: j.asOrganization || '',
              asn: j.asn ? `AS${j.asn} ${j.asOrganization || ''}`.trim() : '',
              fraudScore: fraud,
              purityScore: Math.max(0, Math.min(100, 100 - fraud)),
              isResidential: isRes,
              isBroadcast: isBcast,
              hosting: !isRes,
              proxy: fraud >= 50,
              envLabel,
              envLevel,
              checkedAt: Date.now(),
            });
          } catch (e) {
            reject(new Error('解析 IPPure 数据失败: ' + e.message));
          }
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error('IPPure 检测超时')));
    req.on('error', reject);
  });
}

function queryIpApiFallback(proxyPort) {
  return new Promise((resolve, reject) => {
    const targetUrl = 'http://ip-api.com/json/?fields=status,message,country,countryCode,regionName,city,isp,org,as,hosting,proxy,mobile,query&lang=zh-CN';
    const opts = proxyPort
      ? { host: '127.0.0.1', port: proxyPort, path: targetUrl, method: 'GET', headers: { Host: 'ip-api.com' }, timeout: 7000 }
      : { host: 'ip-api.com', port: 80, path: '/json/?fields=status,message,country,countryCode,regionName,city,isp,org,as,hosting,proxy,mobile,query&lang=zh-CN', method: 'GET', timeout: 7000 };

    const req = http.request(opts, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => {
        try {
          const j = JSON.parse(data);
          if (j.status !== 'success') return reject(new Error(j.message || 'IP 查询失败'));
          const isRes = !j.hosting && !j.proxy;
          const fraud = j.proxy ? 65 : j.hosting ? 35 : 5;
          resolve({
            source: 'ip-api.com',
            ip: j.query,
            country: j.country,
            countryCode: j.countryCode,
            region: j.regionName,
            city: j.city,
            isp: j.isp,
            asn: j.as,
            fraudScore: fraud,
            purityScore: 100 - fraud,
            isResidential: isRes,
            isBroadcast: false,
            hosting: !!j.hosting,
            proxy: !!j.proxy,
            envLabel: isRes ? '住宅 / ISP（纯净）' : j.proxy ? '代理 / VPN 标记' : '机房 / 数据中心 IP',
            envLevel: isRes ? 'clean' : j.proxy ? 'risk' : 'datacenter',
            checkedAt: Date.now(),
          });
        } catch (e) { reject(e); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('ip-api 超时')));
    req.on('error', reject);
    req.end();
  });
}

async function runPurityCheck(ctrl) {
  try {
    return await queryIpPure();
  } catch (error) {
    if (!ctrl.mixedPort) throw error;
    const listeners = await listListeners();
    if (!listeners.some(ep => ep.host === '127.0.0.1' && ep.pid === ctrl.pid && ep.port === ctrl.mixedPort)) throw error;
    return await queryIpApiFallback(ctrl.mixedPort);
  }
}

async function measureDelay(ctrl, name) {
  const url = encodeURIComponent('http://www.gstatic.com/generate_204');
  const result = await mihomoReq(ctrl, 'GET',
    '/proxies/' + encodeURIComponent(name) + '/delay?timeout=4000&url=' + url, null, 5000);
  return Number.isFinite(result.delay) && result.delay > 0 ? result.delay : null;
}

function testProgress() {
  if (!nodeTest) return null;
  const { running, total, completed, failed, message } = nodeTest;
  return { running, total, completed, failed, message };
}

async function runNodeTest(ctrl, names, job) {
  const signal = job.abort.signal;
  const publish = (name, data) => {
    if (signal.aborted || job !== nodeTest) return;
    nodePurityCache.set(name, data);
    job.completed++;
    if (data.error) job.failed++;
  };
  try {
    const delays = probeNodes(names, name => measureDelay(ctrl, name), (name, ms) => {
      if (nodeTest === job) nodeDelayCache.set(name, { delay: typeof ms === 'number' ? ms : null, testedAt: Date.now() });
    }, signal);
    const purities = checkNodePurity(ctrl, names, queryIpPure, publish, signal).catch(() => {
      if (signal.aborted) return;
      job.message = '当前客户端缺少可用的独立检测内核或本地节点配置，已保留测速结果。';
      for (const name of names) {
        if (nodePurityCache.get(name)?.pending) publish(name, { error: '无法独立检测' });
      }
    });
    await Promise.all([delays, purities]);
  } catch {
    job.message = '检测中断，请重试';
    if (job === nodeTest) {
      for (const name of names) {
        if (nodePurityCache.get(name)?.pending) publish(name, { error: '检测中断' });
      }
    }
  } finally {
    if (job === nodeTest) {
      if (signal.aborted) {
        job.message = '已停止检测';
        for (const name of names) {
          if (nodePurityCache.get(name)?.pending) nodePurityCache.delete(name);
        }
      }
      job.running = false;
    }
  }
}

function syncSlots(state) {
  const needed = [];
  for (const t of Object.values(state.app_routes)) {
    if (t && t.kind === 'node' && t.name && !needed.includes(t.name)) needed.push(t.name);
  }
  if (needed.length > SLOT_COUNT) {
    throw new Error(`最多同时固定 ${SLOT_COUNT} 个不同节点（当前需要 ${needed.length} 个）`);
  }
  const newSlots = {};
  const nodeToSlot = new Map();
  for (const [k, node] of Object.entries(state.slots || {})) {
    const idx = parseInt(k, 10);
    if (needed.includes(node) && !nodeToSlot.has(node) && idx >= 1 && idx <= SLOT_COUNT) {
      newSlots[String(idx)] = node;
      nodeToSlot.set(node, idx);
    }
  }
  for (const node of needed) {
    if (nodeToSlot.has(node)) continue;
    for (let i = 1; i <= SLOT_COUNT; i++) {
      if (!newSlots[String(i)]) {
        newSlots[String(i)] = node;
        nodeToSlot.set(node, i);
        break;
      }
    }
  }
  state.slots = newSlots;
}

function fmtRule(key) {
  return /[\\/]/.test(key) ? `PROCESS-PATH,${key}` : `PROCESS-NAME,${key}`;
}

function buildDirectYaml(state) {
  const lines = Object.entries(state.app_routes || {})
    .filter(([, t]) => t && t.kind === 'direct')
    .map(([k]) => `  - ${JSON.stringify(fmtRule(k))}`);
  if (!lines.length) lines.push('  - "PROCESS-NAME,__routelens_empty__.invalid"');
  return `payload:\n${lines.join('\n')}\n`;
}

function buildSlotYaml(state, idx) {
  const node = (state.slots || {})[String(idx)];
  if (!node) return 'payload:\n  - "PROCESS-NAME,__routelens_empty__.invalid"\n';
  const lines = Object.entries(state.app_routes || {})
    .filter(([, t]) => t && t.kind === 'node' && t.name === node)
    .map(([k]) => `  - ${JSON.stringify(fmtRule(k))}`);
  if (!lines.length) lines.push('  - "PROCESS-NAME,__routelens_empty__.invalid"');
  return `payload:\n${lines.join('\n')}\n`;
}

function buildExportYaml(state) {
  const lines = ['# RouteHUD Exported Per-App Rules (mihomo / Clash Meta)', 'rules:'];
  for (const [k, t] of Object.entries(state.app_routes || {})) {
    if (t.kind === 'direct') lines.push(`  - ${JSON.stringify(`${fmtRule(k)},DIRECT`)}`);
    else if (t.kind === 'node') lines.push(`  - ${JSON.stringify(`${fmtRule(k)},${t.name}`)}`);
  }
  if (lines.length === 2) lines.push('  # 当前尚未绑定任何应用规则');
  return lines.join('\n') + '\n';
}

function isLanIp(ip = '') {
  if (!ip) return false;
  const low = ip.toLowerCase();
  if (
    low.startsWith('127.') ||
    low.startsWith('10.') ||
    low.startsWith('192.168.') ||
    low.startsWith('169.254.') ||
    low === '::1' ||
    low.startsWith('fc') ||
    low.startsWith('fd') ||
    low.startsWith('fe80:')
  ) {
    return true;
  }
  if (low.startsWith('172.')) {
    const o = parseInt(low.split('.')[1], 10);
    return o >= 16 && o <= 31;
  }
  return false;
}

const GROUP_TYPES = new Set(['Selector', 'URLTest', 'Fallback', 'LoadBalance', 'Relay', 'Direct', 'Reject', 'RejectDrop', 'Compatible', 'Pass', 'PassRule']);
const INFO_NODE_RE = /剩余流量|套餐到期|重置流量|官网|防失联|维护|PASS-RULE/;

function summarizeProxies(val) {
  const nodes = [];
  const groups = [];
  let has_rl_default = false;
  let rl_default_now = null;
  let rl_default_proxy_group = null;
  let rl_default_group_choices = [];
  let rl_slot_count = 0;

  const map = val.proxies || {};
  for (const [name, info] of Object.entries(map)) {
    const ptype = info.type || '';
    if (name === 'RL-Default') {
      has_rl_default = ptype === 'Selector';
      rl_default_now = info.now || null;
      for (const s of info.all || []) {
        if (s !== 'DIRECT' && s !== 'REJECT') {
          rl_default_proxy_group = s;
          break;
        }
      }
      continue;
    }
    if (/^RL-Slot-\d+$/.test(name)) {
      const slot = Number(name.slice('RL-Slot-'.length));
      if (ptype === 'Selector' && slot >= 1 && slot <= SLOT_COUNT && name === 'RL-Slot-' + slot) rl_slot_count++;
      continue;
    }
    if (name === 'GLOBAL' || name === 'DIRECT' || name === 'REJECT') continue;
    if (GROUP_TYPES.has(ptype)) {
      if (['Selector', 'URLTest', 'Fallback', 'LoadBalance'].includes(ptype)) groups.push(name);
    } else if (!INFO_NODE_RE.test(name)) {
      nodes.push(name);
    }
  }

  if (rl_default_proxy_group && map[rl_default_proxy_group]?.all) {
    rl_default_group_choices = map[rl_default_proxy_group].all.filter(
      (n) => n !== 'DIRECT' && n !== 'REJECT' && !INFO_NODE_RE.test(n)
    );
  }

  let cur = rl_default_now;
  let depth = 0;
  while (cur && map[cur] && map[cur].now && depth < 6) {
    cur = map[cur].now;
    depth++;
  }
  nodes.sort();
  groups.sort();
  return {
    nodes,
    groups,
    has_rl_default,
    rl_default_now,
    rl_default_proxy_group,
    rl_default_group_choices,
    rl_default_leaf_node: cur || null,
    rl_slot_count,
  };
}

async function readFallbackRules(ctrl) {
  const pending = fallbackRules;
  if (pending?.identity === ctrl.identity && Date.now() < pending.until) return pending.result;
  const result = mihomoReq(ctrl, 'GET', '/rules').then(data => Array.isArray(data.rules) ? data.rules : []);
  const snapshot = { identity: ctrl.identity, until: Date.now() + 8000, result };
  fallbackRules = snapshot;
  result.catch(() => { if (fallbackRules === snapshot) fallbackRules = null; });
  return result;
}

function readJson(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let data = '';
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > maxBytes) {
        req.destroy();
        return reject(new Error('请求体过大'));
      }
      data += c;
    });
    req.on('error', reject);
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); } catch (e) { reject(e); }
    });
  });
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  try {
    // 轻量回环防护：校验 Host 防 DNS Rebinding；校验写接口 Origin 与 Content-Type 防跨站 CSRF
    const hostHeader = (req.headers.host || '').toLowerCase();
    if (hostHeader && hostHeader !== `127.0.0.1:${PORT}` && hostHeader !== `localhost:${PORT}`) {
      return sendJson(res, 403, { error: 'Forbidden Host' });
    }
    if (req.method === 'POST') {
      const origin = (req.headers.origin || '').toLowerCase();
      if (origin && origin !== `http://127.0.0.1:${PORT}` && origin !== `http://localhost:${PORT}`) {
        return sendJson(res, 403, { error: 'Forbidden Origin' });
      }
      const ct = (req.headers['content-type'] || '').toLowerCase();
      if (!ct.includes('application/json')) {
        return sendJson(res, 415, { error: 'Content-Type must be application/json' });
      }
    }

    const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
    const p = url.pathname;

    if (p === '/health') {
      return sendJson(res, 200, { service: 'RouteHUD', ok: true, version: '0.5-preview' });
    }
    if (p === '/rules/direct.yaml') {
      res.writeHead(200, { 'Content-Type': 'text/yaml; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(buildDirectYaml(getPublishedState()));
    }
    const slotMatch = p.match(/^\/rules\/slot-(\d+)\.yaml$/);
    if (slotMatch) {
      const idx = parseInt(slotMatch[1], 10);
      if (idx >= 1 && idx <= SLOT_COUNT) {
        res.writeHead(200, { 'Content-Type': 'text/yaml; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end(buildSlotYaml(getPublishedState(), idx));
      }
    }

    if (p === '/' || p === '/index.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY' });
      return res.end(fs.readFileSync(HTML_PATH, 'utf8').replace('__ROUTEHUD_SETUP_TOKEN__', setupToken));
    }

    // Sparkle determines the override type from the URL suffix and expects plain script text.
    if (p === '/RouteHUD.js' && ['GET', 'HEAD'].includes(req.method)) {
      const script = fs.readFileSync(OVERRIDE_PATH);
      res.writeHead(200, {
        'Content-Type': 'text/javascript; charset=utf-8',
        'Content-Length': script.length,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      return res.end(req.method === 'HEAD' ? undefined : script);
    }

    if (p === '/api/override-script' && req.method === 'GET') {
      return sendJson(res, 200, { script: fs.readFileSync(OVERRIDE_PATH, 'utf8') });
    }

    if (p === '/api/export-ruleset' && req.method === 'GET') {
      return sendJson(res, 200, { yaml: buildExportYaml(loadState()) });
    }

    if (p === '/api/hud/hidden' && req.method === 'GET') {
      const state = loadState();
      return sendJson(res, 200, {
        hidden_apps: state.hidden_apps,
        hud_enabled: state.hud_enabled,
        hud_scope: state.hud_scope,
      });
    }
    if (p === '/api/hud/settings' && req.method === 'GET') {
      const state = loadState();
      return sendJson(res, 200, {
        hud_enabled: state.hud_enabled,
        hud_scope: state.hud_scope,
        hidden_apps: state.hidden_apps,
      });
    }
    if (p === '/api/hud/settings' && req.method === 'POST') {
      const body = await readJson(req);
      const { enabled, scope } = body || {};
      if (enabled !== undefined && typeof enabled !== 'boolean') {
        return sendJson(res, 400, { error: 'enabled 必须是布尔值' });
      }
      if (scope !== undefined && scope !== 'active' && scope !== 'all') {
        return sendJson(res, 400, { error: 'scope 仅支持 active 或 all' });
      }
      const next = await withStateLock(() => {
        const state = loadState();
        let changed = false;
        if (typeof enabled === 'boolean' && state.hud_enabled !== enabled) {
          state.hud_enabled = enabled;
          changed = true;
        }
        if ((scope === 'active' || scope === 'all') && state.hud_scope !== scope) {
          state.hud_scope = scope;
          changed = true;
        }
        if (changed) saveState(state);
        return { hud_enabled: state.hud_enabled, hud_scope: state.hud_scope, hidden_apps: state.hidden_apps };
      });
      if (enabled === true) launchCapsuleIfStopped();
      return sendJson(res, 200, next);
    }
    if (p === '/api/hud/hidden' && req.method === 'POST') {
      const { processName, hidden } = await readJson(req);
      if (!validHudApp(processName) || typeof hidden !== 'boolean') {
        return sendJson(res, 400, { error: '请填写应用的进程名，如 WINWORD.exe' });
      }
      const apps = await withStateLock(() => {
        const state = loadState();
        const name = processName.toLowerCase();
        if (state.hidden_apps.includes(name) !== hidden) {
          if (hidden) state.hidden_apps.push(name);
          else state.hidden_apps = state.hidden_apps.filter(app => app !== name);
          saveState(state);
        }
        return state.hidden_apps;
      });
      return sendJson(res, 200, { hidden_apps: apps });
    }

    if (p === '/api/clients' && req.method === 'GET') {
      const ctrl = await resolveController(loadState());
      return sendJson(res, 200, { clients: ctrl.clients, activeUrl: ctrl.baseUrl, activeName: ctrl.clientName });
    }

    if ((p === '/api/clients/select' || p === '/api/controller') && req.method === 'POST') {
      const input = await readJson(req);
      if (p === '/api/controller') input.clientId = input.controllerUrl ? 'custom' : 'auto';
      try {
        const result = await withStateLock(() => selectController(input));
        return sendJson(res, 200, { ok: true, ...result });
      } catch (e) {
        return sendJson(res, 400, { error: e.message.startsWith('HTTP 401') ? '控制器密钥不正确。' : e.message });
      }
    }

    if (p === '/api/clients/auto-setup' && req.method === 'POST') {
      if (!hostHeader || req.headers.origin !== 'http://' + hostHeader ||
          req.headers['x-routehud-setup'] !== setupToken) {
        return sendJson(res, 403, { error: '请刷新本机 RouteHUD 面板再试。' });
      }
      const { step, clientId } = await readJson(req);
      if (step === 'cancel') {
        installer.cancel(clientId);
        return sendJson(res, 200, setupStatus(true));
      }
      if (step === 'bind') {
        if (!installerClients(process.env.APPDATA, process.env.USERPROFILE).some(c => c.id === clientId)) {
          return sendJson(res, 400, { error: '未找到此客户端支持的配置目录。' });
        }
        try {
          await installer.start(clientId);
          return sendJson(res, 200, setupStatus(true));
        } catch {
          return sendJson(res, 409, { error: '请检查当前订阅和其他待安装任务。无法识别配置时可使用手动导入。' });
        }
      }
      if (step === 'unbind') {
        if (!installerClients(process.env.APPDATA, process.env.USERPROFILE).some(c => c.id === clientId)) {
          return sendJson(res, 400, { error: '未找到此客户端支持的配置目录。' });
        }
        try {
          await installer.startUninstall(clientId);
          return sendJson(res, 200, setupStatus(true));
        } catch {
          return sendJson(res, 409, { error: '请先取消正在等待的操作，或检查客户端配置目录权限。' });
        }
      }
      if (step !== 'controller' || clientId !== 'flclash' || installer.status()?.status === 'waiting') {
        return sendJson(res, 400, { error: '请选择有效客户端并先完成待安装任务。' });
      }
      const child = spawn(process.execPath, ['--no-warnings', path.join(__dirname, 'enable-flclash-controller.mjs')],
        { detached: true, stdio: 'ignore', windowsHide: true });
      child.on('error', () => {});
      child.unref();
      return sendJson(res, 200, { message: '已启动 FlClash 控制器配置向导。' });
    }

    if (p === '/api/app/shutdown' && req.method === 'POST') {
      if (!hostHeader || req.headers.origin !== 'http://' + hostHeader ||
          req.headers['x-routehud-setup'] !== setupToken) {
        return sendJson(res, 403, { error: '请刷新本机 RouteHUD 面板再试。' });
      }
      sendJson(res, 200, { ok: true, message: 'RouteHUD 后台服务正在停止…' });
      setTimeout(() => {
        try { server.close(); } catch {}
        process.exit(0);
      }, 200);
      return;
    }

    if (p === '/api/update/status' && req.method === 'GET') {
      const force = url.searchParams.get('force') === '1';
      const data = force ? await updater.check(true) : updater.getStatus();
      return sendJson(res, 200, data);
    }

    if (p === '/api/update/apply' && req.method === 'POST') {
      if (!hostHeader || req.headers.origin !== 'http://' + hostHeader ||
          req.headers['x-routehud-setup'] !== setupToken) {
        return sendJson(res, 403, { error: '请刷新本机 RouteHUD 面板再试。' });
      }
      try {
        const data = await updater.apply();
        return sendJson(res, 200, data);
      } catch (e) {
        return sendJson(res, 400, { error: e.message || '自动更新失败' });
      }
    }

    // Follow the real MATCH selector. A stale UI may not write into a different profile.
    if (p === '/api/default-node' && req.method === 'POST') {
      const { nodeName, group, client } = await readJson(req);
      if (typeof nodeName !== 'string' || !nodeName) return sendJson(res, 400, { error: '请指定节点或策略' });
      const result = await withStateLock(async () => {
        const state = loadState();
        const ctrl = await resolveController(state, true);
        if (client && client !== ctrl.identity) return { error: '客户端已切换，请重新选择。' };
        const [cfg, proxies, data] = await Promise.all([
          mihomoReq(ctrl, 'GET', '/configs'),
          mihomoReq(ctrl, 'GET', '/proxies'),
          mihomoReq(ctrl, 'GET', '/rules'),
        ]);
        const summary = summarizeProxies(proxies);
        const fallback = getFallbackSelection(proxies.proxies || {}, cfg.mode, data.rules || [], summary.has_rl_default);
        const choice = fallback?.choices.find(item => item.name === nodeName);
        if (!choice || (group ? group !== fallback.group : !fallback.strict)) {
          return { error: '当前兜底组或可选策略已变化，请刷新后重新选择。' };
        }
        await mihomoReq(ctrl, 'PUT', '/proxies/' + encodeURIComponent(choice.group), { name: choice.name });
        if (choice.parent) {
          await mihomoReq(ctrl, 'PUT', '/proxies/' + encodeURIComponent(choice.parent), { name: choice.group });
        }
        if (fallback.strict) {
          state.default_mode = choice.kind === 'direct' ? 'direct' : 'proxy';
          saveState(state);
        }
        ipEpoch++;
        ipCache.checkedAt = 0;
        fallbackRules = null;
        return { message: '兜底策略已切换为 ' + choice.name, group: fallback.group, node: choice.name };
      });
      return sendJson(res, result.error ? 409 : 200, result);
    }

    if (p === '/api/nodes/stop' && req.method === 'POST') {
      if (nodeTest?.running) nodeTest.abort.abort();
      return sendJson(res, 200, { ok: true });
    }

    if (p === '/api/nodes/delay' && req.method === 'POST') {
      const { nodes, purity = false } = await readJson(req);
      const ctrl = await resolveController(loadState(), purity === true);
      setActiveIdentity(ctrl);
      const available = summarizeProxies(await mihomoReq(ctrl, 'GET', '/proxies')).nodes;
      const list = Array.isArray(nodes) && nodes.length ? [...new Set(nodes)] : available;
      if (!list.length || list.some(name => !available.includes(name))) {
        return sendJson(res, 400, { error: '没有可测试的节点，或节点列表已变化。' });
      }
      if (ctrl.identity !== activeIdentity) return sendJson(res, 409, { error: '客户端已切换' });
      if (nodeTest?.running) return sendJson(res, 409, { error: '已有检测任务正在进行' });
      if (purity === true) {
        hudProbe.reset();
        nodeTest = { running: true, total: list.length, completed: 0, failed: 0, message: '', abort: new AbortController() };
        for (const name of list) {
          nodePurityCache.set(name, { pending: true });
          nodeDelayCache.delete(name);
        }
        void runNodeTest(ctrl, list, nodeTest);
        return sendJson(res, 202, { test: testProgress() });
      }
      const results = Object.create(null);
      const epoch = ipEpoch;
      await probeNodes(list, name => measureDelay(ctrl, name), (name, ms) => {
        results[name] = typeof ms === 'number' ? ms : null;
        if (epoch === ipEpoch && !nodeTest?.running) nodeDelayCache.set(name, { delay: results[name], testedAt: Date.now() });
      }, new AbortController().signal);
      return sendJson(res, 200, { delays: results });
    }

    // IPPure 纯净度检测（请求开始即记录代次，防止切换客户端/节点后旧回包写回）
    if (p === '/api/ip-check' && req.method === 'GET') {
      const force = url.searchParams.get('force') === '1';
      const state = loadState();
      const ctrl = await resolveController(state);
      setActiveIdentity(ctrl);
      const reqEpoch = ipEpoch;
      let nodeKey = 'unknown';
      try {
        const prox = summarizeProxies(await mihomoReq(ctrl, 'GET', '/proxies'));
        nodeKey = prox.rl_default_leaf_node || prox.rl_default_now || 'default';
      } catch (e) { return sendJson(res, 503, { error: e.message }); }

      const fresh = !force && ipCache.data && ipCache.nodeKey === nodeKey && Date.now() - ipCache.checkedAt < 5 * 60 * 1000;
      if (fresh) return sendJson(res, 200, { node: nodeKey, cached: true, ...ipCache.data });

      try {
        const data = await runPurityCheck(ctrl);
        if (reqEpoch === ipEpoch) {
          ipCache = { checkedAt: Date.now(), nodeKey, data, error: null };
        }
        if (reqEpoch !== ipEpoch) return sendJson(res, 409, { error: '客户端已切换' });
        return sendJson(res, 200, { node: nodeKey, cached: false, ...data });
      } catch (e) {
        ipCache.error = e.message;
        return sendJson(res, 502, { error: e.message, node: nodeKey });
      }
    }

    if (p === '/api/status' && req.method === 'GET') {
      const state = loadState();
      const ctrl = await resolveController(state, url.searchParams.get('rescan') === '1');
      setActiveIdentity(ctrl);
      const usedSlots = Object.keys(state.slots || {}).length;
      const nodeDelays = Object.fromEntries([...nodeDelayCache.entries()].map(([k, v]) => [k, v.delay]));
      const nodePurities = Object.fromEntries(
        [...nodePurityCache.entries()].map(([k, v]) => [k, { ip: v.ip, fraudScore: v.fraudScore, purityScore: v.purityScore, envLabel: v.envLabel, envLevel: v.envLevel, pending: v.pending, error: v.error }])
      );

      try {
        const ver = await mihomoReq(ctrl, 'GET', '/version');
        if (typeof ver.version !== 'string' || !ver.version) throw new Error('控制器版本响应无效。');
        const [cfg, proxies] = await Promise.all([
          mihomoReq(ctrl, 'GET', '/configs').catch(() => ({})),
          mihomoReq(ctrl, 'GET', '/proxies').catch(() => ({})),
        ]);
        const prox = summarizeProxies(proxies);
        const rules = cfg.mode === 'rule' ? await readFallbackRules(ctrl).catch(() => []) : [];
        const fallback = getFallbackSelection(proxies.proxies || {}, cfg.mode, rules, prox.has_rl_default);
        const overrideReady = prox.has_rl_default && prox.rl_slot_count === SLOT_COUNT;
        const mode = cfg.mode || ctrl.fallbackMode;
        if (overrideReady && ctrl.ownerId && ctrl.identity === activeIdentity) installer.verify(ctrl.ownerId);
        if (ctrl.identity === activeIdentity) routingReady = overrideReady && mode === 'rule';
        const hud = url.searchParams.get('hud') === '1' && !req.headers.origin && !req.headers['sec-fetch-site'];
        let exits;
        if (hud && ctrl.identity === activeIdentity) {
          const proc = (url.searchParams.get('process') || '').toLowerCase();
          const key = Object.keys(state.app_routes).find(name => name.toLowerCase() === proc);
          const fixed = key && routingReady && !pendingApps.has(key) && !state.route_drafts[key]
            ? state.app_routes[key] : null;
          const targets = [fallback?.leaf, fixed?.kind === 'node' && fixed.name];
          exits = hudProbe.read(ctrl, targets.filter(name => prox.nodes.includes(name)), nodePurityCache);
        }
        return sendJson(res, 200, {
          connected: true,
          hud_exits: exits,
          client_identity: ctrl.identity,
          selection_mode: ctrl.mode, detection_status: 'connected',
          error: null,
          client_name: ctrl.clientName,
          controller_url: ctrl.baseUrl,
          controller_source: ctrl.source,
          has_secret: !!ctrl.secret,
          version: ver.version || null,
          mode,
          tun_enable: cfg.tun?.enable ?? ctrl.fallbackTun,
          override_ready: overrideReady,
          app_nodes: overrideReady ? getAppNodes(proxies.proxies || {}, prox.nodes, SLOT_COUNT) : [],
          fallback,
          rl_default_now: prox.rl_default_now,
          rl_default_proxy_group: prox.rl_default_proxy_group,
          rl_default_group_choices: prox.rl_default_group_choices,
          rl_default_leaf_node: prox.rl_default_leaf_node,
          rl_slot_count: prox.rl_slot_count,
          used_slots: usedSlots,
          default_mode: state.default_mode || 'proxy',
          nodes: prox.nodes,
          groups: prox.groups,
          setup: setupStatus(),
          app_version: APP_VERSION,
          repo_url: REPO_URL,
          update_info: updater.getStatus(),
          hud_enabled: state.hud_enabled,
          hud_scope: state.hud_scope,
          hidden_apps: state.hidden_apps,
          node_test: testProgress(),
          node_delays: hud ? undefined : nodeDelays,
          node_purities: hud ? undefined : nodePurities,
          clients: ctrl.clients,
        });
      } catch (e) {
        if (ctrl.identity === activeIdentity) routingReady = false;
        return sendJson(res, 200, {
          connected: false,
          selection_mode: ctrl.mode,
          detection_status: e.message.startsWith('HTTP 401') ? 'auth' : ctrl.status === 'ready' ? 'offline' : ctrl.status,
          error: e.message.startsWith('HTTP 401') ? '控制器密钥不正确，请重新输入。' : e.message,
          client_name: ctrl.clientName,
          controller_url: ctrl.baseUrl,
          controller_source: ctrl.source,
          has_secret: !!ctrl.secret,
          version: null,
          mode: ctrl.fallbackMode,
          tun_enable: ctrl.fallbackTun,
          override_ready: false,
          app_nodes: [],
          fallback: null,
          rl_default_now: null,
          rl_default_proxy_group: null,
          rl_default_group_choices: [],
          rl_default_leaf_node: null,
          rl_slot_count: 0,
          used_slots: usedSlots,
          default_mode: state.default_mode || 'proxy',
          nodes: [],
          groups: [],
          setup: setupStatus(),
          app_version: APP_VERSION,
          repo_url: REPO_URL,
          update_info: updater.getStatus(),
          hud_enabled: state.hud_enabled,
          hud_scope: state.hud_scope,
          hidden_apps: state.hidden_apps,
          node_test: testProgress(),
          node_delays: nodeDelays,
          node_purities: nodePurities,
          clients: ctrl.clients,
        });
      }
    }

    if (p === '/api/apps' && req.method === 'GET') {
      const state = loadState();
      const ctrl = await resolveController(state);
      setActiveIdentity(ctrl);
      const data = await mihomoReq(ctrl, 'GET', '/connections');
      if (ctrl.identity !== activeIdentity) return sendJson(res, 409, { error: '客户端已切换' });
      const map = new Map();
      const routeKeys = new Map([...Object.keys(state.app_routes), ...Object.keys(state.route_drafts)]
        .map(name => [name.toLowerCase(), name]));

      for (const c of data.connections || []) {
        const m = c.metadata || {};
        const processName = m.process || (m.processPath ? m.processPath.split(/[\\/]/).pop() : '') || '未知进程';
        const name = routeKeys.get(processName.toLowerCase()) || processName;
        if (!map.has(name)) {
          map.set(name, {
            process_path: m.processPath || '',
            active_connections: 0,
            upload_bytes: 0,
            download_bytes: 0,
            outbounds: new Set(),
            nonLanOutbounds: new Set(),
            rules: new Set(),
            hosts: new Set(),
          });
        }
        const acc = map.get(name);
        if (!acc.process_path && m.processPath) acc.process_path = m.processPath;
        acc.active_connections++;
        acc.upload_bytes += c.upload || 0;
        acc.download_bytes += c.download || 0;
        const ob = (c.chains && c.chains[0]) || 'UNKNOWN';
        acc.outbounds.add(ob);
        if (!isLanIp(m.destinationIP)) {
          acc.nonLanOutbounds.add(ob);
          if (!matchesAppRule(state.app_routes[name], state.slots || {}, c)) acc.ruleMiss = true;
        }
        if (c.rule) acc.rules.add(c.rulePayload ? `${c.rule}(${c.rulePayload})` : c.rule);
        const h = m.host || m.destinationIP;
        if (h && acc.hosts.size < 6) acc.hosts.add(h);
      }

      for (const [k, acc] of map) {
        if (k !== '未知进程' && !seenApps.has(k)) seenApps.set(k, acc.process_path);
      }
      for (const k of new Set([...Object.keys(state.app_routes), ...Object.keys(state.route_drafts)])) {
        if (!map.has(k)) {
          map.set(k, { process_path: seenApps.get(k) || '', active_connections: 0, upload_bytes: 0, download_bytes: 0, outbounds: new Set(), nonLanOutbounds: new Set(), rules: new Set(), hosts: new Set() });
        }
      }
      for (const [k, pp] of seenApps) {
        if (!map.has(k) && !routeKeys.has(k.toLowerCase())) {
          map.set(k, { process_path: pp, active_connections: 0, upload_bytes: 0, download_bytes: 0, outbounds: new Set(), nonLanOutbounds: new Set(), rules: new Set(), hosts: new Set() });
        }
      }

      const items = [...map.entries()].map(([process_name, acc]) => {
        const configured = state.app_routes?.[process_name] || { kind: 'default' };
        const nonLan = [...acc.nonLanOutbounds];
        let leak_warning = null;
        if (routingReady && nonLan.length > 1) {
          leak_warning = `混合走向：同时走了 ${nonLan.join(' / ')}`;
        } else if (routingReady && nonLan.length === 1) {
          const only = nonLan[0];
          if (configured.kind === 'direct' && only !== 'DIRECT') leak_warning = `预期直连，实际走了 ${only}`;
          else if (configured.kind === 'node' && only !== configured.name) leak_warning = `预期 ${configured.name}，实际走了 ${only}`;
          else if (configured.kind === 'default' && state.default_mode === 'proxy' && only === 'DIRECT') leak_warning = '默认走代理，但有非局域网流量走了直连';
        }
        return {
          process_name,
          display_name: resolveFriendlyName(process_name, acc.process_path),
          process_path: acc.process_path,
          active_connections: acc.active_connections,
          upload_bytes: acc.upload_bytes,
          download_bytes: acc.download_bytes,
          actual_outbounds: [...acc.outbounds],
          observed_outbounds: nonLan,
          fixed_rule_matched: nonLan.length ? !acc.ruleMiss : null,
          hit_rules: [...acc.rules],
          sample_hosts: [...acc.hosts],
          configured_route: configured,
          draft_route: state.route_drafts[process_name] || null,
          pending_apply: pendingApps.has(process_name),
          leak_warning,
        };
      });

      items.sort((a, b) => {
        const ab = a.configured_route.kind !== 'default' ? 1 : 0;
        const bb = b.configured_route.kind !== 'default' ? 1 : 0;
        return bb - ab || b.active_connections - a.active_connections || a.display_name.localeCompare(b.display_name);
      });
      return sendJson(res, 200, items);
    }

    if (p === '/api/app-route' && req.method === 'POST') {
      const { processName, target, closeExisting, draft, client } = await readJson(req);
      if (
        typeof processName !== 'string' ||
        !processName.trim() ||
        processName === '未知进程' ||
        /[\r\n,]/.test(processName)
      ) {
        return sendJson(res, 400, { error: '无效进程名（不能包含换行或逗号）' });
      }
      const requestedProc = processName.trim();
      const kind = target?.kind;
      if (kind !== 'default' && kind !== 'direct' && kind !== 'node') {
        return sendJson(res, 400, { error: '无效路由类型（需为 default / direct / node）' });
      }
      if (kind === 'node' && (typeof target.name !== 'string' || !target.name.trim() || /[\r\n]/.test(target.name))) {
        return sendJson(res, 400, { error: '无效节点名称' });
      }

      const result = await withStateLock(async () => {
        const prevState = loadState();
        const nextState = JSON.parse(JSON.stringify(prevState));
        const cleanProc = [...Object.keys(prevState.app_routes), ...Object.keys(prevState.route_drafts)]
          .find(key => key.toLowerCase() === requestedProc.toLowerCase()) || requestedProc;
        const ctrl = await resolveController(prevState);
        if (client && client !== ctrl.identity) return { error: '客户端已切换，请重新选择。' };
        if (draft === true) {
          // A draft must never enter a rule provider before its slot has been assigned.
          if (kind === 'default') delete nextState.route_drafts[cleanProc];
          else nextState.route_drafts[cleanProc] = kind === 'node' ? { kind, name: target.name } : { kind };
          saveState(nextState);
          return { applied: false, draft: true, cleared: kind === 'default',
            message: kind === 'default' ? '已取消待启用策略' : '已保存，请启用应用分流后应用。' };
        }
        delete nextState.route_drafts[cleanProc];

        if (kind === 'node') {
          const proxies = await mihomoReq(ctrl, 'GET', '/proxies');
          const summary = summarizeProxies(proxies);
          if (summary.has_rl_default && summary.rl_slot_count === SLOT_COUNT &&
              !getAppNodes(proxies.proxies || {}, summary.nodes, SLOT_COUNT).includes(target.name)) {
            return { error: '当前固定节点槽位没有这个节点，请刷新面板或更新 RouteHUD 覆写。' };
          }
        }

        // 切换前先快照目标应用的旧连接 ID，避免切换后误杀新建连接
        let oldConnIds = [];
        if (closeExisting) {
          const preConns = await mihomoReq(ctrl, 'GET', '/connections').catch(() => ({ connections: [] }));
          for (const c of preConns.connections || []) {
            const m = c.metadata || {};
            if (
              (m.process || '').toLowerCase() === cleanProc.toLowerCase() ||
              (m.processPath || '').toLowerCase() === cleanProc.toLowerCase()
            ) {
              oldConnIds.push(c.id);
            }
          }
        }

        if (kind === 'default') delete nextState.app_routes[cleanProc];
        else if (kind === 'direct') nextState.app_routes[cleanProc] = { kind: 'direct' };
        else nextState.app_routes[cleanProc] = { kind: 'node', name: target.name };
        syncSlots(nextState);
        // 先保存用户的期望配置到磁盘
        saveState(nextState);

        const notes = [];
        let refreshFailed = false;
        try {
          const [cfg, prox] = await Promise.all([
            mihomoReq(ctrl, 'GET', '/configs').catch(() => ({})),
            mihomoReq(ctrl, 'GET', '/proxies'),
          ]);
          const summary = summarizeProxies(prox);

          if (cfg.mode && cfg.mode !== 'rule') {
            refreshFailed = true;
            notes.push(`已保存，待应用：当前客户端处于 ${cfg.mode} 模式，请先切换为规则模式`);
          } else if (!summary.has_rl_default || summary.rl_slot_count < SLOT_COUNT) {
            refreshFailed = true;
            notes.push(`已保存，待应用：需完整的 RL-Default 与 ${SLOT_COUNT} 个槽位（当前 ${summary.rl_slot_count} 个）`);
          } else {
            // === 三阶段安全槽位发布（彻底关闭新规则指旧节点 / 旧规则指新节点的错路由窗口） ===
            // 找出被复用（节点发生变化）的槽位
            const reusedSlots = [];
            for (let i = 1; i <= SLOT_COUNT; i++) {
              const k = String(i);
              if (prevState.slots[k] && nextState.slots[k] && prevState.slots[k] !== nextState.slots[k]) {
                reusedSlots.push(i);
              } else if (!prevState.slots[k] && nextState.slots[k]) {
                reusedSlots.push(i);
              }
            }

            // 阶段 1：先把被复用/新占用的槽位规则清空并确认刷新，确保此时没有任何流量命中该槽
            if (reusedSlots.length) {
              const staging = JSON.parse(JSON.stringify(getPublishedState()));
              for (const idx of reusedSlots) delete staging.slots[String(idx)];
              publishedState = staging;
              for (const idx of reusedSlots) {
                if (refreshFailed) break;
                await mihomoReq(ctrl, 'PUT', `/providers/rules/rl-slot-${idx}`).catch((e) => {
                  refreshFailed = true;
                  notes.push(`清空槽位 rl-slot-${idx} 失败: ${e.message}`);
                });
              }
            }

            // 阶段 2：在槽位为空的安全窗口内切换槽位节点；任一切换失败立刻中止（不会发布新规则！）
            if (!refreshFailed) {
              for (const [slotKey, nodeName] of Object.entries(nextState.slots)) {
                if (refreshFailed) break;
                await mihomoReq(ctrl, 'PUT', `/proxies/${encodeURIComponent(`RL-Slot-${slotKey}`)}`, { name: nodeName })
                  .catch((e) => {
                    refreshFailed = true;
                    notes.push(`切换槽位 RL-Slot-${slotKey} 失败: ${e.message}`);
                  });
              }
            }

            // 阶段 3：节点全部确认就位后，再把新规则集发布到 publishedState 并刷新
            if (!refreshFailed) {
              publishedState = JSON.parse(JSON.stringify(nextState));
              await mihomoReq(ctrl, 'PUT', '/providers/rules/rl-direct').catch((e) => {
                refreshFailed = true;
                notes.push(`刷新 rl-direct 失败: ${e.message}`);
              });
              for (let i = 1; !refreshFailed && i <= SLOT_COUNT; i++) {
                await mihomoReq(ctrl, 'PUT', `/providers/rules/rl-slot-${i}`).catch((e) => {
                  refreshFailed = true;
                  notes.push(`刷新 rl-slot-${i} 失败: ${e.message}`);
                });
              }
            }

            // 阶段 4：全部成功后才断开旧连接
            if (!refreshFailed && closeExisting && oldConnIds.length) {
              let closed = 0;
              for (const id of oldConnIds) {
                await mihomoReq(ctrl, 'DELETE', `/connections/${encodeURIComponent(id)}`).then(() => closed++).catch(() => {});
              }
              if (closed) notes.push(`已断开 ${closed} 条旧连接`);
            }
          }
        } catch (e) {
          refreshFailed = true;
          notes.push(`已保存，待应用：无法连接代理客户端控制器 (${e.message})`);
        }

        if (refreshFailed) pendingApps.add(cleanProc);
        else pendingApps.delete(cleanProc);

        return {
          applied: !refreshFailed,
          message: notes.length ? notes.join('；') : '已更新并热刷新规则',
        };
      });
      return sendJson(res, result.error ? 409 : 200, result);
    }

    if (p === '/api/default-mode' && req.method === 'POST') {
      const { mode } = await readJson(req);
      if (mode !== 'proxy' && mode !== 'direct') {
        return sendJson(res, 400, { error: 'mode 必须是 proxy 或 direct' });
      }
      const result = await withStateLock(async () => {
        const state = loadState();
        const ctrl = await resolveController(state);
        const prox = summarizeProxies(await mihomoReq(ctrl, 'GET', '/proxies'));
        if (!prox.has_rl_default) throw new Error('未检测到 RL-Default 分组，请先启用覆写脚本');
        const target = mode === 'direct' ? 'DIRECT' : prox.rl_default_proxy_group || prox.groups[0];
        // 先让内核切换成功，再写本地状态
        await mihomoReq(ctrl, 'PUT', '/proxies/RL-Default', { name: target });
        state.default_mode = mode;
        saveState(state);
        ipCache.checkedAt = 0;
        return { message: `默认兜底已切换为：${target}` };
      });
      return sendJson(res, 200, result);
    }

    if (p === '/api/mihomo-mode' && req.method === 'POST') {
      const { mode } = await readJson(req);
      const ctrl = await resolveController(loadState());
      await mihomoReq(ctrl, 'PATCH', '/configs', { mode });
      return sendJson(res, 200, { ok: true });
    }

    if (p === '/api/close-conns' && req.method === 'POST') {
      const { processName } = await readJson(req);
      if (typeof processName !== 'string' || !processName.trim()) {
        return sendJson(res, 400, { error: '请指定要断连的进程名' });
      }
      const targetProc = processName.trim().toLowerCase();
      const ctrl = await resolveController(loadState());
      const conns = await mihomoReq(ctrl, 'GET', '/connections');
      let closed = 0;
      for (const c of conns.connections || []) {
        const m = c.metadata || {};
        if (
          (m.process || '').toLowerCase() === targetProc ||
          (m.processPath || '').toLowerCase() === targetProc
        ) {
          await mihomoReq(ctrl, 'DELETE', `/connections/${encodeURIComponent(c.id)}`).then(() => closed++).catch(() => {});
        }
      }
      return sendJson(res, 200, { closed });
    }

    res.writeHead(404);
    res.end('Not Found');
  } catch (err) {
    sendJson(res, 500, { error: err.message || String(err) });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`RouteHUD server listening at http://127.0.0.1:${PORT}/`);
});
