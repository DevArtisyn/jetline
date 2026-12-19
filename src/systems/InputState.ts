import Phaser from 'phaser';
import { gameConfig } from '../data/config';

export const REGISTRY_POINTER_POS = 'playerPointerPos';

/**
 * Unified per-frame control surface produced by both the local player
 * and AI bots so they share identical movement, fuel, and combat rules.
 */
export interface InputState {
  moveX: number;
  jump: boolean;
  jet: boolean;
  crouch: boolean;
  aimAngle: number;
  fire: boolean;
  reload: boolean;
  swap: boolean;
  melee: boolean;
  grenade: boolean;
  grenadeHoldTime?: number;
  zoom: boolean;
  rmbDown?: boolean;
  rmbJustPressed?: boolean;
  gDown?: boolean;
  gJustPressed?: boolean;
  cancelPressed?: boolean;
}

interface PlayerKeys {
  left: Phaser.Input.Keyboard.Key;
  right: Phaser.Input.Keyboard.Key;
  arrowLeft: Phaser.Input.Keyboard.Key;
  arrowRight: Phaser.Input.Keyboard.Key;
  jet: Phaser.Input.Keyboard.Key;
  arrowUp: Phaser.Input.Keyboard.Key;
  crouch: Phaser.Input.Keyboard.Key;
  arrowDown: Phaser.Input.Keyboard.Key;
  jump: Phaser.Input.Keyboard.Key;
  reload: Phaser.Input.Keyboard.Key;
  swap: Phaser.Input.Keyboard.Key;
  melee: Phaser.Input.Keyboard.Key;
  grenade: Phaser.Input.Keyboard.Key;
  escape: Phaser.Input.Keyboard.Key;
  zoomKey: Phaser.Input.Keyboard.Key;
  altFire: Phaser.Input.Keyboard.Key;
  shiftFire: Phaser.Input.Keyboard.Key;
}

/** Creates an empty neutral InputState. */
export function createEmptyInputState(): InputState {
  return {
    moveX: 0,
    jump: false,
    jet: false,
    crouch: false,
    aimAngle: 0,
    fire: false,
    reload: false,
    swap: false,
    melee: false,
    grenade: false,
    zoom: false
  };
}

/**
 * Reads keyboard + mouse pointer input for the human player and outputs an InputState each frame.
 */
export class PlayerInputReader {
  private readonly keys: PlayerKeys;
  private spaceUsedForJump = false;
  private mouseLeftDown = false;
  private mouseRightDown = false;
  private pendingPointerFire = false;
  private pendingRightClick = false;
  private pointerCanvasX = gameConfig.display.width * 0.65;
  private pointerCanvasY = gameConfig.display.height * 0.45;
  private lastLogged = {
    moveX: 0,
    jump: false,
    jet: false,
    crouch: false,
    fire: false
  };

