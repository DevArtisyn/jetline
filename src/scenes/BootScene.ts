import Phaser from 'phaser';
import { gameConfig, TileVisualConfig } from '../data/config';
import fallbackMapJson from '../maps/skyreach-ridge.json';

export const REGISTRY_ACTIVE_MAP_KEY = 'activeMapKey';
export const REGISTRY_ACTIVE_TILESET_KEY = 'activeTilesetKey';
export const REGISTRY_ACTIVE_BG_KEY = 'activeBgKey';
export const REGISTRY_ACTIVE_CROSSHAIR_KEY = 'activeCrosshairKey';
export const REGISTRY_ACTIVE_AIM_ARROW_KEY = 'activeAimArrowKey';

/**
 * Boot scene: loads external map JSON, tileset image, and optional background image
 * configured in config.json, and generates safe procedural fallbacks if missing.
 */
export class BootScene extends Phaser.Scene {
  private readonly failedKeys = new Set<string>();

  constructor() {
    super({ key: 'BootScene' });
  }

  preload(): void {
    const {
      mapKey,
      mapPath,
      tilesetKey,
      tilesetImage,
      backgroundKey,
      backgroundImage
    } = gameConfig.map;

    this.failedKeys.clear();
    this.load.on(
      Phaser.Loader.Events.FILE_LOAD_ERROR,
      (file: Phaser.Loader.File) => {
        this.failedKeys.add(file.key);
        console.warn(
          `[BootScene] Failed to load "${file.key}" from "${file.url}". Falling back to placeholder.`
        );
      }
    );

    this.load.tilemapTiledJSON(mapKey, mapPath);
    this.load.image(tilesetKey, tilesetImage);
    if (backgroundImage) {
      this.load.image(backgroundKey, backgroundImage);
    }

    const { crosshair } = gameConfig.hud;
    const { aimArrow } = gameConfig.combat;
    this.load.image(crosshair.key, crosshair.image);
    this.load.image(aimArrow.key, aimArrow.image);
  }

  create(): void {
    const {
      mapKey,
      tilesetKey,
      backgroundKey,
      backgroundImage,
      fallbackMapKey,
      fallbackTilesetKey,
      fallbackBackgroundKey
    } = gameConfig.map;

    this.buildProceduralTileset(fallbackTilesetKey);
    this.cache.tilemap.add(fallbackMapKey, {
      format: Phaser.Tilemaps.Formats.TILED_JSON,
      data: fallbackMapJson
    });

    const mapLoaded =
      !this.failedKeys.has(mapKey) && this.cache.tilemap.exists(mapKey);
    if (!mapLoaded) {
      console.warn(
        `[BootScene] Using fallback tilemap "${fallbackMapKey}" instead of "${mapKey}".`
      );
    }

    const tilesetLoaded =
      !this.failedKeys.has(tilesetKey) && this.textures.exists(tilesetKey);
    if (!tilesetLoaded) {
      console.warn(
        `[BootScene] Using procedural fallback tileset "${fallbackTilesetKey}" instead of "${tilesetKey}".`
      );
    }

    let activeBgKey = '';
    if (backgroundImage) {
      const bgLoaded =
        !this.failedKeys.has(backgroundKey) &&
        this.textures.exists(backgroundKey);
      if (!bgLoaded) {
        console.warn(
          `[BootScene] Using procedural fallback background "${fallbackBackgroundKey}" instead of "${backgroundKey}".`
        );
        this.buildProceduralBackground(fallbackBackgroundKey);
        activeBgKey = fallbackBackgroundKey;
      } else {
        activeBgKey = backgroundKey;
      }
    }

    this.registry.set(
      REGISTRY_ACTIVE_MAP_KEY,
      mapLoaded ? mapKey : fallbackMapKey
    );
    this.registry.set(
      REGISTRY_ACTIVE_TILESET_KEY,
      tilesetLoaded ? tilesetKey : fallbackTilesetKey
    );
    this.registry.set(REGISTRY_ACTIVE_BG_KEY, activeBgKey);

    const { crosshair } = gameConfig.hud;
    const crosshairLoaded =
      !this.failedKeys.has(crosshair.key) &&
      this.textures.exists(crosshair.key);
    if (!crosshairLoaded) {
      this.buildProceduralCrosshair(crosshair.fallbackKey);
    }
    this.registry.set(
      REGISTRY_ACTIVE_CROSSHAIR_KEY,
      crosshairLoaded ? crosshair.key : crosshair.fallbackKey
    );

    const { aimArrow } = gameConfig.combat;
    const aimArrowLoaded =
      !this.failedKeys.has(aimArrow.key) &&
      this.textures.exists(aimArrow.key);
    if (!aimArrowLoaded) {
      this.buildProceduralAimArrow(aimArrow.fallbackKey);
    }
    this.registry.set(
      REGISTRY_ACTIVE_AIM_ARROW_KEY,
      aimArrowLoaded ? aimArrow.key : aimArrow.fallbackKey
    );

    this.scene.start('GameScene');
  }

