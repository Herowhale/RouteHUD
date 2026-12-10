// RouteHUD 本地后端与规则热刷新服务（Node 22+ 零依赖）
// 支持：
//   - 多客户端自动扫描与一键接入：FlClash / Clash Verge Rev / Mihomo Party / Clash Nyanpasu / 自定义 mihomo
//   - IPPure.com 原生纯净度检测（fraudScore / isResidential / isBroadcast / ASN）+ ip-api 兜底
//   - 兜底出口节点切换 + 节点批量测速 (mihomo /delay) + 节点纯净度缓存
//   - 规则集热刷新 (127.0.0.1:17080/rules/*.yaml) + 规则导出 + 友好应用名识别

import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = 17080;
const SLOT_COUNT = 8;

const STATE_PATH = path.join(process.env.APPDATA || '.', 'RouteLens', 'state.json');
const OVERRIDE_PATH = path.resolve(__dirname, '../mihomo-override/flclash-routelens.js');
const HTML_PATH = path.join(__dirname, 'index.html');

const seenApps = new Map();
const friendlyNameCache = new Map();
const pendingMetaPaths = new Set();
const pendingApps = new Set(); // 记录已保存但尚未在内核生效的应用

// 节点测速缓存 & 节点纯净度缓存
const nodeDelayCache = new Map();   // nodeName -> { delay: number|null, testedAt: number }
const nodePurityCache = new Map();  // nodeName -> ipPureResult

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
    execFile('powershell', ['-NoProfile', '-Command', ps], { timeout: 3000, env: { ...process.env, RH_TARGET_PATH: processPath } }, (err, stdout) => {
      pendingMetaPaths.delete(processPath);
      const val = !err && stdout ? stdout.trim() : '';
      friendlyNameCache.set(processPath, val || processName);
    });
  }
  return processName;
}

function defaultState() {
  return {
    active_client: 'flclash',
    controller_url: null,
    secret: null,
    default_mode: 'proxy',
    app_routes: {},
    slots: {},
  };
}

