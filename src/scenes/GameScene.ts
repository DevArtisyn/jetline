import Phaser from 'phaser';
import { BotController } from '../ai/BotController';
import { AvatarPalette, avatarsConfig } from '../data/avatars';
import { gameConfig, parseHexColor } from '../data/config';
import { difficultyConfig, DifficultyId } from '../data/difficulty';
import {
  FirearmWeaponDefinition,
  getFirearmDefinition,
  weaponsCatalog
} from '../data/weapons';
import { Actor } from '../entities/Actor';
import { LoadedSkyreachMap, loadSkyreachMap, MapPoint } from '../maps/SkyreachMap';
import { DamageSystem } from '../systems/DamageSystem';
import { DebugPanel } from '../systems/DebugPanel';
import {
  ActorDamageEvent,
  ActorKillEvent,
  createGameEventBus,
  GAME_EVENTS,
  PickupCollectedEvent,
  WeaponFiredEvent
} from '../systems/GameEvents';
import { createEmptyInputState, PlayerInputReader } from '../systems/InputState';
import { GrenadeAimController } from '../systems/GrenadeAimState';
import {
  computeGrenadeLaunch,
  doesExplosionHurtActor,
  GrenadeSimulationResult,
  simulateGrenade
} from '../systems/GrenadePhysics';
import { runGrenadeTests } from '../systems/GrenadeTestRunner';
import {
  AsciiSpecOverlay,
  CollisionDebugOverlay,
  MapDebugOverlay
} from '../systems/MapDebugOverlay';
import { MapReachabilityOverlay } from '../systems/MapReachability';
import { PickupSystem } from '../systems/PickupSystem';
import { SpawnPoint, SpawnSystem } from '../systems/SpawnSystem';
import { WeaponSystem } from '../systems/WeaponSystem';
import { runWeaponTestChecklist } from '../systems/WeaponTestRunner';
import {
  REGISTRY_ACTIVE_AIM_ARROW_KEY,
  REGISTRY_ACTIVE_BG_KEY
} from './BootScene';
import {
  HudAmmoState,
  HudWeaponSlotSummary,
  LeaderboardEntry,
  PlayerDebugTelemetry,
  REGISTRY_AMMO_STATE,
  REGISTRY_DEATHS,
  REGISTRY_DEBUG_TELEMETRY,
  REGISTRY_EVENT_BUS,
  REGISTRY_FUEL,
  REGISTRY_GRENADE_AIMING,
  REGISTRY_GRENADES,
  REGISTRY_HEALTH,
  REGISTRY_KILLS,
  REGISTRY_LEADERBOARD,
  REGISTRY_MATCH_OVER,
  REGISTRY_MATCH_STARTED,
  REGISTRY_MATCH_TIME_REMAINING,
  REGISTRY_MAX_FUEL,
  REGISTRY_MAX_HEALTH,
  REGISTRY_MELEE_COOLDOWN,
  REGISTRY_NO_GRENADES_ALERT,
  REGISTRY_PLAYER_ALIVE,
  REGISTRY_RESPAWN_REMAINING,
  REGISTRY_SELECTED_DIFFICULTY,
  REGISTRY_SELECTED_STARTER,
  REGISTRY_SHOT_PULSE,
  REGISTRY_SPAWN_PROT_REMAINING
} from './HudScene';

interface BotEntry {
  actor: Actor;
  controller: BotController;
}

interface ParallaxBackgroundState {
  bgKey: string;
  imgW: number;
  imgH: number;
  tileSprite?: Phaser.GameObjects.TileSprite;
  image?: Phaser.GameObjects.Image;
  maxScrollX: number;
  maxTravelX: number;
}

/**
 * Main gameplay scene. Manages player, 5 AI bots, training dummy, all 11 weapons,
 * Longshot camera zoom, 5-minute match timer, pickups, damage/spawn systems, and test checklist.
 */
export class GameScene extends Phaser.Scene {
  private player!: Actor;
  private dummy!: Actor;
  private bots: BotEntry[] = [];
  private allActors: Actor[] = [];

  private eventBus!: Phaser.Events.EventEmitter;
  private damageSystem!: DamageSystem;
  private spawnSystem!: SpawnSystem;
  private pickupSystem!: PickupSystem;
  private weaponSystem!: WeaponSystem;

  private aimArrow?: Phaser.GameObjects.Image;
  private aimConeGraphics?: Phaser.GameObjects.Graphics;
  private grenadePreviewGraphics?: Phaser.GameObjects.Graphics;
  private grenadeDebugGraphics?: Phaser.GameObjects.Graphics;
  private debugAimGraphics?: Phaser.GameObjects.Graphics;
  private debugRangeLabel?: Phaser.GameObjects.Text;
  private showRangeRings = false;
  private showSpreadCones = false;
  private showGrenadeDebugTrails = false;
  private shotPulseCount = 0;

  private readonly grenadeAimController = new GrenadeAimController();
  private grenadePreview: GrenadeSimulationResult | null = null;
  private grenadeChargeRatio = 0;
  private grenadeSelfDanger = false;
  private grenadeLaunchOrigin: { x: number; y: number } | null = null;
  private noGrenadesAlertTimer = 0;

  private dummyFireCooldown = 0;
  private elapsedSec = 0;
  private matchRemainingSec = gameConfig.combat.matchDurationSeconds;
  private matchStarted = false;
  private matchOver = false;
  private appliedStarterLoadout = false;

  private groundLayer!: Phaser.Tilemaps.TilemapLayer;
  private onewayLayer: Phaser.Tilemaps.TilemapLayer | null = null;

