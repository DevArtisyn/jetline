import Phaser from 'phaser';
import { gameConfig, parseHexColor } from '../data/config';
import { difficultyConfig, DifficultyId } from '../data/difficulty';
import { drawWeaponShape } from '../data/weaponArt';
import {
  FirearmWeaponDefinition,
  getWeaponDefinition,
  WeaponId,
  weaponsCatalog
} from '../data/weapons';
import { ActorKillEvent, GAME_EVENTS, PickupCollectedEvent } from '../systems/GameEvents';
import { InputState, REGISTRY_POINTER_POS } from '../systems/InputState';
import { REGISTRY_ACTIVE_CROSSHAIR_KEY } from './BootScene';

export const REGISTRY_FUEL = 'playerFuel';
export const REGISTRY_MAX_FUEL = 'playerMaxFuel';
export const REGISTRY_HEALTH = 'playerHealth';
export const REGISTRY_MAX_HEALTH = 'playerMaxHealth';
export const REGISTRY_KILLS = 'playerKills';
export const REGISTRY_DEATHS = 'playerDeaths';
export const REGISTRY_GRENADES = 'playerGrenades';
export const REGISTRY_GRENADE_AIMING = 'playerGrenadeAiming';
export const REGISTRY_NO_GRENADES_ALERT = 'playerNoGrenadesAlert';
export const REGISTRY_MELEE_COOLDOWN = 'playerMeleeCooldown';
export const REGISTRY_PLAYER_ALIVE = 'playerAlive';
export const REGISTRY_RESPAWN_REMAINING = 'playerRespawnRemaining';
export const REGISTRY_SPAWN_PROT_REMAINING = 'playerSpawnProtRemaining';
export const REGISTRY_AMMO_STATE = 'playerAmmoState';
export const REGISTRY_SHOT_PULSE = 'playerShotPulse';
export const REGISTRY_EVENT_BUS = 'gameEventBus';
export const REGISTRY_MATCH_TIME_REMAINING = 'matchTimeRemaining';
export const REGISTRY_MATCH_STARTED = 'matchStarted';
export const REGISTRY_MATCH_OVER = 'matchOver';
export const REGISTRY_SELECTED_STARTER = 'selectedStarterPrimary';
export const REGISTRY_SELECTED_DIFFICULTY = 'selectedBotDifficulty';
export const REGISTRY_LEADERBOARD = 'matchLeaderboard';
export const REGISTRY_DEBUG_TELEMETRY = 'playerDebugTelemetry';

export interface HudWeaponSlotSummary {
  weaponId: WeaponId;
  weaponName: string;
  ammo: number;
  reserve: number;
  infiniteReserve: boolean;
  magazineSize: number;
  isReloading: boolean;
}

export interface HudAmmoState {
  weaponId: WeaponId;
  weaponName: string;
  ammo: number;
  reserve: number;
  infiniteReserve: boolean;
  magazineSize: number;
  isReloading: boolean;
  reloadProgress: number;
  activeSlotKind: 'primary' | 'secondary';
  primary: HudWeaponSlotSummary | null;
  secondary: HudWeaponSlotSummary;
}

export interface LeaderboardEntry {
  name: string;
  kills: number;
  deaths: number;
  isPlayer: boolean;
}

export interface PlayerDebugTelemetry {
  vx: number;
  vy: number;
  onFloor: boolean;
  input: InputState;
}

/**
 * Overlay HUD scene displaying health, fuel, 5-minute match timer, starter loadout picker,
 * active weapon ammo (mag/reserve), primary/secondary/grenade/melee icons, K/D stats,
 * respawn/shield banner, event feed toast, and crosshair cursor.
 */
export class HudScene extends Phaser.Scene {
  private healthFillRect!: Phaser.GameObjects.Rectangle;
  private statsText!: Phaser.GameObjects.Text;
  private fuelFillRect!: Phaser.GameObjects.Rectangle;
  private fuelLabel!: Phaser.GameObjects.Text;
  private ammoLabel!: Phaser.GameObjects.Text;
  private primaryBox!: Phaser.GameObjects.Rectangle;
  private primaryText!: Phaser.GameObjects.Text;
  private primaryIconG!: Phaser.GameObjects.Graphics;
  private secondaryBox!: Phaser.GameObjects.Rectangle;
  private secondaryText!: Phaser.GameObjects.Text;
  private secondaryIconG!: Phaser.GameObjects.Graphics;
  private grenadeText!: Phaser.GameObjects.Text;
  private meleeText!: Phaser.GameObjects.Text;
  private ammoBarFill!: Phaser.GameObjects.Rectangle;
  private reloadLabel!: Phaser.GameObjects.Text;
  private killsLabel!: Phaser.GameObjects.Text;
  private timerLabel!: Phaser.GameObjects.Text;
  private statusBanner!: Phaser.GameObjects.Text;
  private feedToast!: Phaser.GameObjects.Text;
  private feedTimer = 0;

