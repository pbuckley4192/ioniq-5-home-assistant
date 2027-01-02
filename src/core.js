// Shared by the BMW 330e and Ioniq 5 cards. MIT licence.
// The 3D view is adapted from smart-eq-home-assistant, (c) 2026 Jack Clark, MIT:
// https://github.com/jackclark/smart-eq-home-assistant
// This file is the same in both repos. Everything about one car lives in car.js.
import {
  ACESFilmicToneMapping, Box3, BoxGeometry, CanvasTexture, CatmullRomCurve3, CylinderGeometry,
  DirectionalLight, DoubleSide, ExtrudeGeometry, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  PerspectiveCamera, PlaneGeometry, PMREMGenerator, RepeatWrapping, Scene, Shape, ShapeGeometry, SphereGeometry,
  Sprite, SpriteMaterial, SRGBColorSpace, TubeGeometry, Vector2, Vector3, WebGLRenderer,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

const DAY = 86400000;
const KM_PER_MI = 1.609344;
const MISSING = ['unknown', 'unavailable', '', 'None'];
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

// The only way this file writes HTML. Every value put into the template is escaped, unless it came from
// html`` itself. Names and states come from other integrations, so none of them can be trusted as markup.
class Html {
  constructor(text) { this.text = text; }
  toString() { return this.text; }
}
const plain = (v) => {
  if (v instanceof Html) return v.text;
  if (Array.isArray(v)) return v.map(plain).join('');
  return v === undefined || v === null || v === false ? '' : String(v).replace(/[&<>"']/g, (c) => ESCAPES[c]);
};
export function html(parts, ...values) {
  return new Html(parts.reduce((out, part, i) => out + plain(values[i - 1]) + part));
}

// ---- reading Home Assistant ----
// What a myenergi zappi is asked for.
const ZAPPI = {
  zappi_plug: ['sensor', 'plug_status'],
  zappi_power: ['sensor', 'internal_load_ct1'],
  zappi_session: ['sensor', 'charge_added_session'],
  zappi_mode: ['select', 'charge_mode'],
};
const fits = (id, domain, name) => id.startsWith(`${domain}.`) && (id.endsWith(`_${name}`) || id === `${domain}.${name}`);

export class Reader {
  constructor(car) {
    this.car = car;
    this.found = new Map();
  }

  update(hass, config) {
    const count = Object.keys(hass.states).length;
    if (config !== this.config || count !== this.count || hass.entities !== this.hass?.entities) {
      this.found.clear();
      this.devices = {};
    }
    Object.assign(this, { hass, config, count });
    return this;
  }

  // Entities on one device, or on every device of one integration, from Home Assistant's own list.
  _registered(test) {
    return Object.values(this.hass.entities ?? {}).filter(test);
  }

  // The device picked in the card's settings, or else the one that has the most of the entities we want.
  device(kind) {
    if (this.devices[kind]) return this.devices[kind].id;
    const { platform, entities } = kind === 'car' ? this.car : { platform: 'myenergi', entities: ZAPPI };
    let id = this.config[kind === 'car' ? 'device' : 'charger_device'];
    if (!id) {
      const score = {};
      for (const e of this._registered((x) => x.platform === platform && x.device_id)) {
        if (Object.values(entities).some(([domain, name]) => fits(e.entity_id, domain, name))) score[e.device_id] = (score[e.device_id] ?? 0) + 1;
      }
      id = Object.keys(score).sort((a, b) => score[b] - score[a])[0];
    }
    this.devices[kind] = { id };
    return id;
  }

  // Where each reading comes from. In order: the entity picked in the settings; `prefix`, if it's set;
  // the car's device; and last, the names the integration gives a car that hasn't been renamed.
  id(key) {
    if (this.found.has(key)) return this.found.get(key);
    const kind = key in ZAPPI ? 'charger' : 'car';
    const [domain, name] = (kind === 'car' ? this.car.entities : ZAPPI)[key] ?? [];
    let id = this.config.entities?.[key];
    if (!id && domain) {
      const own = kind === 'car' ? this.config.prefix : this.config.charger;
      const picked = this.config[kind === 'car' ? 'device' : 'charger_device'];
      const prefix = typeof own === 'string' && own ? own : undefined;
      const device = picked || !prefix ? this.device(kind) : undefined;
      const all = device ? this._registered((e) => e.device_id === device).map((e) => e.entity_id) : Object.keys(this.hass.states);
      const tail = device ? name : `${prefix ?? (kind === 'car' ? this.car.prefix : 'car_charger')}_${name}`;
      // The shortest match is the plainest: "..._range" before "..._total_range".
      id = all.filter((e) => fits(e, domain, tail)).sort((a, b) => a.length - b.length)[0] ?? this._loose(kind, domain, tail, name, device);
    }
    this.found.set(key, id);
    return id;
  }

  // The zappi's names have its serial number in the middle: sensor.<prefix>_myenergi_zappi_<serial>_<name>.
  _loose(kind, domain, tail, name, device) {
    if (kind === 'car' || device) return undefined;
    const start = `${domain}.${tail.slice(0, -name.length)}`;
    return Object.keys(this.hass.states).find((e) => e.startsWith(start) && e.endsWith(`_${name}`));
  }

  // Whether an entity belongs to this car, for the ones that aren't known by name in advance.
  mine(entityId) {
    const device = this.config.prefix && !this.config.device ? undefined : this.device('car');
    return device ? this.hass.entities[entityId]?.device_id === device : entityId.includes(this.config.prefix ?? this.car.prefix);
  }

  obj(key) {
    const s = this.hass.states[this.id(key)];
    return s && !MISSING.includes(s.state) ? s : undefined;
  }

  text(key) { return this.obj(key)?.state; }

  on(key) { return this.obj(key)?.state === 'on'; }

  num(key) {
    const n = parseFloat(this.text(key));
    return Number.isFinite(n) ? n : undefined;
  }

  unit(key) { return this.obj(key)?.attributes.unit_of_measurement; }

  km(key) {
    const n = this.num(key);
    return n !== undefined && this.unit(key) === 'mi' ? n * KM_PER_MI : n;
  }

  kwh(key) {
    const per = { kWh: 1, Wh: 0.001, kJ: 1 / 3600, MJ: 1 / 3.6 }[this.unit(key)];
    const n = this.num(key);
    return n === undefined || !per ? undefined : n * per;
  }

  // When the car itself sent this reading, if the integration says.
  sent(key) {
    const t = Date.parse(this.obj(key)?.attributes.timestamp);
    return Number.isFinite(t) ? t : undefined;
  }

  seen(key) {
    const s = this.obj(key);
    return s && (this.sent(key) ?? Date.parse(s.last_updated));
  }

  // The car's own number, or nothing if the car hasn't sent it for a while.
  fresh(key, days) {
    const t = this.sent(key);
    return t !== undefined && Date.now() - t > days * DAY ? undefined : this.num(key);
  }

  // The card's own setting, or else the grid price from the Energy dashboard.
  get priceSource() {
    const { price, price_entity: sensor } = this.config;
    return [price, sensor].find((p) => p !== undefined && p !== null && p !== '') ?? energy.price;
  }

  price() {
    const price = this.priceSource;
    if (price === undefined || price === false) return undefined;
    if (Number.isFinite(+price)) return +price;
    const s = this.hass.states[price];
    const n = parseFloat(s?.state) * ({ MWh: 0.001, Wh: 1000 }[s?.attributes.unit_of_measurement?.split('/')[1]] ?? 1);
    return Number.isFinite(n) ? n : undefined;
  }

  money(n) {
    const cur = this.config.currency ?? { EUR: '€', GBP: '£', USD: '$' }[this.hass.config?.currency] ?? '€';
    return n < 1 && cur !== '$' ? `${Math.round(n * 100)}${cur === '£' ? 'p' : 'c'}` : `${cur}${n.toFixed(2)}`;
  }

  get miles() { return this.config.units === 'mi'; }

  dist(km, digits = 0) {
    if (km === undefined) return '–';
    return `${(this.miles ? km / KM_PER_MI : km).toFixed(digits)} ${this.miles ? 'mi' : 'km'}`;
  }

  economy(kwh, km) {
    if (!kwh || !km) return undefined;
    return this.miles ? `${(km / KM_PER_MI / kwh).toFixed(1)} mi/kWh` : `${((kwh / km) * 100).toFixed(1)} kWh/100 km`;
  }

  // A myenergi zappi, which may be shared with another car.
  zappi() {
    if (this.config.charger === false) return undefined;
    const plug = this.obj('zappi_plug');
    if (!plug) return undefined;
    const w = this.num('zappi_power');
    return {
      text: plug.state,
      mode: this.text('zappi_mode'),
      since: Date.parse(plug.last_changed),
      plugged: plug.state !== 'EV Disconnected',
      charging: plug.state === 'Charging',
      kw: w === undefined || this.unit('zappi_power') === 'kW' ? w : w / 1000,
      session: this.num('zappi_session'),
    };
  }

  // Everything the cards show, worked out once.
  view() {
    const v = this.car.read(this);
    v.out = v.place !== undefined && v.place !== 'home' && !(v.plugged && this.zappi()?.plugged);
    // The zappi knows the power and reacts within a minute. The car can be half an hour behind,
    // so once the car says it's plugged in at home, trust the zappi for the rest.
    const z = v.plugged && !v.out ? this.zappi() : undefined;
    if (z?.plugged) {
      v.charging = z.charging;
      if (z.charging && z.kw > 0.1) v.kw = z.kw;
      if (z.session > 0) v.session = z.session;
    } else if (z && z.since > (v.plugSeen ?? 0)) {
      // The zappi saw the plug come out after the car last reported. If the car's word is newer,
      // it's on another charger, such as a 3-pin lead.
      Object.assign(v, { plugged: false, charging: false });
    }
    // What to draw beside the car: the zappi whenever the car is home, or a plain post for any other charger.
    v.zappi = v.out ? undefined : this.zappi();
    v.lead = !v.plugged ? undefined : v.zappi?.plugged ? 'zappi' : 'post';
    // An open charge flap is only news when nothing is plugged into it.
    v.open = Object.entries(v.panels).filter(([k, open]) => open && !(k === 'port' && v.plugged)).map(([k]) => k);
    return v;
  }
}

const PANEL_NAMES = {
  door_fl: 'front left door', door_fr: 'front right door', door_rl: 'rear left door', door_rr: 'rear right door',
  bonnet: 'bonnet', boot: 'boot', port: 'charge flap',
};

export function ago(t) {
  if (!t) return '';
  const min = Math.max(0, Math.round((Date.now() - t) / 60000));
  if (min < 2) return 'just now';
  if (min < 90) return `${min} min ago`;
  if (min < 36 * 60) return `${Math.round(min / 60)} h ago`;
  return `${Math.round(min / 1440)} days ago`;
}

export function lasting(min) {
  return min < 60 ? `${Math.round(min)} min` : `${Math.floor(min / 60)} h ${String(Math.round(min % 60)).padStart(2, '0')}`;
}

export function day(t) {
  const d = new Date(t);
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / DAY);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return d.toLocaleDateString(undefined, days < 7 ? { weekday: 'long' } : { weekday: 'short', day: 'numeric', month: 'short' });
}

function statusText(r, v) {
  let text;
  if (v.soc === undefined && v.range === undefined && v.locked === undefined) {
    return [...r.found.values()].some((id) => r.hass.states[id]) ? 'Waiting for the car' : 'Can\'t find the car. Pick it in this card\'s settings';
  }
  if (v.charging) {
    text = v.out ? 'Charging away from home' : 'Charging';
    if (v.kw > 0.05) text += ` · ${v.kw.toFixed(1)} kW`;
    if (v.minutes > 0) text += ` · ${lasting(v.minutes)} left`;
  } else if (v.driving) text = v.out ? 'Out · driving' : 'Switched on';
  else if (v.out) text = v.place === 'not_home' ? 'Out · parked' : `Parked at ${v.place}`;
  else if (v.plugged) text = v.finished || v.soc >= (v.target ?? 100) - 0.5 ? 'Plugged in · finished' : 'Plugged in · waiting';
  else text = v.locked === false ? 'Unlocked' : v.locked ? 'Locked' : 'Not plugged in';
  if (v.open.length) text += ` · ${v.open.length > 2 ? `${v.open.length} open` : `${v.open.map((k) => PANEL_NAMES[k]).join(' and ')} open`}`;
  else if (v.windows) text += ` · ${v.windows} window${v.windows > 1 ? 's' : ''} open`;
  return text;
}

// ---- shared card plumbing ----
// What the Energy dashboard says grid electricity costs: a number, or a sensor's id.
// Asked for once for all the cards, and again every half hour in case it changes.
const energy = { at: 0, price: undefined, asked: undefined };
function askEnergyPrice(hass) {
  if (Date.now() - energy.at > 1800000) {
    energy.at = Date.now();
    energy.asked = hass.callWS({ type: 'energy/get_prefs' }).then((prefs) => {
      // Older versions of Home Assistant keep the price one level down, in flow_from.
      const grid = (prefs.energy_sources ?? []).filter((s) => s.type === 'grid').flatMap((s) => s.flow_from ?? [s]);
      energy.price = grid.map((g) => g.entity_energy_price ?? g.number_energy_price).find((x) => x !== undefined && x !== null);
    }).catch(() => {}); // no Energy dashboard: costs stay hidden
  }
  return energy.asked;
}

const BASE_CSS = `
  :host{display:block}
  ha-card{overflow:hidden;color:var(--primary-text-color)}
  .wrap{container-type:inline-size}
  button{font:inherit;color:inherit;background:none;border:0;text-align:left;cursor:pointer}
  button:focus-visible,canvas:focus-visible{outline:2px solid var(--primary-color);outline-offset:-2px}
`;

class CarCard extends HTMLElement {
  // When the card is added, fill in the car that was found, so the settings show which one it is.
  static getStubConfig(hass) {
    const device = hass?.entities && new Reader(this.car).update(hass, {}).device('car');
    return device ? { device } : {};
  }

  // Home Assistant draws the settings form from this.
  static getConfigForm() {
    const { car } = this;
    const pick = (options, custom) => ({ select: { mode: 'dropdown', options, ...(custom && { custom_value: true }) } });
    const entity = ([key, [domain]]) => ({ name: key, selector: { entity: { filter: { domain } } } });
    const names = Object.fromEntries([...Object.entries(car.entities), ...Object.entries(ZAPPI)].map(([key, [, name]]) => {
      const words = `${key in ZAPPI ? 'zappi ' : ''}${name.replaceAll('_', ' ')}`;
      return [key, words[0].toUpperCase() + words.slice(1)];
    }));
    const options = {
      units: { label: 'Distance in', selector: pick(['km', 'mi']) },
      price: { label: 'Price per kWh', help: 'Leave empty to use the Energy dashboard\'s price', selector: { number: { min: 0, step: 'any', mode: 'box' } } },
      price_entity: { label: 'Or a price sensor', selector: { entity: { filter: { domain: ['sensor', 'input_number', 'number'] } } } },
      color: { label: 'Paint', help: 'Pick one, or type a colour such as #22456b', selector: pick(Object.keys(car.paints), true) },
      charger: { label: 'Show the zappi', selector: { boolean: {} }, default: true },
      charger_color: { label: 'Zappi colour', selector: pick(['white', 'black']) },
      show: { label: 'Rows before "Show all"', selector: { number: { min: 1, max: 50, mode: 'box' } } },
      road_factor: { label: 'Road distance home, as a multiple of the straight line', selector: { number: { min: 1, max: 3, step: 0.1, mode: 'box' } } },
      ...car.options,
    };
    const field = (name) => ({ name, selector: options[name].selector, ...('default' in options[name] && { default: options[name].default }) });
    return {
      schema: [
        { name: 'device', selector: { device: { filter: { integration: car.platform } } } },
        { name: 'charger_device', selector: { device: { filter: { integration: 'myenergi' } } } },
        ...this.fields.filter((name) => name in options).map(field),
        {
          name: 'entities', type: 'expandable', title: 'Choose sensors one by one', icon: 'mdi:tune',
          schema: [...Object.entries(car.entities), ...Object.entries(ZAPPI)].map(entity),
        },
      ],
      computeLabel: ({ name }) => ({ device: 'Your car', charger_device: 'Your zappi' })[name] ?? options[name]?.label ?? names[name] ?? name,
      computeHelper: ({ name }) => ({
        // The device pickers don't show their label, so say which is which here.
        device: 'Your car. Found on its own if you leave this empty', charger_device: 'Your zappi. Found on its own if you leave this empty',
        entities: 'Only needed if a reading is missing or wrong. Anything left empty is found from your car',
      })[name] ?? options[name]?.help,
      // These are fine in YAML, but the form would mangle them.
      assertConfig: (config) => {
        if (config.price !== undefined && typeof config.price !== 'number') throw new Error('Use price_entity for a sensor. Other prices can only be edited in YAML.');
        if (config.charger !== undefined && typeof config.charger !== 'boolean') throw new Error('A zappi prefix can only be edited in YAML.');
      },
    };
  }

  get car() { return this.constructor.car; }

  setConfig(config) {
    this._config = { ...config };
    this._reader ??= new Reader(this.car);
    this._seen = undefined;
    if (!this.shadowRoot) {
      this.attachShadow({ mode: 'open' });
      this._build();
    }
    this._refresh();
  }

  set hass(hass) {
    this._hass = hass;
    this._refresh();
  }

  // Home Assistant sends every state change in the house. Only redraw for this car's.
  _refresh() {
    if (!this._hass || !this._config) return;
    const r = this._reader.update(this._hass, this._config);
    r.view();
    const asked = askEnergyPrice(this._hass);
    if (asked !== this._asked) {
      this._asked = asked;
      asked.then(() => this._refresh());
    }
    const price = r.priceSource;
    const ids = [...r.found.values(), typeof price === 'string' ? price : undefined];
    const now = ids.map((id) => this._hass.states[id]);
    now.push(price);
    now.push(Math.floor(Date.now() / 60000)); // keeps "5 min ago" right
    if (this._seen?.length === now.length && now.every((s, i) => s === this._seen[i])) return;
    this._seen = now;
    this._render(r, r.view());
  }

  _frame(css, content) {
    const style = document.createElement('style');
    style.textContent = css;
    this.shadowRoot.innerHTML = html`${content}`;
    this.shadowRoot.prepend(style);
  }

  _more(entityId) {
    if (!entityId) return;
    this.dispatchEvent(new CustomEvent('hass-more-info', { bubbles: true, composed: true, detail: { entityId } }));
  }
}

// ---- the 3D card ----
const START_EL = 0.2;
const START_AZ = -0.62;
const SIDE_AZ = 1.05; // turned further, so the charge port or an open door is in view
const KPA = { kPa: 1, bar: 100, psi: 6.89476, hPa: 0.1, Pa: 0.001 };
const FOV = 26;
const TYRES = { tyre_fl: [1, 'front'], tyre_fr: [-1, 'front'], tyre_rl: [1, 'rear'], tyre_rr: [-1, 'rear'] };
const LOOKS = { // colour, metalness, roughness
  glass: ['#0a0d11', 0.2, 0.08], roof: ['#15181c', 0.7, 0.3], red: ['#a3121a', 0.2, 0.25], chrome: ['#c9ced6', 1, 0.2],
  alloy: ['#a9afb8', 0.95, 0.32], tyre: ['#131416', 0, 0.9], black: ['#121417', 0.3, 0.55], mirror: ['#aab4c0', 1, 0.05],
  logo: ['#dfe5ee', 0.6, 0.3], seat: ['#1a1c20', 0, 0.8], cabin: ['#0e1013', 0, 0.9], lamp: ['#dfe6f0', 0.4, 0.2],
  lens: ['#10141a', 0.3, 0.1], satin: ['#565c64', 0.8, 0.45], well: ['#1d2024', 0.1, 0.7],
};

const CSS_3D = `${BASE_CSS}
  .stage{position:relative;height:clamp(210px,54cqw,420px)}
  canvas,.fallback{position:absolute;inset:0;width:100%;height:100%}
  canvas{touch-action:pan-y;cursor:grab}
  .fallback{display:grid;place-items:center;color:var(--secondary-text-color)}
  .tyre{position:absolute;left:0;top:0;padding:3px 8px;border-radius:11px;font-size:13px;font-weight:600;
    white-space:nowrap;color:#fff;background:rgba(20,24,30,.78);visibility:hidden}
  .tyre.alert{background:#c5221f}
  .head{display:flex;align-items:baseline;justify-content:space-between;gap:12px;padding:14px 16px 0}
  .status{font-size:15px;font-weight:500}
  .when{font-size:12px;color:var(--secondary-text-color);white-space:nowrap}
  .charging .status{color:var(--success-color,#34a853)}
  .warn .status{color:var(--warning-color,#ffa600)}
  .info{padding:4px 16px 12px}
  .gauge{display:flex;align-items:center;gap:8px;width:100%;padding:3px 0}
  .gauge ha-icon{--mdc-icon-size:18px;color:var(--secondary-text-color)}
  .bar{flex:1;position:relative;height:8px;border-radius:4px;background:var(--divider-color,rgba(127,127,127,.3))}
  .fill{height:100%;border-radius:4px;background:var(--success-color,#34a853);transition:width .6s}
  .fill.fuel{background:var(--amber-color,#ffa000)}
  .fill.low{background:var(--error-color,#db4437)}
  .limit{position:absolute;top:-3px;width:2px;height:14px;border-radius:1px;background:var(--primary-text-color);opacity:.7}
  .stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(76px,1fr));gap:8px;margin-top:10px}
  .stats button{padding:4px 0;min-height:44px}
  .v{display:block;font-size:clamp(20px,5.6cqw,28px);font-weight:600;line-height:1.15;white-space:nowrap}
  .l{display:block;font-size:13px;color:var(--secondary-text-color)}
  .credit{margin-top:8px;font-size:11px;color:var(--secondary-text-color)}
  .credit a{color:inherit}
  @media (prefers-reduced-motion:reduce){.fill{transition:none}}
`;

// A Type 2 plug, facing -z with its pins at the origin. The handle drops away from the car.
function makePlug() {
  const plug = new Group();
  const rubber = new MeshStandardMaterial({ color: '#17191c', roughness: 0.6 });
  const grip = new MeshStandardMaterial({ color: '#2c3036', roughness: 0.45 });
  const nose = new Mesh(new CylinderGeometry(0.029, 0.029, 0.07, 28), rubber);
  nose.rotation.x = Math.PI / 2;
  nose.position.z = 0.025;
  const collar = new Mesh(new CylinderGeometry(0.036, 0.033, 0.035, 28), grip);
  collar.rotation.x = Math.PI / 2;
  collar.position.z = 0.075;
  const curve = new CatmullRomCurve3([[0, 0, 0.08], [0, -0.004, 0.115], [0, -0.035, 0.15], [0, -0.1, 0.17]].map((p) => new Vector3(...p)));
  const handle = new Mesh(new TubeGeometry(curve, 24, 0.024, 16), grip);
  const cap = new Mesh(new SphereGeometry(0.024, 16, 10), grip);
  cap.position.set(0, -0.1, 0.17);
  plug.add(nose, collar, handle, cap);
  plug.userData.rubber = rubber;
  return plug;
}

// A myenergi zappi v2.1, tethered, 282 x 439 x 122 mm, drawn from the pictures in its manual. Faces +z.
function makeZappi() {
  const stand = new Group();
  const unit = new Group();
  unit.position.set(0, 1.16, 0.09);
  stand.add(unit);
  const shell = new MeshStandardMaterial({ color: '#eceeee', roughness: 0.38 });
  const trim = new MeshStandardMaterial({ color: '#7f858c', roughness: 0.5 });
  const panel = new MeshStandardMaterial({ color: '#8f959c', roughness: 0.42, metalness: 0.15 });
  const dark = new MeshStandardMaterial({ color: '#1f2226', roughness: 0.6 });
  const metal = new MeshStandardMaterial({ color: '#565c64', roughness: 0.4, metalness: 0.8 });
  const add = (geometry, material, x, y, z, to = unit) => {
    const m = new Mesh(geometry, material);
    m.position.set(x, y, z);
    to.add(m);
    return m;
  };
  // Round at the top, waisted a little, and coming to a blunt point at the bottom.
  const outline = (w, top, hip, foot) => {
    const o = new Shape();
    const shoulder = top - w;
    o.moveTo(w, shoulder);
    o.absarc(0, shoulder, w, 0, Math.PI, false);
    o.quadraticCurveTo(-w * 0.94, (shoulder + hip) / 2, -w * 0.98, hip);
    o.lineTo(-w * 0.2, foot);
    o.quadraticCurveTo(0, foot - 0.006, w * 0.2, foot);
    o.lineTo(w * 0.98, hip);
    o.quadraticCurveTo(w * 0.94, (shoulder + hip) / 2, w, shoulder);
    return o;
  };
  const slab = (shape, depth, bevel) => new ExtrudeGeometry(shape, {
    depth, curveSegments: 32, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelOffset: -bevel, bevelSegments: 5,
  });
  add(slab(outline(0.141, 0.2195, -0.155, -0.213), 0.05, 0), trim, 0, 0, -0.061);
  add(slab(outline(0.137, 0.2155, -0.152, -0.209), 0.034, 0.02), shell, 0, 0, -0.024);
  // The grey face, with the display, four buttons and the bolt that lights up.
  const face = new Shape();
  face.moveTo(0.075, 0.085);
  face.absarc(0, 0.085, 0.075, 0, Math.PI, false);
  face.lineTo(-0.068, -0.09);
  face.quadraticCurveTo(-0.066, -0.115, -0.04, -0.115);
  face.lineTo(0.04, -0.115);
  face.quadraticCurveTo(0.066, -0.115, 0.068, -0.09);
  add(slab(face, 0.006, 0.004), panel, 0, 0, 0.022);
  add(new BoxGeometry(0.078, 0.046, 0.004), dark, 0, 0.098, 0.036);
  const c = document.createElement('canvas');
  c.width = 288;
  c.height = 160;
  const screen = new CanvasTexture(c);
  screen.colorSpace = SRGBColorSpace;
  add(new PlaneGeometry(0.07, 0.039), new MeshBasicMaterial({ map: screen, toneMapped: false }), 0, 0.098, 0.0385);
  const pale = new MeshStandardMaterial({ color: '#e9ecef', roughness: 0.4 });
  for (const x of [-0.033, -0.011, 0.011, 0.033]) add(new CylinderGeometry(0.0082, 0.0082, 0.005, 20), pale, x, 0.055, 0.035).rotation.x = Math.PI / 2;
  const bolt = new MeshBasicMaterial({ color: '#c4ccd4', toneMapped: false });
  const zig = new Shape([[0.006, 0.019], [-0.014, -0.003], [-0.002, -0.003], [-0.006, -0.019], [0.014, 0.003], [0.002, 0.003]].map((p) => new Vector2(...p)));
  add(new ShapeGeometry(zig), bolt, 0, 0.018, 0.0335);
  // The name runs up the right-hand side.
  const t = document.createElement('canvas');
  t.width = 256;
  t.height = 96;
  const pen = t.getContext('2d');
  pen.fillStyle = '#fff';
  pen.font = '300 84px "Century Gothic", "Avenir Next", Futura, sans-serif';
  pen.textAlign = 'center';
  pen.textBaseline = 'middle';
  pen.fillText('zappi', 128, 40, 240);
  const word = new MeshBasicMaterial({ map: new CanvasTexture(t), transparent: true, depthWrite: false });
  add(new PlaneGeometry(0.1, 0.0375), word, 0.098, -0.07, 0.0305).rotation.z = Math.PI / 2;
  // Holster
  add(new CylinderGeometry(0.047, 0.055, 0.03, 36), panel, 0, -0.062, 0.043).rotation.x = Math.PI / 2;
  add(new CylinderGeometry(0.034, 0.034, 0.004, 28), dark, 0, -0.062, 0.0575).rotation.x = Math.PI / 2;
  add(new CylinderGeometry(0.016, 0.02, 0.05, 16), dark, -0.05, -0.215, -0.03);
  // The cable when nobody's using it: looped round the unit, with the plug in its holster.
  const stowed = new Group();
  unit.add(stowed);
  const plug = makePlug();
  plug.position.set(0, -0.062, 0.03);
  stowed.add(plug);
  const loops = [[-0.05, -0.235, -0.03]];
  for (let k = 0; k <= 60; k++) {
    const a = Math.PI + 0.35 + (k / 60) * Math.PI * 5.6;
    loops.push([0.168 * Math.sin(a), -0.04 + 0.275 * Math.cos(a) - (Math.cos(a) < 0 ? 0.012 * (k / 60) * 3 : 0), -0.045 + 0.05 * (k / 60)]);
  }
  loops.push([0.05, -0.36, 0.06], [0.01, -0.3, 0.17], [0, -0.2, 0.2], [0, -0.162, 0.2]);
  stowed.add(new Mesh(new TubeGeometry(new CatmullRomCurve3(loops.map((p) => new Vector3(...p)), false, 'centripetal'), 400, 0.0115, 10), plug.userData.rubber));
  // Post
  add(new BoxGeometry(0.1, 1.36, 0.05), metal, 0, 0.68, 0, stand);
  add(new BoxGeometry(0.24, 0.012, 0.2), metal, 0, 0.006, 0, stand);

  let shown;
  const write = (z) => {
    const lines = [z.text, z.mode ?? '', z.charging && z.kw ? `${z.kw} kW` : '', z.session ? `${z.session} kWh` : ''];
    if (lines.join() === shown) return;
    shown = lines.join();
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#a9cdea';
    ctx.fillRect(0, 0, 288, 160);
    ctx.fillStyle = '#12202e';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.font = '600 34px sans-serif';
    ctx.fillText(lines[0], 144, 34, 270);
    ctx.fillRect(12, 60, 264, 2);
    ctx.font = '26px sans-serif';
    ctx.fillText(lines[1], 144, 84, 270);
    ctx.font = '600 34px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(lines[2], 14, 128, 124);
    ctx.textAlign = 'right';
    ctx.fillText(lines[3], 274, 128, 130);
    screen.needsUpdate = true;
  };
  return { stand, unit, shell, word, bolt, stowed, write };
}

// Home Assistant takes a card off the page when you leave its tab, and puts it back, or makes a new one, when you
// return. Building the 3D view is the slow part, so the last one for each car is kept for a while, ready to go back in.
const KEEP = 5 * 60000;
const kept = new Map();

function keep(gl) {
  discard(kept.get(gl.type));
  kept.set(gl.type, gl);
  gl.expiry = setTimeout(() => discard(gl), KEEP);
}

function takeBack(type) {
  const gl = kept.get(type);
  kept.delete(type);
  clearTimeout(gl?.expiry);
  return gl;
}

function discard(gl) {
  if (!gl || gl.gone) return;
  gl.gone = true;
  clearTimeout(gl.expiry);
  if (kept.get(gl.type) === gl) kept.delete(gl.type);
  gl.scene.traverse((o) => { o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose?.(); });
  gl.env.dispose();
  gl.renderer.dispose();
  gl.renderer.forceContextLoss();
}

export class Car3dCard extends CarCard {
  static fields = ['color', 'steering', 'units', 'tyre_unit', 'tank', 'charger', 'charger_color'];

  getCardSize() { return 7; }
  getGridOptions() { return { columns: 'full', rows: 'auto', min_columns: 6 }; }
  connectedCallback() { if (this.shadowRoot) this._show3d(); }
  disconnectedCallback() {
    const gl = this._detach();
    if (gl) keep(gl);
  }

  _build() {
    const m = this.car.model;
    this._frame(CSS_3D, html`
      <ha-card><div class="wrap">
        <div class="head"><div class="status"></div><div class="when"></div></div>
        <div class="stage"><div class="view"></div>
          ${Object.keys(TYRES).map((k) => html`<button class="tyre" data-key="${k}"></button>`)}</div>
        <div class="info">
          <div class="gauges"></div>
          <div class="stats"></div>
          <div class="credit">3D model: <a href="${m.source}" target="_blank" rel="noopener">${m.title}</a> by ${m.author},
            <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>, modified</div>
        </div>
      </div></ha-card>`);
    this._wrap = this.shadowRoot.querySelector('.wrap');
    this._view = this.shadowRoot.querySelector('.view');
    this.shadowRoot.addEventListener('click', (e) => {
      const key = e.target.closest('button[data-key]')?.dataset.key;
      if (key) this._more(this._reader.id(key));
    });
    if (this.isConnected) this._show3d();
  }

  _render(r, v) {
    const $ = (q) => this.shadowRoot.querySelector(q);
    this._wrap.classList.toggle('charging', v.charging);
    this._wrap.classList.toggle('warn', !v.charging && !v.driving && (v.open.length > 0 || v.windows > 0 || v.locked === false));
    $('.status').textContent = statusText(r, v);
    $('.when').textContent = v.updated ? `Updated ${ago(v.updated)}` : '';
    this._gauges(this.car.gauges?.(r, v) ?? [{ key: 'soc', name: 'Battery', level: v.soc, low: v.soc < this.car.low, limit: v.target }]);
    $('.stats').innerHTML = html`${this.car.stats(r, v).filter(Boolean)
      .map(([key, value, label]) => html`<button data-key="${key}"><span class="v">${value}</span><span class="l">${label}</span></button>`)}`;
    const unit = this._config.tyre_unit ?? 'psi';
    for (const k of Object.keys(TYRES)) {
      const el = this.shadowRoot.querySelector(`.tyre[data-key=${k}]`);
      const from = KPA[r.unit(k)];
      const n = r.num(k);
      el.textContent = n && from ? `${((n * from) / KPA[unit]).toFixed(unit === 'bar' ? 1 : 0)} ${unit}` : '';
      el.classList.toggle('alert', !!v.softTyres?.includes(k));
    }
    const z = v.zappi;
    const look = {
      ...v.panels, port: v.plugged || !!v.panels.port, plugged: v.plugged, lead: v.lead, charging: v.charging, lights: v.lights,
      paint: this._config.color ?? v.paint, shell: this._config.charger_color,
      zappi: z && { text: z.text, plugged: z.plugged, charging: z.charging, mode: z.mode, kw: z.kw?.toFixed(1), session: z.session >= 0 ? z.session.toFixed(1) : undefined },
    };
    const key = JSON.stringify(look);
    if (key === this._lookKey) { this._draw(); return; }
    const before = this._look;
    this._lookKey = key;
    this._look = look;
    this._applyLook(!before || Object.keys(v.panels).some((k) => before[k] !== look[k]) || before.lead !== look.lead || !before.zappi !== !look.zappi);
  }

  // One bar for each thing the car runs on. With more than one, each gets an icon.
  _gauges(list) {
    const box = this.shadowRoot.querySelector('.gauges');
    const kinds = list.map((g) => g.key).join();
    if (box.dataset.kinds !== kinds) {
      box.dataset.kinds = kinds;
      box.innerHTML = html`${list.map((g) => html`<button class="gauge" data-key="${g.key}">${list.length > 1 && html`<ha-icon icon="${g.icon}"></ha-icon>`}
        <span class="bar"><div class="fill ${g.kind}"></div><div class="limit" hidden></div></span></button>`)}`;
    }
    list.forEach((g, i) => {
      const el = box.children[i];
      const level = Math.min(100, Math.max(0, g.level ?? 0));
      el.setAttribute('aria-label', `${g.name} ${g.level === undefined ? 'unknown' : `${Math.round(level)}%`}`);
      el.querySelector('.fill').style.width = `${level}%`;
      el.querySelector('.fill').classList.toggle('low', !!g.low);
      el.querySelector('.limit').hidden = !(g.limit > 0 && g.limit < 100);
      el.querySelector('.limit').style.left = `${g.limit}%`;
    });
  }

  _applyLook(moved) {
    const gl = this._gl;
    const look = this._look;
    if (!gl?.car || !look) return;
    gl.canvas.setAttribute('aria-label', `3D ${this.car.name}. Drag or use the left and right arrow keys to spin it.`);
    gl.post.visible = look.lead === 'post';
    this._showZappi(gl.zappi, look);
    for (const f of gl.flows) f.visible = !!look.charging;
    for (const [k, p] of Object.entries(gl.panels)) p.to = look[k] ? p.angle : 0;
    for (const h of gl.halos) h.visible = !!look.lights;
    const { lamp, red, paint } = gl.materials;
    if (lamp) { lamp.emissive.set('#fff6e0'); lamp.emissiveIntensity = look.lights ? 3 : 0; }
    if (red) { red.emissive.set('#ff0000'); red.emissiveIntensity = look.lights ? 0.8 : 0; }
    const name = String(look.paint ?? '').toLowerCase();
    const known = Object.entries(this.car.paints).find(([k]) => name.includes(k));
    paint.color.set(known?.[1] ?? (/^#[0-9a-f]{6}$/i.test(name) ? name : Object.values(this.car.paints)[0]));
    if (moved) {
      this._resize(gl);
      if (!gl.touched) this._turnTo(gl, this._homeAz());
    }
    this._draw();
  }

  // Start on whichever side has something to show.
  _homeAz() {
    const l = this._look ?? {};
    if (l.door_fl || l.door_rl) return SIDE_AZ;
    if (l.door_fr || l.door_rr) return -SIDE_AZ;
    if (l.boot) return 2.5;
    if (l.plugged) return Math.sign(this.car.model.port[0]) * this.car.model.portAz;
    return (l.zappi && this.car.model.restAz) || START_AZ;
  }

  _turnTo(gl, az) {
    if (calm()) gl.az = az;
    else gl.intro = az;
  }

  // The view kept from last time, or a new one once the rest of the card is on screen.
  _show3d() {
    if (this._gl || this._failed) return;
    const gl = takeBack(this.car.type);
    if (gl) {
      this._attach(gl);
      if (gl.car) this._ready(gl);
      return;
    }
    requestAnimationFrame(() => setTimeout(() => { if (this.isConnected) this._start3d(); }));
  }

  // Draws only when something moves.
  async _start3d() {
    if (this._gl || this._failed) return;
    const canvas = document.createElement('canvas');
    canvas.tabIndex = 0;
    canvas.setAttribute('role', 'img');
    let renderer;
    try {
      renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
    } catch (e) {
      this._showFallback(e);
      return;
    }
    const gl = { type: this.car.type, renderer, canvas, az: this._homeAz(), el: START_EL, v: 0, radius: 1, zoom: 1, visible: true, target: new Vector3(), materials: {}, panels: {} };
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    gl.camera = new PerspectiveCamera(FOV, 1, 0.1, 60);
    gl.scene = new Scene();
    const pmrem = new PMREMGenerator(renderer);
    const room = new RoomEnvironment();
    gl.env = pmrem.fromScene(room, 0.04);
    gl.scene.environment = gl.env.texture;
    room.dispose();
    pmrem.dispose();
    // Picks out the edges of dark paint on a dark theme.
    for (const [x, y, z, power] of [[-4, 3, -4, 2.2], [5, 2.5, -2, 1.6], [0, 5, 5, 0.8]]) {
      const light = new DirectionalLight('#dfe9ff', power);
      light.position.set(x, y, z);
      gl.scene.add(light);
    }
    this._bindSpin(gl);
    this._attach(gl);
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this._lost(gl, new Error('3D view was closed by the browser'));
    });
    try {
      const loader = new GLTFLoader();
      loader.setMeshoptDecoder(MeshoptDecoder);
      const { scene: car } = await loader.parseAsync(this.car.model.glb.slice().buffer, '');
      if (gl.gone) return;
      this._dress(gl, car);
      gl.scene.add(car);
      const box = new Box3().setFromObject(car);
      gl.size = box.getSize(new Vector3());
      box.getCenter(gl.target);
      gl.target.y -= gl.size.y * 0.09; // the near side hangs lower in perspective
      gl.floor = this._makeFloor(gl);
      gl.scene.add(gl.floor);
      this._hinge(gl, car);
      this._addPost(gl, car);
      this._addZappi(gl, car);
      this._addHalos(gl, car);
      // Lets the browser prepare the shaders without holding up the page, where it can.
      await gl.renderer.compileAsync(gl.scene, gl.camera);
      if (gl.gone) return;
      gl.car = car;
      gl.card?._ready(gl, true); // may be a newer card by now, or none
    } catch (e) {
      this._lost(gl, e);
    }
  }

  // Puts a view in this card.
  _attach(gl) {
    this._gl = gl;
    gl.card = this;
    this._view.replaceChildren(gl.canvas);
    gl.resize = new ResizeObserver(() => this._resize(gl));
    gl.resize.observe(gl.canvas);
    gl.seen = new IntersectionObserver(([e]) => { gl.visible = e.isIntersecting; if (gl.visible) this._draw(); });
    gl.seen.observe(gl.canvas);
    gl.onShow = () => { if (!document.hidden) this._draw(); };
    document.addEventListener('visibilitychange', gl.onShow);
  }

  _ready(gl, first = false) {
    Object.assign(gl, { zoom: 1, el: START_EL, v: 0, intro: undefined, touched: false });
    this._resize(gl);
    this._applyLook(false);
    gl.az = this._homeAz();
    if (first && !calm()) { gl.intro = gl.az; gl.az += 1.1; }
    this._draw();
  }

  // Takes the view out of this card, still in one piece.
  _detach() {
    const gl = this._gl;
    if (!gl) return undefined;
    this._gl = undefined;
    gl.card = undefined;
    cancelAnimationFrame(gl.frame);
    gl.frame = undefined;
    clearTimeout(gl.timer);
    gl.resize.disconnect();
    gl.seen.disconnect();
    document.removeEventListener('visibilitychange', gl.onShow);
    gl.canvas.remove();
    for (const el of this.shadowRoot.querySelectorAll('.tyre')) el.style.visibility = 'hidden';
    return gl;
  }

  // Something went wrong with a view, whichever card has it now.
  _lost(gl, error) {
    if (gl.gone) return;
    const { card } = gl;
    card?._detach();
    discard(gl);
    card?._showFallback(error);
  }

  // Meshes are named <panel>__<material>.
  _dress(gl, car) {
    car.traverse((o) => {
      if (!o.isMesh) return;
      const [panel, look] = o.name.split('__');
      o.userData.panel = panel;
      if (!gl.materials[look]) {
        const [color, metalness, roughness] = LOOKS[look] ?? ['#ffffff', ...this.car.model.paintLook];
        const m = new MeshStandardMaterial({ color, metalness, roughness, side: DoubleSide });
        if (look === 'glass') Object.assign(m, { transparent: true, opacity: 0.86 });
        if (look === 'lens') Object.assign(m, { transparent: true, opacity: 0.35 });
        gl.materials[look] = m;
      }
      o.material.dispose();
      o.material = gl.materials[look];
      if (look === 'glass' || look === 'lens') o.renderOrder = 1;
    });
  }

  _hinge(gl, car) {
    for (const [name, [at, axis, angle]] of Object.entries(this.car.model.hinges)) {
      const pivot = new Group();
      pivot.position.set(...at);
      car.add(pivot);
      car.updateMatrixWorld(true);
      const parts = [];
      car.traverse((o) => { if (o.userData.panel === name) parts.push(o); });
      for (const o of parts) pivot.attach(o);
      gl.panels[name] = { pivot, axis, angle, to: 0 };
    }
  }

  // Soft shadow under the car, which turns into a green glow while charging.
  _makeFloor(gl) {
    const floor = new Mesh(
      new PlaneGeometry(gl.size.x * 1.35, gl.size.z * 1.15),
      new MeshBasicMaterial({
        map: this._glow([[0, 'rgba(255,255,255,1)'], [0.55, 'rgba(255,255,255,.75)'], [1, 'rgba(255,255,255,0)']], 128),
        transparent: true, depthWrite: false, toneMapped: false,
      }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(gl.target.x, 0.002, gl.target.z);
    floor.renderOrder = -1;
    return floor;
  }

  _glow(stops, size) {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const ctx = c.getContext('2d');
    const h = size / 2;
    const g = ctx.createRadialGradient(h, h, 0, h, h, h);
    for (const [at, color] of stops) g.addColorStop(at, color);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    return new CanvasTexture(c);
  }

  // A Type 2 plug in the car's socket, and a cable from it through the given points.
  _addCable(gl, group, points) {
    const [px, py, pz] = this.car.model.port;
    const s = Math.sign(px);
    const plug = makePlug();
    plug.position.set(px, py, pz);
    plug.rotation.y = s * (Math.PI / 2);
    group.add(plug);
    const path = new CatmullRomCurve3([
      [px + s * 0.17, py - 0.1, pz], [px + s * 0.2, py - 0.2, pz], [px + s * 0.27, py * 0.4, pz], ...points,
    ].map((p) => new Vector3(...p)), false, 'centripetal');
    const length = path.getLength();
    const steps = Math.round(length * 50);
    group.add(new Mesh(new TubeGeometry(path, steps, 0.013, 10), plug.userData.rubber));
    // Pulses of light that run from the charger to the car while charging.
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 1;
    const ctx = c.getContext('2d');
    const g = ctx.createLinearGradient(0, 0, 64, 0);
    g.addColorStop(0, 'rgba(70,255,130,.25)');
    g.addColorStop(0.5, 'rgba(70,255,130,1)');
    g.addColorStop(1, 'rgba(70,255,130,.25)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 1);
    const map = new CanvasTexture(c);
    map.wrapS = RepeatWrapping;
    map.repeat.x = Math.round(length * 2.4);
    const flow = new Mesh(new TubeGeometry(path, steps, 0.021, 10),
      new MeshBasicMaterial({ map, transparent: true, depthWrite: false, toneMapped: false }));
    group.add(flow);
    (gl.flows ??= []).push(flow);
  }

  // Any charger that isn't the zappi: a plain post beside the port.
  _addPost(gl, car) {
    const [px, , pz] = this.car.model.port;
    const s = Math.sign(px);
    const at = [px + s * 0.8, pz - 0.3];
    gl.post = new Group();
    const add = (geometry, material, x, y, z) => {
      const m = new Mesh(geometry, material);
      m.position.set(x, y, z);
      gl.post.add(m);
      return m;
    };
    add(new BoxGeometry(0.07, 0.8, 0.07), new MeshStandardMaterial({ color: '#1b1e22', roughness: 0.55 }), at[0], 0.4, at[1]);
    add(new BoxGeometry(0.14, 0.36, 0.26), new MeshStandardMaterial({ color: '#2b2f35', roughness: 0.35 }), at[0], 0.9, at[1]);
    gl.led = add(new BoxGeometry(0.008, 0.025, 0.16), new MeshBasicMaterial({ color: '#4da3ff' }), at[0] - s * 0.072, 0.98, at[1]);
    this._addCable(gl, gl.post, [
      [px + s * 0.38, 0.018, pz + 0.2], [px + s * 0.6, 0.018, pz + 0.24], [px + s * 0.76, 0.018, pz + 0.06],
      [px + s * 0.74, 0.1, pz - 0.15], [px + s * 0.74, 0.45, pz - 0.22], [at[0], 0.74, at[1] + 0.08],
    ]);
    car.add(gl.post);
  }

  // The zappi on its post, at the end of the car nearest the charge port.
  _addZappi(gl, car) {
    const { at: [x, z], face, cable } = this.car.model.charger;
    const zappi = makeZappi();
    zappi.stand.position.set(x, 0, z);
    zappi.stand.rotation.y = face;
    const shade = new Mesh(new PlaneGeometry(0.75, 0.6), new MeshBasicMaterial({
      map: this._glow([[0, 'rgba(0,0,0,.6)'], [1, 'rgba(0,0,0,0)']], 64), transparent: true, depthWrite: false, toneMapped: false,
    }));
    shade.rotation.x = -Math.PI / 2;
    shade.position.y = 0.003;
    zappi.stand.add(shade);
    zappi.stand.updateMatrixWorld(true);
    const out = (px, py, pz) => zappi.unit.localToWorld(new Vector3(px, py, pz)).toArray();
    const foot = zappi.stand.localToWorld(new Vector3(-0.1, 0.018, 0.16)).toArray();
    zappi.lead = new Group();
    this._addCable(gl, zappi.lead, [...cable.map(([cx, cz]) => [cx, 0.018, cz]), foot, out(-0.07, -0.55, 0.05), out(-0.05, -0.3, 0), out(-0.05, -0.21, 0)]);
    car.add(zappi.stand, zappi.lead);
    gl.zappi = zappi;
  }

  _showZappi(zappi, look) {
    const z = look.zappi;
    zappi.stand.visible = !!z;
    zappi.lead.visible = look.lead === 'zappi';
    if (!z) return;
    zappi.stowed.visible = !z.plugged; // gone if it's in the other car
    zappi.shell.color.set(look.shell === 'black' ? '#1b1d20' : '#eceeee');
    zappi.word.color.set(look.shell === 'black' ? '#8b9096' : '#777c82');
    const fault = /fault|error/i.test(z.text);
    zappi.bolt.color.set(fault ? '#ff3b30' : z.charging ? '#34e070' : z.plugged ? '#4da3ff' : '#c4ccd4');
    zappi.write(z);
  }

  _addHalos(gl, car) {
    const map = this._glow([[0, 'rgba(255,250,235,.95)'], [0.25, 'rgba(255,245,215,.5)'], [1, 'rgba(255,240,200,0)']], 64);
    gl.halos = [1, -1].map((s) => {
      const [x, y, z] = this.car.model.lamp;
      const halo = new Sprite(new SpriteMaterial({ map, depthWrite: false, toneMapped: false }));
      halo.position.set(x * s, y, z);
      halo.scale.setScalar(0.55);
      car.add(halo);
      return halo;
    });
  }

  _placeTyres(gl) {
    const { clientWidth: w, clientHeight: h } = gl.canvas;
    const side = Math.sin(gl.az);
    const p = new Vector3();
    for (const [k, [s, end]] of Object.entries(TYRES)) {
      const el = this.shadowRoot.querySelector(`.tyre[data-key=${k}]`);
      const show = el.textContent && s * side > 0.2;
      el.style.visibility = show ? 'visible' : 'hidden';
      if (!show) continue;
      p.set(s * (gl.size.x / 2 + 0.02), 0.06, this.car.model.axles[end]).project(gl.camera);
      const x = Math.min(w - 32, Math.max(32, ((p.x + 1) / 2) * w));
      const y = Math.min(h - 13, ((1 - p.y) / 2) * h);
      el.style.transform = `translate(${x}px,${y}px) translate(-50%,-50%)`;
    }
  }

  _showFallback(error) {
    console.warn('Car card: no 3D view.', this.localName, error);
    this._failed = true;
    const el = document.createElement('div');
    el.className = 'fallback';
    el.textContent = "The 3D view isn't available on this device.";
    this._view.replaceChildren(el);
  }

  _resize(gl) {
    const { clientWidth: w, clientHeight: h } = gl.canvas;
    if (!w || !h) return;
    if (w !== gl.w || h !== gl.h) { // setting the size wipes the picture, even if it's the same
      Object.assign(gl, { w, h });
      gl.renderer.setSize(w, h, false);
      gl.camera.aspect = w / h;
      gl.camera.updateProjectionMatrix();
    }
    if (gl.size) {
      // Far enough back that the car fits at every angle.
      const l = this._look ?? {};
      const t = Math.tan((FOV * Math.PI) / 360);
      const doors = l.door_fl || l.door_fr || l.door_rl || l.door_rr;
      let turn = (Math.hypot(gl.size.x, gl.size.z) / 2) * (l.lead || doors ? 1.1 : 1);
      gl.aim = gl.target.clone();
      if (l.zappi) {
        // Look at the middle of the car and the zappi together.
        const [x, z] = this.car.model.charger.at;
        const to = new Vector3(x - gl.target.x, 0, z - gl.target.z);
        const reach = to.length() + 0.15;
        turn = Math.max(turn, (reach + turn) / 2);
        gl.aim.addScaledVector(to.normalize(), Math.max(0, reach - turn));
        gl.aim.y -= 0.14; // its foot is the lowest thing in view
      }
      const tall = gl.size.y * (l.boot || l.bonnet ? 0.98 : 0.82);
      gl.radius = Math.max((turn / (t * gl.camera.aspect)) * 0.94, tall / t) + turn * 0.45;
    }
    this._draw();
  }

  _bindSpin(gl) {
    const c = gl.canvas;
    let last;
    let pinch;
    const fingers = new Map();
    const spread = () => {
      const [a, b] = [...fingers.values()];
      return Math.hypot(a.x - b.x, a.y - b.y);
    };
    c.addEventListener('pointerdown', (e) => {
      fingers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
      c.setPointerCapture(e.pointerId);
      gl.v = 0;
      gl.intro = undefined;
      gl.touched = true;
      if (fingers.size === 2) pinch = { from: spread(), zoom: gl.zoom };
      if (fingers.size > 1) return;
      last = { id: e.pointerId, x: e.clientX, y: e.clientY };
    });
    c.addEventListener('pointermove', (e) => {
      if (!fingers.has(e.pointerId)) return;
      fingers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
      if (pinch) {
        if (fingers.size === 2) gl.zoom = Math.min(2.5, Math.max(0.7, (pinch.zoom * spread()) / Math.max(pinch.from, 1)));
        gl.card?._draw(true);
        return;
      }
      if (!last || e.pointerId !== last.id) return;
      const dx = e.clientX - last.x;
      const dy = e.clientY - last.y;
      Object.assign(last, { x: e.clientX, y: e.clientY, t: e.timeStamp });
      gl.v = -dx * 0.009;
      gl.az += gl.v;
      gl.el = Math.min(1.2, Math.max(0.02, gl.el + dy * 0.006));
      gl.card?._draw(true);
    });
    const end = (e) => {
      fingers.delete(e.pointerId);
      if (pinch) {
        if (!fingers.size) pinch = undefined;
        last = undefined;
        return;
      }
      if (!last || e.pointerId !== last.id) return;
      if (e.timeStamp - (last.t ?? 0) > 80) gl.v = 0; // held still before letting go
      last = undefined;
      gl.card?._draw();
    };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
    c.addEventListener('dblclick', () => {
      Object.assign(gl, { zoom: 1, az: gl.card._homeAz(), el: START_EL, v: 0, intro: undefined, touched: false });
      gl.card?._draw();
    });
    c.addEventListener('keydown', (e) => {
      const step = { ArrowLeft: -0.2, ArrowRight: 0.2 }[e.key];
      if (!step) return;
      e.preventDefault();
      gl.intro = undefined;
      gl.touched = true;
      gl.az += step;
      gl.card?._draw();
    });
  }

  _draw(dragging = false) {
    const gl = this._gl;
    if (!gl || gl.frame) return;
    gl.frame = requestAnimationFrame(() => {
      gl.frame = undefined;
      if (this._gl !== gl || !gl.car) return;
      if (gl.intro !== undefined) {
        gl.az += (gl.intro - gl.az) * 0.06;
        if (Math.abs(gl.intro - gl.az) < 0.003) { gl.az = gl.intro; gl.intro = undefined; }
      } else if (!dragging && gl.v) {
        gl.az += gl.v;
        gl.v = Math.abs(gl.v) < 0.001 ? 0 : gl.v * 0.93;
      }
      let swinging = false;
      for (const p of Object.values(gl.panels)) {
        const left = p.to - p.pivot.rotation[p.axis];
        if (!left) continue;
        const done = calm() || Math.abs(left) < 0.004;
        p.pivot.rotation[p.axis] = done ? p.to : p.pivot.rotation[p.axis] + left * 0.1;
        swinging ||= !done;
      }
      const away = gl.radius / gl.zoom;
      const flat = away * Math.cos(gl.el);
      gl.camera.position.set(flat * Math.sin(gl.az), away * Math.sin(gl.el), flat * Math.cos(gl.az)).add(gl.aim);
      gl.camera.lookAt(gl.aim);
      gl.camera.updateMatrixWorld();
      const charging = !!this._look?.charging;
      gl.floor.material.color.set(charging ? '#34c759' : '#000000');
      gl.floor.material.opacity = charging ? 0.8 : 0.5;
      if (charging) for (const f of gl.flows) f.material.map.offset.x = (performance.now() / 1400) % 1;
      gl.led.material.color.set(charging ? '#34e070' : '#4da3ff');
      gl.renderer.render(gl.scene, gl.camera);
      this._placeTyres(gl);
      // The moving glow only needs about 20 frames a second.
      clearTimeout(gl.timer);
      if (charging && gl.visible && !document.hidden && !calm()) gl.timer = setTimeout(() => this._draw(), 50);
      if (gl.intro !== undefined || swinging || (!dragging && gl.v)) this._draw();
    });
  }
}

// ---- the tiles card ----
const CSS_TILES = `${BASE_CSS}
  .tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,170px),1fr));gap:8px;padding:12px}
  .tile{display:flex;align-items:center;gap:12px;min-height:56px;padding:8px 12px;border-radius:10px;
    background:color-mix(in srgb,var(--primary-text-color) 6%,transparent)}
  ha-icon{flex:none;color:var(--secondary-text-color)}
  .good ha-icon{color:var(--success-color,#34a853)}
  .warn ha-icon{color:var(--warning-color,#ffa600)}
  .bad ha-icon{color:var(--error-color,#db4437)}
  .t{display:block;font-weight:600;line-height:1.3}
  .s{display:block;font-size:13px;line-height:1.35;color:var(--secondary-text-color)}
`;

export class CarStatusCard extends CarCard {
  static fields = ['units', 'price', 'price_entity', 'road_factor'];

  getCardSize() { return 2; }
  getGridOptions() { return { columns: 'full', rows: 'auto', min_columns: 6 }; }

  _build() {
    this._frame(CSS_TILES, html`<ha-card><div class="tiles"></div></ha-card>`);
    this.shadowRoot.addEventListener('click', (e) => this._more(e.target.closest('.tile')?.dataset.entity));
  }

  _render(r, v) {
    const tiles = [v.out && this._wayHome(r, v), ...this.car.tiles(r, v)].filter(Boolean);
    if (!tiles.length) tiles.push({ icon: 'mdi:car-off', title: 'No readings yet', sub: statusText(r, v) });
    this.shadowRoot.querySelector('.tiles').innerHTML = html`${tiles.map((t) => html`
      <button class="tile ${t.tone}" data-entity="${t.entity}"><ha-icon icon="${t.icon}"></ha-icon>
        <span><span class="t">${t.title}</span><span class="s">${t.sub}</span></span></button>`)}`;
  }

  _wayHome(r, v) {
    const at = r.obj('location')?.attributes;
    const { latitude, longitude } = this._hass.config ?? {};
    if (at?.latitude === undefined || latitude === undefined) return undefined;
    const rad = Math.PI / 180;
    const a = Math.sin(((at.latitude - latitude) * rad) / 2) ** 2
      + Math.cos(latitude * rad) * Math.cos(at.latitude * rad) * Math.sin(((at.longitude - longitude) * rad) / 2) ** 2;
    const km = 12742 * Math.asin(Math.sqrt(a)) * (this._config.road_factor ?? 1.3);
    const spare = v.totalRange === undefined ? undefined : v.totalRange - km;
    return {
      icon: 'mdi:home-map-marker', title: `≈${r.dist(km)} from home`, entity: r.id('location'),
      sub: spare === undefined ? 'by road' : spare > 0 ? `${r.dist(spare)} to spare` : 'Not enough range to get home',
      tone: spare < 0 ? 'bad' : spare < 30 ? 'warn' : 'good',
    };
  }
}

// ---- the distance card ----
const CSS_TRIPS = `${BASE_CSS}
  .cols{display:grid;gap:20px 32px;padding:16px}
  @container (min-width:640px){.cols{grid-template-columns:1fr 1fr}}
  .top{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:40px}
  h3{margin:0;font-size:16px;font-weight:600}
  .switch{display:flex;padding:3px;border-radius:9px;background:color-mix(in srgb,var(--primary-text-color) 7%,transparent)}
  .switch button{padding:6px 12px;border-radius:7px;font-size:14px;color:var(--secondary-text-color)}
  .switch [aria-pressed=true]{color:var(--primary-text-color);background:color-mix(in srgb,var(--primary-text-color) 12%,transparent)}
  .nums{display:flex;flex-wrap:wrap;gap:4px 28px;margin:10px 0 14px;min-height:46px}
  .n{font-size:18px;font-weight:600}
  .l{font-size:13px;color:var(--secondary-text-color)}
  .bars{display:flex;align-items:stretch;gap:5px;height:150px}
  .bars button{flex:1;min-width:0;display:flex;flex-direction:column;justify-content:flex-end;padding:0;gap:6px;
    text-align:center;font-size:12px;color:var(--secondary-text-color)}
  .b{border-radius:4px 4px 0 0;min-height:2px;background:var(--primary-color);opacity:.4}
  .bars [aria-pressed=true]{color:var(--primary-text-color)}
  .bars [aria-pressed=true] .b{opacity:1}
  .row{display:flex;justify-content:space-between;gap:12px;padding:9px 0;border-top:1px solid var(--divider-color,rgba(127,127,127,.3))}
  .row div:last-child{text-align:right}
  .row b{display:block;font-weight:600}
  .note{color:var(--secondary-text-color);font-size:14px}
  .all{width:100%;min-height:44px;text-align:center;color:var(--primary-color)}
`;

// Asked for once for all the cards, and kept for ten minutes, so coming back to a tab doesn't ask again.
const histories = new Map();
function askHistory(hass, period, start, counters) {
  const key = [period, start.getTime(), ...counters.flat()].join();
  const old = histories.get(key);
  if (old && Date.now() - old.at < 600000) return old;
  const past = { at: Date.now(), series: old?.series, done: false };
  past.asked = hass.callWS({
    type: 'recorder/statistics_during_period', start_time: start.toISOString(), period,
    statistic_ids: counters.map(([, id]) => id), types: ['state'], units: { distance: 'km', energy: 'kWh' },
  }).then((rows) => {
    past.series = steps(counters.map(([k, id]) => [k, rows[id] ?? []]));
    past.done = true;
  }).catch((e) => {
    if (histories.get(key) === past) histories.delete(key); // ask again next time
    throw e;
  });
  if (histories.size > 8) histories.clear();
  histories.set(key, past);
  return past;
}

export class CarTripsCard extends CarCard {
  static fields = ['units', 'price', 'price_entity', 'show'];

  _period = 'month';

  getCardSize() { return 6; }
  getGridOptions() { return { columns: 'full', rows: 'auto', min_columns: 6 }; }

  _build() {
    this._frame(CSS_TRIPS, html`<ha-card><div class="wrap"><div class="cols">
      <div><div class="top"><h3></h3><div class="switch">
        <button data-period="week">Weeks</button><button data-period="month">Months</button></div></div>
        <div class="nums"></div><div class="bars"></div></div>
      <div><div class="top"><h3>${this.car.listTitle}</h3></div><div class="list"></div></div>
    </div></div></ha-card>`);
    this.shadowRoot.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.period) {
        this._period = b.dataset.period;
        this._pick = undefined;
        this._load();
      } else if (b.dataset.bar) {
        this._pick = +b.dataset.bar;
        this._chart();
      } else if (b.className === 'all') {
        this._all = !this._all;
        this._list();
      }
    });
  }

  _render() {
    this._list();
    this._load();
  }

  // Distance comes from Home Assistant's long-term statistics, which are kept for good.
  // It's the difference between odometer readings, because the running total ("sum")
  // jumps whenever an integration is reinstalled.
  async _load() {
    const r = this._reader;
    if (!this._hass) return;
    const period = this._period;
    const keys = this.car.counters.filter((k) => this._hass.states[r.id(k)]);
    const now = new Date();
    const start = period === 'month' ? new Date(now.getFullYear(), now.getMonth() - 12, 1)
      : new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7) - 12 * 7);
    if (!keys.length) { this._series = []; this._chart(); return; }
    const past = askHistory(this._hass, period, start, keys.map((k) => [k, r.id(k)]));
    this._series = past.series ?? (this._past === period ? this._series : undefined);
    this._past = period;
    this._chart();
    if (past.done) return;
    try {
      await past.asked;
      this._error = undefined;
    } catch (e) {
      this._error = e?.message ?? String(e);
    }
    if (period !== this._period) return;
    this._series = past.series ?? [];
    this._chart();
  }

  _chart() {
    const r = this._reader;
    const $ = (q) => this.shadowRoot.querySelector(q);
    for (const b of this.shadowRoot.querySelectorAll('[data-period]')) b.setAttribute('aria-pressed', b.dataset.period === this._period);
    const all = this._series;
    if (!all) return;
    const at = Math.min(this._pick ?? all.length - 1, all.length - 1);
    const p = all[at];
    if (!p) {
      $('h3').textContent = 'Distance';
      $('.nums').innerHTML = html`<span class="note">${this._error ? `Couldn't load history: ${this._error}` : 'No history yet. It builds up from the odometer.'}</span>`;
      $('.bars').replaceChildren();
      return;
    }
    const d = new Date(p.start);
    const month = this._period === 'month';
    // Home Assistant groups by its own clock, which may not be this browser's.
    const { time_zone: timeZone } = this._hass.config ?? {};
    $('h3').textContent = at === all.length - 1 ? `This ${this._period}`
      : month ? d.toLocaleDateString(undefined, { timeZone, month: 'long', year: 'numeric' })
        : `Week of ${d.toLocaleDateString(undefined, { timeZone, day: 'numeric', month: 'short' })}`;
    $('.nums').innerHTML = html`${[...this.car.period(r, p), p.gap && ['+', 'Includes a gap in the data']].filter(Boolean)
      .map(([n, l]) => html`<div><div class="n">${n}</div><div class="l">${l}</div></div>`)}`;
    const top = Math.max(1, ...all.map((x) => x.distance ?? 0));
    $('.bars').innerHTML = html`${all.map((x, i) => {
      const t = new Date(x.start);
      const label = month ? t.toLocaleDateString(undefined, { timeZone, month: 'narrow' }) : t.toLocaleDateString('en-GB', { timeZone, day: 'numeric' });
      const full = month ? t.toLocaleDateString(undefined, { timeZone, month: 'long' }) : `week of ${t.toLocaleDateString(undefined, { timeZone, day: 'numeric', month: 'long' })}`;
      return html`<button data-bar="${i}" aria-pressed="${i === at}" aria-label="${full}: ${r.dist(x.distance ?? 0)}">
        <span class="b" style="height:${((x.distance ?? 0) / top) * 100}%"></span>${label}</button>`;
    })}`;
  }

  _list() {
    const rows = this.car.list(this._reader);
    const few = this._config.show ?? 4;
    const shown = this._all ? rows : rows.slice(0, few);
    this.shadowRoot.querySelector('.list').innerHTML = html`${shown.map(([a, b, c, d]) => html`<div class="row">
      <div><b>${a}</b><span class="l">${b}</span></div><div><b>${c}</b><span class="l">${d}</span></div></div>`)}
      ${rows.length > few && html`<button class="all">${this._all ? 'Show fewer' : `Show all ${rows.length}`}</button>`}
      ${!rows.length && html`<div class="note">Nothing yet.</div>`}`;
  }
}