  private buildProceduralCrosshair(key: string): void {
    if (this.textures.exists(key)) {
      this.textures.remove(key);
    }
    const size = 40;
    const c = size / 2;
    const canvasTex = this.textures.createCanvas(key, size, size);
    if (!canvasTex) {
      return;
    }
    const ctx = canvasTex.getContext();
    ctx.strokeStyle = '#141619';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(c, c, 13, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(c, c, 8, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(c, 2);
    ctx.lineTo(c, 11);
    ctx.moveTo(c, 29);
    ctx.lineTo(c, 38);
    ctx.moveTo(2, c);
    ctx.lineTo(11, c);
    ctx.moveTo(29, c);
    ctx.lineTo(38, c);
    ctx.stroke();
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(c - 1.5, c - 1.5, 3, 3);
    canvasTex.refresh();
  }

  private buildProceduralAimArrow(key: string): void {
    if (this.textures.exists(key)) {
      this.textures.remove(key);
    }
    const size = 28;
    const canvasTex = this.textures.createCanvas(key, size, size);
    if (!canvasTex) {
      return;
    }
    const ctx = canvasTex.getContext();
    ctx.fillStyle = '#f59e0b';
    ctx.strokeStyle = '#141619';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(25, 14);
    ctx.lineTo(14, 5);
    ctx.lineTo(14, 10);
    ctx.lineTo(5, 10);
    ctx.lineTo(5, 18);
    ctx.lineTo(14, 18);
    ctx.lineTo(14, 23);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    canvasTex.refresh();
  }

  private buildProceduralBackground(key: string): void {
    if (this.textures.exists(key)) {
      this.textures.remove(key);
    }
    const w = gameConfig.display.width;
    const h = gameConfig.display.height;
    const canvasTex = this.textures.createCanvas(key, w, h);
    if (!canvasTex) {
      return;
    }

    const ctx = canvasTex.getContext();
    ctx.fillStyle = gameConfig.display.backgroundColor;
    ctx.fillRect(0, 0, w, h);
    canvasTex.refresh();
  }

  private buildProceduralTileset(tilesetKey: string): void {
    const { tileSize, tiles } = gameConfig.map;
    if (this.textures.exists(tilesetKey)) {
      this.textures.remove(tilesetKey);
    }

    const canvasTex = this.textures.createCanvas(
      tilesetKey,
      tiles.length * tileSize,
      tileSize
    );
    if (!canvasTex) {
      throw new Error('Failed to create procedural tileset canvas texture.');
    }

    const ctx = canvasTex.getContext();
    tiles.forEach((tile, index) => {
      this.drawTile(ctx, index * tileSize, tileSize, tile);
    });

    canvasTex.refresh();
  }

  private drawPolygonRock(
    ctx: CanvasRenderingContext2D,
    x: number,
    s: number,
    tile: TileVisualConfig
  ): void {
    ctx.fillStyle = tile.shadow ?? tile.fill;
    ctx.fillRect(x, 0, s, s);
    ctx.fillStyle = tile.fill;
    ctx.fillRect(x + 1, 1, 14, 13);
    ctx.fillRect(x + 17, 1, 14, 13);
    ctx.fillRect(x + 1, 16, 12, 15);
    ctx.fillRect(x + 15, 15, 16, 16);
    ctx.fillStyle = tile.accent;
    ctx.fillRect(x + 2, 2, 12, 2);
    ctx.fillRect(x + 18, 2, 12, 2);
  }

  private drawMasonry(
    ctx: CanvasRenderingContext2D,
    x: number,
    s: number,
    tile: TileVisualConfig
  ): void {
    ctx.fillStyle = tile.shadow ?? tile.fill;
    ctx.fillRect(x, 0, s, s);
    ctx.fillStyle = tile.fill;
    ctx.fillRect(x + 1, 1, 18, 14);
    ctx.fillRect(x + 20, 1, 11, 14);
    ctx.fillRect(x + 1, 17, 10, 14);
    ctx.fillRect(x + 12, 17, 19, 14);
    ctx.fillStyle = tile.accent;
    ctx.fillRect(x + 1, 1, 18, 2);
    ctx.fillRect(x + 20, 1, 11, 2);
  }

  private drawGrassTop(
    ctx: CanvasRenderingContext2D,
    x: number,
    s: number,
    fill: string,
    hi: string
  ): void {
    ctx.fillStyle = fill;
    ctx.fillRect(x, 0, s, 7);
    ctx.fillStyle = hi;
    ctx.fillRect(x, 0, s, 3);
  }

  private drawTile(
    ctx: CanvasRenderingContext2D,
    x: number,
    s: number,
    tile: TileVisualConfig
  ): void {
    switch (tile.kind) {
      case 'rock_interior':
        this.drawPolygonRock(ctx, x, s, tile);
        break;
      case 'rock_masonry':
        this.drawMasonry(ctx, x, s, tile);
        break;
      case 'rock_grass':
        this.drawPolygonRock(ctx, x, s, {
          ...tile,
          accent: '#bab0a1'
        });
        this.drawGrassTop(ctx, x, s, tile.accent, tile.highlight ?? tile.accent);
        break;
      case 'masonry_grass':
        this.drawMasonry(ctx, x, s, {
          ...tile,
          accent: '#bab0a1'
        });
        this.drawGrassTop(ctx, x, s, tile.accent, tile.highlight ?? tile.accent);
        break;
      case 'cave':
        ctx.fillStyle = tile.fill;
        ctx.fillRect(x, 0, s, s);
        ctx.fillStyle = tile.accent;
        ctx.fillRect(x + 5, 7, 5, 4);
        ctx.fillRect(x + 19, 17, 6, 5);
        break;
      case 'stone':
        ctx.fillStyle = tile.fill;
        ctx.fillRect(x, 0, s, s);
        ctx.fillStyle = tile.accent;
        ctx.fillRect(x + 1, 1, s - 2, 3);
        ctx.fillStyle = tile.shadow ?? tile.accent;
        ctx.fillRect(x + 1, s - 4, s - 2, 3);
        break;
      case 'window':
        ctx.fillStyle = tile.fill;
        ctx.fillRect(x, 0, s, s);
        ctx.fillStyle = tile.shadow ?? tile.accent;
        ctx.fillRect(x + 6, 8, s - 12, s - 16);
        ctx.strokeStyle = tile.accent;
        ctx.lineWidth = 2;
        ctx.strokeRect(x + 6, 8, s - 12, s - 16);
        break;
      case 'oneway':
        ctx.fillStyle = tile.fill;
        ctx.fillRect(x + 1, 4, s - 2, (tile.deckHeight ?? 12) - 3);
        this.drawGrassTop(ctx, x, s, tile.accent, '#87f042');
        break;
      case 'hazard':
        ctx.fillStyle = tile.fill;
        ctx.fillRect(x, s - 6, s, 6);
        ctx.fillStyle = tile.accent;
        ctx.fillRect(x, s - 8, s, 2);
        break;
    }
  }
}
