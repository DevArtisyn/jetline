import Phaser from 'phaser';
import { WeaponId } from '../data/weapons';
import { Actor } from '../entities/Actor';

export const GAME_EVENTS = {
  ACTOR_DAMAGE: 'actor:damage',
  ACTOR_KILL: 'actor:kill',
  ACTOR_RESPAWN: 'actor:respawn',
  PICKUP_COLLECTED: 'pickup:collected',
  WEAPON_FIRED: 'weapon:fired'
} as const;

export type PickupKind = 'health' | 'fuel' | 'grenade' | WeaponId;

export interface ActorDamageEvent {
  victim: Actor;
  attacker: Actor | null;
  baseDamage: number;
  finalDamage: number;
  isHeadshot: boolean;
  remainingHealth: number;
}

export interface ActorKillEvent {
  victim: Actor;
  killer: Actor | null;
  isHazard: boolean;
  droppedWeaponId: WeaponId;
  droppedAmmo: number;
  droppedReserve: number;
  deathX: number;
  deathY: number;
}

export interface ActorRespawnEvent {
  actor: Actor;
  x: number;
  y: number;
  spawnProtectionSeconds: number;
}

export interface PickupCollectedEvent {
  actor: Actor;
  kind: PickupKind;
  x: number;
  y: number;
  isDrop: boolean;
  summary: string;
}

export interface WeaponFiredEvent {
  actor: Actor;
  weaponId: WeaponId;
  x: number;
  y: number;
  hearingRadius: number;
  silenced: boolean;
}

/** Creates a shared Phaser EventEmitter for combat, spawn, sound, and pickup events. */
export function createGameEventBus(): Phaser.Events.EventEmitter {
  return new Phaser.Events.EventEmitter();
}
