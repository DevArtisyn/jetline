import Phaser from 'phaser';
import { gameConfig, parseHexColor } from '../data/config';
import { Actor } from '../entities/Actor';
import { LoadedSkyreachMap, MapPoint } from '../maps/SkyreachMap';

/**
 * Debug visualization overlay (toggled with F2) that draws the 32px tile grid,
 * spawns, pickups, waypoints with typed edges, and kill-zone line.
 */
export class MapDebugOverlay {
  private readonly container: Phaser.GameObjects.Container;
  private visible = false;

  constructor(scene: Phaser.Scene, map: LoadedSkyreachMap) {
    this.container = scene.add.container(0, 0);
    this.container.setDepth(500);
    this.container.setVisible(false);

    this.drawOverlay(scene, map);
    window.addEventListener('keydown', this.handleKeyDown);
  }

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'F2' || event.repeat) {
      return;
    }
    event.preventDefault();
    this.visible = !this.visible;
    this.container.setVisible(this.visible);
  };

  private drawOverlay(scene: Phaser.Scene, map: LoadedSkyreachMap): void {
    const { tileSize, killRow, debug: debugCfg } = gameConfig.map;
    const graphics = scene.add.graphics();
    this.container.add(graphics);

    this.drawTileGrid(scene, graphics, map, tileSize);

    const spawnColor = parseHexColor(debugCfg.spawnColor);
    const pickupColor = parseHexColor(debugCfg.pickupColor);
    const waypointColor = parseHexColor(debugCfg.waypointColor);
    const boundaryColor = parseHexColor(debugCfg.boundaryColor);
    const r = debugCfg.markerRadius;

    const killY = killRow * tileSize;
    graphics.lineStyle(2, boundaryColor, 0.75);
    graphics.lineBetween(0, killY - 1, map.widthInPixels, killY - 1);

    const wpByName = new Map<string, MapPoint>();
    for (const wp of map.waypoints) {
      wpByName.set(wp.name, wp);
    }

    for (const wp of map.waypoints) {
      for (const edge of wp.edges ?? []) {
        const target = wpByName.get(edge.to);
        if (!target) {
          continue;
        }
        const edgeColor = parseHexColor(debugCfg.edgeColors[edge.type]);
        graphics.lineStyle(1.5, edgeColor, debugCfg.lineAlpha);
        graphics.lineBetween(wp.x, wp.y, target.x, target.y);
      }
    }

    this.drawPoints(scene, graphics, map.waypoints, waypointColor, r - 2, 'W');
    this.drawPoints(scene, graphics, map.pickups, pickupColor, r, 'P');
    this.drawPoints(scene, graphics, map.spawns, spawnColor, r, '');
  }

  private drawTileGrid(
    scene: Phaser.Scene,
    graphics: Phaser.GameObjects.Graphics,
    map: LoadedSkyreachMap,
    tileSize: number
  ): void {
    const debugCfg = gameConfig.map.debug;
    const gridColor = parseHexColor(debugCfg.gridColor);
    const cols = map.tilemap.width;
    const rows = map.tilemap.height;

    graphics.lineStyle(1, gridColor, debugCfg.gridAlpha);
    for (let c = 0; c <= cols; c++) {
      const x = c * tileSize;
      graphics.lineBetween(x, 0, x, map.heightInPixels);
    }
    for (let r = 0; r <= rows; r++) {
      const y = r * tileSize;
      graphics.lineBetween(0, y, map.widthInPixels, y);
    }

    const step = debugCfg.gridLabelStep;
    for (let c = 0; c < cols; c += step) {
      this.container.add(
        scene.add.text(c * tileSize + 2, 2, `${c}`, {
          fontFamily: 'monospace',
          fontSize: debugCfg.fontSize,
          color: debugCfg.textColor,
          backgroundColor: debugCfg.labelBackground
        })
      );
    }
    for (let r = 0; r < rows; r += step) {
      this.container.add(
        scene.add.text(2, r * tileSize + 2, `${r}`, {
          fontFamily: 'monospace',
          fontSize: debugCfg.fontSize,
          color: debugCfg.textColor,
          backgroundColor: debugCfg.labelBackground
        })
      );
    }
  }

  private drawPoints(
    scene: Phaser.Scene,
    graphics: Phaser.GameObjects.Graphics,
    points: MapPoint[],
    color: number,
    radius: number,
    prefix: string
  ): void {
    const debugCfg = gameConfig.map.debug;
    const strokeColor = parseHexColor(debugCfg.strokeColor);

    points.forEach((pt, idx) => {
      graphics.fillStyle(color, 0.92);
      graphics.fillCircle(pt.x, pt.y, radius);
      graphics.lineStyle(1.5, strokeColor, 1);
      graphics.strokeCircle(pt.x, pt.y, radius);

      const baseLabel = prefix ? `${prefix}${idx + 1}` : pt.name;
      const suffix =
        pt.type === 'pickup' && typeof pt.properties.kind === 'string'
          ? `:${pt.properties.kind}`
          : '';

      const label = scene.add
        .text(pt.x, pt.y - radius - 6, `${baseLabel}${suffix}`, {
          fontFamily: 'monospace',
          fontSize: debugCfg.fontSize,
          color: debugCfg.textColor,
          backgroundColor: debugCfg.labelBackground
        })
        .setOrigin(0.5, 1);
      this.container.add(label);
    });
  }

  destroy(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    this.container.destroy();
  }
}

/**
 * Live collision-box overlay (toggled with F4) showing exact ground/oneway
 * collision tiles and every actor's 18x32 body & 8px headshot hitbox.
 */
