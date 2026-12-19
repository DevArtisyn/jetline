import Phaser from 'phaser';
import { gameConfig } from '../data/config';
import {
  BotDifficultyProfile,
  difficultyConfig,
  DifficultyId,
  getDifficultyProfile
} from '../data/difficulty';
import { getFirearmDefinition } from '../data/weapons';
import { Actor } from '../entities/Actor';
import { WeaponFiredEvent } from '../systems/GameEvents';
import {
  computeGrenadeLaunch,
  doesExplosionHurtActor,
  simulateGrenade
} from '../systems/GrenadePhysics';
import { createEmptyInputState, InputState } from '../systems/InputState';
import { ActivePickupInfo } from '../systems/PickupSystem';
import { WeaponSystem } from '../systems/WeaponSystem';

export interface HeardAlert {
  x: number;
  y: number;
  remainingSec: number;
  sourceId: string;
}

/**
 * AI bot controller scaled by difficulty.json profiles (Easy default, Normal, Hard).
 * Uses identical weapon spread, range, and recoil rules as the player; differs only
 * in reaction delay, turning speed, drifting aim error, target leading, burst pacing,
 * hearing radius, panic delay on hit, and engagement distance gating.
 */
export class BotController {
  profile: BotDifficultyProfile;
  private strafeDir: number;
  private strafeTimer: number;

  private currentAimAngle = 0;
  private aimInitialized = false;
  private errorOffsetDeg = 0;
  private targetErrorDeg = 0;
  private errorSwitchTimer = 0;

  private sawTarget = false;
  private reactionTimer = 0;
  private panicTimer = 0;
  private burstPauseTimer = 0;
  private burstShotsFired = 0;
  private isFiringBurst = false;
  private jetFuelExhausted = false;
  private hoverPhase: number;
  heardAlert: HeardAlert | null = null;

  constructor(
    private readonly seedOffset: number,
    difficultyId: DifficultyId = difficultyConfig.defaultDifficulty
  ) {
    this.profile = getDifficultyProfile(difficultyId);
    const aiCfg = gameConfig.ai;
    this.strafeDir = seedOffset % 2 === 0 ? 1 : -1;
    this.strafeTimer = Phaser.Math.FloatBetween(
      aiCfg.strafeSwapMin,
      aiCfg.strafeSwapMax
    );
    this.hoverPhase = seedOffset * 1.7;
    this.pickNewErrorTarget();
  }

  setDifficulty(difficultyId: DifficultyId): void {
    this.profile = getDifficultyProfile(difficultyId);
  }

  /** Applies 400 ms panic delay and halves aim turn speed when the bot is hit. */
  onDamaged(): void {
    this.panicTimer = difficultyConfig.panicDelayMs / 1000;
    this.isFiringBurst = false;
  }

  /** Records a fired shot toward the current burst limit. */
  notifyShotFired(): void {
    if (!this.isFiringBurst) {
      return;
    }
    this.burstShotsFired += 1;
    if (this.burstShotsFired >= this.profile.fireBurstMaxShots) {
      this.isFiringBurst = false;
      this.burstShotsFired = 0;
      this.burstPauseTimer = this.profile.pauseBetweenBurstsMs / 1000;
    }
  }

  /** Evaluates a weapon-fired sound event against the difficulty hearingRadiusPx (ignores silenced Hush). */
  onWeaponFired(self: Actor, event: WeaponFiredEvent): boolean {
    if (!self.isAlive() || event.actor.id === self.id || event.silenced) {
      return false;
    }
    const dist = Math.hypot(event.x - self.rect.x, event.y - self.rect.y);
    if (dist <= this.profile.hearingRadiusPx) {
      this.heardAlert = {
        x: event.x,
        y: event.y,
        remainingSec: gameConfig.ai.hearingMemorySeconds,
        sourceId: event.actor.id
      };
      return true;
    }
    return false;
  }