  constructor(private readonly scene: Phaser.Scene) {
    const keyboard = scene.input.keyboard;
    if (!keyboard) {
      throw new Error('Keyboard input plugin is not available.');
    }

    keyboard.addCapture([
      Phaser.Input.Keyboard.KeyCodes.W,
      Phaser.Input.Keyboard.KeyCodes.A,
      Phaser.Input.Keyboard.KeyCodes.S,
      Phaser.Input.Keyboard.KeyCodes.D,
      Phaser.Input.Keyboard.KeyCodes.F,
      Phaser.Input.Keyboard.KeyCodes.G,
      Phaser.Input.Keyboard.KeyCodes.J,
      Phaser.Input.Keyboard.KeyCodes.Q,
      Phaser.Input.Keyboard.KeyCodes.R,
      Phaser.Input.Keyboard.KeyCodes.Z,
      Phaser.Input.Keyboard.KeyCodes.ESC,
      Phaser.Input.Keyboard.KeyCodes.SPACE,
      Phaser.Input.Keyboard.KeyCodes.UP,
      Phaser.Input.Keyboard.KeyCodes.DOWN,
      Phaser.Input.Keyboard.KeyCodes.LEFT,
      Phaser.Input.Keyboard.KeyCodes.RIGHT,
      Phaser.Input.Keyboard.KeyCodes.SHIFT
    ]);

    this.keys = keyboard.addKeys(
      {
        left: Phaser.Input.Keyboard.KeyCodes.A,
        right: Phaser.Input.Keyboard.KeyCodes.D,
        arrowLeft: Phaser.Input.Keyboard.KeyCodes.LEFT,
        arrowRight: Phaser.Input.Keyboard.KeyCodes.RIGHT,
        jet: Phaser.Input.Keyboard.KeyCodes.W,
        arrowUp: Phaser.Input.Keyboard.KeyCodes.UP,
        crouch: Phaser.Input.Keyboard.KeyCodes.S,
        arrowDown: Phaser.Input.Keyboard.KeyCodes.DOWN,
        jump: Phaser.Input.Keyboard.KeyCodes.SPACE,
        reload: Phaser.Input.Keyboard.KeyCodes.R,
        swap: Phaser.Input.Keyboard.KeyCodes.Q,
        melee: Phaser.Input.Keyboard.KeyCodes.F,
        grenade: Phaser.Input.Keyboard.KeyCodes.G,
        escape: Phaser.Input.Keyboard.KeyCodes.ESC,
        zoomKey: Phaser.Input.Keyboard.KeyCodes.Z,
        altFire: Phaser.Input.Keyboard.KeyCodes.J,
        shiftFire: Phaser.Input.Keyboard.KeyCodes.SHIFT
      },
      true
    ) as PlayerKeys;

    const isDomControl = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) {
        return false;
      }
      const tag = target.tagName;
      return (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'BUTTON' ||
        tag === 'SELECT' ||
        tag === 'LABEL'
      );
    };

    const updateAimFromClient = (clientX: number, clientY: number): void => {
      const canvas = scene.game.canvas;
      if (!canvas) {
        return;
      }
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        return;
      }
      const gx = ((clientX - rect.left) / rect.width) * gameConfig.display.width;
      const gy = ((clientY - rect.top) / rect.height) * gameConfig.display.height;
      this.pointerCanvasX = Phaser.Math.Clamp(gx, 0, gameConfig.display.width);
      this.pointerCanvasY = Phaser.Math.Clamp(gy, 0, gameConfig.display.height);
    };

    const onPointerDown = (e: PointerEvent | MouseEvent): void => {
      updateAimFromClient(e.clientX, e.clientY);
      if (isDomControl(e.target)) {
        return;
      }
      if (e.button === 0 || (e.buttons & 1) !== 0) {
        this.mouseLeftDown = true;
        this.pendingPointerFire = true;
      }
      if (e.button === 2 || (e.buttons & 2) !== 0) {
        if (!this.mouseRightDown) {
          this.pendingRightClick = true;
        }
        this.mouseRightDown = true;
      }
    };
    const onPointerMove = (e: PointerEvent | MouseEvent): void => {
      updateAimFromClient(e.clientX, e.clientY);
      if ((e.buttons & 1) === 0) {
        this.mouseLeftDown = false;
      } else if (!isDomControl(e.target)) {
        this.mouseLeftDown = true;
      }
      this.mouseRightDown = (e.buttons & 2) !== 0 && !isDomControl(e.target);
    };
    const onTouchUpdate = (e: TouchEvent): void => {
      const t = e.touches[0] ?? e.changedTouches[0];
      if (t) {
        updateAimFromClient(t.clientX, t.clientY);
      }
    };
    const onPointerUp = (e: PointerEvent | MouseEvent): void => {
      if (e.button === 0 || (e.buttons & 1) === 0) {
        this.mouseLeftDown = false;
      }
      if (e.button === 2 || (e.buttons & 2) === 0) {
        this.mouseRightDown = false;
      }
    };
    const onContextMenu = (e: MouseEvent): void => {
      if (!isDomControl(e.target)) {
        e.preventDefault();
      }
    };
    const onBlur = (): void => {
      this.mouseLeftDown = false;
      this.mouseRightDown = false;
      this.pendingPointerFire = false;
      this.pendingRightClick = false;
    };

    const onPhaserPointerMove = (p: Phaser.Input.Pointer): void => {
      this.pointerCanvasX = Phaser.Math.Clamp(p.x, 0, gameConfig.display.width);
      this.pointerCanvasY = Phaser.Math.Clamp(p.y, 0, gameConfig.display.height);
    };
    const onPhaserPointerDown = (p: Phaser.Input.Pointer): void => {
      onPhaserPointerMove(p);
      if (p.leftButtonDown() || p.primaryDown || p.button === 0) {
        this.mouseLeftDown = true;
        this.pendingPointerFire = true;
      }
      if (p.rightButtonDown() || p.button === 2) {
        if (!this.mouseRightDown) {
          this.pendingRightClick = true;
        }
        this.mouseRightDown = true;
      }
    };
    const onPhaserPointerUp = (p: Phaser.Input.Pointer): void => {
      if (!p.leftButtonDown() && !p.primaryDown) {
        this.mouseLeftDown = false;
      }
      if (!p.rightButtonDown()) {
        this.mouseRightDown = false;
      }
    };

    const canvas = scene.game.canvas;
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('mousemove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('mouseup', onPointerUp);
    window.addEventListener('contextmenu', onContextMenu);
    window.addEventListener('blur', onBlur);
    canvas?.addEventListener('touchstart', onTouchUpdate, { passive: true });
    canvas?.addEventListener('touchmove', onTouchUpdate, { passive: true });
    scene.input.on(Phaser.Input.Events.POINTER_MOVE, onPhaserPointerMove);
    scene.input.on(Phaser.Input.Events.POINTER_DOWN, onPhaserPointerDown);
    scene.input.on(Phaser.Input.Events.POINTER_UP, onPhaserPointerUp);

    scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('mousemove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('mouseup', onPointerUp);
      window.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('blur', onBlur);
      canvas?.removeEventListener('touchstart', onTouchUpdate);
      canvas?.removeEventListener('touchmove', onTouchUpdate);
      scene.input.off(Phaser.Input.Events.POINTER_MOVE, onPhaserPointerMove);
      scene.input.off(Phaser.Input.Events.POINTER_DOWN, onPhaserPointerDown);
      scene.input.off(Phaser.Input.Events.POINTER_UP, onPhaserPointerUp);
    });
  }

  /** Samples keyboard + world-space cursor direction from gun muzzle. */
  read(
    isGrounded: boolean,
    velocityY: number,
    shoulderX: number,
    shoulderY: number,
    muzzleX?: number,
    muzzleY?: number
  ): InputState {
    const pointer = this.scene.input.activePointer;
    this.scene.registry.set(REGISTRY_POINTER_POS, {
      x: this.pointerCanvasX,
      y: this.pointerCanvasY
    });

    const worldPoint = this.scene.cameras.main.getWorldPoint(
      this.pointerCanvasX,
      this.pointerCanvasY
    );
    const originX = muzzleX ?? shoulderX;
    const originY = muzzleY ?? shoulderY;
    const distFromMuzzle = Math.hypot(
      worldPoint.x - originX,
      worldPoint.y - originY
    );
    // Avoid flip oscillation when cursor sits right on top of the gun muzzle (< 8 px)
    const aimAngle =
      distFromMuzzle >= 8
        ? Math.atan2(worldPoint.y - originY, worldPoint.x - originX)
        : Math.atan2(worldPoint.y - shoulderY, worldPoint.x - shoulderX);

    const activeTag = document.activeElement?.tagName;
    if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') {
      return { ...createEmptyInputState(), aimAngle };
    }

    let moveX = 0;
    if (this.keys.left.isDown || this.keys.arrowLeft.isDown) {
      moveX -= 1;
    }
    if (this.keys.right.isDown || this.keys.arrowRight.isDown) {
      moveX += 1;
    }

    const spaceJustPressed = Phaser.Input.Keyboard.JustDown(this.keys.jump);
    const jump = isGrounded && spaceJustPressed;

    if (jump) {
      this.spaceUsedForJump = true;
    } else if (!this.keys.jump.isDown) {
      this.spaceUsedForJump = false;
    }

    const spaceAirJet =
      !isGrounded &&
      this.keys.jump.isDown &&
      (!this.spaceUsedForJump || velocityY >= -gameConfig.jetpack.maxRiseSpeed);

    const jet = this.keys.jet.isDown || this.keys.arrowUp.isDown || spaceAirJet;
    const crouch =
      (this.keys.crouch.isDown || this.keys.arrowDown.isDown) && !jet;

    const reload = Phaser.Input.Keyboard.JustDown(this.keys.reload);
    const swap = Phaser.Input.Keyboard.JustDown(this.keys.swap);
    const melee = Phaser.Input.Keyboard.JustDown(this.keys.melee);
    const gJustPressed = Phaser.Input.Keyboard.JustDown(this.keys.grenade);
    const gDown = this.keys.grenade.isDown;
    const escapeJustPressed = Phaser.Input.Keyboard.JustDown(this.keys.escape);

    const pointerTarget = pointer.event?.target;
    const notDomOverlay =
      !(pointerTarget instanceof HTMLElement) ||
      pointerTarget === this.scene.game.canvas;
    const phaserMouseDown =
      notDomOverlay &&
      pointer.isDown &&
      (pointer.leftButtonDown() || pointer.primaryDown);
    const bufferedClick = this.pendingPointerFire;
    this.pendingPointerFire = false;
    const rmbJustPressed = this.pendingRightClick;
    this.pendingRightClick = false;
    const rmbDown =
      this.mouseRightDown || (notDomOverlay && pointer.rightButtonDown());

    const fire =
      bufferedClick ||
      this.mouseLeftDown ||
      phaserMouseDown ||
      this.keys.altFire.isDown ||
      this.keys.shiftFire.isDown;
    const zoom = rmbDown || this.keys.zoomKey.isDown;

    if (
      moveX !== this.lastLogged.moveX ||
      jump !== this.lastLogged.jump ||
      jet !== this.lastLogged.jet ||
      crouch !== this.lastLogged.crouch ||
      fire !== this.lastLogged.fire
    ) {
      this.lastLogged = { moveX, jump, jet, crouch, fire };
    }

    return {
      moveX,
      jump,
      jet,
      crouch,
      aimAngle,
      fire,
      reload,
      swap,
      melee,
      grenade: false,
      zoom,
      rmbDown,
      rmbJustPressed,
      gDown,
      gJustPressed,
      cancelPressed: escapeJustPressed || reload
    };
  }
}
