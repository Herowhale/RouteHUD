import { execFile } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
export const SPARKLE_PIPE = '\\\\.\\pipe\\Sparkle\\mihomo';

export function parseEndpoint(raw) {
  if (typeof raw !== 'string') return null;
  const match = raw.trim().match(/^(?:http:\/\/)?(127\.0\.0\.1|localhost|\[::1\])?:(\d{1,5})\/?$/i);
  if (!match) return null;
  const port = Number(match[2]);
  if (!port || port > 65535) return null;
  return { host: match[1] === '[::1]' ? '::1' : '127.0.0.1', port };
}

function address(ep) {
  if (ep.socketPath) return 'Sparkle · Windows 命名管道';
  return ep.host === '::1' ? '[::1]:' + ep.port : '127.0.0.1:' + ep.port;
}

// Keep command lines inside PowerShell. Only identity hints cross this boundary.
const processQuery = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$rows = foreach ($p in Get-CimInstance Win32_Process -Property Name,ProcessId,ParentProcessId,ExecutablePath,CommandLine) {
  $isCore = $p.Name -match 'mihomo|clash|sparkle|cokecloud|nyanpasu'
  $cockpit = $p.Name -match 'cockpit[ _-]*tools' -or $p.ExecutablePath -match 'cockpit[ _-]*tools'
  if ($isCore -and $p.CommandLine -match 'cockpit[ _-]*tools') { $cockpit = $true }
  [pscustomobject]@{
    pid=$p.ProcessId
    parent=$p.ParentProcessId
    name=$p.Name
    cockpit=$cockpit
    routeHudProbe=($isCore -and $p.CommandLine -match 'RouteHUD-Probe-[a-zA-Z0-9_-]+')
    sparklePipe=($isCore -and $p.CommandLine -match '-ext-ctl-pipe\s+["'']?\\\\\.\\pipe\\Sparkle\\mihomo(?:["''\s]|$)')
    sparklePath=($isCore -and ($p.ExecutablePath -match '[\\/]sparkle[\\/]' -or $p.CommandLine -match '[\\/]sparkle[\\/]work[\\/]?'))
  }
}
ConvertTo-Json -InputObject @($rows) -Compress
`;

const system32 = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
const options = { windowsHide: true, timeout: 4500, maxBuffer: 8 * 1024 * 1024 };

export async function listListeners() {
  const { stdout } = await run(path.join(system32, 'netstat.exe'), ['-ano'], options);
  const listeners = [];
  for (const line of stdout.split(/\r?\n/)) {
    const match = line.match(/^\s*TCP\s+(127\.0\.0\.1|0\.0\.0\.0|\[::1\]|\[::\]):(\d+)\s+(?:0\.0\.0\.0|\[::\]):0\s+\S+\s+(\d+)\s*$/);
    if (!match) continue;
    listeners.push({
      host: match[1].startsWith('[') ? '::1' : '127.0.0.1',
      port: Number(match[2]), pid: Number(match[3]),
      wildcard: match[1] === '0.0.0.0' || match[1] === '[::]',
    });
  }
  return listeners;
}

const ps = path.join(system32, 'WindowsPowerShell', 'v1.0', 'powershell.exe');

// Elevated Sparkle cores can hide their command line. Read the actual local pipe
// owner before sending HTTP requests, even when a process advertises this name.
const pipeQuery = String.raw`
$ErrorActionPreference = 'Stop'
if ([IO.Directory]::GetFiles('\\.\pipe\') -notcontains '\\.\pipe\Sparkle\mihomo') { return }
Add-Type -Namespace RouteHUD -Name PipeInfo -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("kernel32.dll")]
public static extern bool GetNamedPipeServerProcessId(Microsoft.Win32.SafeHandles.SafePipeHandle pipe, out uint pid);
'@
$pipe = [IO.Pipes.NamedPipeClientStream]::new('.', 'Sparkle\mihomo', [IO.Pipes.PipeDirection]::InOut,
    [IO.Pipes.PipeOptions]::None, [Security.Principal.TokenImpersonationLevel]::Identification)
try {
  $pipe.Connect(300)
  [uint32]$ownerPid = 0
  if ([RouteHUD.PipeInfo]::GetNamedPipeServerProcessId($pipe.SafePipeHandle, [ref]$ownerPid)) { $ownerPid }
} finally { $pipe.Dispose() }
`;

export async function sparklePipeOwner() {
  const { stdout } = await run(ps, ['-NoProfile', '-NonInteractive', '-Command', pipeQuery], options);
  return Number(stdout.trim()) || null;
}

export async function windowsProcesses() {
  const { stdout } = await run(ps, ['-NoProfile', '-NonInteractive', '-Command', processQuery], options);
  return JSON.parse(stdout);
}

export async function windowsInventory() {
  const [processes, sparklePipePid, listeners] = await Promise.all([
    windowsProcesses(),
    sparklePipeOwner().catch(() => null),
    listListeners(),
  ]);
  return { processes, sparklePipePid, listeners };
}

function ownerInfo(proc, byPid) {
  const family = [];
  const seen = new Set();
  for (let p = proc; p && !seen.has(p.pid); p = byPid.get(p.parent)) {
    if (p.routeHudProbe || p.cockpit || /cockpit[ _-]*tools/i.test(p.name)) return { blocked: true };
    seen.add(p.pid);
    family.push(p.name.toLowerCase().replace(/\.exe$/, ''));
  }
  const core = family[0];
  if (/^(?:clash-verge(?:-service)?|clash-nyanpasu|clash-party|mihomo-party)$/.test(core)) return {};
  if (core === 'cokecloudcore') return { id: 'cokecloud' };
  if (/^flclashcore(?:[-_].*)?$/.test(core)) return { id: 'flclash' };
  if (!/^(?:verge-mihomo|clash|mihomo|clash-meta)(?:[-_].*)?$/.test(core)) return {};
  if (proc.sparklePipe || proc.sparklePath || family.some(n => /^sparkle(?:-service)?$/.test(n))) return { id: 'sparkle' };
  if (core.startsWith('verge-mihomo') || family.some(n => /clash-verge/.test(n))) return { id: 'clash-verge-rev' };
  if (family.some(n => /(?:clash|mihomo)[ -]party/.test(n))) return { id: 'mihomo-party' };
  if (family.some(n => /nyanpasu/.test(n))) return { id: 'clash-nyanpasu' };
  if (family.some(n => /^clash(?:[ -]?for[ -]?windows|_win)$/.test(n))) return { id: 'clash-for-windows', name: 'Clash for Windows' };
  if (family.includes('flclash')) return { id: 'flclash' };
  if (!family[1]) return { unverified: true };
  const parent = byPid.get(proc.parent).name.replace(/\.exe$/i, '');
  const name = /^(?:pwsh|cmd|powershell|explorer|services|svchost|node)$/i.test(parent) ? 'mihomo' : parent;
  return { id: 'core-' + proc.pid, name };
}

function sameEndpoint(a, b) {
  return a && b && a.host === b.host && a.port === b.port;
}

// Only GET /version, without credentials. Proxy ports, HTML, redirects and arbitrary 401s are not confirmations.
export function probeController(ep) {
  return new Promise(resolve => {
    const opts = ep.socketPath ? { socketPath: ep.socketPath } : { host: ep.host, port: ep.port };
    const req = http.get({ ...opts, path: '/version', agent: false }, res => {
      const chunks = [];
      let size = 0;
      res.on('data', chunk => {
        size += chunk.length;
        if (size > 16384) return req.destroy(new Error('oversized probe'));
        chunks.push(chunk);
      });
      res.on('error', () => resolve('invalid'));
      res.on('end', () => {
        try {
          const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          if (res.statusCode === 200 && typeof data.version === 'string' && data.version.length && typeof data.meta === 'boolean') return resolve('ready');
          if (res.statusCode === 401 && data.message === 'Unauthorized') return resolve('auth');
        } catch {}
        resolve('invalid');
      });
    });
    const deadline = setTimeout(() => req.destroy(new Error('probe timeout')), 700);
    req.on('close', () => clearTimeout(deadline));
    req.on('error', () => resolve('invalid'));
  });
}

export async function discoverClients(configs, inventory, probe = probeController) {
  const byPid = new Map(inventory.processes.map(p => [p.pid, p]));
  const clients = configs.map(c => ({ ...c, running: false, status: 'offline', endpoints: [] }));
  const owners = new Map();
  const candidates = [];
  for (const proc of inventory.processes) {
    const info = ownerInfo(proc, byPid);
    owners.set(proc.pid, info);
    if (!info.id) continue;
    let client = clients.find(c => c.id === info.id);
    if (!client) {
      client = { id: info.id, name: info.name || proc.name, endpoints: [], desc: '通过内核进程归属识别' };
      clients.push(client);
    }
    client.running = true;
    client.found = true;
    client.status = 'no-controller';
    const configured = parseEndpoint(client.external_controller);
    const ports = inventory.listeners.filter(ep => ep.pid === proc.pid);
    const ignored = new Set([53, 1053, 5353, 17080, 7890, 7891, 7892, 7893, client.mixed_port, ...(client.proxy_ports || [])]);
    if (info.id === 'sparkle' && proc.pid === inventory.sparklePipePid) {
      candidates.push({ client, ep: { pid: proc.pid, socketPath: SPARKLE_PIPE } });
    }
    let count = 0;
    for (const ep of ports) {
      const exact = sameEndpoint(configured, ep);
      if (!exact && (ep.wildcard || ignored.has(ep.port) || ep.port < 1024)) continue;
      if (count >= 10 && !exact) continue;
      candidates.push({ client, ep });
      count++;
    }
  }
  const probes = await Promise.all(candidates.map(({ep}) => probe(ep)));
  for (const [index, {client,ep}] of candidates.entries()) {
    if (probes[index] === 'invalid') continue;
    client.endpoints.push({ ...ep, status:probes[index] });
  }
  for (const c of clients) {
    const exact = c.endpoints.find(e => sameEndpoint(e, parseEndpoint(c.external_controller)));
    const pipe = c.endpoints.find(e => e.socketPath && e.status === 'ready');
    c.endpoint = pipe || exact || (c.endpoints.length === 1 ? c.endpoints[0] : null);
    if (c.endpoint) c.status = c.endpoint.status;
    else if (c.endpoints.length > 1) c.status = 'ambiguous';
  }
  return { clients, owners, listeners: inventory.listeners };
}

export function resolveSelection(snapshot, state) {
  const { clients, owners, listeners } = snapshot;
  const manual = parseEndpoint(state.controller_url);
  const listener = manual && listeners.find(e => sameEndpoint(e, manual));
  const owner = listener && owners.get(listener.pid);
  const matching = clients.find(c => c.id === owner?.id);
  const saved = matching?.endpoints.find(e => sameEndpoint(e, manual)) || snapshot.manual;
  const ownerChanged = state.controller_owner && state.controller_owner !== owner?.id;
  const blocked = listener && (!owner || owner.blocked || owner.unverified || ownerChanged);
  const legacyProxy = manual && !saved && !blocked && !state.secret && !state.selection_mode &&
    [7890, 7891, matching?.mixed_port, ...(matching?.proxy_ports || [])].includes(manual.port);
  const isManual = !legacyProxy && (state.active_client === 'custom' || !!state.controller_url);
  const pinned = clients.find(c => c.id === state.active_client);
  const oldDefault = !state.selection_mode && state.active_client === 'flclash' && !pinned?.running;
  const explicit = !oldDefault && state.active_client && !['auto', 'custom'].includes(state.active_client);
  const mode = isManual ? 'manual' : explicit ? 'pinned' : 'auto';
  const available = clients.filter(c => c.endpoint);
  const running = clients.filter(c => c.running);
  let picked;
  if (isManual) picked = matching;
  else if (explicit) picked = pinned;
  else if (available.length === 1) picked = available[0];
  else if (!available.length && running.length === 1) picked = running[0];
  const ep = isManual ? saved : picked?.endpoint;
  let status = picked?.status || 'offline';
  if (blocked) status = 'blocked';
  else if (isManual) status = ep?.status || (listener ? 'invalid' : 'offline');
  else if (!picked && !explicit && running.length > 1) status = 'ambiguous';
  const sameConfig = ep && sameEndpoint(parseEndpoint(picked?.external_controller), ep);
  let secret = '';
  if (!blocked && ep?.status === 'auth' && !ep.socketPath) {
    if (isManual) secret = state.secret || '';
    else if (sameConfig) secret = picked._secret || '';
  }
  const selected = picked?.id;
  const ownProxy = ep && listeners.find(row => row.pid === ep.pid && row.host === '127.0.0.1' &&
    row.port === picked?.mixed_port && row.port !== ep.port);
  return {
    ...(blocked ? {} : ep), status, mode, secret,
    ownerId: selected || null,
    baseUrl: ep && !blocked ? (ep.socketPath ? address(ep) : 'http://' + address(ep)) : '',
    source: isManual ? 'manual' : selected || 'auto',
    clientName: picked?.name || (isManual ? '手动控制器' : '自动识别'),
    mixedPort: ownProxy?.port || null,
    fallbackMode: picked?.mode || null,
    fallbackTun: picked?.tun_enable ?? null,
    clients: clients.map(c => ({
      id: c.id, name: c.name, desc: c.desc, found: !!c.found, running: !!c.running, active: c.id === selected,
      canAutoSetup: !!c.canAutoSetup, controller_configured: !!c.endpoint || !!c.controller_configured,
      external_controller: c.endpoint ? address(c.endpoint) : '', status: c.status,
      has_secret: !!c._secret && !!sameEndpoint(parseEndpoint(c.external_controller), c.endpoint),
      mode: c.mode, tun_enable: c.tun_enable, mixed_port: c.mixed_port || null,
    })).sort((a,b) => Number(b.active) - Number(a.active) || Number(b.running) - Number(a.running) || Number(b.found) - Number(a.found)),
  };
}

// Manually entered, unbranded loopback controllers still need a live owner and a valid API response.
export async function resolveWithManual(snapshot, state, probe = probeController) {
  const ctrl = resolveSelection(snapshot, state);
  if (ctrl.mode !== 'manual' || ctrl.status !== 'invalid') return ctrl;
  const input = parseEndpoint(state.controller_url);
  const listener = snapshot.listeners.find(ep => sameEndpoint(ep, input));
  const owner = listener && snapshot.owners.get(listener.pid);
  if (!owner || owner.blocked || owner.unverified || owner.id || listener.port === 17080) return ctrl;
  const status = await probe(listener);
  if (status === 'invalid') return ctrl;
  return resolveSelection({ ...snapshot, manual: { ...listener, status } }, state);
}