export class CollisionDebugOverlay {
  private readonly staticGraphics: Phaser.GameObjects.Graphics;
  private readonly dynamicGraphics: Phaser.GameObjects.Graphics;
  private visible = false;

  constructor(scene: Phaser.Scene, map: LoadedSkyreachMap) {
    this.staticGraphics = scene.add.graphics().setDepth(510).setVisible(false);
    this.dynamicGraphics = scene.add.graphics().setDepth(511).setVisible(false);

    this.drawTileCollisionBoxes(map);
    window.addEventListener('keydown', this.handleKeyDown);
  }

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'F4' || event.repeat) {
      return;
    }
    event.preventDefault();
    this.visible = !this.visible;
    this.staticGraphics.setVisible(this.visible);
    this.dynamicGraphics.setVisible(this.visible);
  };

  private drawTileCollisionBoxes(map: LoadedSkyreachMap): void {
    const { tileSize, debug: debugCfg } = gameConfig.map;
    const groundColor = parseHexColor(debugCfg.groundCollisionColor);
    const onewayColor = parseHexColor(debugCfg.onewayCollisionColor);

    this.staticGraphics.fillStyle(groundColor, debugCfg.collisionAlpha);
    this.staticGraphics.lineStyle(1, groundColor, 0.9);
    map.groundLayer.forEachTile((tile) => {
      if (tile.collides) {
        this.staticGraphics.fillRect(
          tile.pixelX,
          tile.pixelY,
          tileSize,
          tileSize
        );
        this.staticGraphics.strokeRect(
          tile.pixelX,
          tile.pixelY,
          tileSize,
          tileSize
        );
      }
    });

    map.onewayLayer?.forEachTile((tile) => {
      if (tile.collideUp) {
        this.staticGraphics.fillStyle(onewayColor, debugCfg.collisionAlpha + 0.15);
        this.staticGraphics.fillRect(tile.pixelX, tile.pixelY, tileSize, 6);
        this.staticGraphics.lineStyle(2, onewayColor, 0.95);
        this.staticGraphics.lineBetween(
          tile.pixelX,
          tile.pixelY + 1,
          tile.pixelX + tileSize,
          tile.pixelY + 1
        );
      }
    });
  }

  /** Redraws dynamic actor physics hitboxes and 25% headshot hitboxes when active. */
  updateActors(actors: Actor[]): void {
    if (!this.visible) {
      return;
    }
    const debugCfg = gameConfig.map.debug;
    const bodyColor = parseHexColor(debugCfg.actorCollisionColor);
    const headColor = parseHexColor(debugCfg.headCollisionColor);
    const headRect = new Phaser.Geom.Rectangle();

    this.dynamicGraphics.clear();
    for (const actor of actors) {
      if (!actor.isAlive()) {
        continue;
      }
      this.dynamicGraphics.lineStyle(1.5, bodyColor, 0.95);
      this.dynamicGraphics.strokeRect(
        actor.body.x,
        actor.body.y,
        actor.body.width,
        actor.body.height
      );

      actor.getHeadshotBounds(headRect);
      this.dynamicGraphics.lineStyle(1.5, headColor, 0.95);
      this.dynamicGraphics.strokeRect(
        headRect.x,
        headRect.y,
        headRect.width,
        headRect.height
      );
    }
  }

  destroy(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    this.staticGraphics.destroy();
    this.dynamicGraphics.destroy();
  }
}

/**
 * On-screen ASCII verification overlay (toggled with V) displaying the live
 * 30x64 collision dump and whether it matches the spec GRID.
 */
export class AsciiSpecOverlay {
  private readonly panel: HTMLDivElement;
  private visible = false;

  constructor(map: LoadedSkyreachMap) {
    this.panel = document.createElement('div');
    this.panel.style.cssText = [
      'position: fixed',
      'top: 50%',
      'left: 50%',
      'transform: translate(-50%, -50%)',
      'padding: 12px 14px',
      'background: rgba(10, 12, 16, 0.94)',
      'border: 1px solid #30363d',
      'border-radius: 6px',
      'color: #e6edf3',
      'font: 11px/1.25 monospace',
      'z-index: 1100',
      'white-space: pre',
      'display: none',
      'pointer-events: auto'
    ].join(';');

    const { matchesSpec, diffs, lines } = map.verification;
    const header = document.createElement('div');
    header.style.cssText = `font-weight: bold; margin-bottom: 8px; color: ${matchesSpec ? '#22c55e' : '#ef4444'};`;
    header.textContent = matchesSpec
      ? 'MAP MATCHES SPEC (30x64 live collision) — Press V to close'
      : `MAP MISMATCHES (${diffs.length} diffs) — Press V to close`;
    this.panel.appendChild(header);

    const body = document.createElement('pre');
    body.style.cssText = 'margin: 0; color: #cbd5e1;';
    body.textContent = lines.join('\n');
    this.panel.appendChild(body);

    if (!matchesSpec) {
      const diffNote = document.createElement('div');
      diffNote.style.cssText = 'margin-top: 8px; color: #fca5a5;';
      diffNote.textContent =
        'Diffs: ' +
        diffs
          .slice(0, 12)
          .map((d) => `(${d.col},${d.row}) exp=${d.expected} act=${d.actual}`)
          .join(', ');
      this.panel.appendChild(diffNote);
    }

    document.body.appendChild(this.panel);
    window.addEventListener('keydown', this.handleKeyDown);
  }

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    const activeTag = document.activeElement?.tagName;
    if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') {
      return;
    }
    if ((event.key === 'v' || event.key === 'V') && !event.repeat) {
      event.preventDefault();
      this.visible = !this.visible;
      this.panel.style.display = this.visible ? 'block' : 'none';
    }
  };

  destroy(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    this.panel.remove();
  }
}
