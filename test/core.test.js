// Run with `npm test`. This file is the same in both repos. No browser and no Home Assistant needed.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register as hooks } from 'node:module';
import test from 'node:test';

// The 3D model is bundled by esbuild. Here an empty one will do.
hooks(`data:text/javascript,${encodeURIComponent(`export const load = (url, context, next) => (url.endsWith('.glb')
  ? { format: 'module', source: 'export default new Uint8Array()', shortCircuit: true } : next(url, context));`)}`);
globalThis.HTMLElement = class {};
globalThis.window = {};
const defined = new Map();
globalThis.customElements = { get: (k) => defined.get(k), define: (k, v) => defined.set(k, v) };
const { Reader, html, steps } = await import('../src/core.js');
await import('../src/car.js');
const [Card3d, Status, Trips] = [...defined.values()];
const { car } = Card3d;

// A made-up Home Assistant with the given cars in it: { device: prefix }.
function house(cars, { platform = car.platform, zappi = 'car_charger' } = {}) {
  const states = {};
  const entities = {};
  const add = (id, device_id, from, state = '1') => {
    states[id] = { entity_id: id, state, attributes: {}, last_changed: '2026-01-01T00:00:00Z', last_updated: '2026-01-01T00:00:00Z' };
    entities[id] = { entity_id: id, device_id, platform: from };
  };
  for (const [device, prefix] of Object.entries(cars)) {
    for (const [domain, name] of Object.values(car.entities)) add(`${domain}.${prefix}_${name}`, device, platform);
  }
  if (zappi) {
    add(`sensor.${zappi}_plug_status`, 'zappi', 'myenergi', 'Charging');
    add(`sensor.${zappi}_charge_added_session`, 'zappi', 'myenergi', '5.3');
    add(`sensor.${zappi}_myenergi_zappi_123_internal_load_ct1`, 'zappi', 'myenergi', '7100');
    add(`select.${zappi}_myenergi_zappi_123_charge_mode`, 'zappi', 'myenergi', 'Eco+');
  }
  return { states, entities, config: {} };
}
const read = (hass, config = {}) => new Reader(car).update(hass, config);
const every = (r, prefix) => {
  for (const [key, [domain, name]] of Object.entries(car.entities)) assert.equal(r.id(key), `${domain}.${prefix}_${name}`, key);
};

test('finds the car under its usual name', () => every(read(house({ a: car.prefix })), car.prefix));
test('finds a car with any other name', () => every(read(house({ a: 'daisy' })), 'daisy'));
test('works without the entity list, from the usual names', () => {
  const hass = house({ a: car.prefix });
  delete hass.entities;
  every(read(hass), car.prefix);
  assert.equal(read(hass).zappi().kw, 7.1);
});
test('uses the car picked in the settings when there are two', () => {
  const hass = house({ a: 'daisy', b: 'herbie' });
  every(read(hass, { device: 'b' }), 'herbie');
  every(read(hass, { device: 'a' }), 'daisy');
});
test('still takes a prefix, with or without an area in front', () => {
  every(read(house({ a: 'daisy', b: 'herbie' }), { prefix: 'herbie' }), 'herbie');
  every(read(house({ a: 'daisy', b: 'drive_herbie' }), { prefix: 'herbie' }), 'drive_herbie');
});
test('an entity picked by hand wins, and clearing it goes back', () => {
  const hass = house({ a: 'daisy' });
  assert.equal(read(hass, { entities: { soc: 'sensor.mine' } }).id('soc'), 'sensor.mine');
  assert.equal(read(hass, { entities: { soc: '' } }).id('soc'), `sensor.daisy_${car.entities.soc[1]}`);
});
test('a car from another integration works when picked by hand', () => {
  const hass = house({ a: 'x' }, { platform: 'other', zappi: false });
  const entities = Object.fromEntries(Object.entries(car.entities).map(([k, [d, n]]) => [k, `${d}.x_${n}`]));
  every(read(hass, { entities }), 'x');
});
test('no car at all gives no readings, and no errors', () => {
  const v = read({ states: {}, entities: {}, config: {} }).view();
  assert.equal(v.soc, undefined);
  assert.equal(v.zappi, undefined);
});
test('finds a zappi with any name, and can be told to ignore it', () => {
  const z = read(house({ a: 'daisy' }, { zappi: 'garage' })).zappi();
  assert.deepEqual([z.charging, z.kw, z.session, z.mode], [true, 7.1, 5.3, 'Eco+']);
  assert.equal(read(house({ a: 'daisy' }), { charger: false }).zappi(), undefined);
  assert.equal(read(house({ a: 'daisy' }), { charger: true }).zappi().charging, true);
});

test('the settings form offers the car, the zappi and every sensor', () => {
  for (const Card of [Card3d, Status, Trips]) {
    const form = Card.getConfigForm();
    const names = form.schema.map((f) => f.name);
    assert.ok(names.includes('device') && names.includes('charger_device'));
    const sensors = form.schema.find((f) => f.name === 'entities').schema;
    for (const key of Object.keys(car.entities)) assert.ok(sensors.some((f) => f.name === key), key);
    for (const f of [...form.schema, ...sensors]) if (f.type !== 'expandable') assert.ok(form.computeLabel(f) && f.selector, f.name);
  }
  assert.throws(() => Card3d.getConfigForm().assertConfig({ price: 'sensor.rate' }));
  assert.doesNotThrow(() => Card3d.getConfigForm().assertConfig({ price: 0.2, device: 'a' }));
  assert.deepEqual(Card3d.getStubConfig(house({ a: 'daisy' })), { device: 'a' });
  assert.deepEqual(Card3d.getStubConfig({ states: {} }), {});
});

test('values are escaped, templates are not', () => {
  const bad = '<img src=x onerror="alert(1)">\'&';
  assert.equal(String(html`<b title="${bad}">${bad}</b>`), '<b title="&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&#39;&amp;">&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&#39;&amp;</b>');
  assert.equal(String(html`${[1, 2].map((n) => html`<i>${n}</i>`)}${false}${undefined}`), '<i>1</i><i>2</i>');
  assert.equal(String(html`${{ text: '<b>', toString: () => '<b>' }}`), '&lt;b&gt;');
});
test('nothing in the source writes HTML any other way', () => {
  for (const file of ['core.js', 'car.js']) {
    const source = readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
    for (const [line] of source.matchAll(/^.*(innerHTML|outerHTML|insertAdjacentHTML|document\.write).*$/gm)) assert.match(line, /\.innerHTML = html`/);
    assert.doesNotMatch(source, /\beval\(|new Function|\bfetch\(|XMLHttpRequest|WebSocket|callService|localStorage|document\.cookie/);
  }
});

test('meter readings become amounts used, and a reset is not negative', () => {
  const row = (start, state) => ({ start, end: start + 1, state });
  assert.deepEqual(steps([['odometer', [row(0, 10), row(1, 25), row(2, 5)]]]).map((p) => p.distance), [15, 0]);
});
