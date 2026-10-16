'use client';
import type { ReactNode } from 'react';
import { Tooltip } from 'antd';
import { Info } from 'lucide-react';
export function DemographicInfo({ label, children }: { label: string; children: ReactNode }) {
  return <Tooltip title={children} styles={{ root: { maxWidth: 260 }, container: { fontSize: 11, lineHeight: '16px', padding: '6px 8px' } }}><button type="button" className="demographic-info" aria-label={label}><Info size={14} aria-hidden="true" /></button></Tooltip>;
}
