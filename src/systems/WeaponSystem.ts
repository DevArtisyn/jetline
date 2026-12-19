import Phaser from 'phaser';
import { gameConfig, parseHexColor } from '../data/config';
import { drawWeaponShape } from '../data/weaponArt';
import {
  FirearmWeaponDefinition,
  getFirearmDefinition,
  getMeleeDefinition
} from '../data/weapons';
import { Actor, WeaponSlotState } from '../entities/Actor';
import { DamageSystem } from './DamageSystem';
import { GAME_EVENTS } from './GameEvents';
import { computeGrenadeLaunch, stepGrenadePhysics } from './GrenadePhysics';
import { InputState } from './InputState';

interface PooledProjectile {
  active: boolean;
  owner: Actor | null;
  x: number;
  y: number;
  vx: number;
  vy: number;
  gravityY: number;
  bounce: number;
  traveledDistance: number;
  maxRange: number;
  remainingLife: number;
  stepAccumulator: number;
  exactStepsRemaining: number;
  bounceCount: number;
  trailPoints: Array<{ x: number; y: number }>;
  damage: number;
  headMult: number;
  explosive: boolean;
  isGrenade: boolean;
  splashRadius: number;
  splashMinDamage: number;
  selfDamage: boolean;
  sprite: Phaser.GameObjects.Rectangle;
}

interface PooledParticle {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  circle: Phaser.GameObjects.Arc;
}

export interface ShotTelemetry {
  weaponId: string;
  baseAimAngle: number;
  shotAngle: number;
  offsetDeg: number;
  currentSpreadDeg: number;
  speed: number;
  maxRange: number;
}

/**
 * Computes normalized intersection `t` in [0, 1] along segment (x1, y1)->(x2, y2)
 * against an axis-aligned rectangle, or null if there is no intersection.
 */
export function segmentIntersectsAABB(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  rectX: number,
  rectY: number,
  rectW: number,
  rectH: number
): number | null {
  const dx = x2 - x1;
  const dy = y2 - y1;
  let tMin = 0;
  let tMax = 1;

  const minX = rectX;
  const maxX = rectX + rectW;
  if (Math.abs(dx) < 1e-8) {
    if (x1 < minX || x1 > maxX) return null;
  } else {
    const invD = 1 / dx;
    let t1 = (minX - x1) * invD;
    let t2 = (maxX - x1) * invD;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }

  const minY = rectY;
  const maxY = rectY + rectH;
  if (Math.abs(dy) < 1e-8) {
    if (y1 < minY || y1 > maxY) return null;
  } else {
    const invD = 1 / dy;
    let t1 = (minY - y1) * invD;
    let t2 = (maxY - y1) * invD;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }

  return tMin;
}

/**
 * Handles all 11 weapons: direction-only aiming, fixed per-weapon pixel range,
 * dynamic spread cone (<= 45 deg), burst fan-out, recoil kick + body push + camera shake,
 * silenced Hush shots, Boomtube & grenade linear splash, Cleaver melee, and pooled projectiles.
 */
export class WeaponSystem {
  private readonly pool: PooledProjectile[] = [];
  private readonly particles: PooledParticle[] = [];
  private readonly scratchBody = new Phaser.Geom.Rectangle();
  private readonly scratchHead = new Phaser.Geom.Rectangle();
  private readonly scratchMuzzle = new Phaser.Math.Vector2();
  private readonly scratchShoulder = new Phaser.Math.Vector2();

