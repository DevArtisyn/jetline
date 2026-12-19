import Phaser from 'phaser';
import { AvatarPalette, avatarsConfig } from '../data/avatars';
import { gameConfig, parseHexColor } from '../data/config';
import {
  drawWeaponShape,
  getWeaponMuzzleForwardOffset
} from '../data/weaponArt';
import { WeaponId } from '../data/weapons';

export type AvatarMotionState = 'idle' | 'run' | 'jump' | 'fall' | 'dead';

/**
 * Procedural layered cartoon soldier rendered purely with Phaser Graphics.
 * Features rounded combat helmet, heavy angled eyebrows, clenched-teeth beard grin,
 * 4-pouch tactical vest over cuffed shirt, charcoal gloves, lugged boots, and boot thrusters.
 */
export class SoldierAvatar {
  readonly root: Phaser.GameObjects.Container;
  private readonly flipContainer: Phaser.GameObjects.Container;
  private readonly upperRig: Phaser.GameObjects.Container;
  private readonly upperBody: Phaser.GameObjects.Container;
  private readonly leftLeg: Phaser.GameObjects.Container;
  private readonly rightLeg: Phaser.GameObjects.Container;
  private readonly leftFlame: Phaser.GameObjects.Graphics;
  private readonly rightFlame: Phaser.GameObjects.Graphics;
  private readonly frontArm: Phaser.GameObjects.Container;
  private readonly weaponGraphics: Phaser.GameObjects.Graphics;
  private readonly hurtOverlay: Phaser.GameObjects.Graphics;
  private readonly nameLabel: Phaser.GameObjects.Text;
  private readonly scaleFactor: number;

  private motionState: AvatarMotionState = 'idle';
  private facingLeft = false;
  private jetting = false;
  private isCrouching = false;
  private currentWeaponId: WeaponId = 'plinker';
  private activeTweens: Phaser.Tweens.Tween[] = [];
  private flameTween?: Phaser.Tweens.Tween;

  constructor(
    private readonly scene: Phaser.Scene,
    x: number,
    y: number,
    palette: AvatarPalette
  ) {
    const { shared } = avatarsConfig;
    const { player: playerCfg } = gameConfig;
    this.scaleFactor = playerCfg.playerHeight / shared.baseHeight;

    this.root = scene.add.container(x, y);
    this.root.setDepth(20);

    // Flippable character container scaled to match config playerHeight (24x36)
    this.flipContainer = scene.add.container(0, 0);
    this.flipContainer.setScale(this.scaleFactor, this.scaleFactor);
    this.root.add(this.flipContainer);

    // Legs pivoted at hip y = 9; boot thruster sole sits flat at y = 24 (baseHeight / 2)
    this.leftFlame = this.buildBootFlame();
    this.rightFlame = this.buildBootFlame();
    this.leftFlame.setVisible(false);
    this.rightFlame.setVisible(false);

    this.leftLeg = this.buildLeg(palette, -4, 9, this.leftFlame);
    this.rightLeg = this.buildLeg(palette, 4, 9, this.rightFlame);
    this.flipContainer.add([this.leftLeg, this.rightLeg]);

    // Upper rig shifts down during crouch while upperBody handles idle/run bob tweens
    this.upperRig = scene.add.container(0, 0);
    this.flipContainer.add(this.upperRig);

    const backArm = this.buildBackArm(palette);
    this.upperBody = scene.add.container(0, 0);
    this.upperRig.add([backArm, this.upperBody]);

    const torso = this.buildTorso(palette);
    const head = this.buildHead(palette);
    this.weaponGraphics = scene.add.graphics();
    this.frontArm = this.buildFrontArm(palette, this.weaponGraphics);
    this.setWeaponVisual('plinker');
    this.upperBody.add([torso, head, this.frontArm]);

    // White silhouette overlay for hurt flashes
    this.hurtOverlay = this.buildHurtOverlay();
    this.hurtOverlay.setAlpha(0);
    this.upperRig.add(this.hurtOverlay);

    // Nameplate above head (kept unflipped in root space)
    this.nameLabel = scene.add
      .text(
        0,
        -playerCfg.playerHeight / 2 - playerCfg.nameLabelOffsetY,
        palette.name,
        {
          fontFamily: 'monospace',
          fontSize: playerCfg.nameLabelFontSize,
          color: playerCfg.nameLabelColor,
          backgroundColor: playerCfg.nameLabelBackground,
          padding: { x: 3, y: 1 }
        }
      )
      .setOrigin(0.5, 1);
    this.root.add(this.nameLabel);

    this.applyMotionTweens('idle');
  }

