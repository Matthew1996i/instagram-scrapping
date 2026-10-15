'use client';
import type { ReactNode } from 'react';
import { Tooltip, type TooltipProps } from 'antd';
import { Info } from 'lucide-react';
import './info-tooltip.css';

export const InfoTooltip = ({ description, label = 'Mais informações', size = 12, placement = 'top' }: { description: ReactNode; label?: string; size?: number; placement?: TooltipProps['placement'] }) =>
  <Tooltip title={description} placement={placement} trigger={['hover', 'focus', 'click']}>
    <button className="info-tooltip-trigger" type="button" aria-label={label}>
      <Info size={size} aria-hidden="true" />
    </button>
  </Tooltip>;
