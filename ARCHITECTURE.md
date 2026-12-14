# Sky Rumble — Developer & Modding Handbook

This guide is designed so any developer or AI assistant can extend Sky Rumble cleanly, in the exact stylized toy-combat style and without regressing FPS or physics.

---

## 1. Visual, Audio & Performance Invariants (Do Not Break!)

1. **Zero FBO / Post-Processing Passes:** Never introduce `EffectComposer`, `UnrealBloomPass`, or extra render targets. Render directly to the WebGL canvas with hardware MSAA (`SceneManager`).
2. **Material Factory Only:** Always create scene materials via `createToyMaterial()` (`src/render/toonPbrMaterial.ts`) so lighting, rim-shading, and cache keys stay unified. Keep materials `<= 55`.
3. **Static Geometry Batching:** Any static world props added inside `buildTownAndHarbor`, `buildAirfield`, or `buildLivingProps` MUST be added to `rawGroup` so `mergeStaticGroup` (`src/world/geometryBatcher.ts`) merges them by material. Keep total world draw calls `<= 145` (target `120–144+ FPS` on High). Mark moving/animated groups with `group.userData.dynamic = true` and a unique `.name`, then re-bind via `batchedGroup.getObjectByName(name)` after merging.
4. **In-Game UI is 100% English:** Keep all HUD tags, warnings, menus, settings, and telemetry strictly in crisp War Thunder-style English.
5. **Real Audio Files Only:** Never synthesize sound with `OscillatorNode` or noise buffers. Place real `.ogg`/`.wav` recordings in `public/assets/audio/` and register them in `src/audio/soundEngine.ts`.

---

## 2. Single Sources of Truth

| Domain | Canonical File | Key Exports |
| :--- | :--- | :--- |
| Aircraft specs & parts | `src/data/aircraft.ts` | `AircraftSpec`, `AIRCRAFT_SPECS`, `PartId` |
| Liveries & colors | `src/data/liveries.ts` | `LiverySpec`, `LIVERIES` |
| Weapons & ballistics | `src/data/weapons.ts` | `WEAPON_SPECS` |
| Unified Vehicle Registry | `src/data/vehicleRegistry.ts` | `VEHICLE_REGISTRY`, `getAircraftSpec`, `getGroundVehicleSpec` |
| Missions & Score Rules | `src/data/missions.ts` | `MissionSpec`, `MISSIONS`, `DEFAULT_MISSION_ID`, `getMissionSpec` |
| Map Terrain, Airfields & Landmarks | `src/world/islandTerrain.ts` | `AIRFIELDS`, `WORLD_LANDMARKS`, `BRIDGE_DECKS`, `GROUND_CAPTURE_ZONES`, `GROUND_SPAWN_BASES` |

Never hardcode duplicated landmark or airfield coordinates in world builders or tests — import `AIRFIELDS` and `WORLD_LANDMARKS` from `src/world/islandTerrain.ts`.

---

## 3. Recipes for Extending Sky Rumble

### A. Adding a New Aircraft
1. **Prepare GLB in Blender (`public/assets/models/<id>.glb`):**
   - Aircraft faces `-Z` forward, `+Y` up, `+X` right, origin at aircraft CG (`1 unit = 1 meter`).
   - Required preserved node names (`PRESERVED_NODES` in `src/entities/aircraftEntity.ts`):
     - `fuselage`, `propeller`, `wing_l`, `wing_r`, `aileron_l`, `aileron_r`, `flap_l`, `flap_r`, `tail_h_l`, `tail_h_r`, `elevator_l`, `elevator_r`, `tail_v`, `rudder`, `gear_l`, `gear_r`.
   - **Flap & Control Surface Pivot Rule:** Put `flap_l` / `flap_r` origin strictly on the wing trailing-edge hinge line inside `wing_l` / `wing_r` local space so pure `rotation.x` swings smoothly without translation gaps.
2. **Add Data Spec in `src/data/aircraft.ts`:**
   - Copy `AIRCRAFT_SPECS.i16_type10` to `AIRCRAFT_SPECS.<new_id>`, updating `id`, `nameRu` (display name), `modelPath`, `massKg`, `inertiaDiag`, `wepPowerHp`, `wingSpanM`, `wingAreaM2`, `vneKmh`, `guns`, and `parts`.
3. **Add Livery in `src/data/liveries.ts`:**
   - Add an entry to `LIVERIES` with `bodyTopHex`, `bellyHex`, `trimHex`, `metalHex`, `outlineColorHex`.
4. **Spawn:** Load via `await preloadAircraftModel(spec.modelPath)` and instantiate `new AircraftEntity(...)`. `getAircraftSpec(id)` automatically exposes it through `vehicleRegistry.ts`.

### B. Adding a New Ground Vehicle
1. Add a `GroundVehicleSpec` entry to `GROUND_VEHICLE_SPECS` in `src/data/vehicleTypes.ts`.
2. Instantiate via `new GroundVehicleEntity(...)` (`src/entities/groundVehicleEntity.ts`) and step with `queryDrivableSurfaceHeight` from `src/world/islandTerrain.ts`.

### C. Adding a New Mission
1. Add a `MissionSpec` entry to `MISSIONS` in `src/data/missions.ts`:
   ```ts
   export_example: {
     id: 'export_example',
     name: 'Mission Title',
     description: 'Short briefing.',
     mode: 'air_skirmish',
     winScore: 20,
     playerAirfieldId: 'allied_west', // any id in AIRFIELDS
     friendlyFlightCount: 9,
     enemyFlightCount: 10,
     defaultTimeOfDay: 'sunset',
     defaultWeather: 'cloudy',
   }
   ```
2. Switch `DEFAULT_MISSION_ID` or call `getMissionSpec(id)` in `src/main.ts`.

### D. Adding a Landmark, District, or Airfield
1. **Airfield:** Append an `AirfieldSpec` to `AIRFIELDS` in `src/world/islandTerrain.ts` and add its flattening pad inside `getTerrainHeight`. `airfield.ts`, `cityBuilder.ts` (`isBlockedForInfill`), `hud.ts` radar, `aiPilot.ts`, and `volumetricLighting.ts` searchlights read `AIRFIELDS` automatically!
2. **Landmark / Town District:** Add the canonical `{ x, z }` to `WORLD_LANDMARKS` in `src/world/islandTerrain.ts`, flatten terrain in `getTerrainHeight`, add exclusion in `cityBuilder.ts` (`isBlockedForInfill`) and `livingProps.ts` (`isClearZone`), and build meshes inside `townAndHarbor.ts` using `createToyMaterial` + `rawGroup` so they batch cleanly.

### E. Adding War Thunder Top-Center HUD Warnings or Combat Banners
- Continuous flight warnings (`STALL`, `OVERLOAD`, `RETRACT FLAPS!`, `OVERSPEED`): append `<div class="center-warn warn-amber|warn-red">...</div>` inside `HudView.update()` (`src/ui/hud.ts`).
- Transient combat/system banners: call `hud.showToast(msg, durationSec, style)` with `style` in `'hit' | 'info' | 'crit' | 'danger' | 'kill'`. Priority guarantees `'hit'` never overwrites `'crit'` or `'kill'`.

---

## 4. Mandatory Verification Before Merging
```bash
npm test      # All Vitest unit & world-grounding/budget tests must pass
npm run build # Strict TypeScript (--noEmit) + Vite + PWA build with 0 errors
```
