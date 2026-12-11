import test from 'node:test';
import assert from 'node:assert/strict';
import { discoverClients, resolveSelection, resolveWithManual, parseEndpoint, SPARKLE_PIPE } from './client-discovery.mjs';

const apps = [
  { id: 'cokecloud', name: 'CokeCloud', found: true },
  { id: 'sparkle', name: 'Sparkle', found: true, mixed_port: 7890 },
  { id: 'flclash', name: 'FlClash', found: true, external_controller: '127.0.0.1:9090', _secret: 'fixture' },
];
const coke = { pid: 1, name: 'CokeCloudCore.exe', parent: 2 };
const cockpit = [
  { pid: 3, name: 'mihomo.exe', parent: 4 },
  { pid: 4, name: 'helper.exe', parent: 5 },
  { pid: 5, name: 'cockpit-tools.exe' },
];
function listening(pid, ...ports) {
  return ports.map(port => ({ pid, host: '127.0.0.1', port }));
}

test('legacy mixed port detects CokeCloud, never probes Cockpit or forwards a different secret', async () => {
  const calls = [];
  const snapshot = await discoverClients(apps, {
    processes: [coke, ...cockpit],
    listeners: [...listening(1, 7890, 51176), ...listening(3, 9090, 52282, 52283)],
  }, async ep => {
    calls.push(ep.port);
    return 'auth';
  });
  assert.deepEqual(calls, [51176]);
  const ctrl = resolveSelection(snapshot, {active_client:'custom', controller_url:'127.0.0.1:7890'});
  assert.equal(ctrl.clientName,'CokeCloud');
  assert.equal(ctrl.port,51176);
  assert.equal(ctrl.status,'auth');
  assert.equal(ctrl.secret,'');
  assert.equal(ctrl.mode,'auto');
  assert.ok(!JSON.stringify(ctrl.clients).includes('fixture'));
  const denied = resolveSelection(snapshot, {active_client:'custom',controller_url:'127.0.0.1:52283',secret:'private'});
  assert.equal(denied.status,'blocked');
  assert.equal(denied.secret,'');
});

test('Sparkle service, private pipe and stale config are distinct from an active TCP controller', async () => {
  const snapshot = await discoverClients(apps, {
    processes: [{pid:6,name:'mihomo-alpha.exe',parent:7,sparklePipe:true},{pid:7,name:'sparkle-service.exe'}],
    listeners: listening(6,7890), sparklePipePid: 6,
  }, async ep => ep.socketPath === SPARKLE_PIPE ? 'ready' : 'invalid');
  const ctrl = resolveSelection(snapshot, {active_client:'auto'});
  assert.equal(ctrl.clientName,'Sparkle');
  assert.equal(ctrl.socketPath,SPARKLE_PIPE);
  assert.equal(ctrl.secret,'');
  assert.equal(ctrl.clients.find(c=>c.id==='cokecloud').status,'offline');
});

test('unrelated embedded cores are excluded by path, generic core is identified from its parent', async () => {
  const calls=[];
  const snapshot=await discoverClients(apps,{
    processes:[{pid:7,name:'mihomo.exe',parent:8},{pid:8,name:'ExampleProxy.exe'}, {pid:9,name:'mihomo.exe',cockpit:true}],
    listeners:[...listening(7,19191), ...listening(9,19192)]
  }, async ep=>{calls.push(ep.port);return 'ready'});
  assert.deepEqual(calls,[19191]);
  const ctrl=resolveSelection(snapshot,{active_client:'auto'});
  assert.match(ctrl.clientName,/ExampleProxy/);
  assert.equal(ctrl.port,19191);
});

test('two active clients require a choice, explicit selection remains pinned', async () => {
  const snapshot=await discoverClients(apps,{
    processes:[coke,{pid:7,name:'mihomo.exe',parent:8},{pid:8,name:'Sparkle.exe'}],
    listeners:[...listening(1,51176), ...listening(7,19090)]
  },async ()=>'ready');
  assert.equal(resolveSelection(snapshot,{active_client:'auto'}).status,'ambiguous');
  const spark=resolveSelection(snapshot,{active_client:'sparkle'});
  assert.equal(spark.port,19090);
  const manual=resolveSelection(snapshot,{active_client:'custom',controller_url:'localhost:51176',secret:'fixture'});
  assert.equal(manual.clientName,'CokeCloud');
  assert.equal(manual.secret,'');
  assert.equal(resolveSelection(snapshot,{active_client:'flclash',selection_mode:'pinned'}).status,'offline');
});

test('controller input rejects invalid ports, non-loopback hosts and unsupported protocols', () => {
  for (const raw of ['127.0.0.1:0','localhost:123abc','https://localhost:9090','example.com:1234','127.0.0.1:65536']) {
    assert.equal(parseEndpoint(raw),null);
  }
  assert.equal(parseEndpoint('http://localhost:9090/').port,9090);
});

