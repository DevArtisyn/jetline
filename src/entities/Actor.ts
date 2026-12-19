import Phaser from 'phaser';
import { AvatarPalette, avatarsConfig } from '../data/avatars';
import { gameConfig, parseHexColor } from '../data/config';
import {
  FirearmWeaponDefinition,
  getFirearmDefinition,
  WeaponId,
  weaponsCatalog
} from '../data/weapons';
import { InputState } from '../systems/InputState';
import { SoldierAvatar } from './SoldierAvatar';

export type ActorKind = 'player' | 'bot' | 'dummy';

export interface WeaponSlotState {
  weaponId: FirearmWeaponDefinition['id'];
  ammo: number;
  reserve: number;
  infiniteReserve: boolean;
  fireCooldown: number;
  isReloading: boolean;
  reloadRemaining: number;
  totalReloadTime: number;
  burstRemaining: number;
  burstIndex: number;
  burstTimer: number;
  burstOriginAngle: number;
}

export interface ActorSpeedModifiers {
  moveMultiplier?: number;
  jetMultiplier?: number;
  accuracyMultiplier?: number;
}

export interface ActorLoadoutOptions {
  starterPrimary?: FirearmWeaponDefinition['id'] | null;
}

/** Creates a weapon slot initialized with full magazine and configured reserve ammo. */
export function createWeaponSlotState(
  weaponId: WeaponId = weaponsCatalog.defaultSecondary,
  ammoOverride?: number,
  reserveOverride?: number
): WeaponSlotState {
  const def = getFirearmDefinition(weaponId);
  const ammo =
    ammoOverride !== undefined
      ? Phaser.Math.Clamp(ammoOverride, 0, def.mag)
      : def.mag;
  const reserve = def.infiniteReserve
    ? Number.POSITIVE_INFINITY
    : reserveOverride !== undefined
      ? Math.max(0, reserveOverride)
      : def.reserve;

  return {
    weaponId: def.id,
    ammo,
    reserve,
    infiniteReserve: Boolean(def.infiniteReserve),
    fireCooldown: 0,
    isReloading: false,
    reloadRemaining: 0,
    totalReloadTime: def.reload,
    burstRemaining: 0,
    burstIndex: 0,
    burstTimer: 0,
    burstOriginAngle: 0
  };
}

/**
 * Shared arena actor class used by the human player, AI bots, and the dummy.
 * Owns health (100), fuel, primary + secondary weapon slots, melee cooldown,
 * grenade count, kills, deaths, alive state, recoil spread, and spawn protection.
 */
export class Actor {
  readonly id: string;
  readonly kind: ActorKind;
  readonly rect: Phaser.GameObjects.Rectangle;
  readonly body: Phaser.Physics.Arcade.Body;
  readonly avatar: SoldierAvatar;
  readonly palette: AvatarPalette;

  health: number;
  readonly maxHealth: number;
  fuel: number;

  /** Slot 0 = Primary (nullable if none carried), Slot 1 = Secondary (Plinker / Hush). */
  primarySlot: WeaponSlotState | null;
  secondarySlot: WeaponSlotState;
  activeSlotKind: 'primary' | 'secondary';

  grenades: number;
  meleeCooldown = 0;
  grenadeCooldown = 0;
  spreadBonus = 0;
  recoilKickDeg = 0;
  recoilVelX = 0;
  shotConeFlashTimer = 0;
  kills = 0;
  deaths = 0;
  alive = true;

  isThrusting = false;
  isCrouching = false;
  aimAngle = 0;
  spawnProtectionRemaining = 0;
  respawnTimer = 0;
  lastAttackerId: string | null = null;
  lastSafeX: number;
  lastSafeY: number;

  private starterPrimary: FirearmWeaponDefinition['id'] | null;
  private readonly moveMultiplier: number;
  private readonly jetMultiplier: number;
  accuracyMultiplier: number;
  private timeSinceThrust: number;
  private blinkAccumulatorMs = 0;
  private blinkVisible = true;
  private groundLayer?: Phaser.Tilemaps.TilemapLayer;
  private healthBg?: Phaser.GameObjects.Rectangle;
  private healthFill?: Phaser.GameObjects.Rectangle;