  private loadoutContainer?: Phaser.GameObjects.Container;
  private selectedDifficulty: DifficultyId = difficultyConfig.defaultDifficulty;
  private difficultyButtons: Array<{
    id: DifficultyId;
    rect: Phaser.GameObjects.Rectangle;
    text: Phaser.GameObjects.Text;
  }> = [];
  private matchOverContainer?: Phaser.GameObjects.Container;
  private matchOverText?: Phaser.GameObjects.Text;

  private lastPrimaryIconId: string | null = null;
  private lastSecondaryIconId: string | null = null;

  private crosshair?: Phaser.GameObjects.Image;
  private crosshairGrenadeLabel!: Phaser.GameObjects.Text;
  private noGrenadesLabel!: Phaser.GameObjects.Text;
  private crosshairScale = gameConfig.hud.crosshair.scale;
  private lastShotPulse = 0;
  private debugLabel!: Phaser.GameObjects.Text;
  private pauseBanner!: Phaser.GameObjects.Text;
  private paused = false;
  private subscribedBus?: Phaser.Events.EventEmitter;

  constructor() {
    super({ key: 'HudScene' });
  }

  create(): void {
    const {
      lifeBar,
      fuelBar,
      pauseIcon,
      controlsHint,
      debugLine,
      ammo,
      crosshair,
      killCounter,
      matchTimer
    } = gameConfig.hud;

    // 1. Life / Health row
    this.drawHeartIcon(
      lifeBar.iconX,
      lifeBar.iconY,
      parseHexColor(lifeBar.heartColor),
      parseHexColor(lifeBar.heartHighlight),
      parseHexColor(lifeBar.iconOutline)
    );

    this.add
      .rectangle(
        lifeBar.x,
        lifeBar.y,
        lifeBar.width,
        lifeBar.height,
        parseHexColor(lifeBar.backgroundColor)
      )
      .setOrigin(0, 0)
      .setStrokeStyle(lifeBar.borderWidth, parseHexColor(lifeBar.borderColor));

    this.healthFillRect = this.add
      .rectangle(
        lifeBar.x + lifeBar.padding,
        lifeBar.y + lifeBar.padding,
        lifeBar.width - lifeBar.padding * 2,
        lifeBar.height - lifeBar.padding * 2,
        parseHexColor(lifeBar.fillColor)
      )
      .setOrigin(0, 0);

    this.statsText = this.add
      .text(lifeBar.x + lifeBar.width + 10, lifeBar.y + lifeBar.height / 2, '', {
        fontFamily: 'monospace',
        fontSize: lifeBar.fontSize,
        fontStyle: 'bold',
        color: '#f8fafc',
        backgroundColor: debugLine.backgroundColor,
        padding: { x: 5, y: 2 }
      })
      .setOrigin(0, 0.5);

    // 2. Fuel row
    this.drawFuelArrowIcon(
      fuelBar.iconX,
      fuelBar.iconY,
      parseHexColor(fuelBar.arrowColor),
      parseHexColor(fuelBar.arrowHighlight),
      parseHexColor(lifeBar.iconOutline)
    );

    this.add
      .rectangle(
        fuelBar.x,
        fuelBar.y,
        fuelBar.width,
        fuelBar.height,
        parseHexColor(fuelBar.backgroundColor)
      )
      .setOrigin(0, 0)
      .setStrokeStyle(fuelBar.borderWidth, parseHexColor(fuelBar.borderColor));

    this.fuelFillRect = this.add
      .rectangle(
        fuelBar.x + fuelBar.padding,
        fuelBar.y + fuelBar.padding,
        fuelBar.width - fuelBar.padding * 2,
        fuelBar.height - fuelBar.padding * 2,
        parseHexColor(fuelBar.fillColor)
      )
      .setOrigin(0, 0);

    this.fuelLabel = this.add.text(
      fuelBar.x,
      fuelBar.y + fuelBar.labelOffsetY,
      '',
      {
        fontFamily: 'monospace',
        fontSize: fuelBar.fontSize,
        color: fuelBar.labelColor,
        backgroundColor: controlsHint.backgroundColor,
        padding: { x: 4, y: 1 }
      }
    );

    // 3. Top-center 5-minute Match Timer & Top-right K/D + Pause
    this.timerLabel = this.add
      .text(matchTimer.x, matchTimer.y, '05:00', {
        fontFamily: 'monospace',
        fontSize: matchTimer.fontSize,
        fontStyle: 'bold',
        color: matchTimer.color,
        backgroundColor: matchTimer.backgroundColor,
        padding: { x: 10, y: 4 }
      })
      .setOrigin(0.5, 0.5);

    this.killsLabel = this.add
      .text(killCounter.x, killCounter.y, 'K: 0  D: 0', {
        fontFamily: 'monospace',
        fontSize: killCounter.fontSize,
        fontStyle: 'bold',
        color: killCounter.color,
        backgroundColor: killCounter.backgroundColor,
        padding: { x: 8, y: 4 }
      })
      .setOrigin(1, 0.5);

    this.drawPauseButton(
      pauseIcon.x,
      pauseIcon.y,
      pauseIcon.radius,
      parseHexColor(pauseIcon.color),
      parseHexColor(pauseIcon.outline)
    );

    this.pauseBanner = this.add
      .text(
        gameConfig.display.width / 2,
        gameConfig.display.height / 2,
        'PAUSED (Press P to Resume)',
        {
          fontFamily: 'monospace',
          fontSize: '20px',
          fontStyle: 'bold',
          color: '#f8fafc',
          backgroundColor: 'rgba(13, 17, 23, 0.85)',
          padding: { x: 14, y: 8 }
        }
      )
      .setOrigin(0.5, 0.5)
      .setVisible(false);

    this.statusBanner = this.add
      .text(gameConfig.display.width / 2, 74, '', {
        fontFamily: 'monospace',
        fontSize: '18px',
        fontStyle: 'bold',
        color: '#fde047',
        backgroundColor: 'rgba(13, 17, 23, 0.82)',
        padding: { x: 12, y: 6 }
      })
      .setOrigin(0.5, 0.5)
      .setVisible(false);

    this.feedToast = this.add
      .text(gameConfig.display.width - 24, 62, '', {
        fontFamily: 'monospace',
        fontSize: '13px',
        color: '#e2e8f0',
        backgroundColor: 'rgba(13, 17, 23, 0.78)',
        padding: { x: 8, y: 4 }
      })
      .setOrigin(1, 0)
      .setVisible(false);

    this.add.text(controlsHint.x, controlsHint.y, controlsHint.text, {
      fontFamily: 'monospace',
      fontSize: controlsHint.fontSize,
      color: controlsHint.color,
      backgroundColor: controlsHint.backgroundColor,
      padding: { x: 5, y: 2 }
    });

    // 4. Bottom-left Primary/Secondary/Grenade/Melee slots + Ammo readout
    const slotY = ammo.y - 54;
    this.primaryBox = this.add
      .rectangle(ammo.x, slotY, 134, 42, parseHexColor('#0d1117'), 0.85)
      .setOrigin(0, 0)
      .setStrokeStyle(2, parseHexColor('#fde047'));
    this.primaryIconG = this.add.graphics().setPosition(ammo.x + 22, slotY + 18);
    this.primaryText = this.add.text(ammo.x + 48, slotY + 6, 'PRI', {
      fontFamily: 'monospace',
      fontSize: '11px',
      color: '#f8fafc'
    });

    const secX = ammo.x + 142;
    this.secondaryBox = this.add
      .rectangle(secX, slotY, 134, 42, parseHexColor('#0d1117'), 0.85)
      .setOrigin(0, 0)
      .setStrokeStyle(1.5, parseHexColor('#64748b'));
    this.secondaryIconG = this.add.graphics().setPosition(secX + 22, slotY + 18);
    this.secondaryText = this.add.text(secX + 48, slotY + 6, 'SEC', {
      fontFamily: 'monospace',
      fontSize: '11px',
      color: '#cbd5e1'
    });

    // Grenade & Melee Cleaver badges beside slots
    const utilX = secX + 142;
    this.add
      .rectangle(utilX, slotY, 110, 42, parseHexColor('#0d1117'), 0.85)
      .setOrigin(0, 0)
      .setStrokeStyle(1.5, parseHexColor('#475569'));
    const grenIconG = this.add.graphics().setPosition(utilX + 14, slotY + 13);
    grenIconG.fillStyle(0x4d7c0f, 1);
    grenIconG.lineStyle(1.5, 0x141619, 1);
    grenIconG.fillCircle(0, 0, 5.5);
    grenIconG.strokeCircle(0, 0, 5.5);
    this.grenadeText = this.add.text(utilX + 26, slotY + 6, '[G] x2', {
      fontFamily: 'monospace',
      fontSize: '11px',
      color: '#a3e635'
    });

    const meleeIconG = this.add.graphics().setPosition(utilX + 8, slotY + 30);
    drawWeaponShape(meleeIconG, 'cleaver', 0.8, 0, 0);
    this.meleeText = this.add.text(utilX + 26, slotY + 23, '[F] READY', {
      fontFamily: 'monospace',
      fontSize: '11px',
      color: '#e2e8f0'
    });

    this.ammoLabel = this.add.text(ammo.x, ammo.y, '', {
      fontFamily: 'monospace',
      fontSize: ammo.fontSize,
      fontStyle: 'bold',
      color: ammo.weaponColor,
      backgroundColor: debugLine.backgroundColor,
      padding: { x: 6, y: 3 }
    });

    this.add
      .rectangle(
        ammo.x,
        ammo.y + 26,
        ammo.width,
        ammo.height,
        parseHexColor(ammo.backgroundColor)
      )
      .setOrigin(0, 0)
      .setStrokeStyle(1.5, parseHexColor(ammo.borderColor));

    this.ammoBarFill = this.add
      .rectangle(
        ammo.x + 2,
        ammo.y + 28,
        ammo.width - 4,
        ammo.height - 4,
        parseHexColor(ammo.countColor)
      )
      .setOrigin(0, 0);

    this.reloadLabel = this.add.text(ammo.x + ammo.width + 8, ammo.y + 24, '', {
      fontFamily: 'monospace',
      fontSize: ammo.reloadFontSize,
      fontStyle: 'bold',
      color: ammo.reloadFillColor,
      backgroundColor: debugLine.backgroundColor,
      padding: { x: 4, y: 1 }
    });

    // 5. Starter Primary Loadout Picker Menu
    this.buildLoadoutMenu();
    this.buildMatchOverOverlay();

    // 6. Aiming crosshair cursor
    const crosshairKey =
      (this.registry.get(REGISTRY_ACTIVE_CROSSHAIR_KEY) as string | undefined) ??
      crosshair.fallbackKey;
    if (this.textures.exists(crosshairKey)) {
      this.crosshair = this.add
        .image(
          gameConfig.display.width / 2,
          gameConfig.display.height / 2,
          crosshairKey
        )
        .setDepth(1000)
        .setScale(crosshair.scale);
      if (this.game.canvas) {
        this.game.canvas.style.cursor = 'none';
      }
    }

    this.crosshairGrenadeLabel = this.add
      .text(0, 0, 'GRENADE', {
        fontFamily: 'monospace',
        fontSize: '11px',
        fontStyle: 'bold',
        color: '#fde047',
        backgroundColor: 'rgba(13, 17, 23, 0.8)',
        padding: { x: 4, y: 1 }
      })
      .setOrigin(0, 0.5)
      .setDepth(1001)
      .setVisible(false);

    this.noGrenadesLabel = this.add
      .text(gameConfig.display.width / 2, 112, 'No grenades', {
        fontFamily: 'monospace',
        fontSize: '15px',
        fontStyle: 'bold',
        color: '#ef4444',
        backgroundColor: 'rgba(13, 17, 23, 0.85)',
        padding: { x: 8, y: 4 }
      })
      .setOrigin(0.5, 0.5)
      .setDepth(950)
      .setVisible(false);

    this.debugLabel = this.add.text(debugLine.x, debugLine.y, '', {
      fontFamily: 'monospace',
      fontSize: debugLine.fontSize,
      color: debugLine.color,
      backgroundColor: debugLine.backgroundColor,
      padding: { x: 6, y: 3 }
    });

    this.subscribeEventBus();
    window.addEventListener('keydown', this.handleMenuAndPauseKeys);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      window.removeEventListener('keydown', this.handleMenuAndPauseKeys);
      this.unsubscribeEventBus();
      if (this.game.canvas) {
        this.game.canvas.style.cursor = 'default';
      }
    });
  }

  private buildLoadoutMenu(): void {
    const cx = gameConfig.display.width / 2;
    const cy = gameConfig.display.height / 2;
    const container = this.add.container(cx, cy).setDepth(900);

    const panel = this.add
      .rectangle(0, 0, 540, 266, 0x0d1117, 0.94)
      .setStrokeStyle(2, 0x38bdf8);
    const title = this.add
      .text(0, -104, 'CHOOSE STARTER PRIMARY  (+ Plinker Secondary)', {
        fontFamily: 'monospace',
        fontSize: '16px',
        fontStyle: 'bold',
        color: '#f8fafc'
      })
      .setOrigin(0.5);
    const sub = this.add
      .text(0, 108, 'Click a weapon or press [1] [2] [3] / [Enter] to deploy', {
        fontFamily: 'monospace',
        fontSize: '12px',
        color: '#94a3b8'
      })
      .setOrigin(0.5);

    const diffLabel = this.add
      .text(-170, 72, 'BOT DIFFICULTY:', {
        fontFamily: 'monospace',
        fontSize: '12px',
        color: '#cbd5e1'
      })
      .setOrigin(0, 0.5);

    container.add([panel, title, sub, diffLabel]);

    const diffIds: DifficultyId[] = ['easy', 'normal', 'hard'];
    this.selectedDifficulty = difficultyConfig.defaultDifficulty;
    this.registry.set(REGISTRY_SELECTED_DIFFICULTY, this.selectedDifficulty);
    this.difficultyButtons = [];

    diffIds.forEach((dId, idx) => {
      const prof = difficultyConfig.difficulties[dId];
      const dx = -10 + idx * 82;
      const dy = 72;
      const rect = this.add
        .rectangle(dx, dy, 74, 24, 0x161b22, 1)
        .setStrokeStyle(1.5, 0x475569)
        .setInteractive({ useHandCursor: true });
      const text = this.add
        .text(dx, dy, prof.label, {
          fontFamily: 'monospace',
          fontSize: '11px',
          fontStyle: 'bold',
          color: '#cbd5e1'
        })
        .setOrigin(0.5);

      rect.on('pointerdown', () => {
        this.selectedDifficulty = dId;
        this.registry.set(REGISTRY_SELECTED_DIFFICULTY, dId);
        this.refreshDifficultyButtons();
      });

      this.difficultyButtons.push({ id: dId, rect, text });
      container.add([rect, text]);
    });
    this.refreshDifficultyButtons();

    const starters = weaponsCatalog.starterPrimaries;
    starters.forEach((weaponId, idx) => {
      const def = getWeaponDefinition(weaponId) as FirearmWeaponDefinition;
      const bx = (idx - 1) * 166;
      const by = -14;

      const card = this.add
        .rectangle(bx, by, 152, 108, 0x161b22, 1)
        .setStrokeStyle(2, 0x475569)
        .setInteractive({ useHandCursor: true });

      const iconG = this.add.graphics().setPosition(bx - 16, by - 22);
      drawWeaponShape(iconG, weaponId, 1.35, 0, 0);

      const nameTxt = this.add
        .text(bx, by + 10, `[${idx + 1}] ${def.name}`, {
          fontFamily: 'monospace',
          fontSize: '13px',
          fontStyle: 'bold',
          color: '#fde047'
        })
        .setOrigin(0.5);

      const statsTxt = this.add
        .text(bx, by + 32, `DMG ${def.damage} | RNG ${def.range}\nMAG ${def.mag}`, {
          fontFamily: 'monospace',
          fontSize: '10px',
          color: '#cbd5e1',
          align: 'center'
        })
        .setOrigin(0.5);

      card.on('pointerover', () => card.setStrokeStyle(2, 0xfde047));
      card.on('pointerout', () => card.setStrokeStyle(2, 0x475569));
      card.on('pointerdown', () => this.selectStarterPrimary(weaponId));

      container.add([card, iconG, nameTxt, statsTxt]);
    });

    this.loadoutContainer = container;
  }

  private refreshDifficultyButtons(): void {
    for (const btn of this.difficultyButtons) {
      const active = btn.id === this.selectedDifficulty;
      btn.rect.setStrokeStyle(
        active ? 2 : 1.5,
        parseHexColor(active ? '#22c55e' : '#475569')
      );
      btn.text.setColor(active ? '#22c55e' : '#cbd5e1');
    }
  }

  private buildMatchOverOverlay(): void {
    const cx = gameConfig.display.width / 2;
    const cy = gameConfig.display.height / 2;
    const container = this.add.container(cx, cy).setDepth(910).setVisible(false);
    const panel = this.add
      .rectangle(0, 0, 420, 260, 0x0d1117, 0.94)
      .setStrokeStyle(2, 0xfde047);
    const header = this.add
      .text(0, -104, 'MATCH COMPLETE (5:00)', {
        fontFamily: 'monospace',
        fontSize: '18px',
        fontStyle: 'bold',
        color: '#fde047'
      })
      .setOrigin(0.5);
    this.matchOverText = this.add
      .text(0, 6, '', {
        fontFamily: 'monospace',
        fontSize: '13px',
        color: '#f8fafc',
        align: 'left'
      })
      .setOrigin(0.5);
    const restartBtn = this.add
      .text(0, 102, '[ Play Again ]', {
        fontFamily: 'monospace',
        fontSize: '14px',
        fontStyle: 'bold',
        color: '#0f172a',
        backgroundColor: '#fde047',
        padding: { x: 10, y: 4 }
      })
      .setOrigin(0.5)
      .setInteractive({ useHandCursor: true });
    restartBtn.on('pointerdown', () => {
      this.scene.stop('HudScene');
      this.scene.start('GameScene');
    });

    container.add([panel, header, this.matchOverText, restartBtn]);
    this.matchOverContainer = container;
  }

  private selectStarterPrimary(weaponId: FirearmWeaponDefinition['id']): void {
    this.registry.set(REGISTRY_SELECTED_STARTER, weaponId);
    this.registry.set(REGISTRY_MATCH_STARTED, true);
    this.loadoutContainer?.setVisible(false);
  }

  private subscribeEventBus(): void {
    const bus = this.registry.get(REGISTRY_EVENT_BUS) as
      | Phaser.Events.EventEmitter
      | undefined;
    if (!bus || bus === this.subscribedBus) {
      return;
    }
    this.unsubscribeEventBus();
    this.subscribedBus = bus;
    bus.on(GAME_EVENTS.ACTOR_KILL, this.onKillEvent);
    bus.on(GAME_EVENTS.PICKUP_COLLECTED, this.onPickupEvent);
  }

  private unsubscribeEventBus(): void {
    if (!this.subscribedBus) {
      return;
    }
    this.subscribedBus.off(GAME_EVENTS.ACTOR_KILL, this.onKillEvent);
    this.subscribedBus.off(GAME_EVENTS.PICKUP_COLLECTED, this.onPickupEvent);
    this.subscribedBus = undefined;
  }

  private readonly onKillEvent = (e: ActorKillEvent): void => {
    const msg = e.isHazard
      ? `${e.victim.palette.name} fell into hazard`
      : `${e.killer?.palette.name ?? 'Unknown'} eliminated ${e.victim.palette.name}`;
    this.showFeedToast(msg, '#fda4af');
  };

  private readonly onPickupEvent = (e: PickupCollectedEvent): void => {
    if (e.actor.kind === 'player') {
      this.showFeedToast(`Picked up ${e.summary}`, '#86efac');
    }
  };

  private showFeedToast(text: string, color: string): void {
    this.feedToast.setText(text).setColor(color).setVisible(true);
    this.feedTimer = 2.6;
  }

  private readonly handleMenuAndPauseKeys = (event: KeyboardEvent): void => {
    const activeTag = document.activeElement?.tagName;
    if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') {
      return;
    }

    const started =
      (this.registry.get(REGISTRY_MATCH_STARTED) as boolean | undefined) ??
      false;
    if (!started && !event.repeat) {
      const starters = weaponsCatalog.starterPrimaries;
      if (event.key === '1' && starters[0]) {
        this.selectStarterPrimary(starters[0]);
        return;
      }
      if (event.key === '2' && starters[1]) {
        this.selectStarterPrimary(starters[1]);
        return;
      }
      if (event.key === '3' && starters[2]) {
        this.selectStarterPrimary(starters[2]);
        return;
      }
      if (event.key === 'Enter') {
        this.selectStarterPrimary(weaponsCatalog.defaultStarterPrimary);
        return;
      }
    }

    if ((event.key === 'p' || event.key === 'P') && !event.repeat && started) {
      this.togglePause();
    }
  };

  private togglePause(): void {
    this.paused = !this.paused;
    if (this.paused) {
      this.scene.pause('GameScene');
    } else {
      this.scene.resume('GameScene');
    }
    this.pauseBanner.setVisible(this.paused);
  }

  private drawHeartIcon(
    cx: number,
    cy: number,
    fill: number,
    highlight: number,
    outline: number
  ): void {
    const g = this.add.graphics();
    g.setPosition(cx, cy);
    g.fillStyle(fill, 1);
    g.lineStyle(2, outline, 1);
    g.beginPath();
    g.moveTo(0, 8);
    g.lineTo(-9, -1);
    g.lineTo(-9, -6);
    g.lineTo(-4, -9);
    g.lineTo(0, -5);
    g.lineTo(4, -9);
    g.lineTo(9, -6);
    g.lineTo(9, -1);
    g.closePath();
    g.fillPath();
    g.strokePath();

    g.fillStyle(highlight, 0.9);
    g.fillCircle(-4, -5, 2);
  }

  private drawFuelArrowIcon(
    cx: number,
    cy: number,
    fill: number,
    highlight: number,
    outline: number
  ): void {
    const g = this.add.graphics();
    g.setPosition(cx, cy);
    g.fillStyle(fill, 1);
    g.lineStyle(2, outline, 1);
    g.beginPath();
    g.moveTo(0, -10);
    g.lineTo(8, -2);
    g.lineTo(4, -2);
    g.lineTo(4, 4);
    g.lineTo(0, 10);
    g.lineTo(-4, 4);
    g.lineTo(-4, -2);
    g.lineTo(-8, -2);
    g.closePath();
    g.fillPath();
    g.strokePath();

    g.fillStyle(highlight, 0.95);
    g.fillRect(-2, -4, 4, 7);
  }

  private drawPauseButton(
    cx: number,
    cy: number,
    radius: number,
    color: number,
    outline: number
  ): void {
    const g = this.add.graphics();
    g.setPosition(cx, cy);
    g.fillStyle(outline, 0.65);
    g.fillCircle(0, 0, radius);
    g.lineStyle(2, color, 1);
    g.strokeCircle(0, 0, radius);
    g.fillStyle(color, 1);
    g.fillRect(-5, -6, 3.5, 12);
    g.fillRect(1.5, -6, 3.5, 12);

    const hitZone = this.add
      .circle(cx, cy, radius, 0x000000, 0)
      .setInteractive({ useHandCursor: true });
    hitZone.on('pointerdown', () => this.togglePause());
  }

  update(_time: number, delta: number): void {
    this.subscribeEventBus();
    const dt = Math.min(delta / 1000, 0.05);
    if (this.feedTimer > 0) {
      this.feedTimer -= dt;
      if (this.feedTimer <= 0) {
        this.feedToast.setVisible(false);
      }
    }

    const started =
      (this.registry.get(REGISTRY_MATCH_STARTED) as boolean | undefined) ??
      false;
    this.loadoutContainer?.setVisible(!started);

    const matchOver =
      (this.registry.get(REGISTRY_MATCH_OVER) as boolean | undefined) ?? false;
    if (matchOver && this.matchOverContainer && this.matchOverText) {
      this.matchOverContainer.setVisible(true);
      const board =
        (this.registry.get(REGISTRY_LEADERBOARD) as
          | LeaderboardEntry[]
          | undefined) ?? [];
      this.matchOverText.setText(
        board
          .map(
            (e, idx) =>
              `${idx + 1}. ${e.name.padEnd(8, ' ')}  K:${String(e.kills).padStart(2, ' ')}  D:${String(e.deaths).padStart(2, ' ')}${e.isPlayer ? '  (YOU)' : ''}`
          )
          .join('\n')
      );
    }

    const matchSec = Math.max(
      0,
      (this.registry.get(REGISTRY_MATCH_TIME_REMAINING) as number | undefined) ??
        gameConfig.combat.matchDurationSeconds
    );
    const mins = Math.floor(matchSec / 60);
    const secs = Math.floor(matchSec % 60);
    this.timerLabel
      .setText(`${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`)
      .setColor(
        matchSec <= 30
          ? gameConfig.hud.matchTimer.lowColor
          : gameConfig.hud.matchTimer.color
      );

    const { lifeBar, fuelBar } = gameConfig.hud;

    const maxHealth = Math.max(
      1,
      (this.registry.get(REGISTRY_MAX_HEALTH) as number | undefined) ??
        lifeBar.defaultHealth
    );
    const health = Math.max(
      0,
      Math.min(
        maxHealth,
        (this.registry.get(REGISTRY_HEALTH) as number | undefined) ?? maxHealth
      )
    );
    const healthRatio = health / maxHealth;
    this.healthFillRect.scaleX = healthRatio;
    this.healthFillRect.setFillStyle(
      parseHexColor(
        healthRatio <= lifeBar.lowThreshold
          ? lifeBar.lowFillColor
          : lifeBar.fillColor
      )
    );
    this.statsText.setText(`${Math.ceil(health)} HP`);

    const kills = (this.registry.get(REGISTRY_KILLS) as number | undefined) ?? 0;
    const deaths =
      (this.registry.get(REGISTRY_DEATHS) as number | undefined) ?? 0;
    this.killsLabel.setText(`KILLS: ${kills}  |  DEATHS: ${deaths}`);

    const grenades =
      (this.registry.get(REGISTRY_GRENADES) as number | undefined) ?? 0;
    this.grenadeText.setText(`[G] x${grenades}`);

    const meleeCd =
      (this.registry.get(REGISTRY_MELEE_COOLDOWN) as number | undefined) ?? 0;
    this.meleeText
      .setText(meleeCd > 0 ? `[F] ${meleeCd.toFixed(1)}s` : '[F] READY')
      .setColor(meleeCd > 0 ? '#94a3b8' : '#f8fafc');

    const alive =
      (this.registry.get(REGISTRY_PLAYER_ALIVE) as boolean | undefined) ?? true;
    const respawnRem =
      (this.registry.get(REGISTRY_RESPAWN_REMAINING) as number | undefined) ?? 0;
    const protRem =
      (this.registry.get(REGISTRY_SPAWN_PROT_REMAINING) as number | undefined) ??
      0;

    if (!alive) {
      this.statusBanner
        .setText(`RESPAWNING IN ${Math.max(0, respawnRem).toFixed(1)}s...`)
        .setColor('#fca5a5')
        .setVisible(true);
    } else if (protRem > 0) {
      this.statusBanner
        .setText(`SPAWN SHIELD ${protRem.toFixed(1)}s`)
        .setColor('#38bdf8')
        .setVisible(true);
    } else {
      this.statusBanner.setVisible(false);
    }

    const maxFuel = Math.max(
      1,
      (this.registry.get(REGISTRY_MAX_FUEL) as number | undefined) ??
        gameConfig.jetpack.maxFuel
    );
    const fuel = Math.max(
      0,
      Math.min(
        maxFuel,
        (this.registry.get(REGISTRY_FUEL) as number | undefined) ?? maxFuel
      )
    );

    const ratio = fuel / maxFuel;
    this.fuelFillRect.scaleX = ratio;
    const fillHex =
      ratio <= fuelBar.lowThreshold ? fuelBar.lowFillColor : fuelBar.fillColor;
    this.fuelFillRect.setFillStyle(parseHexColor(fillHex));

    this.fuelLabel.setText(
      `FUEL ${Math.ceil(fuel)} / ${Math.round(maxFuel)}`
    );

    const ammoState = this.registry.get(REGISTRY_AMMO_STATE) as
      | HudAmmoState
      | undefined;
    if (ammoState) {
      this.syncSlotWidgets(ammoState);

      const ammoCfg = gameConfig.hud.ammo;
      const ammoRatio =
        ammoState.magazineSize > 0
          ? Phaser.Math.Clamp(ammoState.ammo / ammoState.magazineSize, 0, 1)
          : 0;
      const resStr = ammoState.infiniteReserve ? '∞' : `${ammoState.reserve}`;

      if (ammoState.isReloading) {
        this.ammoLabel
          .setText(`${ammoState.weaponName.toUpperCase()}  -- / ${resStr}`)
          .setColor(ammoCfg.reloadFillColor);
        this.ammoBarFill.scaleX = Phaser.Math.Clamp(ammoState.reloadProgress, 0, 1);
        this.ammoBarFill.setFillStyle(parseHexColor(ammoCfg.reloadFillColor));
        this.reloadLabel.setText('RELOADING...').setVisible(true);
      } else {
        const textColor =
          ammoState.ammo <= 0 ? ammoCfg.emptyColor : ammoCfg.weaponColor;
        const barColor =
          ammoState.ammo <= 0 ? ammoCfg.emptyColor : ammoCfg.countColor;
        this.ammoLabel
          .setText(
            `${ammoState.weaponName.toUpperCase()}  ${ammoState.ammo} / ${resStr}`
          )
          .setColor(textColor);
        this.ammoBarFill.scaleX = ammoRatio;
        this.ammoBarFill.setFillStyle(parseHexColor(barColor));
        this.reloadLabel
          .setText(ammoState.ammo <= 0 ? 'PRESS R' : '')
          .setVisible(ammoState.ammo <= 0);
      }
    }

    if (this.crosshair) {
      const pointerPos = this.registry.get(REGISTRY_POINTER_POS) as
        | { x: number; y: number }
        | undefined;
      const pointer = this.game.input.activePointer;
      const cx = pointerPos?.x ?? pointer.x;
      const cy = pointerPos?.y ?? pointer.y;
      this.crosshair.setPosition(cx, cy);

      const grenadeAiming =
        (this.registry.get(REGISTRY_GRENADE_AIMING) as boolean | undefined) ??
        false;
      this.crosshairGrenadeLabel
        .setPosition(cx + 22, cy)
        .setVisible(grenadeAiming);

      const noGrenadesTimer =
        (this.registry.get(REGISTRY_NO_GRENADES_ALERT) as number | undefined) ??
        0;
      this.noGrenadesLabel.setVisible(noGrenadesTimer > 0);

      const shotPulse =
        (this.registry.get(REGISTRY_SHOT_PULSE) as number | undefined) ?? 0;
      const { scale, recoilScale } = gameConfig.hud.crosshair;
      if (shotPulse !== this.lastShotPulse) {
        this.lastShotPulse = shotPulse;
        this.crosshairScale = scale * recoilScale;
      } else {
        this.crosshairScale = Phaser.Math.Linear(this.crosshairScale, scale, 0.25);
      }
      this.crosshair.setScale(this.crosshairScale);
    }

    const telemetry = this.registry.get(REGISTRY_DEBUG_TELEMETRY) as
      | PlayerDebugTelemetry
      | undefined;
    if (telemetry) {
      const { vx, vy, onFloor, input } = telemetry;
      this.debugLabel.setText(
        `vel=(${Math.round(vx)}, ${Math.round(vy)}) | onFloor=${onFloor} | input={moveX:${input.moveX}, jet:${input.jet}, crouch:${input.crouch}, fire:${input.fire}, melee:${input.melee}, zoom:${input.zoom}}`
      );
    }
  }

  private syncSlotWidgets(ammoState: HudAmmoState): void {
    const p = ammoState.primary;
    const pActive = ammoState.activeSlotKind === 'primary';
    this.primaryBox.setStrokeStyle(
      pActive ? 2.2 : 1.2,
      parseHexColor(pActive ? '#fde047' : '#475569')
    );

    const pKey = p ? p.weaponId : 'none';
    if (pKey !== this.lastPrimaryIconId) {
      this.lastPrimaryIconId = pKey;
      this.primaryIconG.clear();
      if (p) {
        drawWeaponShape(this.primaryIconG, p.weaponId, 0.9, -10, 0);
      }
    }
    this.primaryText.setText(
      p
        ? `[Q] ${p.weaponName}\n${p.ammo}/${p.infiniteReserve ? '∞' : p.reserve}`
        : '[1] EMPTY\nPick up gun'
    );

    const s = ammoState.secondary;
    const sActive = ammoState.activeSlotKind === 'secondary';
    this.secondaryBox.setStrokeStyle(
      sActive ? 2.2 : 1.2,
      parseHexColor(sActive ? '#fde047' : '#475569')
    );

    if (s.weaponId !== this.lastSecondaryIconId) {
      this.lastSecondaryIconId = s.weaponId;
      this.secondaryIconG.clear();
      drawWeaponShape(this.secondaryIconG, s.weaponId, 0.9, -8, 0);
    }
    this.secondaryText.setText(
      `[Q] ${s.weaponName}\n${s.ammo}/${s.infiniteReserve ? '∞' : s.reserve}`
    );
  }
}