  /** Computes the bot's InputState for the current frame without snapping aim. */
  think(
    self: Actor,
    hostiles: readonly Actor[],
    activePickups: readonly ActivePickupInfo[],
    weaponSystem: WeaponSystem,
    killY: number,
    dt: number,
    groundLayer?: Phaser.Tilemaps.TilemapLayer,
    onewayLayer?: Phaser.Tilemaps.TilemapLayer | null,
    worldWidthPx?: number
  ): InputState {
    const input = createEmptyInputState();
    if (!self.isAlive()) {
      this.heardAlert = null;
      this.sawTarget = false;
      this.isFiringBurst = false;
      this.panicTimer = 0;
      this.aimInitialized = false;
      return input;
    }

    self.accuracyMultiplier = this.profile.accuracyMultiplier;

    const aiCfg = gameConfig.ai;
    this.hoverPhase += dt * 3.1;

    if (this.panicTimer > 0) {
      this.panicTimer = Math.max(0, this.panicTimer - dt);
    }

    if (this.heardAlert) {
      this.heardAlert.remainingSec -= dt;
      if (this.heardAlert.remainingSec <= 0) {
        this.heardAlert = null;
      }
    }

    if (self.fuel <= aiCfg.minFuelToFly) {
      this.jetFuelExhausted = true;
    } else if (self.fuel >= aiCfg.resumeFuelThreshold) {
      this.jetFuelExhausted = false;
    }

    this.strafeTimer -= dt;
    if (
      this.strafeTimer <= 0 ||
      self.body.blocked.left ||
      self.body.blocked.right
    ) {
      if (self.body.blocked.left) {
        this.strafeDir = 1;
      } else if (self.body.blocked.right) {
        this.strafeDir = -1;
      } else {
        this.strafeDir = -this.strafeDir;
      }
      this.strafeTimer = Phaser.Math.FloatBetween(
        aiCfg.strafeSwapMin,
        aiCfg.strafeSwapMax
      );
    }

    // Pick nearest living hostile target
    let target: Actor | null = null;
    let targetDist = Infinity;
    for (const candidate of hostiles) {
      if (candidate.id === self.id || !candidate.isAlive()) {
        continue;
      }
      const d = Math.hypot(
        candidate.rect.x - self.rect.x,
        candidate.rect.y - self.rect.y
      );
      if (d < targetDist) {
        targetDist = d;
        target = candidate;
      }
    }

    const selfShoulder = self.getShoulderWorldPosition();
    const hasLOS =
      target !== null &&
      targetDist <= this.profile.visionRangePx &&
      weaponSystem.hasLineOfSight(
        selfShoulder.x,
        selfShoulder.y,
        target.rect.x,
        target.rect.y
      );

    // Reaction delay when first spotting a target
    if (hasLOS) {
      if (!this.sawTarget) {
        this.sawTarget = true;
        this.reactionTimer = this.profile.reactionDelayMs / 1000;
        this.isFiringBurst = false;
      } else if (this.reactionTimer > 0) {
        this.reactionTimer = Math.max(0, this.reactionTimer - dt);
      }
    } else {
      this.sawTarget = false;
      this.isFiringBurst = false;
      this.burstShotsFired = 0;
    }

    // Choose best weapon slot for current engagement distance
    const desiredSlot = this.chooseBestSlot(self, targetDist);
    if (desiredSlot !== self.activeSlotKind) {
      input.swap = true;
    }

    const activeState = self.getActiveWeaponState();
    const activeDef = getFirearmDefinition(activeState.weaponId);
    const activeTotalAmmo = self.getSlotTotalAmmo(activeState);
    const activeRange =
      aiCfg.preferredRanges[activeState.weaponId] ?? [150, 400];

    // Seek health when low (fleeHealth) or weapon pickup when holding only Plinker / empty ammo
    const lowHealth = self.health <= this.profile.fleeHealth;
    const onlyPlinker =
      !self.primarySlot && self.secondarySlot.weaponId === 'plinker';
    const needsWeaponOrAmmo = onlyPlinker || activeTotalAmmo <= 0;

    let seekPickup: ActivePickupInfo | null = null;
    if (lowHealth) {
      seekPickup = this.findNearestPickup(
        self,
        activePickups,
        this.profile.pickupSeekRadiusPx,
        (p) => p.kind === 'health'
      );
    }
    if (!seekPickup && needsWeaponOrAmmo) {
      seekPickup = this.findNearestPickup(
        self,
        activePickups,
        this.profile.pickupSeekRadiusPx,
        (p) => p.isWeapon
      );
    }

    // Navigation & smooth aiming
    let navX = self.rect.x + this.strafeDir * 120;
    let navY = self.rect.y;

    if (seekPickup) {
      navX = seekPickup.x;
      navY = seekPickup.y;
    } else if (lowHealth && target) {
      const awayDir = Math.sign(self.rect.x - target.rect.x) || this.strafeDir;
      navX = self.rect.x + awayDir * 180;
      navY = self.rect.y - 60;
    } else if (target && hasLOS) {
      const dx = target.rect.x - self.rect.x;
      if (targetDist > activeRange[1]) {
        navX = target.rect.x;
      } else if (targetDist < activeRange[0]) {
        navX = self.rect.x - Math.sign(dx || 1) * 140;
      } else {
        navX = self.rect.x + this.strafeDir * 120;
      }
      navY = target.rect.y;
    } else if (this.heardAlert) {
      navX = this.heardAlert.x;
      navY = this.heardAlert.y;
    }

    // Update drifting aim error
    this.errorSwitchTimer -= dt;
    if (this.errorSwitchTimer <= 0) {
      this.pickNewErrorTarget();
    }
    this.errorOffsetDeg = Phaser.Math.Linear(
      this.errorOffsetDeg,
      this.targetErrorDeg,
      Math.min(1, difficultyConfig.errorDriftSpeed * dt)
    );

    let desiredAngle = this.currentAimAngle;
    if (target && hasLOS) {
      const flightTime = targetDist / Math.max(1, activeDef.speed);
      const leadX =
        target.rect.x +
        target.body.velocity.x * flightTime * this.profile.leadFactor;
      const leadY =
        target.rect.y +
        target.body.velocity.y * flightTime * this.profile.leadFactor;
      desiredAngle =
        Math.atan2(leadY - selfShoulder.y, leadX - selfShoulder.x) +
        Phaser.Math.DegToRad(this.errorOffsetDeg);
    } else if (this.heardAlert) {
      desiredAngle =
        Math.atan2(
          this.heardAlert.y - selfShoulder.y,
          this.heardAlert.x - selfShoulder.x
        ) + Phaser.Math.DegToRad(this.errorOffsetDeg * 0.5);
    } else {
      const dirX = Math.sign(navX - self.rect.x) || this.strafeDir;
      desiredAngle = dirX >= 0 ? 0 : Math.PI;
    }

    if (!this.aimInitialized) {
      this.currentAimAngle = desiredAngle;
      this.aimInitialized = true;
    } else {
      const speedMult =
        this.panicTimer > 0 ? difficultyConfig.panicAimSpeedMultiplier : 1;
      const maxTurnRad =
        Phaser.Math.DegToRad(this.profile.aimTurnSpeedDegPerSec * speedMult) *
        dt;
      this.currentAimAngle = Phaser.Math.Angle.RotateTo(
        this.currentAimAngle,
        desiredAngle,
        maxTurnRad
      );
    }
    input.aimAngle = this.currentAimAngle;

    const moveDx = navX - self.rect.x;
    input.moveX = Math.abs(moveDx) > 12 ? Math.sign(moveDx) : 0;

    const grounded = self.body.blocked.down;
    const wallAhead =
      (input.moveX < 0 && self.body.blocked.left) ||
      (input.moveX > 0 && self.body.blocked.right);
    const emergencyPitSave =
      self.rect.y > killY - 120 && self.body.velocity.y > -40;
    const wantsClimb = navY < self.rect.y - aiCfg.hoverHeightOffset;
    const hoverWave = Math.sin(this.hoverPhase * 0.65 + this.seedOffset) > 0.22;

    if (grounded && (wallAhead || wantsClimb || hoverWave)) {
      input.jump = true;
    }

    if (emergencyPitSave && self.fuel > 0) {
      input.jet = true;
    } else if (!this.jetFuelExhausted && (wantsClimb || wallAhead || hoverWave)) {
      input.jet = true;
    }

    // Cleaver melee when enemy is within 40 px
    if (
      target &&
      targetDist <= aiCfg.meleeTriggerDistance &&
      self.meleeCooldown <= 0 &&
      this.panicTimer <= 0
    ) {
      input.melee = true;
    }

    // Firing gates: LOS, reaction delay, panic delay, maxFireDistanceFactor * range, Boomtube >= 150 px
    const maxAllowedFireDist =
      this.profile.maxFireDistanceFactor * activeDef.range;
    const withinWeaponDist = targetDist <= maxAllowedFireDist;
    const boomtubeBlocked =
      activeState.weaponId === 'boomtube' &&
      targetDist < aiCfg.boomtubeMinSafeDistance;

    const canEngageFire =
      hasLOS &&
      withinWeaponDist &&
      !boomtubeBlocked &&
      this.reactionTimer <= 0 &&
      this.panicTimer <= 0 &&
      activeState.ammo > 0;

    if (
      activeState.ammo <= 0 &&
      !activeState.isReloading &&
      (activeState.infiniteReserve || activeState.reserve > 0)
    ) {
      input.reload = true;
      this.isFiringBurst = false;
    } else if (canEngageFire) {
      if (this.isFiringBurst) {
        input.fire = true;
      } else {
        this.burstPauseTimer -= dt;
        if (this.burstPauseTimer <= 0) {
          this.isFiringBurst = true;
          this.burstShotsFired = 0;
          input.fire = true;

          // Occasional grenade use: sample 5 angles x 3 powers via simulateGrenade
          if (
            target &&
            groundLayer &&
            self.grenades > 0 &&
            self.grenadeCooldown <= 0 &&
            targetDist >= 100 &&
            targetDist <= 480 &&
            Math.random() < this.profile.grenadeUseChance
          ) {
            const bestThrow = this.findBestGrenadeThrow(
              self,
              target,
              groundLayer,
              onewayLayer ?? null,
              worldWidthPx
            );
            if (bestThrow) {
              const errRad = Phaser.Math.DegToRad(
                Phaser.Math.FloatBetween(
                  -this.profile.grenadeErrorDeg,
                  this.profile.grenadeErrorDeg
                )
              );
              input.aimAngle = bestThrow.angle + errRad;
              input.grenade = true;
              input.grenadeHoldTime = bestThrow.holdTime;
            }
          }
        }
      }
    } else {
      this.isFiringBurst = false;
      this.burstShotsFired = 0;
      if (
        !activeState.isReloading &&
        activeState.ammo < Math.max(2, Math.floor(activeDef.mag * 0.25)) &&
        (activeState.infiniteReserve || activeState.reserve > 0)
      ) {
        input.reload = true;
      }
    }

    input.zoom = false;
    return input;
  }

