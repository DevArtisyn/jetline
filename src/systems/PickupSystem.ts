import Phaser from 'phaser';
import { gameConfig, parseHexColor } from '../data/config';
import { drawWeaponShape } from '../data/weaponArt';
import {
  ALL_WEAPON_IDS,
  getFirearmDefinition,
  getWeaponDefinition,
  WeaponId
} from '../data/weapons';
import { Actor } from '../entities/Actor';
import { MapPoint } from '../maps/SkyreachMap';
import { ActorKillEvent, GAME_EVENTS, PickupKind } from './GameEvents';

export interface ActivePickupInfo {
  id: string;
  kind: PickupKind;
  isWeapon: boolean;
  weaponId?: WeaponId;
  x: number;
  y: number;
}

interface ManagedPickup {
  id: string;
  kind: PickupKind;
  x: number;
  baseY: number;
  respawnSeconds: number;
  respawnRemaining: number;
  isDrop: boolean;
  despawnRemaining: number;
  ammoOverride?: number;
  reserveOverride?: number;
  active: boolean;
  container: Phaser.GameObjects.Container;
  iconGroup: Phaser.GameObjects.Graphics;
  label: Phaser.GameObjects.Text;
  cooldownRing: Phaser.GameObjects.Graphics;
  cooldownText: Phaser.GameObjects.Text;
}

const WEAPON_ID_SET = new Set<string>(ALL_WEAPON_IDS);

function resolvePickupKind(pt: MapPoint): PickupKind | null {
  const rawKind =
    typeof pt.properties.kind === 'string' ? pt.properties.kind : '';
  if (rawKind === 'weapon') {
    const rawWeapon =
      typeof pt.properties.weapon === 'string' ? pt.properties.weapon : '';
    if (WEAPON_ID_SET.has(rawWeapon) && rawWeapon !== 'cleaver') {
      return rawWeapon as WeaponId;
    }
    return null;
  }
  if (rawKind === 'health' || rawKind === 'fuel' || rawKind === 'grenade') {
    return rawKind;
  }
  if (WEAPON_ID_SET.has(rawKind) && rawKind !== 'cleaver') {
    return rawKind as WeaponId;
  }
  return null;
}

function getPickupRespawnSeconds(kind: PickupKind, propRespawn?: unknown): number {
  const configured = gameConfig.pickups.respawns[kind];
  if (configured !== undefined) {
    return configured;
  }
  if (typeof propRespawn === 'number' && propRespawn > 0) {
    return propRespawn;
  }
  return 20;
}

/**
 * Spawns map pickups (health, fuel, grenades, and the 9 weapon spawns),
 * spawns dropped weapons on death keeping remaining ammo/reserve,
 * manages respawn/despawn timers, and emits pickup events via EventEmitter.
 */
export class PickupSystem {
  private readonly items: ManagedPickup[] = [];
  private readonly scratchBounds = new Phaser.Geom.Rectangle();
  private dropCounter = 0;

  constructor(
    private readonly scene: Phaser.Scene,
    mapPickups: readonly MapPoint[],
    private readonly events: Phaser.Events.EventEmitter
  ) {
    for (const pt of mapPickups) {
      const kind = resolvePickupKind(pt);
      if (!kind) {
        continue;
      }
      this.createPickup({
        id: pt.name || `pickup_${this.items.length}`,
        kind,
        x: pt.x,
        y: pt.y,
        respawnSeconds: getPickupRespawnSeconds(kind, pt.properties.respawn),
        isDrop: false
      });
    }

    this.events.on(GAME_EVENTS.ACTOR_KILL, this.handleActorKill);
  }

  private readonly handleActorKill = (payload: ActorKillEvent): void => {
    this.dropCounter += 1;
    this.createPickup({
      id: `drop_${this.dropCounter}`,
      kind: payload.droppedWeaponId,
      x: payload.deathX,
      y: payload.deathY,
      respawnSeconds: 0,
      isDrop: true,
      ammoOverride: payload.droppedAmmo,
      reserveOverride: payload.droppedReserve
    });
  };

  /** Lists currently active pickups for AI navigation and test verification. */
  getActivePickups(): ActivePickupInfo[] {
    return this.items
      .filter((item) => item.active)
      .map((item) => {
        const isWeapon = WEAPON_ID_SET.has(item.kind);
        return {
          id: item.id,
          kind: item.kind,
          isWeapon,
          weaponId: isWeapon ? (item.kind as WeaponId) : undefined,
          x: item.x,
          y: item.baseY
        };
      });
  }

