import { useId, useRef } from 'react';
import BallReadoutMask from './BallReadoutMask';

// Playback retains the previous drawing while reversing a held hover scene.
export default function BallShellArtwork({ paintId, maskId }: { paintId?: string; maskId?: string }) {
  const svg = useRef<SVGSVGElement>(null);
  const generatedId = 'shell-mask-' + useId().replace(/:/g, '');
  const id = maskId ?? generatedId;
  return <svg ref={svg} className="ball-shell-artwork" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
    <defs><BallReadoutMask id={id} svg={svg} feather /></defs>
    <g id={paintId} data-shell-paint="" mask={`url(#${id})`} />
  </svg>;
}
