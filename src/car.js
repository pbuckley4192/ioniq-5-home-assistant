// Hyundai Ioniq 5, read from the Kia Uvo / Hyundai Bluelink integration:
// https://github.com/Hyundai-Kia-Connect/kia_uvo
import { day, register } from './core.js';
import glb from './car.glb';

const TYRE_KEYS = ['tyre_fl', 'tyre_fr', 'tyre_rl', 'tyre_rr'];
const WARNINGS = {
  warn_washer: 'washer fluid', warn_brake: 'brake fluid', warn_key: 'key battery', warn_12v: '12V battery',
  warn_lamp_fl: 'front left lamp', warn_lamp_fr: 'front right lamp', warn_lamp_rl: 'rear left lamp', warn_lamp_rr: 'rear right lamp',
};

// The integration keeps about a month of daily totals, as attributes named by date.
function days(r) {
  const a = r.obj('days')?.attributes ?? {};
  return Object.entries(a).filter(([k, v]) => /^\d{4}-\d\d-\d\d$/.test(k) && v)
    .map(([k, v]) => ({
      t: new Date(`${k}T12:00:00`).getTime(), km: v.distance ?? 0, kwh: (v.total_consumed ?? 0) / 1000,
      climate: (v.climate_consumption ?? 0) / 1000, regen: (v.regenerated_energy ?? 0) / 1000,
    }))
    .sort((x, y) => y.t - x.t);
}

const total = (list, key) => list.reduce((n, d) => n + d[key], 0);

function tiles(r, v) {
  const out = [];
  const price = r.price();
  const cost = (kwh) => (price === undefined ? '' : ` · ≈${r.money(kwh * price)}`);
  const size = r.kwh('capacity');
  if (v.soc !== undefined && size) {
    const need = Math.max(0, (v.target ?? 100) - v.soc);
    const kwh = (need / 100) * size;
    const at = v.target ?? 100;
    out.push(need < 1
      ? { icon: 'mdi:battery-check', title: 'Charged', sub: at < 100 ? `At its ${at}% limit` : 'Full', tone: 'good', entity: r.id('target') }
      : { icon: 'mdi:battery-charging', title: `Fill up ≈${kwh.toFixed(0)} kWh`, sub: `${Math.round(need)}% to its ${at}% limit${cost(kwh)}`, entity: r.id('target') });
  }
  const climate = r.obj('climate');
  if (climate) {
    const on = climate.state !== 'off';
    const extra = [r.on('defrost') && 'defrost', r.on('wheel') && 'heated wheel'].filter(Boolean).join(', ');
    out.push({ icon: on ? 'mdi:car-defrost-front' : 'mdi:fan-off', title: on ? 'Climate on' : 'Climate off', sub: extra || 'Tap for controls', tone: on ? 'good' : undefined, entity: r.id('climate') });
  }
  const month = days(r).filter((d) => Date.now() - d.t < 31 * 86400000);
  const km = total(month, 'km');
  if (km > 0) {
    const kwh = total(month, 'kwh');
    out.push({ icon: 'mdi:leaf', title: r.economy(kwh, km), sub: `Last 30 days · ${Math.round((total(month, 'climate') / kwh) * 100)}% on climate`, entity: r.id('days') });
  }
  if (v.softTyres.length) {
    const names = { tyre_fl: 'front left', tyre_fr: 'front right', tyre_rl: 'rear left', tyre_rr: 'rear right' };
    out.push({ icon: 'mdi:car-tire-alert', title: 'Tyre low', sub: v.softTyres.map((k) => names[k]).join(', '), tone: 'bad', entity: r.id(v.softTyres[0]) });
  } else if (r.on('warn_tyres')) out.push({ icon: 'mdi:car-tire-alert', title: 'Check tyres', sub: 'Pressure warning', tone: 'bad', entity: r.id('warn_tyres') });
  // "Car battery" is the 12V one. The big battery is the "EV battery".
  const aux = r.num('aux');
  if (aux !== undefined) {
    const tone = aux < 60 ? 'bad' : aux < 75 ? 'warn' : 'good';
    out.push({ icon: 'mdi:car-battery', title: `12V ${{ bad: 'low', warn: 'fair', good: 'good' }[tone]}`, sub: `${Math.round(aux)}%`, tone, entity: r.id('aux') });
  }
  const faults = Object.keys(WARNINGS).filter((k) => r.on(k));
  if (faults.length) out.push({ icon: 'mdi:alert', title: 'Needs a look', sub: faults.map((k) => WARNINGS[k]).join(', '), tone: 'warn', entity: r.id(faults[0]) });
  return out;
}