  /** Returns all map-placed pickups (active or respawning) for verification tests. */
  getMapPickupsSnapshot(): Array<{
    id: string;
    kind: PickupKind;
    x: number;
    y: number;
    respawnSeconds: number;
    respawnRemaining: number;
    active: boolean;
  }> {
    return this.items
      .filter((i) => !i.isDrop)
      .map((i) => ({
        id: i.id,
        kind: i.kind,
        x: i.x,
        y: i.baseY,
        respawnSeconds: i.respawnSeconds,
        respawnRemaining: i.respawnRemaining,
        active: i.active
      }));
  }

  /** Updates bob animation, timers, and actor overlap collection. */
  update(actors: readonly Actor[], elapsedSec: number, dt: number): void {
    const { collectRadius, bobAmplitudePx, bobSpeed } = gameConfig.pickups;

    for (let i = this.items.length - 1; i >= 0; i--) {
      const item = this.items[i];

      if (item.isDrop) {
        item.despawnRemaining -= dt;
        if (item.despawnRemaining <= 0 || !item.active) {
          item.container.destroy();
          this.items.splice(i, 1);
          continue;
        }
      } else if (!item.active) {
        item.respawnRemaining -= dt;
        if (item.respawnRemaining <= 0) {
          this.setItemActive(item, true);
        } else {
          item.cooldownText.setText(`${Math.ceil(item.respawnRemaining)}s`);
          continue;
        }
      }

      if (!item.active) {
        continue;
      }

      const bob = Math.sin(elapsedSec * bobSpeed + i * 0.7) * bobAmplitudePx;
      item.iconGroup.setY(bob);
      item.label.setY(-14 + bob);

      for (const actor of actors) {
        if (!actor.isAlive() || actor.kind === 'dummy') {
          continue;
        }
        const bounds = actor.getBodyBounds(this.scratchBounds);
        const cx = Phaser.Math.Clamp(item.x, bounds.x, bounds.right);
        const cy = Phaser.Math.Clamp(item.baseY, bounds.y, bounds.bottom);
        const dist = Math.hypot(item.x - cx, item.baseY - cy);

        if (dist <= collectRadius && this.tryApplyPickup(actor, item)) {
          if (item.isDrop) {
            item.active = false;
            item.container.destroy();
            this.items.splice(i, 1);
          } else {
            this.setItemActive(item, false);
            item.respawnRemaining = item.respawnSeconds;
            item.cooldownText.setText(`${Math.ceil(item.respawnRemaining)}s`);
          }
          break;
        }
      }
    }
  }

  private tryApplyPickup(actor: Actor, item: ManagedPickup): boolean {
    const cfg = gameConfig.pickups;
    let summary = '';

    if (item.kind === 'health') {
      if (actor.health >= actor.maxHealth) {
        return false;
      }
      const gained = Math.min(cfg.healthAmount, actor.maxHealth - actor.health);
      actor.health += gained;
      actor.syncHealthBar();
      summary = `+${Math.round(gained)} HP`;
    } else if (item.kind === 'fuel') {
      const maxFuel = gameConfig.jetpack.maxFuel;
      if (actor.fuel >= maxFuel) {
        return false;
      }
      actor.fuel = maxFuel;
      summary = 'FUEL FULL';
    } else if (item.kind === 'grenade') {
      if (actor.grenades >= gameConfig.player.maxGrenades) {
        return false;
      }
      actor.grenades = Math.min(
        gameConfig.player.maxGrenades,
        actor.grenades + cfg.grenadeAmount
      );
      summary = `+${cfg.grenadeAmount} GRENADE`;
    } else if (WEAPON_ID_SET.has(item.kind)) {
      const weaponId = item.kind as WeaponId;
      const def = getFirearmDefinition(weaponId);
      const slot =
        def.class === 'primary' ? actor.primarySlot : actor.secondarySlot;
      const alreadyOwned = Boolean(slot && slot.weaponId === def.id);
      const applied = actor.giveWeaponPickup(
        weaponId,
        item.ammoOverride,
        item.reserveOverride
      );
      if (!applied) {
        return false;
      }
      summary = alreadyOwned
        ? `${def.name.toUpperCase()} AMMO`
        : `+${def.name.toUpperCase()}`;
    } else {
      return false;
    }

    this.events.emit(GAME_EVENTS.PICKUP_COLLECTED, {
      actor,
      kind: item.kind,
      x: item.x,
      y: item.baseY,
      isDrop: item.isDrop,
      summary
    });
    return true;
  }

