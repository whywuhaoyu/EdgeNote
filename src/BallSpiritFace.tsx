import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { BallScenario } from './ball-design';
import type { FloatingIslandShape } from './types';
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
import './ball-spirit.css';

export interface BallSpiritFaceProps {
  shape: FloatingIslandShape;
  scenario: BallScenario;
  interaction?: SpiritInteraction;
  celebrateKey?: number;
  motionEnabled: boolean;
  pointerRef?: { current: { x: number; y: number } };
  readout?: string;
  urgent?: boolean;
  focus?: boolean;
}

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

  if (mood === 'happy' || mood === 'celebrate') {
    const arcY = y + 2.2;
    const span = rx * 1.16;
    const lift = Math.max(5.5, ry * 0.72);
    return (
      <g className="ball-spirit-eye" data-eye-kind="arc">
        <path
          d={`M ${x - span} ${arcY} Q ${x} ${arcY - lift} ${x + span} ${arcY}`}
          fill="none"
          stroke="currentColor"
          strokeWidth={4.5}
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
  const starScale = mood === 'star' ? Math.max(0.75, sparkle) : 0;
  const heartScale = mood === 'love' ? Math.max(0.78, sparkle) : 0;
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
          </>
        )
      )}
    </g>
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

export default function BallSpiritFace({
  shape,
  scenario,
  interaction,
  celebrateKey = 0,
  motionEnabled,
  pointerRef,
  readout,
  urgent,
  focus,
}: BallSpiritFaceProps) {
  const [hoverMood, setHoverMood] = useState<SpiritHoverMood>('happy');
  const [idleMood, setIdleMood] = useState<SpiritMood | undefined>(undefined);
  const [drowsy, setDrowsy] = useState(false);
  const [celebrating, setCelebrating] = useState(false);
  const [dizzyAfterDrag, setDizzyAfterDrag] = useState(false);
  const prevHoverRef = useRef(false);
  const prevCelebrateRef = useRef(celebrateKey);
  const lastIdleMoodRef = useRef<SpiritMood | undefined>(undefined);
  const dizzyTimerRef = useRef<number>();
  const celebrateTimerRef = useRef<number>();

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
    setCelebrating(true);
    window.clearTimeout(celebrateTimerRef.current);
    celebrateTimerRef.current = window.setTimeout(() => {
      celebrateTimerRef.current = undefined;
      setCelebrating(false);
    }, SPIRIT_CELEBRATE_MS);
  }, [celebrateKey]);

  useEffect(() => () => {
    window.clearTimeout(dizzyTimerRef.current);
    window.clearTimeout(celebrateTimerRef.current);
  }, []);

  const drowsyEligible = isSpiritDrowsyEligible(scenario, interaction);
  useEffect(() => {
    setDrowsy(false);
    if (!drowsyEligible || !motionEnabled) return;
    const timer = window.setTimeout(() => setDrowsy(true), SPIRIT_DROWSY_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [drowsyEligible, motionEnabled, celebrateKey]);

  // 日常静置时偶发短暂微表情（开心/眨眼/小倔强/傲娇/害羞），让纸灵自然鲜活但不喧宾夺主。
  const idleMicroEligible = scenario === 'idle' && !interaction && !drowsy && !celebrating && motionEnabled && !prefersReducedMotion();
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

  const effectiveInteraction = interaction ?? (dizzyAfterDrag ? 'settled' : undefined);
  const mood = useMemo(
    () => resolveSpiritMood({ scenario, interaction: effectiveInteraction, drowsy, celebrating, hoverMood, idleMood }),
    [scenario, effectiveInteraction, drowsy, celebrating, hoverMood, idleMood],
  );

  const animate = motionEnabled && !prefersReducedMotion();
  const staticPose = useMemo(() => spiritTargetPose(mood, { scenario }), [mood, scenario]);
  const [pose, setPose] = useState<SpiritPose>(staticPose);

  const springRef = useRef(createSpiritSpringState(staticPose));
  const moodRef = useRef(mood);
  const scenarioRef = useRef(scenario);
  moodRef.current = mood;
  scenarioRef.current = scenario;

  useEffect(() => {
    if (!animate) {
      springRef.current = createSpiritSpringState(staticPose);
      setPose(staticPose);
      return;
    }

    let rafId = 0;
    let lastTime = performance.now();
    let glanceX = 0;
    let glanceY = 0;
    let nextGlanceAt = lastTime + 2_200 + Math.random() * 2_400;
    let blinkUntil = 0;
    let nextBlinkAt = lastTime + 2_600 + Math.random() * 3_200;

    const tick = (now: number) => {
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
      const target = spiritTargetPose(currentMood, {
        pointerX: pointer?.x ?? 0,
        pointerY: pointer?.y ?? 0,
        glanceX,
        glanceY,
        blink,
        scenario: scenarioRef.current,
      });

      const stepped = stepSpiritSpring(springRef.current, target, dt, currentMood);
      springRef.current = stepped.state;
      setPose(stepped.pose);
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [animate, pointerRef]);

  const uid = useId().replace(/:/g, '');
  const eyeGradId = `spirit-iris-${uid}`;
  const leftClipId = `spirit-lid-l-${uid}`;
  const rightClipId = `spirit-lid-r-${uid}`;
  const capsule = shape === 'capsule';
  const hasReadout = Boolean(readout);
  const viewWidth = capsule ? 200 : 100;
  const centerX = capsule ? (hasReadout ? 58 : 100) : 50;
  const centerY = capsule ? 47 : hasReadout ? 40 : 46;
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
      className="ball-spirit-layer"
      data-spirit-mood={mood}
      data-shape={shape}
      data-urgent={urgent || undefined}
      data-focus={focus || undefined}
      data-has-readout={hasReadout || undefined}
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
            <text className="ball-spirit-zzz" x={rightEyeX + 11} y={centerY - 12} fontSize="11">
              z
            </text>
          )}

          {mood === 'worried' && (
            <path
              className="ball-spirit-sweat"
              d={`M ${rightEyeX + 13.5} ${centerY - 14} Q ${rightEyeX + 16.5} ${centerY - 9} ${rightEyeX + 13.5} ${centerY - 7} Q ${rightEyeX + 10.5} ${centerY - 9} ${rightEyeX + 13.5} ${centerY - 14} Z`}
            />
          )}

          {(mood === 'celebrate' || mood === 'love') && (
            <g className="ball-spirit-sparkles">
              <path d={`M ${leftEyeX - 12} ${centerY - 16} l 1.4 -3.4 l 1.4 3.4 l 3.4 1.4 l -3.4 1.4 l -1.4 3.4 l -1.4 -3.4 l -3.4 -1.4 z`} />
              <path d={`M ${rightEyeX + 12} ${centerY - 15} l 1.2 -2.9 l 1.2 2.9 l 2.9 1.2 l -2.9 1.2 l -1.2 2.9 l -1.2 -2.9 l -2.9 -1.2 z`} />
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
        </g>
      </svg>

      {hasReadout && (
        <span className="ball-spirit-readout" data-urgent={urgent || undefined} data-focus={focus || undefined}>
          {readout}
        </span>
      )}
    </span>
  );
}