  /** Syncs avatar position, aim rotation, horizontal flip, motion pose, crouch, and boot flames. */
  updateVisuals(
    x: number,
    y: number,
    aimAngle: number,
    vx: number,
    vy: number,
    grounded: boolean,
    isThrusting: boolean,
    isCrouching = false
  ): void {
    this.root.setPosition(x, y);
    const { player: playerCfg } = gameConfig;

    if (this.motionState !== 'dead') {
      this.facingLeft = Math.cos(aimAngle) < 0;
      this.flipContainer.setScale(
        this.facingLeft ? -this.scaleFactor : this.scaleFactor,
        this.scaleFactor
      );

      if (isCrouching !== this.isCrouching) {
        this.isCrouching = isCrouching;
        this.upperRig.setY(isCrouching ? playerCfg.crouchUpperBodyY : 0);
        const legY = isCrouching ? playerCfg.crouchLegHipY : 9;
        const legScaleY = isCrouching ? playerCfg.crouchLegScaleY : 1;
        this.leftLeg.setY(legY).setScale(1, legScaleY);
        this.rightLeg.setY(legY).setScale(1, legScaleY);
        this.nameLabel.setY(
          -playerCfg.playerHeight / 2 -
            playerCfg.nameLabelOffsetY +
            (isCrouching ? playerCfg.crouchUpperBodyY * this.scaleFactor : 0)
        );
      }

      // Mirror angle cleanly when facing left so the weapon stays right-side up
      this.frontArm.rotation = this.facingLeft ? Math.PI - aimAngle : aimAngle;

      const nextState: AvatarMotionState = !grounded
        ? vy < 0
          ? 'jump'
          : 'fall'
        : Math.abs(vx) > 10
          ? 'run'
          : 'idle';

      if (nextState !== this.motionState) {
        this.applyMotionTweens(nextState);
      }
    }

    this.setJetting(isThrusting && this.motionState !== 'dead');
  }

  /** Returns the world coordinates of the weapon muzzle based on aimAngle and equipped weapon length. */
  getMuzzleWorldPosition(
    aimAngle: number,
    out = new Phaser.Math.Vector2(),
    crouchOverride?: boolean
  ): Phaser.Math.Vector2 {
    const {
      shoulderOffsetX,
      shoulderOffsetY,
      muzzleOffsetY,
      crouchUpperBodyY
    } = gameConfig.player;
    const muzzleX = getWeaponMuzzleForwardOffset(this.currentWeaponId);
    const signX = Math.cos(aimAngle) < 0 ? -1 : 1;
    const frontArmRot = signX < 0 ? Math.PI - aimAngle : aimAngle;
    const cosR = Math.cos(frontArmRot);
    const sinR = Math.sin(frontArmRot);
    const localX = muzzleX * cosR - muzzleOffsetY * sinR;
    const localY = muzzleX * sinR + muzzleOffsetY * cosR;
    const crouched = crouchOverride ?? this.isCrouching;
    const crouchDrop = crouched ? crouchUpperBodyY : 0;

    return out.set(
      this.root.x + signX * (shoulderOffsetX + localX) * this.scaleFactor,
      this.root.y + (shoulderOffsetY + crouchDrop + localY) * this.scaleFactor
    );
  }

  /** Triggers a brief white flash tween when damaged. */
  playHurt(): void {
    this.scene.tweens.killTweensOf(this.hurtOverlay);
    this.hurtOverlay.setAlpha(0.9);
    this.scene.tweens.add({
      targets: this.hurtOverlay,
      alpha: 0,
      duration: gameConfig.player.avatarAnim.hurtDurationMs,
      ease: 'Quad.easeOut'
    });
  }

