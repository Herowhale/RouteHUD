import test from 'node:test';
import assert from 'node:assert/strict';
import { createExitProbe, isolatedConfig, probeNodes } from './node-probe.mjs';

test('isolated listeners only dial IPPure and never inherit client settings', () => {
  const raw = 'mixed-port: 7890\nproxies:\n  - name: "🌏 A #1"\n    type: ss\n    port: 1234\n    server: host\n' +
    'tun:\n  enable: true\nexternal-controller: 127.0.0.1:9090\nsecret: hidden\nrules:\n  - MATCH,DIRECT\n';
  const config = isolatedConfig(raw, ['🌏 A #1', 'B"\\#'], [20100,20101]);
  assert.doesNotMatch(config, /mixed-port|tun:|secret|external-controller|MATCH,DIRECT/);
  assert.match(config,/name: "🌏 A #1"/);
  assert.match(config,/MATCH,REJECT/);
  const listeners = JSON.parse(config.match(/^listeners: (.*)$/m)[1]);
  assert.deepEqual(listeners.map(x=>x.proxy),['🌏 A #1','B"\\#']);
  assert.ok(listeners.every(x=>x.target==='my.ippure.com:443' && x.listen==='127.0.0.1'));
  assert.throws(()=>isolatedConfig('proxy-providers: {}', ['A'],[1234]));
});

test('per-node tests retain association on partial failure and bound concurrency',async()=>{
  const nodes=['A','B','C','D','E','F','G'];
  let active=0, peak=0;
  const results=new Map();
  await probeNodes(nodes, async (name)=>{
    active++;
    peak=Math.max(peak,active);
    await new Promise(r=>setTimeout(r,5));
    active--;
    if(name==='B')throw Error('sensitive endpoint');
    return {name};
  },(name,data)=>results.set(name,data),new AbortController().signal);
  assert.equal(results.size,nodes.length);
  assert.ok(peak<=4);
  assert.ok(results.get('B').error);
  assert.doesNotMatch(results.get('B').error,/sensitive/);
  assert.equal(results.get('G').name,'G');
});


test('HUD probes only selected nodes once, reuses batch results and isolates failures', async () => {
  const calls = [];
  const probe = createExitProbe(async (ctrl, names, publish) => {
    calls.push(names);
    await Promise.resolve();
    publish('A', { ip: '192.0.2.1' });
    throw Error('private details');
  });
  const batch = new Map([['C', { ip: '192.0.2.3', checkedAt: Date.now() }]]);
  const read = () => probe.read({}, ['A', 'A', 'B', 'C'], batch);
  assert.equal(read()[0].pending, true);
  assert.equal(read()[1].pending, true);
  await new Promise(resolve => setImmediate(resolve));
  const [a, b, c] = read();
  assert.deepEqual(calls, [['A', 'B']]);
  assert.equal(a.ip, '192.0.2.1');
  assert.equal(b.ip, undefined);
  assert.equal(b.error, '检测失败');
  assert.equal(c.ip, '192.0.2.3');
  batch.set('B', { ip: '192.0.2.2', checkedAt: Date.now() + 1 });
  assert.equal(read()[1].ip, '192.0.2.2');
});

test('switching controllers rejects late same-name results and expired IPs', async () => {
  const jobs = [];
  const probe = createExitProbe(async (ctrl, names, publish, signal) => {
    jobs.push({ publish, signal });
  });
  const batch = new Map([['A', { ip: '192.0.2.1', checkedAt: Date.now() - 301000 }]]);
  assert.equal(probe.read({}, ['A'], batch)[0].pending, true);
  probe.reset();
  assert.ok(jobs[0].signal.aborted);
  jobs[0].publish('A', { ip: '192.0.2.1' });
  assert.equal(probe.read({}, ['A'], batch)[0].ip, undefined);
  jobs[1].publish('A', { ip: '192.0.2.2' });
  assert.equal(probe.read({}, ['A'], batch)[0].ip, '192.0.2.2');
});
