'use client';
import { forwardRef } from 'react';
import { Button, Tooltip, type ButtonProps } from 'antd';
export const TableAction = forwardRef<HTMLButtonElement, ButtonProps & { label: string; hint?: string; tooltipEnabled?: boolean }>(
  ({ label, hint, className, tooltipEnabled = true, ...props }, ref) => <Tooltip title={hint || label} open={tooltipEnabled ? undefined : false} trigger={['hover', 'focus']}><Button {...props} ref={ref} size="small" type="text" className={['table-action', className].filter(Boolean).join(' ')} aria-label={props['aria-label'] || label} /></Tooltip>,
);
TableAction.displayName = 'TableAction';