  /** Plays a tip-over and fade tween on death. */
  playDeath(): void {
    if (this.motionState === 'dead') {
      return;
    }
    this.clearMotionTweens();
    this.motionState = 'dead';
    this.setJetting(false);

    const dir = this.facingLeft ? 1 : -1;
    this.scene.tweens.add({
      targets: this.flipContainer,
      rotation: dir * (Math.PI / 2),
      duration: gameConfig.player.avatarAnim.deathDurationMs,
      ease: 'Quad.easeIn'
    });
    this.scene.tweens.add({
      targets: this.root,
      alpha: 0,
      duration: gameConfig.player.avatarAnim.deathDurationMs,
      ease: 'Linear'
    });
  }

  /** Resets rotation, alpha, and animations after respawning. */
  reset(): void {
    this.scene.tweens.killTweensOf(this.flipContainer);
    this.scene.tweens.killTweensOf(this.root);
    this.flipContainer.setRotation(0);
    this.root.setAlpha(1);
    this.hurtOverlay.setAlpha(0);
    this.isCrouching = false;
    this.upperRig.setY(0);
    this.leftLeg.setY(9).setScale(1, 1);
    this.rightLeg.setY(9).setScale(1, 1);
    this.nameLabel.setY(
      -gameConfig.player.playerHeight / 2 - gameConfig.player.nameLabelOffsetY
    );
    this.motionState = 'idle';
    this.applyMotionTweens('idle');
  }

  destroy(): void {
    this.clearMotionTweens();
    this.flameTween?.stop();
    this.root.destroy();
  }

  private setJetting(active: boolean): void {
    if (active === this.jetting) {
      return;
    }
    this.jetting = active;
    this.leftFlame.setVisible(active);
    this.rightFlame.setVisible(active);
    this.flameTween?.stop();
    this.flameTween = undefined;

    if (active) {
      this.leftFlame.setScale(1, 1);
      this.rightFlame.setScale(1, 1);
      this.flameTween = this.scene.tweens.add({
        targets: [this.leftFlame, this.rightFlame],
        scaleY: 1.32,
        scaleX: 0.86,
        duration: 70,
        yoyo: true,
        repeat: -1
      });
    }
  }

  private clearMotionTweens(): void {
    for (const tween of this.activeTweens) {
      tween.stop();
    }
    this.activeTweens = [];
  }

  private applyMotionTweens(nextState: AvatarMotionState): void {
    this.clearMotionTweens();
    this.motionState = nextState;

    const anim = gameConfig.player.avatarAnim;

    if (nextState === 'idle') {
      this.leftLeg.setRotation(0);
      this.rightLeg.setRotation(0);
      this.upperBody.setY(0);
      this.activeTweens.push(
        this.scene.tweens.add({
          targets: this.upperBody,
          y: -anim.idleBobPx,
          duration: anim.idleDurationMs,
          yoyo: true,
          repeat: -1,
          ease: 'Sine.easeInOut'
        })
      );
      return;
    }

    if (nextState === 'run') {
      this.leftLeg.setRotation(-anim.runSwingRad);
      this.rightLeg.setRotation(anim.runSwingRad);
      this.upperBody.setY(0);

      this.activeTweens.push(
        this.scene.tweens.add({
          targets: this.leftLeg,
          rotation: anim.runSwingRad,
          duration: anim.runDurationMs,
          yoyo: true,
          repeat: -1,
          ease: 'Sine.easeInOut'
        }),
        this.scene.tweens.add({
          targets: this.rightLeg,
          rotation: -anim.runSwingRad,
          duration: anim.runDurationMs,
          yoyo: true,
          repeat: -1,
          ease: 'Sine.easeInOut'
        }),
        this.scene.tweens.add({
          targets: this.upperBody,
          y: -anim.idleBobPx,
          duration: anim.runDurationMs,
          yoyo: true,
          repeat: -1,
          ease: 'Sine.easeInOut'
        })
      );
      return;
    }

    if (nextState === 'jump') {
      this.activeTweens.push(
        this.scene.tweens.add({
          targets: this.leftLeg,
          rotation: -0.34,
          duration: anim.airPoseDurationMs
        }),
        this.scene.tweens.add({
          targets: this.rightLeg,
          rotation: 0.24,
          duration: anim.airPoseDurationMs
        }),
        this.scene.tweens.add({
          targets: this.upperBody,
          y: -1,
          duration: anim.airPoseDurationMs
        })
      );
      return;
    }

    // fall
    this.activeTweens.push(
      this.scene.tweens.add({
        targets: this.leftLeg,
        rotation: 0.22,
        duration: anim.airPoseDurationMs
      }),
      this.scene.tweens.add({
        targets: this.rightLeg,
        rotation: -0.26,
        duration: anim.airPoseDurationMs
      }),
      this.scene.tweens.add({
        targets: this.upperBody,
        y: 0.6,
        duration: anim.airPoseDurationMs
      })
    );
  }

