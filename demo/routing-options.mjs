const automaticTypes = new Set(['URLTest', 'Fallback', 'LoadBalance']);
const unavailableTypes = new Set(['Reject', 'RejectDrop', 'Compatible', 'Pass', 'PassRule', 'DNS', 'Relay']);
const infoNode = /剩余流量|套餐到期|重置流量|官网|防失联|维护|PASS-RULE/;
const members = group => Array.isArray(group?.all) ? group.all : [];

function proxyAt(proxies, name) {
  return Object.hasOwn(proxies, name) ? proxies[name] : undefined;
}

export function getFallbackSelection(proxies, mode, rules, strict) {
  if (mode !== 'rule') return null;
  const rule = rules.find(r => /^(match|final)$/i.test(r.type) && !r.extra?.disabled);
  const group = rule?.proxy;
  const root = proxyAt(proxies, group);
  if (!root) return null;
  const options = { group, strict: strict && group === 'RL-Default', selected: root.now || group, leaf: '', choices: [] };
  if (root.type === 'Selector') {
    const addChoices = (names, targetGroup, parent) => {
      for (const name of names) {
        const item = proxyAt(proxies, name);
        if (!item || name === group || /^RL-Slot-\d+$/.test(name) ||
            unavailableTypes.has(item.type) || infoNode.test(name) ||
            options.choices.some(choice => choice.name === name)) continue;
        const kind = name === 'DIRECT' ? 'direct' : automaticTypes.has(item.type) ? 'auto' :
          item.type === 'Selector' ? 'group' : 'node';
        options.choices.push({ name, kind, group: targetGroup, parent });
      }
    };
    addChoices(members(root), group);
    // Older overrides only contained the profile group and DIRECT. Keep those imports usable.
    const nested = options.strict && !options.choices.some(choice => choice.kind === 'node') &&
      options.choices.find(choice => choice.kind === 'group');
    if (nested) {
      const item = proxyAt(proxies, nested.name);
      if (options.selected === nested.name && item.now) options.selected = item.now;
      addChoices(members(item).filter(name => name !== 'DIRECT' && name !== nested.name), nested.name, group);
    }
  }
  let leaf = group;
  const seen = new Set();
  while (!seen.has(leaf)) {
    seen.add(leaf);
    const next = proxyAt(proxies, leaf)?.now;
    if (!next) break;
    leaf = next;
  }
  options.leaf = leaf;
  return options;
}

export function getAppNodes(proxies, nodes, slotCount) {
  const slots = Array.from({ length: slotCount }, (_, index) => proxyAt(proxies, 'RL-Slot-' + (index + 1)));
  if (slots.some(slot => slot?.type !== 'Selector')) return [];
  return nodes.filter(name => slots.every(slot => members(slot).includes(name)));
}

// A default policy can select the same leaf as a pin. Confirm the rule as well as the leaf.
export function matchesAppRule(route, slots, connection) {
  if (route?.kind === 'direct') return connection.rulePayload === 'rl-direct';
  if (route?.kind !== 'node') return true;
  const slot = Object.keys(slots).find(key => slots[key] === route.name);
  return !!slot && (connection.rulePayload === 'rl-slot-' + slot ||
    connection.chains?.includes('RL-Slot-' + slot) === true);
}
