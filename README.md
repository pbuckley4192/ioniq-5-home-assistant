# Ioniq 5 for Home Assistant

A Home Assistant dashboard for a Hyundai Ioniq 5, built on the sensors from the Kia Uvo / Hyundai Bluelink integration.

![The 3D car, status tiles and distance chart, with example values](preview.png)

| Card | What it shows |
| --- | --- |
| `ioniq-5-3d-card` | The car in 3D: spin it, zoom, double-tap to reset. All four doors, the bonnet and the boot open when the real ones do, and so does the charge flap. Shows charging, battery, range and where the car is |
| `ioniq-5-status-card` | What it takes to reach your charge limit, climate, efficiency over the last 30 days, and the 12V battery. Low tyres, warning lights and failed bulbs appear only when there is one |
| `ioniq-5-trips-card` | Distance by week and month from the odometer, energy used and efficiency, and your latest days of driving |

If you have a zappi, it stands beside the car whenever the car is home. Its cable runs to the charge port when this car is plugged in, and is looped round the unit when nothing is. Its display shows the real status, mode, power and energy. The bolt is green while charging, blue when connected, red for a fault and grey otherwise, which is this card's scheme and may not match your zappi's own light. Any other charger is drawn as a plain post.

Tap a number or tile to open that sensor. The cards only read; nothing here sends a command to the car.

The model is a low-poly Ioniq 5, so the card is small and quick to load.

## What you need

- The [Kia Uvo / Hyundai Bluelink](https://github.com/Hyundai-Kia-Connect/kia_uvo) integration, already set up
- Optional: a zappi, through the [myenergi](https://github.com/CJNE/ha-myenergi) integration

## Install

1. Copy `dist/ioniq-5-cards.js` to `/config/www/`.
2. Go to *Settings* → *Dashboards* → ⋮ → *Resources* and add `/local/ioniq-5-cards.js?v=1` as a **JavaScript module**. If you can't see Resources, turn on Advanced mode in your user profile.
3. Add the cards. [`example-view.yaml`](example-view.yaml) is a whole page, or use a **Manual** card:

```yaml
type: custom:ioniq-5-3d-card
```

When you update the file, raise the number after `?v=` so browsers load the new one. If the repo is public, it also works as a HACS custom repository (type: Dashboard).

## Options

All are optional and work on all three cards unless noted.

| Option | Default | Notes |
| --- | --- | --- |
| `prefix` | `ioniq_5` | The start of your car's entity names. An area in front, as in `sensor.driveway_ioniq_5_…`, is found on its own |
| `charger` | `car_charger` | The start of your zappi's entity names, or `false` for none |
| `price` | from the Energy dashboard | What you pay per kWh, such as `0.18`, or a sensor. By default it's the grid price set in Home Assistant's Energy dashboard. `false` hides costs |
| `units` | `km` | Or `mi` |
| `currency` | from Home Assistant | Such as `€` |
| `color` | `cyber grey` | Also `gravity`, `teal`, `lucid`, `black`, `white`, `shooting`, `olive`, `silver`, `green`, `copper`, or a hex colour such as `"#22456b"` |
| `charger_color` | `white` | The zappi in the 3D view: `white` or `black` |
| `tyre_unit` | `psi` | Or `bar` |
| `show` | `4` | Rows in the list before "Show all". Distance card |
| `road_factor` | `1.3` | Guesses the road distance home from the straight line. Status card |
| `entities` | none | Use other sensors, such as `entities: {soc: sensor.other}`. The names are in [`src/car.js`](src/car.js) |

## Good to know

- **The car can be half an hour or more behind**, depending on how often the integration asks. "Updated" is when the car last reported.
- Energy and efficiency come from the integration's daily totals, which go back about a month. Older weeks and months show distance only.
- `sensor.ioniq_5_car_battery_level` is the 12V battery. The big one is `ev_battery_level`.
- **A zappi shared by two cars** can't tell which one is plugged in. The card uses the zappi's power only when this car says it's plugged in at home.
- Distance is the difference between odometer readings in Home Assistant's long-term statistics. If the integration was offline over a month end, those kilometres land in the next month.

## Build it yourself

```
npm install
npm run build
```

`src/core.js` is the same file here and in [bmw-330e-home-assistant](https://github.com/pbuckley4192/bmw-330e-home-assistant). Change both together. Everything about this car is in `src/car.js`.

## Credits and licence

The idea, and the 3D view this grew from, are [smart-eq-home-assistant](https://github.com/jackclark/smart-eq-home-assistant) by Jack Clark. The code was written with [Claude](https://claude.com).

The code is [MIT](LICENSE). **The 3D model is not**: it is CC BY 4.0, by andikapratamaw. If you share it, keep the credit, including the line on the card. That covers `src/car.glb` and `dist/ioniq-5-cards.js`, which has the model inside. See [CREDITS.md](CREDITS.md).

A personal project, not affiliated with or endorsed by Hyundai or anyone in the credits.
