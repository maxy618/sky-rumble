import './styles.css';
import * as THREE from 'three';
import { registerSW } from 'virtual:pwa-register';
import { SoundEngine } from './audio/soundEngine';
import { AIRCRAFT_SPECS, PartId } from './data/aircraft';
import { LIVERIES } from './data/liveries';
import { AircraftEntity, preloadI16Model } from './entities/aircraftEntity';
import { AiFleetManager } from './entities/aiPilot';
import { InputManager } from './input/inputManager';
import {
  GameSettings,
  QualityPreset,
  TimeOfDay,
  loadSettings,
  saveSettings,
} from './input/settings';
import { FlapsStage, stepFlightPhysics } from './physics/aerodynamics';
import { BallisticsSystem } from './physics/ballistics';
import { DamageEvent, applyPartDamage } from './physics/damage';
import { DebrisSystem } from './physics/debris';
import { WarThunderInstructor } from './physics/instructor';
import { qRotateVec, v3Add, v3Len } from './physics/math';
import { CAMERA_LABELS_RU, CameraRig } from './render/cameraRig';
import { SceneManager } from './render/sceneManager';
import { SkyAtmosphere } from './render/skyAtmosphere';
import { VfxSystem } from './render/vfx';
import { StylizedWater } from './render/water';
import { HudView } from './ui/hud';
import { MenusView } from './ui/menus';
import { MobileControls } from './ui/mobileControls';
import { buildAirfield } from './world/airfield';
import { ColliderWorld } from './world/colliderWorld';
import { buildIslandTerrainMesh, getTerrainHeight, queryTerrainForPhysics } from './world/islandTerrain';
import { buildLivingProps } from './world/livingProps';
import { buildTownAndHarbor } from './world/townAndHarbor';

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
  sky.applyTimeOfDay(settings.timeOfDay, sceneMgr.sunLight, sceneMgr.hemiLight, sceneMgr.scene);

  const water = new StylizedWater(sceneMgr.scene);
  const colliders = new ColliderWorld();

  buildIslandTerrainMesh(sceneMgr.scene);
  const airfieldRt = buildAirfield(sceneMgr.scene, colliders);
  const townRt = buildTownAndHarbor(sceneMgr.scene, colliders);

  const vfx = new VfxSystem(sceneMgr.scene);
  const debris = new DebrisSystem(sceneMgr.scene);
  const ballistics = new BallisticsSystem();
  const cameraRig = new CameraRig();

  // Load Blender-crafted I-16 Type 10 model
  const spec = AIRCRAFT_SPECS.i16_type10;
  const i16Template = await preloadI16Model(spec.modelPath);

  const spawnPos = { x: 0, y: 11.45, z: 345 };
  const player = new AircraftEntity(
    'player',
    spec,
    LIVERIES.ussr_classic,
    i16Template,
    spawnPos,
    0,
    0,
    true,
    true,
    false,
  );
  sceneMgr.scene.add(player.root);

  const instructor = new WarThunderInstructor({ x: 0, y: 0.04, z: -1 });
  const aiFleet = new AiFleetManager(sceneMgr.scene, i16Template);

  let mode: 'title' | 'flight' | 'paused' = 'title';
  let flapsStage: FlapsStage = 0;
  let gearDown = true;
  let playerSmokeTimer = 0;
  let runwayRepairTimer = 0;
  let respawnDelayTimer = 0;

  let hud!: HudView;
  const livingPropsRt = buildLivingProps(sceneMgr.scene, colliders, () => {
    hud?.showToast('Воздушный шар сбит!');
    sound.playWingRip();
  });

  const input = new InputManager(canvas, settings, () => sound.unlock());

  // PWA install & update support
  let deferredInstallPrompt: BeforeInstallPromptEvent | null = null;
  let updateSwFn: ((reloadPage?: boolean) => Promise<void>) | undefined;

  const triggerInstallPwa = async () => {
    if (!deferredInstallPrompt) return;
    await deferredInstallPrompt.prompt();
    const res = await deferredInstallPrompt.userChoice;
    if (res.outcome === 'accepted') {
      deferredInstallPrompt = null;
      hud.setInstallAvailable(false);
      menus.setInstallAvailable(false);
    }
  };

  const applySettings = (next: GameSettings) => {
    saveSettings(next);
    input.updateSettings(next);
    sceneMgr.setQuality(next.quality);
    sky.applyTimeOfDay(next.timeOfDay, sceneMgr.sunLight, sceneMgr.hemiLight, sceneMgr.scene);
    sound.setVolumes(next.sfxVolume, next.musicVolume, next.muted);
    hud.setTimeOfDayIcon(next.timeOfDay);
    hud.setMuteState(next.muted);
    document.body.classList.toggle('mobile-active', input.isTouchDevice() && mode === 'flight');
  };

  const respawnPlayer = (airborne = false) => {
    debris.clear();
    if (airborne) {
      player.reset({ x: 0, y: 220, z: 320 }, 0, 82, false);
      gearDown = false;
      flapsStage = 0;
      input.throttle = 0.85;
    } else {
      player.reset(spawnPos, 0, 0, true);
      gearDown = true;
      flapsStage = 0;
      input.throttle = mode === 'flight' ? 0.8 : 0.0;
    }
    instructor.syncToNose(player.flight);
    cameraRig.resetToFlight(player.flight);
    respawnDelayTimer = 0;
  };

  hud = new HudView(hudRoot, {
    onToggleTimeOfDay: () => {
      const order: TimeOfDay[] = ['day', 'sunset', 'dusk'];
      settings.timeOfDay = order[(order.indexOf(settings.timeOfDay) + 1) % order.length];
      applySettings(settings);
      const names: Record<TimeOfDay, string> = { day: 'День', sunset: 'Золотой закат', dusk: 'Вечер' };
      hud.showToast(`Время суток: ${names[settings.timeOfDay]}`);
    },
    onCycleQuality: () => {
      const order: QualityPreset[] = ['low', 'medium', 'high'];
      settings.quality = order[(order.indexOf(settings.quality) + 1) % order.length];
      applySettings(settings);
      const qNames: Record<QualityPreset, string> = { low: 'Низкое', medium: 'Среднее', high: 'Высокое' };
      hud.showToast(`Графика: ${qNames[settings.quality]}`);
    },
    onToggleMute: () => {
      settings.muted = !settings.muted;
      applySettings(settings);
    },
    onOpenSettings: () => {
      mode = 'paused';
      input.releasePointerLock();
      menus.openSettings(true);
    },
    onRespawn: () => {
      respawnPlayer(false);
      hud.showToast('И-16 на ВПП');
    },
    onInstallPwa: triggerInstallPwa,
  });

  const mobileControls = new MobileControls(mobileRoot, input, () => sound.unlock());

  const menus = new MenusView(menuRoot, settings, {
    onStartFlight: () => {
      sound.unlock();
      mode = 'flight';
      input.isFlightActive = true;
      input.throttle = 0.85;
      menus.setTitleVisible(false);
      hud.setVisible(true);
      cameraRig.resetToFlight(player.flight);
      input.requestPointerLockSafe();
      document.body.classList.toggle('mobile-active', input.isTouchDevice());
      hud.showToast('Взлёт разрешён · Колёсико — газ, мышь — курс');
    },
    onResumeFlight: () => {
      mode = 'flight';
      input.isFlightActive = true;
      input.requestPointerLockSafe();
      document.body.classList.toggle('mobile-active', input.isTouchDevice());
    },
    onRespawn: () => {
      respawnPlayer(false);
      mode = 'flight';
      input.isFlightActive = true;
    },
    onSettingsChanged: applySettings,
    onInstallPwa: triggerInstallPwa,
    onApplyPwaUpdate: () => {
      void updateSwFn?.(true);
    },
  });

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e as BeforeInstallPromptEvent;
    hud.setInstallAvailable(true);
    menus.setInstallAvailable(true);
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
      vfx.spawnImpactSparks(ev.worldPos);
      if (ev.wasDetached) {
        sound.playWingRip();
        cameraRig.addShake(isPlayerTarget ? 0.75 : 0.25);
        if (isPlayerTarget) {
          hud.showToast(`Оторвано: ${spec.parts[ev.partId].labelRu}`);
        }
      }
      if (ev.attackerId === 'player') {
        hud.triggerHitMarker();
        sound.playHitConfirm();
      }
    }
  };

  // Clean diagnostic API for automated/live playtesting
  (window as unknown as Record<string, unknown>).__SKY_RUMBLE__ = {
    startFlight: () => {
      (document.getElementById('btn-fly') as HTMLButtonElement | null)?.click();
    },
    setTimeOfDay: (t: TimeOfDay) => {
      settings.timeOfDay = t;
      applySettings(settings);
    },
    setTouchMode: (m: 'auto' | 'on' | 'off') => {
      settings.touchMode = m;
      applySettings(settings);
    },
    spawnAirborne: () => respawnPlayer(true),
    setThrottle: (v: number) => {
      input.throttle = v;
    },
    setAimDir: (x: number, y: number, z: number) => {
      const len = Math.hypot(x, y, z) || 1;
      instructor.aimDir = { x: x / len, y: y / len, z: z / len };
    },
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
    getState: () => ({
      mode,
      pos: { ...player.flight.pos },
      iasKmh: Math.round(player.flight.iasKmh),
      throttle: player.flight.throttle,
      gearDown,
      flapsStage,
      wingLDetached: player.damage.parts.wing_l.detached,
      wingRDetached: player.damage.parts.wing_r.detached,
      destroyed: player.damage.destroyed,
      aiAlive: aiFleet.flying.filter((s) => s.respawnTimer <= 0 && !s.entity.damage.destroyed).length,
      debrisCount: debris.pieces.length,
    }),
  };

  // Fixed-timestep 120 Hz physics accumulator
  let lastTime = performance.now();
  let physAccum = 0;
  const fixedDt = 1 / 120;

  const tick = (now: number) => {
    requestAnimationFrame(tick);
    const frameDt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
    lastTime = now;

    const actions = input.sample(frameDt);

    if (mode === 'flight' && actions.pausePressed) {
      mode = 'paused';
      input.isFlightActive = false;
      input.releasePointerLock();
      menus.openSettings(true);
    } else if (mode === 'paused' && actions.pausePressed) {
      menus.closeSettings();
    }

    if (mode === 'title') {
      // Idling propeller on sunlit apron + background AI flights
      player.flight.rpm = 0.22;
      player.flight.propAngle = (player.flight.propAngle + 18 * frameDt) % (Math.PI * 2);
      player.syncVisuals();

      aiFleet.step(
        frameDt,
        queryTerrainForPhysics,
        debris,
        (pos) => vfx.spawnEngineSmoke(pos),
        () => {},
      );
      cameraRig.updateTitleOrbit(sceneMgr.camera, player.flight, frameDt);
      sound.updateFlightAudio(0.22, 0, true, false);
    } else if (mode === 'flight') {
      if (actions.toggleGearPressed) {
        gearDown = !gearDown;
        sound.playGearOrFlaps();
        hud.showToast(gearDown ? 'Шасси выпущены' : 'Шасси убраны', 1.6);
      }
      if (actions.cycleFlapsPressed) {
        flapsStage = ((flapsStage + 1) % 4) as FlapsStage;
        sound.playGearOrFlaps();
        const fLabels = ['Убраны', 'Бой', 'Взлёт', 'Посадка'];
        hud.showToast(`Закрылки: ${fLabels[flapsStage]}`, 1.6);
      }
      if (actions.cycleCameraPressed) {
        const camMode = cameraRig.cycleMode();
        hud.showToast(`Камера: ${CAMERA_LABELS_RU[camMode]}`, 1.5);
      }
      if (actions.respawnPressed) {
        respawnPlayer(false);
        hud.showToast('И-16 на ВПП');
      }

      if (!actions.freeLook) {
        instructor.rotateAimByDelta(-actions.aimYawDelta, actions.aimPitchDelta);
      }

      // 120 Hz Flight Physics + Ballistics
      physAccum += frameDt;
      const allTargets = [player, ...aiFleet.getAllTargetable()];

      while (physAccum >= fixedDt) {
        physAccum -= fixedDt;

        const instCmd = instructor.update(player.flight, spec, player.damage, {
          roll: actions.roll,
          pitch: actions.pitch,
          yaw: actions.yaw,
        });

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
        );
        player.handleDamageEvents(pEvs, debris);
        processDamageNotifications(pEvs, true);

        // World obstacle collisions (buildings, bridges, lighthouse, balloons)
        const checkOffsets: Array<{ partId: PartId; offset: [number, number, number]; r: number }> = [
          { partId: 'fuselage', offset: [0, 0, -0.3], r: 1.0 },
          { partId: 'wing_l', offset: [-3.4, 0, -0.2], r: 1.1 },
          { partId: 'wing_r', offset: [3.4, 0, -0.2], r: 1.1 },
          { partId: 'tail_v', offset: [0, 0.6, 2.5], r: 0.7 },
        ];
        for (const chk of checkOffsets) {
          if (player.damage.parts[chk.partId].detached) continue;
          const wp = v3Add(
            player.flight.pos,
            qRotateVec(player.flight.quat, { x: chk.offset[0], y: chk.offset[1], z: chk.offset[2] }),
          );
          const colHit = colliders.queryPointCollision(wp, chk.r);
          if (colHit) {
            const colEvs = applyPartDamage(
              'player',
              spec,
              player.damage,
              chk.partId,
              colHit.kind === 'balloon' ? 18 : 260,
              player.flight.pos,
              player.flight.quat,
              player.flight.vel,
              'collision',
            );
            player.handleDamageEvents(colEvs, debris);
            processDamageNotifications(colEvs, true);
          }
        }

        // Fire ShKAS machine guns
        const shotEvents = ballistics.fireGuns(
          'player',
          player.flight,
          player.damage,
          player.guns,
          actions.firing && !player.damage.destroyed,
          fixedDt,
        );
        for (const se of shotEvents) {
          sound.playWeaponShot(se.weapon, se.pan, true);
          vfx.spawnMuzzleFlash(se.worldPos, player.flight.vel);
          cameraRig.addShake(0.035);
        }

        // Step projectiles against AI + parked planes + world
        const bRes = ballistics.step(fixedDt, allTargets, (prev, next) =>
          colliders.querySegmentHit(prev, next, getTerrainHeight),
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
        }
      }

      // Runway dust / water splash for player
      if (player.flight.isOnGround && player.flight.iasKmh > 35 && Math.random() < 0.35) {
        if (getTerrainHeight(player.flight.pos.x, player.flight.pos.z) <= 0.2) {
          vfx.spawnWaterSplash(player.flight.pos.x, player.flight.pos.z);
        } else {
          vfx.spawnRunwayDust({
            x: player.flight.pos.x + (Math.random() - 0.5) * 1.4,
            y: player.flight.pos.y - 0.85,
            z: player.flight.pos.z + 1.0,
          });
        }
      }

      // Damaged engine smoke
      if (player.damage.parts.fuselage.hp < player.damage.parts.fuselage.maxHp * 0.7 || player.damage.engineDead) {
        playerSmokeTimer -= frameDt;
        if (playerSmokeTimer <= 0) {
          playerSmokeTimer = 0.06;
          vfx.spawnEngineSmoke(player.flight.pos);
        }
      }

      // Runway emergency repair & rearm when stopped on runway!
      if (
        player.flight.onRunway &&
        player.flight.iasKmh < 18 &&
        !player.damage.destroyed &&
        (player.damage.parts.wing_l.detached ||
          player.damage.parts.wing_r.detached ||
          player.damage.parts.fuselage.hp < player.damage.parts.fuselage.maxHp)
      ) {
        runwayRepairTimer += frameDt;
        if (runwayRepairTimer > 2.0) {
          player.repairAndReload();
          runwayRepairTimer = 0;
          hud.showToast('Ремонт и перезарядка на ВПП завершены!');
        }
      } else {
        runwayRepairTimer = 0;
      }

      // Auto-respawn shortly after fatal destruction
      if (player.damage.destroyed) {
        respawnDelayTimer += frameDt;
        if (respawnDelayTimer === frameDt) {
          hud.showToast('Самолёт разрушен · Возврат на ВПП…', 2.8);
        }
        if (respawnDelayTimer > 3.2) {
          respawnPlayer(false);
        }
      }

      player.syncVisuals();
      aiFleet.step(
        frameDt,
        queryTerrainForPhysics,
        debris,
        (pos) => vfx.spawnEngineSmoke(pos),
        (nameRu) => hud.showToast(`Сбит противник: ${nameRu}!`, 3.0),
      );

      // Flyby audio cue when passing close to an AI plane
      for (const slot of aiFleet.flying) {
        if (slot.respawnTimer > 0) continue;
        const d = v3Len({
          x: slot.entity.flight.pos.x - player.flight.pos.x,
          y: slot.entity.flight.pos.y - player.flight.pos.y,
          z: slot.entity.flight.pos.z - player.flight.pos.z,
        });
        if (d < 130) {
          sound.playFlyby(d);
        }
      }

      cameraRig.updateFlight(
        sceneMgr.camera,
        player.flight,
        instructor.aimDir,
        actions.freeLook,
        actions.freeLookYawDelta,
        actions.freeLookPitchDelta,
        frameDt,
      );

      sound.updateFlightAudio(
        player.flight.rpm,
        player.flight.iasKmh,
        !player.damage.engineDead && !player.damage.parts.propeller.detached,
        true,
      );

      hud.update(frameDt, player, instructor.aimDir, sceneMgr.camera, aiFleet.getAllTargetable(), actions.freeLook);
      mobileControls.sync(input.isTouchDevice(), input.throttle);
    }

    // Always animate living world, debris, clouds, water, shadows
    debris.update(frameDt, getTerrainHeight, (x, z) => vfx.spawnWaterSplash(x, z));
    vfx.update(frameDt, ballistics.projectiles);
    sky.update(frameDt, sceneMgr.camera.position);
    water.update(frameDt, sky.currentTheme, sky.currentTheme.nightFactor);
    airfieldRt.update(frameDt, sky.currentTheme.nightFactor);
    townRt.update(frameDt, sky.currentTheme.nightFactor);
    livingPropsRt.update(frameDt);
    sceneMgr.updateShadowCenter(new THREE.Vector3(player.flight.pos.x, 0, player.flight.pos.z));
    sceneMgr.render();
  };

  requestAnimationFrame(tick);
}

void bootstrap();
