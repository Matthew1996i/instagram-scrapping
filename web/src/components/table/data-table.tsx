'use client';
import { useEffect, useState, type ReactNode } from 'react';
import { ConfigProvider, Pagination, Table, type TableProps } from 'antd';
import ptBR from 'antd/locale/pt_BR';
import { DataTableRow } from './data-table-row';
import './data-table.css';
export type DataTableProps<T extends object> = {
  rows: T[]; columns: TableProps<T>['columns']; rowKey: string; emptyText: ReactNode;
  scrollWidth?: number; resetKey?: string; rowLabel?: string; onRow?: TableProps<T>['onRow'];
};
const components = { body: { row: DataTableRow } };
export function DataTable<T extends object>({ rows, columns, rowKey, emptyText, scrollWidth = 900, resetKey, rowLabel = 'registros', onRow }: DataTableProps<T>) {
  const [page, setPage] = useState(1), [pageSize, setPageSize] = useState(10);
  useEffect(() => { setPage(1); }, [resetKey]);
  const currentPage = Math.min(page, Math.max(1, Math.ceil(rows.length / pageSize)));
  return <ConfigProvider locale={ptBR} theme={{ token: { colorBorder: '#e2e4e7', borderRadius: 7,
    fontSize: 11, colorText: '#181e27', colorTextSecondary: '#6b7077' }, components: {
    Table: { headerBg: '#f8f9f9', headerColor: '#5f6670', rowHoverBg: '#f5f6f7', cellPaddingBlockSM: 6, cellPaddingInlineSM: 12 },
    Button: { contentFontSize: 11, contentFontSizeSM: 11 },
  } }}><div className="profiles-table data-table">
    <Table<T> rowKey={rowKey} size="small" tableLayout="fixed" columns={columns} dataSource={rows.slice((currentPage - 1) * pageSize, currentPage * pageSize)} components={components} onRow={onRow} scroll={{ x: scrollWidth, y: '100%' }}
      locale={{ emptyText }} pagination={false} />
    {rows.length > 0 && <footer className="data-table-footer" aria-label="Paginação da tabela"><Pagination size="small" total={rows.length} current={currentPage} pageSize={pageSize}
      showSizeChanger pageSizeOptions={[5, 10, 20, 50]} showTotal={(total, range) => `${range[0]}–${range[1]} de ${total} ${rowLabel}`}
      onChange={(next, size) => { setPage(size === pageSize ? next : 1); setPageSize(size); }} /></footer>}
  </div></ConfigProvider>;
}
