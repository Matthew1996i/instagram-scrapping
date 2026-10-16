'use client';
import { useState, type ReactNode } from 'react';
import { Popconfirm } from 'antd';
import { TableAction } from './table-action';
import './confirm-table-action.css';

type Props = {
  label: string; title: string; description?: string; icon: ReactNode;
  confirmText?: string; danger?: boolean; disabled?: boolean; onConfirm: () => Promise<unknown> | void;
};
export const ConfirmTableAction = ({ label, title, description, icon, confirmText = label, danger = true, disabled = false, onConfirm }: Props) => {
  const [open, setOpen] = useState(false);
  return <Popconfirm open={open} onOpenChange={setOpen} placement="bottomRight"
    title={title} description={description} okText={confirmText} cancelText="Cancelar"
    okButtonProps={{ danger }} onConfirm={onConfirm} classNames={{ root: 'table-action-confirmation' }}>
    <TableAction disabled={disabled} label={label} icon={icon} danger={danger} tooltipEnabled={!open} />
  </Popconfirm>;
};
