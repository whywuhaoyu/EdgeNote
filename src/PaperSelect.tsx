import type { ComponentPropsWithoutRef } from 'react';

export default function PaperSelect({ containerClassName, ...props }: ComponentPropsWithoutRef<'select'> & {
  containerClassName?: string;
}) {
  return <span className={containerClassName ? `paper-select ${containerClassName}` : 'paper-select'}>
    <i className="paper-select-indicator" aria-hidden="true" />
    <select {...props} />
  </span>;
}
