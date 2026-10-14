'use client';
import { Drawer, type DrawerProps } from 'antd';
import './app-drawer.css';
export const AppDrawer = ({ footer, rootClassName, ...props }: DrawerProps) => <Drawer {...props}
  rootClassName={['app-drawer', rootClassName].filter(Boolean).join(' ')} closable={{ placement: 'end' }}
  footer={footer ? <div className="app-drawer-actions">{footer}</div> : undefined} />;
