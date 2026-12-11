import { execFile, spawn } from 'node:child_process';
import { mkdtemp, readFile, unlink, rmdir } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { listListeners } from './client-discovery.mjs';

const run = promisify(execFile);

const profiles = new Map([
  ['sparkle', 'sparkle/work/config.yaml'],
  ['clash-verge-rev', 'io.github.clash-verge-rev.clash-verge-rev/clash-verge.yaml'],
  ['mihomo-party', 'mihomo-party/work/config.yaml'],
  ['flclash', 'com.follow/clash/config.yaml'],
]);

// Query only the verified controller PID, including when CIM hides an elevated image path.
const imageQuery = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -Namespace RouteHUD -Name Image -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("kernel32.dll")]
public static extern System.IntPtr OpenProcess(uint access, bool inherit, uint pid);
[System.Runtime.InteropServices.DllImport("kernel32.dll", CharSet=System.Runtime.InteropServices.CharSet.Unicode)]
public static extern bool QueryFullProcessImageName(System.IntPtr process, uint flags, System.Text.StringBuilder path, ref uint length);
[System.Runtime.InteropServices.DllImport("kernel32.dll")]
public static extern bool CloseHandle(System.IntPtr handle);
'@
$h = [RouteHUD.Image]::OpenProcess(4096, $false, [uint32]$env:RH_CORE_PID)
try {
  $size = [uint32]32768
  $buf = [Text.StringBuilder]::new(32768)
  if ([RouteHUD.Image]::QueryFullProcessImageName($h, 0, $buf, [ref]$size)) { $buf.ToString() }
} finally { [void][RouteHUD.Image]::CloseHandle($h) }
`;

async function corePath(pid) {
  const ps = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const { stdout } = await run(ps, ['-NoProfile', '-NonInteractive', '-Command', imageQuery], {
    windowsHide: true, timeout: 5000, env: { ...process.env, RH_CORE_PID: String(pid) },
  });
  const exe = stdout.trim();
  if (!/^[A-Z]:\\/i.test(exe) || /cockpit[ _-]*tools/i.test(exe) ||
      !/^(?:verge-)?mihomo(?:[-_][\w-]+)?\.exe$/i.test(path.basename(exe))) {
    throw new Error('unsupported executable');
  }
  return exe;
}

// Copy only the block list. Never replay the profile's TUN, DNS, controller, scripts or rules.
export function isolatedConfig(raw, names, ports) {
  const lines = raw.replace(/^\uFEFF/, '').split(/\r?\n/);
  const index = lines.findIndex(line => /^proxies:\s*(?:#.*)?$/.test(line));
  if (index < 0) throw new Error('no inline nodes');
  const list = [];
  for (const line of lines.slice(index + 1)) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    if (!/^(?: +\S|- )/.test(line)) break;
    list.push(line);
  }
  if (!list.some(line => /^ *- /.test(line))) throw new Error('empty node list');
  const listeners = names.map((name, i) => ({
    type: 'tunnel', name: 'rh-' + i, listen: '127.0.0.1', port: ports[i],
    network: ['tcp'], target: 'my.ippure.com:443', proxy: name,
  }));
  return ['log-level: silent', 'mode: rule', 'rules: ["MATCH,REJECT"]',
    'listeners: ' + JSON.stringify(listeners), 'proxies:', ...list, ''].join('\n');
}

async function allocatePorts(count) {
  const servers = [];
  try {
    for (let i = 0; i < count; i++) {
      const server = createServer(socket => socket.destroy());
      await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
      servers.push(server);
    }
    return servers.map(server => server.address().port);
  } finally {
    for (const server of servers) server.close();
  }
}

export async function probeNodes(names, probe, publish, signal) {
  let next = 0;
  async function worker() {
    while (!signal.aborted && next < names.length) {
      const name = names[next++];
      let data;
      try {
        data = await probe(name);
      } catch {
        data = { error: '检测失败或超时' };
      }
      if (!signal.aborted) publish(name, data);
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, names.length) }, worker));
}

async function probeChunk(exe, raw, names, query, publish, signal) {
  const ports = await allocatePorts(names.length);
  const config = isolatedConfig(raw, names, ports);
  const dir = await mkdtemp(path.join(tmpdir(), 'RouteHUD-Probe-'));
  const child = spawn(exe, ['-d', dir, '-f', '-'], {
    cwd: dir, stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true,
  });
  const closed = new Promise(resolve => child.once('close', resolve));
  const stop = () => {
    if (child.pid && child.exitCode === null && child.signalCode === null) child.kill();
  };
  const failed = () => { childFailed = true; };
  let childFailed = false;
  child.on('error', failed);
  child.stdin.on('error', failed);
  process.once('exit', stop);
  signal.addEventListener('abort', stop, { once: true });
  try {
    signal.throwIfAborted();
    child.stdin.end(config);
    const owned = new Set();
    for (let i = 0; i < 16; i++) {
      await sleep(150, undefined, { signal });
      if (childFailed || child.exitCode !== null) break;
      owned.clear();
      for (const row of await listListeners()) {
        if (row.pid === child.pid && row.host === '127.0.0.1' && !row.wildcard) owned.add(row.port);
      }
      if (ports.every(port => owned.has(port))) break;
    }
    if (!ports.some(port => owned.has(port))) throw new Error('no isolated listener');
    const byNode = new Map(names.map((name, i) => [name, ports[i]]));
    await probeNodes(names, name => {
      const port = byNode.get(name);
      if (!owned.has(port) || child.exitCode !== null || childFailed) throw new Error('listener unavailable');
      return query(port, signal);
    }, publish, signal);
  } finally {
    signal.removeEventListener('abort', stop);
    process.off('exit', stop);
    stop();
    await closed;
    await unlink(path.join(dir, 'cache.db')).catch(() => {});
    await rmdir(dir).catch(() => {});
  }
}

export async function checkNodePurity(ctrl, names, query, publish, signal) {
  const file = profiles.get(ctrl.ownerId);
  if (!file || !ctrl.pid) throw new Error('unsupported client');
  const exe = await corePath(ctrl.pid);
  const raw = await readFile(path.join(process.env.APPDATA, file), 'utf8');
  for (let i = 0; i < names.length; i += 32) {
    signal.throwIfAborted();
    await probeChunk(exe, raw, names.slice(i, i + 32), query, publish, signal);
  }
}


// A HUD poll never waits for IPPure. One isolated job serves repeated polls and window switches.
export function createExitProbe(run) {
  const cache = new Map();
  let job = null;

  function reset() {
    job?.abort();
    job = null;
    cache.clear();
  }

  function read(ctrl, names, batch) {
    const now = Date.now();
    for (const [name, data] of cache) {
      if (now - data.checkedAt >= (data.ip ? 300000 : 60000)) cache.delete(name);
    }
    const missing = [];
    const rows = [...new Set(names)].map(node => {
      const tested = batch.get(node);
      const cached = cache.get(node);
      if (tested?.ip && now - tested.checkedAt < 300000 &&
          (!cached || !cached.ip || tested.checkedAt >= cached.checkedAt)) {
        return { node, ...tested };
      }
      if (cached) return { node, ...cached };
      if (!tested?.pending) missing.push(node);
      return { node, pending: true };
    });
    if (job || !missing.length) return rows;

    job = new AbortController();
    const { signal } = job;
    const publish = (node, data) => {
      if (signal.aborted) return;
      const result = data.ip ? data : { error: '检测失败' };
      cache.set(node, { ...result, checkedAt: Date.now() });
    };
    const finish = () => {
      if (signal.aborted) return;
      for (const name of missing) {
        if (!cache.has(name)) publish(name, {});
      }
      job = null;
    };
    run(ctrl, missing, publish, signal).then(finish, finish);
    return rows;
  }

  return { read, reset };
}
