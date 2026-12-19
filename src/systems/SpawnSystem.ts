import Phaser from 'phaser';
import { gameConfig } from '../data/config';
import { Actor } from '../entities/Actor';
import { GAME_EVENTS } from './GameEvents';

export interface SpawnPoint {
  x: number;
  y: number;
}

/**
 * Manages delayed respawning (3s) at the map spawn point farthest from living
 * enemies and grants blinking spawn protection (1.5s) on respawn.
 */
export class SpawnSystem {
  private readonly pendingRespawns = new Set<string>();

  constructor(
    private readonly spawns: readonly SpawnPoint[],
    private readonly events: Phaser.Events.EventEmitter
  ) {}

  /** Ticks respawn timers for dead actors and spawns them at the safest spawn point. */
  update(actors: readonly Actor[], dt: number): void {
    const { respawnDelaySeconds, spawnProtectionSeconds } = gameConfig.combat;

    for (const actor of actors) {
      if (actor.isAlive()) {
        this.pendingRespawns.delete(actor.id);
        continue;
      }

      if (!this.pendingRespawns.has(actor.id)) {
        this.pendingRespawns.add(actor.id);
        actor.respawnTimer = respawnDelaySeconds;
        continue;
      }

      actor.respawnTimer -= dt;
      if (actor.respawnTimer <= 0) {
        this.pendingRespawns.delete(actor.id);
        const point = this.pickFarthestSpawn(actor, actors);
        actor.respawn(point.x, point.y, spawnProtectionSeconds);

        this.events.emit(GAME_EVENTS.ACTOR_RESPAWN, {
          actor,
          x: point.x,
          y: point.y,
          spawnProtectionSeconds
        });
      }
    }
  }

  /** Selects the spawn point whose nearest alive enemy is farthest away. */
  pickFarthestSpawn(actor: Actor, actors: readonly Actor[]): SpawnPoint {
    if (this.spawns.length === 0) {
      return { x: gameConfig.player.spawnX, y: gameConfig.player.spawnY };
    }
    if (this.spawns.length === 1) {
      return this.spawns[0];
    }

    const enemies = actors.filter(
      (other) => other.id !== actor.id && other.isAlive()
    );
    if (enemies.length === 0) {
      return this.spawns[Phaser.Math.Between(0, this.spawns.length - 1)];
    }

    let bestSpawn = this.spawns[0];
    let bestMinDist = -1;

    for (const sp of this.spawns) {
      let minDist = Infinity;
      for (const enemy of enemies) {
        const d = Math.hypot(sp.x - enemy.rect.x, sp.y - enemy.rect.y);
        if (d < minDist) {
          minDist = d;
        }
      }
      if (minDist > bestMinDist) {
        bestMinDist = minDist;
        bestSpawn = sp;
      }
    }

    return bestSpawn;
  }
}