  constructor(
    private readonly scene: Phaser.Scene,
    palette: AvatarPalette,
    spawnX?: number,
    spawnY?: number,
    actorId?: string,
    kind: ActorKind = 'player',
    speedModifiers?: ActorSpeedModifiers,
    loadout?: ActorLoadoutOptions
  ) {
    const { player: playerCfg, jetpack: jetCfg, hud } = gameConfig;
    const x = spawnX ?? playerCfg.spawnX;
    const y = spawnY ?? playerCfg.spawnY;

    this.palette = palette;
    this.id = actorId ?? palette.name;
    this.kind = kind;
    this.maxHealth = hud.lifeBar.defaultHealth;
    this.health = this.maxHealth;
    this.fuel = jetCfg.maxFuel;
    this.timeSinceThrust = jetCfg.refillDelay;
    this.grenades = playerCfg.defaultGrenades;

    this.starterPrimary =
      loadout?.starterPrimary === undefined
        ? weaponsCatalog.defaultStarterPrimary
        : loadout.starterPrimary;
    this.primarySlot = this.starterPrimary
      ? createWeaponSlotState(this.starterPrimary)
      : null;
    this.secondarySlot = createWeaponSlotState(weaponsCatalog.defaultSecondary);
    this.activeSlotKind = this.primarySlot ? 'primary' : 'secondary';

    this.lastSafeX = x;
    this.lastSafeY = y;
    this.moveMultiplier = speedModifiers?.moveMultiplier ?? 1;
    this.jetMultiplier = speedModifiers?.jetMultiplier ?? 1;
    this.accuracyMultiplier = speedModifiers?.accuracyMultiplier ?? 1;

    this.rect = scene.add.rectangle(
      x,
      y,
      playerCfg.playerWidth,
      playerCfg.playerHeight,
      0x000000,
      0
    );
    scene.physics.add.existing(this.rect, false);

    this.body = this.rect.body as Phaser.Physics.Arcade.Body;
    this.body.setSize(playerCfg.bodyWidth, playerCfg.bodyHeight, false);
    this.body.setOffset(
      (playerCfg.playerWidth - playerCfg.bodyWidth) / 2,
      playerCfg.playerHeight - playerCfg.bodyHeight
    );
    this.body.setDrag(0, 0);
    this.body.setAcceleration(0, 0);
    this.body.setCollideWorldBounds(true);
    this.body.reset(x, y);

    this.avatar = new SoldierAvatar(scene, x, y, palette);
    this.avatar.setWeaponVisual(this.getActiveWeaponState().weaponId);
    this.syncVisuals();
  }

  /** Updates the configured starter primary weapon (used when player chooses loadout in menu). */
  setStarterPrimary(primaryId: FirearmWeaponDefinition['id'] | null): void {
    this.starterPrimary = primaryId;
    this.primarySlot = primaryId ? createWeaponSlotState(primaryId) : null;
    this.secondarySlot = createWeaponSlotState(weaponsCatalog.defaultSecondary);
    this.activeSlotKind = this.primarySlot ? 'primary' : 'secondary';
    this.avatar.setWeaponVisual(this.getActiveWeaponState().weaponId);
  }

  /** Attaches solid ground reference used to prevent uncrouching into low ceilings. */
  setGroundLayer(layer: Phaser.Tilemaps.TilemapLayer): void {
    this.groundLayer = layer;
  }

  /** Enables a compact overhead health bar (used for bots and dummy). */
  enableOverheadHealthBar(): void {
    if (this.healthBg) {
      return;
    }
    const barW = 30;
    const barH = 4;
    const barY = -gameConfig.player.playerHeight / 2 - 20;
    this.healthBg = this.scene.add
      .rectangle(0, barY, barW, barH, parseHexColor('#0d1117'))
      .setOrigin(0.5, 0.5)
      .setStrokeStyle(1, parseHexColor('#141619'));
    this.healthFill = this.scene.add
      .rectangle(-barW / 2 + 1, barY, barW - 2, barH - 2, parseHexColor('#22c55e'))
      .setOrigin(0, 0.5);
    this.avatar.root.add([this.healthBg, this.healthFill]);
    this.syncHealthBar();
  }

