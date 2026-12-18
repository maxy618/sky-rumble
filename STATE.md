# STATE — Sky Rumble v0.7.3 hangar/model/UI audit (release candidate)

Last updated: 2026-12-18 18:30

## Permanent protocol (read first)
- Work ledger: `TODO.md` (detailed, compaction-proof). Acceptance gates: `QA-GATES.md`.
  Every-chat protocol: `AGENTS.md`. Dashboard/validator: `node tools/todo.mjs [--check]`.
- Done = evidence (command+exit, log, screenshot the agent actually looked at, real tool reply).
- Current cycle: **v0.7.1 audit/bugfix** (live-site bugs, facts, cockpits, weapon selector, city, AI takeoff)
  followed by **v0.8.0 playable ground vehicles** (capture points, ballistics, WT penetration marker).

## Assumptions
- Assumed: every uncommitted file in the repo is ours; v0.6.0 shipped in its own commit/tag (`6ef578d`),
  v0.7.0 follows in a second commit/tag. v0.7.0 files were backed up and stripped for the v0.6.0 build,
  then restored (version now 0.7.0 in package.json, lock, `APP_VERSION`).
- Assumed: parked aircraft keep their engine idling (prop spins) — HUD shows ENG 74°C, so not a bug.
- Assumed: ground-vehicle milestone = v0.7.0, one vehicle per Rank I class that really existed
  (heavy T-35, light BT-7, medium T-28, SPAA GAZ-AAA 4M); TD / ATGM-carrier / IFV slots reserved in the data
  model but not populated (no ATGM carriers at Rank I). Specs researched from memory (web search was 403).
- Assumed: ground vehicles are a hangar showcase (apron preview + roster cards + reserved slots) in v0.7.0;
  driving/fighting in them is not part of this milestone.

## v0.6.0 requirements ledger
| # | Requirement | Status | Evidence |
|---|---|---|---|
| 1 | 2 extra Rank I USSR aircraft (I-153, LaGG-3), toy low-poly, max fidelity | done | `proceduralAircraft.ts`, QA shots 04/05/06/06b (0 console errors) |
| 2 | Hangar aircraft selection before flight | done | `menus.ts` cards; QA shots 01/02/03 |
| 3 | Per-aircraft cockpit rework | done | `CockpitLayoutSpec`; QA shots 04/06 |
| 4 | Ground war: trenches, infantry, AA, denser AA near enemy airfield | done | `groundBattle.ts`; QA 07 front: 48 targets, 0 errors |
| 5 | Bombs only where carried, weapon selector, bombsight predictor | done | `bombs.ts`, `bombsAndGroundBattle.test.ts`; QA 08 bombsight solution 11.83 s |
| 6 | Points victory, partial base damage scoring | done | `bombsAndGroundBattle.test.ts` 6/6 |
| 7 | Infantry labelled ЦЕЛЬ, rest English | done | `groundBattle.ts#getMarkers`; QA 07 screenshot |
| 8 | Architecture fixed, nothing broken | done | `npm test` 14 files/73 tests, `npm run build` green (v0.6.0 tree) |
| 9 | Playwright visual QA, zero console errors | done | `qa-rank1.log`: shots 01–09, 0 errors; bomb pass left 1/2, Iron Citadel frac 0.9234, score +38 (`09-bomb-impact.png` inspected; black blob there = close-range balloon-burst smoke puff, transient) |
| 10 | Version bump, tag, GitHub release v0.6.0 | done | commit `6ef578d`, tag `v0.6.0`, release https://github.com/maxy618/sky-rumble/releases/tag/v0.6.0 |
| 11 | Push main, Pages deploy green, live URL verified | done | run 49985429882 success; live 200, bundle `index-CD3Axw1k.js` contains `v0.6.0`, no `v0.5.`, `sw.js` precaches it |

## Mobile / damage feedback follow-up ledger (ships in v0.6.0)
| # | Requirement | Status | Evidence |
|---|---|---|---|
| M1 | Mobile UI inspected and fixed (844×390, 720×360) | done | `qa-mobile.log` rects + screenshots 01–05, console issues: none |
| M2 | Damage doll background/placement fixed | done | doll 52,260 58×56; throttle 12,228 30×150; roll top 326 → 10 px clear both sides; own bg transparent |
| M3 | Throttle slider slimmed (30×150, bottom-left) | done | rects-chase throttle x12 y228 w30 h150; WEP x11 y188 32×32 (below telemetry y…133) |
| M4 | Roll buttons repositioned with roll icons | done | cluster x52..166 y326..378, 52×52 gap 10; new circular-roll arrows in `mobileControls.ts` |
| M5 | Enemy crit/kill feedback white and centred; junk toasts removed | done | `.reticle-hit` fixed 50%/50% white; `.hit-confirm` white centred; shot 03b; `showToast` enemy calls removed |
| M6 | Own breakdowns (engine, overheat, wing, prop) shown via gauges/doll only | done | `processDamageNotifications` player branch no toasts; HUD tags GEAR RIPPED / FLAPS RIPPED / FUEL LEAK / OIL LEAK / DAMAGED removed; flap-rip + destroyed toasts removed |
| M7 | Touch weapon toggle (guns/bombs) | done | `.weapon-panel` clickable → `onToggleWeapon`; `qa-mobile.log`: weapon-after-tap "bombs" |
| M8 | Mobile title overlay fits (FLY visible, cards + install card) | done | shot 01-mobile-title, shot 05-mobile-small-720 |

