# WORKLOG — Rank I USSR combined-arms update (v0.6.0)

Owner: this session owns the whole repository. There are no foreign files: every
uncommitted change is ours and ships with the rest of the work.
Branch: `main` (origin https://github.com/maxy618/sky-rumble.git). Previous release: `v0.5.4`.

## Scope
| # | Requirement | Status | Evidence |
|---|---|---|---|
| 1 | 2 more iconic Rank I USSR aircraft, toy-low-poly, max fidelity | done | `i153` (M-62, 4×ShKAS, 2×FAB-100, gull wing, open cockpit, 2-blade prop) and `lagg3_11` (M-105PF, 1×ShVAK + 2×ShKAS, 2×FAB-100, greenhouse canopy, 3-blade prop) in `src/data/aircraft.ts` + `src/entities/proceduralAircraft.ts`; `proceduralAircraft.test.ts` (8 tests) checks closed outward geometry, no NaN, symmetric wings, all articulated node names |
| 2 | Aircraft selection screen before flight | done | 3 hangar cards on the title overlay, stats bars from real specs, selection highlight + subtitle (`src/ui/menus.ts`, screenshots 01–03) |
| 3 | Rework cockpit per aircraft | done | `CockpitLayoutSpec` drives both `createCockpitInterior()` and the camera eye; I-153 open-cockpit rim, LaGG-3 canopy rails; per-variant instrument placard (`I-16 TYPE 10` / `I-153 CHAIKA` / `LaGG-3 SER. 11`); screenshots 04, 06 |
| 4 | Ground war: trenches, infantry, AA, denser AA near enemy airfield | done | `src/world/groundBattle.ts`: 30-segment trench system both sides, 22 infantry squads, 24 AA batteries (5 front / 5 mid / 7 rear red + blue front/airfield), 48 targets, 2 military bases; screenshot 07 |
| 5 | Bombs only where carried, loadouts, weapon selector, drop on attack, bombsight predictor | done | `src/data/bombs.ts` (AO-25/FAB-50/100/250), `src/physics/bombs.ts` (`BombSystem` + `predictBombImpact`), `src/entities/bombMesh.ts`, `KeyX` weapon toggle, `1 GUNS / 2 BOMBS` HUD panel, bombsight ring < 1600 m AGL; screenshots 08–09 |
| 6 | Point victory: kills + bombing + partial base damage; infantry/AA worth less | done | 100 aircraft / 500 base (proportional) / 25 AA / 5 infantry, match limit 2000; `bombsAndGroundBattle.test.ts` (6 tests): 40 kg TNT per FAB-100 vs 375 kg base, 7–11 passes to level a base, proportional score, own team immune |
| 7 | Infantry labelled ЦЕЛЬ, rest of UI English | done | ground markers `ЦЕЛЬ` / `AA` / base names only (`src/world/groundBattle.ts#getMarkers`); every other string English |
| 8 | Fix architectural issues, break nothing | done | blueprint cache keyed `${spec.id}:${livery.id}`; AI fleet uses per-slot `AircraftSpec` (`AirFleetType[]`); inside-out wing/fin winding fixed; LaGG-3 NaN vertices fixed; prop blade count per aircraft |
| 9 | Build + Playwright visual verification | done | `npx vitest run`: 14 files / 73 tests passed (exit 0); `npm run build` green (`✓ built in 5.32s`); `tools/qa/rank1.mjs` (`qa-rank1.log`): shots 01–09 written, 0 console errors; bomb pass: 1 FAB-100 dropped (2→1 left), Iron Citadel frac 1→0.9234, blue score +38, base not destroyed, player intact |
| 10 | Optional Muse Ember live playtest | todo | deferred to the next milestone |
| 11 | Version bump + git tag + GitHub Release per milestone | done | commit `6ef578d`, tag `v0.6.0` pushed, release https://github.com/maxy618/sky-rumble/releases/tag/v0.6.0 |
| 12 | Deploy: push `main` → Pages workflow green, live URL verified | done | run 49985429882 build+deploy success (57 s); https://maxy618.github.io/sky-rumble/ 200, live bundle `index-CD3Axw1k.js` contains `v0.6.0`, no `v0.5.`, `sw.js` precaches it |

## Mobile / damage-feedback follow-up (ships in v0.6.0)
| # | Requirement | Status | Evidence |
|---|---|---|---|
| M1 | Inspect and fix mobile UI (844×390, 720×360) | done | `tools/qa/mobile.mjs` → `qa-mobile.log`, shots `screenshots/mobile/01–05`, console issues: none |
| M2 | Damage doll strange background / illogical placement | done | doll rect x52 y260 58×56, transparent bg, 10 px clear of throttle and roll cluster (`qa-mobile.log` rects) |
| M3 | Throttle slider too wide | done | `.touch-throttle` 30×150 at x12 y228 (max-height 40vh); WEP 32×32 at x11 y188 below telemetry |
| M4 | Roll buttons strange placement | done | roll cluster x52..166 y326..378, 52×52 gap 10; new circular-roll glyph icons in `mobileControls.ts` |
| M5 | Remove junk notifications; enemy crit/kill white + centred | done | `.reticle-hit` fixed 50%/50% white; `.hit-confirm` white centred (`CRITICAL HIT` shot 03b); own-damage toasts removed from `processDamageNotifications` |
| M6 | Own breakdowns (engine/overheat/wing/prop) via gauges/doll only, no text hints | done | player branch of `processDamageNotifications` plays sound/shake only; HUD damage tags GEAR/FLAPS/FUEL/OIL removed; death banner + flap-rip toasts removed |
| M7 | Touch weapon toggle (GUNS/BOMBS) | done | `.weapon-panel` clickable → `onToggleWeapon`; `qa-mobile.log`: `weapon-after-tap "bombs"` |
| M8 | Mobile title overlay fits FLY + cards | done | shots `01-mobile-title.png`, `05-mobile-small-720.png` inspected |

## Decisions / assumptions
- I-153 «Чайка» and LaGG-3 series 11 added procedurally (I-16 keeps its GLB).
- Base HP 375 kg TNT; FAB-100 = 40 kg TNT → ~10.7% per bomb, one pass can never
  level a base (6 bombs needed at minimum, 10 in practice with falloff).
- Score: aircraft 100, base 500 (proportional to damage), AA 25, infantry 5.
- Ground war anchored on the northern front; AA density rises toward the enemy airfield.
- Assumed: all WIP in the repo is ours; commit and push the whole tree, not a subset.

## Log
- Fixed: LaGG-3 fuselage `Math.pow(t, 1.6)` with a hair-negative `t` produced 24 NaN
  vertices (the `computeBoundingSphere` console error). Clamped `t` to [0, 1].
- Fixed: `panel()` mirrored left wings/fins (negative span delta) → inside-out solids,
  backface culling ate every left wing top. Added `flipWinding()` + normal recompute.
- Fixed: per-aircraft placard on the instrument panel (was hardcoded I-16).
- Fixed: LaGG-3 right flap was offset 2.1 m instead of 1.3 m (asymmetric flaps).
- Fixed: prop blade count is now a spec field (I-153 2 blades, fighters 3).
- Added: `bombsAndGroundBattle.test.ts`, `proceduralAircraft.test.ts`.

## Milestone v0.7.0 — Rank I USSR ground vehicles
| # | Requirement | Status | Evidence |
|---|---|---|---|
| G1 | One iconic Rank I USSR vehicle per class: heavy, medium, light, SPAA | done | T-35 (heavy, 5 turrets), T-28 (medium, 3 turrets), BT-7 (light, Christie), GAZ-AAA (4M) (SPAA, quad Maxim) in `src/data/vehicleTypes.ts` (`GROUND_VEHICLE_SPECS`, `GROUND_VEHICLE_ROSTER`) |
| G2 | Architecture hooks for tank destroyers / ATGM carriers / IFVs | done | `GROUND_VEHICLE_CATEGORIES.td` (reserved, rank1Available), `atgm` + `ifv` (reserved, not Rank I); `RESERVED_GROUND_CATEGORIES`; rendered as RESERVED slots in the GROUND tab |
| G3 | Procedural toy-low-poly models + multi-turret entity binding | done | `src/entities/proceduralGroundVehicles.ts`; `GroundVehicleEntity` binds `turret*`/`barrel*`; `proceduralGroundVehicles.test.ts` 9 tests: dims within 16–20 % of spec, ground contact y≈0, finite verts, T-35 5 turrets / 8 road wheels + 4 return rollers per side, T-28 3 turrets / 12 road wheels per side, BT-7 4 wheels no rollers, GAZ 6 wheels + 4 Maxim barrels, physics + all-node sync |
| G4 | Hangar GROUND tab + apron preview + mobile layout | done | `menus.ts` AIRCRAFT/GROUND tabs, 4 cards + 3 reserved slots; `main.ts` apron preview, aircraft hidden/restored, title orbit ground profile (`updateTitleOrbit` ground blend); `tools/qa/ground.mjs` (`qa-ground.log`): desktop 1600×900 shots 00–05 + mobile 844×390 shots 06–07, 0 console errors, back-to-aircraft restores `aircraftVisible:true`; mobile overflow: flyBottom 376 < 390, scrollH 390 |
| G5 | Build + tests | done | `npx tsc --noEmit` exit 0; `npx vitest run` 15 files / 82 tests passed; `npm run build` green |
| G6 | Version 0.7.0, tag, GitHub Release, Pages deploy verified | done | commit `1bf1c89`, tag `v0.7.0`, release https://github.com/maxy618/sky-rumble/releases/tag/v0.7.0; run 49987234304 build+deploy success; live https://maxy618.github.io/sky-rumble/ 200, bundle `index-CKDK83SC.js` contains `v0.7.0` + `T-35` (no `v0.6.0`), `sw.js` precaches it |
