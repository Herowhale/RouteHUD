import test from 'node:test';
import assert from 'node:assert/strict';
import { getFallbackSelection, getAppNodes, matchesAppRule } from './routing-options.mjs';

const selector = (all, now) => ({ type: 'Selector', all, now });
const leaf = { type: 'Shadowsocks' };
const automatic = { type: 'URLTest', all: ['A', 'B'], now: 'A' };
const rules = [{ type: 'Domain', proxy: 'Other' }, { type: 'Match', proxy: 'Catch All' }];

test('native fallback follows the active Match rule and retains automatic policies', () => {
  const map = { DIRECT: { type: 'Direct' }, 'Catch All': selector(['Auto', 'A', 'B', 'DIRECT'], 'Auto'), Other: selector(['A'], 'A'),
    A: leaf, B: leaf, Auto: automatic };
  const options = getFallbackSelection(map, 'rule', rules, false);
  assert.equal(options.group, 'Catch All');
  assert.equal(options.selected, 'Auto');
  assert.equal(options.leaf, 'A');
  assert.deepEqual(options.choices.map(c => [c.name, c.kind]), [['Auto', 'auto'], ['A', 'node'], ['B', 'node'], ['DIRECT', 'direct']]);
  assert.equal(getFallbackSelection(map, 'rule', [{ ...rules[1], extra: { disabled: true } }], false), null);
  assert.equal(getFallbackSelection(map, 'global', rules, false), null);
});

test('legacy strict override keeps its nested selector and can return from DIRECT', () => {
  const map = { DIRECT: { type: 'Direct' }, 'RL-Default': selector(['Main', 'DIRECT'], 'DIRECT'),
    Main: selector(['Auto', 'A', 'B'], 'Auto'), A: leaf, B: leaf, Auto: automatic };
  const options = getFallbackSelection(map, 'rule', [{ type: 'Match', proxy: 'RL-Default' }], true);
  assert.equal(options.group, 'RL-Default');
  assert.equal(options.selected, 'DIRECT');
  const choice = options.choices.find(c => c.name === 'B');
  assert.equal(choice.group, 'Main');
  assert.equal(choice.parent, 'RL-Default');
  assert.equal(options.choices.find(c => c.name === 'DIRECT').group, 'RL-Default');
});

test('strict selector prefers independent nodes and does not pin an automatic group to force a leaf', () => {
  const map = { DIRECT: { type: 'Direct' }, 'RL-Default': selector(['Auto', 'A', 'B', 'DIRECT'], 'Auto'), A: leaf, B: leaf, Auto: automatic };
  const rules = [{ type: 'Match', proxy: 'RL-Default' }];
  assert.equal(getFallbackSelection(map, 'rule', rules, true).choices.find(c => c.name === 'B').group, 'RL-Default');
  delete map['RL-Default'];
  assert.deepEqual(getFallbackSelection(map, 'rule', [{ type: 'Match', proxy: 'Auto'}], false).choices, []);
});

test('app picker only offers nodes supported by all fixed slots', () => {
  const map = { A: leaf, B: leaf, 'RL-Slot-1': selector(['A', 'B', 'REJECT']), 'RL-Slot-2': selector(['B', 'REJECT']) };
  assert.deepEqual(getAppNodes(map, ['A','B'], 2), ['B']);
  delete map['RL-Slot-2'];
  assert.deepEqual(getAppNodes(map, ['A','B'], 2), []);
});

test('a matching exit alone cannot prove that a fixed rule took effect', () => {
  const node = { kind: 'node', name: 'Beta' };
  const slots = { 2: 'Beta' };
  assert.equal(matchesAppRule(node, slots, { chains: ['Beta', 'RL-Default'], rule: 'Match' }), false);
  assert.equal(matchesAppRule(node, slots, { chains: ['Beta', 'RL-Slot-2'] }), true);
  assert.equal(matchesAppRule(node, slots, { chains: ['Beta'], rulePayload: 'rl-slot-2' }), true);
  assert.equal(matchesAppRule(node, slots, { chains: ['Beta', 'RL-Slot-1'] }), false);
  assert.equal(matchesAppRule({ kind: 'direct' }, slots, { chains: ['DIRECT'], rulePayload: 'rl-direct' }), true);
  assert.equal(matchesAppRule({ kind: 'direct' }, slots, { chains: ['DIRECT'], rule: 'Match' }), false);
});
