'use client';
import { forwardRef, type ComponentPropsWithoutRef } from 'react';
export const DataTableRow = forwardRef<HTMLTableRowElement, ComponentPropsWithoutRef<'tr'>>(function DataTableRow({ className = '', ...props }, ref) {
  return <tr {...props} ref={ref} className={`data-table-row ${className}`} />;
});
