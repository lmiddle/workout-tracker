import type { ReactNode } from 'react';

interface Props {
  title: string;
  /** Hash path for the back button; omit for no back button. */
  back?: string;
  actions?: ReactNode;
  /** Room for two header buttons on the right. */
  wide?: boolean;
}

export default function Header({ title, back, actions, wide }: Props) {
  return (
    <header className={`header ${wide ? 'header-wide' : ''}`}>
      {back !== undefined ? (
        <a className="header-back" href={`#${back}`} aria-label="Back">
          ‹
        </a>
      ) : (
        <span className="header-spacer" />
      )}
      <h1 className="header-title">{title}</h1>
      <div className="header-actions">{actions}</div>
    </header>
  );
}
