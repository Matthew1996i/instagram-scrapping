'use client';

import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

type HeaderFiltersContext = { target: HTMLDivElement | null; setTarget: (target: HTMLDivElement | null) => void; headingTarget: HTMLDivElement | null; setHeadingTarget: (target: HTMLDivElement | null) => void };
const Context = createContext<HeaderFiltersContext | null>(null);

export const PageHeaderFiltersProvider = ({ children }: { children: ReactNode }) => {
  const [target, setTarget] = useState<HTMLDivElement | null>(null);
  const [headingTarget, setHeadingTarget] = useState<HTMLDivElement | null>(null);
  const value = useMemo(() => ({ target, setTarget, headingTarget, setHeadingTarget }), [target, headingTarget]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
};

export const PageHeaderFiltersSlot = () => {
  const context = useContext(Context);
  return <div ref={context?.setTarget} className="page-header-filters" role="group" aria-label="Filtros da página" />;
};

/** Keeps filter state in its dashboard while rendering controls in the shared header. */
export const PageHeaderFilters = ({ children }: { children: ReactNode }) => {
  const context = useContext(Context);
  if (!context) return children;
  return context.target ? createPortal(children, context.target) : null;
};

export const PageHeaderHeadingSlot = () => {
  const context = useContext(Context);
  return <div ref={context?.setHeadingTarget} className="page-header-heading" />;
};

export const PageHeaderHeading = ({ children }: { children: ReactNode }) => {
  const context = useContext(Context);
  return context?.headingTarget ? createPortal(children, context.headingTarget) : null;
};
