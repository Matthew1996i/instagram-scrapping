'use client';
import { Button, Empty } from 'antd';
import { FolderPlus, SearchX } from 'lucide-react';
export function TableEmptyState({ title, description, filtered = false, actionLabel, onAction }: {
  title: string; description: string; filtered?: boolean; actionLabel?: string; onAction?: () => void;
}) {
  const Icon = filtered ? SearchX : FolderPlus;
  return <div className="table-empty-state"><Empty image={<span className="table-empty-illustration"><Icon size={30} strokeWidth={1.3} /></span>} styles={{ image: { height: 64 } }} description={<><h3>{title}</h3><p>{description}</p></>}>
    {onAction && actionLabel ? <Button type={filtered ? 'default' : 'primary'} onClick={onAction}>{actionLabel}</Button> : <Button href="/">Voltar aos perfis</Button>}
  </Empty></div>;
}
