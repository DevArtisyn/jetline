import Phaser from 'phaser';
import { gameConfig, parseHexColor } from '../data/config';
import {
  REGISTRY_ACTIVE_MAP_KEY,
  REGISTRY_ACTIVE_TILESET_KEY
} from '../scenes/BootScene';

export const SPEC_GRID: readonly string[] = [
  '................................................................',
  '................................................................',
  '................................................................',
  '................................................................',
  '................................................................',
  '................................................................',
  '...................####.........................................',
  '....................##............................########......',
  '....................................................####........',
  '.......#####.........................####.......................',
  '...........#..........................##.........#####..........',
  '...........#...................................#####............',
  '......#######................................#####..............',
  '....###########............................#####................',
  '......#######...........##.......##.............................',
  '........###.............###########..................#######....',
  '..........................#######......................###......',
  '............................###.................................',
  '......................................................######....',
  '................................................................',
  '...........................................................#....',
  '...............................###.........................#....',
  '..###############.............#####...##########################',
  '..###############.............#####...##########################',
  '..##############################################################',
  '...############################################################.',
  '.....########################################################...',
  '............#########################################...........',
  '................................................................',
  '................................................................'
];

export type WaypointEdgeType = 'walk' | 'jump' | 'fly' | 'drop';

export interface WaypointEdge {
  to: string;
  type: WaypointEdgeType;
}

export interface MapPoint {
  name: string;
  type: 'spawn' | 'pickup' | 'waypoint';
  x: number;
  y: number;
  properties: Record<string, string | number | boolean>;
  edges?: WaypointEdge[];
}

export interface MapVerificationResult {
  lines: string[];
  matchesSpec: boolean;
  diffs: Array<{ col: number; row: number; expected: string; actual: string }>;
}