## v0.7.0 ground vehicles ledger
| # | Requirement | Status | Evidence |
|---|---|---|---|
| G1 | Research real Rank I USSR vehicles per class | done | T-35 (heavy), T-28 (medium), BT-7 (light), GAZ-AAA (4M) SPAA; data in `vehicleTypes.ts` |
| G2 | Extensible vehicle-class registry (reserved TD / ATGM / IFV slots) | done | `GROUND_VEHICLE_CATEGORIES` + `RESERVED_GROUND_CATEGORIES`; tests in `proceduralGroundVehicles.test.ts` (9) |
| G3 | Pick + model 1 heavy, 1 light, 1 medium, 1 SPAA | done | `src/entities/proceduralGroundVehicles.ts`; geometry tests: finite verts, dims vs spec, T-35 5 turrets/8 wheels, T-28 3 turrets/12 wheels, BT-7 4 wheels, GAZ 6 wheels + 4 Maxim barrels |
| G4 | Hangar selection for ground vehicles + tests | done | `menus.ts` tabs/roster/reserved slots; `main.ts` apron preview + title orbit ground profile (`cameraRig.updateTitleOrbit` 4th arg); `qa-ground.log`: desktop shots 00–05 (BT-7 1 turret/8 wheels, T-28 3/24, T-35 5/16, GAZ 1/6; back-to-aircraft restored), mobile shots 06–07 (flyBottom 376/390, scrollH 390), 0 console errors; shots inspected, vehicles framed right/bottom clear of cards |
| G5 | Version bump, tag, release v0.7.0, deploy | done | commit `1bf1c89`, tag `v0.7.0`, release https://github.com/maxy618/sky-rumble/releases/tag/v0.7.0; run 49987234304 success; live bundle `index-CKDK83SC.js` contains `v0.7.0` + `T-35`, no `v0.6.0`; `sw.js` precaches it |

## Log
- 08:20 mobile CSS + damage cleanup edits done; build green; mobile QA 0 issues; shots inspected.
- 08:26 rank1 QA launched in background against v0.6.0 dist (preview :4173); shots 01–08 OK.
- 08:31 procedural ground vehicles + entity multi-turret binding + 9 tests written → 9/9 pass.
- 08:32 hangar tabs/ground roster/apron preview integrated; `tsc --noEmit` clean; full vitest 15 files/82 pass.
- 08:38 v0.6.0 released: commit `6ef578d`, tag `v0.6.0`, GitHub release created, Pages run 49985429882 success, live bundle verified.
- 08:40 v0.7.0 files restored from backup, version bumped to 0.7.0 (package.json, lock, APP_VERSION); tsc clean, vitest 15 files/82 pass, build green; ground QA running (shots 00/01 inspected, roster renders cleanly).
- 08:45 first ground QA run: desktop OK (0 errors), mobile tap timed out on a not-yet-ready DOM under SwiftShader load; added wait + diagnostics and reran.
- 08:48 inspected new shots: vehicles were mostly hidden behind cards → added ground showcase profile to `cameraRig.updateTitleOrbit` (orbit radius 20.5, vehicle pushed right/low, eased blend), brightened olive palette; rebuilt.
- 08:50 ground QA rerun: desktop shots 00–05 + mobile 06–07 all OK, 0 errors, mobile overflow clean (flyBottom 376/390); crops inspected (T-28 3 turrets, T-35 5 turrets, GAZ-AAA quad Maxim, BT-7 Christie wheels); temp debug script removed.
- 08:52 v0.7.0 committed `1bf1c89`, tag + release created, run 49987234304 build+deploy success, live bundle verified (`index-CKDK83SC.js`, v0.7.0, T-35).
- 17:57 v0.7.1 intermediate release prep: facts (`aircraftFacts.test.ts` 3, 19 files/99 tests total), positional reticle/nose, ground brake/throttle, LaGG-3 + per-aircraft ground contact, runway paint offsets, WT `GUNS | BOMBS` weapon strip with `X`/tap/click, AI runway takeoff from own airfields (blue allied_main, red enemy_main) + 10 s ghost (`aiTakeoff.test.ts` 6, `qa-verify.log`: weapon-after-X/click true, mobile-tap-weapon true, 0 console errors, ai-t0/t5/t10 + red shots inspected). Toast stack moved below weapon panel (desktop y94, mobile pending re-shot).
- 18:07 FETCHED 52 upstream commits from origin/main (GPT chat model fixes: I-16 prop count, LaGG-3 tail/cowling/canopy/hinges, cockpit variants, visual QA scripts), merged into local R2–R6 work (`34fc42f`), tsc 0, 20 files/104 tests passed.
- 18:22 v0.7.3 fixes: title hangar freezes AI fleet (`qa-final.log` 19 queued, max IAS 0), size-aware orbit camera + collapsible left roster, left WT weapon list with per-gun ammo/arrow (`WEAPON_BEFORE rect [12,96,176,135]`, `WEAPON_AFTER_X arrow 1`), cockpit placard/centre-bow/name labels removed, I-153 struts/windscreen/gear/bomb pylon rebuilt, building collider↔visual test + ground-vehicle push-out (`buildingCollisionAccuracy.test.ts` 2/2). `qa-final.log` 21 screenshots, all inspected, 0 console errors; `npx vitest run` 21 files / 106 tests, `npm run build` OK.