function loadState() {
  try {
    const parsed = JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
    if (!parsed || typeof parsed !== 'object') throw new Error('state root is not object');
    return {
      ...defaultState(),
      ...parsed,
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
  let inTun = false;

  for (const line of raw.split(/\r?\n/)) {
    if (!line.startsWith(' ') && !line.startsWith('\t')) inTun = line.trim() === 'tun:';
    if (inTun) {
      const m = line.trim().match(/^enable:\s*(true|false)/);
      if (m) tun_enable = m[1] === 'true';
      continue;
    }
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
  return { config_path: cfgPath, external_controller, has_secret: !!secret, mode, tun_enable, mixed_port, _secret: secret };
}

function firstExisting(paths) {
  for (const p of paths) if (fs.existsSync(p)) return p;
  return null;
}

function detectAllClients() {
  const appdata = process.env.APPDATA || '';
  const specs = [
    {
      id: 'flclash',
      name: 'FlClash',
      tag: 'mihomo',
      desc: '支持外部控制器自动识别与一键配置接入',
      defaultController: '127.0.0.1:9090',
      canAutoSetup: true,
      candidates: [path.join(appdata, 'com.follow', 'clash', 'config.yaml')],
    },
    {
      id: 'clash-verge-rev',
      name: 'Clash Verge Rev',
      tag: 'mihomo',
      desc: '天然支持外部控制器与全局扩展脚本 (默认 9097)',
      defaultController: '127.0.0.1:9097',
      canAutoSetup: false,
      candidates: [
        path.join(appdata, 'io.github.clash-verge-rev.clash-verge-rev', 'clash-verge.yaml'),
        path.join(appdata, 'io.github.clash-verge-rev.clash-verge-rev', 'config.yaml'),
      ],
    },
    {
      id: 'mihomo-party',
      name: 'Mihomo Party',
      tag: 'mihomo',
      desc: '支持内置覆写脚本与 REST API 热刷新',
      defaultController: '127.0.0.1:9090',
      canAutoSetup: false,
      candidates: [
        path.join(appdata, 'mihomo-party', 'work', 'config.yaml'),
        path.join(appdata, 'mihomo-party', 'config.yaml'),
      ],
    },
    {
      id: 'clash-nyanpasu',
      name: 'Clash Nyanpasu',
      tag: 'mihomo',
      desc: '支持全局覆写脚本与多内核 API',
      defaultController: '127.0.0.1:9090',
      canAutoSetup: false,
      candidates: [path.join(appdata, 'clash-nyanpasu', 'config.yaml')],
    },
  ];

  return specs.map((s) => {
    const cfgPath = firstExisting(s.candidates);
    const meta = cfgPath ? parseClashYamlMeta(cfgPath) : null;
    return {
      id: s.id,
      name: s.name,
      tag: s.tag,
      desc: s.desc,
      canAutoSetup: s.canAutoSetup,
      found: !!meta,
      config_path: meta?.config_path || null,
      external_controller: meta?.external_controller || s.defaultController,
      controller_configured: !!meta?.external_controller,
      has_secret: !!meta?.has_secret,
      mode: meta?.mode || null,
      tun_enable: meta?.tun_enable ?? null,
      mixed_port: meta?.mixed_port || 7890,
      _secret: meta?._secret || '',
    };
  });
}

function normalizeHostPort(raw) {
  let s = (raw || '').trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
  if (s.startsWith(':')) s = '127.0.0.1' + s;
  if (s.startsWith('0.0.0.0:')) s = '127.0.0.1:' + s.slice('0.0.0.0:'.length);
  const [host, portStr] = s.split(':');
  return { host: host || '127.0.0.1', port: parseInt(portStr || '9090', 10) || 9090 };
}

function isLoopbackHost(host) {
  return host === '127.0.0.1' || host === 'localhost' || host === '::1';
}

function validateControllerEndpoint(raw) {
  const { host, port } = normalizeHostPort(raw);
  if (!isLoopbackHost(host)) {
    throw new Error('预览版仅允许连接本机回环控制器（127.0.0.1 / localhost）');
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('控制器端口无效（需为 1~65535）');
  }
  return `${host}:${port}`;
}

function resolveController(state) {
  const clients = detectAllClients();
  const isManual = state.active_client === 'custom' || !!state.controller_url;
  const activeId = state.active_client || 'flclash';

  // 用户显式选中某个客户端时优先使用它，不静默跳转到别的客户端
  const picked = isManual
    ? null
    : clients.find((c) => c.id === activeId) ||
      clients.find((c) => c.found && c.controller_configured) ||
      clients.find((c) => c.found) ||
      clients[0];

  const raw = isManual
    ? state.controller_url || '127.0.0.1:9090'
    : picked?.external_controller || '127.0.0.1:9090';
  const source = isManual ? 'manual' : picked?.id || 'fallback';
  // 自定义地址只使用用户显式填写的密钥，不继承其他客户端检测到的密钥
  const secret = isManual ? (state.secret || '') : (state.secret || picked?._secret || '');
  const { host, port } = normalizeHostPort(raw);

  const publicClients = clients.map(({ _secret, ...rest }) => ({
    ...rest,
    active: !isManual && rest.id === picked?.id,
  }));

  return {
    host,
    port,
    baseUrl: `http://${host}:${port}`,
    secret,
    source,
    clientName: isManual ? '自定义 mihomo' : picked?.name || 'mihomo',
    mixedPort: picked?.mixed_port || 7890,
    fallbackMode: picked?.mode || null,
    fallbackTun: picked?.tun_enable ?? null,
    clients: publicClients,
  };
}

function mihomoReq(ctrl, method, urlPath, bodyObj = null, timeoutMs = 4500) {
  return new Promise((resolve, reject) => {
    if (!isLoopbackHost(ctrl.host) || !Number.isInteger(ctrl.port) || ctrl.port < 1 || ctrl.port > 65535) {
      return reject(new Error(`拒绝向非回环或非法控制器端点发请求: ${ctrl.host}:${ctrl.port}`));
    }
    const payload = bodyObj ? JSON.stringify(bodyObj) : null;
    const headers = {};
    if (ctrl.secret) headers['Authorization'] = `Bearer ${ctrl.secret}`;
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(payload);
    }
    const req = http.request(
      { host: ctrl.host, port: ctrl.port, path: urlPath, method, headers, timeout: timeoutMs },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            if (!data) return resolve({});
            try { resolve(JSON.parse(data)); } catch { resolve({ raw: data }); }
          } else {
            reject(new Error(`HTTP ${res.statusCode}: ${data.slice(0, 200)}`));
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
function queryIpPure() {
  return new Promise((resolve, reject) => {
    const req = https.get(
      'https://my.ippure.com/v1/info',
      { headers: { 'User-Agent': 'RouteHUD/0.4', Accept: 'application/json' }, timeout: 8000 },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => {
          if (res.statusCode !== 200) return reject(new Error(`IPPure HTTP ${res.statusCode}`));
          try {
            const j = JSON.parse(data);
            if (!j.ip) return reject(new Error('IPPure 返回缺少 ip 字段'));
            const fraud = typeof j.fraudScore === 'number' ? j.fraudScore : 0;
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

async function runPurityCheck(proxyPort) {
  try {
    return await queryIpPure();
  } catch {
    return await queryIpApiFallback(proxyPort);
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

const GROUP_TYPES = new Set(['Selector', 'URLTest', 'Fallback', 'LoadBalance', 'Relay', 'Direct', 'Reject', 'RejectDrop', 'Compatible', 'Pass']);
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
      has_rl_default = true;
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
      rl_slot_count++;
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
      return sendJson(res, 200, { service: 'RouteHUD', ok: true, version: '0.4' });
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
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'X-Frame-Options': 'DENY' });
      return res.end(fs.readFileSync(HTML_PATH, 'utf8'));
    }

    if (p === '/api/override-script' && req.method === 'GET') {
      return sendJson(res, 200, { script: fs.readFileSync(OVERRIDE_PATH, 'utf8') });
    }

    if (p === '/api/export-ruleset' && req.method === 'GET') {
      return sendJson(res, 200, { yaml: buildExportYaml(loadState()) });
    }

    if (p === '/api/clients' && req.method === 'GET') {
      const ctrl = resolveController(loadState());
      return sendJson(res, 200, { clients: ctrl.clients, activeUrl: ctrl.baseUrl, activeName: ctrl.clientName });
    }

    if (p === '/api/clients/select' && req.method === 'POST') {
      const { clientId, controllerUrl, secret } = await readJson(req);
      let validatedUrl = null;
      if (!clientId || clientId === 'custom') {
        if (controllerUrl && controllerUrl.trim()) {
          validatedUrl = validateControllerEndpoint(controllerUrl);
        }
      }
      const ctrl = await withStateLock(async () => {
        const state = loadState();
        if (clientId && clientId !== 'custom') {
          state.active_client = clientId;
          state.controller_url = null;
          state.secret = null;
        } else {
          state.active_client = 'custom';
          state.controller_url = validatedUrl;
          state.secret = secret || null;
        }
        saveState(state);
        ipEpoch++;
        ipCache.checkedAt = 0;
        nodeDelayCache.clear();
        nodePurityCache.clear();
        return resolveController(state);
      });
      return sendJson(res, 200, { message: `已切换至 ${ctrl.clientName} (${ctrl.baseUrl})`, baseUrl: ctrl.baseUrl });
    }

    // 页面内一键自动配置 FlClash（严格校验 step，避免未知值误触）
    if (p === '/api/clients/auto-setup' && req.method === 'POST') {
      const { step } = await readJson(req);
      if (step !== 'controller' && step !== 'bind') {
        return sendJson(res, 400, { error: 'step 必须是 controller 或 bind' });
      }
      const scriptFile = step === 'bind' ? 'bind-flclash-script.mjs' : 'enable-flclash-controller.mjs';
      const fullPath = path.join(__dirname, scriptFile);
      const child = spawn(process.execPath, ['--no-warnings', fullPath], { detached: true, stdio: 'ignore', windowsHide: true });
      child.unref();
      return sendJson(res, 200, { message: '已触发自动配置（FlClash 将重启约 3 秒，随后自动重连）' });
    }

    // 设置兜底出口节点（纳入串行锁，缺 RL-Default 代理组时明确报错而不误改其他组）
    if (p === '/api/default-node' && req.method === 'POST') {
      const { nodeName } = await readJson(req);
      if (!nodeName) return sendJson(res, 400, { error: '请指定节点名' });
      const result = await withStateLock(async () => {
        const state = loadState();
        const ctrl = resolveController(state);
        const prox = summarizeProxies(await mihomoReq(ctrl, 'GET', '/proxies'));
        const targetGroup = prox.rl_default_proxy_group;
        if (!targetGroup) throw new Error('未检测到 RL-Default 对应的主代理组，请先启用 RouteHUD 覆写脚本');
        await mihomoReq(ctrl, 'PUT', `/proxies/${encodeURIComponent(targetGroup)}`, { name: nodeName });
        if (prox.has_rl_default && prox.rl_default_now === 'DIRECT') {
          await mihomoReq(ctrl, 'PUT', '/proxies/RL-Default', { name: targetGroup });
          const latest = loadState();
          latest.default_mode = 'proxy';
          saveState(latest);
        }
        ipEpoch++;
        ipCache.checkedAt = 0;
        return { message: `兜底出口已切换为：${nodeName}`, group: targetGroup, node: nodeName };
      });
      return sendJson(res, 200, result);
    }

    // 节点测速（支持单个或批量测速）
    if (p === '/api/nodes/delay' && req.method === 'POST') {
      const { nodes: reqNodes } = await readJson(req);
      const ctrl = resolveController(loadState());
      let list = Array.isArray(reqNodes) && reqNodes.length ? reqNodes : null;
      if (!list) {
        const prox = summarizeProxies(await mihomoReq(ctrl, 'GET', '/proxies'));
        list = prox.nodes;
      }
      const results = {};
      await Promise.all(
        list.map(async (name) => {
          try {
            const r = await mihomoReq(
              ctrl,
              'GET',
              `/proxies/${encodeURIComponent(name)}/delay?timeout=4000&url=${encodeURIComponent('http://www.gstatic.com/generate_204')}`,
              null,
              5000
            );
            const ms = typeof r.delay === 'number' ? r.delay : null;
            nodeDelayCache.set(name, { delay: ms, testedAt: Date.now() });
            results[name] = ms;
          } catch {
            nodeDelayCache.set(name, { delay: null, testedAt: Date.now() });
            results[name] = null;
          }
        })
      );
      return sendJson(res, 200, { delays: results });
    }

    // IPPure 纯净度检测（请求开始即记录代次，防止切换客户端/节点后旧回包写回）
    if (p === '/api/ip-check' && req.method === 'GET') {
      const force = url.searchParams.get('force') === '1';
      const reqEpoch = ipEpoch;
      const state = loadState();
      const ctrl = resolveController(state);
      let nodeKey = 'unknown';
      try {
        const prox = summarizeProxies(await mihomoReq(ctrl, 'GET', '/proxies'));
        nodeKey = prox.rl_default_leaf_node || prox.rl_default_now || 'default';
      } catch {}

      const fresh = !force && ipCache.data && ipCache.nodeKey === nodeKey && Date.now() - ipCache.checkedAt < 5 * 60 * 1000;
      if (fresh) return sendJson(res, 200, { node: nodeKey, cached: true, ...ipCache.data });

      try {
        const data = await runPurityCheck(ctrl.mixedPort || 7890);
        if (reqEpoch === ipEpoch) {
          ipCache = { checkedAt: Date.now(), nodeKey, data, error: null };
          if (nodeKey && nodeKey !== 'DIRECT' && nodeKey !== 'unknown') {
            nodePurityCache.set(nodeKey, data);
          }
        }
        return sendJson(res, 200, { node: nodeKey, cached: false, ...data });
      } catch (e) {
        ipCache.error = e.message;
        return sendJson(res, 502, { error: e.message, node: nodeKey });
      }
    }

    if (p === '/api/status' && req.method === 'GET') {
      const state = loadState();
      const ctrl = resolveController(state);
      const usedSlots = Object.keys(state.slots || {}).length;
      const nodeDelays = Object.fromEntries([...nodeDelayCache.entries()].map(([k, v]) => [k, v.delay]));
      const nodePurities = Object.fromEntries(
        [...nodePurityCache.entries()].map(([k, v]) => [k, { ip: v.ip, fraudScore: v.fraudScore, purityScore: v.purityScore, envLabel: v.envLabel, envLevel: v.envLevel }])
      );

      try {
        const ver = await mihomoReq(ctrl, 'GET', '/version');
        const cfg = await mihomoReq(ctrl, 'GET', '/configs').catch(() => ({}));
        const prox = summarizeProxies(await mihomoReq(ctrl, 'GET', '/proxies').catch(() => ({})));
        return sendJson(res, 200, {
          connected: true,
          error: null,
          client_name: ctrl.clientName,
          controller_url: ctrl.baseUrl,
          controller_source: ctrl.source,
          has_secret: !!ctrl.secret,
          version: ver.version || null,
          mode: cfg.mode || ctrl.fallbackMode,
          tun_enable: cfg.tun?.enable ?? ctrl.fallbackTun,
          override_ready: prox.has_rl_default && prox.rl_slot_count >= SLOT_COUNT,
          rl_default_now: prox.rl_default_now,
          rl_default_proxy_group: prox.rl_default_proxy_group,
          rl_default_group_choices: prox.rl_default_group_choices,
          rl_default_leaf_node: prox.rl_default_leaf_node,
          rl_slot_count: prox.rl_slot_count,
          used_slots: usedSlots,
          default_mode: state.default_mode || 'proxy',
          nodes: prox.nodes,
          groups: prox.groups,
          node_delays: nodeDelays,
          node_purities: nodePurities,
          clients: ctrl.clients,
        });
      } catch (e) {
        return sendJson(res, 200, {
          connected: false,
          error: e.message,
          client_name: ctrl.clientName,
          controller_url: ctrl.baseUrl,
          controller_source: ctrl.source,
          has_secret: !!ctrl.secret,
          version: null,
          mode: ctrl.fallbackMode,
          tun_enable: ctrl.fallbackTun,
          override_ready: false,
          rl_default_now: null,
          rl_default_proxy_group: null,
          rl_default_group_choices: [],
          rl_default_leaf_node: null,
          rl_slot_count: 0,
          used_slots: usedSlots,
          default_mode: state.default_mode || 'proxy',
          nodes: [],
          groups: [],
          node_delays: nodeDelays,
          node_purities: nodePurities,
          clients: ctrl.clients,
        });
      }
    }

    if (p === '/api/apps' && req.method === 'GET') {
      const state = loadState();
      const ctrl = resolveController(state);
      const data = await mihomoReq(ctrl, 'GET', '/connections');
      const map = new Map();

      for (const c of data.connections || []) {
        const m = c.metadata || {};
        const name = m.process || (m.processPath ? m.processPath.split(/[\\/]/).pop() : '') || '未知进程';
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
        if (!isLanIp(m.destinationIP)) acc.nonLanOutbounds.add(ob);
        if (c.rule) acc.rules.add(c.rulePayload ? `${c.rule}(${c.rulePayload})` : c.rule);
        const h = m.host || m.destinationIP;
        if (h && acc.hosts.size < 6) acc.hosts.add(h);
      }

      for (const [k, acc] of map) {
        if (k !== '未知进程' && !seenApps.has(k)) seenApps.set(k, acc.process_path);
      }
      for (const k of Object.keys(state.app_routes || {})) {
        if (!map.has(k)) {
          map.set(k, { process_path: seenApps.get(k) || '', active_connections: 0, upload_bytes: 0, download_bytes: 0, outbounds: new Set(), nonLanOutbounds: new Set(), rules: new Set(), hosts: new Set() });
        }
      }
      for (const [k, pp] of seenApps) {
        if (!map.has(k)) {
          map.set(k, { process_path: pp, active_connections: 0, upload_bytes: 0, download_bytes: 0, outbounds: new Set(), nonLanOutbounds: new Set(), rules: new Set(), hosts: new Set() });
        }
      }

      const items = [...map.entries()].map(([process_name, acc]) => {
        const configured = state.app_routes?.[process_name] || { kind: 'default' };
        const nonLan = [...acc.nonLanOutbounds];
        let leak_warning = null;
        if (nonLan.length > 1) {
          leak_warning = `混合走向：同时走了 ${nonLan.join(' / ')}`;
        } else if (nonLan.length === 1) {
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
          hit_rules: [...acc.rules],
          sample_hosts: [...acc.hosts],
          configured_route: configured,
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
      const { processName, target, closeExisting } = await readJson(req);
      if (
        typeof processName !== 'string' ||
        !processName.trim() ||
        processName === '未知进程' ||
        /[\r\n,]/.test(processName)
      ) {
        return sendJson(res, 400, { error: '无效进程名（不能包含换行或逗号）' });
      }
      const cleanProc = processName.trim();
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
        const ctrl = resolveController(prevState);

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
        else nextState.app_routes[cleanProc] = { kind: 'node', name: target.name.trim() };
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
      return sendJson(res, 200, result);
    }

    if (p === '/api/default-mode' && req.method === 'POST') {
      const { mode } = await readJson(req);
      if (mode !== 'proxy' && mode !== 'direct') {
        return sendJson(res, 400, { error: 'mode 必须是 proxy 或 direct' });
      }
      const result = await withStateLock(async () => {
        const state = loadState();
        const ctrl = resolveController(state);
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
      const ctrl = resolveController(loadState());
      await mihomoReq(ctrl, 'PATCH', '/configs', { mode });
      return sendJson(res, 200, { ok: true });
    }

    if (p === '/api/close-conns' && req.method === 'POST') {
      const { processName } = await readJson(req);
      if (typeof processName !== 'string' || !processName.trim()) {
        return sendJson(res, 400, { error: '请指定要断连的进程名' });
      }
      const targetProc = processName.trim().toLowerCase();
      const ctrl = resolveController(loadState());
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

    if (p === '/api/controller' && req.method === 'POST') {
      const { controllerUrl, secret } = await readJson(req);
      const validated = controllerUrl && controllerUrl.trim() ? validateControllerEndpoint(controllerUrl) : null;
      await withStateLock(async () => {
        const state = loadState();
        state.active_client = validated ? 'custom' : 'flclash';
        state.controller_url = validated;
        state.secret = secret || null;
        saveState(state);
        ipEpoch++;
        ipCache.checkedAt = 0;
      });
      return sendJson(res, 200, { ok: true });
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
