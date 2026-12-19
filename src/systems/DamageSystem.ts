import Phaser from 'phaser';
import { gameConfig } from '../data/config';
import { Actor } from '../entities/Actor';
import { GAME_EVENTS } from './GameEvents';

/**
 * Handles weapon damage, headshots (top 8 px of body box with headMult),
 * hazard deaths, kill/death accounting, and emits damage/kill events.
 */
export class DamageSystem {
  constructor(private readonly events: Phaser.Events.EventEmitter) {}

  /** Applies weapon damage to a living, unprotected actor. Returns true if damage landed. */
  applyDamage(
    victim: Actor,
    baseDamage: number,
    isHeadshot: boolean,
    attacker: Actor | null,
    headMult = gameConfig.combat.headshotMultiplier
  ): boolean {
    if (!victim.isAlive() || victim.spawnProtectionRemaining > 0) {
      return false;
    }

    const multiplier = isHeadshot ? headMult : 1;
    const finalDamage = Math.round(baseDamage * multiplier);

    victim.health = Math.max(0, victim.health - finalDamage);
    victim.lastAttackerId = attacker?.id ?? null;
    victim.applyHitEffects();

    this.events.emit(GAME_EVENTS.ACTOR_DAMAGE, {
      victim,
      attacker,
      baseDamage,
      finalDamage,
      isHeadshot,
      remainingHealth: victim.health
    });

    if (victim.health <= 0) {
      this.killActor(victim, attacker, false);
    }

    return true;
  }

  /** Kills an actor immediately from a map hazard or kill pit (bypasses spawn protection). */
  applyHazardKill(victim: Actor): boolean {
    if (!victim.isAlive()) {
      return false;
    }
    this.killActor(victim, null, true);
    return true;
  }

  private killActor(
    victim: Actor,
    killer: Actor | null,
    isHazard: boolean
  ): void {
    const activeSlot = victim.getActiveWeaponState();
    const droppedWeaponId = activeSlot.weaponId;
    const droppedAmmo = activeSlot.ammo;
    const droppedReserve = activeSlot.infiniteReserve ? 0 : activeSlot.reserve;
    const deathX = isHazard ? victim.lastSafeX : victim.rect.x;
    const deathY = isHazard ? victim.lastSafeY : victim.rect.y;

    victim.markDead();
    victim.deaths += 1;

    if (killer && killer.id !== victim.id) {
      killer.kills += 1;
    }

    this.events.emit(GAME_EVENTS.ACTOR_KILL, {
      victim,
      killer: killer && killer.id !== victim.id ? killer : null,
      isHazard,
      droppedWeaponId,
      droppedAmmo,
      droppedReserve,
      deathX,
      deathY
    });
  }
}