// Turns meter readings per period into the amount used in each one.
export function steps(series) {
  const out = new Map();
  for (const [key, rows] of series) {
    let last;
    let until;
    for (const row of rows) {
      if (typeof row.state !== 'number') continue;
      const start = typeof row.start === 'number' ? row.start : Date.parse(row.start);
      const end = typeof row.end === 'number' ? row.end : Date.parse(row.end);
      if (last !== undefined) {
        if (!out.has(start)) out.set(start, { start, end });
        out.get(start)[key] = Math.max(0, row.state - last);
        // Nothing was recorded for a while, so this one holds the missed time too.
        if (start - until > 6 * 3600000) out.get(start).gap = true;
      }
      last = row.state;
      until = end;
    }
  }
  return [...out.values()].sort((a, b) => a.start - b.start).map((p) => ({ ...p, distance: p.odometer }));
}

export function register(car) {
  const add = (suffix, Base, name, description) => {
    const type = `${car.type}-${suffix}`;
    if (customElements.get(type)) return;
    customElements.define(type, class extends Base { static car = car; });
    (window.customCards ||= []).push({ type, name: `${car.name} ${name}`, description, documentationURL: car.url });
  };
  add('3d-card', Car3dCard, '3D', 'The car in 3D, with doors, charging and range live.');
  add('status-card', CarStatusCard, 'status', 'Tiles for what matters now.');
  add('trips-card', CarTripsCard, 'distance', 'Distance by week and month, and recent activity.');
}
