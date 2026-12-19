import Phaser from 'phaser';
import { gameConfig, parseHexColor } from '../data/config';
import { LoadedSkyreachMap, MapPoint } from '../maps/SkyreachMap';

export interface ReachabilityReport {
  totalWaypoints: number;
  reachable: string[];
  unreachable: string[];
  groundOnlyReachable: string[];
  groundOnlyUnreachable: string[];
  deadEndNodes: string[];
  missingEdgeTargets: Array<{ from: string; to: string }>;
}

/**
 * Evaluates waypoint graph reachability from S1 across typed edges
 * (walk, jump, fly, drop), reporting any unreachable nodes or dead ends.
 */
export function evaluateWaypointReachability(
  map: LoadedSkyreachMap
): ReachabilityReport {
  const byName = new Map<string, MapPoint>();
  for (const wp of map.waypoints) {
    byName.set(wp.name, wp);
  }

  const missingEdgeTargets: Array<{ from: string; to: string }> = [];
  for (const wp of map.waypoints) {
    for (const edge of wp.edges ?? []) {
      if (!byName.has(edge.to)) {
        missingEdgeTargets.push({ from: wp.name, to: edge.to });
      }
    }
  }

  // Pick the waypoint closest to S1 (first spawn) as root
  const s1 = map.spawns[0];
  let startWp = map.waypoints[0]?.name;
  if (s1 && map.waypoints.length > 0) {
    let bestDist = Infinity;
    for (const wp of map.waypoints) {
      const d = Math.hypot(wp.x - s1.x, wp.y - s1.y);
      if (d < bestDist) {
        bestDist = d;
        startWp = wp.name;
      }
    }
  }

  const bfs = (allowFly: boolean): Set<string> => {
    const visited = new Set<string>();
    if (!startWp) {
      return visited;
    }
    const queue: string[] = [startWp];
    visited.add(startWp);
    while (queue.length > 0) {
      const current = queue.shift()!;
      const node = byName.get(current);
      if (!node) {
        continue;
      }
      for (const edge of node.edges ?? []) {
        if (!allowFly && edge.type === 'fly') {
          continue;
        }
        if (byName.has(edge.to) && !visited.has(edge.to)) {
          visited.add(edge.to);
          queue.push(edge.to);
        }
      }
    }
    return visited;
  };

  const fullVisited = bfs(true);
  const groundVisited = bfs(false);

  const reachable: string[] = [];
  const unreachable: string[] = [];
  const groundOnlyReachable: string[] = [];
  const groundOnlyUnreachable: string[] = [];
  const deadEndNodes: string[] = [];

  for (const wp of map.waypoints) {
    if (fullVisited.has(wp.name)) {
      reachable.push(wp.name);
    } else {
      unreachable.push(wp.name);
    }

    if (groundVisited.has(wp.name)) {
      groundOnlyReachable.push(wp.name);
    } else {
      groundOnlyUnreachable.push(wp.name);
    }

    if ((wp.edges ?? []).length === 0) {
      deadEndNodes.push(wp.name);
    }
  }

  return {
    totalWaypoints: map.waypoints.length,
    reachable,
    unreachable,
    groundOnlyReachable,
    groundOnlyUnreachable,
    deadEndNodes,
    missingEdgeTargets
  };
}

/**
 * Interactive F3 reachability test overlay: runs graph reachability, logs any
 * unreachable waypoints to console, and highlights reachable vs unreachable nodes.
 */
export class MapReachabilityOverlay {
  private readonly container: Phaser.GameObjects.Container;
  private visible = false;
  readonly report: ReachabilityReport;

  constructor(scene: Phaser.Scene, map: LoadedSkyreachMap) {
    this.report = evaluateWaypointReachability(map);
    this.container = scene.add.container(0, 0);
    this.container.setDepth(520);
    this.container.setVisible(false);

    this.draw(scene, map);
    window.addEventListener('keydown', this.handleKeyDown);
  }

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'F3' || event.repeat) {
      return;
    }
    event.preventDefault();
    this.visible = !this.visible;
    this.container.setVisible(this.visible);

    console.log('[F3 Reachability Test]', {
      totalWaypoints: this.report.totalWaypoints,
      reachableCount: this.report.reachable.length,
      unreachable: this.report.unreachable,
      groundOnlyUnreachable: this.report.groundOnlyUnreachable,
      deadEndNodes: this.report.deadEndNodes,
      missingEdgeTargets: this.report.missingEdgeTargets
    });
  };

  private draw(scene: Phaser.Scene, map: LoadedSkyreachMap): void {
    const debugCfg = gameConfig.map.debug;
    const okColor = parseHexColor(debugCfg.reachableColor);
    const errColor = parseHexColor(debugCfg.unreachableColor);
    const unreachableSet = new Set(this.report.unreachable);

    const graphics = scene.add.graphics();
    this.container.add(graphics);

    for (const wp of map.waypoints) {
      const isOk = !unreachableSet.has(wp.name);
      const color = isOk ? okColor : errColor;
      graphics.lineStyle(2, color, 0.95);
      graphics.strokeCircle(wp.x, wp.y, debugCfg.markerRadius + 4);

      if (!isOk) {
        this.container.add(
          scene.add
            .text(wp.x, wp.y + debugCfg.markerRadius + 6, `UNREACHABLE: ${wp.name}`, {
              fontFamily: 'monospace',
              fontSize: debugCfg.fontSize,
              color: debugCfg.textColor,
              backgroundColor: debugCfg.labelBackground
            })
            .setOrigin(0.5, 0)
        );
      }
    }
  }

  destroy(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    this.container.destroy();
  }
}