  /** Samples 5 angles x 3 powers via simulateGrenade; picks closest safe landing within 120 px. */
  private findBestGrenadeThrow(
    self: Actor,
    target: Actor,
    groundLayer: Phaser.Tilemaps.TilemapLayer,
    onewayLayer: Phaser.Tilemaps.TilemapLayer | null,
    worldWidthPx?: number
  ): { angle: number; holdTime: number } | null {
    const gCfg = gameConfig.combat.grenade;
    const steps = Math.round(gCfg.maxPreviewTime / gCfg.fixedStep);
    const dirX = target.rect.x >= self.rect.x ? 1 : -1;

    let bestDist = gCfg.botSearchMaxDistFromTarget;
    let bestChoice: { angle: number; holdTime: number } | null = null;

    for (const pitchDeg of gCfg.botSampleAnglesDeg) {
      const pitchRad = Phaser.Math.DegToRad(pitchDeg);
      const worldAngle =
        dirX >= 0 ? pitchRad : Math.PI - pitchRad;

      for (const powerFrac of gCfg.botSamplePowers) {
        const holdTime = powerFrac * gCfg.chargeTime;
        const launch = computeGrenadeLaunch(self, worldAngle, holdTime);
        const sim = simulateGrenade(
          { x: launch.originX, y: launch.originY },
          { vx: launch.vx, vy: launch.vy },
          steps,
          groundLayer,
          onewayLayer,
          worldWidthPx
        );

        if (doesExplosionHurtActor(sim.endX, sim.endY, self, gCfg.splashRadius)) {
          continue;
        }

        const distToTarget = Math.hypot(
          sim.endX - target.rect.x,
          sim.endY - target.rect.y
        );
        if (distToTarget <= bestDist) {
          bestDist = distToTarget;
          bestChoice = { angle: worldAngle, holdTime };
        }
      }
    }

    return bestChoice;
  }

