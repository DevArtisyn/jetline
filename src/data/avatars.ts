import rawAvatars from './avatars.json';

export interface AvatarPalette {
  name: string;
  cap: string;
  vest: string;
  shirt: string;
  pants: string;
}

export interface AvatarsConfigData {
  shared: {
    baseWidth: number;
    baseHeight: number;
    outline: string;
    outlineWidth: number;
    skin: string;
    beard: string;
    brow: string;
    teeth: string;
    helmetHighlight: string;
    vestPouch: string;
    vestHighlight: string;
    boot: string;
    bootHighlight: string;
    bootSole: string;
    thrusterPlate: string;
    thrusterNozzle: string;
    flameOuter: string;
    flameInner: string;
    glove: string;
    gloveShadow: string;
    gunDark: string;
    gunLight: string;
    eyeWhite: string;
    hurtFlashColor: string;
  };
  palettes: AvatarPalette[];
}

export const avatarsConfig: AvatarsConfigData = rawAvatars;
