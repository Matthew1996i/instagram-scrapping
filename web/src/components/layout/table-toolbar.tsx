'use client';
import { Input, Select } from 'antd';
import { Search, SlidersHorizontal } from 'lucide-react';
export function TableToolbar({ search, onSearch, placeholder, filter, onFilter, options, filterLabel, action }: {
  search: string; onSearch: (value: string) => void; placeholder: string;
  filter: string; onFilter: (value: string) => void; options: { value: string; label: string }[];
  filterLabel: string; action?: React.ReactNode;
}) {
  return <div className="table-toolbar" role="search" aria-label={placeholder}>
    <Input className="table-toolbar-search" allowClear value={search} onChange={event => onSearch(event.target.value)}
      prefix={<Search size={16} strokeWidth={1.7} />} placeholder={placeholder} aria-label={placeholder} />
    <Select className="table-toolbar-filter" value={filter} onChange={onFilter} options={options}
      aria-label={filterLabel} prefix={<SlidersHorizontal size={15} strokeWidth={1.7} />} />
    {action && <div className="table-toolbar-action">{action}</div>}
  </div>;
}
