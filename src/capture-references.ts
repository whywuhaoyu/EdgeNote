import type { CaptureReference } from './types';

export function captureReferenceLabels(references: readonly CaptureReference[]) {
  const labels = references.map(reference => {
    if (reference.kind === 'file') {
      const parts = reference.target.split(/[\\/]/u).filter(Boolean);
      return { name: parts.at(-1) ?? reference.target, detail: parts.at(-2) ?? '' };
    }
    try {
      const url = new URL(reference.target);
      const suffix = url.pathname + url.search + url.hash;
      let detail = suffix;
      try { detail = decodeURI(suffix); } catch { /* 保留网页地址中的原始编码。 */ }
      return { name: url.host, detail };
    } catch {
      return { name: reference.target, detail: '' };
    }
  });

  return labels.map(({ name, detail }, index) => {
    const related = labels.filter((label, at) => at !== index && references[at].kind === references[index].kind && label.name === name);
    if (!related.length) return { name, detail: '' };
    return { name, detail: related.some(label => label.detail === detail) ? references[index].target : detail };
  });
}
