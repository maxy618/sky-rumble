import './styles.css';
import * as THREE from 'three';
import { registerSW } from 'virtual:pwa-register';
import { SoundEngine } from './audio/soundEngine';
import { AIRCRAFT_SPECS, AircraftSpec, PartId } from './data/aircraft';
import { getBombSpec } from './data/bombs';
import { LIVERIES } from './data/liveries';
import { DEFAULT_MISSION_ID, getMissionSpec } from './data/missions';
import { AircraftEntity, loadAircraftTemplate } from './entities/aircraftEntity';
import { AiFleetManager, SCORE_AIRCRAFT_KILL } from './entities/aiPilot';
import { getProceduralGroundTemplate } from './entities/proceduralGroundVehicles';
import { GroundVehicleSpec } from './data/vehicleTypes';
import { PilotEjectionSystem } from './entities/pilotEjection';
import { InputManager } from './input/inputManager';
import {
  GameSettings,
  QualityPreset,
  TimeOfDay,
  WeatherMode,
  loadSettings,
  saveSettings,
} from './input/settings';
import { FlapsStage, stepFlightPhysics } from './physics/aerodynamics';
import {
  BallisticsSystem,
  getActiveMagAmmo,
  getReloadRemaining,
  getReserveAmmo,
  getTotalAmmo,
  triggerReload,
} from './physics/ballistics';
import { resolveBuildingCollisions } from './physics/buildingCollision';
import { DamageEvent, applyPartDamage, triggerFullBreakup } from './physics/damage';
import { DebrisSystem } from './physics/debris';
import { BombImpact, BombSolution, BombSystem, predictBombImpact } from './physics/bombs';
import { applyAimConeLimit, computeScreenAimLimitRad } from './physics/aimLimit';
import { SPAWN_GHOST_SEC } from './physics/airfieldTakeoff';
import { getGroundPose } from './physics/groundContact';
import { WarThunderInstructor } from './physics/instructor';
import { clamp, lerp, qInvRotateVec, qRotateVec, v3, v3Add, v3DistSq, v3Len, v3Sub } from './physics/math';
import { CAMERA_LABELS_RU, CameraMode, CameraRig } from './render/cameraRig';
import { SceneManager } from './render/sceneManager';
import { SkyAtmosphere } from './render/skyAtmosphere';
import { updateGlobalLightingUniforms } from './render/toonPbrMaterial';
import { VfxSystem } from './render/vfx';
import { StylizedWater } from './render/water';
import { VolumetricLightingSystem } from './render/volumetricLighting';
import { WeatherSystem, computeTurbulenceVector } from './render/weather';
import { HudView } from './ui/hud';
import { MenusView, SELECTABLE_GROUND } from './ui/menus';
import { MobileControls } from './ui/mobileControls';
import { buildAirfield } from './world/airfield';
import { ColliderWorld } from './world/colliderWorld';
import {
  AIRFIELDS,
  buildIslandTerrainMesh,
  getVisualTerrainHeight,
  isOnAlliedRunway,
  isOnAlliedApron,
  queryTerrainForPhysics,
} from './world/islandTerrain';
import { createLegacyWorldRoot, ScaledColliderWorld } from './world/legacyTerrain';
import { buildLivingProps } from './world/livingProps';
import { buildTownAndHarbor } from './world/townAndHarbor';
import { GroundBattle } from './world/groundBattle';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  const hudRoot = document.getElementById('hud-root')!;
  const mobileRoot = document.getElementById('mobile-root')!;
  const menuRoot = document.getElementById('menu-root')!;

  const settings = loadSettings();
  const sceneMgr = new SceneManager(canvas, settings.quality);
  const sound = new SoundEngine();
  sound.setVolumes(settings.sfxVolume, settings.musicVolume, settings.muted);

  const sky = new SkyAtmosphere(sceneMgr.scene);
  const cloudMistEl = document.getElementById('cloud-mist');
  const weather = new WeatherSystem(sceneMgr.scene);
  weather.setMode(settings.weather);
  sky.setTimeMode(
    settings.timeOfDay,
    sceneMgr.sunLight,
    sceneMgr.hemiLight,
    sceneMgr.scene,
    settings.customHour,
    weather.state,
  );

  const water = new StylizedWater(sceneMgr.scene);
  const colliders = new ColliderWorld();

  // The authored inner continent is built in its legacy 14.4 km coordinates
  // and uniformly scaled 2x into the 28.8 km theatre (terrain, meshes and
  // colliders share the same scale, so collisions stay pixel-exact).
  const innerRoot = createLegacyWorldRoot(sceneMgr.scene);
  const legacyColliders = new ScaledColliderWorld(colliders);
  buildIslandTerrainMesh(sceneMgr.scene);
  const airfieldRt = buildAirfield(innerRoot, legacyColliders);
  const townRt = buildTownAndHarbor(innerRoot, legacyColliders);
  const volumetric = new VolumetricLightingSystem(
    sceneMgr.scene,
    townRt.streetLampPositions.map((p) => ({ x: p.x * 2, y: p.y * 2, z: p.z * 2 })),
    townRt.cityGlowCenters.map((c) => ({ x: c.x * 2, y: c.y * 2, z: c.z * 2, radius: c.radius * 2 })),
  );
  volumetric.setQuality(settings.quality);
  sky.setQuality(settings.quality);

  const vfx = new VfxSystem(sceneMgr.scene);
  const debris = new DebrisSystem(sceneMgr.scene);
  const ballistics = new BallisticsSystem();
  const cameraRig = new CameraRig();

  // Load mission spec & every flyable Rank I aircraft: the hangar presents all
  // three, and the AI squadrons fly a mixed fleet of the same types.
  const mission = getMissionSpec(DEFAULT_MISSION_ID)!;
  const FLYABLE_IDS = ['i16_type10', 'i153', 'lagg3_11'] as const;
  const templates = new Map<string, THREE.Group>();
  await Promise.all(
    FLYABLE_IDS.map(async (id) => {
      templates.set(id, await loadAircraftTemplate(AIRCRAFT_SPECS[id]));
    }),
  );
  let spec: AircraftSpec = AIRCRAFT_SPECS.i16_type10;

  const playerAf = AIRFIELDS.find((a) => a.id === mission.playerAirfieldId) ?? AIRFIELDS[0];
  const spawnPosFor = (s: AircraftSpec) => ({
    x: playerAf.cx,
    y: playerAf.elevation + 0.175 + getGroundPose(s).spawnHeightM,
    z: playerAf.maxZ - 150,
  });
  let spawnPos = spawnPosFor(spec);

  const createPlayerEntity = (s: AircraftSpec): AircraftEntity => {
    const template = templates.get(s.id);
    if (!template) throw new Error(`No template for aircraft ${s.id}`);
    return new AircraftEntity(
      'player',
      s,
      LIVERIES.ussr_classic,
      template,
      spawnPosFor(s),
      playerAf.spawnYaw,
      0,
      true,
      true,
      false,
      'blue',
    );
  };
  let player = createPlayerEntity(spec);
  sceneMgr.scene.add(player.root);
  cameraRig.setCockpitLayout(spec.cockpit);

  const groundBattle = new GroundBattle(sceneMgr.scene);
  const bombSystem = new BombSystem(sceneMgr.scene);

  const instructor = new WarThunderInstructor({ x: 0, y: 0.04, z: -1 });
  const aiFleet = new AiFleetManager(
    sceneMgr.scene,
    FLYABLE_IDS.map((id) => ({
      spec: AIRCRAFT_SPECS[id],
      template: templates.get(id)!,
      livery: LIVERIES.ussr_classic,
    })),
    mission.winScore * SCORE_AIRCRAFT_KILL,
  );
  const ejection = new PilotEjectionSystem(sceneMgr.scene);
  const queryGroundHeight = (x: number, z: number): number => queryTerrainForPhysics(x, z).height;
  const shadowTargetTmp = new THREE.Vector3();
  const planePosTmp = new THREE.Vector3();
  let overviewCam: { x: number; y: number; z: number; noFog: boolean } | null = null;
  let visualQaCameraOverride: {
    position: THREE.Vector3;
    target: THREE.Vector3;
    up: THREE.Vector3;
  } | null = null;
  const applyVisualQaCameraOverride = (): void => {
    if (!visualQaCameraOverride) return;
    sceneMgr.camera.position.copy(visualQaCameraOverride.position);
    sceneMgr.camera.up.copy(visualQaCameraOverride.up);
    sceneMgr.camera.lookAt(visualQaCameraOverride.target);
    sceneMgr.camera.updateMatrixWorld();
  };

  let mode: 'title' | 'flight' | 'paused' = 'title';
  let flapsStage: FlapsStage = 0;
  let gearDown = true;
  let playerSmokeTimer = 0;
  let playerVaporTimer = 0;
  let playerFuelLeakTimer = 0;
  let bellyScrapeVfxTimer = 0;
  let bellyScrapeSfxTimer = 0;
  let runwayRepairTimer = 0;
  let respawnDelayTimer = 0;
/** Post-spawn collision grace for the player (seconds): no collision damage
 *  in the first moments after (re)spawn so takeoffs never ram each other. */