test('auth hints stay bound to matching endpoints and manual selection never probes excluded listeners', async () => {
  const processes=[coke,...cockpit,{pid:8,name:'FlClashCore.exe'}];
  const snap=await discoverClients(apps,{processes,listeners:[...listening(1,51176),...listening(3,52283),...listening(8,9090)]},async ()=>'auth');
  assert.equal(resolveSelection(snap,{active_client:'flclash'}).secret,'fixture');
  const stale={active_client:'custom',controller_url:'127.0.0.1:51176',secret:'old-key',controller_owner:'sparkle'};
  const other=await resolveWithManual(snap,stale);
  assert.equal(other.secret,'');
  assert.equal(other.status,'blocked');
  let attempts=0;
  const result=await resolveWithManual(snap,{active_client:'custom',controller_url:'127.0.0.1:52283'},async ()=>{attempts++;return 'ready'});
  assert.equal(result.status,'blocked');
  assert.equal(attempts,0);
});

test('Sparkle dynamic TCP controller follows its active port; key from an older port stays private', async () => {
  const profile={id:'sparkle',name:'Sparkle',external_controller:'127.0.0.1:17100',has_secret:true,_secret:'old',mixed_port:7890};
  const snap=await discoverClients([profile],{
    processes:[{pid:7,name:'mihomo.exe',parent:8},{pid:8,name:'Sparkle.exe'}],
    listeners:listening(7,7890,17101)
  },async ()=>'auth');
  const next=resolveSelection(snap,{active_client:'auto'});
  assert.equal(next.port,17101);
  assert.equal(next.secret,'');
  assert.equal(next.clients[0].has_secret,false);
});

test('ownerless core and service-only helpers are not candidates',async()=>{
  const snapshot=await discoverClients([],{
    processes:[{pid:8,name:'mihomo.exe',parent:999},{pid:9,name:'clash-verge-service.exe'}],
    listeners:[...listening(8,9090),...listening(9,9200)]
  },async()=>{throw new Error('must not probe')});
  assert.equal(resolveSelection(snapshot,{active_client:'auto'}).status,'offline');
});

test('a client never inherits a proxy listener owned by Cockpit Tools', async () => {
  const snapshot = await discoverClients(
    [{id:'cokecloud',name:'CokeCloud',mixed_port:7890}],
    {processes:[coke,...cockpit],listeners:[...listening(1,51176),...listening(3,7890)]},
    async () => 'ready',
  );
  assert.equal(resolveSelection(snapshot,{active_client:'auto'}).mixedPort,null);
});

test('unreachable legacy FlClash default follows the live client without changing a saved pin', async () => {
  const snapshot = await discoverClients(apps, {
    processes: [coke], listeners: listening(1,51176),
  }, async () => 'auth');
  assert.equal(resolveSelection(snapshot,{active_client:'flclash'}).clientName,'CokeCloud');
  assert.equal(resolveSelection(snapshot,{active_client:'flclash',selection_mode:'pinned'}).status,'offline');
});

test('Sparkle pipe owner is discoverable when the elevated core hides its command line', async () => {
  const snapshot = await discoverClients(apps, {
    processes: [{ pid: 6, name: 'mihomo.exe', parent: 7, sparklePipe: false },
      { pid: 7, name: 'Sparkle.exe' }, ...cockpit],
    listeners: [...listening(6, 7890), ...listening(3, 9090)],
    sparklePipePid: 6,
  }, async ep => {
    assert.equal(ep.pid, 6);
    assert.equal(ep.socketPath, SPARKLE_PIPE);
    return 'ready';
  });
  const ctrl = resolveSelection(snapshot, { active_client: 'custom', controller_url: '127.0.0.1:7890' });
  assert.equal(ctrl.status, 'ready');
  assert.equal(ctrl.socketPath, SPARKLE_PIPE);
  assert.equal(ctrl.clients[0].controller_configured, true);
  assert.equal(ctrl.secret, '');
});

test('a stale Sparkle pipe argument cannot authorize a Cockpit-owned or unverified pipe', async () => {
  for (const sparklePipePid of [3, null]) {
    const snapshot = await discoverClients(apps, {
      processes: [{ pid: 6, name: 'mihomo.exe', parent: 7, sparklePipe: true },
        { pid: 7, name: 'Sparkle.exe' }, ...cockpit],
      listeners: [...listening(6, 7890), ...listening(3, 9090)],
      sparklePipePid,
    }, async () => assert.fail('unexpected controller probe'));
    assert.equal(resolveSelection(snapshot, { active_client: 'auto' }).status, 'no-controller');
  }
});
