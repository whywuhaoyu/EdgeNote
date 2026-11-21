import type { ReactNode } from 'react';
import './empty-state.css';

export default function EmptyState({ className, icon, title, hint, children }: {
  className?: string;
  icon: ReactNode;
  title: string;
  hint: string;
  children?: ReactNode;
}) {
  return <div className={className ? `empty-state ${className}` : 'empty-state'}>
    <span className="empty-state-icon" aria-hidden="true">{icon}</span>
    <h2>{title}</h2>
    <p>{hint}</p>
    {children && <div className="empty-state-actions">{children}</div>}
  </div>;
}