  private pickNewErrorTarget(): void {
    const err = this.profile.aimErrorDeg;
    this.targetErrorDeg = Phaser.Math.FloatBetween(-err, err);
    this.errorSwitchTimer = difficultyConfig.errorSwitchIntervalSec;
  }

  private chooseBestSlot(
    self: Actor,
    dist: number
  ): 'primary' | 'secondary' {
    if (!self.primarySlot) {
      return 'secondary';
    }
    const pHasAmmo = self.getSlotTotalAmmo(self.primarySlot) > 0;
    const sHasAmmo = self.getSlotTotalAmmo(self.secondarySlot) > 0;
    if (!pHasAmmo && sHasAmmo) return 'secondary';
    if (pHasAmmo && !sHasAmmo) return 'primary';

    const scoreRange = (weaponId: string): number => {
      const [minR, maxR] =
        gameConfig.ai.preferredRanges[weaponId] ?? [150, 400];
      if (
        weaponId === 'boomtube' &&
        dist < gameConfig.ai.boomtubeMinSafeDistance
      ) {
        return 9999;
      }
      if (dist >= minR && dist <= maxR) {
        return 0;
      }
      return dist < minR ? minR - dist : dist - maxR;
    };

    const pScore = scoreRange(self.primarySlot.weaponId);
    const sScore = scoreRange(self.secondarySlot.weaponId);
    return pScore <= sScore ? 'primary' : 'secondary';
  }

  private findNearestPickup(
    self: Actor,
    pickups: readonly ActivePickupInfo[],
    maxRange: number,
    predicate: (p: ActivePickupInfo) => boolean
  ): ActivePickupInfo | null {
    let best: ActivePickupInfo | null = null;
    let bestDist = maxRange;
    for (const p of pickups) {
      if (!predicate(p)) continue;
      const d = Math.hypot(p.x - self.rect.x, p.y - self.rect.y);
      if (d < bestDist) {
        bestDist = d;
        best = p;
      }
    }
    return best;
  }
}
