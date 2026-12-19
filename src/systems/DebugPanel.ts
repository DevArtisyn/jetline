import Phaser from 'phaser';
import { gameConfig, GameConfigData } from '../data/config';

interface TuningField {
  label: string;
  step: number;
  min: number;
  get: () => number;
  set: (value: number) => void;
}

/**
 * Lightweight DOM overlay (toggled with F1) for live-tuning physics and jetpack values.
 */
export class DebugPanel {
  private readonly container: HTMLDivElement;
  private readonly inputs: Array<{ field: TuningField; input: HTMLInputElement }> =
    [];
  private readonly defaults: GameConfigData;
  private visible = false;

  constructor(private readonly scene: Phaser.Scene) {
    this.defaults = structuredClone(gameConfig);

    const fields: TuningField[] = [
      {
        label: 'Gravity Y',
        step: 25,
        min: 0,
        get: () => gameConfig.physics.gravityY,
        set: (v) => {
          gameConfig.physics.gravityY = v;
          this.scene.physics.world.gravity.y = v;
        }
      },
      {
        label: 'Run Speed',
        step: 10,
        min: 0,
        get: () => gameConfig.player.runSpeed,
        set: (v) => {
          gameConfig.player.runSpeed = v;
        }
      },
      {
        label: 'Jump Velocity',
        step: 10,
        min: 0,
        get: () => gameConfig.player.jumpVelocity,
        set: (v) => {
          gameConfig.player.jumpVelocity = v;
        }
      },
      {
        label: 'Jet Thrust',
        step: 25,
        min: 0,
        get: () => gameConfig.jetpack.thrust,
        set: (v) => {
          gameConfig.jetpack.thrust = v;
        }
      },
      {
        label: 'Max Rise Speed',
        step: 10,
        min: 0,
        get: () => gameConfig.jetpack.maxRiseSpeed,
        set: (v) => {
          gameConfig.jetpack.maxRiseSpeed = v;
        }
      },
      {
        label: 'Max Fuel',
        step: 5,
        min: 1,
        get: () => gameConfig.jetpack.maxFuel,
        set: (v) => {
          gameConfig.jetpack.maxFuel = v;
        }
      },
      {
        label: 'Burn Rate /s',
        step: 1,
        min: 0,
        get: () => gameConfig.jetpack.burnRate,
        set: (v) => {
          gameConfig.jetpack.burnRate = v;
        }
      },
      {
        label: 'Ground Refill /s',
        step: 1,
        min: 0,
        get: () => gameConfig.jetpack.groundRefillRate,
        set: (v) => {
          gameConfig.jetpack.groundRefillRate = v;
        }
      },
      {
        label: 'Air Refill /s',
        step: 1,
        min: 0,
        get: () => gameConfig.jetpack.airRefillRate,
        set: (v) => {
          gameConfig.jetpack.airRefillRate = v;
        }
      },
      {
        label: 'Refill Delay (s)',
        step: 0.1,
        min: 0,
        get: () => gameConfig.jetpack.refillDelay,
        set: (v) => {
          gameConfig.jetpack.refillDelay = v;
        }
      }
    ];

    this.container = this.buildDom(fields);
    document.body.appendChild(this.container);
    window.addEventListener('keydown', this.handleKeyDown);
  }

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'F1') {
      return;
    }
    event.preventDefault();
    this.visible = !this.visible;
    this.container.style.display = this.visible ? 'block' : 'none';
    if (!this.visible && document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  };

  private buildDom(fields: TuningField[]): HTMLDivElement {
    const panel = document.createElement('div');
    panel.style.cssText = [
      'position: fixed',
      'top: 16px',
      'right: 16px',
      'width: 260px',
      'padding: 12px',
      'background: rgba(13, 17, 23, 0.92)',
      'border: 1px solid #30363d',
      'border-radius: 6px',
      'color: #e6edf3',
      'font: 12px/1.4 monospace',
      'z-index: 1000',
      'display: none'
    ].join(';');

    const title = document.createElement('div');
    title.textContent = 'JETLINE TUNING (F1)';
    title.style.cssText =
      'font-weight: bold; margin-bottom: 10px; color: #58a6ff;';
    panel.appendChild(title);

    for (const field of fields) {
      const row = document.createElement('label');
      row.style.cssText =
        'display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px; gap: 8px;';

      const nameSpan = document.createElement('span');
      nameSpan.textContent = field.label;

      const input = document.createElement('input');
      input.type = 'number';
      input.step = String(field.step);
      input.min = String(field.min);
      input.value = String(field.get());
      input.style.cssText =
        'width: 78px; padding: 2px 4px; background: #161b22; color: #e6edf3; border: 1px solid #30363d; border-radius: 3px; font: inherit;';

      input.addEventListener('input', () => {
        const parsed = Number.parseFloat(input.value);
        if (Number.isFinite(parsed)) {
          field.set(Math.max(field.min, parsed));
        }
      });

      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === 'Escape') {
          input.blur();
        }
        if (e.key !== 'F1') {
          e.stopPropagation();
        }
      });

      input.addEventListener('keyup', (e) => {
        if (e.key !== 'F1') {
          e.stopPropagation();
        }
      });

      row.appendChild(nameSpan);
      row.appendChild(input);
      panel.appendChild(row);
      this.inputs.push({ field, input });
    }

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.textContent = 'Reset Defaults';
    resetBtn.style.cssText =
      'margin-top: 8px; width: 100%; padding: 5px; background: #21262d; color: #e6edf3; border: 1px solid #30363d; border-radius: 4px; cursor: pointer; font: inherit;';
    resetBtn.addEventListener('click', () => {
      this.resetDefaults();
      resetBtn.blur();
    });
    panel.appendChild(resetBtn);

    return panel;
  }

  private resetDefaults(): void {
    gameConfig.physics.gravityY = this.defaults.physics.gravityY;
    gameConfig.player.runSpeed = this.defaults.player.runSpeed;
    gameConfig.player.jumpVelocity = this.defaults.player.jumpVelocity;
    Object.assign(gameConfig.jetpack, {
      ...this.defaults.jetpack,
      flame: { ...this.defaults.jetpack.flame }
    });
    this.scene.physics.world.gravity.y = gameConfig.physics.gravityY;

    for (const { field, input } of this.inputs) {
      input.value = String(field.get());
    }
  }

  destroy(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    this.container.remove();
  }
}
