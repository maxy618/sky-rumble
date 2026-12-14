# Sky Rumble

A cross-platform 3D toy-aviation combat flight simulator (inspired by *Merge Plane*) featuring authentic multi-panel aerodynamics, destructible modular airframes, and true **War Thunder Mouse Aim + Instructor** flight controls.

- **Installable PWA:** Runs smoothly at 144+ Hz in desktop browsers and installs as a fullscreen app on Windows, macOS, Android, and iOS.
- **Featured Rank I Aircraft (USSR, War Thunder):** **Polikarpov I-16 type 10** (`1541 kg`, Shvetsov M-25V `750 hp` / `820 hp WEP`, `9.0 m` wingspan, `14.54 m²` wing area, `700 km/h` Vne flutter, retractable gear, 3-stage flaps, `4 × 7.62 mm ShKAS` — `3100` rounds with `350 m` convergence).
- **Modular Destruction:** Ballistic hits and terrain/structure collisions sever individual parts (`wing_l`, `wing_r`, `tail_h_l`, `tail_h_r`, `tail_v`, `propeller`, `gear_l`, `gear_r`) with tiered `Hit / Critical / Fatal` damage, real asymmetric roll with one wing, and high-speed crash tumbling.
- **Expanded 8.4 km Archipelago:** `1450 m` concrete runway, taxiway, hangars, fuel depot, grounded Harbor Arch Bridge, deep-water harbor quay & cranes, coastal town, Eastern Canyon multi-arch stone viaduct, Hydroelectric Dam & Mountain Reservoir Lake, Southern Alpine Castle & Snowy Peak Observatory, Oil Refinery, Offshore Aircraft Carrier, 7 spinning windmills, western bush dirt strip, moving cargo trucks, ships, animated steam train, 5,000+ instanced trees, and 14 shootable hot-air balloons.
- **Dynamic Time of Day, Weather & Post-FX:** Automatic or configurable Day/Night cycle, Clear/Cloudy/Rain/Storm weather, Volumetric Sun-Shafts, half-resolution Bloom, and a crisp English War Thunder HUD with `FUEL / ENG / OIL` telemetry, `<= 1 km` target highlights, and live FPS counter.
- **Real Audio:** Authentic 48 kHz recordings for radial engine, 7.62 mm / 20 mm guns, wind, structural impacts, and soundtrack (see [CREDITS.md](./CREDITS.md)).

## Controls

### PC (War Thunder Mouse Aim)
- **Mouse** — 360° unlimited Instructor aim circle (planes smoothly roll & track toward aim without zenith lock)
- **Right Mouse Button (RMB)** — Optical zoom
- **Mouse Wheel** (or `Shift` / `Ctrl`) — Smooth throttle (`0% – 100% – WEP`)
- `W` / `S` — Direct manual pitch override (circle stays parked)
- `A` / `D` — Manual roll · `Q` / `E` — Manual rudder yaw
- `LMB` — Fire 4 × ShKAS · `R` — Reload active belts from reserve
- `Alt` (Hold) — Unlock OS cursor for HUD buttons without moving the aim circle
- `G` — Landing Gear · `F` — Flaps (`Raised` / `Combat` / `Landing`) · `B` — Wheel Brakes
- `C` — Free Look · `V` — Camera View (`Chase` / `Tight` / `Hood`) · `J` — Respawn on Runway · `Esc` — Pause & Settings

### Mobile (Icon-Only Touch HUD)
- **Right Touch Area** — Finger aim circle
- **Thumb Fire Button** — Drag-to-aim while firing
- **Left Throttle Slider** — `0% – 100% – WEP`
- Compact roll, gear, flaps, and camera icon buttons

## Architecture & Modding Guide

See [ARCHITECTURE.md](./ARCHITECTURE.md) for copy-paste recipes to add new **aircraft**, **ground vehicles**, **missions**, **airfields**, and **landmarks** in the exact game style while staying within the 144 FPS draw-call budget.

## Development & Tests

```bash
npm install
npm test        # Vitest: I-16 aerodynamics, one-wing flight, instructor, ballistics, world grounding
npm run build   # TypeScript + Vite + PWA Service Worker
npm run dev     # Local dev server
```
