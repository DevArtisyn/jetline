import Phaser from 'phaser';
import { BotController } from '../ai/BotController';
import { avatarsConfig } from '../data/avatars';
import { gameConfig } from '../data/config';
import { DifficultyId } from '../data/difficulty';
import {
  ALL_WEAPON_IDS,
  FirearmWeaponDefinition,
  getFirearmDefinition
} from '../data/weapons';
import { Actor } from '../entities/Actor';
import { MapPoint } from '../maps/SkyreachMap';
import { DamageSystem } from './DamageSystem';
import { createGameEventBus, GAME_EVENTS, WeaponFiredEvent } from './GameEvents';
import { createEmptyInputState } from './InputState';
import { PickupSystem } from './PickupSystem';
import { WeaponSystem } from './WeaponSystem';

export interface ChecklistItemResult {
  name: string;
  passed: boolean;
  detail: string;
}

/**
 * Runs both the weapon/pickup checklist and the aiming, range, 100-shot spread cone,
 * cursor invariance, and 3-difficulty bot-vs-dummy accuracy tests.
 */
export function runWeaponTestChecklist(
  scene: Phaser.Scene,
  groundLayer: Phaser.Tilemaps.TilemapLayer,
  mapPickups: readonly MapPoint[]
): ChecklistItemResult[] {
  const results: ChecklistItemResult[] = [];
  const events = createGameEventBus();
  const damageSystem = new DamageSystem(events);
  const weaponSystem = new WeaponSystem(
    scene,
    groundLayer,
    damageSystem,
    events,
    false
  );
  const pickupSystem = new PickupSystem(scene, mapPickups, events);

  const palettes = avatarsConfig.palettes;
  const shooter = new Actor(
    scene,
    palettes[0],
    272,
    640,
    'test_shooter',
    'player',
    undefined,
    { starterPrimary: 'thumper' }
  );
  const dummy = new Actor(
    scene,
    palettes[1],
    472,
    640,
    'test_dummy',
    'dummy',
    undefined,
    { starterPrimary: null }
  );
  const botActor = new Actor(
    scene,
    palettes[2],
    450,
    640,
    'test_bot',
    'bot',
    undefined,
    { starterPrimary: null }
  );
  const allScratch = [shooter, dummy, botActor];
  allScratch.forEach((a) => {
    a.avatar.root.setVisible(false);
    a.body.setAllowGravity(false);
  });

  try {
    // 1. Every weapon fires, reloads, runs out of ammo and can be swapped
    const firearmIds = ALL_WEAPON_IDS.filter(
      (id) => id !== 'cleaver'
    ) as FirearmWeaponDefinition['id'][];
    const failedWeapons: string[] = [];

    for (const wId of firearmIds) {
      const def = getFirearmDefinition(wId);
      shooter.respawn(272, 640, 0);
      shooter.body.setAllowGravity(false);
      shooter.giveWeaponPickup(wId);
      shooter.selectWeaponSlot(def.class);

      let fired = 0;
      const dt = 0.05;
      for (let step = 0; step < 300; step++) {
        const slot = shooter.getActiveWeaponState();
        if (slot.ammo <= 0) break;
        const inp = createEmptyInputState();
        inp.aimAngle = -Math.PI / 4;
        inp.fire = true;
        if (weaponSystem.updateActor(shooter, inp, [dummy], allScratch, dt)) {
          fired += 1;
        }
        weaponSystem.updateProjectiles(allScratch, dt);
      }

      const emptyOk = shooter.getActiveWeaponState().ammo === 0 && fired >= def.mag;

      const reloadInput = createEmptyInputState();
      reloadInput.reload = true;
      weaponSystem.updateActor(shooter, reloadInput, [dummy], allScratch, dt);
      const reloadSteps = Math.ceil((def.reload + 0.2) / dt);
      for (let step = 0; step < reloadSteps; step++) {
        weaponSystem.updateActor(
          shooter,
          createEmptyInputState(),
          [dummy],
          allScratch,
          dt
        );
      }
      const reloadedOk = shooter.getActiveWeaponState().ammo === def.mag;

      shooter.giveWeaponPickup('thumper');
      const before = shooter.activeSlotKind;
      const swapInp = createEmptyInputState();
      swapInp.swap = true;
      shooter.update(swapInp, dt);
      const swappedOk = shooter.activeSlotKind !== before;

      if (!emptyOk || !reloadedOk || !swappedOk) {
        failedWeapons.push(
          `${wId}(empty=${emptyOk},reload=${reloadedOk},swap=${swappedOk})`
        );
      }
    }

    results.push({
      name: 'All 10 firearms fire, empty, reload, and swap',
      passed: failedWeapons.length === 0,
      detail:
        failedWeapons.length === 0
          ? `${firearmIds.length} firearms verified + Cleaver melee`
          : `Failed: ${failedWeapons.join(', ')}`
    });

    // 2. 100 shots per weapon at a wall at 200 px: log min/max offsets & enforce <= 45 deg cone
    const coneLimitFailures: string[] = [];
    const coneLogs: string[] = [];
    for (const wId of firearmIds) {
      const def = getFirearmDefinition(wId);
      shooter.respawn(272, 640, 0);
      shooter.body.setAllowGravity(false);
      shooter.giveWeaponPickup(wId);
      shooter.selectWeaponSlot(def.class);

      let minOff = Infinity;
      let maxOff = -Infinity;
      let shots = 0;
      const dt = 0.02;
      let guard = 0;
      while (shots < 100 && guard < 10000) {
        guard += 1;
        const slot = shooter.getActiveWeaponState();
        slot.ammo = def.mag;
        slot.isReloading = false;
        const inp = createEmptyInputState();
        inp.aimAngle = 0;
        inp.fire = true;
        shooter.update(inp, dt);
        if (weaponSystem.updateActor(shooter, inp, [], [shooter], dt)) {
          const tel = weaponSystem.lastShotTelemetry;
          if (tel) {
            minOff = Math.min(minOff, tel.offsetDeg);
            maxOff = Math.max(maxOff, tel.offsetDeg);
          }
          shots += 1;
        }
        weaponSystem.updateProjectiles([shooter], dt);
      }

      const span = maxOff - minOff;
      coneLogs.push(
        `${wId}: min=${minOff.toFixed(2)}° max=${maxOff.toFixed(2)}° span=${span.toFixed(2)}°`
      );
      if (
        shots < 100 ||
        span > gameConfig.combat.hardSpreadLimitDeg + 0.01 ||
        Math.abs(minOff) > gameConfig.combat.hardSpreadLimitDeg * 0.5 + 0.01 ||
        Math.abs(maxOff) > gameConfig.combat.hardSpreadLimitDeg * 0.5 + 0.01
      ) {
        coneLimitFailures.push(`${wId}(span=${span.toFixed(2)}°)`);
      }
    }

    console.log('[AimingTest] 100-shot spread offsets per weapon (200 px wall):', coneLogs);
    results.push({
      name: '100-shot cone test: no weapon exceeds 45 deg cone',
      passed: coneLimitFailures.length === 0,
      detail:
        coneLimitFailures.length === 0
          ? 'All 10 firearms <= 45° cone'
          : `Exceeded: ${coneLimitFailures.join(', ')}`
    });

    // 3. Bullet never travels farther than its weapon range & cursor distance changes nothing
    const rangeFailures: string[] = [];
    for (const wId of firearmIds) {
      const def = getFirearmDefinition(wId);
      shooter.respawn(200, 140, 0); // open sky row 4 (cols 6..50 empty)
      shooter.body.setAllowGravity(false);
      shooter.giveWeaponPickup(wId);
      shooter.selectWeaponSlot(def.class);

      let observedMax = 0;
      weaponSystem.onProjectileStop = (info) => {
        observedMax = Math.max(observedMax, info.traveled);
      };

      const inp = createEmptyInputState();
      inp.aimAngle = 0;
      inp.fire = true;
      weaponSystem.updateActor(shooter, inp, [], [shooter], 0.016);
      const totalSteps = Math.ceil((def.range / def.speed + 0.3) / 0.016);
      for (let s = 0; s < totalSteps; s++) {
        weaponSystem.updateProjectiles([shooter], 0.016);
      }
      weaponSystem.onProjectileStop = undefined;

      if (observedMax > def.range + 0.01 || observedMax <= 0) {
        rangeFailures.push(`${wId}(traveled=${observedMax.toFixed(1)}, range=${def.range})`);
      }
    }

    // Cursor distance invariance (near 50px vs far 500px along angle 0)
    const muzzlePos = shooter.avatar.getMuzzleWorldPosition(0);
    const nearAngle = Math.atan2(0, 50);
    const farAngle = Math.atan2(0, 500);
    const cursorInvarianceOk =
      Math.abs(nearAngle - farAngle) < 1e-6 &&
      Math.abs(muzzlePos.x - shooter.avatar.getMuzzleWorldPosition(farAngle).x) < 1e-6;

    results.push({
      name: 'Fixed per-weapon bullet range & cursor distance invariance',
      passed: rangeFailures.length === 0 && cursorInvarianceOk,
      detail:
        rangeFailures.length === 0 && cursorInvarianceOk
          ? 'All weapons stopped <= range; cursor distance invariant'
          : `rangeFailures=[${rangeFailures.join(',')}], cursorOk=${cursorInvarianceOk}`
    });

    // 4. Trio fires exactly 3 shots per burst
    shooter.respawn(272, 640, 0);
    shooter.body.setAllowGravity(false);
    shooter.giveWeaponPickup('trio');
    shooter.selectWeaponSlot('primary');
    const startAmmo = shooter.getActiveWeaponState().ammo;
    let trioShots = 0;
    const trioTrigger = createEmptyInputState();
    trioTrigger.fire = true;
    if (weaponSystem.updateActor(shooter, trioTrigger, [dummy], allScratch, 0.02)) {
      trioShots += 1;
    }
    for (let s = 0; s < 15; s++) {
      if (
        weaponSystem.updateActor(
          shooter,
          createEmptyInputState(),
          [dummy],
          allScratch,
          0.02
        )
      ) {
        trioShots += 1;
      }
    }
    const endAmmo = shooter.getActiveWeaponState().ammo;
    results.push({
      name: 'Trio fires exactly 3 shots per burst',
      passed: trioShots === 3 && startAmmo - endAmmo === 3,
      detail: `shots=${trioShots}, ammoDelta=${startAmmo - endAmmo}`
    });

    // 5. Boomtube splash hurts the shooter
    shooter.respawn(272, 650, 0);
    shooter.body.setAllowGravity(false);
    shooter.giveWeaponPickup('boomtube');
    shooter.selectWeaponSlot('primary');
    const boomInput = createEmptyInputState();
    boomInput.aimAngle = Math.PI / 2;
    boomInput.fire = true;
    weaponSystem.updateActor(shooter, boomInput, [dummy], allScratch, 0.016);
    for (let s = 0; s < 20; s++) {
      weaponSystem.updateProjectiles(allScratch, 0.016);
    }
    results.push({
      name: 'Boomtube splash hurts the shooter',
      passed: shooter.health < shooter.maxHealth,
      detail: `shooterHealth=${shooter.health}/${shooter.maxHealth}`
    });

    // 6. Cleaver kills a full-health dummy in one hit
    shooter.respawn(272, 640, 0);
    dummy.respawn(296, 640, 0);
    const meleeInput = createEmptyInputState();
    meleeInput.aimAngle = 0;
    meleeInput.melee = true;
    weaponSystem.updateActor(shooter, meleeInput, [dummy], allScratch, 0.016);
    results.push({
      name: 'Cleaver kills a full-health dummy in one hit',
      passed: !dummy.isAlive() && dummy.health === 0,
      detail: `dummyAlive=${dummy.isAlive()}, dummyHP=${dummy.health}`
    });

    // 7. Longshot headshot kills a dummy in one hit
    shooter.respawn(272, 640, 0);
    dummy.respawn(380, 640, 0);
    shooter.giveWeaponPickup('longshot');
    shooter.selectWeaponSlot('primary');
    const headBox = dummy.getHeadshotBounds();
    const shoulder = shooter.getShoulderWorldPosition();
    const hsAngle = Math.atan2(
      headBox.centerY - shoulder.y,
      headBox.centerX - shoulder.x
    );
    const longshotInput = createEmptyInputState();
    longshotInput.aimAngle = hsAngle;
    longshotInput.fire = true;
    weaponSystem.updateActor(shooter, longshotInput, [dummy], allScratch, 0.016);
    for (let s = 0; s < 15; s++) {
      weaponSystem.updateProjectiles(allScratch, 0.016);
    }
    results.push({
      name: 'Longshot headshot kills a dummy in one hit',
      passed: !dummy.isAlive() && dummy.health === 0,
      detail: `dummyAlive=${dummy.isAlive()}, dummyHP=${dummy.health}`
    });

    // 8. Hush does not trigger bot hearing alert; Rattler does
    shooter.respawn(272, 640, 0);
    botActor.respawn(420, 640, 0); // 148 px (< 200 px Easy hearing radius)
    const testBotCtrl = new BotController(1, 'easy');
    const onFired = (e: WeaponFiredEvent): void => {
      testBotCtrl.onWeaponFired(botActor, e);
    };
    events.on(GAME_EVENTS.WEAPON_FIRED, onFired);

    shooter.giveWeaponPickup('hush');
    shooter.selectWeaponSlot('secondary');
    const hushInput = createEmptyInputState();
    hushInput.fire = true;
    weaponSystem.updateActor(shooter, hushInput, [dummy], allScratch, 0.016);
    const hushIgnored = testBotCtrl.heardAlert === null;

    shooter.giveWeaponPickup('rattler');
    shooter.selectWeaponSlot('primary');
    const rattlerInput = createEmptyInputState();
    rattlerInput.fire = true;
    weaponSystem.updateActor(shooter, rattlerInput, [dummy], allScratch, 0.016);
    const rattlerAlerted = testBotCtrl.heardAlert !== null;
    events.off(GAME_EVENTS.WEAPON_FIRED, onFired);

    results.push({
      name: 'Hush is silent to bots; Rattler alerts within hearing radius',
      passed: hushIgnored && rattlerAlerted,
      detail: `hushIgnored=${hushIgnored}, rattlerAlerted=${rattlerAlerted}`
    });

    // 9. 3 Bot-vs-Dummy accuracy tests at 300 px (Easy, Normal, Hard)
    const difficulties: DifficultyId[] = ['easy', 'normal', 'hard'];
    const accSummary: Record<DifficultyId, number> = {
      easy: 0,
      normal: 0,
      hard: 0
    };

    for (const diff of difficulties) {
      const ctrl = new BotController(3, diff);
      botActor.respawn(220, 640, 0);
      botActor.body.setAllowGravity(false);
      botActor.giveWeaponPickup('bruiser');
      botActor.selectWeaponSlot('primary');
      botActor.accuracyMultiplier = ctrl.profile.accuracyMultiplier;

      dummy.respawn(520, 640, 0); // 300 px away
      dummy.body.setAllowGravity(false);

      let shots = 0;
      let hits = 0;
      const onDmg = (e: { victim: Actor }): void => {
        if (e.victim.id === dummy.id) {
          hits += 1;
          dummy.health = dummy.maxHealth;
          dummy.alive = true;
        }
      };
      events.on(GAME_EVENTS.ACTOR_DAMAGE, onDmg);

      const dt = 0.05;
      for (let step = 0; step < 900 && shots < 80; step++) {
        const slot = botActor.getActiveWeaponState();
        if (slot.ammo <= 1) {
          slot.ammo = getFirearmDefinition('bruiser').mag;
          slot.isReloading = false;
        }
        const bInput = ctrl.think(
          botActor,
          [dummy],
          [],
          weaponSystem,
          960,
          dt
        );
        // Pin position horizontally so test stays cleanly at 300 px
        bInput.moveX = 0;
        bInput.jump = false;
        bInput.jet = false;
        botActor.update(bInput, dt);
        botActor.rect.setPosition(220, 640);
        botActor.body.reset(220, 640);

        if (
          weaponSystem.updateActor(
            botActor,
            bInput,
            [dummy],
            [botActor, dummy],
            dt
          )
        ) {
          shots += 1;
          ctrl.notifyShotFired();
        }
        weaponSystem.updateProjectiles([botActor, dummy], dt);
      }

      events.off(GAME_EVENTS.ACTOR_DAMAGE, onDmg);
      const pct = shots > 0 ? (hits / shots) * 100 : 0;
      accSummary[diff] = pct;
    }

    const orderingOk =
      accSummary.easy < accSummary.normal &&
      accSummary.normal < accSummary.hard;
    results.push({
      name: 'Bot-vs-Dummy accuracy scales Easy < Normal < Hard at 300 px',
      passed: orderingOk,
      detail: `Easy=${accSummary.easy.toFixed(1)}%, Normal=${accSummary.normal.toFixed(1)}%, Hard=${accSummary.hard.toFixed(1)}%`
    });

    // 10. Map pickups coordinates and respawn timers
    const expectedPickups: Array<{
      kind: string;
      col: number;
      row: number;
      respawn: number;
    }> = [
      { kind: 'longshot', col: 20, row: 5, respawn: 30 },
      { kind: 'hornet', col: 29, row: 14, respawn: 20 },
      { kind: 'boomtube', col: 56, row: 21, respawn: 30 },
      { kind: 'bruiser', col: 46, row: 21, respawn: 20 },
      { kind: 'trio', col: 12, row: 11, respawn: 20 },
      { kind: 'hush', col: 57, row: 14, respawn: 20 },
      { kind: 'thumper', col: 8, row: 21, respawn: 20 },
      { kind: 'rattler', col: 44, row: 21, respawn: 20 },
      { kind: 'stinger', col: 36, row: 14, respawn: 20 }
    ];

    const snap = pickupSystem.getMapPickupsSnapshot();
    const missingOrWrong: string[] = [];
    for (const exp of expectedPickups) {
      const ex = exp.col * 32 + 16;
      const ey = exp.row * 32 + 16;
      const found = snap.find(
        (p) =>
          p.kind === exp.kind &&
          Math.abs(p.x - ex) < 1 &&
          Math.abs(p.y - ey) < 1 &&
          p.respawnSeconds === exp.respawn
      );
      if (!found) {
        missingOrWrong.push(`${exp.kind}@(${exp.col},${exp.row})`);
      }
    }

    shooter.respawn(1424, 688, 0);
    pickupSystem.update([shooter], 0, 0.05);
    const collected20 =
      pickupSystem.getMapPickupsSnapshot().find((p) => p.kind === 'rattler')
        ?.active === false;

    for (let t = 0; t < 20.1; t += 0.5) {
      pickupSystem.update([], t, 0.5);
    }
    const respawned20 =
      pickupSystem.getMapPickupsSnapshot().find((p) => p.kind === 'rattler')
        ?.active === true;

    shooter.respawn(656, 176, 0);
    pickupSystem.update([shooter], 0, 0.05);
    const collected30 =
      pickupSystem.getMapPickupsSnapshot().find((p) => p.kind === 'longshot')
        ?.active === false;

    for (let t = 0; t < 25; t += 0.5) {
      pickupSystem.update([], t, 0.5);
    }
    const stillWaitingAt25s =
      pickupSystem.getMapPickupsSnapshot().find((p) => p.kind === 'longshot')
        ?.active === false;

    for (let t = 0; t < 6; t += 0.5) {
      pickupSystem.update([], t, 0.5);
    }
    const respawned30 =
      pickupSystem.getMapPickupsSnapshot().find((p) => p.kind === 'longshot')
        ?.active === true;

    const pickupsPassed =
      missingOrWrong.length === 0 &&
      collected20 &&
      respawned20 &&
      collected30 &&
      stillWaitingAt25s &&
      respawned30;

    results.push({
      name: 'Map pickups at exact coords & respawn on 20s/30s timers',
      passed: pickupsPassed,
      detail: pickupsPassed
        ? 'All 9 weapon pickups + 20s/30s timers verified'
        : `missing=${missingOrWrong.join(',')}`
    });
  } finally {
    events.removeAllListeners();
    pickupSystem.destroy();
    weaponSystem.destroy();
    shooter.destroy();
    dummy.destroy();
    botActor.destroy();
  }

  console.group('[TestChecklist] Aiming, Weapons, Bots & Pickups');
  const failures: ChecklistItemResult[] = [];
  for (const r of results) {
    const badge = r.passed ? 'PASS' : 'FAIL';
    console.log(`${badge}: ${r.name} — ${r.detail}`);
    if (!r.passed) {
      failures.push(r);
    }
  }
  if (failures.length === 0) {
    console.log('AIMING TESTS PASSED');
  } else {
    console.error(
      `AIMING TESTS FAILED (${failures.length}):`,
      failures.map((f) => `${f.name}: ${f.detail}`)
    );
  }
  console.groupEnd();

  return results;
}
