import { gameConfig } from '../data/config';

export interface GrenadeAimInputSample {
  rmbDown: boolean;
  rmbJustPressed: boolean;
  gDown: boolean;
  gJustPressed: boolean;
  cancelPressed: boolean;
  swapPressed: boolean;
  alive: boolean;
  grenades: number;
  grenadeCooldown: number;
  weaponHasScope: boolean;
}

export interface GrenadeAimStepResult {
  aiming: boolean;
  holdTime: number;
  shouldThrow: boolean;
  throwHoldTime: number;
  cancelled: boolean;
  noGrenadesAlert: boolean;
  chargeRatio: number;
}

/**
 * State machine managing grenade aiming start (RMB on scopeless gun or G on any gun),
 * charge timing, release-to-throw, and cancel on Esc/R/swap/death/0-grenades.
 */
export class GrenadeAimController {
  aiming = false;
  holdTime = 0;
  source: 'rmb' | 'g' | null = null;
  private blockedUntilRelease = false;

  reset(): void {
    this.aiming = false;
    this.holdTime = 0;
    this.source = null;
    this.blockedUntilRelease = false;
  }

  step(sample: GrenadeAimInputSample, dt: number): GrenadeAimStepResult {
    const chargeTime = Math.max(0.01, gameConfig.combat.grenade.chargeTime);
    let shouldThrow = false;
    let throwHoldTime = 0;
    let cancelled = false;
    let noGrenadesAlert = false;

    if (
      !sample.alive ||
      sample.grenades <= 0 ||
      sample.swapPressed
    ) {
      if (this.aiming) {
        cancelled = true;
      }
      this.aiming = false;
      this.holdTime = 0;
      this.source = null;
    }

    if (this.aiming) {
      if (sample.cancelPressed) {
        this.aiming = false;
        this.holdTime = 0;
        this.source = null;
        this.blockedUntilRelease = true;
        cancelled = true;
      } else {
        const stillHeld =
          this.source === 'rmb' ? sample.rmbDown : sample.gDown;
        if (!stillHeld) {
          shouldThrow = true;
          throwHoldTime = this.holdTime;
          this.aiming = false;
          this.holdTime = 0;
          this.source = null;
        } else {
          this.holdTime += dt;
        }
      }
    } else {
      if (this.blockedUntilRelease) {
        if (!sample.rmbDown && !sample.gDown) {
          this.blockedUntilRelease = false;
        }
      } else {
        const wantsG = sample.gDown;
        const wantsRmb = !sample.weaponHasScope && sample.rmbDown;

        if (wantsG || wantsRmb) {
          if (sample.grenades <= 0) {
            if (
              sample.gJustPressed ||
              (!sample.weaponHasScope && sample.rmbJustPressed)
            ) {
              noGrenadesAlert = true;
            }
          } else if (sample.grenadeCooldown <= 0) {
            this.aiming = true;
            this.holdTime = 0;
            this.source = wantsG ? 'g' : 'rmb';
          }
        }
      }
    }

    const chargeRatio = this.aiming
      ? Math.min(1, Math.max(0, this.holdTime / chargeTime))
      : 0;

    return {
      aiming: this.aiming,
      holdTime: this.holdTime,
      shouldThrow,
      throwHoldTime,
      cancelled,
      noGrenadesAlert,
      chargeRatio
    };
  }
}
