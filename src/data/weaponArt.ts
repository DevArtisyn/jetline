import Phaser from 'phaser';
import { avatarsConfig } from './avatars';
import { parseHexColor } from './config';
import { getWeaponDefinition, WeaponId } from './weapons';

/**
 * Draws any of the 11 original weapons using rectangles and polygons with dark outlines,
 * scaled according to the weapon's class and art dimensions in weapons.json.
 * Origin (originX, originY) sits at the weapon receiver/grip anchor.
 */
export function drawWeaponShape(
  g: Phaser.GameObjects.Graphics,
  weaponId: WeaponId,
  scale = 1,
  originX = 0,
  originY = 0
): void {
  const def = getWeaponDefinition(weaponId);
  const art = def.art;
  const s = scale * art.scale;
  const outline = parseHexColor(avatarsConfig.shared.outline);
  const fill = parseHexColor(art.color);
  const accent = parseHexColor(art.accent);

  g.lineStyle(Math.max(1.2, 1.8 * scale), outline, 1);

  if (art.blade) {
    // Cleaver handle + heavy rectangular/angled blade polygon
    g.fillStyle(accent, 1);
    g.fillRoundedRect(
      originX - 2 * s,
      originY - (art.gripH * s) / 2,
      art.gripW * s,
      art.gripH * s,
      1
    );
    g.strokeRoundedRect(
      originX - 2 * s,
      originY - (art.gripH * s) / 2,
      art.gripW * s,
      art.gripH * s,
      1
    );

    g.fillStyle(fill, 1);
    g.beginPath();
    g.moveTo(originX + 2 * s, originY - 2 * s);
    g.lineTo(originX + (2 + art.bodyW) * s, originY - (art.bodyH * 0.75) * s);
    g.lineTo(originX + (3 + art.bodyW) * s, originY + (art.bodyH * 0.45) * s);
    g.lineTo(originX + 2 * s, originY + (art.bodyH * 0.35) * s);
    g.closePath();
    g.fillPath();
    g.strokePath();
    return;
  }

  // Optional stock behind grip (rifles / launcher)
  if (art.stockW) {
    g.fillStyle(accent, 1);
    g.beginPath();
    g.moveTo(originX - art.stockW * s, originY - (art.bodyH * 0.4) * s);
    g.lineTo(originX, originY - (art.bodyH * 0.45) * s);
    g.lineTo(originX, originY + (art.bodyH * 0.3) * s);
    g.lineTo(originX - art.stockW * s, originY + (art.bodyH * 0.65) * s);
    g.closePath();
    g.fillPath();
    g.strokePath();
  }

  // Pistol grip
  g.fillStyle(accent, 1);
  g.fillRoundedRect(
    originX,
    originY,
    art.gripW * s,
    art.gripH * s,
    1
  );
  g.strokeRoundedRect(
    originX,
    originY,
    art.gripW * s,
    art.gripH * s,
    1
  );

  // Extended magazine if present
  if (art.magW && art.magH) {
    g.fillStyle(accent, 1);
    g.fillRoundedRect(
      originX + 5 * s,
      originY + 0.5 * s,
      art.magW * s,
      art.magH * s,
      1
    );
    g.strokeRoundedRect(
      originX + 5 * s,
      originY + 0.5 * s,
      art.magW * s,
      art.magH * s,
      1
    );
  }

  // Main receiver body
  const bodyY = originY - art.bodyH * 0.72 * s;
  g.fillStyle(fill, 1);
  g.fillRoundedRect(originX - 1 * s, bodyY, art.bodyW * s, art.bodyH * s, 1);
  g.strokeRoundedRect(originX - 1 * s, bodyY, art.bodyW * s, art.bodyH * s, 1);

  // Barrel / Suppressor / Flared Launcher cone
  const barrelX = originX + (art.bodyW - 1.2) * s;
  const barrelY = bodyY + ((art.bodyH - art.barrelH) * 0.42) * s;
  if (art.launcherCone) {
    g.fillStyle(accent, 1);
    g.beginPath();
    g.moveTo(barrelX, bodyY);
    g.lineTo(barrelX + art.barrelW * s, bodyY - 1.2 * s);
    g.lineTo(barrelX + art.barrelW * s, bodyY + (art.bodyH + 1.2) * s);
    g.lineTo(barrelX, bodyY + art.bodyH * s);
    g.closePath();
    g.fillPath();
    g.strokePath();
  } else {
    g.fillStyle(art.suppressor ? accent : fill, 1);
    g.fillRoundedRect(
      barrelX,
      barrelY,
      art.barrelW * s,
      art.barrelH * s,
      art.suppressor ? 1.5 : 0.8
    );
    g.strokeRoundedRect(
      barrelX,
      barrelY,
      art.barrelW * s,
      art.barrelH * s,
      art.suppressor ? 1.5 : 0.8
    );
  }

  // Scope on Longshot
  if (art.scopeW && art.scopeH) {
    g.fillStyle(accent, 1);
    g.fillRoundedRect(
      originX + 2.5 * s,
      bodyY - (art.scopeH + 0.6) * s,
      art.scopeW * s,
      art.scopeH * s,
      1
    );
    g.strokeRoundedRect(
      originX + 2.5 * s,
      bodyY - (art.scopeH + 0.6) * s,
      art.scopeW * s,
      art.scopeH * s,
      1
    );
  }
}

/** Returns muzzle forward X distance in base avatar units from frontArm pivot. */
export function getWeaponMuzzleForwardOffset(weaponId: WeaponId): number {
  const def = getWeaponDefinition(weaponId);
  const s = def.art.scale;
  return 8 + (def.art.bodyW + def.art.barrelW - 1.5) * s;
}