  lastShotTelemetry: ShotTelemetry | null = null;
  onProjectileStop?: (info: { weaponId: string; traveled: number; maxRange: number }) => void;
  lastGrenadeResult: {
    endX: number;
    endY: number;
    bounceCount: number;
    trail: Array<{ x: number; y: number }>;
  } | null = null;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly groundLayer: Phaser.Tilemaps.TilemapLayer,
    private readonly damageSystem: DamageSystem,
    private readonly events: Phaser.Events.EventEmitter,
    private readonly visualEffectsEnabled = true,
    private readonly onewayLayer: Phaser.Tilemaps.TilemapLayer | null = null,
    private readonly worldWidthPx?: number
  ) {
    const {
      bulletPoolSize,
      bulletLength,
      bulletThickness,
      bulletColor,
      bulletCoreColor,
      explosionParticlePoolSize,
      impactColor
    } = gameConfig.combat;

    const fill = parseHexColor(bulletColor);
    const stroke = parseHexColor(bulletCoreColor);

    for (let i = 0; i < bulletPoolSize; i++) {
      const sprite = scene.add
        .rectangle(0, 0, bulletLength, bulletThickness, fill)
        .setStrokeStyle(1, stroke, 0.9)
        .setDepth(25)
        .setVisible(false);

      this.pool.push({
        active: false,
        owner: null,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        gravityY: 0,
        bounce: 0,
        traveledDistance: 0,
        maxRange: 0,
        remainingLife: 0,
        stepAccumulator: 0,
        exactStepsRemaining: 0,
        bounceCount: 0,
        trailPoints: [],
        damage: 0,
        headMult: 1,
        explosive: false,
        isGrenade: false,
        splashRadius: 0,
        splashMinDamage: 0,
        selfDamage: false,
        sprite
      });
    }

    const pColor = parseHexColor(impactColor);
    for (let i = 0; i < explosionParticlePoolSize; i++) {
      const circle = scene.add
        .circle(0, 0, 3, pColor, 1)
        .setDepth(28)
        .setVisible(false);
      this.particles.push({
        active: false,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        life: 0,
        maxLife: 0.3,
        circle
      });
    }
  }

  /** Updates actor weapon state, burst cadence, reload, melee, grenades, and spread recovery. */
  updateActor(
    actor: Actor,
    input: InputState,
    targets: readonly Actor[],
    allActors: readonly Actor[],
    dt: number
  ): boolean {
    if (!actor.isAlive()) {
      return false;
    }

    let firedAnyShot = false;

    if (input.melee && actor.meleeCooldown <= 0) {
      this.performMelee(actor, input.aimAngle, targets);
    }

    if (input.grenade && actor.grenades > 0 && actor.grenadeCooldown <= 0) {
      this.throwGrenade(actor, input.aimAngle, input.grenadeHoldTime ?? 0.4);
    }

    const state = actor.getActiveWeaponState();
    const weapon = getFirearmDefinition(state.weaponId);
    state.fireCooldown = Math.max(0, state.fireCooldown - dt);

    // Decay spreadBonus back to 0 when the actor stops firing
    if (!input.fire && state.burstRemaining <= 0) {
      actor.spreadBonus = Math.max(
        0,
        actor.spreadBonus - weapon.spreadRecovery * dt
      );
    }

    if (state.isReloading) {
      state.reloadRemaining -= dt;
      if (state.reloadRemaining <= 0) {
        this.completeReload(state, weapon);
      }
      return false;
    }

    // Continue active burst (Trio); reload cannot interrupt mid-burst
    if (state.burstRemaining > 0) {
      state.burstTimer -= dt;
      if (state.burstTimer <= 0) {
        if (state.ammo > 0) {
          this.fireSingleShot(
            actor,
            state,
            weapon,
            input.aimAngle,
            targets,
            allActors,
            false
          );
          firedAnyShot = true;
          state.burstRemaining -= 1;
          state.burstIndex += 1;
          state.burstTimer = weapon.burstDelay ?? 0.06;
        } else {
          state.burstRemaining = 0;
          state.burstIndex = 0;
        }
      }
      return firedAnyShot;
    }

    const canReloadFromReserve = state.infiniteReserve || state.reserve > 0;
    const wantsManualReload =
      input.reload && state.ammo < weapon.mag && canReloadFromReserve;
    const wantsEmptyAutoReload =
      input.fire && state.ammo <= 0 && canReloadFromReserve;

    if (wantsManualReload || wantsEmptyAutoReload) {
      state.isReloading = true;
      state.totalReloadTime = weapon.reload;
      state.reloadRemaining = weapon.reload;
      return false;
    }

    if (!input.fire || state.fireCooldown > 0 || state.ammo <= 0) {
      return false;
    }

    state.burstIndex = 0;
    this.fireSingleShot(
      actor,
      state,
      weapon,
      input.aimAngle,
      targets,
      allActors,
      true
    );
    firedAnyShot = true;
    state.fireCooldown = 1 / weapon.rate;

    const burstCount = weapon.burst ?? 1;
    if (burstCount > 1 && state.ammo > 0) {
      state.burstRemaining = burstCount - 1;
      state.burstIndex = 1;
      state.burstTimer = weapon.burstDelay ?? 0.06;
      state.burstOriginAngle = input.aimAngle;
    }

    return firedAnyShot;
  }

  /** Performs a Cleaver melee arc check in front of the actor. */
  performMelee(
    actor: Actor,
    aimAngle: number,
    targets: readonly Actor[]
  ): number {
    const meleeDef = getMeleeDefinition();
    actor.meleeCooldown = meleeDef.cooldown;

    const shoulder = actor.getShoulderWorldPosition(this.scratchShoulder);
    const halfArcRad = Phaser.Math.DegToRad(meleeDef.arcDegrees / 2);
    let hitCount = 0;

    for (const target of targets) {
      if (target.id === actor.id || !target.isAlive()) {
        continue;
      }

      const body = target.getBodyBounds(this.scratchBody);
      const closestX = Phaser.Math.Clamp(shoulder.x, body.x, body.right);
      const closestY = Phaser.Math.Clamp(shoulder.y, body.y, body.bottom);
      const dist = Math.hypot(closestX - shoulder.x, closestY - shoulder.y);

      if (dist > meleeDef.range) {
        continue;
      }

      const angleToTarget = Math.atan2(
        target.rect.y - shoulder.y,
        target.rect.x - shoulder.x
      );
      const angleDiff = Math.abs(
        Phaser.Math.Angle.Wrap(angleToTarget - aimAngle)
      );
      if (angleDiff > halfArcRad) {
        continue;
      }

      if (!this.hasLineOfSight(shoulder.x, shoulder.y, target.rect.x, target.rect.y)) {
        continue;
      }

      if (this.damageSystem.applyDamage(target, meleeDef.damage, false, actor, 1)) {
        hitCount += 1;
      }
    }

    if (this.visualEffectsEnabled) {
      this.spawnMeleeSwingEffect(
        shoulder.x,
        shoulder.y,
        aimAngle,
        meleeDef.range,
        meleeDef.arcDegrees
      );
    }

    return hitCount;
  }

  /** Launches a grenade using computeGrenadeLaunch defaults (used for quick input.grenade). */
  throwGrenade(actor: Actor, aimAngle: number, holdTimeSeconds = 0.4): boolean {
    const launch = computeGrenadeLaunch(actor, aimAngle, holdTimeSeconds);
    return this.throwGrenadeWithVelocity(
      actor,
      launch.originX,
      launch.originY,
      launch.vx,
      launch.vy
    );
  }

  /** Launches a grenade with an explicit origin and velocity matching simulateGrenade. */
  throwGrenadeWithVelocity(
    actor: Actor,
    originX: number,
    originY: number,
    vx: number,
    vy: number
  ): boolean {
    if (actor.grenades <= 0) {
      return false;
    }
    const gCfg = gameConfig.combat.grenade;
    actor.grenades -= 1;
    actor.grenadeCooldown = gCfg.cooldownSeconds;

    const proj = this.pool.find((b) => !b.active);
    if (!proj) {
      return false;
    }

    const totalSteps = Math.round(gCfg.fuseSeconds / gCfg.fixedStep);
    proj.active = true;
    proj.owner = actor;
    proj.x = originX;
    proj.y = originY;
    proj.vx = vx;
    proj.vy = vy;
    proj.gravityY = gCfg.gravityY;
    proj.bounce = gCfg.bounce;
    proj.traveledDistance = 0;
    proj.maxRange = Infinity;
    proj.remainingLife = gCfg.fuseSeconds;
    proj.stepAccumulator = 0;
    proj.exactStepsRemaining = totalSteps;
    proj.bounceCount = 0;
    proj.trailPoints = [{ x: originX, y: originY }];
    proj.damage = gCfg.damage;
    proj.headMult = 1;
    proj.explosive = true;
    proj.isGrenade = true;
    proj.splashRadius = gCfg.splashRadius;
    proj.splashMinDamage = gCfg.splashMinDamage;
    proj.selfDamage = gCfg.selfDamage;

    proj.sprite
      .setSize(gCfg.radius * 2, gCfg.radius * 2)
      .setFillStyle(0x65a30d, 1)
      .setStrokeStyle(1.5, 0x141619, 1)
      .setPosition(proj.x, proj.y)
      .setRotation(0)
      .setVisible(true);

    return true;
  }

  /** Returns active + most recent grenade trails for F8 comparison overlay. */
  getGrenadeTrails(): Array<{
    points: Array<{ x: number; y: number }>;
    endX: number;
    endY: number;
    active: boolean;
  }> {
    const out: Array<{
      points: Array<{ x: number; y: number }>;
      endX: number;
      endY: number;
      active: boolean;
    }> = [];
    for (const proj of this.pool) {
      if (proj.active && proj.isGrenade) {
        out.push({
          points: proj.trailPoints,
          endX: proj.x,
          endY: proj.y,
          active: true
        });
      }
    }
    if (this.lastGrenadeResult && out.length === 0) {
      out.push({
        points: this.lastGrenadeResult.trail,
        endX: this.lastGrenadeResult.endX,
        endY: this.lastGrenadeResult.endY,
        active: false
      });
    }
    return out;
  }

  /** Steps all active pooled projectiles enforcing fixed pixel range, grenade steps, and particles. */
  updateProjectiles(allActors: readonly Actor[], dt: number): void {
    const gCfg = gameConfig.combat.grenade;

    for (const proj of this.pool) {
      if (!proj.active) {
        continue;
      }

      if (proj.isGrenade) {
        proj.stepAccumulator += dt;
        while (
          proj.stepAccumulator >= gCfg.fixedStep - 1e-9 &&
          proj.exactStepsRemaining > 0
        ) {
          proj.stepAccumulator -= gCfg.fixedStep;
          proj.exactStepsRemaining -= 1;

          const stepRes = stepGrenadePhysics(
            proj,
            gCfg.fixedStep,
            this.groundLayer,
            this.onewayLayer,
            this.worldWidthPx
          );
          if (stepRes.bounced) {
            proj.bounceCount += 1;
          }
          proj.trailPoints.push({ x: proj.x, y: proj.y });
        }

        proj.sprite.setPosition(proj.x, proj.y);

        if (proj.exactStepsRemaining <= 0) {
          this.lastGrenadeResult = {
            endX: proj.x,
            endY: proj.y,
            bounceCount: proj.bounceCount,
            trail: proj.trailPoints
          };
          this.detonateExplosive(proj, proj.x, proj.y, allActors);
          this.deactivateProjectile(proj);
        }
        continue;
      }

      proj.remainingLife -= dt;
      if (proj.gravityY !== 0) {
        proj.vy += proj.gravityY * dt;
      }

      const prevX = proj.x;
      const prevY = proj.y;
      const rawNextX = prevX + proj.vx * dt;
      const rawNextY = prevY + proj.vy * dt;

      // Enforce exact per-weapon range in pixels
      const stepDist = Math.hypot(rawNextX - prevX, rawNextY - prevY);
      const remainingRange = Math.max(0, proj.maxRange - proj.traveledDistance);
      const reachedRangeLimit = stepDist >= remainingRange;
      const frac = reachedRangeLimit && stepDist > 1e-8 ? remainingRange / stepDist : 1;
      const nextX = Phaser.Math.Linear(prevX, rawNextX, frac);
      const nextY = Phaser.Math.Linear(prevY, rawNextY, frac);
      const actualStep = Math.hypot(nextX - prevX, nextY - prevY);

      const resolved = this.resolveLinearProjectile(
        proj,
        prevX,
        prevY,
        nextX,
        nextY,
        allActors
      );

      if (resolved) {
        this.onProjectileStop?.({
          weaponId: proj.owner?.getActiveWeaponState().weaponId ?? '',
          traveled: proj.traveledDistance,
          maxRange: proj.maxRange
        });
        this.deactivateProjectile(proj);
      } else {
        proj.x = nextX;
        proj.y = nextY;
        proj.traveledDistance += actualStep;
        proj.sprite.setPosition(nextX, nextY);

        if (reachedRangeLimit || proj.remainingLife <= 0) {
          if (proj.explosive) {
            this.detonateExplosive(proj, proj.x, proj.y, allActors);
          }
          this.onProjectileStop?.({
            weaponId: proj.owner?.getActiveWeaponState().weaponId ?? '',
            traveled: proj.traveledDistance,
            maxRange: proj.maxRange
          });
          this.deactivateProjectile(proj);
        }
      }
    }

    this.updateParticles(dt);
  }

  /** Returns true when no solid ground tile blocks the segment between (x1, y1) and (x2, y2). */
  hasLineOfSight(x1: number, y1: number, x2: number, y2: number): boolean {
    return this.findNearestWallHit(x1, y1, x2, y2) === null;
  }

  private completeReload(
    state: WeaponSlotState,
    weapon: FirearmWeaponDefinition
  ): void {
    state.isReloading = false;
    state.reloadRemaining = 0;

    const needed = weapon.mag - state.ammo;
    if (needed <= 0) {
      return;
    }

    if (state.infiniteReserve) {
      state.ammo = weapon.mag;
      return;
    }

    const loaded = Math.min(needed, state.reserve);
    state.ammo += loaded;
    state.reserve -= loaded;
  }

  private fireSingleShot(
    actor: Actor,
    state: WeaponSlotState,
    weapon: FirearmWeaponDefinition,
    aimAngle: number,
    targets: readonly Actor[],
    allActors: readonly Actor[],
    isBurstStart: boolean
  ): void {
    state.ammo -= 1;

    const {
      hardSpreadLimitDeg,
      burstJitterDeg,
      shotConeFlashSeconds,
      cameraShakeDurationMs
    } = gameConfig.combat;

    const shoulder = actor.getShoulderWorldPosition(this.scratchShoulder);
    const muzzle = actor.avatar.getMuzzleWorldPosition(
      actor.getEffectiveAimAngle(),
      this.scratchMuzzle,
      actor.isCrouching
    );

    if (this.visualEffectsEnabled && !weapon.silenced) {
      this.spawnMuzzleFlash(muzzle.x, muzzle.y);
    }

    this.events.emit(GAME_EVENTS.WEAPON_FIRED, {
      actor,
      weaponId: weapon.id,
      x: shoulder.x,
      y: shoulder.y,
      hearingRadius: gameConfig.combat.hearingRadius,
      silenced: Boolean(weapon.silenced)
    });

    const currentSpreadDeg = actor.getCurrentSpreadDeg(weapon);
    const halfSpread = currentSpreadDeg * 0.5;
    let spreadOffsetDeg: number;

    if ((weapon.burst ?? 1) > 1) {
      // Trio burst fans across -spread/2 * 0.5, 0, +spread/2 * 0.5 + small jitter
      const patternSlot = (state.burstIndex % 3) - 1; // -1, 0, +1
      const basePatternDeg = patternSlot * halfSpread * 0.5;
      const jitter = Phaser.Math.FloatBetween(-burstJitterDeg, burstJitterDeg);
      spreadOffsetDeg = Phaser.Math.Clamp(
        basePatternDeg + jitter,
        -halfSpread,
        halfSpread
      );
    } else {
      spreadOffsetDeg = Phaser.Math.FloatBetween(-halfSpread, halfSpread);
    }

    // Apply upward recoil kick pitched in world Y, clamped strictly to 45 deg cone limit
    const pitchSign = Math.cos(aimAngle) >= 0 ? -1 : 1;
    const rawTotalOffsetDeg =
      spreadOffsetDeg + pitchSign * actor.recoilKickDeg;
    const maxOffset = hardSpreadLimitDeg * 0.5;
    const clampedOffsetDeg = Phaser.Math.Clamp(
      rawTotalOffsetDeg,
      -maxOffset,
      maxOffset
    );
    const shotAngle = aimAngle + Phaser.Math.DegToRad(clampedOffsetDeg);

    this.lastShotTelemetry = {
      weaponId: weapon.id,
      baseAimAngle: aimAngle,
      shotAngle,
      offsetDeg: clampedOffsetDeg,
      currentSpreadDeg,
      speed: weapon.speed,
      maxRange: weapon.range
    };

    // Show 0.2s shot spread cone & apply spread growth, recoil kick, body push, and shake
    actor.shotConeFlashTimer = shotConeFlashSeconds;

    if (!weapon.spreadPerBurst || isBurstStart) {
      const maxBonus = Math.max(
        0,
        Math.min(hardSpreadLimitDeg, weapon.maxSpread) - weapon.baseSpread
      );
      actor.spreadBonus = Math.min(
        maxBonus,
        actor.spreadBonus + weapon.spreadPerShot
      );
    }

    actor.recoilKickDeg = Math.min(
      maxOffset,
      actor.recoilKickDeg + weapon.recoilKick
    );
    actor.applyRecoilPush(shotAngle, weapon.recoilPush);

    if (
      this.visualEffectsEnabled &&
      actor.kind === 'player' &&
      weapon.cameraShake > 0
    ) {
      const cam = this.scene.cameras.main;
      const viewW = cam.width / cam.zoom;
      cam.shake(cameraShakeDurationMs, weapon.cameraShake / Math.max(1, viewW));
    }

    const wallBeforeMuzzle = this.findNearestWallHit(
      shoulder.x,
      shoulder.y,
      muzzle.x,
      muzzle.y
    );
    if (wallBeforeMuzzle !== null) {
      const hitX = Phaser.Math.Linear(shoulder.x, muzzle.x, wallBeforeMuzzle);
      const hitY = Phaser.Math.Linear(shoulder.y, muzzle.y, wallBeforeMuzzle);
      if (weapon.explosive) {
        this.detonatePos(
          hitX,
          hitY,
          actor,
          weapon.damage,
          weapon.splashRadius ?? 110,
          weapon.splashMinDamage ?? 25,
          Boolean(weapon.selfDamage),
          allActors
        );
      } else if (this.visualEffectsEnabled) {
        this.spawnImpactSpark(hitX, hitY);
      }
      return;
    }

    this.spawnLinearProjectile(
      actor,
      muzzle.x,
      muzzle.y,
      shotAngle,
      weapon,
      targets,
      allActors
    );
  }

  private spawnLinearProjectile(
    owner: Actor,
    x: number,
    y: number,
    angle: number,
    weapon: FirearmWeaponDefinition,
    targets: readonly Actor[],
    allActors: readonly Actor[]
  ): void {
    const proj = this.pool.find((b) => !b.active);
    if (!proj) {
      return;
    }

    const {
      bulletLength,
      bulletThickness,
      bulletColor,
      bulletCoreColor,
      rocketLength,
      rocketThickness,
      rocketColor
    } = gameConfig.combat;

    proj.active = true;
    proj.owner = owner;
    proj.x = x;
    proj.y = y;
    proj.vx = Math.cos(angle) * weapon.speed;
    proj.vy = Math.sin(angle) * weapon.speed;
    proj.gravityY = 0;
    proj.bounce = 0;
    proj.traveledDistance = 0;
    proj.maxRange = weapon.range;
    // Derive life from range/speed
    proj.remainingLife = weapon.range / Math.max(1, weapon.speed);
    proj.damage = weapon.damage;
    proj.headMult = weapon.headMult ?? 1;
    proj.explosive = Boolean(weapon.explosive);
    proj.isGrenade = false;
    proj.splashRadius = weapon.splashRadius ?? 0;
    proj.splashMinDamage = weapon.splashMinDamage ?? 0;
    proj.selfDamage = Boolean(weapon.selfDamage);

    if (proj.explosive) {
      proj.sprite
        .setSize(rocketLength, rocketThickness)
        .setFillStyle(parseHexColor(rocketColor), 1)
        .setStrokeStyle(1.5, 0x141619, 1);
    } else {
      proj.sprite
        .setSize(bulletLength, bulletThickness)
        .setFillStyle(parseHexColor(bulletColor), 1)
        .setStrokeStyle(1, parseHexColor(bulletCoreColor), 0.9);
    }

    proj.sprite.setPosition(x, y).setRotation(angle).setVisible(true);

    const pointHit = this.resolveLinearProjectile(
      proj,
      x,
      y,
      x + Math.cos(angle) * 2,
      y + Math.sin(angle) * 2,
      allActors,
      targets
    );
    if (pointHit) {
      this.deactivateProjectile(proj);
    }
  }

  private resolveLinearProjectile(
    proj: PooledProjectile,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    allActors: readonly Actor[],
    directHitCandidates: readonly Actor[] = allActors
  ): boolean {
    const wallT = this.findNearestWallHit(x1, y1, x2, y2);

    let bestTargetT = Infinity;
    let bestTarget: Actor | null = null;
    let bestHeadshot = false;

    for (const target of directHitCandidates) {
      if (target.id === proj.owner?.id || !target.isAlive()) {
        continue;
      }

      const body = target.getBodyBounds(this.scratchBody);
      const t = segmentIntersectsAABB(
        x1,
        y1,
        x2,
        y2,
        body.x,
        body.y,
        body.width,
        body.height
      );

      if (t !== null && t < bestTargetT) {
        bestTargetT = t;
        bestTarget = target;
        const hitX = Phaser.Math.Linear(x1, x2, t);
        const hitY = Phaser.Math.Linear(y1, y2, t);
        const head = target.getHeadshotBounds(this.scratchHead);
        bestHeadshot = Phaser.Geom.Rectangle.Contains(head, hitX, hitY);
      }
    }

    const wallHitT = wallT ?? Infinity;
    if (bestTarget && bestTargetT < wallHitT) {
      const hitX = Phaser.Math.Linear(x1, x2, bestTargetT);
      const hitY = Phaser.Math.Linear(y1, y2, bestTargetT);
      proj.traveledDistance += Math.hypot(hitX - x1, hitY - y1);
      if (proj.explosive) {
        this.detonateExplosive(proj, hitX, hitY, allActors);
      } else {
        this.damageSystem.applyDamage(
          bestTarget,
          proj.damage,
          bestHeadshot,
          proj.owner,
          proj.headMult
        );
        if (this.visualEffectsEnabled) {
          this.spawnImpactSpark(hitX, hitY);
        }
      }
      return true;
    }

    if (wallT !== null) {
      const hitX = Phaser.Math.Linear(x1, x2, wallT);
      const hitY = Phaser.Math.Linear(y1, y2, wallT);
      proj.traveledDistance += Math.hypot(hitX - x1, hitY - y1);
      if (proj.explosive) {
        this.detonateExplosive(proj, hitX, hitY, allActors);
      } else if (this.visualEffectsEnabled) {
        this.spawnImpactSpark(hitX, hitY);
      }
      return true;
    }

    return false;
  }

  private detonateExplosive(
    proj: PooledProjectile,
    ex: number,
    ey: number,
    allActors: readonly Actor[]
  ): void {
    this.detonatePos(
      ex,
      ey,
      proj.owner,
      proj.damage,
      proj.splashRadius,
      proj.splashMinDamage,
      proj.selfDamage,
      allActors
    );
  }

  private detonatePos(
    ex: number,
    ey: number,
    owner: Actor | null,
    maxDamage: number,
    splashRadius: number,
    splashMinDamage: number,
    selfDamage: boolean,
    allActors: readonly Actor[]
  ): void {
    for (const target of allActors) {
      if (!target.isAlive()) {
        continue;
      }
      if (!selfDamage && owner && target.id === owner.id) {
        continue;
      }

      const body = target.getBodyBounds(this.scratchBody);
      const cx = Phaser.Math.Clamp(ex, body.x, body.right);
      const cy = Phaser.Math.Clamp(ey, body.y, body.bottom);
      const dist = Math.hypot(ex - cx, ey - cy);

      if (dist <= splashRadius) {
        const falloff = 1 - Phaser.Math.Clamp(dist / splashRadius, 0, 1);
        const splashDmg =
          splashMinDamage + (maxDamage - splashMinDamage) * falloff;
        this.damageSystem.applyDamage(target, splashDmg, false, owner, 1);
      }
    }

    if (this.visualEffectsEnabled) {
      const {
        explosionCameraShakeMs,
        explosionCameraShakeIntensity,
        explosionParticleCount
      } = gameConfig.combat;
      this.scene.cameras.main.shake(
        explosionCameraShakeMs,
        explosionCameraShakeIntensity
      );
      this.spawnExplosionVisual(ex, ey, splashRadius, explosionParticleCount);
    }
  }

  private spawnExplosionVisual(
    x: number,
    y: number,
    radius: number,
    count: number
  ): void {
    const ring = this.scene.add
      .circle(x, y, 8, 0xf97316, 0.35)
      .setStrokeStyle(2, 0xfde047, 0.9)
      .setDepth(27);
    this.scene.tweens.add({
      targets: ring,
      scale: radius / 8,
      alpha: 0,
      duration: 220,
      ease: 'Quad.easeOut',
      onComplete: () => ring.destroy()
    });

    let spawned = 0;
    for (const p of this.particles) {
      if (p.active) continue;
      const ang =
        (Math.PI * 2 * spawned) / Math.max(1, count) + Math.random() * 0.3;
      const spd = Phaser.Math.FloatBetween(80, 240);
      p.active = true;
      p.x = x;
      p.y = y;
      p.vx = Math.cos(ang) * spd;
      p.vy = Math.sin(ang) * spd;
      p.maxLife = Phaser.Math.FloatBetween(0.2, 0.42);
      p.life = p.maxLife;
      p.circle
        .setPosition(x, y)
        .setScale(1)
        .setAlpha(1)
        .setFillStyle(spawned % 2 === 0 ? 0xf97316 : 0xfde047, 1)
        .setVisible(true);

      spawned += 1;
      if (spawned >= count) break;
    }
  }

  private updateParticles(dt: number): void {
    for (const p of this.particles) {
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        p.circle.setVisible(false);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.92;
      p.vy *= 0.92;
      p.circle
        .setPosition(p.x, p.y)
        .setAlpha(Phaser.Math.Clamp(p.life / p.maxLife, 0, 1));
    }
  }

  private spawnMeleeSwingEffect(
    x: number,
    y: number,
    aimAngle: number,
    range: number,
    arcDegrees: number
  ): void {
    const g = this.scene.add.graphics().setDepth(27);
    const halfRad = Phaser.Math.DegToRad(arcDegrees / 2);
    g.lineStyle(3, 0xf8fafc, 0.9);
    g.beginPath();
    g.arc(x, y, range * 0.8, aimAngle - halfRad, aimAngle + halfRad, false);
    g.strokePath();

    g.fillStyle(0xe2e8f0, 0.25);
    g.beginPath();
    g.moveTo(x, y);
    g.arc(x, y, range, aimAngle - halfRad, aimAngle + halfRad, false);
    g.closePath();
    g.fillPath();

    drawWeaponShape(
      g,
      'cleaver',
      1,
      x + Math.cos(aimAngle) * 10,
      y + Math.sin(aimAngle) * 10
    );

    this.scene.tweens.add({
      targets: g,
      alpha: 0,
      duration: gameConfig.combat.meleeSwingMs,
      onComplete: () => g.destroy()
    });
  }

  private findNearestWallHit(
    x1: number,
    y1: number,
    x2: number,
    y2: number
  ): number | null {
    const minX = Math.min(x1, x2) - 1;
    const minY = Math.min(y1, y2) - 1;
    const width = Math.abs(x2 - x1) + 2;
    const height = Math.abs(y2 - y1) + 2;

    const tiles = this.groundLayer.getTilesWithinWorldXY(
      minX,
      minY,
      width,
      height,
      { isColliding: true }
    );

    let earliestT: number | null = null;
    for (const tile of tiles) {
      if (tile.index <= 0) {
        continue;
      }
      const t = segmentIntersectsAABB(
        x1,
        y1,
        x2,
        y2,
        tile.pixelX,
        tile.pixelY,
        tile.width,
        tile.height
      );
      if (t !== null && (earliestT === null || t < earliestT)) {
        earliestT = t;
      }
    }
    return earliestT;
  }

  private deactivateProjectile(proj: PooledProjectile): void {
    proj.active = false;
    proj.owner = null;
    proj.sprite.setVisible(false);
  }

  private spawnMuzzleFlash(x: number, y: number): void {
    const { muzzleFlashRadius, muzzleFlashMs, bulletColor } = gameConfig.combat;
    const flash = this.scene.add
      .circle(x, y, muzzleFlashRadius, parseHexColor(bulletColor), 0.9)
      .setDepth(26);
    this.scene.tweens.add({
      targets: flash,
      scale: 1.5,
      alpha: 0,
      duration: muzzleFlashMs,
      onComplete: () => flash.destroy()
    });
  }

  private spawnImpactSpark(x: number, y: number): void {
    const { impactRadius, impactMs, impactColor } = gameConfig.combat;
    const spark = this.scene.add
      .circle(x, y, impactRadius, parseHexColor(impactColor), 0.95)
      .setDepth(26);
    this.scene.tweens.add({
      targets: spark,
      scale: 1.8,
      alpha: 0,
      duration: impactMs,
      onComplete: () => spark.destroy()
    });
  }

  destroy(): void {
    for (const proj of this.pool) {
      proj.sprite.destroy();
    }
    for (const p of this.particles) {
      p.circle.destroy();
    }
    this.pool.length = 0;
    this.particles.length = 0;
  }
}
