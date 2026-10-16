'use client';
import { useState, type ReactNode } from 'react';
import { Button, Modal, Tooltip } from 'antd';
import { Fullscreen, Minimize } from 'lucide-react';
import './expandable-card.css';
export function ExpandableCard({ title, children, className = '', info, expandable = true, modalTitle }: {
  title: string; children: ReactNode; className?: string; info?: ReactNode; expandable?: boolean; modalTitle?: ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const content = <>{info}<div className="expandable-card-content">{children}</div></>;
  return <>
    <section className={`card expandable-card ${className}`} aria-label={title}>
      {expandable && <Tooltip title="Tela cheia"><Button className="expand-card-button" type="text" size="small" aria-label={`Expandir ${title}`} aria-haspopup="dialog" onClick={() => setExpanded(true)} icon={<Fullscreen size={16} strokeWidth={1.7} />} /></Tooltip>}
      {!expanded && content}
    </section>
    <Modal open={expanded} onCancel={() => setExpanded(false)} footer={null} title={modalTitle || title} width="calc(100vw - 16px)"
      className={`expanded-chart-modal dashboard-density ${className}`} wrapClassName="expanded-chart-wrap" style={{ top: 8, paddingBottom: 0, maxWidth: 'none' }}
      styles={{ container: { height: 'calc(100dvh - 16px)', display: 'flex', flexDirection: 'column', padding: '16px 20px', borderRadius: 10, border: '1px solid var(--border)', boxShadow: 'none' }, body: { minHeight: 0, flex: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column' } }}
      closeIcon={<Minimize size={16} aria-label="Sair da tela cheia" />} destroyOnHidden>
      {expanded && content}
    </Modal>
  </>;
}