  private buildBootFlame(): Phaser.GameObjects.Graphics {
    const { shared } = avatarsConfig;
    const g = this.scene.add.graphics();
    g.setPosition(0.5, 15);

    g.fillStyle(parseHexColor(shared.flameOuter), 0.96);
    g.fillTriangle(-4.5, 0, 4.5, 0, 0, 14);
    g.fillStyle(parseHexColor(shared.flameInner), 0.98);
    g.fillTriangle(-2.4, 0, 2.4, 0, 0, 9.5);

    g.fillStyle(parseHexColor(shared.thrusterNozzle), 0.95);
    g.fillTriangle(-4, -1, -7.5, 2, -3.5, 2.5);
    g.fillTriangle(4, -1, 7.5, 2, 3.5, 2.5);
    return g;
  }

  private buildBackArm(palette: AvatarPalette): Phaser.GameObjects.Graphics {
    const { shared } = avatarsConfig;
    const outline = parseHexColor(shared.outline);
    const g = this.scene.add.graphics();
    g.lineStyle(shared.outlineWidth, outline, 1);

    // Olive sleeve with cuff band
    g.fillStyle(parseHexColor(palette.shirt), 1);
    g.fillRoundedRect(3.5, -2.5, 6, 8.5, 2);
    g.strokeRoundedRect(3.5, -2.5, 6, 8.5, 2);
    g.lineStyle(1.4, outline, 1);
    g.lineBetween(4, 4, 9, 4);

    // Charcoal tactical glove with thumb
    g.lineStyle(shared.outlineWidth, outline, 1);
    g.fillStyle(parseHexColor(shared.glove), 1);
    g.fillCircle(7.5, 7.5, 3.2);
    g.strokeCircle(7.5, 7.5, 3.2);
    g.fillCircle(10.2, 6.4, 1.5);
    g.strokeCircle(10.2, 6.4, 1.5);
    return g;
  }

  private buildLeg(
    palette: AvatarPalette,
    hipX: number,
    hipY: number,
    flame: Phaser.GameObjects.Graphics
  ): Phaser.GameObjects.Container {
    const { shared } = avatarsConfig;
    const outline = parseHexColor(shared.outline);
    const container = this.scene.add.container(hipX, hipY);

    container.add(flame);

    const g = this.scene.add.graphics();
    g.lineStyle(shared.outlineWidth, outline, 1);

    // Thick olive combat pants with lower cuff
    g.fillStyle(parseHexColor(palette.pants), 1);
    g.fillRoundedRect(-3.6, 0, 7.2, 8.2, 1.5);
    g.strokeRoundedRect(-3.6, 0, 7.2, 8.2, 1.5);

    // Chunky grey tactical boot with lighter toe cap and dark lugged tread sole
    g.fillStyle(parseHexColor(shared.boot), 1);
    g.fillRoundedRect(-3.8, 7, 9.2, 5.2, 2);
    g.strokeRoundedRect(-3.8, 7, 9.2, 5.2, 2);

    // Lighter toe cap & lace straps
    g.fillStyle(parseHexColor(shared.bootHighlight), 1);
    g.fillRoundedRect(1.2, 8, 3.8, 3.2, 1);
    g.lineStyle(1.2, outline, 1);
    g.lineBetween(-1.2, 7.6, 0.8, 7.6);
    g.lineBetween(-1.2, 9.4, 0.8, 9.4);

    // Lugged boot sole + compact thruster plate (bottom at +15 => world +24)
    g.lineStyle(1.5, outline, 1);
    g.fillStyle(parseHexColor(shared.bootSole), 1);
    g.fillRect(-4, 11.8, 9.6, 2);
    g.strokeRect(-4, 11.8, 9.6, 2);

    g.fillStyle(parseHexColor(shared.thrusterPlate), 1);
    g.fillRect(-3.6, 13.6, 8.8, 1.5);

    container.add(g);
    return container;
  }