let playerSpawnGraceSec = 0;
  let bailHoldSec = 0;
  let deathCounted = false;
  let crashExploded = false;
  const killedByPlayerIds = new Set<string>();
  let smoothedFps = 60;
  let playerKills = 0;
  let playerDeaths = 0;
  let playerBalloons = 0;

  let hud!: HudView;
  let menus!: MenusView;
  const livingPropsRt = buildLivingProps(
    innerRoot,
    legacyColliders,
    (pos, colorHex) => {
      vfx.spawnBalloonBurst({ x: pos.x * 2, y: pos.y * 2, z: pos.z * 2 }, colorHex);
      playerBalloons++;
      sound.playWingRip();
    },
    (x, z) => vfx.spawnWaterSplash(x * 2, z * 2),
  );

  const input = new InputManager(canvas, settings, () => sound.unlock());
  window.addEventListener('pointerdown', () => sound.unlock(), { passive: true });
  window.addEventListener('keydown', () => sound.unlock(), { passive: true });

  // Native-feeling touch/gesture hygiene: suppress long-press context menu, selection, and vibration on canvas
  document.addEventListener('contextmenu', (e) => e.preventDefault());
  document.addEventListener('selectstart', (e) => e.preventDefault());
  document.addEventListener('dragstart', (e) => e.preventDefault());
  canvas.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });

  // PWA install & reliable update support
  let deferredInstallPrompt: BeforeInstallPromptEvent | null = null;
  let updateSwFn: ((reloadPage?: boolean) => Promise<void>) | undefined;
  let reloadingForUpdate = false;

  const triggerInstallPwa = async (): Promise<'prompted' | 'unavailable'> => {
    if (!deferredInstallPrompt) return 'unavailable';
    await deferredInstallPrompt.prompt();
    const res = await deferredInstallPrompt.userChoice;
    if (res.outcome === 'accepted') {
      deferredInstallPrompt = null;
      hud.setInstallAvailable(false);
      menus.markInstalled();
    }
    return 'prompted';
  };

  const forceCleanReload = async () => {
    if (reloadingForUpdate) return;
    reloadingForUpdate = true;
    try {
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.update()));
        for (const r of regs) {
          r.waiting?.postMessage({ type: 'SKIP_WAITING' });
        }
      }
      if (updateSwFn) {
        await updateSwFn(true);
      }
    } catch {
      // Fall through to clean reload
    }
    window.location.reload();
  };

  const checkForUpdates = async (): Promise<'updated' | 'up-to-date'> => {
    try {
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.update()));
        if (regs.some((r) => Boolean(r.waiting || r.installing))) {
          return 'updated';
        }
      }
    } catch {
      // Ignore network offline checks
    }
    return 'up-to-date';
  };

  const applySettings = (next: GameSettings) => {
    saveSettings(next);
    input.updateSettings(next);
    sceneMgr.setQuality(next.quality);
    sky.setQuality(next.quality);
    volumetric.setQuality(next.quality);
    livingPropsRt.setQuality(next.quality);
    weather.setMode(next.weather);
    sky.setTimeMode(
      next.timeOfDay,
      sceneMgr.sunLight,
      sceneMgr.hemiLight,
      sceneMgr.scene,
      next.customHour,
      weather.state,
    );
    sound.setVolumes(next.sfxVolume, next.musicVolume, next.muted);
    menus?.setClockHour(sky.hour);
    document.body.classList.toggle('mobile-active', input.isTouchDevice() && mode === 'flight');
  };

  const respawnPlayer = (airborne = false) => {
    debris.clear();
    bombSystem.clear();
    if (airborne) {
      player.reset({ x: 0, y: 560, z: 2400 }, 0, 86, false);
      gearDown = false;
      flapsStage = 0;
      input.throttle = 0.85;
      player.flight.throttle = 0.85;
    } else {
      player.reset(spawnPos, playerAf.spawnYaw, 0, true);
      gearDown = true;
      flapsStage = 0;
      input.throttle = 0.0;
      player.flight.throttle = 0.0;
    }
    input.resetBrakes();
    bellyScrapeVfxTimer = 0;
    bellyScrapeSfxTimer = 0;
    bailHoldSec = 0;
    deathCounted = false;
    crashExploded = false;
    killedByPlayerIds.clear();
    ejection.reset();
    player.setPilotEjected(false);
    hud.setBailProgress(0, false);
    instructor.syncToNose(player.flight);
    cameraRig.resetToFlight(player.flight);
    player.setCockpitView(mode !== 'title' && cameraRig.mode === 'hood');
    respawnDelayTimer = 0;
    playerSpawnGraceSec = SPAWN_GHOST_SEC;
  };

  // --- Ground war & ordnance state -----------------------------------------
  /** Selected weapon station: machine guns or the wing bomb racks. */
  let weapon: 'guns' | 'bombs' = 'guns';
  /** Last frame's trigger state, so one press = one bomb, never a salvo. */
  let prevFireHeld = false;
  let bombSolution: BombSolution | null = null;
  let groundScoreAt = -10;

  // --- Hangar ground-vehicle showcase (title screen only) -------------------
  // A single preview model is parked where the player's aircraft sits on the
  // apron; the aircraft is hidden while a ground card is selected.
  const groundPreview = new THREE.Group();
  groundPreview.name = 'ground_preview';
  groundPreview.visible = false;
  sceneMgr.scene.add(groundPreview);
  const apronGroundY = playerAf.elevation + 0.175;
  let groundPreviewId: string | null = null;
  const clearGroundPreview = () => {
    while (groundPreview.children.length > 0) groundPreview.remove(groundPreview.children[0]);
    groundPreview.visible = false;
    groundPreviewId = null;
    player.root.visible = true;
  };
  const showGroundPreview = (groundSpec: GroundVehicleSpec | null) => {
    if (mode !== 'title') return;
    if (!groundSpec) {
      clearGroundPreview();
      return;
    }
    const tpl = getProceduralGroundTemplate(groundSpec);
    if (!tpl) return;
    while (groundPreview.children.length > 0) groundPreview.remove(groundPreview.children[0]);
    groundPreview.add(tpl.clone(true));
    groundPreview.position.set(player.flight.pos.x, apronGroundY, player.flight.pos.z);
    groundPreview.rotation.set(0, playerAf.spawnYaw, 0);
    groundPreview.visible = true;
    groundPreviewId = groundSpec.id;
    player.root.visible = false;
  };

  /** Orbit distance follows the physical size of the selected exhibit. */
  const showcaseBox = new THREE.Box3();
  const showcaseSize = new THREE.Vector3();
  const getShowcaseRadius = (): number => {
    const root = groundPreview.visible ? groundPreview : player.root;
    root.updateMatrixWorld(true);
    showcaseBox.setFromObject(root);
    showcaseBox.getSize(showcaseSize);
    return clamp(Math.max(showcaseSize.x, showcaseSize.z) * 0.5, 2.5, 9);
  };

  /** Swaps the player's mount from the hangar (title screen only). */
  const selectAircraft = (next: AircraftSpec) => {
    if (next.id === spec.id || mode !== 'title') return;
    clearGroundPreview();
    sceneMgr.scene.remove(player.root);
    spec = next;
    player = createPlayerEntity(spec);
    sceneMgr.scene.add(player.root);
    cameraRig.setCockpitLayout(spec.cockpit);
    bombSystem.clear();
    weapon = 'guns';
    prevFireHeld = false;
    bombSolution = null;
    gearDown = true;
    flapsStage = 0;
    input.throttle = 0;
    player.flight.throttle = 0;
    instructor.syncToNose(player.flight);
    cameraRig.resetToFlight(player.flight);
    respawnDelayTimer = 0;
    deathCounted = false;
    crashExploded = false;
    hud.showToast(`${spec.nameRu} ready on the apron`, 1.8, 'info');
  };

  /** One bomb off the rack, retaining the aircraft's velocity. */
  const dropPlayerBomb = (): void => {
    const next = player.peekNextBomb();
    if (!next) {
      hud.showToast('BOMB RACKS EMPTY', 1.4, 'danger');
      return;
    }
    const station = v3Add(player.flight.pos, qRotateVec(player.flight.quat, next.localPos));
    const bomb = bombSystem.drop({
      bombId: next.bombId,
      pos: { x: station.x, y: station.y - 0.1, z: station.z },
      vel: player.flight.vel,
      team: 'blue',
      ownerId: 'player',
      quat: player.flight.quat,
    });
    if (!bomb) return;
    player.releaseNextBomb();
    cameraRig.addShake(0.12);
    sound.playGearOrFlaps();
    hud.showToast(`BOMB AWAY · ${bomb.spec.name}`, 1.5, 'info');
  };

  /** Resolves a bomb on the ground: blast VFX, base/unit damage, team points. */
  const resolveBombImpact = (impact: BombImpact) => {
    const scale = Math.min(2.1, 0.75 + impact.spec.massKg / 140);
    vfx.spawnExplosion(impact.pos, scale);
    for (let i = 0; i < 5; i++) {
      vfx.spawnPuff(
        {
          x: impact.pos.x + (Math.random() - 0.5) * impact.spec.blastRadiusM * 0.7,
          y: impact.pos.y + 0.6 + Math.random() * 3,
          z: impact.pos.z + (Math.random() - 0.5) * impact.spec.blastRadiusM * 0.7,
        },
        { x: 0, y: 4 + Math.random() * 5, z: 0 },
        0x6b6255,
        3,
        16 + impact.spec.blastRadiusM * 0.4,
        1.9,
      );
    }
    const result = groundBattle.applyBombImpact(impact);
    const camDist = v3Len(v3Sub(impact.pos, sceneMgr.camera.position));
    if (camDist < 900) cameraRig.addShake(Math.max(0, 0.5 - camDist / 1800));

    if (result.score > 0) aiFleet.addTeamScore(result.team, result.score);
    const parts: string[] = [];
    if (result.infantryKills > 0) parts.push(`${result.infantryKills} infantry`);
    if (result.aaKills > 0) parts.push(`${result.aaKills} AA`);
    if (result.baseDamageTnt > 0 && result.baseName) {
      const base = groundBattle.bases.find((b) => b.name === result.baseName);
      const pct = base ? Math.round((base.durabilityTnt / base.maxDurabilityTnt) * 100) : 0;
      parts.push(`${result.baseName} ${pct}%`);
    }
    if (parts.length > 0) {
      const style = result.baseDestroyed ? 'kill' : result.infantryKills + result.aaKills > 0 ? 'crit' : 'hit';
      hud.showToast(`${parts.join(' · ')}  +${result.score}`, 2.4, style);
      sound.playKillConfirm();
    }
  };

  /** Damage from a ground hit is applied to a plausible airframe part. */
  const applyGroundHitToPlayer = (damage: number, worldPos: { x: number; y: number; z: number }) => {
    if (player.damage.destroyed) return;
    const table: PartId[] = ['fuselage', 'fuselage', 'wing_l', 'wing_r', 'engine', 'tail_h_l', 'fuselage'];
    const part = table[Math.floor(Math.random() * table.length)];
    const evs = applyPartDamage(
      'player',
      spec,
      player.damage,
      part,
      damage,
      player.flight.pos,
      player.flight.quat,
      player.flight.vel,
      'ballistic',
    );
    player.handleDamageEvents(evs, debris);
    processDamageNotifications(evs, true);
    vfx.spawnImpactSparks(worldPos);
  };

  /** Switch between the gun battery and the bomb racks (X key or tap on the strip). */
  const toggleWeapon = () => {
    if (mode !== 'flight') return;
    weapon = weapon === 'guns' ? 'bombs' : 'guns';
    prevFireHeld = true; // never drop a bomb from the same press that switched to it
    sound.playReloadClick();
    hud.showToast(
      weapon === 'guns' ? 'Weapon: GUNS' : `Weapon: BOMBS · ${player.bombsRemaining} left`,
      1.4,
      'info',
    );
  };

  hud = new HudView(hudRoot, {
    onOpenSettings: () => {
      mode = 'paused';
      input.setFlightActive(false);
      menus.setClockHour(sky.hour);
      menus.openSettings(true);
    },
    onInstallPwa: () => {
      void triggerInstallPwa();
    },
    onToggleWeapon: () => toggleWeapon(),
  });

  const mobileControls = new MobileControls(mobileRoot, input, () => sound.unlock());

  const startActiveFlight = (isFreshLaunch: boolean) => {
    clearGroundPreview();
    sound.unlock();
    mode = 'flight';
    input.setFlightActive(true);
    if (isFreshLaunch) {
      input.throttle = 0.0;
      player.flight.throttle = 0.0;
    }
    menus.setTitleVisible(false);
    hud.setVisible(true);
    cameraRig.resetToFlight(player.flight);
    input.requestPointerLockSafe();
    const isTouch = input.isTouchDevice();
    document.body.classList.toggle('mobile-active', isTouch);
    if (isTouch) {
      const isStandalone = window.matchMedia?.('(display-mode: standalone)').matches;
      if (!isStandalone) {
        void document.documentElement.requestFullscreen?.().catch(() => {});
        const ori = screen.orientation as unknown as { lock?: (o: string) => Promise<void> } | undefined;
        void ori?.lock?.('landscape').catch(() => {});
      }
    }
  };

  menus = new MenusView(menuRoot, settings, {
    onStartFlight: () => startActiveFlight(true),
    onResumeFlight: () => {
      mode = 'flight';
      input.setFlightActive(true);
      input.requestPointerLockSafe();
      document.body.classList.toggle('mobile-active', input.isTouchDevice());
    },
    onRespawn: () => {
      respawnPlayer(false);
      mode = 'flight';
      input.setFlightActive(true);
    },
    onPlayAgain: () => {
      aiFleet.resetMatch();
      groundBattle.reset();
      bombSystem.clear();
      playerKills = 0;
      playerDeaths = 0;
      playerBalloons = 0;
      respawnPlayer(false);
      startActiveFlight(true);
    },
    onSelectAircraft: (next) => selectAircraft(next),
    onSelectGroundVehicle: (groundSpec) => showGroundPreview(groundSpec),
    onSettingsChanged: applySettings,
    onHourScrub: (hour: number) => {
      settings.customHour = hour;
      settings.timeOfDay = 'cycle';
      saveSettings(settings);
      sky.setHour(hour, sceneMgr.sunLight, sceneMgr.hemiLight, sceneMgr.scene, weather.state);
    },
    onInstallPwa: triggerInstallPwa,
    onApplyPwaUpdate: () => {
      void forceCleanReload();
    },
    onCheckForUpdate: checkForUpdates,
  });

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e as BeforeInstallPromptEvent;
    hud.setInstallAvailable(true);
    menus.setInstallAvailable(true);
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    hud.setInstallAvailable(false);
    menus.markInstalled();
  });

  // Optional F8 structural wing-detach demo/QA shortcut during flight
  window.addEventListener('keydown', (e) => {
    if (e.code === 'F8' && mode === 'flight' && !player.damage.parts.wing_l.detached) {
      const evs = applyPartDamage(
        'player',
        spec,
        player.damage,
        'wing_l',
        500,
        player.flight.pos,
        player.flight.quat,
        player.flight.vel,
        'collision',
      );
      player.handleDamageEvents(evs, debris);
      processDamageNotifications(evs, true);
    }
  });

  try {
    if ('serviceWorker' in navigator) {
      const hadController = Boolean(navigator.serviceWorker.controller);
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (hadController && !reloadingForUpdate) {
          reloadingForUpdate = true;
          window.location.reload();
        }
      });
    }
    updateSwFn = registerSW({
      onNeedRefresh() {
        menus.showUpdateBanner();
      },
    });
  } catch {
    // Dev mode without active SW
  }

  applySettings(settings);

  const processDamageNotifications = (evs: DamageEvent[], isPlayerTarget: boolean) => {
    for (const ev of evs) {
      if (ev.reason !== 'overheat' && (ev.wasDetached || ev.severity !== 'hit' || Math.random() < 0.35)) {
        vfx.spawnImpactSparks(ev.worldPos);
      }

      if (isPlayerTarget) {
        // Own-aircraft damage is conveyed only through the paper-doll, the
        // oil/fuel gauges and the audio/visual cues: no damage text toasts.
        if (ev.severity === 'fatal') {
          sound.playKillConfirm();
          cameraRig.addShake(0.85);
          if (ev.partId !== 'pilot') {
            vfx.spawnExplosion(player.flight.pos, 1.3);
          }
        } else if (ev.wasDetached) {
          sound.playWingRip();
          cameraRig.addShake(0.75);
        } else if (ev.severity === 'critical') {
          sound.playCriticalHit();
          cameraRig.addShake(0.38);
        } else if (ev.reason === 'ballistic') {
          sound.playHitConfirm();
          cameraRig.addShake(0.10);
        }
      } else if (ev.attackerId === 'player') {
        // Enemy damage feedback: white hit cross at screen centre, plus a
        // white centred confirmation on critical hits / kills.
        hud.triggerHitMarker(ev.severity);
        if (ev.severity === 'fatal') {
          playerKills++;
          sound.playKillConfirm();
          killedByPlayerIds.add(ev.targetId);
          hud.pushKillFeed('YOU', 'blue', spec.nameRu, 'red');
          vfx.spawnExplosion(ev.worldPos, 1.25);
          hud.showHitConfirm('AIRCRAFT DESTROYED', 1.6);
        } else if (ev.severity === 'critical') {
          sound.playCriticalHit();
          hud.showHitConfirm('CRITICAL HIT', 1.1);
        } else {
          sound.playHitConfirm();
        }
        if (ev.wasDetached && ev.severity !== 'fatal') {
          sound.playWingRip();
          cameraRig.addShake(0.10);
        }
      }
      // AI-vs-AI hits/crits/fatals/detachments stay silent so player only hears their own combat cues!
    }
  };

  // Clean diagnostic API for automated/live playtesting
  (window as unknown as Record<string, unknown>).__SKY_RUMBLE__ = {
    startFlight: () => {
      (document.getElementById('btn-fly') as HTMLButtonElement | null)?.click();
    },
    setTimeOfDay: (t: TimeOfDay | number) => {
      // Numeric arg = explicit hour (diagnostic convenience): route through
      // setHour so sky.hour can never become undefined via a preset lookup.
      if (typeof t === 'number') {
        settings.customHour = t;
        settings.timeOfDay = 'cycle';
        saveSettings(settings);
        sky.setHour(t, sceneMgr.sunLight, sceneMgr.hemiLight, sceneMgr.scene, weather.state);
        menus.syncSettings(settings);
        return;
      }
      settings.timeOfDay = t;
      applySettings(settings);
      menus.syncSettings(settings);
    },
    setHour: (h: number) => {
      settings.customHour = h;
      settings.timeOfDay = 'cycle';
      saveSettings(settings);
      sky.setHour(h, sceneMgr.sunLight, sceneMgr.hemiLight, sceneMgr.scene, weather.state);
      menus.syncSettings(settings);
    },
    setWeather: (w: WeatherMode) => {
      settings.weather = w;
      applySettings(settings);
      menus.syncSettings(settings);
    },
    setTouchMode: (m: 'auto' | 'on' | 'off') => {
      settings.touchMode = m;
      applySettings(settings);
    },
    setQuality: (q: QualityPreset) => {
      settings.quality = q;
      applySettings(settings);
      menus.syncSettings(settings);
    },
    setCameraMode: (m: CameraMode | 'cockpit') => {
      cameraRig.mode = m === 'cockpit' ? 'hood' : m;
      player.setCockpitView(mode !== 'title' && cameraRig.mode === 'hood');
    },
    getCameraDebug: () => cameraRig.getDebugState(),
    getSkyDebug: () => ({
      hour: sky.hour,
      mode: sky.currentMode,
      night: sky.currentTheme.nightFactor,
      sunI: sky.currentTheme.sunIntensity,
      hemiI: sky.currentTheme.hemiIntensity,
      sunDir: sky.currentTheme.sunDir ? { x: sky.currentTheme.sunDir.x, y: sky.currentTheme.sunDir.y, z: sky.currentTheme.sunDir.z } : null,
      horizon: sky.currentTheme.horizonColor ? '#' + sky.currentTheme.horizonColor.getHexString() : null,
      cloudImmersion: sky.cloudImmersion,
      exposure: sceneMgr.renderer.toneMappingExposure,
      fogDensity: sceneMgr.scene.fog instanceof THREE.FogExp2 ? sceneMgr.scene.fog.density : 0,
      fogColor: sceneMgr.scene.fog instanceof THREE.FogExp2 ? '#' + sceneMgr.scene.fog.color.getHexString() : null,
      cameraFar: sceneMgr.camera.far,
      themeType: typeof sky.currentTheme,
      themeKeys: Object.keys(sky.currentTheme),
    }),
    setOverviewCamera: (x: number | null, y = 680, z = 0, noFog = false) => {
      overviewCam = x === null ? null : { x, y, z, noFog };
      if (!overviewCam) {
        sceneMgr.camera.up.set(0, 1, 0);
      }
    },
    setScoresForTest: (blue: number, red: number) => {
      aiFleet.setScoresForTest(blue, red);
    },
    selectAircraft: (id: string) => {
      const found = FLYABLE_IDS.map((f) => AIRCRAFT_SPECS[f]).find((s) => s.id === id);
      if (!found) return false;
      menus.setSelectedAircraft(id);
      selectAircraft(found);
      return spec.id === id;
    },
    getSelectedAircraft: () => ({ id: spec.id, name: spec.nameRu }),
    selectGroundVehicle: (id: string) => {
      if (!SELECTABLE_GROUND.some((g) => g.id === id)) return false;
      menus.selectGroundVehicle(id);
      return groundPreviewId === id;
    },
    getSelectedGroundVehicle: () => groundPreviewId,
    setHangarTab: (tab: 'aircraft' | 'ground') => menus.setHangarTab(tab),
    getHangarState: () => ({
      tab: menus.hangarTab,
      aircraft: menus.selectedAircraft.id,
      ground: menus.selectedGroundVehicle?.id ?? null,
    }),
    getGroundPreview: () => {
      const model = groundPreview.children[0] ?? null;
      let turrets = 0;
      let wheels = 0;
      let meshes = 0;
      model?.traverse((o) => {
        if (/^turret(?:_\d+)?$/.test(o.name)) turrets++;
        if (/^road_wheel_/.test(o.name)) wheels++;
        if (o instanceof THREE.Mesh) meshes++;
      });
      return {
        visible: groundPreview.visible,
        id: groundPreviewId,
        aircraftVisible: player.root.visible,
        turrets,
        wheels,
        meshes,
      };
    },
    setWeapon: (w: 'guns' | 'bombs') => {
      weapon = w;
    },
    hitConfirmForTest: (text: string, severity: 'hit' | 'critical' | 'fatal' = 'critical') => {
      hud.triggerHitMarker(severity);
      if (severity !== 'hit') hud.showHitConfirm(text, 3);
    },
    dropBomb: () => dropPlayerBomb(),
    getCombatState: () => ({
      weapon,
      bombsRemaining: player.bombsRemaining,
      bombSolution: bombSolution
        ? { point: bombSolution.point, timeSec: Number(bombSolution.timeSec.toFixed(2)) }
        : null,
      bases: groundBattle.baseStatus,
      groundTargets: groundBattle.targets.length,
      groundDestroyed: groundBattle.targets.filter((t) => t.destroyed).length,
      blueScore: aiFleet.blueScore,
      redScore: aiFleet.redScore,
      weaponToggle: 'KeyX',
    }),
    openSettings: (inFlight = true) => {
      mode = 'paused';
      input.setFlightActive(false);
      menus.setClockHour(sky.hour);
      menus.openSettings(inFlight);
    },
    spawnAirborne: () => respawnPlayer(true),
    teleportTo: (x: number, y: number, z: number, yawRad = 0, speedMs = 92) => {
      debris.clear();
      player.reset({ x, y, z }, yawRad, speedMs, false);
      gearDown = false;
      flapsStage = 0;
      input.throttle = 0.88;
      player.flight.throttle = 0.88;
      instructor.syncToNose(player.flight);
      cameraRig.resetToFlight(player.flight);
    },
    setThrottle: (v: number) => {
      input.throttle = v;
    },
    setAimDir: (x: number, y: number, z: number) => {
      const len = Math.hypot(x, y, z) || 1;
      const nx = x / len;
      const ny = y / len;
      const nz = z / len;
      instructor.aimDir = { x: nx, y: ny, z: nz };
      // Orthogonal world-up so the aim frame matches real gameplay.
      let ux = -nx * ny;
      let uy = 1 - ny * ny;
      let uz = -nz * ny;
      let ul = Math.hypot(ux, uy, uz);
      if (ul < 1e-4) {
        ux = 0;
        uy = 0;
        uz = 1;
        ul = 1;
      }
      instructor.aimUp = { x: ux / ul, y: uy / ul, z: uz / ul };
    },
    getAimDebug: () => {
      const nose = qRotateVec(player.flight.quat, { x: 0, y: 0, z: -1 });
      const a = instructor.aimDir;
      const dot = clamp(a.x * nose.x + a.y * nose.y + a.z * nose.z, -1, 1);
      return {
        aimDir: { x: a.x, y: a.y, z: a.z },
        nose: { x: nose.x, y: nose.y, z: nose.z },
        angleOffDeg: (Math.acos(dot) * 180) / Math.PI,
        softLimitEnabled: instructor.softLimitEnabled,
        mode: cameraRig.mode,
      };
    },
    getFovDebug: () => ({ fov: sceneMgr.camera.fov, mode: cameraRig.mode, iasKmh: player.flight.iasKmh }),
    ripPlayerWing: (side: 'wing_l' | 'wing_r' = 'wing_l') => {
      const evs = applyPartDamage(
        'player',
        spec,
        player.damage,
        side,
        500,
        player.flight.pos,
        player.flight.quat,
        player.flight.vel,
        'collision',
      );
      player.handleDamageEvents(evs, debris);
      processDamageNotifications(evs, true);
    },
    setVisualQaCamera: (
      position: [number, number, number] | null,
      target?: [number, number, number],
      up: [number, number, number] = [0, 1, 0],
    ) => {
      if (!position || !target) {
        visualQaCameraOverride = null;
        return;
      }
      visualQaCameraOverride = {
        position: new THREE.Vector3(position[0], position[1], position[2]),
        target: new THREE.Vector3(target[0], target[1], target[2]),
        up: new THREE.Vector3(up[0], up[1], up[2]).normalize(),
      };
      applyVisualQaCameraOverride();
    },
    getVisualQaGeometry: () => {
      const root = groundPreview.visible ? groundPreview : player.root;
      root.updateMatrixWorld(true);
      const bounds = new THREE.Box3().setFromObject(root);
      const center = new THREE.Vector3();
      const size = new THREE.Vector3();
      bounds.getCenter(center);
      bounds.getSize(size);
      let meshes = 0;
      root.traverse((object) => {
        if (object instanceof THREE.Mesh) meshes++;
      });
      const propeller = root.getObjectByName('propeller');
      const propellerBlades = (propeller?.children ?? []).filter((child) =>
        /^prop_blade_(?:-1|\d+)$/.test(child.name),
      );
      const visiblePropellerBlades = propellerBlades.filter((blade) => blade.visible);
      return {
        isGround: groundPreview.visible,
        visible: root.visible,
        center: { x: center.x, y: center.y, z: center.z },
        size: { x: size.x, y: size.y, z: size.z },
        min: { x: bounds.min.x, y: bounds.min.y, z: bounds.min.z },
        max: { x: bounds.max.x, y: bounds.max.y, z: bounds.max.z },
        yaw: root.rotation.y,
        meshes,
        propellerBladeCount: visiblePropellerBlades.length,
        propellerBladeNames: visiblePropellerBlades.map((blade) => blade.name),
        propellerBladeAngles: visiblePropellerBlades.map((blade) => Number(blade.rotation.z.toFixed(4))),
      };
    },
    getAiDebug: () => aiFleet.flying.map((s) => ({
      id: s.entity.id,
      team: s.team,
      phase: s.takeoffPhase,
      graceSec: Number(s.spawnGraceSec.toFixed(2)),
      launchDelaySec: Number(s.launchDelaySec.toFixed(2)),
      x: Number(s.entity.flight.pos.x.toFixed(1)),
      y: Number(s.entity.flight.pos.y.toFixed(1)),
      z: Number(s.entity.flight.pos.z.toFixed(1)),
      iasKmh: Math.round(s.entity.flight.iasKmh),
      onGround: s.entity.flight.isOnGround,
      gearDown: s.entity.flight.gearDown,
      destroyed: s.entity.damage.destroyed,
    })),
    getSpawnGhostSec: () => SPAWN_GHOST_SEC,
    getState: () => ({
      mode,
      pos: { ...player.flight.pos },
      iasKmh: Math.round(player.flight.iasKmh),
      throttle: player.flight.throttle,
      gearDown,
      flapsStage,
      flapsDamaged: player.flight.flapsDamaged,
      gearOverspeedWarn: player.flight.gearOverspeedWarn,
      flapsOverspeedWarn: player.flight.flapsOverspeedWarn,
      flapsStress: Number(player.flight.flapsStress.toFixed(3)),
      gearStress: Number(player.flight.gearStress.toFixed(3)),
      gearLDetached: player.damage.parts.gear_l.detached,
      gearRDetached: player.damage.parts.gear_r.detached,
      gLoad: Number(player.flight.gLoad.toFixed(2)),
      bankDeg: Number(((Math.asin(clamp(qInvRotateVec(player.flight.quat, v3(0, 1, 0)).x, -1, 1)) * 180) / Math.PI).toFixed(1)),
      pitchDeg: Number(((-Math.asin(clamp(qInvRotateVec(player.flight.quat, v3(0, 1, 0)).z, -1, 1)) * 180) / Math.PI).toFixed(1)), // + = nose up (up-vector tilts toward tail when nose rises)
      gBlackout: Number(player.flight.gBlackout.toFixed(3)),
      gLocActive: player.flight.gLocActive,
      bellyScraping: player.flight.bellyScraping,
      elevatorDeflect: Number(player.flight.elevatorDeflect.toFixed(3)),
      aileronDeflect: Number(player.flight.aileronDeflect.toFixed(3)),
      rudderDeflect: Number(player.flight.rudderDeflect.toFixed(3)),
      aimDir: { ...instructor.aimDir } as { x: number; y: number; z: number },
      angVelX: Number(player.flight.angVel.x.toFixed(3)),
      onGround: player.flight.isOnGround,
      aoaDeg: Number(player.flight.aoaDeg.toFixed(2)),
      brake: Number(player.flight.brake.toFixed(2)),
      fuselageHp: Math.round(player.damage.parts.fuselage.hp),
      fuselageMaxHp: player.damage.parts.fuselage.maxHp,
      cloudImmersion: Number(sky.cloudImmersion.toFixed(3)),
      engineTempC: Math.round(player.flight.engineTempC),
      oilTempC: Math.round(player.flight.oilTempC),
      fuelSec: Math.round(player.flight.fuelSec),
      fuelSecRaw: Number(player.flight.fuelSec.toFixed(2)),
      engineTempRaw: Number(player.flight.engineTempC.toFixed(2)),
      wepTemp: Number(player.flight.wepTemp.toFixed(3)),
      elapsed: Number(elapsedTime.toFixed(2)),
      magAmmo: getActiveMagAmmo(player.guns, player.damage),
      reserveAmmo: getReserveAmmo(player.guns, player.damage),
      reloadSec: Number(getReloadRemaining(player.guns).toFixed(2)),
      wingLDetached: player.damage.parts.wing_l.detached,
      wingRDetached: player.damage.parts.wing_r.detached,
      pilotDead: player.damage.pilotDead,
      fuelLeakRate: player.damage.fuelLeakRate,
      destroyed: player.damage.destroyed,
      aiAlive: aiFleet.flying.filter((s) => s.respawnTimer <= 0 && !s.entity.damage.destroyed).length,
      teamStats: aiFleet.getTeamCounts(player),
      sampleEnemies: aiFleet.flying
        .filter((s) => s.team === 'red' && s.respawnTimer <= 0 && !s.entity.damage.destroyed)
        .slice(0, 4)
        .map((s) => ({
          id: s.entity.id,
          pos: { ...s.entity.flight.pos },
          vel: { ...s.entity.flight.vel },
        })),
      debrisCount: debris.pieces.length,
      drawCalls: sceneMgr.lastDrawCalls,
      triangles: sceneMgr.lastTriangles,
      hour: Number(sky.hour.toFixed(2)),
      skyTheme: {
        night: sky.currentTheme.nightFactor,
        sunI: sky.currentTheme.sunIntensity,
        hemiI: sky.currentTheme.hemiIntensity,
        sunDir: { x: sky.currentTheme.sunDir?.x, y: sky.currentTheme.sunDir?.y, z: sky.currentTheme.sunDir?.z },
        horizon: sky.currentTheme.horizonColor ? '#' + sky.currentTheme.horizonColor.getHexString() : null,
        exposure: sceneMgr.renderer.toneMappingExposure,
      },
      weather: weather.state.effective,
      rainIntensity: weather.state.rainIntensity,
      audioLoaded: sound.getLoadedCount(),
      audioState: sound.getContextState(),
      fps: Math.round(smoothedFps),
      zooming: input.zooming,
    }),
  };

  // Fixed-timestep 120 Hz physics accumulator
  let lastTime = performance.now();
  let elapsedTime = 0;
  let physAccum = 0;
  const fixedDt = 1 / 120;

  const tick = (now: number) => {
    requestAnimationFrame(tick);
    const frameDt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
    const realDt = Math.min(0.25, Math.max(0.001, (now - lastTime) / 1000));
    lastTime = now;
    elapsedTime += frameDt;
    smoothedFps = lerp(smoothedFps, 1 / frameDt, 0.08);

    const actions = input.sample(frameDt, mode === 'flight' && player.flight.isOnGround);

    // PAUSED: freeze the whole simulation (player physics, AI fleet,
    // ballistics, weather clock). Only render the frozen frame. Opening
    // Settings mid-flight must never let the aircraft dive behind the menu
    // (playtest blocker: plane crashed while paused in Settings).
    if (mode === 'paused') {
      if (actions.pausePressed) {
        menus.closeSettings();
        mode = 'flight';
        input.setFlightActive(true);
      }
      sceneMgr.render(water);
      return;
    }

    if (mode === 'flight' && actions.pausePressed) {
      mode = 'paused';
      input.setFlightActive(false);
      menus.setClockHour(sky.hour);
      menus.openSettings(true);
    }

    if (mode === 'title') {
      player.setCockpitView(false);
      // HANGAR MODE: the aircraft idles on the apron with a slowly turning
      // propeller. The match fleet stays parked/queued until FLY is pressed —
      // no AI takeoffs, no gunfire, no collision damage to the showcase model.
      player.flight.rpm = 0.22;
      player.flight.propAngle = (player.flight.propAngle + 18 * frameDt) % (Math.PI * 2);
      player.syncVisuals();

      cameraRig.updateTitleOrbit(
        sceneMgr.camera,
        player.flight,
        frameDt,
        groundPreview.visible,
        getShowcaseRadius(),
      );
      applyVisualQaCameraOverride();
      for (const s of aiFleet.flying) {
        if (s.respawnTimer > 0) continue;
        const d = v3Len(v3Sub(s.entity.flight.pos, sceneMgr.camera.position));
        s.entity.updateLodAndCulling(d, false, settings.quality);
      }
      for (const p of aiFleet.parked) {
        const d = v3Len(v3Sub(p.flight.pos, sceneMgr.camera.position));
        p.updateLodAndCulling(d, false, settings.quality);
      }
      sound.updateFlightAudio(0.22, 0, true, false);
    } else if (mode === 'flight') {
      if (actions.toggleGearPressed) {
        if (player.flight.isOnGround) {
          hud.showToast('Landing Gear Locked on Ground', 1.6, 'danger');
        } else if (player.damage.parts.gear_l.detached && player.damage.parts.gear_r.detached) {
          // Gear is gone: the paper-doll shows it, no damage text toast.
        } else {
          gearDown = !gearDown;
          sound.playGearOrFlaps();
          hud.showToast(gearDown ? 'Landing Gear: Down' : 'Landing Gear: Up', 1.6);
        }
      }
      if (actions.cycleFlapsPressed) {
        if (player.flight.flapsDamaged) {
          // Flaps are gone: visible on the paper-doll, no damage text toast.
        } else {
          flapsStage = ((flapsStage + 1) % 3) as FlapsStage;
          sound.playGearOrFlaps();
          const fLabels = ['Raised', 'Combat', 'Landing'];
          hud.showToast(`Flaps: ${fLabels[flapsStage]}`, 1.6);
        }
      }
      if (actions.cycleCameraPressed) {
        const camMode = cameraRig.cycleMode();
        hud.showToast(`Camera: ${CAMERA_LABELS_RU[camMode]}`, 1.5);
      }
      if (actions.reloadPressed) {
        if (triggerReload(player.guns, player.damage)) {
          sound.playReloadClick();
          hud.showToast('Reloading Belts…', 2.0);
        }
      }
      if (actions.weaponTogglePressed) {
        toggleWeapon();
      }
      // Bombs are released on the rising edge of the trigger: one press, one
      // bomb, exactly like the War Thunder bomb button.
      const fireHeld = actions.firing && !player.damage.destroyed && !ejection.active;
      if (weapon === 'bombs' && fireHeld && !prevFireHeld && !player.flight.isOnGround) {
        dropPlayerBomb();
      }
      prevFireHeld = fireHeld;
      // Hold-J 2.0s War Thunder bailout / ejection (or decay when released)
      if (ejection.active) {
        bailHoldSec = 0;
        hud.setBailProgress(0, false);
      } else if (actions.respawnHeld && !player.damage.pilotDead && !player.damage.destroyed) {
        bailHoldSec = Math.min(2.0, bailHoldSec + realDt);
        hud.setBailProgress(bailHoldSec / 2.0, true, 2.0);
        if (bailHoldSec >= 2.0) {
          bailHoldSec = 0;
          hud.setBailProgress(0, false);
          player.setPilotEjected(true);
          ejection.trigger(player.flight.pos, player.flight.vel, player.flight.quat, sceneMgr.camera.position);
          player.damage.destroyed = true;
          player.damage.engineDead = true;
          input.throttle = 0;
          sound.playGearOrFlaps();
          hud.showToast('BAILING OUT · PARACHUTE ARMED', 2.4, 'info');
        }
      } else if (bailHoldSec > 0) {
        bailHoldSec = Math.max(0, bailHoldSec - realDt * 3.4);
        hud.setBailProgress(bailHoldSec / 2.0, bailHoldSec > 0.02, 2.0);
      } else {
        hud.setBailProgress(0, false);
      }

      // While S/W/Q/E is held the aircraft must NOT react to mouse yaw/pitch
      // at all (user request): the aim circle stays parked, exactly like the
      // roll axis already ignores the mouse under manual override.
      const manualKeysHeld =
        Math.abs(actions.pitch) > 0.05 || Math.abs(actions.yaw) > 0.05;
      if (ejection.active) {
        // Ejecting: the mouse freely orbits the camera around the pilot
        // (aim deltas when no look key is held, free-look deltas otherwise;
        // aim pitch sign is flipped so mouse-down looks down in both paths).
        ejection.applyLookDelta(
          actions.freeLookYawDelta + actions.aimYawDelta,
          actions.freeLookPitchDelta - actions.aimPitchDelta,
        );
      } else if (!actions.freeLook && !actions.altCursorMode && !manualKeysHeld) {
        // War Thunder delta aim (+aimYawDelta = RIGHT, +aimPitchDelta = UP).
        // Soft aim-radius limiter runs in cockpit view and on every touch
        // viewport (where the aim circle must stay on-screen). Relaxed pulls
        // use the classic soft spring; an active touch drag gets a firm
        // elastic stop instead of flying past the screen edge.
        const isTouch = input.isTouchDevice();
        instructor.softLimitEnabled = cameraRig.mode === 'hood' || isTouch;
        const hasAimDelta =
          Math.abs(actions.aimYawDelta) > 1e-6 || Math.abs(actions.aimPitchDelta) > 1e-6;
        if (hasAimDelta) {
          instructor.rotateAimByDelta(actions.aimYawDelta, actions.aimPitchDelta);
        }
        if (instructor.softLimitEnabled && (isTouch || !hasAimDelta)) {
          const nose = qRotateVec(player.flight.quat, { x: 0, y: 0, z: -1 });
          let limitRad = (52 * Math.PI) / 180;
          if (isTouch) {
            const vw = Math.max(1, window.innerWidth);
            const vh = Math.max(1, window.innerHeight);
            const screenLimit = computeScreenAimLimitRad(
              sceneMgr.camera.fov,
              vw / vh,
              vw,
              vh,
            );
            limitRad = Math.min(limitRad, screenLimit);
          }
          applyAimConeLimit(
            instructor,
            nose,
            limitRad,
            realDt,
            isTouch && hasAimDelta ? 20 : 1.8,
          );
        }
      }

      // 120 Hz Flight Physics + Ballistics (interpolated smoothly to 144+ Hz monitor refresh!)
      physAccum += frameDt;
      const allTargets = [player, ...aiFleet.getAllTargetable()];

      while (physAccum >= fixedDt) {
        physAccum -= fixedDt;

        const instCmd = instructor.update(
          player.flight,
          spec,
          player.damage,
          {
            roll: actions.roll,
            pitch: actions.pitch,
            yaw: actions.yaw,
          },
          fixedDt,
        );

        const turbulence = computeTurbulenceVector(elapsedTime, weather.state.turbulence);
        const playerPrevPos = { ...player.flight.pos };
        const pEvs = stepFlightPhysics(
          player.flight,
          spec,
          player.damage,
          {
            roll: instCmd.roll,
            pitch: instCmd.pitch,
            yaw: instCmd.yaw,
            throttle: actions.throttle,
            gearDown,
            flapsStage,
            brake: actions.brake,
          },
          fixedDt,
          queryTerrainForPhysics,
          turbulence,
        );
        if (player.damage.parts.gear_l.detached && player.damage.parts.gear_r.detached) {
          gearDown = false;
        }
        const surfStress = Math.max(player.flight.flapsStress, player.flight.gearStress);
        if (surfStress > 0.15) {
          cameraRig.addShake(surfStress * 0.09);
        }
        if (player.flight.flapsJustRipped) {
          flapsStage = 0;
          sound.playWingRip();
          cameraRig.addShake(0.45);
          // No damage text toast: flaps show up on the paper-doll.
        }
        player.handleDamageEvents(pEvs, debris);
        processDamageNotifications(pEvs, true);

        // Solid World Obstacle Collisions (buildings, bridges, lighthouse, windmills, fuel trucks, balloons) — zero ghosting!
        // Swept hull sampling (prev -> current pos) so fast flight can never tunnel through walls.
        if (!ejection.active) {
          const colEvs = resolveBuildingCollisions(colliders, player, playerPrevPos);
          if (colEvs.length > 0) {
            player.handleDamageEvents(colEvs, debris);
            processDamageNotifications(colEvs, true);
          }
        }


        // Aircraft-to-Aircraft Collisions (player vs parked target planes & flying AI planes)
        if (playerSpawnGraceSec > 0) playerSpawnGraceSec = Math.max(0, playerSpawnGraceSec - frameDt);
        if (!player.damage.destroyed && playerSpawnGraceSec <= 0) {
          for (const other of allTargets) {
            if (other.id === 'player' || other.damage.destroyed) continue;
            if (aiFleet.isGhost(other.id)) continue;
            if (v3DistSq(player.flight.pos, other.flight.pos) > 100) continue;

            // Check wingtip & fuselage intersections
            let collided = false;
            const myParts: Array<{ partId: PartId; offset: [number, number, number]; r: number }> = [
              { partId: 'fuselage', offset: [0, 0, -0.3], r: 1.05 },
              { partId: 'wing_l', offset: [-2.8, 0, -0.2], r: 1.25 },
              { partId: 'wing_r', offset: [2.8, 0, -0.2], r: 1.25 },
            ];
            for (const mp of myParts) {
              if (player.damage.parts[mp.partId].detached) continue;
              const mwp = v3Add(
                player.flight.pos,
                qRotateVec(player.flight.quat, { x: mp.offset[0], y: mp.offset[1], z: mp.offset[2] }),
              );
              for (const opId of ['fuselage', 'wing_l', 'wing_r'] as PartId[]) {
                if (other.damage.parts[opId].detached) continue;
                const opSpec = other.spec.parts[opId];
                const owp = v3Add(
                  other.flight.pos,
                  qRotateVec(other.flight.quat, { x: opSpec.localPos[0], y: opSpec.localPos[1], z: opSpec.localPos[2] }),
                );
                const rSum = mp.r + opSpec.hitRadius * 0.8;
                if (v3DistSq(mwp, owp) <= rSum * rSum) {
                  collided = true;
                  if (mp.partId === 'fuselage' && opId === 'fuselage') {
                    player.flight.vel.x *= 0.25;
                    player.flight.vel.y *= 0.25;
                    player.flight.vel.z *= 0.25;
                    const pBrk = triggerFullBreakup('player', spec, player.damage, player.flight.pos, player.flight.quat, player.flight.vel, 'collision');
                    const oBrk = triggerFullBreakup(other.id, other.spec, other.damage, other.flight.pos, other.flight.quat, other.flight.vel, 'collision', 'player');
                    player.handleDamageEvents(pBrk, debris);
                    other.handleDamageEvents(oBrk, debris);
                    processDamageNotifications(pBrk, true);
                    processDamageNotifications(oBrk, false);
                  } else {
                    const pEv = applyPartDamage('player', spec, player.damage, mp.partId, 260, player.flight.pos, player.flight.quat, player.flight.vel, 'collision');
                    const oEv = applyPartDamage(other.id, other.spec, other.damage, opId, 260, other.flight.pos, other.flight.quat, other.flight.vel, 'collision', 'player');
                    player.handleDamageEvents(pEv, debris);
                    other.handleDamageEvents(oEv, debris);
                    processDamageNotifications(pEv, true);
                    processDamageNotifications(oEv, false);
                  }
                  break;
                }
              }
              if (collided) break;
            }
          }
        }

        // Fire ShKAS machine guns (attached muzzle flashes move 1:1 with barrel + subtle cordite smoke)
        const shotEvents = ballistics.fireGuns(
          'player',
          player.flight,
          player.damage,
          player.guns,
          actions.firing && weapon === 'guns' && !player.damage.destroyed && !ejection.active,
          fixedDt,
          player.team,
        );
        for (const se of shotEvents) {
          sound.playWeaponShot(se.weapon, se.pan, true);
          player.triggerMuzzleFlash(se.gunIndex);
          cameraRig.addShake(0.012); // per-shot kick: weak but felt (user asked it back, ~x2.5 of the x5-nerfed value)
          if (Math.random() < 0.42) {
            const side = se.gunIndex % 2 === 0 ? -0.35 : 0.35;
            const mPos = v3Add(player.flight.pos, qRotateVec(player.flight.quat, { x: side, y: 0.14, z: -2.0 }));
            vfx.spawnMuzzleSmoke(mPos, player.flight.vel);
          }
        }

        // Step projectiles against AI + parked planes + world
        const bRes = ballistics.step(fixedDt, allTargets, (prev, next) =>
          colliders.querySegmentHit(prev, next, getVisualTerrainHeight),
        );
        for (const dEv of bRes.damageEvents) {
          const hitEntity = allTargets.find((t) => t.id === dEv.targetId);
          hitEntity?.handleDamageEvents([dEv], debris);
          processDamageNotifications([dEv], dEv.targetId === 'player');
          if (dEv.targetId !== 'player') {
            aiFleet.notifyHit(dEv.targetId);
          }
        }
        for (const wh of bRes.worldHits) {
          if (wh.isWater) vfx.spawnWaterSplash(wh.pos.x, wh.pos.z);
          else vfx.spawnImpactSparks(wh.pos);
          // Strafing pass: player bullets landing on a trench or battery count.
          if (wh.ownerId === 'player' && !wh.isWater) {
            const struck = groundBattle.applyGunHit(wh.pos);
            if (struck.score > 0) {
              aiFleet.addTeamScore('blue', struck.score);
              if (elapsedTime - groundScoreAt > 0.3) {
                groundScoreAt = elapsedTime;
                hud.showToast(
                  struck.aa > 0 ? `AA BATTERY DESTROYED · +${struck.score}` : `INFANTRY ELIMINATED · +${struck.score}`,
                  1.5,
                  struck.aa > 0 ? 'crit' : 'kill',
                );
                sound.playHitConfirm();
              }
            }
          }
        }
      }

      // Runway dust / water splash & War Thunder belly-landing sparks/rumble for player
      if (player.flight.isOnGround && player.flight.iasKmh > 35 && Math.random() < 0.35) {
        if (getVisualTerrainHeight(player.flight.pos.x, player.flight.pos.z) <= 0.2) {
          vfx.spawnWaterSplash(player.flight.pos.x, player.flight.pos.z);
        } else {
          vfx.spawnRunwayDust({
            x: player.flight.pos.x + (Math.random() - 0.5) * 1.4,
            y: player.flight.pos.y - 0.85,
            z: player.flight.pos.z + 1.0,
          });
        }
      }
      if (player.flight.bellyScraping && player.flight.bellyScrapeIntensity > 0.05 && !player.damage.destroyed) {
        cameraRig.addShake(player.flight.bellyScrapeIntensity * 0.14);
        bellyScrapeVfxTimer -= frameDt;
        if (bellyScrapeVfxTimer <= 0) {
          bellyScrapeVfxTimer = 0.045;
          const bellyPos = v3Add(player.flight.pos, qRotateVec(player.flight.quat, { x: 0, y: -0.74, z: -0.35 }));
          vfx.spawnImpactSparks(bellyPos);
          vfx.spawnRunwayDust(bellyPos);
        }
        bellyScrapeSfxTimer -= frameDt;
        if (bellyScrapeSfxTimer <= 0) {
          bellyScrapeSfxTimer = 0.28;
          sound.playHitConfirm();
        }
      }

      // Overheat soft vapor, fuel leak mist trail & damaged engine smoke
      if ((player.flight.engineTempC > 122 || player.flight.oilTempC > 106) && !player.damage.engineDead) {
        playerVaporTimer -= frameDt;
        if (playerVaporTimer <= 0) {
          playerVaporTimer = 0.095;
          const cowl = v3Add(player.flight.pos, qRotateVec(player.flight.quat, { x: 0, y: 0.12, z: -1.75 }));
          vfx.spawnOverheatVapor(cowl);
        }
      }
      if (player.damage.fuelLeakRate > 0 && player.flight.fuelSec > 0) {
        playerFuelLeakTimer -= frameDt;
        if (playerFuelLeakTimer <= 0) {
          playerFuelLeakTimer = 0.045;
          const tankPos = v3Add(player.flight.pos, qRotateVec(player.flight.quat, { x: 0, y: -0.05, z: -0.5 }));
          vfx.spawnFuelLeakTrail(tankPos, player.flight.vel);
        }
      }
      if (
        player.damage.parts.fuselage.hp < player.damage.parts.fuselage.maxHp * 0.7 ||
        player.damage.oilLeakRate > 0 ||
        player.damage.parts.engine.hp < player.damage.parts.engine.maxHp * 0.55 ||
        player.damage.engineDead
      ) {
        playerSmokeTimer -= frameDt;
        if (playerSmokeTimer <= 0) {
          playerSmokeTimer = 0.065;
          const cowl = v3Add(player.flight.pos, qRotateVec(player.flight.quat, { x: 0, y: 0.0, z: -1.6 }));
          vfx.spawnEngineSmoke(cowl);
        }
      }

      // Runway emergency repair & rearm when stopped on Allied runway!
      const onFriendlyBase =
        isOnAlliedRunway(player.flight.pos.x, player.flight.pos.z) ||
        isOnAlliedApron(player.flight.pos.x, player.flight.pos.z);
      if (
        onFriendlyBase &&
        player.flight.isOnGround &&
        player.flight.iasKmh < 18 &&
        !player.damage.destroyed &&
        (player.damage.parts.wing_l.detached ||
          player.damage.parts.wing_r.detached ||
          player.damage.parts.gear_l.detached ||
          player.damage.parts.gear_r.detached ||
          player.damage.parts.propeller.detached ||
          player.flight.flapsDamaged ||
          getTotalAmmo(player.guns) < 3100 ||
          player.flight.fuelSec < player.flight.maxFuelSec * 0.95 ||
          player.damage.fuelLeakRate > 0 ||
          player.damage.oilLeakRate > 0 ||
          player.damage.parts.fuselage.hp < player.damage.parts.fuselage.maxHp ||
          player.damage.parts.engine.hp < player.damage.parts.engine.maxHp)
      ) {
        runwayRepairTimer += frameDt;
        if (runwayRepairTimer > 2.0) {
          player.repairAndReload();
          player.flight.flapsDamaged = false;
          gearDown = true;
          player.flight.gearDown = true;
          player.flight.gearPos = 1;
          player.flight.pos.y = Math.max(
            player.flight.pos.y,
            getVisualTerrainHeight(player.flight.pos.x, player.flight.pos.z) + 1.48,
          );
          sound.playReloadClick();
          runwayRepairTimer = 0;
          hud.showToast('Runway Repair & Rearm Complete!');
        }
      } else {
        runwayRepairTimer = 0;
      }

      // Count loss cleanly once + spawn crash explosion on ground impact + run bailout chute or 3.2s auto-respawn
      if (player.damage.destroyed) {
        if (!deathCounted) {
          deathCounted = true;
          playerDeaths++;
          aiFleet.notifyKill('blue');
          if (!ejection.active) {
            hud.pushKillFeed('Enemy', 'red', `YOU (${spec.nameRu})`, 'blue');
            // No death text banner: the kill feed row and the bail-out ring
            // are the only feedback (the aircraft itself is visibly dead).
          } else {
            hud.pushKillFeed('BAILOUT', 'blue', `YOU (${spec.nameRu})`, 'blue');
          }
        }
        if (
          !crashExploded &&
          !ejection.active &&
          (player.flight.isOnGround || player.flight.pos.y <= queryGroundHeight(player.flight.pos.x, player.flight.pos.z) + 2.2)
        ) {
          crashExploded = true;
          vfx.spawnExplosion(player.flight.pos, 1.45);
          sound.playWingRip();
        }
      }

      if (ejection.active) {
        ejection.update(realDt, getVisualTerrainHeight);
        if (ejection.isFinished() && aiFleet.matchWinner === null) {
          respawnPlayer(false);
          hud.showToast(`Safe Landing · ${spec.nameRu} on Runway`, 2.2);
        }
      } else if (player.damage.destroyed && bailHoldSec <= 0) {
        // Keep the death camera above the terrain while the wreck tumbles.
        const camGroundY = queryGroundHeight(sceneMgr.camera.position.x, sceneMgr.camera.position.z);
        if (sceneMgr.camera.position.y < camGroundY + 2.2) {
          sceneMgr.camera.position.y = camGroundY + 2.2;
        }
        respawnDelayTimer += frameDt;
        if (respawnDelayTimer > 3.2 && aiFleet.matchWinner === null) {
          respawnPlayer(false);
        }
      }

      const interpAlpha = clamp(physAccum / fixedDt, 0, 1);
      player.setCockpitView(cameraRig.mode === 'hood' && !ejection.active);
      player.updateMuzzleFlashes(frameDt);
      player.syncVisuals(interpAlpha, frameDt);
      aiFleet.step({
        dt: frameDt,
        player,
        cameraPos: sceneMgr.camera.position,
        terrainQuery: queryTerrainForPhysics,
        colliders,
        debris,
        ballistics,
        onSmoke: (pos) => vfx.spawnEngineSmoke(pos),
        onFuelLeak: (pos, vel) => vfx.spawnFuelLeakTrail(pos, vel),
        onShotAudio: (se, distM) => sound.playWeaponShot(se.weapon, se.pan, false, distM),
        onAircraftDown: (victimTeam, _attackerId, name, victimId) => {
          if (victimId && killedByPlayerIds.delete(victimId)) return;
          const killerName = victimTeam === 'red' ? 'Allied Wing' : 'Enemy Flight';
          const killerTeam: 'blue' | 'red' = victimTeam === 'red' ? 'blue' : 'red';
          hud.pushKillFeed(killerName, killerTeam, name, victimTeam);
        },
        onCrashExplosion: (pos) => {
          vfx.spawnExplosion(pos, 1.35);
        },
      });

      // --- Ground war: AA fire, flak bursts, falling ordnance ---------------
      const airSamples = [
        {
          id: player.id,
          team: 'blue' as const,
          pos: player.flight.pos,
          vel: player.flight.vel,
          speedKmh: player.flight.iasKmh,
        },
        ...aiFleet.flying
          .filter((s) => s.respawnTimer <= 0 && !s.entity.damage.destroyed)
          .map((s) => ({
            id: s.entity.id,
            team: s.team,
            pos: s.entity.flight.pos,
            vel: s.entity.flight.vel,
            speedKmh: s.entity.flight.iasKmh,
          })),
      ];
      const groundRes = groundBattle.step(frameDt, airSamples);
      for (const burst of groundRes.bursts) {
        vfx.spawnPuff(burst.pos, { x: 0, y: 1.5, z: 0 }, 0x35342f, 4, 24, 1.6);
        if (Math.random() < 0.4) vfx.spawnImpactSparks(burst.pos);
      }
      for (const hit of groundRes.hits) {
        if (hit.targetId === 'player') {
          applyGroundHitToPlayer(hit.damage, hit.pos);
          continue;
        }
        const slot = aiFleet.flying.find((s) => s.entity.id === hit.targetId);
        if (!slot) continue;
        const evs = applyPartDamage(
          slot.entity.id,
          slot.entity.spec,
          slot.entity.damage,
          'fuselage',
          hit.damage * 0.6,
          slot.entity.flight.pos,
          slot.entity.flight.quat,
          slot.entity.flight.vel,
          'ballistic',
        );
        slot.entity.handleDamageEvents(evs, debris);
        aiFleet.notifyHit(slot.entity.id);
      }

      for (const impact of bombSystem.step(frameDt, getVisualTerrainHeight)) {
        resolveBombImpact(impact);
      }

      // Bombsight: predict where the next released bomb lands, but only when
      // the aircraft is low enough for the sight to be readable.
      bombSolution = null;
      if (weapon === 'bombs' && !player.damage.destroyed) {
        const next = player.peekNextBomb();
        const agl = player.flight.pos.y - getVisualTerrainHeight(player.flight.pos.x, player.flight.pos.z);
        const bombSpec = next ? getBombSpec(next.bombId) : undefined;
        if (next && bombSpec && agl > 6 && agl < 1600) {
          const station = v3Add(player.flight.pos, qRotateVec(player.flight.quat, next.localPos));
          bombSolution = predictBombImpact(
            bombSpec,
            { x: station.x, y: station.y - 0.1, z: station.z },
            player.flight.vel,
            getVisualTerrainHeight,
          );
        }
      }

      const teamCounts = aiFleet.getTeamCounts(player);
      if (teamCounts.matchWinner !== null) {
        mode = 'paused';
        input.setFlightActive(false);
        menus.showMatchResult({
          winner: teamCounts.matchWinner,
          blueScore: teamCounts.blueScore,
          redScore: teamCounts.redScore,
          playerKills,
          playerDeaths,
          playerBalloons,
        });
      }

      // Highlight blue/red outline & LOD1/LOD0 switch strictly within 1000 m, plus flyby audio cue
      for (const slot of aiFleet.flying) {
        if (slot.respawnTimer > 0) continue;
        const d = v3Len({
          x: slot.entity.flight.pos.x - player.flight.pos.x,
          y: slot.entity.flight.pos.y - player.flight.pos.y,
          z: slot.entity.flight.pos.z - player.flight.pos.z,
        });
        slot.entity.updateLodAndCulling(d, !slot.entity.damage.destroyed && d <= 1000, settings.quality);
        if (d < 130) {
          sound.playFlyby(d);
        }
      }
      for (const p of aiFleet.parked) {
        const d = v3Len({
          x: p.flight.pos.x - player.flight.pos.x,
          y: p.flight.pos.y - player.flight.pos.y,
          z: p.flight.pos.z - player.flight.pos.z,
        });
        p.updateLodAndCulling(d, !p.damage.destroyed && d <= 1000, settings.quality);
      }

      if (ejection.active) {
        ejection.updateCamera(sceneMgr.camera, frameDt);
      } else {
        cameraRig.updateFlight(
          sceneMgr.camera,
          player.flight,
          instructor.aimDir,
          instructor.aimUp,
          actions.freeLook,
          actions.freeLookYawDelta,
          actions.freeLookPitchDelta,
          actions.zooming,
          interpAlpha,
          frameDt,
          queryGroundHeight,
        );
        applyVisualQaCameraOverride();
      }

      sound.updateFlightAudio(
        player.flight.rpm,
        player.flight.iasKmh,
        !player.damage.engineDead && !player.damage.parts.propeller.detached && !ejection.active,
        true,
      );

      hud.update(
        frameDt,
        player,
        instructor.aimDir,
        sceneMgr.camera,
        aiFleet.getAllTargetable(),
        actions.freeLook,
        actions.zooming,
        smoothedFps,
        settings.showFps,
        interpAlpha,
        teamCounts,
        cameraRig.mode === 'hood' && !ejection.active,
        ejection.active,
        {
          weapon,
          gunGroups: (() => {
            const groups = new Map<string, number>();
            for (const gun of player.guns) {
              if (player.damage.parts[gun.attachedTo].detached) continue;
              groups.set(gun.weapon.name, (groups.get(gun.weapon.name) ?? 0) + gun.ammo);
            }
            return [...groups].map(([name, ammo]) => ({ name, ammo }));
          })(),
          bombsRemaining: player.bombsRemaining,
          bombName: (() => {
            const next = player.peekNextBomb();
            return next ? getBombSpec(next.bombId)?.name ?? '' : '';
          })(),
          bombSolution,
          groundMarkers: groundBattle.getMarkers(player.flight.pos, player.team),
        },
      );
      const gearBothRipped = player.damage.parts.gear_l.detached && player.damage.parts.gear_r.detached;
      mobileControls.sync(input.isTouchDevice(), input.throttle, gearDown && !gearBothRipped, flapsStage);
    }

    // Always animate living world, weather, debris, clouds, water, shafts & shadows
    weather.update(frameDt, sceneMgr.camera.position);
    debris.update(frameDt, getVisualTerrainHeight, (x, z) => vfx.spawnWaterSplash(x, z), colliders);
    vfx.update(frameDt, ballistics.projectiles);
    planePosTmp.set(player.flight.pos.x, player.flight.pos.y, player.flight.pos.z);
    sky.update(
      frameDt,
      sceneMgr.camera.position,
      sceneMgr.sunLight,
      sceneMgr.hemiLight,
      sceneMgr.scene,
      weather.state,
      planePosTmp,
    );
    updateGlobalLightingUniforms(
      sky.currentTheme,
      weather.state.overcast,
      weather.state.rainIntensity,
      sceneMgr.scene.fog instanceof THREE.FogExp2 ? sceneMgr.scene.fog.color : undefined,
      sceneMgr.scene.fog instanceof THREE.FogExp2 ? sceneMgr.scene.fog.density : undefined,
    );
    if (cloudMistEl) {
      const imm = overviewCam ? 0 : sky.cloudImmersion;
      cloudMistEl.style.opacity = imm > 0.01 ? String(Math.min(0.96, imm)) : '0';
      cloudMistEl.classList.toggle('night', sky.currentTheme.nightFactor > 0.55);
      if (imm > 0.01) {
        const driftX = (Math.sin(elapsedTime * 1.4) * 14).toFixed(1);
        const driftY = (Math.cos(elapsedTime * 1.1) * 10).toFixed(1);
        cloudMistEl.style.backgroundPosition = `${driftX}px ${driftY}px`;
      }
    }
    water.update(frameDt, sky.currentTheme, sky.currentTheme.nightFactor, weather.state, sceneMgr.scene.fog instanceof THREE.FogExp2 ? sceneMgr.scene.fog : null);
    airfieldRt.update(frameDt, sky.currentTheme.nightFactor);
    townRt.update(frameDt, sky.currentTheme.nightFactor);
    livingPropsRt.update(frameDt, sky.currentTheme.nightFactor);
    volumetric.update(frameDt, sceneMgr.camera, sky.currentTheme, weather.state.overcast);
    shadowTargetTmp.set(overviewCam ? overviewCam.x : player.flight.pos.x, 0, overviewCam ? overviewCam.z : player.flight.pos.z);
    sceneMgr.updateShadowCenter(shadowTargetTmp, frameDt);
    sceneMgr.updateAtmospherePostFx(sky.currentTheme, weather.state.overcast, weather.state.lightningFlash);
    if (overviewCam) {
      sceneMgr.camera.position.set(overviewCam.x, overviewCam.y, overviewCam.z);
      sceneMgr.camera.up.set(0, 0, -1);
      sceneMgr.camera.lookAt(overviewCam.x, 0, overviewCam.z);
      sceneMgr.camera.updateMatrixWorld();
      const prevFog = sceneMgr.scene.fog;
      const prevFar = sceneMgr.camera.far;
      // The low-quality preset uses a 10.5 km far plane for flight performance.
      // A top-down survey camera can be 27 km above the island, so that plane
      // clips the entire terrain and makes the map appear black. Expand it only
      // for this one overview render and restore the gameplay value immediately.
      sceneMgr.camera.far = Math.max(prevFar, 60000);
      sceneMgr.camera.updateProjectionMatrix();
      if (overviewCam.noFog) sceneMgr.scene.fog = null;
      sceneMgr.render(water);
      if (overviewCam.noFog) sceneMgr.scene.fog = prevFog;
      sceneMgr.camera.far = prevFar;
      sceneMgr.camera.updateProjectionMatrix();
    } else {
      sceneMgr.render(water);
    }
  };

  requestAnimationFrame(tick);
}

void bootstrap();