  isAlive(): boolean {
    return this.alive && this.health > 0;
  }

  /** Returns the active gun state (falls back to secondary if primary slot is empty). */
  getActiveWeaponState(): WeaponSlotState {
    if (this.activeSlotKind === 'primary' && this.primarySlot) {
      return this.primarySlot;
    }
    this.activeSlotKind = 'secondary';
    return this.secondarySlot;
  }

  /** Swaps between primary and secondary slots if primary is occupied. */
  swapWeapon(): boolean {
    if (!this.primarySlot) {
      return false;
    }
    const current = this.getActiveWeaponState();
    current.isReloading = false;
    current.reloadRemaining = 0;
    current.burstRemaining = 0;
    current.burstIndex = 0;
    current.burstTimer = 0;
    this.spreadBonus = 0;
    this.recoilKickDeg = 0;

    this.activeSlotKind =
      this.activeSlotKind === 'primary' ? 'secondary' : 'primary';
    this.avatar.setWeaponVisual(this.getActiveWeaponState().weaponId);
    return true;
  }

  /** Computes current full-cone spread in degrees (clamped to weapon maxSpread & 45° hard limit). */
  getCurrentSpreadDeg(def?: FirearmWeaponDefinition): number {
    const weapon = def ?? getFirearmDefinition(this.getActiveWeaponState().weaponId);
    const {
      hardSpreadLimitDeg,
      runSpreadMultiplier,
      airSpreadMultiplier
    } = gameConfig.combat;

    const isAirOrThrust = !this.body.blocked.down || this.isThrusting;
    const isRunning =
      this.body.blocked.down &&
      Math.abs(this.body.velocity.x) > 10 &&
      !this.isCrouching;

    const moveMult = isAirOrThrust
      ? airSpreadMultiplier
      : isRunning
        ? runSpreadMultiplier
        : 1;

    const raw = weapon.baseSpread * moveMult + this.spreadBonus;
    const playerClamped = Phaser.Math.Clamp(
      raw,
      0,
      Math.min(hardSpreadLimitDeg, weapon.maxSpread)
    );
    return Math.min(
      hardSpreadLimitDeg,
      playerClamped / Math.max(0.05, this.accuracyMultiplier)
    );
  }

  /** Returns aimAngle pitched upward by active visual recoilKickDeg. */
  getEffectiveAimAngle(): number {
    const pitchSign = Math.cos(this.aimAngle) >= 0 ? -1 : 1;
    return this.aimAngle + pitchSign * Phaser.Math.DegToRad(this.recoilKickDeg);
  }

  /** Applies horizontal + vertical body push opposite to the shot direction (1.5x while airborne). */
  applyRecoilPush(shotAngle: number, pushStrength: number): void {
    if (pushStrength <= 0) {
      return;
    }
    const airMult = this.body.blocked.down
      ? 1
      : gameConfig.combat.airRecoilPushMultiplier;
    const push = pushStrength * airMult;
    this.recoilVelX += -Math.cos(shotAngle) * push;
    this.body.setVelocityY(this.body.velocity.y - Math.sin(shotAngle) * push);
  }

  /** Switches explicitly to a specific slot kind if present. */
  selectWeaponSlot(kind: 'primary' | 'secondary'): boolean {
    if (kind === 'primary' && !this.primarySlot) {
      return false;
    }
    if (this.activeSlotKind === kind) {
      return true;
    }
    return this.swapWeapon();
  }