  private buildTorso(palette: AvatarPalette): Phaser.GameObjects.Graphics {
    const { shared } = avatarsConfig;
    const outline = parseHexColor(shared.outline);
    const g = this.scene.add.graphics();
    g.lineStyle(shared.outlineWidth, outline, 1);

    // Olive shirt underneath & lower hem with split
    g.fillStyle(parseHexColor(palette.shirt), 1);
    g.fillRoundedRect(-8.5, -5.5, 17, 15.5, 3);
    g.strokeRoundedRect(-8.5, -5.5, 17, 15.5, 3);
    g.lineBetween(0.5, 8.5, 0.5, 10);

    // Grey tactical plate-carrier vest
    g.fillStyle(parseHexColor(palette.vest), 1);
    g.fillRoundedRect(-8, -4.2, 16, 12.6, 2.8);
    g.strokeRoundedRect(-8, -4.2, 16, 12.6, 2.8);

    // Top highlight on vest chest
    g.fillStyle(parseHexColor(shared.vestHighlight), 0.7);
    g.fillRect(-6, -3.2, 12, 2);

    // 4 vertical tactical ammo pouches across the chest
    g.lineStyle(1.3, outline, 1);
    const pouchXs = [-6.4, -2.9, 0.6, 4.1];
    for (const px of pouchXs) {
      g.fillStyle(parseHexColor(shared.vestPouch), 1);
      g.fillRoundedRect(px, 0.5, 2.8, 6.2, 1);
      g.strokeRoundedRect(px, 0.5, 2.8, 6.2, 1);
      g.lineBetween(px, 2.5, px + 2.8, 2.5);
    }

    return g;
  }

  private buildHead(palette: AvatarPalette): Phaser.GameObjects.Graphics {
    const { shared } = avatarsConfig;
    const outline = parseHexColor(shared.outline);
    const g = this.scene.add.graphics();
    g.lineStyle(shared.outlineWidth, outline, 1);

    // Big round head (~40% height: y = -24 .. -5)
    g.fillStyle(parseHexColor(shared.skin), 1);
    g.fillCircle(0, -13.5, 9.6);
    g.strokeCircle(0, -13.5, 9.6);

    // Dark beard / lower face wrap across chin and jaw
    g.fillStyle(parseHexColor(shared.beard), 1);
    g.beginPath();
    g.arc(0, -13.5, 9.6, 0.15, Math.PI - 0.15, false);
    g.lineTo(-8.8, -11.2);
    g.lineTo(-4.2, -10.4);
    g.lineTo(0, -10.2);
    g.lineTo(4.2, -10.4);
    g.lineTo(8.8, -11.2);
    g.closePath();
    g.fillPath();
    g.strokePath();

    // Clenched white teeth grin inside beard
    g.lineStyle(1.4, outline, 1);
    g.fillStyle(parseHexColor(shared.teeth), 1);
    g.fillRoundedRect(-0.5, -10, 7.6, 3.2, 1);
    g.strokeRoundedRect(-0.5, -10, 7.6, 3.2, 1);
    g.lineBetween(-0.3, -8.4, 6.8, -8.4);
    g.lineBetween(2.1, -10, 2.1, -6.8);
    g.lineBetween(4.6, -10, 4.6, -6.8);

    // Intense narrowed eyes with white sclera, dark iris, and glint
    g.lineStyle(1.4, outline, 1);
    g.fillStyle(parseHexColor(shared.eyeWhite), 1);
    g.fillCircle(2.2, -13.2, 2.1);
    g.strokeCircle(2.2, -13.2, 2.1);
    g.fillCircle(6.7, -13.2, 2.0);
    g.strokeCircle(6.7, -13.2, 2.0);

    g.fillStyle(outline, 1);
    g.fillCircle(2.8, -13.1, 1.0);
    g.fillCircle(7.2, -13.1, 1.0);
    g.fillStyle(parseHexColor(shared.eyeWhite), 1);
    g.fillCircle(2.4, -13.6, 0.45);
    g.fillCircle(6.8, -13.6, 0.45);

    // Thick heavy angled eyebrows (fierce V scowl)
    g.lineStyle(1.5, outline, 1);
    g.fillStyle(parseHexColor(shared.brow), 1);
    this.drawQuad(g, -0.5, -16.8, 4.3, -15.3, 3.9, -13.8, -0.8, -15.1);
    this.drawQuad(g, 4.8, -15.3, 9.2, -16.8, 9.4, -15.1, 5.1, -13.8);

    // Rounded combat helmet dome with stepped ear flap & short front rim
    g.lineStyle(shared.outlineWidth, outline, 1);
    g.fillStyle(parseHexColor(palette.cap), 1);
    g.fillRoundedRect(-10.5, -24.5, 20.8, 10, { tl: 7.8, tr: 7.8, bl: 1.8, br: 1.8 });
    g.strokeRoundedRect(-10.5, -24.5, 20.8, 10, { tl: 7.8, tr: 7.8, bl: 1.8, br: 1.8 });

    // Back/side helmet ear flap
    g.fillRoundedRect(-10.5, -17.5, 5.2, 5.5, 1.5);
    g.strokeRoundedRect(-10.5, -17.5, 5.2, 5.5, 1.5);

    // Thin helmet brow rim
    g.fillRoundedRect(-3, -16.6, 13.8, 2.4, 1);
    g.strokeRoundedRect(-3, -16.6, 13.8, 2.4, 1);

    // Subtle helmet sheen highlight
    g.fillStyle(parseHexColor(shared.helmetHighlight), 0.55);
    g.fillEllipse(4.5, -21, 5.5, 2.2);

    return g;
  }

