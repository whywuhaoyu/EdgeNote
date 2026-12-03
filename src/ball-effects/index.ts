import type { BallDesign, BallEffect } from '../ball-design';
import fallingPetals from './falling-petals.json';
import opticalPrism from './optical-prism.json';
import phosphorScope from './phosphor-scope.json';
import einkMatrix from './eink-matrix.json';
import paperCrane from './paper-crane.json';
import lanternFirefly from './lantern-firefly.json';
import celadonKoi from './celadon-koi.json';
import ginkgoBreeze from './ginkgo-breeze.json';

export const ballEffectCatalog: readonly BallEffect[] = [
  { id: 'falling-petals', design: fallingPetals as BallDesign },
  { id: 'optical-prism', design: opticalPrism as BallDesign },
  { id: 'phosphor-scope', design: phosphorScope as BallDesign },
  { id: 'eink-matrix', design: einkMatrix as BallDesign },
  { id: 'paper-crane', design: paperCrane as BallDesign },
  { id: 'lantern-firefly', design: lanternFirefly as BallDesign },
  { id: 'celadon-koi', design: celadonKoi as BallDesign },
  { id: 'ginkgo-breeze', design: ginkgoBreeze as BallDesign },
];
