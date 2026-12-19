import rawConfig from './config.json';

export type TileVisualKind =
  | 'rock_interior'
  | 'rock_masonry'
  | 'rock_grass'
  | 'masonry_grass'
  | 'cave'
  | 'stone'
  | 'window'
  | 'oneway'
  | 'hazard';

export interface TileVisualConfig {
  id: number;
  name: string;
  kind: TileVisualKind;
  fill: string;
  accent: string;
  highlight?: string;
  shadow?: string;
  deckHeight?: number;
}

export interface GameConfigData {
  display: {
    width: number;
    height: number;
    backgroundColor: string;
  };
  physics: {
    gravityY: number;
    tileBias: number;
    onewayTolerance: number;
  };
  camera: {
    zoom: number;
    lerpX: number;
    lerpY: number;
    roundPixels: boolean;
  };
  player: {
    playerWidth: number;
    playerHeight: number;
    bodyWidth: number;
    bodyHeight: number;
    crouchBodyHeight: number;
    headHeight: number;
    headshotRatio: number;
    headRatio: number;
    defaultGrenades: number;
    maxGrenades: number;
    shoulderOffsetX: number;
    shoulderOffsetY: number;
    muzzleOffsetX: number;
    muzzleOffsetY: number;
    crouchLegHipY: number;
    crouchLegScaleY: number;
    crouchUpperBodyY: number;
    nameLabelOffsetY: number;
    nameLabelFontSize: string;
    nameLabelColor: string;
    nameLabelBackground: string;
    spawnFloorMargin: number;
    runSpeed: number;
    crouchRunSpeed: number;
    jumpVelocity: number;
    spawnX: number;
    spawnY: number;
    color: string;
    headColor: string;
    avatarAnim: {
      idleBobPx: number;
      idleDurationMs: number;
      runSwingRad: number;
      runDurationMs: number;
      airPoseDurationMs: number;
      hurtDurationMs: number;
      deathDurationMs: number;
    };
  };
  jetpack: {
    thrust: number;
    maxRiseSpeed: number;
    maxFuel: number;
    burnRate: number;
    groundRefillRate: number;
    airRefillRate: number;
    refillDelay: number;
    flame: {
      width: number;
      height: number;
      offsetY: number;
      color: string;
    };
  };
  map: {
    mapKey: string;
    mapPath: string;
    tilesetName: string;
    tilesetImage: string;
    backgroundImage: string;
    backgroundKey: string;
    backgroundParallax: number;
    tilesetKey: string;
    fallbackMapKey: string;
    fallbackTilesetKey: string;
    fallbackBackgroundKey: string;
    tileSize: number;
    ceilingRow: number;
    killRow: number;
    layers: {
      decor: string;
      hazard: string;
      ground: string;
      oneway: string;
      foreground: string;
      objects: string;
    };
    restyle: {
      chamferRadius: number;
      notchHeight: number;
      outlineColor: string;
      outlineWidth: number;
      voidColor: string;
      dirtColor: string;
      grassColor: string;
      grassHighlight: string;
      pebbleColor: string;
      pebbleHighlight: string;
      pebbleSeed: number;
      pebbleChance: number;
      sideTuftChance: number;
    };
    tiles: TileVisualConfig[];
    debug: {
      gridColor: string;
      gridAlpha: number;
      gridLabelStep: number;
      groundCollisionColor: string;
      onewayCollisionColor: string;
      actorCollisionColor: string;
      headCollisionColor: string;
      collisionAlpha: number;
      spawnColor: string;
      pickupColor: string;
      waypointColor: string;
      reachableColor: string;
      unreachableColor: string;
      edgeColors: {
        walk: string;
        jump: string;
        fly: string;
        drop: string;
      };
      boundaryColor: string;
      strokeColor: string;
      labelBackground: string;
      markerRadius: number;
      lineAlpha: number;
      fontSize: string;
      textColor: string;
    };
  };
  hud: {
    lifeBar: {
      iconX: number;
      iconY: number;
      x: number;
      y: number;
      width: number;
      height: number;
      padding: number;
      defaultHealth: number;
      defaultLives: number;
      backgroundColor: string;
      borderColor: string;
      borderWidth: number;
      fillColor: string;
      lowFillColor: string;
      lowThreshold: number;
      heartColor: string;
      heartHighlight: string;
      iconOutline: string;
      livesColors: Record<string, string>;
      fontSize: string;
    };
    fuelBar: {
      iconX: number;
      iconY: number;
      x: number;
      y: number;
      width: number;
      height: number;
      padding: number;
      backgroundColor: string;
      borderColor: string;
      borderWidth: number;
      fillColor: string;
      lowFillColor: string;
      lowThreshold: number;
      arrowColor: string;
      arrowHighlight: string;
      labelOffsetY: number;
      labelColor: string;
      fontSize: string;
    };
    pauseIcon: {
      x: number;
      y: number;
      radius: number;
      color: string;
      outline: string;
    };
    controlsHint: {
      x: number;
      y: number;
      text: string;
      color: string;
      backgroundColor: string;
      fontSize: string;
    };
    matchTimer: {
      x: number;
      y: number;
      fontSize: string;
      color: string;
      lowColor: string;
      backgroundColor: string;
    };
    killCounter: {
      x: number;
      y: number;
      fontSize: string;
      color: string;
      backgroundColor: string;
    };
    ammo: {
      x: number;
      y: number;
      width: number;
      height: number;
      weaponColor: string;
      countColor: string;
      emptyColor: string;
      reloadFillColor: string;
      backgroundColor: string;
      borderColor: string;
      fontSize: string;
      reloadFontSize: string;
    };
    crosshair: {
      key: string;
      image: string;
      fallbackKey: string;
      scale: number;
      recoilScale: number;
    };
    debugLine: {
      x: number;
      y: number;
      color: string;
      backgroundColor: string;
      fontSize: string;
    };
  };
  combat: {
    matchDurationSeconds: number;
    bulletPoolSize: number;
    bulletLength: number;
    bulletThickness: number;
    bulletColor: string;
    bulletCoreColor: string;
    rocketColor: string;
    rocketLength: number;
    rocketThickness: number;
    headshotMultiplier: number;
    hearingRadius: number;
    hardSpreadLimitDeg: number;
    runSpreadMultiplier: number;
    airSpreadMultiplier: number;
    airRecoilPushMultiplier: number;
    recoilDampingPerSec: number;
    burstJitterDeg: number;
    aimLineLengthPx: number;
    shotConeFlashSeconds: number;
    cameraShakeDurationMs: number;
    rangeRingColor: string;
    spreadDebugColor: string;
    zoomLerpSpeed: number;
    explosionCameraShakeMs: number;
    explosionCameraShakeIntensity: number;
    explosionParticlePoolSize: number;
    explosionParticleCount: number;
    meleeSwingMs: number;
    respawnDelaySeconds: number;
    spawnProtectionSeconds: number;
    spawnBlinkIntervalMs: number;
    grenade: {
      minSpeed: number;
      maxSpeed: number;
      chargeTime: number;
      inheritVelocity: number;
      gravityY: number;
      bounce: number;
      friction: number;
      drag: number;
      radius: number;
      fuseSeconds: number;
      maxPreviewTime: number;
      maxPoints: number;
      fixedStep: number;
      dotSizePx: number;
      dotSpacingPx: number;
      dotAlphaStart: number;
      dotAlphaEnd: number;
      bounceRingRadiusPx: number;
      minBounceSpeed: number;
      damage: number;
      splashRadius: number;
      splashMinDamage: number;
      selfDamage: boolean;
      cooldownSeconds: number;
      safeColor: string;
      dangerColor: string;
      debugTrailColor: string;
      chargeBarWidth: number;
      chargeBarHeight: number;
      botSearchMaxDistFromTarget: number;
      botSampleAnglesDeg: number[];
      botSamplePowers: number[];
    };
    muzzleFlashRadius: number;
    muzzleFlashMs: number;
    impactRadius: number;
    impactMs: number;
    impactColor: string;
    aimArrow: {
      key: string;
      image: string;
      fallbackKey: string;
      orbitRadius: number;
      scale: number;
    };
    aimCone: {
      length: number;
      color: string;
      fillAlpha: number;
      lineAlpha: number;
    };
    dummyTarget: {
      col: number;
      row: number;
      width: number;
      height: number;
      bodyWidth: number;
      bodyHeight: number;
      headHeight: number;
      maxHealth: number;
      respawnDelaySeconds: number;
      flashDurationMs: number;
      fillColor: string;
      headColor: string;
      bullseyeColor: string;
      outlineColor: string;
      postColor: string;
      healthBarWidth: number;
      healthBarHeight: number;
      healthFillColor: string;
      healthLowColor: string;
      healthBgColor: string;
      firesAtPlayer: boolean;
      sightRange: number;
      fireIntervalSeconds: number;
    };
  };
  pickups: {
    collectRadius: number;
    bobAmplitudePx: number;
    bobSpeed: number;
    dropDespawnSeconds: number;
    healthAmount: number;
    grenadeAmount: number;
    respawns: Record<string, number>;
  };
  ai: {
    maxActiveBots: number;
    moveSpeedMultiplier: number;
    jetSpeedMultiplier: number;
    sightRange: number;
    hearingRadius: number;
    hearingMemorySeconds: number;
    pickupSeekRange: number;
    boomtubeMinSafeDistance: number;
    meleeTriggerDistance: number;
    preferredRanges: Record<string, number[]>;
    hoverHeightOffset: number;
    burstDurationMin: number;
    burstDurationMax: number;
    burstCooldownMin: number;
    burstCooldownMax: number;
    minFuelToFly: number;
    resumeFuelThreshold: number;
    aimJitterRad: number;
    strafeSwapMin: number;
    strafeSwapMax: number;
    respawnDelaySeconds: number;
  };
}

export const gameConfig: GameConfigData = rawConfig as GameConfigData;

/** Converts a `#RRGGBB` hex string from config into a Phaser numeric color. */
export function parseHexColor(hex: string): number {
  return Number.parseInt(hex.replace('#', ''), 16);
}