  private inputReader!: PlayerInputReader;
  private debugPanel?: DebugPanel;
  private mapDebugOverlay?: MapDebugOverlay;
  private collisionDebugOverlay?: CollisionDebugOverlay;
  private asciiSpecOverlay?: AsciiSpecOverlay;
  private mapReachability?: MapReachabilityOverlay;
  private backgroundState?: ParallaxBackgroundState;
  private mapWidthPx = 2048;
  private killY = 0;

  constructor() {
    super({ key: 'GameScene' });
  }

  create(): void {
    const map = loadSkyreachMap(this);
    const { tileSize, ceilingRow, killRow } = gameConfig.map;

    this.groundLayer = map.groundLayer;
    this.onewayLayer = map.onewayLayer;
    this.grenadeAimController.reset();
    this.grenadePreview = null;
    this.grenadeChargeRatio = 0;
    this.grenadeSelfDanger = false;
    this.grenadeLaunchOrigin = null;
    this.noGrenadesAlertTimer = 0;

    const ceilingY = ceilingRow * tileSize;
    this.killY = killRow * tileSize;
    this.mapWidthPx = map.widthInPixels;
    this.elapsedSec = 0;
    this.matchRemainingSec = gameConfig.combat.matchDurationSeconds;
    this.matchStarted = false;
    this.matchOver = false;
    this.appliedStarterLoadout = false;

    this.physics.world.setBounds(
      0,
      ceilingY,
      map.widthInPixels,
      map.heightInPixels - ceilingY,
      true,
      true,
      true,
      false
    );
    this.physics.world.TILE_BIAS = gameConfig.physics.tileBias;

    const cam = this.cameras.main;
    cam.setBounds(0, 0, map.widthInPixels, map.heightInPixels);
    cam.setZoom(gameConfig.camera.zoom);

    this.backgroundState = this.createParallaxBackground(map);

    const toSpawnPoint = (pt?: MapPoint): SpawnPoint => ({
      x: pt ? pt.x : gameConfig.player.spawnX,
      y: pt
        ? pt.y +
          tileSize / 2 -
          gameConfig.player.spawnFloorMargin -
          gameConfig.player.playerHeight / 2
        : gameConfig.player.spawnY
    });

    const spawnPoints: SpawnPoint[] =
      map.spawns.length > 0
        ? map.spawns.map(toSpawnPoint)
        : [{ x: gameConfig.player.spawnX, y: gameConfig.player.spawnY }];

    this.eventBus = createGameEventBus();
    this.registry.set(REGISTRY_EVENT_BUS, this.eventBus);
    this.registry.set(REGISTRY_MATCH_STARTED, false);
    this.registry.set(REGISTRY_MATCH_OVER, false);
    this.registry.set(REGISTRY_MATCH_TIME_REMAINING, this.matchRemainingSec);
    this.registry.set(
      REGISTRY_SELECTED_STARTER,
      weaponsCatalog.defaultStarterPrimary
    );
    this.registry.set(
      REGISTRY_SELECTED_DIFFICULTY,
      difficultyConfig.defaultDifficulty
    );

    this.damageSystem = new DamageSystem(this.eventBus);
    this.spawnSystem = new SpawnSystem(spawnPoints, this.eventBus);
    this.pickupSystem = new PickupSystem(this, map.pickups, this.eventBus);
    this.weaponSystem = new WeaponSystem(
      this,
      map.groundLayer,
      this.damageSystem,
      this.eventBus,
      true,
      map.onewayLayer,
      map.widthInPixels
    );

    const palettes = avatarsConfig.palettes;
    const p0 = spawnPoints[0];
    this.player = new Actor(
      this,
      palettes[0],
      p0.x,
      p0.y,
      'player',
      'player',
      undefined,
      { starterPrimary: weaponsCatalog.defaultStarterPrimary }
    );
    this.player.setGroundLayer(map.groundLayer);
    this.verifySpawnClearance(this.player, map.groundLayer);
    this.attachMapCollisions(this.player, map);

    // Training dummy using shared Actor class
    const dummyCfg = gameConfig.combat.dummyTarget;
    const dummyX = dummyCfg.col * tileSize + tileSize / 2;
    const dummyY =
      (dummyCfg.row + 1) * tileSize -
      gameConfig.player.spawnFloorMargin -
      gameConfig.player.playerHeight / 2;
    const dummyPalette: AvatarPalette = {
      name: 'Dummy',
      cap: dummyCfg.fillColor,
      vest: '#52525b',
      shirt: dummyCfg.fillColor,
      pants: '#3f3f46'
    };
    this.dummy = new Actor(
      this,
      dummyPalette,
      dummyX,
      dummyY,
      'dummy',
      'dummy',
      undefined,
      { starterPrimary: null }
    );
    this.dummy.setGroundLayer(map.groundLayer);
    this.dummy.enableOverheadHealthBar();
    this.verifySpawnClearance(this.dummy, map.groundLayer);
    this.attachMapCollisions(this.dummy, map);
    this.dummyFireCooldown = dummyCfg.fireIntervalSeconds;

    // 5 AI bots across S2..S6 with varied starter loadouts so bots hunt pickups & wield all weapons
    const botCount = Math.min(
      gameConfig.ai.maxActiveBots,
      Math.max(1, palettes.length - 1)
    );
    const botSpeedModifiers = {
      moveMultiplier: gameConfig.ai.moveSpeedMultiplier,
      jetMultiplier: gameConfig.ai.jetSpeedMultiplier
    };
    const starterList = weaponsCatalog.starterPrimaries;

    this.bots = [];
    for (let i = 0; i < botCount; i++) {
      const sp = spawnPoints[(1 + i) % spawnPoints.length];
      const palette = palettes[1 + i];
      const starterPrimary =
        i < 2 ? null : starterList[(i - 2) % starterList.length];
      const botActor = new Actor(
        this,
        palette,
        sp.x,
        sp.y,
        `bot_${i + 1}_${palette.name}`,
        'bot',
        botSpeedModifiers,
        { starterPrimary }
      );
      botActor.setGroundLayer(map.groundLayer);
      botActor.enableOverheadHealthBar();
      this.verifySpawnClearance(botActor, map.groundLayer);
      this.attachMapCollisions(botActor, map);
      this.bots.push({
        actor: botActor,
        controller: new BotController(i + 1)
      });
    }

    this.allActors = [
      this.player,
      this.dummy,
      ...this.bots.map((b) => b.actor)
    ];

    cam.startFollow(
      this.player.rect,
      gameConfig.camera.roundPixels,
      gameConfig.camera.lerpX,
      gameConfig.camera.lerpY
    );

    this.ensureCanvasFocus();
    this.inputReader = new PlayerInputReader(this);

    const aimArrowKey =
      (this.registry.get(REGISTRY_ACTIVE_AIM_ARROW_KEY) as string | undefined) ??
      gameConfig.combat.aimArrow.fallbackKey;
    if (this.textures.exists(aimArrowKey)) {
      this.aimArrow = this.add
        .image(p0.x, p0.y, aimArrowKey)
        .setDepth(22)
        .setScale(gameConfig.combat.aimArrow.scale);
    }
    this.aimConeGraphics = this.add.graphics().setDepth(19);
    this.grenadePreviewGraphics = this.add.graphics().setDepth(23);
    this.grenadeDebugGraphics = this.add.graphics().setDepth(522);
    this.debugAimGraphics = this.add.graphics().setDepth(520);
    this.debugRangeLabel = this.add
      .text(0, 0, '', {
        fontFamily: 'monospace',
        fontSize: '10px',
        color: gameConfig.combat.rangeRingColor,
        backgroundColor: 'rgba(13, 17, 23, 0.78)',
        padding: { x: 4, y: 1 }
      })
      .setOrigin(0.5, 1)
      .setDepth(521)
      .setVisible(false);

    window.addEventListener('keydown', this.handleAimDebugKeys);

    this.subscribeCombatEvents();
    this.publishHudState();
    this.registry.set(REGISTRY_SHOT_PULSE, 0);

    if (!this.scene.isActive('HudScene')) {
      this.scene.launch('HudScene');
    }
    this.scene.bringToTop('HudScene');

    this.debugPanel = new DebugPanel(this);
    this.mapDebugOverlay = new MapDebugOverlay(this, map);
    this.collisionDebugOverlay = new CollisionDebugOverlay(this, map);
    this.asciiSpecOverlay = new AsciiSpecOverlay(map);
    this.mapReachability = new MapReachabilityOverlay(this, map);

    // Run automated Weapon & Map Pickup Verification Checklist in console
    runWeaponTestChecklist(this, map.groundLayer, map.pickups);
    runGrenadeTests(this, map.groundLayer, map.onewayLayer, map.widthInPixels);

    const onPostUpdate = (): void => {
      for (const actor of this.allActors) {
        actor.syncVisuals();
      }
      this.syncAimArrow();
      this.collisionDebugOverlay?.updateActors(this.allActors);
    };
    this.events.on(Phaser.Scenes.Events.POST_UPDATE, onPostUpdate);

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      window.removeEventListener('keydown', this.handleAimDebugKeys);
      this.events.off(Phaser.Scenes.Events.POST_UPDATE, onPostUpdate);
      this.eventBus.removeAllListeners();
      this.debugPanel?.destroy();
      this.mapDebugOverlay?.destroy();
      this.collisionDebugOverlay?.destroy();
      this.asciiSpecOverlay?.destroy();
      this.mapReachability?.destroy();
      this.pickupSystem.destroy();
      this.weaponSystem.destroy();
      this.aimArrow?.destroy();
      this.aimConeGraphics?.destroy();
      this.grenadePreviewGraphics?.destroy();
      this.grenadeDebugGraphics?.destroy();
      this.debugAimGraphics?.destroy();
      this.debugRangeLabel?.destroy();
      for (const actor of this.allActors) {
        actor.destroy();
      }
    });
  }

  private readonly handleAimDebugKeys = (event: KeyboardEvent): void => {
    if (event.repeat) {
      return;
    }
    if (event.key === 'F5') {
      event.preventDefault();
      this.showRangeRings = !this.showRangeRings;
    } else if (event.key === 'F6') {
      event.preventDefault();
      this.showSpreadCones = !this.showSpreadCones;
    } else if (event.key === 'F8') {
      event.preventDefault();
      this.showGrenadeDebugTrails = !this.showGrenadeDebugTrails;
    }
  };

  private subscribeCombatEvents(): void {
    this.eventBus.on(GAME_EVENTS.WEAPON_FIRED, (e: WeaponFiredEvent) => {
      for (const bot of this.bots) {
        bot.controller.onWeaponFired(bot.actor, e);
      }
    });

    this.eventBus.on(GAME_EVENTS.ACTOR_DAMAGE, (e: ActorDamageEvent) => {
      if (e.victim.kind === 'bot') {
        const hitBot = this.bots.find((b) => b.actor.id === e.victim.id);
        hitBot?.controller.onDamaged();
      }
      const label = e.isHeadshot
        ? `-${e.finalDamage} HEADSHOT!`
        : `-${e.finalDamage}`;
      const color = e.isHeadshot ? '#facc15' : '#f8fafc';
      this.spawnFloatingText(
        e.victim.rect.x,
        e.victim.rect.y - 26,
        label,
        color
      );
    });

    this.eventBus.on(GAME_EVENTS.ACTOR_KILL, (e: ActorKillEvent) => {
      if (e.killer && e.killer.id === this.player.id) {
        this.spawnFloatingText(
          e.deathX,
          e.deathY - 30,
          `+1 KILL (${e.victim.palette.name})`,
          '#fde047'
        );
      } else if (e.isHazard) {
        this.spawnFloatingText(e.deathX, e.deathY - 30, 'HAZARD!', '#ef4444');
      }
    });

    this.eventBus.on(GAME_EVENTS.PICKUP_COLLECTED, (e: PickupCollectedEvent) => {
      this.spawnFloatingText(e.x, e.y - 20, e.summary, '#86efac');
    });
  }

  private spawnFloatingText(
    x: number,
    y: number,
    text: string,
    color: string
  ): void {
    const popup = this.add
      .text(x, y, text, {
        fontFamily: 'monospace',
        fontSize: '10px',
        fontStyle: 'bold',
        color,
        backgroundColor: 'rgba(13, 17, 23, 0.78)',
        padding: { x: 4, y: 2 }
      })
      .setOrigin(0.5, 1)
      .setDepth(45);

    this.tweens.add({
      targets: popup,
      y: y - 22,
      alpha: 0,
      duration: 800,
      ease: 'Quad.easeOut',
      onComplete: () => popup.destroy()
    });
  }

  private createParallaxBackground(
    map: LoadedSkyreachMap
  ): ParallaxBackgroundState | undefined {
    const bgKey =
      (this.registry.get(REGISTRY_ACTIVE_BG_KEY) as string | undefined) ??
      gameConfig.map.fallbackBackgroundKey;
    if (!this.textures.exists(bgKey)) {
      return undefined;
    }

    const cam = this.cameras.main;
    const viewW = cam.width / cam.zoom;
    const viewH = cam.height / cam.zoom;

    const tex = this.textures.get(bgKey);
    const source = tex.getSourceImage() as { width: number; height: number };
    const imgW = Math.max(1, source.width);
    const imgH = Math.max(1, source.height);

    if (imgW >= viewW) {
      const tileScale = viewH / imgH;
      const tileSprite = this.add
        .tileSprite(cam.width / 2, cam.height / 2, viewW, viewH, bgKey)
        .setOrigin(0.5, 0.5)
        .setScrollFactor(0)
        .setDepth(-100)
        .setTileScale(tileScale, tileScale);

      return {
        bgKey,
        imgW,
        imgH,
        tileSprite,
        maxScrollX: Math.max(0, map.widthInPixels - viewW),
        maxTravelX: 0
      };
    }

    const maxScrollX = Math.max(0, map.widthInPixels - viewW);
    const requiredW = viewW + maxScrollX * gameConfig.map.backgroundParallax;
    const scale = Math.max(requiredW / imgW, viewH / imgH);
    const image = this.add
      .image(cam.width / 2, cam.height / 2, bgKey)
      .setOrigin(0.5, 0.5)
      .setScrollFactor(0)
      .setDepth(-100)
      .setScale(scale);

    return {
      bgKey,
      imgW,
      imgH,
      image,
      maxScrollX,
      maxTravelX: Math.max(0, (imgW * scale - viewW) / 2)
    };
  }

  private updateParallaxBackground(): void {
    const bg = this.backgroundState;
    if (!bg) {
      return;
    }

    const cam = this.cameras.main;
    const viewW = cam.width / cam.zoom;
    const viewH = cam.height / cam.zoom;

    if (bg.tileSprite) {
      const tileScale = viewH / bg.imgH;
      bg.tileSprite
        .setSize(viewW, viewH)
        .setTileScale(tileScale, tileScale);
      bg.tileSprite.tilePositionX =
        (cam.scrollX * gameConfig.map.backgroundParallax) / tileScale;
      return;
    }

    if (bg.image) {
      const maxScrollX = Math.max(0, this.mapWidthPx - viewW);
      const requiredW = viewW + maxScrollX * gameConfig.map.backgroundParallax;
      const scale = Math.max(requiredW / bg.imgW, viewH / bg.imgH);
      bg.image.setScale(scale);
      const maxTravelX = Math.max(0, (bg.imgW * scale - viewW) / 2);
      const progress =
        maxScrollX > 0 ? Phaser.Math.Clamp(cam.scrollX / maxScrollX, 0, 1) : 0.5;
      bg.image.x = cam.width / 2 + (0.5 - progress) * 2 * maxTravelX;
    }
  }

  private attachMapCollisions(actor: Actor, map: LoadedSkyreachMap): void {
    this.physics.add.collider(actor.rect, map.groundLayer);

    if (map.onewayLayer) {
      this.physics.add.collider(
        actor.rect,
        map.onewayLayer,
        undefined,
        (_obj, tileObj) => {
          const tile = tileObj as Phaser.Tilemaps.Tile;
          const body = actor.body;
          const prevBottom = body.prevFrame.y + body.height;
          return (
            body.velocity.y >= 0 &&
            prevBottom <= tile.pixelY + gameConfig.physics.onewayTolerance
          );
        }
      );
    }

    if (map.hazardLayer) {
      this.physics.add.overlap(
        actor.rect,
        map.hazardLayer,
        () => {
          this.damageSystem.applyHazardKill(actor);
        },
        (_obj, tileObj) => (tileObj as Phaser.Tilemaps.Tile).index > 0
      );
    }
  }

  private verifySpawnClearance(
    actor: Actor,
    groundLayer: Phaser.Tilemaps.TilemapLayer
  ): void {
    const body = actor.body;
    const overlappingTiles = groundLayer
      .getTilesWithinWorldXY(body.x, body.y, body.width, body.height, {
        isColliding: true
      })
      .filter((tile) => tile.index > 0);

    if (overlappingTiles.length > 0) {
      console.warn(
        `[SpawnCheck] ${actor.palette.name} spawned overlapping solid ground tile(s):`,
        overlappingTiles.map((t) => ({ x: t.x, y: t.y, index: t.index }))
      );
    }
  }

  private ensureCanvasFocus(): void {
    const canvas = this.game.canvas;
    if (!canvas) {
      return;
    }

    canvas.setAttribute('tabindex', '0');
    canvas.style.outline = 'none';
    canvas.focus();

    const refocus = (): void => {
      canvas.focus();
    };
    canvas.addEventListener('pointerdown', refocus);
    canvas.addEventListener('click', refocus);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      canvas.removeEventListener('pointerdown', refocus);
      canvas.removeEventListener('click', refocus);
    });
  }

  private syncAimArrow(): void {
    const alive = this.player.isAlive();
    const angle = this.player.getEffectiveAimAngle();

    if (this.aimArrow) {
      this.aimArrow.setVisible(alive);
      if (alive) {
        const shoulder = this.player.getShoulderWorldPosition();
        const radius = gameConfig.combat.aimArrow.orbitRadius;
        this.aimArrow
          .setPosition(
            shoulder.x + Math.cos(angle) * radius,
            shoulder.y + Math.sin(angle) * radius
          )
          .setRotation(angle);
      }
    }

    if (this.aimConeGraphics) {
      this.aimConeGraphics.clear();
      if (alive) {
        const { aimLineLengthPx, aimCone } = gameConfig.combat;
        const coneColor = parseHexColor(aimCone.color);
        const muzzle = this.player.avatar.getMuzzleWorldPosition(
          angle,
          undefined,
          this.player.isCrouching
        );

        // Hide the gun's aim line while in grenade aiming mode
        if (!this.grenadeAimController.aiming) {
          this.aimConeGraphics.lineStyle(1.2, 0xf8fafc, 0.35);
          this.aimConeGraphics.lineBetween(
            muzzle.x,
            muzzle.y,
            muzzle.x + Math.cos(angle) * aimLineLengthPx,
            muzzle.y + Math.sin(angle) * aimLineLengthPx
          );
        }

        // Two thin spread cone lines visible for 0.2s after each shot
        if (this.player.shotConeFlashTimer > 0) {
          const halfSpreadRad = Phaser.Math.DegToRad(
            this.player.getCurrentSpreadDeg() * 0.5
          );
          const startAngle = angle - halfSpreadRad;
          const endAngle = angle + halfSpreadRad;
          this.aimConeGraphics.lineStyle(1.3, coneColor, 0.72);
          this.aimConeGraphics.lineBetween(
            muzzle.x,
            muzzle.y,
            muzzle.x + Math.cos(startAngle) * aimCone.length,
            muzzle.y + Math.sin(startAngle) * aimCone.length
          );
          this.aimConeGraphics.lineBetween(
            muzzle.x,
            muzzle.y,
            muzzle.x + Math.cos(endAngle) * aimCone.length,
            muzzle.y + Math.sin(endAngle) * aimCone.length
          );
        }
      }
    }

    this.syncGrenadePreviewOverlay();
    this.syncAimDebugOverlays();
  }

  private syncGrenadePreviewOverlay(): void {
    if (!this.grenadePreviewGraphics) {
      return;
    }
    this.grenadePreviewGraphics.clear();

    if (
      !this.grenadeAimController.aiming ||
      !this.grenadePreview ||
      !this.player.isAlive()
    ) {
      return;
    }

    const gCfg = gameConfig.combat.grenade;
    const preview = this.grenadePreview;
    const invZoom = 1 / Math.max(0.1, this.cameras.main.zoom);
    const safeColor = parseHexColor(gCfg.safeColor);
    const dangerColor = parseHexColor(gCfg.dangerColor);
    const circleColor = this.grenadeSelfDanger ? dangerColor : safeColor;

    // 1. Collect evenly spaced dotted points every dotSpacingPx along the path
    const dots: Array<{ x: number; y: number }> = [];
    const pts = preview.points;
    if (pts.length > 0) {
      dots.push({ x: pts[0].x, y: pts[0].y });
      let accum = 0;
      const spacing = Math.max(2, gCfg.dotSpacingPx);
      for (let i = 1; i < pts.length; i++) {
        const dx = pts[i].x - pts[i - 1].x;
        const dy = pts[i].y - pts[i - 1].y;
        const segLen = Math.hypot(dx, dy);
        if (segLen < 1e-4) {
          continue;
        }
        let cursor = 0;
        while (accum + (segLen - cursor) >= spacing) {
          const step = spacing - accum;
          cursor += step;
          const t = cursor / segLen;
          dots.push({
            x: pts[i - 1].x + dx * t,
            y: pts[i - 1].y + dy * t
          });
          accum = 0;
        }
        accum += segLen - cursor;
      }
    }

    const dotRadius = gCfg.dotSizePx * 0.5 * invZoom;
    const totalDots = Math.max(1, dots.length - 1);
    for (let i = 0; i < dots.length; i++) {
      const alpha = Phaser.Math.Linear(
        gCfg.dotAlphaStart,
        gCfg.dotAlphaEnd,
        i / totalDots
      );
      this.grenadePreviewGraphics.fillStyle(safeColor, alpha);
      this.grenadePreviewGraphics.fillCircle(dots[i].x, dots[i].y, dotRadius);
    }

    // 2. Small bounce rings along the trajectory
    const ringRadius = gCfg.bounceRingRadiusPx * invZoom;
    this.grenadePreviewGraphics.lineStyle(1.5 * invZoom, safeColor, 0.85);
    for (const b of preview.bounces) {
      this.grenadePreviewGraphics.strokeCircle(b.x, b.y, ringRadius);
    }

    // 3. Faint explosion radius circle at predicted end (red when self-damage danger)
    this.grenadePreviewGraphics.fillStyle(
      circleColor,
      this.grenadeSelfDanger ? 0.14 : 0.06
    );
    this.grenadePreviewGraphics.fillCircle(
      preview.endX,
      preview.endY,
      gCfg.splashRadius
    );
    this.grenadePreviewGraphics.lineStyle(
      1.6 * invZoom,
      circleColor,
      this.grenadeSelfDanger ? 0.85 : 0.35
    );
    this.grenadePreviewGraphics.strokeCircle(
      preview.endX,
      preview.endY,
      gCfg.splashRadius
    );

    // 4. Small charge bar near the throw hand (0 -> 1 over chargeTime)
    if (this.grenadeLaunchOrigin) {
      const barW = gCfg.chargeBarWidth * invZoom;
      const barH = gCfg.chargeBarHeight * invZoom;
      const bx = this.grenadeLaunchOrigin.x - barW * 0.5;
      const by = this.grenadeLaunchOrigin.y - 14 * invZoom;
      this.grenadePreviewGraphics.fillStyle(0x090d16, 0.85);
      this.grenadePreviewGraphics.fillRect(
        bx - 1 * invZoom,
        by - 1 * invZoom,
        barW + 2 * invZoom,
        barH + 2 * invZoom
      );
      this.grenadePreviewGraphics.fillStyle(circleColor, 0.95);
      this.grenadePreviewGraphics.fillRect(
        bx,
        by,
        barW * Phaser.Math.Clamp(this.grenadeChargeRatio, 0, 1),
        barH
      );
    }
  }

  private syncAimDebugOverlays(): void {
    if (!this.debugAimGraphics) {
      return;
    }
    this.debugAimGraphics.clear();

    if (this.showRangeRings && this.player.isAlive()) {
      const def = getFirearmDefinition(
        this.player.getActiveWeaponState().weaponId
      );
      const ringColor = parseHexColor(gameConfig.combat.rangeRingColor);
      this.debugAimGraphics.lineStyle(1.6, ringColor, 0.65);
      this.debugAimGraphics.strokeCircle(
        this.player.rect.x,
        this.player.rect.y,
        def.range
      );
      this.debugRangeLabel
        ?.setText(`${def.name} Range: ${def.range} px`)
        .setPosition(this.player.rect.x, this.player.rect.y - def.range - 4)
        .setVisible(true);
    } else {
      this.debugRangeLabel?.setVisible(false);
    }

    if (this.showSpreadCones) {
      const debugColor = parseHexColor(gameConfig.combat.spreadDebugColor);
      const coneLen = gameConfig.combat.aimCone.length;
      for (const actor of this.allActors) {
        if (!actor.isAlive()) {
          continue;
        }
        const ang = actor.getEffectiveAimAngle();
        const muzzle = actor.avatar.getMuzzleWorldPosition(
          ang,
          undefined,
          actor.isCrouching
        );
        const halfRad = Phaser.Math.DegToRad(
          actor.getCurrentSpreadDeg() * 0.5
        );
        this.debugAimGraphics.lineStyle(1.5, debugColor, 0.85);
        this.debugAimGraphics.lineBetween(
          muzzle.x,
          muzzle.y,
          muzzle.x + Math.cos(ang - halfRad) * coneLen,
          muzzle.y + Math.sin(ang - halfRad) * coneLen
        );
        this.debugAimGraphics.lineBetween(
          muzzle.x,
          muzzle.y,
          muzzle.x + Math.cos(ang + halfRad) * coneLen,
          muzzle.y + Math.sin(ang + halfRad) * coneLen
        );
      }
    }

    if (this.grenadeDebugGraphics) {
      this.grenadeDebugGraphics.clear();
      if (this.showGrenadeDebugTrails) {
        const gCfg = gameConfig.combat.grenade;
        const trailColor = parseHexColor(gCfg.debugTrailColor);
        const invZoom = 1 / Math.max(0.1, this.cameras.main.zoom);
        for (const trail of this.weaponSystem.getGrenadeTrails()) {
          if (trail.points.length < 2) {
            continue;
          }
          this.grenadeDebugGraphics.lineStyle(1.6 * invZoom, trailColor, 0.9);
          this.grenadeDebugGraphics.beginPath();
          this.grenadeDebugGraphics.moveTo(trail.points[0].x, trail.points[0].y);
          for (let i = 1; i < trail.points.length; i++) {
            this.grenadeDebugGraphics.lineTo(trail.points[i].x, trail.points[i].y);
          }
          this.grenadeDebugGraphics.strokePath();
          this.grenadeDebugGraphics.fillStyle(trailColor, 0.95);
          this.grenadeDebugGraphics.fillCircle(
            trail.endX,
            trail.endY,
            3.5 * invZoom
          );
        }
      }
    }
  }

  private buildDummyInput(dt: number): ReturnType<typeof createEmptyInputState> {
    const input = createEmptyInputState();
    const dummyCfg = gameConfig.combat.dummyTarget;
    if (
      !this.dummy.isAlive() ||
      !dummyCfg.firesAtPlayer ||
      !this.player.isAlive()
    ) {
      return input;
    }

    const shoulder = this.dummy.getShoulderWorldPosition();
    const dx = this.player.rect.x - shoulder.x;
    const dy = this.player.rect.y - shoulder.y;
    const dist = Math.hypot(dx, dy);
    input.aimAngle = Math.atan2(dy, dx);

    this.dummyFireCooldown -= dt;
    if (
      dist <= dummyCfg.sightRange &&
      this.dummyFireCooldown <= 0 &&
      this.weaponSystem.hasLineOfSight(
        shoulder.x,
        shoulder.y,
        this.player.rect.x,
        this.player.rect.y
      )
    ) {
      input.fire = true;
      this.dummyFireCooldown = dummyCfg.fireIntervalSeconds;
    }
    return input;
  }

  private updateCameraZoom(wantZoom: boolean, dt: number): void {
    const cam = this.cameras.main;
    const baseZoom = gameConfig.camera.zoom;
    const activeDef = getFirearmDefinition(
      this.player.getActiveWeaponState().weaponId
    );
    const targetZoom =
      this.matchStarted &&
      !this.matchOver &&
      this.player.isAlive() &&
      wantZoom &&
      activeDef.zoom
        ? baseZoom / activeDef.zoom
        : baseZoom;

    const lerpT = Phaser.Math.Clamp(
      gameConfig.combat.zoomLerpSpeed * dt,
      0,
      1
    );
    cam.setZoom(Phaser.Math.Linear(cam.zoom, targetZoom, lerpT));
  }

  private publishHudState(): void {
    const active = this.player.getActiveWeaponState();
    const activeDef = getFirearmDefinition(active.weaponId);
    const totalReload = Math.max(0.01, active.totalReloadTime);
    const reloadProgress = active.isReloading
      ? 1 - active.reloadRemaining / totalReload
      : 1;

    const toSummary = (
      slot: Actor['primarySlot']
    ): HudWeaponSlotSummary | null => {
      if (!slot) {
        return null;
      }
      const d = getFirearmDefinition(slot.weaponId);
      return {
        weaponId: d.id,
        weaponName: d.name,
        ammo: slot.ammo,
        reserve: slot.reserve,
        infiniteReserve: slot.infiniteReserve,
        magazineSize: d.mag,
        isReloading: slot.isReloading
      };
    };

    const ammoState: HudAmmoState = {
      weaponId: activeDef.id,
      weaponName: activeDef.name,
      ammo: active.ammo,
      reserve: active.reserve,
      infiniteReserve: active.infiniteReserve,
      magazineSize: activeDef.mag,
      isReloading: active.isReloading,
      reloadProgress,
      activeSlotKind: this.player.activeSlotKind,
      primary: toSummary(this.player.primarySlot),
      secondary: toSummary(this.player.secondarySlot)!
    };

    this.registry.set(REGISTRY_AMMO_STATE, ammoState);
    this.registry.set(REGISTRY_FUEL, this.player.fuel);
    this.registry.set(REGISTRY_MAX_FUEL, gameConfig.jetpack.maxFuel);
    this.registry.set(REGISTRY_HEALTH, this.player.health);
    this.registry.set(REGISTRY_MAX_HEALTH, this.player.maxHealth);
    this.registry.set(REGISTRY_KILLS, this.player.kills);
    this.registry.set(REGISTRY_DEATHS, this.player.deaths);
    this.registry.set(REGISTRY_GRENADES, this.player.grenades);
    this.registry.set(
      REGISTRY_GRENADE_AIMING,
      this.grenadeAimController.aiming
    );
    this.registry.set(
      REGISTRY_NO_GRENADES_ALERT,
      this.noGrenadesAlertTimer > 0
    );
    this.registry.set(REGISTRY_MELEE_COOLDOWN, this.player.meleeCooldown);
    this.registry.set(REGISTRY_PLAYER_ALIVE, this.player.isAlive());
    this.registry.set(REGISTRY_RESPAWN_REMAINING, this.player.respawnTimer);
    this.registry.set(
      REGISTRY_SPAWN_PROT_REMAINING,
      this.player.spawnProtectionRemaining
    );
    this.registry.set(REGISTRY_MATCH_TIME_REMAINING, this.matchRemainingSec);
  }

  private finishMatch(): void {
    this.matchOver = true;
    const leaderboard: LeaderboardEntry[] = [
      this.player,
      ...this.bots.map((b) => b.actor)
    ]
      .map((a) => ({
        name: a.palette.name,
        kills: a.kills,
        deaths: a.deaths,
        isPlayer: a.id === this.player.id
      }))
      .sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);

    this.registry.set(REGISTRY_LEADERBOARD, leaderboard);
    this.registry.set(REGISTRY_MATCH_OVER, true);
  }

  update(_time: number, delta: number): void {
    const dt = Math.min(delta / 1000, 0.05);

    this.matchStarted =
      (this.registry.get(REGISTRY_MATCH_STARTED) as boolean | undefined) ??
      false;

    this.noGrenadesAlertTimer = Math.max(0, this.noGrenadesAlertTimer - dt);

    if (!this.matchStarted) {
      this.grenadeAimController.reset();
      this.grenadePreview = null;
      const neutral = createEmptyInputState();
      for (const actor of this.allActors) {
        actor.update(neutral, dt);
      }
      this.updateParallaxBackground();
      this.publishHudState();
      return;
    }

    if (!this.appliedStarterLoadout) {
      this.appliedStarterLoadout = true;
      const chosen =
        (this.registry.get(REGISTRY_SELECTED_STARTER) as
          | FirearmWeaponDefinition['id']
          | undefined) ?? weaponsCatalog.defaultStarterPrimary;
      this.player.setStarterPrimary(chosen);

      const chosenDiff =
        (this.registry.get(REGISTRY_SELECTED_DIFFICULTY) as
          | DifficultyId
          | undefined) ?? difficultyConfig.defaultDifficulty;
      for (const bot of this.bots) {
        bot.controller.setDifficulty(chosenDiff);
        bot.actor.accuracyMultiplier = bot.controller.profile.accuracyMultiplier;
      }
    }

    if (this.matchOver) {
      this.grenadeAimController.reset();
      this.grenadePreview = null;
      const neutral = createEmptyInputState();
      for (const actor of this.allActors) {
        actor.update(neutral, dt);
      }
      this.updateCameraZoom(false, dt);
      this.updateParallaxBackground();
      this.publishHudState();
      return;
    }

    this.elapsedSec += dt;
    this.matchRemainingSec = Math.max(0, this.matchRemainingSec - dt);
    if (this.matchRemainingSec <= 0) {
      this.finishMatch();
      return;
    }

    // 1. Player update, gun fire, Cleaver melee, Grenade, & Zoom
    const shoulder = this.player.getShoulderWorldPosition();
    const muzzle = this.player.avatar.getMuzzleWorldPosition(
      this.player.getEffectiveAimAngle(),
      undefined,
      this.player.isCrouching
    );
    const playerInput = this.player.isAlive()
      ? this.inputReader.read(
          this.player.body.blocked.down,
          this.player.body.velocity.y,
          shoulder.x,
          shoulder.y,
          muzzle.x,
          muzzle.y
        )
      : createEmptyInputState();

    const activeWeaponDef = getFirearmDefinition(
      this.player.getActiveWeaponState().weaponId
    );
    const weaponHasScope = Boolean(
      activeWeaponDef.zoom && activeWeaponDef.zoom > 1
    );
    const aimStep = this.grenadeAimController.step(
      {
        rmbDown: Boolean(playerInput.rmbDown),
        rmbJustPressed: Boolean(playerInput.rmbJustPressed),
        gDown: Boolean(playerInput.gDown),
        gJustPressed: Boolean(playerInput.gJustPressed),
        cancelPressed: Boolean(playerInput.cancelPressed),
        swapPressed: playerInput.swap,
        alive: this.player.isAlive(),
        grenades: this.player.grenades,
        grenadeCooldown: this.player.grenadeCooldown,
        weaponHasScope
      },
      dt
    );

    if (aimStep.noGrenadesAlert) {
      this.noGrenadesAlertTimer = 1.1;
    }
    if (aimStep.cancelled && playerInput.cancelPressed) {
      playerInput.reload = false;
    }
    if (aimStep.aiming) {
      // Firing and scope are disabled while aiming a grenade
      playerInput.fire = false;
      playerInput.zoom = false;
    }

    this.player.update(playerInput, dt);

    if (aimStep.aiming && this.player.isAlive()) {
      const gCfg = gameConfig.combat.grenade;
      const launch = computeGrenadeLaunch(
        this.player,
        playerInput.aimAngle,
        aimStep.holdTime
      );
      const simSteps = Math.round(gCfg.maxPreviewTime / gCfg.fixedStep);
      this.grenadePreview = simulateGrenade(
        { x: launch.originX, y: launch.originY },
        { vx: launch.vx, vy: launch.vy },
        simSteps,
        this.groundLayer,
        this.onewayLayer,
        this.mapWidthPx
      );
      this.grenadeChargeRatio = aimStep.chargeRatio;
      this.grenadeLaunchOrigin = { x: launch.originX, y: launch.originY };
      this.grenadeSelfDanger = doesExplosionHurtActor(
        this.grenadePreview.endX,
        this.grenadePreview.endY,
        this.player
      );
    } else if (aimStep.shouldThrow && this.player.isAlive()) {
      const launch = computeGrenadeLaunch(
        this.player,
        playerInput.aimAngle,
        aimStep.throwHoldTime
      );
      this.weaponSystem.throwGrenadeWithVelocity(
        this.player,
        launch.originX,
        launch.originY,
        launch.vx,
        launch.vy
      );
      this.grenadePreview = null;
      this.grenadeSelfDanger = false;
      this.grenadeChargeRatio = 0;
      this.grenadeLaunchOrigin = null;
    } else {
      this.grenadePreview = null;
      this.grenadeSelfDanger = false;
      this.grenadeChargeRatio = 0;
      this.grenadeLaunchOrigin = null;
    }

    const playerTargets = [this.dummy, ...this.bots.map((b) => b.actor)];
    if (
      this.weaponSystem.updateActor(
        this.player,
        playerInput,
        playerTargets,
        this.allActors,
        dt
      )
    ) {
      this.shotPulseCount += 1;
      this.registry.set(REGISTRY_SHOT_PULSE, this.shotPulseCount);
    }

    // 2. Stationary Dummy Actor
    const dummyInput = this.buildDummyInput(dt);
    this.dummy.update(dummyInput, dt);
    this.weaponSystem.updateActor(
      this.dummy,
      dummyInput,
      [this.player],
      this.allActors,
      dt
    );

    // 3. 5 AI Bots (FFA combat + pickup seeking + hearing + Cleaver melee, no zoom)
    const activePickups = this.pickupSystem.getActivePickups();
    const ffaCombatants = [this.player, ...this.bots.map((b) => b.actor)];
    for (const bot of this.bots) {
      const botInput = bot.actor.isAlive()
        ? bot.controller.think(
            bot.actor,
            ffaCombatants,
            activePickups,
            this.weaponSystem,
            this.killY,
            dt,
            this.groundLayer,
            this.onewayLayer,
            this.mapWidthPx
          )
        : createEmptyInputState();
      bot.actor.update(botInput, dt);
      const botTargets = ffaCombatants.filter((a) => a.id !== bot.actor.id);
      if (
        this.weaponSystem.updateActor(
          bot.actor,
          botInput,
          botTargets,
          this.allActors,
          dt
        )
      ) {
        bot.controller.notifyShotFired();
      }
    }

    // 4. Pooled projectiles, rockets, grenades, hazards, respawns, & pickups
    this.weaponSystem.updateProjectiles(this.allActors, dt);

    for (const actor of this.allActors) {
      if (actor.isAlive() && actor.rect.y >= this.killY) {
        this.damageSystem.applyHazardKill(actor);
      }
    }

    this.spawnSystem.update(this.allActors, dt);
    this.pickupSystem.update(this.allActors, this.elapsedSec, dt);

    this.updateCameraZoom(playerInput.zoom, dt);
    this.updateParallaxBackground();
    this.publishHudState();

    const telemetry: PlayerDebugTelemetry = {
      vx: this.player.body.velocity.x,
      vy: this.player.body.velocity.y,
      onFloor: this.player.body.onFloor(),
      input: playerInput
    };
    this.registry.set(REGISTRY_DEBUG_TELEMETRY, telemetry);
  }
}
