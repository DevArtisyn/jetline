import Phaser from 'phaser';
import { gameConfig } from '../data/config';
import { Actor } from '../entities/Actor';

export interface GrenadePhysicsState {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

export interface GrenadeStepOutcome {
  bounced: boolean;
  bounceX: number;
  bounceY: number;
}

export interface GrenadeSimulationResult {
  points: Array<{ x: number; y: number }>;
  bounces: Array<{ x: number; y: number }>;
  bounceCount: number;
  endX: number;
  endY: number;
}

/**
 * Pure single-step grenade physics shared between the trajectory preview,
 * real thrown grenades, and bot throw sampling.
 */
export function stepGrenadePhysics(
  state: GrenadePhysicsState,
  dt: number,
  groundLayer: Phaser.Tilemaps.TilemapLayer,
  onewayLayer: Phaser.Tilemaps.TilemapLayer | null,
  worldWidthPx?: number
): GrenadeStepOutcome {
  const cfg = gameConfig.combat.grenade;
  const r = cfg.radius;
  const prevX = state.x;
  const prevY = state.y;

  state.vy += cfg.gravityY * dt;
  if (cfg.drag > 0) {
    const damp = Math.max(0, 1 - cfg.drag * dt);
    state.vx *= damp;
    state.vy *= damp;
  }

  let bounced = false;
  let bounceX = state.x;
  let bounceY = state.y;

  // 1. Horizontal step vs solid ground tiles
  const nextX = prevX + state.vx * dt;
  const xTiles = groundLayer.getTilesWithinWorldXY(
    nextX - r,
    prevY - r + 0.5,
    r * 2,
    r * 2 - 1,
    { isColliding: true }
  );
  let hitGroundX: Phaser.Tilemaps.Tile | null = null;
  for (const tile of xTiles) {
    if (tile.index <= 0) continue;
    if (!hitGroundX) {
      hitGroundX = tile;
    } else if (state.vx > 0 && tile.pixelX < hitGroundX.pixelX) {
      hitGroundX = tile;
    } else if (state.vx < 0 && tile.pixelX > hitGroundX.pixelX) {
      hitGroundX = tile;
    }
  }

  if (hitGroundX && state.vx !== 0) {
    state.x =
      state.vx > 0
        ? hitGroundX.pixelX - r - 0.01
        : hitGroundX.pixelX + hitGroundX.width + r + 0.01;
    state.vx = -state.vx * cfg.bounce;
    state.vy *= cfg.friction;
    bounced = true;
    bounceX = state.x;
    bounceY = prevY;
  } else {
    state.x = nextX;
  }

  if (worldWidthPx !== undefined) {
    if (state.x < r) {
      state.x = r;
      if (state.vx < 0) {
        state.vx = -state.vx * cfg.bounce;
        state.vy *= cfg.friction;
        bounced = true;
        bounceX = state.x;
        bounceY = prevY;
      }
    } else if (state.x > worldWidthPx - r) {
      state.x = worldWidthPx - r;
      if (state.vx > 0) {
        state.vx = -state.vx * cfg.bounce;
        state.vy *= cfg.friction;
        bounced = true;
        bounceX = state.x;
        bounceY = prevY;
      }
    }
  }

  // 2. Vertical step vs solid ground tiles and oneway platforms (when falling onto them)
  const nextY = prevY + state.vy * dt;
  const yTiles = groundLayer.getTilesWithinWorldXY(
    state.x - r + 0.5,
    nextY - r,
    r * 2 - 1,
    r * 2,
    { isColliding: true }
  );

  let hitGroundY: Phaser.Tilemaps.Tile | null = null;
  for (const tile of yTiles) {
    if (tile.index <= 0) continue;
    if (!hitGroundY) {
      hitGroundY = tile;
    } else if (state.vy >= 0 && tile.pixelY < hitGroundY.pixelY) {
      hitGroundY = tile;
    } else if (state.vy < 0 && tile.pixelY > hitGroundY.pixelY) {
      hitGroundY = tile;
    }
  }

  let hitOnewayY: Phaser.Tilemaps.Tile | null = null;
  if (!hitGroundY && state.vy >= 0 && onewayLayer) {
    const oTiles = onewayLayer.getTilesWithinWorldXY(
      state.x - r + 0.5,
      nextY - r,
      r * 2 - 1,
      r * 2
    );
    for (const tile of oTiles) {
      if (tile.index <= 0) continue;
      if (
        prevY + r <= tile.pixelY + gameConfig.physics.onewayTolerance &&
        nextY + r >= tile.pixelY
      ) {
        if (!hitOnewayY || tile.pixelY < hitOnewayY.pixelY) {
          hitOnewayY = tile;
        }
      }
    }
  }

  const verticalHit = hitGroundY ?? hitOnewayY;
  if (verticalHit) {
    if (state.vy >= 0) {
      state.y = verticalHit.pixelY - r - 0.01;
      if (Math.abs(state.vy) >= cfg.minBounceSpeed) {
        state.vy = -state.vy * cfg.bounce;
        bounced = true;
        bounceX = state.x;
        bounceY = state.y;
      } else {
        state.vy = 0;
      }
      state.vx *= cfg.friction;
    } else {
      state.y = verticalHit.pixelY + verticalHit.height + r + 0.01;
      state.vy = -state.vy * cfg.bounce;
      state.vx *= cfg.friction;
      bounced = true;
      bounceX = state.x;
      bounceY = state.y;
    }
  } else {
    state.y = nextY;
  }

  return { bounced, bounceX, bounceY };
}

/**
 * Pure trajectory simulator used by both the live preview, AI grenade sampling, and tests.
 * Runs `steps` fixed 1/60s ticks and returns sampled polyline points (<= maxPoints),
 * exact bounce coordinates, and final landing coordinate.
 */
export function simulateGrenade(
  origin: { x: number; y: number },
  velocity: { vx: number; vy: number },
  steps: number,
  groundLayer: Phaser.Tilemaps.TilemapLayer,
  onewayLayer: Phaser.Tilemaps.TilemapLayer | null,
  worldWidthPx?: number
): GrenadeSimulationResult {
  const cfg = gameConfig.combat.grenade;
  const dt = cfg.fixedStep;
  const state: GrenadePhysicsState = {
    x: origin.x,
    y: origin.y,
    vx: velocity.vx,
    vy: velocity.vy
  };

  const rawPoints: Array<{ x: number; y: number }> = [{ x: state.x, y: state.y }];
  const bounces: Array<{ x: number; y: number }> = [];

  for (let i = 0; i < steps; i++) {
    const out = stepGrenadePhysics(
      state,
      dt,
      groundLayer,
      onewayLayer,
      worldWidthPx
    );
    if (out.bounced) {
      bounces.push({ x: out.bounceX, y: out.bounceY });
    }
    rawPoints.push({ x: state.x, y: state.y });
  }

  // Cap recorded points at maxPoints while preserving the exact final landing position
  let points = rawPoints;
  if (rawPoints.length > cfg.maxPoints) {
    points = [];
    const stride = (rawPoints.length - 1) / (cfg.maxPoints - 1);
    for (let i = 0; i < cfg.maxPoints - 1; i++) {
      points.push(rawPoints[Math.round(i * stride)]);
    }
    points.push(rawPoints[rawPoints.length - 1]);
  }

  return {
    points,
    bounces,
    bounceCount: bounces.length,
    endX: state.x,
    endY: state.y
  };
}

/** Computes launch origin, charge ratio, speed, and initial velocity (with thrower inheritVelocity). */
export function computeGrenadeLaunch(
  thrower: Actor,
  aimAngle: number,
  holdTimeSeconds: number
): {
  originX: number;
  originY: number;
  chargeRatio: number;
  throwSpeed: number;
  vx: number;
  vy: number;
} {
  const cfg = gameConfig.combat.grenade;
  const muzzle = thrower.avatar.getMuzzleWorldPosition(
    aimAngle,
    undefined,
    thrower.isCrouching
  );
  const chargeRatio = Phaser.Math.Clamp(
    holdTimeSeconds / Math.max(0.01, cfg.chargeTime),
    0,
    1
  );
  const throwSpeed = Phaser.Math.Linear(cfg.minSpeed, cfg.maxSpeed, chargeRatio);
  const vx =
    Math.cos(aimAngle) * throwSpeed +
    thrower.body.velocity.x * cfg.inheritVelocity;
  const vy =
    Math.sin(aimAngle) * throwSpeed +
    thrower.body.velocity.y * cfg.inheritVelocity;

  return {
    originX: muzzle.x,
    originY: muzzle.y,
    chargeRatio,
    throwSpeed,
    vx,
    vy
  };
}

/** Returns true if an explosion centered at (ex, ey) would hit the actor's body box. */
export function doesExplosionHurtActor(
  ex: number,
  ey: number,
  actor: Actor,
  splashRadius = gameConfig.combat.grenade.splashRadius
): boolean {
  const body = actor.getBodyBounds();
  const cx = Phaser.Math.Clamp(ex, body.x, body.right);
  const cy = Phaser.Math.Clamp(ey, body.y, body.bottom);
  return Math.hypot(ex - cx, ey - cy) <= splashRadius;
}