  private setItemActive(item: ManagedPickup, active: boolean): void {
    item.active = active;
    item.iconGroup.setVisible(active);
    item.label.setVisible(active);
    item.cooldownRing.setVisible(!active);
    item.cooldownText.setVisible(!active);
  }

  private createPickup(opts: {
    id: string;
    kind: PickupKind;
    x: number;
    y: number;
    respawnSeconds: number;
    isDrop: boolean;
    ammoOverride?: number;
    reserveOverride?: number;
  }): void {
    const container = this.scene.add.container(opts.x, opts.y).setDepth(16);

    const cooldownRing = this.scene.add.graphics();
    cooldownRing.lineStyle(1.5, 0x94a3b8, 0.55);
    cooldownRing.strokeCircle(0, 0, 10);
    cooldownRing.setVisible(false);

    const cooldownText = this.scene.add
      .text(0, -14, '', {
        fontFamily: 'monospace',
        fontSize: '9px',
        color: '#cbd5e1',
        backgroundColor: 'rgba(13, 17, 23, 0.72)',
        padding: { x: 2, y: 1 }
      })
      .setOrigin(0.5, 1)
      .setVisible(false);

    const iconGroup = this.drawPickupIcon(opts.kind, opts.isDrop);
    const labelText = this.getShortLabel(opts.kind);
    const label = this.scene.add
      .text(0, -14, labelText, {
        fontFamily: 'monospace',
        fontSize: '9px',
        fontStyle: 'bold',
        color: opts.isDrop ? '#fde047' : '#f8fafc',
        backgroundColor: 'rgba(13, 17, 23, 0.78)',
        padding: { x: 3, y: 1 }
      })
      .setOrigin(0.5, 1);

    container.add([cooldownRing, cooldownText, iconGroup, label]);

    this.items.push({
      id: opts.id,
      kind: opts.kind,
      x: opts.x,
      baseY: opts.y,
      respawnSeconds: opts.respawnSeconds,
      respawnRemaining: 0,
      isDrop: opts.isDrop,
      despawnRemaining: gameConfig.pickups.dropDespawnSeconds,
      ammoOverride: opts.ammoOverride,
      reserveOverride: opts.reserveOverride,
      active: true,
      container,
      iconGroup,
      label,
      cooldownRing,
      cooldownText
    });
  }

  private getShortLabel(kind: PickupKind): string {
    if (kind === 'health') return '+50 HP';
    if (kind === 'fuel') return 'FUEL';
    if (kind === 'grenade') return 'GREN';
    return getWeaponDefinition(kind as WeaponId).name.toUpperCase();
  }

  private drawPickupIcon(
    kind: PickupKind,
    isDrop: boolean
  ): Phaser.GameObjects.Graphics {
    const g = this.scene.add.graphics();
    const outline = parseHexColor('#141619');
    g.lineStyle(2, outline, 1);

    if (kind === 'health') {
      g.fillStyle(0xf8fafc, 1);
      g.fillRoundedRect(-9, -7, 18, 14, 2);
      g.strokeRoundedRect(-9, -7, 18, 14, 2);
      g.fillStyle(0xef4444, 1);
      g.fillRect(-2, -5, 4, 10);
      g.fillRect(-5, -2, 10, 4);
      return g;
    }

    if (kind === 'fuel') {
      g.fillStyle(0xf59e0b, 1);
      g.fillRoundedRect(-7, -9, 14, 18, 2);
      g.strokeRoundedRect(-7, -9, 14, 18, 2);
      g.fillStyle(0xfde047, 1);
      g.fillRect(-4, -3, 8, 6);
      return g;
    }

    if (kind === 'grenade') {
      g.fillStyle(0x4d7c0f, 1);
      g.fillCircle(0, 1, 7);
      g.strokeCircle(0, 1, 7);
      g.fillStyle(0xfacc15, 1);
      g.fillRect(-2, -8, 4, 4);
      g.strokeRect(-2, -8, 4, 4);
      return g;
    }

    if (isDrop) {
      g.fillStyle(0x0f172a, 0.72);
      g.fillCircle(0, 0, 12);
      g.lineStyle(1.5, 0xfde047, 0.9);
      g.strokeCircle(0, 0, 12);
    }
    drawWeaponShape(g, kind as WeaponId, 0.9, -7, 1);
    return g;
  }

  destroy(): void {
    this.events.off(GAME_EVENTS.ACTOR_KILL, this.handleActorKill);
    for (const item of this.items) {
      item.container.destroy();
    }
    this.items.length = 0;
  }
}
