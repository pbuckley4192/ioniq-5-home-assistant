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

### With the Marketplace or HACS

[![Open this repository in HACS in your Home Assistant](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=pbuckley4192&repository=ioniq-5-home-assistant&category=plugin)

Press the button, choose **Add**, then **Install**, and go to step 3 below. It works with Home Assistant's built-in Marketplace, and with [HACS](https://hacs.xyz) on older versions, where the button is called **Download**. Either one asks you to connect a GitHub account first, if you haven't already.

If the button doesn't work, add `https://github.com/pbuckley4192/ioniq-5-home-assistant` yourself: **Add from link** in the Marketplace, or ⋮ → *Custom repositories* in HACS, as type **Dashboard**.

### By hand

1. Copy `dist/ioniq-5-cards.js` to `/config/www/`.
2. Go to *Settings* → *Dashboards* → ⋮ → *Resources* and add `/local/ioniq-5-cards.js?v=1` as a **JavaScript module**. If you can't see Resources, turn on Advanced mode in your user profile.
3. Add the cards. [`example-view.yaml`](example-view.yaml) is a whole page, or use a **Manual** card:

```yaml
type: custom:ioniq-5-3d-card
```

When you update the file, raise the number after `?v=` so browsers load the new one.

## Options

The cards find your car on their own, whatever its entities are called. If one can't, or finds the wrong car, edit the card and pick yours under **Your car**. You can also choose any sensor by hand under **Choose sensors one by one**.

Everything is optional, and works on all three cards unless noted.

| Option | Default | Notes |
| --- | --- | --- |
| `device` | found on its own | Your car, as a device from the Kia Uvo / Hyundai Bluelink integration. Pick it if you have two, or if the card finds the wrong one |
| `charger` | `true` | `false` hides the zappi |
| `charger_device` | found on its own | Your zappi, as a device from the myenergi integration |
| `price` | from the Energy dashboard | What you pay per kWh, such as `0.18`. By default it's the grid price set in Home Assistant's Energy dashboard. `false` hides costs |
| `price_entity` | none | A sensor with the price per kWh, if it isn't in your Energy dashboard |
| `units` | `km` | Or `mi` |
| `currency` | from Home Assistant | Such as `€` |
| `color` | `cyber grey` | Also `gravity`, `teal`, `lucid`, `black`, `white`, `shooting`, `olive`, `silver`, `green`, `copper`, or a hex colour such as `"#22456b"` |
| `charger_color` | `white` | The zappi in the 3D view: `white` or `black` |
| `tyre_unit` | `psi` | Or `bar` |
| `show` | `4` | Rows in the list before "Show all". Distance card |
| `road_factor` | `1.3` | Guesses the road distance home from the straight line. Status card |
| `entities` | none | Use other sensors for some readings, such as `entities: {soc: sensor.other}`. The form lists them all, and the names are in [`src/car.js`](src/car.js) |
| `prefix` | none | YAML only. Finds the car by the start of its entity names, such as `ioniq_5`, instead of by device |

## Good to know

- **The car can be half an hour or more behind**, depending on how often the integration asks. "Updated" is when the car last reported.
- Energy and efficiency come from the integration's daily totals, which go back about a month. Older weeks and months show distance only.
- `sensor.ioniq_5_car_battery_level` is the 12V battery. The big one is `ev_battery_level`.
- **A zappi shared by two cars** can't tell which one is plugged in. The card uses the zappi's power only when this car says it's plugged in at home.
- Distance is the difference between odometer readings in Home Assistant's long-term statistics. If the integration was offline over a month end, those kilometres land in the next month.

## Build it yourself

```
npm ci
npm test
npm run build
```

`scripts/scan.sh` checks the whole repo for secrets, unsafe code and vulnerable packages, and that `dist/` is exactly what the source builds. It needs only Docker. To run it before every push, use `git config core.hooksPath .githooks`. There are no GitHub Actions here, so nothing else runs it.

[Renovate](https://docs.renovatebot.com) settings are in `renovate.json`. Updates wait until a release is a week old, except security fixes. It can't rebuild `dist/`, so do that before merging one.

`src/core.js` is the same file here and in [bmw-330e-home-assistant](https://github.com/pbuckley4192/bmw-330e-home-assistant). Change both together. Everything about this car is in `src/car.js`.

## Credits and licence

The idea, and the 3D view this grew from, are [smart-eq-home-assistant](https://github.com/jackclark/smart-eq-home-assistant) by Jack Clark. The code was written with [Claude](https://claude.com).

The code is [MIT](LICENSE). **The 3D model is not**: it is CC BY 4.0, by andikapratamaw. If you share it, keep the credit, including the line on the card. That covers `src/car.glb` and `dist/ioniq-5-cards.js`, which has the model inside. See [CREDITS.md](CREDITS.md).

A personal project, not affiliated with or endorsed by Hyundai or anyone in the credits.
