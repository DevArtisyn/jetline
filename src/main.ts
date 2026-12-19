import Phaser from 'phaser';
import { gameConfig } from './data/config';
import { BootScene } from './scenes/BootScene';
import { GameScene } from './scenes/GameScene';
import { HudScene } from './scenes/HudScene';

const config: Phaser.Types.Core.GameConfig = {
  type: Phaser.AUTO,
  parent: 'app',
  width: gameConfig.display.width,
  height: gameConfig.display.height,
  backgroundColor: gameConfig.display.backgroundColor,
  input: {
    keyboard: {
      capture: [
        Phaser.Input.Keyboard.KeyCodes.W,
        Phaser.Input.Keyboard.KeyCodes.A,
        Phaser.Input.Keyboard.KeyCodes.S,
        Phaser.Input.Keyboard.KeyCodes.D,
        Phaser.Input.Keyboard.KeyCodes.SPACE
      ]
    }
  },
  physics: {
    default: 'arcade',
    arcade: {
      gravity: { x: 0, y: gameConfig.physics.gravityY },
      debug: false
    }
  },
  scene: [BootScene, GameScene, HudScene]
};

const game = new Phaser.Game(config);
game.events.once(Phaser.Core.Events.READY, () => {
  if (game.canvas) {
    game.canvas.setAttribute('tabindex', '0');
    game.canvas.style.outline = 'none';
    game.canvas.focus();
  }
});
