import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { BallScenario } from './ball-design';
import type { FloatingIslandShape, SpiritAccessory } from './types';
import {
  SPIRIT_CELEBRATE_MS,
  SPIRIT_DROWSY_DELAY_MS,
  SPIRIT_SETTLED_MS,
  createSpiritSpringState,
  isSpiritDrowsyEligible,
  pickNextHoverMood,
  pickNextIdleMicroMood,
  resolveSpiritMood,
  spiritMouthForMood,
  spiritTargetPose,
  stepSpiritSpring,
  type SpiritHoverMood,
  type SpiritInteraction,
  type SpiritMood,
  type SpiritMouthKind,
  type SpiritPose,
} from './ball-spirit';
import {
  resolveSpiritReadoutLayout,
  resolveSpiritShapeGeometry,
  type SpiritShapeGeometry,
} from './spirit-shape-geometry';
import './ball-spirit.css';

export interface BallSpiritFaceProps {
  shape: FloatingIslandShape;
  scenario: BallScenario;
  interaction?: SpiritInteraction;
  celebrateKey?: number;
  /** 庆祝事件触发时间戳（用于跨卸载/挂载恢复，例如面板勾选完成后回到球面） */
  celebrateAt?: number;
  motionEnabled: boolean;
  pointerRef?: { current: { x: number; y: number } };
  readout?: string;
  urgent?: boolean;
  focus?: boolean;
  /** 自定义球面中心是否为深底（true 启用萤光瞳+白高光，false 强制清晰墨瞳） */
  surfaceDark?: boolean;
  /** 透传自球面配色计算出的 --design-readout-ink 等变量 */
  style?: CSSProperties;
  /** 外部真实系统空闲检测覆盖（undefined 时沿用本地 60s 犯困计时） */
  externalDrowsy?: boolean;
  /** 主动提醒/轻互动时的临时情绪覆盖 */
  moodOverride?: SpiritMood;
  /** 纸灵生态配饰 */
  accessory?: SpiritAccessory;
}

const SPIRIT_CELEBRATE_RESUME_WINDOW_MS = 4_500;
let lastPlayedSpiritCelebrateAt = 0;

function prefersReducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** 根据眼睑下压与斜切角度生成实时裁切多边形，透明球面与漂浮花瓣不留遮挡色块。 */
function eyelidClipPoints(
  x: number,
  y: number,
  rx: number,
  ry: number,
  lidTop: number,
  lidTilt: number,
  lidBottom: number,
  isRight: boolean,
): string {
  const pad = 4;
  const left = x - rx - pad;
  const right = x + rx + pad;
  const top = y - ry;
  const bottom = y + ry;
  const height = ry * 2;
  const baseDrop = Math.max(0, lidTop) * height;
  const slope = lidTilt * ry * 0.62;
  // 正 lidTilt 使内眼角更低（认真/倔强 \ /），负 lidTilt 使外眼角更低（委屈 / \）。
  const leftDrop = Math.max(-pad, baseDrop + (isRight ? slope : -slope));
  const rightDrop = Math.max(-pad, baseDrop + (isRight ? -slope : slope));
  const bottomLift = Math.max(0, lidBottom) * height * 0.55;
  const yTL = top + leftDrop;
  const yTR = top + rightDrop;
  const yB = bottom - bottomLift + (lidBottom > 0.02 ? 0 : pad);
  return `${left.toFixed(2)},${yTL.toFixed(2)} ${right.toFixed(2)},${yTR.toFixed(2)} ${right.toFixed(2)},${yB.toFixed(2)} ${left.toFixed(2)},${yB.toFixed(2)}`;
}