register({
  type: 'ioniq-5',
  name: 'Ioniq 5',
  url: 'https://github.com/pbuckley4192/ioniq-5-home-assistant',
  platform: 'kia_uvo',
  prefix: 'ioniq_5',
  options: { tyre_unit: { label: 'Tyre pressure in', selector: { select: { mode: 'dropdown', options: ['psi', 'bar'] } } } },
  low: 15,
  listTitle: 'Latest days',
  counters: ['odometer'],
  paints: {
    'cyber grey': '#6f757c', gravity: '#a39a8c', teal: '#1f3b40', lucid: '#22456b', black: '#0b0d10', white: '#e8eaea',
    shooting: '#7d8286', olive: '#4a4f45', silver: '#b3b8bc', green: '#3b4a42', copper: '#7c4a33',
  },
  entities: {
    soc: ['sensor', 'ev_battery_level'],
    target: ['number', 'ac_charging_limit'],
    capacity: ['sensor', 'ev_battery_capacity'],
    stored: ['sensor', 'ev_battery_level_2'],
    range: ['sensor', 'ev_range'],
    charging: ['binary_sensor', 'ev_battery_charge'],
    plug: ['binary_sensor', 'ev_battery_plug'],
    port: ['binary_sensor', 'ev_charge_port'],
    power: ['sensor', 'ev_charging_power'],
    minutes: ['sensor', 'estimated_charge_duration'],
    engine: ['binary_sensor', 'engine'],
    location: ['device_tracker', 'location'],
    lock: ['lock', 'door_lock'],
    door_fl: ['binary_sensor', 'front_left_door'],
    door_fr: ['binary_sensor', 'front_right_door'],
    door_rl: ['binary_sensor', 'back_left_door'],
    door_rr: ['binary_sensor', 'back_right_door'],
    bonnet: ['binary_sensor', 'hood'],
    boot: ['binary_sensor', 'trunk'],
    window_1: ['binary_sensor', 'front_left_window'],
    window_2: ['binary_sensor', 'front_right_window'],
    window_3: ['binary_sensor', 'back_left_window'],
    window_4: ['binary_sensor', 'back_right_window'],
    headlights: ['binary_sensor', 'headlamp_status'],
    hazards: ['binary_sensor', 'hazard_lights'],
    tyre_fl: ['sensor', 'tire_pressure_front_left'],
    tyre_fr: ['sensor', 'tire_pressure_front_right'],
    tyre_rl: ['sensor', 'tire_pressure_rear_left'],
    tyre_rr: ['sensor', 'tire_pressure_rear_right'],
    soft_fl: ['binary_sensor', 'tire_pressure_front_left'],
    soft_fr: ['binary_sensor', 'tire_pressure_front_right'],
    soft_rl: ['binary_sensor', 'tire_pressure_rear_left'],
    soft_rr: ['binary_sensor', 'tire_pressure_rear_right'],
    warn_tyres: ['binary_sensor', 'tire_pressure_all'],
    climate: ['climate', 'climate_control'],
    defrost: ['binary_sensor', 'defrost'],
    wheel: ['binary_sensor', 'steering_wheel_heater'],
    aux: ['sensor', 'car_battery_level'],
    odometer: ['sensor', 'odometer'],
    days: ['sensor', 'daily_driving_stats'],
    updated: ['sensor', 'last_updated_at'],
    warn_washer: ['binary_sensor', 'washer_fluid_warning'],
    warn_brake: ['binary_sensor', 'brake_fluid_warning'],
    warn_key: ['binary_sensor', 'smart_key_battery_warning'],
    warn_12v: ['binary_sensor', '12v_battery_fault'],
    warn_lamp_fl: ['binary_sensor', 'front_left_lamp_fault'],
    warn_lamp_fr: ['binary_sensor', 'front_right_lamp_fault'],
    warn_lamp_rl: ['binary_sensor', 'rear_left_lamp_fault'],
    warn_lamp_rr: ['binary_sensor', 'rear_right_lamp_fault'],
  },

  read(r) {
    const charging = r.on('charging');
    const lock = r.text('lock');
    const range = r.km('range');
    const updated = Date.parse(r.text('updated'));
    return {
      soc: r.num('soc'),
      target: r.num('target'),
      range,
      totalRange: range,
      plugged: charging || r.on('plug'),
      plugSeen: Number.isFinite(updated) ? updated : r.seen('plug'),
      charging,
      kw: r.num('power'),
      minutes: charging ? r.num('minutes') : undefined,
      driving: r.on('engine'),
      place: r.text('location'),
      locked: lock === undefined ? undefined : lock === 'locked',
      windows: [1, 2, 3, 4].filter((n) => r.on(`window_${n}`)).length,
      panels: Object.fromEntries(['door_fl', 'door_fr', 'door_rl', 'door_rr', 'bonnet', 'boot', 'port'].map((k) => [k, r.on(k)])),
      lights: r.on('headlights') || r.on('hazards'),
      softTyres: TYRE_KEYS.filter((k) => r.on(k.replace('tyre', 'soft'))),
      updated: Number.isFinite(updated) ? updated : undefined,
    };
  },

  stats: (r, v) => {
    const stored = r.kwh('stored');
    return [
      ['soc', v.soc === undefined ? '–' : `${Math.round(v.soc)}%`, 'Battery'],
      ['range', r.dist(v.range), 'Range'],
      v.charging && v.session ? ['charging', `${v.session.toFixed(1)} kWh`, 'This charge']
        : stored === undefined ? undefined : ['stored', `${Math.round(stored)} kWh`, `of ${Math.round(r.kwh('capacity') ?? 0)} kWh`],
    ];
  },
  tiles,

  // Distance is from the odometer, for as far back as Home Assistant has it. Energy only
  // goes back as far as the integration's daily totals, so older periods show distance alone.
  period: (r, p) => {
    const list = days(r).filter((d) => d.t >= p.start && d.t < p.end);
    const covered = Date.now() - p.start < 32 * 86400000 && list.length;
    const kwh = total(list, 'kwh');
    const price = r.price();
    return [
      [r.dist(p.distance ?? 0), 'Driven'],
      covered ? [`${kwh.toFixed(0)} kWh`, 'Used'] : undefined,
      covered && total(list, 'km') ? [r.economy(kwh, total(list, 'km')), 'Average'] : undefined,
      covered && price !== undefined ? [`≈${r.money(kwh * price)}`, 'Cost'] : undefined,
    ];
  },

  list: (r) => days(r).filter((d) => d.km >= 1).map((d) => {
    const price = r.price();
    return [
      day(d.t), `${r.dist(d.km)} · ${d.regen.toFixed(1)} kWh recovered`,
      r.economy(d.kwh, d.km) ?? '–', `${d.kwh.toFixed(1)} kWh${price === undefined ? '' : ` · ≈${r.money(d.kwh * price)}`}`,
    ];
  }),

  model: {
    glb,
    title: 'Hyundai Ioniq 5 - Lowpoly',
    author: 'andikapratamaw',
    source: 'https://sketchfab.com/3d-models/hyundai-ioniq-5-lowpoly-675e78311e8440d88714bd212cb7a8fb',
    paintLook: [0.7, 0.34],
    // Metres: +z is the front, +x is the car's left, y = 0 is the ground.
    port: [-0.786, 0.949, -1.684],
    portAz: 1.45,
    // Where the zappi stands, which way it faces, and where its cable lies on the ground, car end first.
    charger: { at: [-1.0, -3.0], face: -1.05, cable: [[-1.25, -1.72], [-1.5, -2.1], [-1.55, -2.6]] },
    lamp: [0.66, 0.79, 2.3],
    axles: { front: 1.71, rear: -1.309 },
    hinges: {
      port: [[-0.832, 0.998, 0], 'z', -1.7],
      door_fl: [[0.88, 0, 1.15], 'y', -1], door_fr: [[-0.88, 0, 1.15], 'y', 1],
      door_rl: [[0.9, 0, -0.02], 'y', -1], door_rr: [[-0.9, 0, -0.02], 'y', 1],
      bonnet: [[0, 1.06, 1.35], 'x', -0.75], boot: [[0, 1.53, -1.09], 'x', 1.1],
    },
  },
});
