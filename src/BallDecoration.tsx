import type { CSSProperties } from 'react';
import type { FloatingBallAppearance } from './types';
import './ball-decoration.css';

export const defaultBallAppearance: FloatingBallAppearance = { motion: 'none', ornament: 'plain', intensity: 45 };

export default function BallDecoration({ appearance, animate }: {
  appearance?: FloatingBallAppearance;
  animate: boolean;
}) {
  if (!appearance || (appearance.motion === 'none' && appearance.ornament === 'plain')) return null;
  const { accent, intensity, motion, ornament } = appearance;
  const style = {
    '--ball-ornament-accent': accent,
    '--ball-ornament-strength': intensity / 100,
  } as CSSProperties;
  return <span className="ball-decoration" data-motion={motion} data-ornament={ornament}
    data-animate={animate && motion !== 'none' || undefined} style={style} aria-hidden="true" />;
}