function EyeShape({
  cx,
  cy,
  open,
  width,
  gazeX,
  gazeY,
  lidTop,
  lidTilt,
  lidBottom,
  mood,
  isRight,
  sparkle,
  irisFill,
  clipId,
}: {
  cx: number;
  cy: number;
  open: number;
  width: number;
  gazeX: number;
  gazeY: number;
  lidTop: number;
  lidTilt: number;
  lidBottom: number;
  mood: SpiritMood;
  isRight: boolean;
  sparkle: number;
  irisFill: string;
  clipId: string;
}) {
  const gx = gazeX * 5.0;
  const gy = gazeY * 4.0;
  const x = cx + gx;
  const y = cy + gy;
  const rx = Math.max(3.6, 7.2 * width);
  const ry = Math.max(1.2, 10.6 * open);

  if (mood === 'happy') {
    const arcY = y + 2.2;
    const span = rx * 1.14;
    const lift = Math.max(5.4, ry * 0.7);
    return (
      <g className="ball-spirit-eye" data-eye-kind="happy">
        <path
          d={`M ${x - span} ${arcY} Q ${x} ${arcY - lift} ${x + span} ${arcY}`}
          fill="none"
          stroke="currentColor"
          strokeWidth={4.4}
          strokeLinecap="round"
        />
      </g>
    );
  }

  if (mood === 'celebrate') {
    // 欢呼弯月尖笑眼：更高更雀跃的月牙弧，外眼角带雀跃小撇，与日常开心明显区分。
    const arcY = y + 3.2;
    const span = rx * 1.22;
    const lift = Math.max(8.2, ry * 0.92);
    return (
      <g className="ball-spirit-eye" data-eye-kind="celebrate">
        <path
          d={`M ${x - span} ${arcY} Q ${x} ${arcY - lift} ${x + span} ${arcY}`}
          fill="none"
          stroke="currentColor"
          strokeWidth={4.8}
          strokeLinecap="round"
        />
        <path
          d={`M ${x - span * 0.55} ${arcY + 3.0} Q ${x} ${arcY + 1.0} ${x + span * 0.55} ${arcY + 3.0}`}
          fill="none"
          stroke="currentColor"
          strokeWidth={1.6}
          strokeLinecap="round"
          opacity={0.45}
        />
      </g>
    );
  }

  if (mood === 'proud') {
    // 得意神气眼：微扬的自信上挑半月眯眼（带内收眼尾），不再与开心撞型。
    const arcY = y + 0.8;
    const span = rx * 1.1;
    const dir = isRight ? 1 : -1;
    return (
      <g className="ball-spirit-eye" data-eye-kind="proud">
        <path
          d={`M ${x - dir * span} ${arcY + 1.6} Q ${x} ${arcY - 5.2} ${x + dir * span} ${arcY - 1.4}`}
          fill="none"
          stroke="currentColor"
          strokeWidth={4.3}
          strokeLinecap="round"
        />
        <path
          d={`M ${x - span * 0.72} ${arcY + 3.4} Q ${x} ${arcY + 1.6} ${x + span * 0.72} ${arcY + 3.4}`}
          fill="none"
          stroke="currentColor"
          strokeWidth={2.0}
          strokeLinecap="round"
          opacity={0.62}
        />
      </g>
    );
  }

  if (mood === 'vibing') {
    const arcY = y - 1.2;
    const span = rx * 1.08;
    return (
      <g className="ball-spirit-eye" data-eye-kind="vibing">
        <path
          d={`M ${x - span} ${arcY} Q ${x} ${arcY + 5.0} ${x + span} ${arcY}`}
          fill="none"
          stroke="currentColor"
          strokeWidth={4.1}
          strokeLinecap="round"
        />
      </g>
    );
  }

  if (mood === 'yawn') {
    // 打哈欠挤闭眼：略向外斜垂的柔和挤闭短线，区别于哼歌的放松下弧。
    const span = rx * 1.05;
    const dir = isRight ? 1 : -1;
    return (
      <g className="ball-spirit-eye" data-eye-kind="yawn">
        <path
          d={`M ${x - dir * span} ${y - 1.6} Q ${x} ${y + 1.4} ${x + dir * span} ${y + 2.6}`}
          fill="none"
          stroke="currentColor"
          strokeWidth={3.9}
          strokeLinecap="round"
        />
      </g>
    );
  }

  if (mood === 'cool') {
    // 酷酷墨镜片：贴脸酷感圆方墨镜片 + 俐落斜白反光条，辨识度极高。
    const sw = rx * 2.35;
    const sh = Math.max(10.5, ry * 1.45);
    return (
      <g className="ball-spirit-eye" data-eye-kind="cool">
        <rect
          x={x - sw / 2}
          y={y - sh / 2}
          width={sw}
          height={sh}
          rx={3.6}
          fill={irisFill}
        />
        <path
          className="ball-spirit-catchlight"
          d={`M ${x - sw * 0.24} ${y - sh * 0.34} L ${x - sw * 0.02} ${y + sh * 0.34}`}
          stroke="var(--spirit-catchlight)"
          strokeWidth={2.0}
          strokeLinecap="round"
        />
        <path
          className="ball-spirit-catchlight secondary"
          d={`M ${x + sw * 0.08} ${y - sh * 0.34} L ${x + sw * 0.22} ${y + sh * 0.14}`}
          stroke="var(--spirit-catchlight)"
          strokeWidth={1.35}
          strokeLinecap="round"
        />
      </g>
    );
  }

  if (mood === 'wink' && isRight) {
    const span = rx * 1.05;
    return (
      <g className="ball-spirit-eye" data-eye-kind="wink">
        <path
          d={`M ${x - span} ${y + 1.5} Q ${x} ${y - 6.2} ${x + span} ${y + 1.5}`}
          fill="none"
          stroke="currentColor"
          strokeWidth={4.3}
          strokeLinecap="round"
        />
      </g>
    );
  }

  if (mood === 'squish') {
    const s = 6.6;
    const dir = isRight ? -1 : 1;
    return (
      <g className="ball-spirit-eye" data-eye-kind="squish">
        <path
          d={`M ${x - dir * s} ${y - 5.2} L ${x + dir * (s * 0.8)} ${y} L ${x - dir * s} ${y + 5.2}`}
          fill="none"
          stroke="currentColor"
          strokeWidth={4.2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
    );
  }

  if (mood === 'dizzy') {
    const r = Math.max(5.4, rx * 0.85);
    return (
      <g className="ball-spirit-eye" data-eye-kind="dizzy">
        <path
          d={`M ${x} ${y} m 0 -1.3 a 1.3 1.3 0 1 1 0 2.6 a 2.8 2.8 0 1 1 0 -5.6 a ${(r * 0.78).toFixed(2)} ${(r * 0.78).toFixed(2)} 0 1 1 -0.2 ${(r * 1.52).toFixed(2)}`}
          fill="none"
          stroke="currentColor"
          strokeWidth={2.7}
          strokeLinecap="round"
        />
      </g>
    );
  }

  const hasLidSculpt = lidTop > 0.02 || Math.abs(lidTilt) > 0.03 || lidBottom > 0.02;
  const visibleHeight = ry * 2 * Math.max(0.2, 1 - Math.max(0, lidTop) - Math.max(0, lidBottom) * 0.45);
  const showCatchlight = visibleHeight >= 7.2;
  const starScale = mood === 'star' || mood === 'idea' ? Math.max(0.75, sparkle) : 0;
  const heartScale = mood === 'love' ? Math.max(0.78, sparkle) : 0;
  const isTeary = mood === 'teary';
  // 眼睑压低时让主高光随可视中心微降，避免被眼睑切掉全部高光。
  const catchlightYOffset = Math.max(0, lidTop) * ry * 0.72;

  return (
    <g className="ball-spirit-eye" data-eye-kind="open" clipPath={hasLidSculpt ? `url(#${clipId})` : undefined}>
      <rect
        className="ball-spirit-iris"
        x={x - rx}
        y={y - ry}
        width={rx * 2}
        height={ry * 2}
        rx={Math.min(rx, ry)}
        ry={Math.min(rx, ry)}
        fill={irisFill}
      />
      {starScale > 0.1 ? (
        <path
          className="ball-spirit-star-iris"
          d={`M ${x} ${y - 6.2 * starScale} L ${x + 1.9 * starScale} ${y - 1.9 * starScale} L ${x + 6.2 * starScale} ${y} L ${x + 1.9 * starScale} ${y + 1.9 * starScale} L ${x} ${y + 6.2 * starScale} L ${x - 1.9 * starScale} ${y + 1.9 * starScale} L ${x - 6.2 * starScale} ${y} L ${x - 1.9 * starScale} ${y - 1.9 * starScale} Z`}
        />
      ) : heartScale > 0.1 ? (
        <path
          className="ball-spirit-heart-iris"
          d={`M ${x} ${y + 4.4 * heartScale} C ${x - 6.8 * heartScale} ${y + 0.4 * heartScale} ${x - 5.8 * heartScale} ${y - 5.2 * heartScale} ${x} ${y - 2.1 * heartScale} C ${x + 5.8 * heartScale} ${y - 5.2 * heartScale} ${x + 6.8 * heartScale} ${y + 0.4 * heartScale} ${x} ${y + 4.4 * heartScale} Z`}
        />
      ) : (
        showCatchlight && (
          <>
            <circle
              className="ball-spirit-catchlight"
              cx={x - rx * 0.28 + gazeX * 0.85}
              cy={y - ry * 0.28 + catchlightYOffset + gazeY * 0.65}
              r={Math.min(2.6, rx * 0.35)}
            />
            {visibleHeight >= 13 && (
              <circle
                className="ball-spirit-catchlight secondary"
                cx={x + rx * 0.3}
                cy={y + ry * 0.28}
                r={1.15}
              />
            )}
            {isTeary && (
              <ellipse
                className="ball-spirit-tear-pool"
                cx={x}
                cy={y + ry * 0.56}
                rx={rx * 0.62}
                ry={2.1}
              />
            )}
          </>
        )
      )}
    </g>
  );
}

function SpiritBrow({
  cx,
  cy,
  brow,
  lidTilt,
  gazeX,
  gazeY,
  mood,
  isRight,
}: {
  cx: number;
  cy: number;
  brow: number;
  lidTilt: number;
  gazeX: number;
  gazeY: number;
  mood: SpiritMood;
  isRight: boolean;
}) {
  if (mood === 'squish' || mood === 'dizzy') return null;
  // 眉毛仅在有明显情绪信号或微抬时呈现，避免静止默认态过于繁杂。
  if (Math.abs(brow) < 0.12 && Math.abs(lidTilt) < 0.25) return null;
  const x = cx + gazeX * 3.8;
  const baseY = cy - 14.2 - brow * 3.1 + gazeY * 2.2;
  const dir = isRight ? -1 : 1; // +1 指向内眼角方向
  const slant = lidTilt * 2.6;
  const innerY = baseY + slant;
  const outerY = baseY - slant * 0.65;
  const midY = (innerY + outerY) / 2 - Math.max(0, brow) * 1.6;
  const span = 5.4;
  return (
    <path
      className="ball-spirit-brow"
      d={`M ${(x - dir * span).toFixed(2)} ${outerY.toFixed(2)} Q ${x.toFixed(2)} ${midY.toFixed(2)} ${(x + dir * span).toFixed(2)} ${innerY.toFixed(2)}`}
      fill="none"
      stroke="currentColor"
      strokeWidth={2.2}
      strokeLinecap="round"
    />
  );
}

function SpiritMouth({
  cx,
  cy,
  kind,
  gazeX,
  gazeY,
}: {
  cx: number;
  cy: number;
  kind: SpiritMouthKind;
  gazeX: number;
  gazeY: number;
}) {
  if (kind === 'none') return null;
  const x = cx + gazeX * 2.1;
  const y = cy + gazeY * 1.4;
  switch (kind) {
    case 'flat':
      return (
        <path
          className="ball-spirit-mouth"
          data-mouth-kind="flat"
          d={`M ${x - 4.4} ${y} L ${x + 4.4} ${y}`}
          fill="none"
          stroke="currentColor"
          strokeWidth={3.1}
          strokeLinecap="round"
        />
      );
    case 'cat':
      return (
        <path
          className="ball-spirit-mouth"
          data-mouth-kind="cat"
          d={`M ${x - 5.6} ${y - 0.6} Q ${x - 2.8} ${y + 3.2} ${x} ${y + 0.2} Q ${x + 2.8} ${y + 3.2} ${x + 5.6} ${y - 0.6}`}
          fill="none"
          stroke="currentColor"
          strokeWidth={2.5}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      );
    case 'grin':
      return (
        <path
          className="ball-spirit-mouth ball-spirit-mouth-fill"
          data-mouth-kind="grin"
          d={`M ${x - 5.2} ${y - 1.4} Q ${x} ${y + 5.2} ${x + 5.2} ${y - 1.4} Z`}
          fill="currentColor"
          stroke="currentColor"
          strokeWidth={1.6}
          strokeLinejoin="round"
        />
      );
    case 'openO':
      return (
        <ellipse
          className="ball-spirit-mouth ball-spirit-mouth-fill"
          data-mouth-kind="openO"
          cx={x}
          cy={y + 0.4}
          rx={2.7}
          ry={3.2}
          fill="currentColor"
        />
      );
    case 'yawn':
      return (
        <g className="ball-spirit-mouth" data-mouth-kind="yawn">
          <ellipse cx={x} cy={y + 1.8} rx={4.2} ry={5.3} fill="currentColor" />
          <ellipse className="ball-spirit-yawn-tongue" cx={x} cy={y + 4.3} rx={2.5} ry={1.9} />
        </g>
      );
    case 'frown':
      return (
        <path
          className="ball-spirit-mouth"
          data-mouth-kind="frown"
          d={`M ${x - 4.5} ${y + 2.2} Q ${x} ${y - 2.2} ${x + 4.5} ${y + 2.2}`}
          fill="none"
          stroke="currentColor"
          strokeWidth={2.6}
          strokeLinecap="round"
        />
      );
    case 'wavy':
      return (
        <path
          className="ball-spirit-mouth"
          data-mouth-kind="wavy"
          d={`M ${x - 5.6} ${y + 0.6} Q ${x - 2.8} ${y - 2.1} ${x} ${y + 0.6} Q ${x + 2.8} ${y + 3.1} ${x + 5.6} ${y + 0.4}`}
          fill="none"
          stroke="currentColor"
          strokeWidth={2.4}
          strokeLinecap="round"
        />
      );
    case 'smirk':
      return (
        <path
          className="ball-spirit-mouth"
          data-mouth-kind="smirk"
          d={`M ${x - 4.2} ${y + 1.0} Q ${x + 0.8} ${y + 1.2} ${x + 4.6} ${y - 1.6}`}
          fill="none"
          stroke="currentColor"
          strokeWidth={2.6}
          strokeLinecap="round"
        />
      );
    case 'gentle':
    default:
      return (
        <path
          className="ball-spirit-mouth"
          data-mouth-kind="gentle"
          d={`M ${x - 3.6} ${y - 0.3} Q ${x} ${y + 2.5} ${x + 3.6} ${y - 0.3}`}
          fill="none"
          stroke="currentColor"
          strokeWidth={2.4}
          strokeLinecap="round"
        />
      );
  }
}

function SpiritFaceAccessoryLayer({
  accessory,
  centerY,
  leftEyeX,
  rightEyeX,
  gazeX,
  gazeY,
}: {
  accessory?: SpiritAccessory;
  centerY: number;
  leftEyeX: number;
  rightEyeX: number;
  gazeX: number;
  gazeY: number;
}) {
  if (accessory !== 'glasses') return null;
  const gx = gazeX * 4.5;
  const gy = gazeY * 3.5;
  const lx = leftEyeX + gx;
  const rx = rightEyeX + gx;
  const gy0 = centerY + gy;
  const lensW = 19.5;
  const lensH = 14.5;
  return (
    <g className="ball-spirit-accessory" data-accessory="glasses">
      <rect className="ball-spirit-acc-lens" x={lx - lensW / 2} y={gy0 - lensH / 2} width={lensW} height={lensH} rx={4.6} strokeWidth={2.2} />
      <rect className="ball-spirit-acc-lens" x={rx - lensW / 2} y={gy0 - lensH / 2} width={lensW} height={lensH} rx={4.6} strokeWidth={2.2} />
      <path className="ball-spirit-acc-frame" d={`M ${lx + lensW / 2} ${gy0 - 1} Q ${(lx + rx) / 2} ${gy0 - 3.2} ${rx - lensW / 2} ${gy0 - 1}`} fill="none" strokeWidth={2.2} strokeLinecap="round" />
      <path className="ball-spirit-acc-shine" d={`M ${lx - 5.2} ${gy0 - 3.6} L ${lx - 1.8} ${gy0 + 3.2} M ${rx - 5.2} ${gy0 - 3.6} L ${rx - 1.8} ${gy0 + 3.2}`} fill="none" strokeWidth={1.6} strokeLinecap="round" />
    </g>
  );
}

/** 佩戴于球体外部轮廓的立体头饰，按圆球/圆角方/短胶囊几何契约锚定纸灵头像外缘，避免遮挡五官或横向拉伸。 */
function SpiritOuterHeadgearLayer({
  accessory,
  geom,
  gazeX,
  gazeY,
  tilt,
}: {
  accessory?: SpiritAccessory;
  geom: SpiritShapeGeometry;
  gazeX: number;
  gazeY: number;
  tilt: number;
}) {
  if (!accessory || accessory === 'none' || accessory === 'glasses') return null;
  const cx = geom.headCx;
  const dx = gazeX * 1.1;
  const dy = gazeY * 0.7;
  const softTilt = (tilt * 0.38).toFixed(2);

  if (accessory === 'headphones') {
    const hp = geom.headphones;
    return (
      <g
        className="ball-spirit-accessory ball-spirit-outer-headgear"
        data-accessory="headphones"
        transform={`translate(${dx.toFixed(2)} ${dy.toFixed(2)}) rotate(${softTilt} ${cx} 50)`}
      >
        {/* 环抱头像顶部外缘的定制曲率头梁与柔软头垫 */}
        <path className="ball-spirit-acc-band" d={hp.bandPath} fill="none" strokeWidth={5.2} strokeLinecap="round" />
        <path className="ball-spirit-acc-band-cushion" d={hp.cushionPath} fill="none" strokeWidth={7.4} strokeLinecap="round" />
        <path className="ball-spirit-acc-shine" d={hp.cushionShine} fill="none" strokeWidth={1.5} strokeLinecap="round" />
        {/* 左侧球外立体耳罩 */}
        <rect className="ball-spirit-acc-pad" x={hp.leftPadX} y={hp.padY} width={5.4} height={hp.padH} rx={2.7} />
        <rect className="ball-spirit-acc-cup" x={hp.leftCupX} y={hp.cupY} width={hp.cupW} height={hp.cupH} rx={hp.cupW * 0.49} strokeWidth={1.6} />
        <path className="ball-spirit-acc-cup-shine" d={`M ${hp.leftShineX} ${hp.shineY1} L ${hp.leftShineX} ${hp.shineY2}`} fill="none" strokeWidth={1.8} strokeLinecap="round" />
        {/* 右侧球外立体耳罩 */}
        <rect className="ball-spirit-acc-pad" x={hp.rightPadX} y={hp.padY} width={5.4} height={hp.padH} rx={2.7} />
        <rect className="ball-spirit-acc-cup" x={hp.rightCupX} y={hp.cupY} width={hp.cupW} height={hp.cupH} rx={hp.cupW * 0.49} strokeWidth={1.6} />
        <path className="ball-spirit-acc-cup-shine" d={`M ${hp.rightShineX} ${hp.shineY1} L ${hp.rightShineX} ${hp.shineY2}`} fill="none" strokeWidth={1.8} strokeLinecap="round" />
      </g>
    );
  }

  if (accessory === 'sprout') {
    const sx = cx + dx;
    const sy = geom.crownBaseY + dy;
    return (
      <g
        className="ball-spirit-accessory ball-spirit-outer-headgear"
        data-accessory="sprout"
        transform={`rotate(${(tilt * 0.55).toFixed(2)} ${sx} ${sy})`}
      >
        <path
          className="ball-spirit-acc-stem"
          d={`M ${sx} ${sy + 1.5} Q ${sx + 1.4} ${sy - 6.5} ${sx} ${sy - 13}`}
          fill="none"
          strokeWidth={2.8}
          strokeLinecap="round"
        />
        <path
          className="ball-spirit-acc-leaf"
          d={`M ${sx} ${sy - 11.5} C ${sx - 6.5} ${sy - 19.5} ${sx - 16} ${sy - 14.5} ${sx - 11.2} ${sy - 8.5} C ${sx - 7.8} ${sy - 5.2} ${sx - 2.2} ${sy - 8.2} ${sx} ${sy - 11.5} Z`}
          strokeWidth={1.2}
          strokeLinejoin="round"
        />
        <path
          className="ball-spirit-acc-leaf"
          d={`M ${sx} ${sy - 11.5} C ${sx + 6.5} ${sy - 19.5} ${sx + 16} ${sy - 14.5} ${sx + 11.2} ${sy - 8.5} C ${sx + 7.8} ${sy - 5.2} ${sx + 2.2} ${sy - 8.2} ${sx} ${sy - 11.5} Z`}
          strokeWidth={1.2}
          strokeLinejoin="round"
        />
        <path className="ball-spirit-acc-shine" d={`M ${sx - 3.5} ${sy - 12.2} Q ${sx - 7.5} ${sy - 13.5} ${sx - 10} ${sy - 11.2} M ${sx + 3.5} ${sy - 12.2} Q ${sx + 7.5} ${sy - 13.5} ${sx + 10} ${sy - 11.2}`} fill="none" strokeWidth={1.1} strokeLinecap="round" />
      </g>
    );
  }

  if (accessory === 'crown') {
    const sx = cx + dx;
    const sy = geom.crownBaseY + dy;
    return (
      <g
        className="ball-spirit-accessory ball-spirit-outer-headgear"
        data-accessory="crown"
        transform={`rotate(${softTilt} ${sx} ${sy})`}
      >
        <path
          className="ball-spirit-acc-gold"
          d={`M ${sx - 13.5} ${sy + 1.5} Q ${sx} ${sy - 1.4} ${sx + 13.5} ${sy + 1.5} L ${sx + 16} ${sy - 11.5} L ${sx + 7} ${sy - 4.8} L ${sx} ${sy - 15.5} L ${sx - 7} ${sy - 4.8} L ${sx - 16} ${sy - 11.5} Z`}
          strokeWidth={1.7}
          strokeLinejoin="round"
        />
        <circle className="ball-spirit-acc-gold" cx={sx - 16} cy={sy - 12.2} r={2.1} strokeWidth={1.2} />
        <circle className="ball-spirit-acc-gold" cx={sx} cy={sy - 16.3} r={2.3} strokeWidth={1.2} />
        <circle className="ball-spirit-acc-gold" cx={sx + 16} cy={sy - 12.2} r={2.1} strokeWidth={1.2} />
        <circle className="ball-spirit-acc-gem" cx={sx} cy={sy - 4.2} r={2.2} />
      </g>
    );
  }

  if (accessory === 'catEars') {
    const lx = geom.catEarLx;
    const rx = geom.catEarRx;
    const oy = geom.catEarOffsetY;
    const earTilt = (tilt * 0.45).toFixed(2);
    return (
      <g
        className="ball-spirit-accessory ball-spirit-outer-headgear"
        data-accessory="catEars"
        transform={`translate(${dx.toFixed(2)} ${(dy + oy).toFixed(2)}) rotate(${earTilt} ${cx} 50)`}
      >
        <path
          className="ball-spirit-acc-ear-outer"
          d={`M ${lx} 26 C ${lx - 4} 12 ${lx - 5} -3 ${lx} -11 C ${lx + 6} -13 ${lx + 19} -3 ${lx + 28} 7 Z`}
          strokeWidth={1.7}
          strokeLinejoin="round"
        />
        <path
          className="ball-spirit-acc-ear-inner"
          d={`M ${lx + 4} 20 C ${lx + 1.5} 11 ${lx + 1.5} 1 ${lx + 4.5} -4.5 C ${lx + 9.5} -4.5 ${lx + 17.5} 2 ${lx + 22.5} 9 Z`}
        />
        <path
          className="ball-spirit-acc-ear-outer"
          d={`M ${rx} 26 C ${rx + 4} 12 ${rx + 5} -3 ${rx} -11 C ${rx - 6} -13 ${rx - 19} -3 ${rx - 28} 7 Z`}
          strokeWidth={1.7}
          strokeLinejoin="round"
        />
        <path
          className="ball-spirit-acc-ear-inner"
          d={`M ${rx - 4} 20 C ${rx - 1.5} 11 ${rx - 1.5} 1 ${rx - 4.5} -4.5 C ${rx - 9.5} -4.5 ${rx - 17.5} 2 ${rx - 22.5} 9 Z`}
        />
      </g>
    );
  }

  if (accessory === 'halo') {
    const hx = cx + dx;
    const hy = -13.5 + geom.crownBaseY + dy * 0.85;
    return (
      <g
        className="ball-spirit-accessory ball-spirit-outer-headgear"
        data-accessory="halo"
        transform={`rotate(${(tilt * 0.35).toFixed(2)} ${hx} ${hy})`}
      >
        <g className="ball-spirit-acc-halo-float">
          <ellipse className="ball-spirit-acc-halo-glow" cx={hx} cy={hy} rx={22} ry={5.6} fill="none" strokeWidth={5.2} />
          <ellipse className="ball-spirit-acc-halo-ring" cx={hx} cy={hy} rx={22} ry={5.6} fill="none" strokeWidth={2.7} />
          <path
            className="ball-spirit-acc-shine"
            d={`M ${hx - 13.5} ${hy - 3.6} Q ${hx} ${hy - 6.4} ${hx + 13.5} ${hy - 3.6}`}
            fill="none"
            strokeWidth={1.25}
            strokeLinecap="round"
          />
          <path
            className="ball-spirit-acc-halo-spark"
            d={`M ${hx + 25.5} ${hy - 2.5} l 1 -2.4 l 1 2.4 l 2.4 1 l -2.4 1 l -1 2.4 l -1 -2.4 l -2.4 -1 z`}
          />
        </g>
      </g>
    );
  }

  if (accessory === 'beret') {
    const bx = geom.beretX + dx;
    const by = geom.beretY + dy;
    return (
      <g
        className="ball-spirit-accessory ball-spirit-outer-headgear"
        data-accessory="beret"
        transform={`translate(${bx - 36} ${by - 4}) rotate(${(-14 + tilt * 0.45).toFixed(2)} 36 4)`}
      >
        <path className="ball-spirit-acc-beret-stem" d="M 35 -14 Q 36.5 -19.2 39.2 -20" fill="none" strokeWidth={2.6} strokeLinecap="round" />
        <path
          className="ball-spirit-acc-beret"
          d="M 8 15 C 3 3 15 -14 38 -15 C 58 -15 69 -2 64 9 C 54 14 25 18 8 15 Z"
          strokeWidth={1.7}
          strokeLinejoin="round"
        />
        <path className="ball-spirit-acc-beret-band" d="M 11 14.2 Q 36 11.2 61.5 9.2" fill="none" strokeWidth={2.6} strokeLinecap="round" />
        <path className="ball-spirit-acc-shine" d="M 19 -4 Q 34 -10.5 51 -6.5" fill="none" strokeWidth={1.45} strokeLinecap="round" />
      </g>
    );
  }

  if (accessory === 'starClip') {
    const sx = geom.starClipX + dx;
    const sy = geom.starClipY + dy;
    const starPath = (x: number, y: number, rOut: number, rIn: number) => {
      const pts: string[] = [];
      for (let i = 0; i < 10; i += 1) {
        const angle = -Math.PI / 2 + (i * Math.PI) / 5;
        const r = i % 2 === 0 ? rOut : rIn;
        pts.push(`${(x + Math.cos(angle) * r).toFixed(2)} ${(y + Math.sin(angle) * r).toFixed(2)}`);
      }
      return `M ${pts[0]} L ${pts.slice(1).join(' L ')} Z`;
    };
    return (
      <g
        className="ball-spirit-accessory ball-spirit-outer-headgear"
        data-accessory="starClip"
        transform={`rotate(${(-26 + tilt * 0.45).toFixed(2)} ${sx} ${sy})`}
      >
        <path
          className="ball-spirit-acc-clip-pin"
          d={`M ${sx - 10} ${sy + 2.5} L ${sx + 16.5} ${sy + 0.5}`}
          fill="none"
          strokeWidth={2.6}
          strokeLinecap="round"
        />
        <path className="ball-spirit-acc-gold" d={starPath(sx - 1.5, sy - 0.5, 9.6, 4.4)} strokeWidth={1.45} strokeLinejoin="round" />
        <path className="ball-spirit-acc-gold" d={starPath(sx + 12.2, sy - 4.2, 5.4, 2.5)} strokeWidth={1.25} strokeLinejoin="round" />
        <circle className="ball-spirit-acc-shine-dot" cx={sx - 3.6} cy={sy - 2.6} r={1.3} />
      </g>
    );
  }

  if (accessory === 'ribbon') {
    const rx = geom.ribbonX + dx;
    const ry = geom.ribbonY + dy;
    return (
      <g
        className="ball-spirit-accessory ball-spirit-outer-headgear"
        data-accessory="ribbon"
        transform={`rotate(${(36 + tilt * 0.45).toFixed(2)} ${rx} ${ry})`}
      >
        <path
          className="ball-spirit-acc-ribbon"
          d={`M ${rx} ${ry} L ${rx - 11.5} ${ry - 6.5} Q ${rx - 13.8} ${ry} ${rx - 11.5} ${ry + 6.5} Z M ${rx} ${ry} L ${rx + 11.5} ${ry - 6.5} Q ${rx + 13.8} ${ry} ${rx + 11.5} ${ry + 6.5} Z`}
          strokeWidth={1.5}
          strokeLinejoin="round"
        />
        <circle className="ball-spirit-acc-ribbon-knot" cx={rx} cy={ry} r={3.2} strokeWidth={1.4} />
      </g>
    );
  }

  return null;
}

export default function BallSpiritFace({
  shape,
  scenario,
  interaction,
  celebrateKey = 0,
  celebrateAt = 0,
  motionEnabled,
  pointerRef,
  readout,
  urgent,
  focus,
  surfaceDark,
  style,
  externalDrowsy,
  moodOverride,
  accessory,
}: BallSpiritFaceProps) {
  const layerRef = useRef<HTMLSpanElement>(null);
  const [hoverMood, setHoverMood] = useState<SpiritHoverMood>('happy');
  const [idleMood, setIdleMood] = useState<SpiritMood | undefined>(undefined);
  const [localDrowsy, setLocalDrowsy] = useState(false);
  const [yawningBeforeSleep, setYawningBeforeSleep] = useState(false);
  const [celebrating, setCelebrating] = useState(false);
  const [dizzyAfterDrag, setDizzyAfterDrag] = useState(false);
  const prevHoverRef = useRef(false);
  const prevDrowsyRef = useRef(false);
  const prevCelebrateRef = useRef(celebrateKey);
  const lastIdleMoodRef = useRef<SpiritMood | undefined>(undefined);
  const dizzyTimerRef = useRef<number>();
  const yawnTimerRef = useRef<number>();
  const celebrateTimerRef = useRef<number>();
  const wakeRef = useRef<() => void>(() => {});

  const startCelebrate = () => {
    setCelebrating(true);
    window.clearTimeout(celebrateTimerRef.current);
    celebrateTimerRef.current = window.setTimeout(() => {
      celebrateTimerRef.current = undefined;
      setCelebrating(false);
    }, SPIRIT_CELEBRATE_MS);
  };

  useEffect(() => {
    if (interaction === 'settled') {
      setDizzyAfterDrag(true);
      window.clearTimeout(dizzyTimerRef.current);
      dizzyTimerRef.current = window.setTimeout(() => {
        dizzyTimerRef.current = undefined;
        setDizzyAfterDrag(false);
      }, SPIRIT_SETTLED_MS);
    } else if (interaction === 'pressed' || interaction === 'dragging') {
      window.clearTimeout(dizzyTimerRef.current);
      dizzyTimerRef.current = undefined;
      setDizzyAfterDrag(false);
    }
  }, [interaction]);

  const hovering = interaction === 'hover' || scenario === 'hover';
  useEffect(() => {
    if (hovering && !prevHoverRef.current) {
      setHoverMood(current => pickNextHoverMood(current));
    }
    prevHoverRef.current = hovering;
  }, [hovering]);

  useEffect(() => {
    if (celebrateKey === prevCelebrateRef.current) return;
    prevCelebrateRef.current = celebrateKey;
    if (!celebrateKey) return;
    if (celebrateAt > lastPlayedSpiritCelebrateAt) lastPlayedSpiritCelebrateAt = celebrateAt;
    startCelebrate();
  }, [celebrateKey, celebrateAt]);

  // 面板勾选完成或专注结束时球面处于卸载态；回到球面重新挂载时若仍在 4.5s 窗口内，立即补播庆祝表情。
  useEffect(() => {
    if (!celebrateAt || celebrateAt <= lastPlayedSpiritCelebrateAt) return;
    if (Date.now() - celebrateAt > SPIRIT_CELEBRATE_RESUME_WINDOW_MS) return;
    lastPlayedSpiritCelebrateAt = celebrateAt;
    startCelebrate();
  }, [celebrateAt]);

  useEffect(() => () => {
    window.clearTimeout(dizzyTimerRef.current);
    window.clearTimeout(celebrateTimerRef.current);
  }, []);

  const drowsyEligible = isSpiritDrowsyEligible(scenario, interaction);
  useEffect(() => {
    setLocalDrowsy(false);
    if (externalDrowsy !== undefined || !drowsyEligible || !motionEnabled) return;
    const timer = window.setTimeout(() => setLocalDrowsy(true), SPIRIT_DROWSY_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [externalDrowsy, drowsyEligible, motionEnabled, celebrateKey]);
  const drowsy = externalDrowsy !== undefined ? Boolean(externalDrowsy && drowsyEligible) : localDrowsy;

  // 日常静置时偶发短暂微表情（开心/眨眼/小倔强/傲娇/害羞），让纸灵自然鲜活但不喧宾夺主。
  const idleMicroEligible = scenario === 'idle' && !interaction && !drowsy && !celebrating && !moodOverride && motionEnabled && !prefersReducedMotion();
  useEffect(() => {
    if (!idleMicroEligible) {
      setIdleMood(undefined);
      return;
    }
    let showTimer = 0;
    let clearTimer = 0;
    const scheduleNext = () => {
      const waitMs = 7_500 + Math.random() * 8_500;
      showTimer = window.setTimeout(() => {
        const next = pickNextIdleMicroMood(lastIdleMoodRef.current);
        lastIdleMoodRef.current = next;
        setIdleMood(next);
        clearTimer = window.setTimeout(() => {
          setIdleMood(undefined);
          scheduleNext();
        }, 2_200 + Math.random() * 1_100);
      }, waitMs);
    };
    scheduleNext();
    return () => {
      window.clearTimeout(showTimer);
      window.clearTimeout(clearTimer);
    };
  }, [idleMicroEligible]);

  // 拖动落位后的 950ms 晕眩不被被动 hover 瞬间打断；主动按下/继续拖动则立即接管。
  const effectiveInteraction = interaction === 'pressed' || interaction === 'dragging'
    ? interaction
    : dizzyAfterDrag ? 'settled' : interaction;
  useEffect(() => {
    if (drowsy && !prevDrowsyRef.current) {
      setYawningBeforeSleep(true);
      window.clearTimeout(yawnTimerRef.current);
      yawnTimerRef.current = window.setTimeout(() => {
        yawnTimerRef.current = undefined;
        setYawningBeforeSleep(false);
      }, 2_200);
    } else if (!drowsy) {
      window.clearTimeout(yawnTimerRef.current);
      yawnTimerRef.current = undefined;
      setYawningBeforeSleep(false);
    }
    prevDrowsyRef.current = drowsy;
  }, [drowsy]);

  useEffect(() => () => {
    window.clearTimeout(yawnTimerRef.current);
  }, []);

  const mood = useMemo(() => {
    if (celebrating || effectiveInteraction === 'pressed' || effectiveInteraction === 'dragging' || effectiveInteraction === 'settled') {
      return resolveSpiritMood({ scenario, interaction: effectiveInteraction, drowsy, celebrating, hoverMood, idleMood });
    }
    if (moodOverride) return moodOverride;
    const resolved = resolveSpiritMood({ scenario, interaction: effectiveInteraction, drowsy, celebrating, hoverMood, idleMood });
    return resolved === 'sleepy' && yawningBeforeSleep ? 'yawn' : resolved;
  }, [scenario, effectiveInteraction, drowsy, yawningBeforeSleep, celebrating, hoverMood, idleMood, moodOverride]);

  const animate = motionEnabled && !prefersReducedMotion();
  const staticPose = useMemo(() => spiritTargetPose(mood, { scenario }), [mood, scenario]);
  const [pose, setPose] = useState<SpiritPose>(staticPose);

  const springRef = useRef(createSpiritSpringState(staticPose));
  const moodRef = useRef(mood);
  const scenarioRef = useRef(scenario);
  moodRef.current = mood;
  scenarioRef.current = scenario;

  useEffect(() => {
    wakeRef.current();
  }, [mood, scenario, celebrateKey]);

  useEffect(() => {
    if (!animate) {
      wakeRef.current = () => {};
      springRef.current = createSpiritSpringState(staticPose);
      setPose(staticPose);
      return;
    }

    let disposed = false;
    let rafId = 0;
    let wakeTimer = 0;
    let lastTime = performance.now();
    let glanceX = 0;
    let glanceY = 0;
    let nextGlanceAt = lastTime + 2_200 + Math.random() * 2_400;
    let blinkUntil = 0;
    let nextBlinkAt = lastTime + 2_600 + Math.random() * 3_200;

    const scheduleWakeTimer = (now: number) => {
      window.clearTimeout(wakeTimer);
      const nextEventAt = Math.min(nextBlinkAt, nextGlanceAt);
      const delay = Math.max(16, Math.ceil(nextEventAt - now));
      wakeTimer = window.setTimeout(() => {
        wakeTimer = 0;
        wake();
      }, delay);
    };

    const wake = () => {
      if (disposed || rafId || document.hidden) return;
      window.clearTimeout(wakeTimer);
      wakeTimer = 0;
      lastTime = performance.now();
      rafId = window.requestAnimationFrame(tick);
    };
    wakeRef.current = wake;

    const tick = (now: number) => {
      rafId = 0;
      if (disposed || document.hidden) return;
      const dt = (now - lastTime) / 1000;
      lastTime = now;
      const currentMood = moodRef.current;

      if (now >= nextGlanceAt) {
        if (currentMood === 'curious' || currentMood === 'worried' || currentMood === 'pout') {
          const resetCenter = Math.random() < 0.35;
          glanceX = resetCenter ? 0 : (Math.random() * 2 - 1) * 0.85;
          glanceY = resetCenter ? 0 : (Math.random() * 2 - 1) * 0.55;
        } else {
          glanceX = 0;
          glanceY = 0;
        }
        nextGlanceAt = now + (currentMood === 'worried' ? 1_300 : 2_800) + Math.random() * 2_400;
      }

      let blink = 0;
      if (now >= nextBlinkAt) {
        blinkUntil = now + 150;
        const doubleBlink = currentMood !== 'sleepy' && Math.random() < 0.18;
        nextBlinkAt = now + (doubleBlink ? 320 : currentMood === 'sleepy' ? 4_600 : 3_000) + Math.random() * 2_800;
      }
      if (now < blinkUntil) {
        const progress = 1 - (blinkUntil - now) / 150;
        blink = Math.sin(progress * Math.PI);
      }

      const pointer = pointerRef?.current;
      const px = pointer?.x ?? 0;
      const py = pointer?.y ?? 0;
      const target = spiritTargetPose(currentMood, {
        pointerX: px,
        pointerY: py,
        glanceX,
        glanceY,
        blink,
        scenario: scenarioRef.current,
      });

      const stepped = stepSpiritSpring(springRef.current, target, dt, currentMood);
      springRef.current = stepped.state;
      setPose(stepped.pose);

      // 弹簧收敛且当前不在眨眼或指针持续移动时自动休眠，按需在下一次眨眼/张望或交互时唤醒。
      const pointerActive = Math.abs(px) > 0.02 || Math.abs(py) > 0.02;
      if (!stepped.settled || now < blinkUntil || pointerActive) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        scheduleWakeTimer(now);
      }
    };

    const host = layerRef.current?.closest<HTMLElement>('.island-ball-frame');
    const onPointerWake = () => wake();
    const onVisibility = () => {
      if (!document.hidden) wake();
      else {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
        window.clearTimeout(wakeTimer);
        wakeTimer = 0;
      }
    };
    host?.addEventListener('pointermove', onPointerWake, { passive: true });
    host?.addEventListener('pointerenter', onPointerWake, { passive: true });
    host?.addEventListener('pointerleave', onPointerWake, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    wake();
    return () => {
      disposed = true;
      wakeRef.current = () => {};
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(wakeTimer);
      host?.removeEventListener('pointermove', onPointerWake);
      host?.removeEventListener('pointerenter', onPointerWake);
      host?.removeEventListener('pointerleave', onPointerWake);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [animate, pointerRef]);

  const uid = useId().replace(/:/g, '');
  const eyeGradId = `spirit-iris-${uid}`;
  const leftClipId = `spirit-lid-l-${uid}`;
  const rightClipId = `spirit-lid-r-${uid}`;
  const geom = useMemo(() => resolveSpiritShapeGeometry(shape), [shape]);
  const capsule = shape === 'capsule';
  const readoutLayout = resolveSpiritReadoutLayout(shape, readout, urgent, focus);
  const hasReadout = readoutLayout !== 'none';
  const viewWidth = geom.viewWidth;
  const centerX = geom.faceCx;
  const centerY = geom.faceCy;
  const eyeGap = 15.8;
  const leftEyeX = centerX - eyeGap;
  const rightEyeX = centerX + eyeGap;
  const mouthY = centerY + 15.2;

  const gx = pose.gazeX * 5.0;
  const gy = pose.gazeY * 4.0;
  const leftRx = Math.max(3.6, 7.2 * pose.widthL);
  const leftRy = Math.max(1.2, 10.6 * pose.openL);
  const rightRx = Math.max(3.6, 7.2 * pose.widthR);
  const rightRy = Math.max(1.2, 10.6 * pose.openR);
  const mouthKind = spiritMouthForMood(mood);

  return (
    <span
      ref={layerRef}
      className="ball-spirit-layer"
      data-spirit-mood={mood}
      data-shape={shape}
      data-urgent={urgent || undefined}
      data-focus={focus || undefined}
      data-has-readout={hasReadout || undefined}
      data-surface-dark={surfaceDark === undefined ? undefined : surfaceDark ? 'true' : 'false'}
      style={style}
      aria-hidden="true"
    >
      <svg
        className="ball-spirit-svg"
        viewBox={`0 0 ${viewWidth} 100`}
        preserveAspectRatio="xMidYMid meet"
      >
        <defs>
          <linearGradient id={eyeGradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" className="ball-spirit-iris-stop-top" />
            <stop offset="100%" className="ball-spirit-iris-stop-bottom" />
          </linearGradient>
          <clipPath id={leftClipId}>
            <polygon
              points={eyelidClipPoints(leftEyeX + gx, centerY + gy, leftRx, leftRy, pose.lidTopL, pose.lidTiltL, pose.lidBottom, false)}
            />
          </clipPath>
          <clipPath id={rightClipId}>
            <polygon
              points={eyelidClipPoints(rightEyeX + gx, centerY + gy, rightRx, rightRy, pose.lidTopR, pose.lidTiltR, pose.lidBottom, true)}
            />
          </clipPath>
        </defs>
        <g className={motionEnabled ? 'ball-spirit-breath' : undefined}>
          <g
            transform={`translate(${centerX} ${centerY}) rotate(${pose.tilt.toFixed(2)}) scale(${pose.squishX.toFixed(3)} ${pose.squishY.toFixed(3)}) translate(${-centerX} ${-centerY})`}
          >
          {pose.blush > 0.05 && (
            <g className="ball-spirit-blush" opacity={Math.min(0.62, pose.blush * 0.58)}>
              <ellipse cx={leftEyeX - 6.2} cy={centerY + 12.2} rx={5.6} ry={3.0} />
              <ellipse cx={rightEyeX + 6.2} cy={centerY + 12.2} rx={5.6} ry={3.0} />
            </g>
          )}

          <g className="ball-spirit-eyes">
            <SpiritBrow cx={leftEyeX} cy={centerY} brow={pose.browL} lidTilt={pose.lidTiltL} gazeX={pose.gazeX} gazeY={pose.gazeY} mood={mood} isRight={false} />
            <SpiritBrow cx={rightEyeX} cy={centerY} brow={pose.browR} lidTilt={pose.lidTiltR} gazeX={pose.gazeX} gazeY={pose.gazeY} mood={mood} isRight={true} />
            <EyeShape
              cx={leftEyeX}
              cy={centerY}
              open={pose.openL}
              width={pose.widthL}
              gazeX={pose.gazeX}
              gazeY={pose.gazeY}
              lidTop={pose.lidTopL}
              lidTilt={pose.lidTiltL}
              lidBottom={pose.lidBottom}
              mood={mood}
              isRight={false}
              sparkle={pose.sparkle}
              irisFill={`url(#${eyeGradId})`}
              clipId={leftClipId}
            />
            <EyeShape
              cx={rightEyeX}
              cy={centerY}
              open={pose.openR}
              width={pose.widthR}
              gazeX={pose.gazeX}
              gazeY={pose.gazeY}
              lidTop={pose.lidTopR}
              lidTilt={pose.lidTiltR}
              lidBottom={pose.lidBottom}
              mood={mood}
              isRight={true}
              sparkle={pose.sparkle}
              irisFill={`url(#${eyeGradId})`}
              clipId={rightClipId}
            />
            <SpiritMouth cx={centerX} cy={mouthY} kind={mouthKind} gazeX={pose.gazeX} gazeY={pose.gazeY} />
          </g>

          {mood === 'sleepy' && (
            <g className={motionEnabled ? 'ball-spirit-zzz-group' : undefined}>
              <text className="ball-spirit-zzz" x={rightEyeX + 10.5} y={centerY - 11.5} fontSize="10.5">
                z
              </text>
              <text className="ball-spirit-zzz secondary" x={rightEyeX + 16.5} y={centerY - 19} fontSize="8.2">
                Z
              </text>
            </g>
          )}

          {mood === 'yawn' && (
            <circle className="ball-spirit-tear-drop" cx={rightEyeX + 10.5} cy={centerY + 4.2} r={2.2} />
          )}

          {mood === 'teary' && (
            <g className={motionEnabled ? 'ball-spirit-tears-group' : undefined}>
              <path
                className="ball-spirit-tear-drop"
                d={`M ${leftEyeX - 8.2} ${centerY + 7.5} Q ${leftEyeX - 5.6} ${centerY + 12.2} ${leftEyeX - 8.2} ${centerY + 14.5} Q ${leftEyeX - 10.8} ${centerY + 12.2} ${leftEyeX - 8.2} ${centerY + 7.5} Z`}
              />
              <path
                className="ball-spirit-tear-drop"
                d={`M ${rightEyeX + 8.2} ${centerY + 7.5} Q ${rightEyeX + 10.8} ${centerY + 12.2} ${rightEyeX + 8.2} ${centerY + 14.5} Q ${rightEyeX + 5.6} ${centerY + 12.2} ${rightEyeX + 8.2} ${centerY + 7.5} Z`}
              />
            </g>
          )}

          {mood === 'worried' && (
            <path
              className="ball-spirit-sweat"
              d={`M ${rightEyeX + 13.5} ${centerY - 14} Q ${rightEyeX + 16.5} ${centerY - 9} ${rightEyeX + 13.5} ${centerY - 7} Q ${rightEyeX + 10.5} ${centerY - 9} ${rightEyeX + 13.5} ${centerY - 14} Z`}
            />
          )}

          {(mood === 'celebrate' || mood === 'love' || mood === 'proud') && (
            <g className="ball-spirit-sparkles">
              <path d={`M ${leftEyeX - 12} ${centerY - 16} l 1.4 -3.4 l 1.4 3.4 l 3.4 1.4 l -3.4 1.4 l -1.4 3.4 l -1.4 -3.4 l -3.4 -1.4 z`} />
              <path d={`M ${rightEyeX + 12} ${centerY - 15} l 1.2 -2.9 l 1.2 2.9 l 2.9 1.2 l -2.9 1.2 l -1.2 2.9 l -1.2 -2.9 l -2.9 -1.2 z`} />
            </g>
          )}

          {mood === 'idea' && (
            <g className="ball-spirit-idea-glow">
              <path d={`M ${rightEyeX + 12} ${centerY - 19} l 1.7 -4.4 l 1.7 4.4 l 4.4 1.7 l -4.4 1.7 l -1.7 4.4 l -1.7 -4.4 l -4.4 -1.7 z`} />
              <circle cx={rightEyeX + 18.5} cy={centerY - 23} r={1.35} />
            </g>
          )}

          {mood === 'vibing' && (
            <g className={motionEnabled ? 'ball-spirit-notes-group' : undefined}>
              <text className="ball-spirit-music-note" x={rightEyeX + 11} y={centerY - 12} fontSize="11">
                ♪
              </text>
              <text className="ball-spirit-music-note secondary" x={leftEyeX - 16} y={centerY - 15} fontSize="8.8">
                ♫
              </text>
            </g>
          )}

          {mood === 'surprised' && (
            <g className="ball-spirit-alert-glint">
              <path
                d={`M ${rightEyeX + 13.5} ${centerY - 17} L ${rightEyeX + 13.5} ${centerY - 10.5}`}
                stroke="currentColor"
                strokeWidth={2.5}
                strokeLinecap="round"
              />
              <circle cx={rightEyeX + 13.5} cy={centerY - 7.2} r={1.6} />
            </g>
          )}

          {mood === 'thinking' && (
            <g className={motionEnabled ? 'ball-spirit-notes-group' : undefined}>
              <circle className="ball-spirit-think-dot" cx={rightEyeX + 10.5} cy={centerY - 11.5} r={1.6} />
              <circle className="ball-spirit-think-dot" cx={rightEyeX + 14.5} cy={centerY - 15.5} r={2.2} />
              <circle className="ball-spirit-think-dot" cx={rightEyeX + 19.2} cy={centerY - 20.5} r={2.8} />
            </g>
          )}

          {mood === 'cool' && (
            <path
              className="ball-spirit-cool-bridge"
              d={`M ${leftEyeX + 7.5 + gx} ${centerY - 1.6 + gy} Q ${centerX + gx} ${centerY - 3.6 + gy} ${rightEyeX - 7.5 + gx} ${centerY - 1.6 + gy}`}
              fill="none"
              stroke="currentColor"
              strokeWidth={2.3}
              strokeLinecap="round"
            />
          )}

          {mood === 'confused' && (
            <text
              className="ball-spirit-question"
              x={rightEyeX + 12.2}
              y={centerY - 10.5}
              fontSize="13.5"
            >
              ?
            </text>
          )}

          <SpiritFaceAccessoryLayer
            accessory={accessory}
            centerY={centerY}
            leftEyeX={leftEyeX}
            rightEyeX={rightEyeX}
            gazeX={pose.gazeX}
            gazeY={pose.gazeY}
          />
          </g>
          <g className={motionEnabled && (interaction === 'hover' || celebrating || mood === 'love' || mood === 'proud') ? 'ball-spirit-headgear-react' : undefined}>
            <SpiritOuterHeadgearLayer
              accessory={accessory}
              geom={geom}
              gazeX={pose.gazeX}
              gazeY={pose.gazeY}
              tilt={pose.tilt}
            />
          </g>
        </g>
      </svg>

      {capsule && <span className="ball-spirit-capsule-divider" aria-hidden="true" />}

      {hasReadout ? (() => {
        const readoutStr = String(readout ?? '');
        const isOrb = readoutLayout === 'orb';
        const lagStyle = isOrb
          ? ({
              '--orb-lag-x': `${(pose.gazeX * 1.9).toFixed(2)}px`,
              '--orb-lag-y': `${(pose.gazeY * 1.5).toFixed(2)}px`,
            } as CSSProperties)
          : undefined;
        return (
          <span
            className="ball-spirit-readout"
            data-layout={readoutLayout}
            data-kind={urgent ? 'urgent' : focus ? 'focus' : 'count'}
            data-urgent={urgent || undefined}
            data-focus={focus || undefined}
            data-animate={motionEnabled || undefined}
            style={lagStyle}
          >
            {readoutStr}
          </span>
        );
      })() : capsule ? (
        <span className="ball-spirit-capsule-idle" data-animate={motionEnabled || undefined} aria-hidden="true">
          <i />
        </span>
      ) : null}
    </span>
  );
}