  /**
   * Weapon pickup rule:
   * - Picking up a primary replaces the primary slot; secondary replaces secondary.
   * - Picking up a weapon already carried refills its ammo (+reserve).
   * - Dropped weapons on death carry their remaining ammo/reserve into the slot.
   */
  giveWeaponPickup(
    weaponId: WeaponId,
    ammoOverride?: number,
    reserveOverride?: number
  ): boolean {
    const def = getFirearmDefinition(weaponId);
    const targetSlot =
      def.class === 'primary' ? this.primarySlot : this.secondarySlot;

    if (targetSlot && targetSlot.weaponId === def.id) {
      const hasFullMag = targetSlot.ammo >= def.mag;
      const hasFullReserve =
        def.infiniteReserve || targetSlot.reserve >= def.reserve;
      if (hasFullMag && hasFullReserve && !targetSlot.isReloading) {
        return false;
      }

      if (ammoOverride !== undefined) {
        const added = Math.max(0, ammoOverride);
        const magRoom = def.mag - targetSlot.ammo;
        const toMag = Math.min(magRoom, added);
        targetSlot.ammo += toMag;
        if (!targetSlot.infiniteReserve) {
          targetSlot.reserve += added - toMag + (reserveOverride ?? 0);
        }
      } else {
        targetSlot.ammo = def.mag;
        if (!targetSlot.infiniteReserve) {
          targetSlot.reserve = Math.max(targetSlot.reserve, def.reserve);
        }
      }
      targetSlot.isReloading = false;
      targetSlot.reloadRemaining = 0;
      return true;
    }

    const freshSlot = createWeaponSlotState(
      def.id,
      ammoOverride,
      reserveOverride
    );
    if (def.class === 'primary') {
      const hadNoPrimary = !this.primarySlot;
      this.primarySlot = freshSlot;
      if (hadNoPrimary || this.activeSlotKind === 'primary') {
        this.activeSlotKind = 'primary';
      }
    } else {
      this.secondarySlot = freshSlot;
    }

    this.avatar.setWeaponVisual(this.getActiveWeaponState().weaponId);
    return true;
  }

  /** Returns total remaining rounds (mag + reserve) for the active weapon, or Infinity. */
  getSlotTotalAmmo(slot: WeaponSlotState): number {
    return slot.infiniteReserve ? Number.POSITIVE_INFINITY : slot.ammo + slot.reserve;
  }

  /** Returns the world-space physics body hitbox. */
  getBodyBounds(out = new Phaser.Geom.Rectangle()): Phaser.Geom.Rectangle {
    return out.setTo(
      this.body.x,
      this.body.y,
      this.body.width,
      this.body.height
    );
  }

  /** Returns the world-space headshot hitbox (top `headHeight` = 8 px of the body box). */
  getHeadshotBounds(out = new Phaser.Geom.Rectangle()): Phaser.Geom.Rectangle {
    return out.setTo(
      this.body.x,
      this.body.y,
      this.body.width,
      Math.min(this.body.height, gameConfig.player.headHeight)
    );
  }

  /** Returns the world-space shoulder pivot for aiming calculations. */
  getShoulderWorldPosition(
    out = new Phaser.Math.Vector2()
  ): Phaser.Math.Vector2 {
    const scale =
      gameConfig.player.playerHeight / avatarsConfig.shared.baseHeight;
    const signX = Math.cos(this.aimAngle) < 0 ? -1 : 1;
    const crouchDrop = this.isCrouching ? gameConfig.player.crouchUpperBodyY : 0;
    return out.set(
      this.rect.x + signX * gameConfig.player.shoulderOffsetX * scale,
      this.rect.y + (gameConfig.player.shoulderOffsetY + crouchDrop) * scale
    );
  }

  /** Applies damage visuals and updates the overhead bar (orchestrated by DamageSystem). */
  applyHitEffects(): void {
    this.syncHealthBar();
    this.avatar.playHurt();
  }

  /** Transitions the actor into the dead state (orchestrated by DamageSystem). */
  markDead(): void {
    this.alive = false;
    this.health = 0;
    this.isThrusting = false;
    this.spawnProtectionRemaining = 0;
    this.body.setVelocity(0, 0);
    this.body.setAllowGravity(true);
    this.syncHealthBar();
    this.avatar.root.setAlpha(1);
    this.avatar.playDeath();
  }

