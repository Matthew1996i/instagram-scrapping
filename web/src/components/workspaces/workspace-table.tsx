'use client';
import { DataTable, type DataTableProps } from '@/components/table/data-table';
export function WorkspaceTable<T extends object>(props: DataTableProps<T>) {
  return <DataTable {...props} />;
}
