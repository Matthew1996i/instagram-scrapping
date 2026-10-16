'use client';
import { Button, Empty } from 'antd';
import { FolderPlus, SearchX } from 'lucide-react';
export function TableEmptyState({ title, description, filtered = false, actionLabel, onAction, actionDisabled = false, showFallback = true }: {
  title: string; description: string; filtered?: boolean; actionLabel?: string; onAction?: () => void;
  actionDisabled?: boolean; showFallback?: boolean;
}) {
  const Icon = filtered ? SearchX : FolderPlus;
  return <div className="table-empty-state"><Empty image={<span className="table-empty-illustration"><Icon size={30} strokeWidth={1.3} /></span>} styles={{ image: { height: 64 } }} description={<><h3>{title}</h3><p>{description}</p></>}>
    {onAction && actionLabel ? <Button disabled={actionDisabled} type={filtered ? 'default' : 'primary'} onClick={onAction}>{actionLabel}</Button> : showFallback ? <Button href="/">Voltar aos perfis</Button> : null}
  </Empty></div>;
}
