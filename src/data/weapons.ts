import rawWeapons from './weapons.json';

export type WeaponClass = 'primary' | 'secondary' | 'melee';

export type WeaponId =
  | 'plinker'
  | 'hush'
  | 'thumper'
  | 'rattler'
  | 'stinger'
  | 'hornet'
  | 'bruiser'
  | 'trio'
  | 'boomtube'
  | 'longshot'
  | 'cleaver';

export interface WeaponArtSpec {
  scale: number;
  bodyW: number;
  bodyH: number;
  barrelW: number;
  barrelH: number;
  gripW: number;
  gripH: number;
  stockW?: number;
  magW?: number;
  magH?: number;
  scopeW?: number;
  scopeH?: number;
  suppressor?: boolean;
  launcherCone?: boolean;
  blade?: boolean;
  color: string;
  accent: string;
}

export interface FirearmWeaponDefinition {
  id: Exclude<WeaponId, 'cleaver'>;
  name: string;
  class: 'primary' | 'secondary';
  damage: number;
  rate: number;
  mag: number;
  reserve: number;
  infiniteReserve?: boolean;
  reload: number;
  speed: number;
  range: number;
  life: number;
  baseSpread: number;
  maxSpread: number;
  spreadPerShot: number;
  spreadPerBurst?: boolean;
  spreadRecovery: number;
  recoilKick: number;
  recoilRecovery: number;
  recoilPush: number;
  cameraShake: number;
  headMult?: number;
  silenced?: boolean;
  burst?: number;
  burstDelay?: number;
  explosive?: boolean;
  splashRadius?: number;
  splashMinDamage?: number;
  selfDamage?: boolean;
  zoom?: number;
  art: WeaponArtSpec;
}

export interface MeleeWeaponDefinition {
  id: 'cleaver';
  name: string;
  class: 'melee';
  damage: number;
  cooldown: number;
  range: number;
  arcDegrees: number;
  art: WeaponArtSpec;
}

export type WeaponDefinition = FirearmWeaponDefinition | MeleeWeaponDefinition;

export interface WeaponsCatalog {
  defaultSecondary: WeaponId;
  starterPrimaries: FirearmWeaponDefinition['id'][];
  defaultStarterPrimary: FirearmWeaponDefinition['id'];
  meleeWeapon: 'cleaver';
  weapons: Record<WeaponId, WeaponDefinition>;
}

export const weaponsCatalog: WeaponsCatalog = rawWeapons as WeaponsCatalog;

export const ALL_WEAPON_IDS = Object.keys(weaponsCatalog.weapons) as WeaponId[];

/** Looks up any weapon definition by ID, falling back to Plinker. */
export function getWeaponDefinition(id: WeaponId): WeaponDefinition {
  return (
    weaponsCatalog.weapons[id] ??
    weaponsCatalog.weapons[weaponsCatalog.defaultSecondary]
  );
}

/** Looks up a firearm definition by ID (secondary or primary), falling back to Plinker. */
export function getFirearmDefinition(id: WeaponId): FirearmWeaponDefinition {
  const def = getWeaponDefinition(id);
  if (def.class === 'melee') {
    return weaponsCatalog.weapons[
      weaponsCatalog.defaultSecondary
    ] as FirearmWeaponDefinition;
  }
  return def;
}

/** Looks up the melee Cleaver definition. */
export function getMeleeDefinition(): MeleeWeaponDefinition {
  return weaponsCatalog.weapons[
    weaponsCatalog.meleeWeapon
  ] as MeleeWeaponDefinition;
}