export interface LoadedSkyreachMap {
  tilemap: Phaser.Tilemaps.Tilemap;
  decorLayer: Phaser.Tilemaps.TilemapLayer | null;
  hazardLayer: Phaser.Tilemaps.TilemapLayer | null;
  groundLayer: Phaser.Tilemaps.TilemapLayer;
  onewayLayer: Phaser.Tilemaps.TilemapLayer | null;
  foregroundLayer: Phaser.Tilemaps.TilemapLayer | null;
  decorOverlay: Phaser.GameObjects.Graphics;
  spawns: MapPoint[];
  pickups: MapPoint[];
  waypoints: MapPoint[];
  widthInPixels: number;
  heightInPixels: number;
  verification: MapVerificationResult;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function isStructureTile(col: number, row: number): boolean {
  // Keep West Perch stone hut (rows 9-12) and right stone bunker (rows 18-21) straight-edged
  if (row === 9 && col >= 7 && col <= 11) return true;
  if ((row === 10 || row === 11) && col === 11) return true;
  if (row === 12 && col >= 7 && col <= 11) return true;
  if (row === 18 && col >= 54 && col <= 59) return true;
  if ((row === 20 || row === 21) && col === 59) return true;
  return false;
}

/**
 * Draws pure-decor organic corner chamfers (8-12px), jagged underside notches,
 * vertical cliff grass tufts, and seeded pebbles without altering tile collision.
 */
function buildOrganicDecorOverlay(
  scene: Phaser.Scene,
  groundLayer: Phaser.Tilemaps.TilemapLayer,
  decorLayer: Phaser.Tilemaps.TilemapLayer | null,
  tileSize: number
): Phaser.GameObjects.Graphics {
  const cfg = gameConfig.map.restyle;
  const g = scene.add.graphics();
  g.setDepth(5);

  const w = groundLayer.tilemap.width;
  const h = groundLayer.tilemap.height;
  const r = cfg.chamferRadius;
  const notchH = cfg.notchHeight;
  const voidColor = parseHexColor(cfg.voidColor);
  const dirtColor = parseHexColor(cfg.dirtColor);
  const outlineColor = parseHexColor(cfg.outlineColor);
  const grassColor = parseHexColor(cfg.grassColor);
  const grassHi = parseHexColor(cfg.grassHighlight);
  const pebbleColor = parseHexColor(cfg.pebbleColor);
  const pebbleHi = parseHexColor(cfg.pebbleHighlight);

  const isSolid = (c: number, row: number): boolean => {
    if (c < 0 || c >= w || row < 0 || row >= h) return false;
    const t = groundLayer.getTileAt(c, row);
    return Boolean(t && t.index > 0);
  };

  const hasDirt = (c: number, row: number): boolean => {
    if (!decorLayer || c < 0 || c >= w || row < 0 || row >= h) return false;
    const t = decorLayer.getTileAt(c, row);
    return Boolean(t && t.index > 0);
  };

  const rng = mulberry32(cfg.pebbleSeed);

  const drawCornerChamfer = (
    cx: number,
    cy: number,
    dx: number,
    dy: number,
    maskColor: number,
    withGrass: boolean
  ): void => {
    const startAngle =
      dx > 0 && dy > 0
        ? Math.PI
        : dx < 0 && dy > 0
          ? -Math.PI / 2
          : dx < 0 && dy < 0
            ? 0
            : Math.PI / 2;
    const cornerX = cx;
    const cornerY = cy;
    const arcCenterX = cx + dx * r;
    const arcCenterY = cy + dy * r;

    // Mask out outer square corner with void/dirt color (visual only)
    g.fillStyle(maskColor, 1);
    g.beginPath();
    g.moveTo(cornerX, cornerY);
    g.lineTo(cornerX + dx * r, cornerY);
    g.arc(
      arcCenterX,
      arcCenterY,
      r,
      startAngle + (dx * dy > 0 ? Math.PI / 2 : 0),
      startAngle + (dx * dy > 0 ? 0 : Math.PI / 2),
      dx * dy > 0
    );
    g.lineTo(cornerX, cornerY + dy * r);
    g.closePath();
    g.fillPath();

    // Draw rounded 2px rock/grass border along the chamfer arc
    const a0 =
      dx > 0 && dy > 0
        ? Math.PI
        : dx < 0 && dy > 0
          ? -Math.PI / 2
          : dx < 0 && dy < 0
            ? 0
            : Math.PI / 2;
    const a1 = a0 + Math.PI / 2;
    if (withGrass) {
      g.lineStyle(4, grassColor, 1);
      g.beginPath();
      g.arc(arcCenterX, arcCenterY, r - 1, a0, a1, false);
      g.strokePath();
    }
    g.lineStyle(cfg.outlineWidth, outlineColor, 1);
    g.beginPath();
    g.arc(arcCenterX, arcCenterY, r, a0, a1, false);
    g.strokePath();
  };

  for (let row = 0; row < h; row++) {
    for (let col = 0; col < w; col++) {
      if (!isSolid(col, row) || isStructureTile(col, row)) {
        continue;
      }

      const px = col * tileSize;
      const py = row * tileSize;
      const above = isSolid(col, row - 1);
      const below = isSolid(col, row + 1);
      const left = isSolid(col - 1, row);
      const right = isSolid(col + 1, row);
      const useVoidMasks = !gameConfig.map.backgroundImage;

      // 1. Quarter-circle chamfers & jagged notches only on pure-black void so they don't blot out sky
      if (useVoidMasks) {
        if (!above && !left) {
          drawCornerChamfer(px, py, 1, 1, voidColor, true);
        }
        if (!above && !right) {
          drawCornerChamfer(px + tileSize, py, -1, 1, voidColor, true);
        }
        if (!below && !left) {
          const mask = hasDirt(col - 1, row) || hasDirt(col, row + 1) ? dirtColor : voidColor;
          drawCornerChamfer(px, py + tileSize, 1, -1, mask, false);
        }
        if (!below && !right) {
          const mask = hasDirt(col + 1, row) || hasDirt(col, row + 1) ? dirtColor : voidColor;
          drawCornerChamfer(px + tileSize, py + tileSize, -1, -1, mask, false);
        }

        if (!below) {
          const mask = hasDirt(col, row + 1) ? dirtColor : voidColor;
          const n1x = px + 6 + Math.floor(rng() * 6);
          const n2x = px + 18 + Math.floor(rng() * 6);
          const nh1 = notchH - 1 + Math.floor(rng() * 3);
          const nh2 = notchH - 1 + Math.floor(rng() * 3);

          for (const [nx, nh] of [
            [n1x, nh1],
            [n2x, nh2]
          ]) {
            g.fillStyle(mask, 1);
            g.fillTriangle(nx - 4, py + tileSize, nx + 4, py + tileSize, nx, py + tileSize - nh);
            g.lineStyle(cfg.outlineWidth, outlineColor, 1);
            g.lineBetween(nx - 4, py + tileSize, nx, py + tileSize - nh);
            g.lineBetween(nx, py + tileSize - nh, nx + 4, py + tileSize);
          }
        }
      }

      // 3. Vertical ledge grass tufts (not inside dirt pockets or under overhangs)
      if (above && !left && !hasDirt(col - 1, row) && rng() < cfg.sideTuftChance) {
        const ty = py + 8 + Math.floor(rng() * 14);
        g.fillStyle(grassColor, 1);
        g.fillTriangle(px, ty - 4, px, ty + 4, px - 6, ty - 2);
        g.lineStyle(1.5, outlineColor, 1);
        g.strokeTriangle(px, ty - 4, px, ty + 4, px - 6, ty - 2);
      }
      if (above && !right && !hasDirt(col + 1, row) && rng() < cfg.sideTuftChance) {
        const ty = py + 8 + Math.floor(rng() * 14);
        g.fillStyle(grassColor, 1);
        g.fillTriangle(px + tileSize, ty - 4, px + tileSize, ty + 4, px + tileSize + 6, ty - 2);
        g.lineStyle(1.5, outlineColor, 1);
        g.strokeTriangle(px + tileSize, ty - 4, px + tileSize, ty + 4, px + tileSize + 6, ty - 2);
      }

      // 4. Scattered small grey pebbles on flat tops (seeded deterministic random)
      if (!above && rng() < cfg.pebbleChance) {
        const cx = px + 6 + Math.floor(rng() * 18);
        const pw = 4 + Math.floor(rng() * 4);
        const ph = 3 + Math.floor(rng() * 2);
        g.fillStyle(pebbleColor, 1);
        g.fillRoundedRect(cx, py - ph + 1, pw, ph, 1);
        g.fillStyle(pebbleHi, 1);
        g.fillRect(cx + 1, py - ph + 1, Math.max(1, pw - 2), 1);
        g.lineStyle(1.5, outlineColor, 1);
        g.strokeRoundedRect(cx, py - ph + 1, pw, ph, 1);
        // Subtle green highlight blade beside pebble
        g.fillStyle(grassHi, 1);
        g.fillRect(cx - 2, py - 2, 2, 2);
      }
    }
  }

  return g;
}

/**
 * Generates an ASCII dump directly from live collision flags on groundLayer & onewayLayer,
 * logs the 30x64 dump, and checks exact parity against SPEC_GRID.
 */
function verifyLiveCollisionMap(
  groundLayer: Phaser.Tilemaps.TilemapLayer,
  onewayLayer: Phaser.Tilemaps.TilemapLayer | null
): MapVerificationResult {
  const rows = groundLayer.tilemap.height;
  const cols = groundLayer.tilemap.width;
  const lines: string[] = [];
  const diffs: MapVerificationResult['diffs'] = [];

  for (let r = 0; r < rows; r++) {
    let line = '';
    for (let c = 0; c < cols; c++) {
      const gTile = groundLayer.getTileAt(c, r);
      const oTile = onewayLayer?.getTileAt(c, r);
      const actual =
        gTile && gTile.collides
          ? '#'
          : oTile && oTile.collideUp
            ? '='
            : '.';
      line += actual;

      const expected = SPEC_GRID[r]?.[c] ?? '?';
      if (actual !== expected) {
        diffs.push({ col: c, row: r, expected, actual });
      }
    }
    lines.push(line);
  }

  console.log('[LiveCollisionASCII]\n' + lines.join('\n'));
  if (diffs.length === 0 && rows === SPEC_GRID.length) {
    console.log('MAP MATCHES SPEC');
  } else {
    console.warn('MAP MISMATCHES:', diffs);
  }

  return {
    lines,
    matchesSpec: diffs.length === 0 && rows === SPEC_GRID.length,
    diffs
  };
}

function parseTiledProperties(
  rawProps?: Array<{ name: string; value: string | number | boolean }>
): Record<string, string | number | boolean> {
  const result: Record<string, string | number | boolean> = {};
  if (!Array.isArray(rawProps)) {
    return result;
  }
  for (const prop of rawProps) {
    result[prop.name] = prop.value;
  }
  return result;
}

function parseWaypointEdges(
  props: Record<string, string | number | boolean>
): WaypointEdge[] {
  const raw = props.edges;
  if (typeof raw !== 'string') {
    return [];
  }
  try {
    const parsed = JSON.parse(raw) as WaypointEdge[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function tryCreateTileLayer(
  tilemap: Phaser.Tilemaps.Tilemap,
  layerName: string,
  tileset: Phaser.Tilemaps.Tileset,
  depth: number
): Phaser.Tilemaps.TilemapLayer | null {
  if (tilemap.getLayerIndex(layerName) === null) {
    return null;
  }
  const layer = tilemap.createLayer(layerName, tileset, 0, 0, false);
  if (!(layer instanceof Phaser.Tilemaps.TilemapLayer)) {
    return null;
  }
  layer.setDepth(depth);
  return layer;
}

function attachTilesetWithFallback(
  tilemap: Phaser.Tilemaps.Tilemap,
  tilesetName: string,
  activeTilesetKey: string,
  fallbackTilesetKey: string,
  tileSize: number
): Phaser.Tilemaps.Tileset {
  const direct = tilemap.addTilesetImage(
    tilesetName,
    activeTilesetKey,
    tileSize,
    tileSize,
    0,
    0
  );
  if (direct) {
    return direct;
  }

  const firstEmbeddedName = tilemap.tilesets[0]?.name;
  if (firstEmbeddedName && firstEmbeddedName !== tilesetName) {
    console.warn(
      `[SkyreachMap] Tileset "${tilesetName}" not found in map; trying embedded "${firstEmbeddedName}".`
    );
    const matched = tilemap.addTilesetImage(
      firstEmbeddedName,
      activeTilesetKey,
      tileSize,
      tileSize,
      0,
      0
    );
    if (matched) {
      return matched;
    }
  }

  console.warn(
    `[SkyreachMap] Falling back to procedural tileset "${fallbackTilesetKey}".`
  );
  const fallback = tilemap.addTilesetImage(
    firstEmbeddedName ?? tilesetName,
    fallbackTilesetKey,
    tileSize,
    tileSize,
    0,
    0
  );
  if (!fallback) {
    throw new Error('Failed to attach both primary and fallback tilesets.');
  }
  return fallback;
}

/**
 * Loads the Tiled JSON map, configures collisions on 'ground' and 'oneway' only,
 * builds organic visual decor, parses objects, and runs live collision verification.
 */
export function loadSkyreachMap(scene: Phaser.Scene): LoadedSkyreachMap {
  const {
    mapKey,
    tilesetName,
    tilesetKey,
    fallbackMapKey,
    fallbackTilesetKey,
    tileSize,
    layers
  } = gameConfig.map;

  const activeMapKey =
    (scene.registry.get(REGISTRY_ACTIVE_MAP_KEY) as string | undefined) ??
    mapKey;
  let activeTilesetKey =
    (scene.registry.get(REGISTRY_ACTIVE_TILESET_KEY) as string | undefined) ??
    tilesetKey;

  let tilemap: Phaser.Tilemaps.Tilemap;
  try {
    tilemap = scene.make.tilemap({ key: activeMapKey });
    if (tilemap.getLayerIndex(layers.ground) === null) {
      throw new Error(`Missing required "${layers.ground}" layer.`);
    }
  } catch (err) {
    console.warn(
      `[SkyreachMap] Map "${activeMapKey}" invalid or missing (${String(err)}). Using "${fallbackMapKey}".`
    );
    tilemap = scene.make.tilemap({ key: fallbackMapKey });
    activeTilesetKey = fallbackTilesetKey;
  }

  const tileset = attachTilesetWithFallback(
    tilemap,
    tilesetName,
    activeTilesetKey,
    fallbackTilesetKey,
    tileSize
  );

  // Depth order: black void -> decor dirt pockets (0) -> hazard (1) -> ground (2) -> oneway (3) -> organic decor overlay (5) -> actors (20) -> foreground (40)
  const decorLayer = tryCreateTileLayer(tilemap, layers.decor, tileset, 0);
  const hazardLayer = tryCreateTileLayer(tilemap, layers.hazard, tileset, 1);
  const groundLayer = tryCreateTileLayer(tilemap, layers.ground, tileset, 2);
  const onewayLayer = tryCreateTileLayer(tilemap, layers.oneway, tileset, 3);
  const foregroundLayer = tryCreateTileLayer(
    tilemap,
    layers.foreground,
    tileset,
    40
  );

  if (!groundLayer) {
    throw new Error(`Required "${layers.ground}" layer could not be created.`);
  }

  // Only 'ground' and 'oneway' collide; 'decor', 'hazard', and 'foreground' never collide solidly.
  groundLayer.setCollisionByExclusion([-1]);
  onewayLayer?.forEachTile((tile) => {
    if (tile.index > 0) {
      tile.setCollision(false, false, true, false, false);
    }
  });

  const decorOverlay = buildOrganicDecorOverlay(
    scene,
    groundLayer,
    decorLayer,
    tileSize
  );

  const spawns: MapPoint[] = [];
  const pickups: MapPoint[] = [];
  const waypoints: MapPoint[] = [];

  const objectLayer = tilemap.getObjectLayer(layers.objects);
  if (objectLayer) {
    for (const obj of objectLayer.objects) {
      if (obj.x === undefined || obj.y === undefined) {
        continue;
      }

      const rawProps = obj.properties as
        | Array<{ name: string; value: string | number | boolean }>
        | undefined;
      const properties = parseTiledProperties(rawProps);
      const wpId =
        typeof properties.id === 'string' && properties.id.length > 0
          ? properties.id
          : obj.name ?? '';

      const point: MapPoint = {
        name: wpId,
        type: (obj.type as MapPoint['type']) ?? 'waypoint',
        x: obj.x,
        y: obj.y,
        properties
      };

      if (point.type === 'spawn') {
        spawns.push(point);
      } else if (point.type === 'pickup') {
        pickups.push(point);
      } else if (point.type === 'waypoint') {
        point.edges = parseWaypointEdges(properties);
        waypoints.push(point);
      }
    }
  }

  console.log('[MapValidation]', {
    mapKey: activeMapKey,
    tilesetKey: activeTilesetKey,
    sizeTiles: `${tilemap.width}x${tilemap.height}`,
    sizePixels: `${tilemap.widthInPixels}x${tilemap.heightInPixels}`,
    layers: tilemap.layers.map((l) => l.name),
    spawns: spawns.length,
    pickups: pickups.length,
    waypoints: waypoints.length
  });

  const verification = verifyLiveCollisionMap(groundLayer, onewayLayer);

  return {
    tilemap,
    decorLayer,
    hazardLayer,
    groundLayer,
    onewayLayer,
    foregroundLayer,
    decorOverlay,
    spawns,
    pickups,
    waypoints,
    widthInPixels: tilemap.widthInPixels,
    heightInPixels: tilemap.heightInPixels,
    verification
  };
}