  /** Updates spawn-protection timer and blinking sprite feedback. */
  updateSpawnProtection(dt: number): void {
    if (!this.alive || this.spawnProtectionRemaining <= 0) {
      return;
    }

    this.spawnProtectionRemaining = Math.max(0, this.spawnProtectionRemaining - dt);
    if (this.spawnProtectionRemaining <= 0) {
      this.blinkAccumulatorMs = 0;
      this.blinkVisible = true;
      this.avatar.root.setAlpha(1);
      return;
    }

    this.blinkAccumulatorMs += dt * 1000;
    if (this.blinkAccumulatorMs >= gameConfig.combat.spawnBlinkIntervalMs) {
      this.blinkAccumulatorMs = 0;
      this.blinkVisible = !this.blinkVisible;
      this.avatar.root.setAlpha(this.blinkVisible ? 1 : 0.28);
    }
  }

  /** Applies one frame of InputState to crouch, movement, jumping, jetpack, fuel, and swap. */
  update(input: InputState, dt: number): void {
    if (!this.isAlive()) {
      this.body.setVelocityX(0);
      return;
    }

    this.updateSpawnProtection(dt);
    this.meleeCooldown = Math.max(0, this.meleeCooldown - dt);
    this.grenadeCooldown = Math.max(0, this.grenadeCooldown - dt);
    this.shotConeFlashTimer = Math.max(0, this.shotConeFlashTimer - dt);

    if (input.swap) {
      this.swapWeapon();
    }

    const activeDef = getFirearmDefinition(this.getActiveWeaponState().weaponId);
    this.recoilKickDeg = Math.max(
      0,
      this.recoilKickDeg - activeDef.recoilRecovery * dt
    );
    this.recoilVelX *= Math.exp(-gameConfig.combat.recoilDampingPerSec * dt);
    if (Math.abs(this.recoilVelX) < 1) {
      this.recoilVelX = 0;
    }

    const { player: playerCfg, jetpack: jetCfg } = gameConfig;
    const grounded = this.body.blocked.down;
    if (grounded) {
      this.lastSafeX = this.rect.x;
      this.lastSafeY = this.rect.y;
    }

    const wantsCrouch = input.crouch && !input.jet;
    this.applyCrouchState(wantsCrouch);

    this.aimAngle = input.aimAngle;
    const baseMoveSpeed = this.isCrouching
      ? playerCfg.crouchRunSpeed
      : playerCfg.runSpeed;
    this.body.setVelocityX(
      input.moveX * baseMoveSpeed * this.moveMultiplier + this.recoilVelX
    );

    if (input.jump && grounded && !this.isCrouching) {
      this.body.setVelocityY(-playerCfg.jumpVelocity);
    }

    const canThrust = input.jet && this.fuel > 0;
    const effectiveMaxRise = jetCfg.maxRiseSpeed * this.jetMultiplier;
    const effectiveThrust = jetCfg.thrust * this.jetMultiplier;
    if (canThrust) {
      this.isThrusting = true;
      this.timeSinceThrust = 0;
      this.fuel = Math.max(0, this.fuel - jetCfg.burnRate * dt);

      if (this.body.velocity.y < -effectiveMaxRise) {
        this.body.setAllowGravity(true);
      } else {
        this.body.setAllowGravity(false);
        const nextVy = Math.max(
          -effectiveMaxRise,
          this.body.velocity.y - effectiveThrust * dt
        );
        this.body.setVelocityY(nextVy);
      }
    } else {
      this.isThrusting = false;
      this.body.setAllowGravity(true);
      this.timeSinceThrust += dt;

      if (this.timeSinceThrust >= jetCfg.refillDelay) {
        const refillRate = grounded
          ? jetCfg.groundRefillRate
          : jetCfg.airRefillRate;
        this.fuel = Math.min(jetCfg.maxFuel, this.fuel + refillRate * dt);
      }
    }

    this.fuel = Math.min(this.fuel, jetCfg.maxFuel);
  }

