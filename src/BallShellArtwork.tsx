import { useId, useRef } from 'react';
import BallReadoutMask from './BallReadoutMask';

// Playback retains the previous drawing while reversing a held hover scene.
export default function BallShellArtwork({ paintId }: { paintId?: string }) {
  const svg = useRef<SVGSVGElement>(null);
  const id = 'shell-mask-' + useId().replace(/:/g, '');
  return <svg ref={svg} className="ball-shell-artwork" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
    <defs><BallReadoutMask id={id} svg={svg} feather /></defs>
    <g id={paintId} data-shell-paint="" mask={`url(#${id})`} />
  </svg>;
}
