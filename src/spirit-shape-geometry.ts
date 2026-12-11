import type { FloatingIslandShape } from './types';

export type SpiritReadoutLayout = 'none' | 'orb' | 'pill' | 'capsule';

export interface SpiritShapeGeometry {
  shape: FloatingIslandShape;
  viewWidth: number;
  viewHeight: 100;
  /** 五官与头像基准中心（短胶囊恒定在左侧 1:1 头像区圆心 50，不随读数左右跳动） */
  faceCx: number;
  faceCy: number;
  /** 头饰锚定基准圆心（始终与纸灵头像居中对齐） */
  headCx: number;
  /** 头饰所附着头像区域宽度（三形态均为 100，禁止横向拉伸头饰） */
  headSpan: number;
  /** 顶部头饰（嫩芽/小冠/光环/贝雷帽）基准 Y 偏移 */
  crownBaseY: number;
  /** 猫耳左右基准 X 与 Y 偏移 */
  catEarLx: number;
  catEarRx: number;
  catEarOffsetY: number;
  /** 贝雷帽基准位置 */
  beretX: number;
  beretY: number;
  /** 星发卡（左上）基准位置 */
  starClipX: number;
  starClipY: number;
  /** 蝴蝶结（右上）基准位置 */
  ribbonX: number;
  ribbonY: number;
  /** 耳机几何参数（按圆球/圆角方/短胶囊左头像分别定制曲率与耳罩位） */
  headphones: {
    bandPath: string;
    cushionPath: string;
    cushionShine: string;
    leftPadX: number;
    leftCupX: number;
    leftShineX: number;
    rightPadX: number;
    rightCupX: number;
    rightShineX: number;
    padY: number;
    padH: number;
    cupY: number;
    cupW: number;
    cupH: number;
    shineY1: number;
    shineY2: number;
  };
}

export function resolveSpiritShapeGeometry(shape: FloatingIslandShape): SpiritShapeGeometry {
  if (shape === 'rounded') {
    return {
      shape,
      viewWidth: 100,
      viewHeight: 100,
      faceCx: 50,
      faceCy: 46,
      headCx: 50,
      headSpan: 100,
      crownBaseY: 0.5,
      catEarLx: 9,
      catEarRx: 91,
      catEarOffsetY: -3.2,
      beretX: 34,
      beretY: 1.5,
      starClipX: 13.5,
      starClipY: 8.5,
      ribbonX: 86.5,
      ribbonY: 8.5,
      headphones: {
        // 紧贴 28% 圆角方块顶边与左右直边的柔和方圆弧头梁
        bandPath: 'M -4.5 48 C -4.5 11 4 -4.5 29 -4.5 L 71 -4.5 C 96 -4.5 104.5 11 104.5 48',
        cushionPath: 'M 30 -4.8 L 70 -4.8',
        cushionShine: 'M 36 -6.6 L 64 -6.6',
        leftPadX: -3.2,
        leftCupX: -13.2,
        leftShineX: -9.5,
        rightPadX: 97.8,
        rightCupX: 102.0,
        rightShineX: 109.5,
        padY: 37,
        padH: 26,
        cupY: 34,
        cupW: 11.2,
        cupH: 32,
        shineY1: 40.5,
        shineY2: 59.5,
      },
    };
  }

  if (shape === 'capsule') {
    // 短胶囊（200x100）：左半 1:1 头像区 [0..100] + 右半独立状态胶囊区 [102..192]。
    // 全部头饰均锚定在左侧纸灵头像中心 headCx = 50，绝不横向拉伸或头帽分家。
    return {
      shape,
      viewWidth: 200,
      viewHeight: 100,
      faceCx: 50,
      faceCy: 47,
      headCx: 50,
      headSpan: 100,
      crownBaseY: 1.5,
      catEarLx: 12,
      catEarRx: 88,
      catEarOffsetY: -1.5,
      beretX: 35,
      beretY: 3.0,
      starClipX: 16,
      starClipY: 11,
      ribbonX: 84,
      ribbonY: 11,
      headphones: {
        // 戴在左侧 1:1 纸灵头像外缘的轻盈小耳机：头梁自然环抱胶囊顶缘外侧，右耳罩收束于左头像区右沿，不侵入右侧状态区
        bandPath: 'M 0 46 A 49 51 0 0 1 98 46',
        cushionPath: 'M 28 -4.4 A 49.5 51.5 0 0 1 70 -4.4',
        cushionShine: 'M 34 -6.3 A 51 53 0 0 1 64 -6.3',
        leftPadX: -1.5,
        leftCupX: -10.5,
        leftShineX: -7.2,
        rightPadX: 94.0,
        rightCupX: 97.6,
        rightShineX: 103.6,
        padY: 37.5,
        padH: 23,
        cupY: 35,
        cupW: 9.4,
        cupH: 28,
        shineY1: 40.5,
        shineY2: 56.5,
      },
    };
  }

  // 标准圆球（circle）
  return {
    shape: 'circle',
    viewWidth: 100,
    viewHeight: 100,
    faceCx: 50,
    faceCy: 46,
    headCx: 50,
    headSpan: 100,
    crownBaseY: 2.0,
    catEarLx: 11,
    catEarRx: 89,
    catEarOffsetY: 0,
    beretX: 36,
    beretY: 4.0,
    starClipX: 16,
    starClipY: 11.5,
    ribbonX: 85,
    ribbonY: 11.5,
    headphones: {
      bandPath: 'M -5 47 A 55 55 0 0 1 105 47',
      cushionPath: 'M 27 -2.4 A 55.2 55.2 0 0 1 73 -2.4',
      cushionShine: 'M 33 -4.5 A 56.6 56.6 0 0 1 67 -4.5',
      leftPadX: -3.5,
      leftCupX: -13.5,
      leftShineX: -9.8,
      rightPadX: 98.1,
      rightCupX: 102.3,
      rightShineX: 109.8,
      padY: 37,
      padH: 26,
      cupY: 34,
      cupW: 11.2,
      cupH: 32,
      shineY1: 40.5,
      shineY2: 59.5,
    },
  };
}

export function resolveSpiritReadoutLayout(
  shape: FloatingIslandShape,
  readout?: string | number,
  urgent?: boolean,
  focus?: boolean,
): SpiritReadoutLayout {
  if (readout === undefined || readout === null || String(readout).trim() === '') {
    return 'none';
  }
  if (shape === 'capsule') {
    return 'capsule';
  }
  const str = String(readout);
  const isOrb = !urgent && !focus && [...str].length <= 3;
  return isOrb ? 'orb' : 'pill';
}