  /** Respawns the actor with full health, fuel, starter loadout, and optional spawn protection. */
  respawn(x: number, y: number, spawnProtectionSeconds = 0): void {
    this.alive = true;
    this.health = this.maxHealth;
    this.lastAttackerId = null;
    this.respawnTimer = 0;
    this.spawnProtectionRemaining = spawnProtectionSeconds;
    this.blinkAccumulatorMs = 0;
    this.blinkVisible = true;
    this.meleeCooldown = 0;
    this.grenadeCooldown = 0;
    this.spreadBonus = 0;
    this.recoilKickDeg = 0;
    this.recoilVelX = 0;
    this.shotConeFlashTimer = 0;

    this.primarySlot = this.starterPrimary
      ? createWeaponSlotState(this.starterPrimary)
      : null;
    this.secondarySlot = createWeaponSlotState(weaponsCatalog.defaultSecondary);
    this.activeSlotKind = this.primarySlot ? 'primary' : 'secondary';
    this.grenades = gameConfig.player.defaultGrenades;

    this.applyCrouchState(false, true);
    this.rect.setPosition(x, y);
    this.body.reset(x, y);
    this.body.setAllowGravity(true);
    this.lastSafeX = x;
    this.lastSafeY = y;

    this.fuel = gameConfig.jetpack.maxFuel;
    this.timeSinceThrust = gameConfig.jetpack.refillDelay;
    this.isThrusting = false;

    this.avatar.reset();
    this.avatar.setWeaponVisual(this.getActiveWeaponState().weaponId);
    this.syncHealthBar();
    this.syncVisuals();
  }

  /** Syncs the layered SoldierAvatar after physics steps so it never lags a frame. */
  syncVisuals(): void {
    this.avatar.updateVisuals(
      this.rect.x,
      this.rect.y,
      this.getEffectiveAimAngle(),
      this.body.velocity.x,
      this.body.velocity.y,
      this.body.blocked.down,
      this.isThrusting,
      this.isCrouching
    );
  }

  /** Refreshes the overhead health bar if enabled. */
  syncHealthBar(): void {
    if (!this.healthFill || !this.healthBg) {
      return;
    }
    const ratio = Phaser.Math.Clamp(this.health / this.maxHealth, 0, 1);
    this.healthFill.scaleX = ratio;
    this.healthFill.setFillStyle(
      parseHexColor(ratio <= 0.3 ? '#ef4444' : '#22c55e')
    );
    const visible = this.isAlive();
    this.healthBg.setVisible(visible);
    this.healthFill.setVisible(visible);
  }

  destroy(): void {
    this.avatar.destroy();
    this.rect.destroy();
  }

  private applyCrouchState(wantsCrouch: boolean, force = false): void {
    const nextCrouch =
      wantsCrouch || (!force && this.isCrouching && !this.canStandUp());
    if (nextCrouch === this.isCrouching) {
      return;
    }

    const { playerWidth, playerHeight, bodyWidth, bodyHeight, crouchBodyHeight } =
      gameConfig.player;
    this.isCrouching = nextCrouch;

    const targetHeight = nextCrouch ? crouchBodyHeight : bodyHeight;
    const offsetX = (playerWidth - bodyWidth) / 2;
    const offsetY = playerHeight - targetHeight;

    this.body.setSize(bodyWidth, targetHeight, false);
    this.body.setOffset(offsetX, offsetY);
    this.body.y = this.rect.y - playerHeight / 2 + offsetY;
  }

  private canStandUp(): boolean {
    if (!this.groundLayer) {
      return true;
    }
    const { bodyHeight, crouchBodyHeight } = gameConfig.player;
    const extraHeight = bodyHeight - crouchBodyHeight;
    if (extraHeight <= 0) {
      return true;
    }

    const checkTop = this.body.y - extraHeight;
    const blocking = this.groundLayer
      .getTilesWithinWorldXY(
        this.body.x + 1,
        checkTop,
        this.body.width - 2,
        extraHeight,
        { isColliding: true }
      )
      .some((tile) => tile.index > 0);
    return !blocking;
  }
}