  private buildFrontArm(
    palette: AvatarPalette,
    weaponG: Phaser.GameObjects.Graphics
  ): Phaser.GameObjects.Container {
    const { shared } = avatarsConfig;
    const { shoulderOffsetX, shoulderOffsetY } = gameConfig.player;
    const outline = parseHexColor(shared.outline);

    const container = this.scene.add.container(shoulderOffsetX, shoulderOffsetY);
    const g = this.scene.add.graphics();
    g.lineStyle(shared.outlineWidth, outline, 1);

    // Olive sleeve with wrist cuff line
    g.fillStyle(parseHexColor(palette.shirt), 1);
    g.fillRoundedRect(-2, -3, 10, 6, 2);
    g.strokeRoundedRect(-2, -3, 10, 6, 2);
    g.lineStyle(1.4, outline, 1);
    g.lineBetween(5.5, -2.5, 5.5, 2.5);

    // Charcoal tactical glove gripping the weapon
    g.lineStyle(shared.outlineWidth, outline, 1);
    g.fillStyle(parseHexColor(shared.glove), 1);
    g.fillCircle(9, 0, 3.2);
    g.strokeCircle(9, 0, 3.2);
    g.fillCircle(8.5, -2.4, 1.4);
    g.strokeCircle(8.5, -2.4, 1.4);

    container.add([g, weaponG]);
    return container;
  }

  /** Redraws the held weapon silhouette to match the equipped weapon slot. */
  setWeaponVisual(weaponId: WeaponId): void {
    this.currentWeaponId = weaponId;
    const g = this.weaponGraphics;
    g.clear();
    drawWeaponShape(g, weaponId, 1, 8, -1.5);
  }

  private drawQuad(
    g: Phaser.GameObjects.Graphics,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    x3: number,
    y3: number,
    x4: number,
    y4: number
  ): void {
    g.beginPath();
    g.moveTo(x1, y1);
    g.lineTo(x2, y2);
    g.lineTo(x3, y3);
    g.lineTo(x4, y4);
    g.closePath();
    g.fillPath();
    g.strokePath();
  }

  private buildHurtOverlay(): Phaser.GameObjects.Graphics {
    const { shared } = avatarsConfig;
    const g = this.scene.add.graphics();
    g.fillStyle(parseHexColor(shared.hurtFlashColor), 1);
    g.fillCircle(0, -14, 10);
    g.fillRoundedRect(-9, -5, 18, 16, 3);
    g.fillRoundedRect(-7, 9, 14, 15, 2);
    return g;
  }
}
