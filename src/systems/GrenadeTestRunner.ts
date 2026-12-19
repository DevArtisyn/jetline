import Phaser from 'phaser';
import { avatarsConfig } from '../data/avatars';
import { gameConfig } from '../data/config';
import { Actor } from '../entities/Actor';
import { DamageSystem } from './DamageSystem';
import { createGameEventBus } from './GameEvents';
import { GrenadeAimController } from './GrenadeAimState';
import {
  computeGrenadeLaunch,
  doesExplosionHurtActor,
  simulateGrenade
} from './GrenadePhysics';
import { WeaponSystem } from './WeaponSystem';
import { ChecklistItemResult } from './WeaponTestRunner';

/** Deterministic PRNG for repeatable 10-throw comparison tests. */
function makeSeededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (1664525 * s + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

/**
 * Runs automated verification tests (a)-(h) for grenade aiming, preview/real
 * landing parity, bounce parity, scope/cancel rules, zoom/edge support,
 * and self-damage detection. Logs "GRENADE TESTS PASSED" or failures.
 */
export function runGrenadeTests(
  scene: Phaser.Scene,
  groundLayer: Phaser.Tilemaps.TilemapLayer,
  onewayLayer: Phaser.Tilemaps.TilemapLayer | null,
  worldWidthPx: number
): ChecklistItemResult[] {
  const results: ChecklistItemResult[] = [];
  const gCfg = gameConfig.combat.grenade;
  const events = createGameEventBus();
  const damageSystem = new DamageSystem(events);
  const weaponSystem = new WeaponSystem(
    scene,
    groundLayer,
    damageSystem,
    events,
    false,
    onewayLayer,
    worldWidthPx
  );

  const thrower = new Actor(
    scene,
    avatarsConfig.palettes[0],
    272,
    640,
    'grenade_test_thrower',
    'player',
    undefined,
    { starterPrimary: 'longshot' }
  );
  thrower.setGroundLayer(groundLayer);

  try {
    // a & b. 10 random throws: preview vs real landing within 6 px & exact bounce count
    const rand = makeSeededRng(42069);
    const totalSteps = Math.round(gCfg.fuseSeconds / gCfg.fixedStep);
    let maxLandingErrorPx = 0;
    let bounceMismatches = 0;
    let completedThrows = 0;

    for (let i = 0; i < 10; i++) {
      thrower.grenades = gameConfig.player.maxGrenades;
      thrower.grenadeCooldown = 0;

      const originX = 200 + rand() * Math.max(200, worldWidthPx - 400);
      const originY = 220 + rand() * 340;
      const aimAngle = -1.2 + rand() * 1.5; // -69 deg to +17 deg
      const holdTime = rand() * (gCfg.chargeTime * 1.2);
      const charge = Math.min(1, holdTime / Math.max(0.01, gCfg.chargeTime));
      const speed = Phaser.Math.Linear(gCfg.minSpeed, gCfg.maxSpeed, charge);
      const vx = Math.cos(aimAngle) * speed;
      const vy = Math.sin(aimAngle) * speed;

      const preview = simulateGrenade(
        { x: originX, y: originY },
        { vx, vy },
        totalSteps,
        groundLayer,
        onewayLayer,
        worldWidthPx
      );

      weaponSystem.lastGrenadeResult = null;
      const launched = weaponSystem.throwGrenadeWithVelocity(
        thrower,
        originX,
        originY,
        vx,
        vy
      );

      if (launched) {
        // Step frame-by-frame until the grenade detonates and records lastGrenadeResult
        let simElapsed = 0;
        let guard = 0;
        while (
          !weaponSystem.lastGrenadeResult &&
          simElapsed < 3.0 &&
          guard < 300
        ) {
          const stepDt = 1 / 60;
          weaponSystem.updateProjectiles([], stepDt);
          simElapsed += stepDt;
          guard += 1;
        }
      }

      const real = weaponSystem.lastGrenadeResult as {
        endX: number;
        endY: number;
        bounceCount: number;
        trail: Array<{ x: number; y: number }>;
      } | null;
      if (real) {
        completedThrows += 1;
        const diff = Math.hypot(real.endX - preview.endX, real.endY - preview.endY);
        if (diff > maxLandingErrorPx) {
          maxLandingErrorPx = diff;
        }
        if (real.bounceCount !== preview.bounceCount) {
          bounceMismatches += 1;
        }
      }
    }

    const landingOk = completedThrows === 10 && maxLandingErrorPx <= 6;
    results.push({
      name: 'a. 10 random throws land within 6 px of preview',
      passed: landingOk,
      detail: `throws=${completedThrows}/10, maxError=${maxLandingErrorPx.toFixed(3)} px`
    });

    const bounceOk = completedThrows === 10 && bounceMismatches === 0;
    results.push({
      name: 'b. Preview and real throw share identical bounce count',
      passed: bounceOk,
      detail: `mismatches=${bounceMismatches}/10`
    });

    // c. RMB on scoped weapon (Longshot) does NOT start grenade aim; G DOES
    const ctrlC = new GrenadeAimController();
    const rmbOnScope = ctrlC.step(
      {
        rmbDown: true,
        rmbJustPressed: true,
        gDown: false,
        gJustPressed: false,
        cancelPressed: false,
        swapPressed: false,
        alive: true,
        grenades: 3,
        grenadeCooldown: 0,
        weaponHasScope: true
      },
      1 / 60
    );
    const gOnScope = ctrlC.step(
      {
        rmbDown: false,
        rmbJustPressed: false,
        gDown: true,
        gJustPressed: true,
        cancelPressed: false,
        swapPressed: false,
        alive: true,
        grenades: 3,
        grenadeCooldown: 0,
        weaponHasScope: true
      },
      1 / 60
    );
    const testCOk = !rmbOnScope.aiming && gOnScope.aiming;
    results.push({
      name: 'c. RMB ignored on scoped gun; G starts grenade aim',
      passed: testCOk,
      detail: `rmbAiming=${rmbOnScope.aiming}, gAiming=${gOnScope.aiming}`
    });

    // d. RMB on scopeless weapon starts grenade aim; releasing throws
    const ctrlD = new GrenadeAimController();
    const rmbStart = ctrlD.step(
      {
        rmbDown: true,
        rmbJustPressed: true,
        gDown: false,
        gJustPressed: false,
        cancelPressed: false,
        swapPressed: false,
        alive: true,
        grenades: 3,
        grenadeCooldown: 0,
        weaponHasScope: false
      },
      0.25
    );
    const rmbRelease = ctrlD.step(
      {
        rmbDown: false,
        rmbJustPressed: false,
        gDown: false,
        gJustPressed: false,
        cancelPressed: false,
        swapPressed: false,
        alive: true,
        grenades: 3,
        grenadeCooldown: 0,
        weaponHasScope: false
      },
      1 / 60
    );
    const testDOk =
      rmbStart.aiming && !rmbStart.shouldThrow && rmbRelease.shouldThrow;
    results.push({
      name: 'd. RMB on scopeless gun aims and throws on release',
      passed: testDOk,
      detail: `started=${rmbStart.aiming}, threw=${rmbRelease.shouldThrow}`
    });

    // e. Cancelling with Esc or R throws nothing and preserves grenade count
    thrower.grenades = 2;
    const ctrlE = new GrenadeAimController();
    ctrlE.step(
      {
        rmbDown: false,
        rmbJustPressed: false,
        gDown: true,
        gJustPressed: true,
        cancelPressed: false,
        swapPressed: false,
        alive: true,
        grenades: thrower.grenades,
        grenadeCooldown: 0,
        weaponHasScope: false
      },
      0.2
    );
    const cancelStep = ctrlE.step(
      {
        rmbDown: false,
        rmbJustPressed: false,
        gDown: true,
        gJustPressed: false,
        cancelPressed: true,
        swapPressed: false,
        alive: true,
        grenades: thrower.grenades,
        grenadeCooldown: 0,
        weaponHasScope: false
      },
      1 / 60
    );
    const releaseAfterCancel = ctrlE.step(
      {
        rmbDown: false,
        rmbJustPressed: false,
        gDown: false,
        gJustPressed: false,
        cancelPressed: false,
        swapPressed: false,
        alive: true,
        grenades: thrower.grenades,
        grenadeCooldown: 0,
        weaponHasScope: false
      },
      1 / 60
    );
    const testEOk =
      cancelStep.cancelled &&
      !cancelStep.shouldThrow &&
      !releaseAfterCancel.shouldThrow &&
      thrower.grenades === 2;
    results.push({
      name: 'e. Esc/R cancel throws nothing and keeps grenade count',
      passed: testEOk,
      detail: `cancelled=${cancelStep.cancelled}, threwAfter=${releaseAfterCancel.shouldThrow}, grenades=${thrower.grenades}`
    });

    // f. Cursor distance does not change power; hold time increases speed linearly
    thrower.body.reset(272, 640);
    thrower.body.setVelocity(0, 0);
    const nearCursorAngle = Math.atan2(-20, 40);
    const farCursorAngle = Math.atan2(-200, 400); // same direction, 10x cursor distance
    const launchNear = computeGrenadeLaunch(thrower, nearCursorAngle, 0.4);
    const launchFar = computeGrenadeLaunch(thrower, farCursorAngle, 0.4);
    const launchZero = computeGrenadeLaunch(thrower, nearCursorAngle, 0);
    const launchMax = computeGrenadeLaunch(
      thrower,
      nearCursorAngle,
      gCfg.chargeTime
    );
    const testFOk =
      Math.abs(launchNear.throwSpeed - launchFar.throwSpeed) < 1e-4 &&
      Math.abs(launchZero.throwSpeed - gCfg.minSpeed) < 1e-4 &&
      Math.abs(launchMax.throwSpeed - gCfg.maxSpeed) < 1e-4 &&
      launchZero.throwSpeed < launchNear.throwSpeed &&
      launchNear.throwSpeed < launchMax.throwSpeed;
    results.push({
      name: 'f. Cursor distance ignores power; hold time scales min->max',
      passed: testFOk,
      detail: `near=${launchNear.throwSpeed.toFixed(1)}, far=${launchFar.throwSpeed.toFixed(1)}, zero=${launchZero.throwSpeed}, max=${launchMax.throwSpeed}`
    });

    // g. Preview works while zoomed and at map edges without error/NaN
    const cam = scene.cameras.main;
    const prevZoom = cam.zoom;
    cam.setZoom(gameConfig.camera.zoom / 1.6);
    const leftEdgeSim = simulateGrenade(
      { x: 10, y: 200 },
      { vx: -400, vy: -100 },
      totalSteps,
      groundLayer,
      onewayLayer,
      worldWidthPx
    );
    const rightEdgeSim = simulateGrenade(
      { x: worldWidthPx - 10, y: 200 },
      { vx: 400, vy: -100 },
      totalSteps,
      groundLayer,
      onewayLayer,
      worldWidthPx
    );
    cam.setZoom(prevZoom);
    const testGOk =
      Number.isFinite(leftEdgeSim.endX) &&
      Number.isFinite(rightEdgeSim.endX) &&
      leftEdgeSim.endX >= gCfg.radius &&
      rightEdgeSim.endX <= worldWidthPx - gCfg.radius &&
      leftEdgeSim.points.length <= gCfg.maxPoints &&
      rightEdgeSim.points.length <= gCfg.maxPoints;
    results.push({
      name: 'g. Preview works zoomed and clamped within map edges',
      passed: testGOk,
      detail: `leftEndX=${leftEdgeSim.endX.toFixed(1)}, rightEndX=${rightEdgeSim.endX.toFixed(1)}`
    });

    // h. Red self-damage warning triggers when landing circle covers thrower
    const safeDanger = doesExplosionHurtActor(
      thrower.rect.x + gCfg.splashRadius + 80,
      thrower.rect.y,
      thrower
    );
    const dangerAtFeet = doesExplosionHurtActor(
      thrower.rect.x + 12,
      thrower.rect.y,
      thrower
    );
    const testHOk = !safeDanger && dangerAtFeet;
    results.push({
      name: 'h. Self-damage warning true only inside splashRadius',
      passed: testHOk,
      detail: `farDanger=${safeDanger}, nearDanger=${dangerAtFeet}`
    });
  } finally {
    events.removeAllListeners();
    weaponSystem.destroy();
    thrower.destroy();
  }

  console.group('[TestChecklist] Grenade Aiming & Trajectory Preview');
  const failures: ChecklistItemResult[] = [];
  for (const r of results) {
    console.log(`${r.passed ? 'PASS' : 'FAIL'}: ${r.name} — ${r.detail}`);
    if (!r.passed) {
      failures.push(r);
    }
  }
  if (failures.length === 0) {
    console.log('GRENADE TESTS PASSED');
  } else {
    console.error(
      `GRENADE TESTS FAILED (${failures.length}):`,
      failures.map((f) => `${f.name}: ${f.detail}`)
    );
  }
  console.groupEnd();

  return results;
}
