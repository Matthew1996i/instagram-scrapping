'use client';
import { useState } from 'react';
import { Button, Input, Select } from 'antd';
import { Search, Funnel } from 'lucide-react';
import { AppDrawer } from '@/components/drawer/app-drawer';
import './table-toolbar.css';
export function TableToolbar({ search, onSearch, placeholder, filter, onFilter, options, filterLabel, action }: {
  search: string; onSearch: (value: string) => void; placeholder: string;
  filter: string; onFilter: (value: string) => void; options: { value: string; label: string }[];
  filterLabel: string; action?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false), [draft, setDraft] = useState(filter);
  const count = filter === 'all' ? 0 : 1;
  return <><div className="table-toolbar" role="search" aria-label={placeholder}>
    <Input className="table-toolbar-search" allowClear value={search} onChange={event => onSearch(event.target.value)}
      prefix={<Search size={16} strokeWidth={1.7} />} placeholder={placeholder} aria-label={placeholder} />
    <Button className={`table-toolbar-filter-button${count ? ' is-filtered' : ''}`} icon={<Funnel size={15} strokeWidth={1.7} />}
      aria-label={`Filtros: ${count} ${count === 1 ? 'ativo' : 'ativos'}`} aria-haspopup="dialog" aria-expanded={open}
      onClick={() => { setDraft(filter); setOpen(true); }}>Filtros{count > 0 && <span className="table-toolbar-filter-count" aria-hidden="true">{count}</span>}</Button>
    {action && <div className="table-toolbar-action">{action}</div>}
  </div><AppDrawer open={open} onClose={() => setOpen(false)} title="Filtros" size={480}
    footer={<><Button onClick={() => { setDraft('all'); onFilter('all'); setOpen(false); }}>Limpar</Button><Button type="primary" onClick={() => { onFilter(draft); setOpen(false); }}>Aplicar filtros</Button></>}>
    <div className="workspace-editor"><label>{filterLabel}<Select value={draft} onChange={setDraft} options={options} aria-label={filterLabel} /></label></div>
  </AppDrawer></>;
}
