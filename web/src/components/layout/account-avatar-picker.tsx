'use client';
import { useState } from 'react';
import { Avatar, Popover } from 'antd';
import './account-avatar-picker.css';

const avatars = [['lynx', 'Lince'], ['owl', 'Coruja'], ['fox', 'Raposa'], ['robot', 'Robô'], ['astronaut', 'Astronauta']] as const;
export const AccountAvatarPicker = ({ value, initials, disabled, onChange }: { value: string; initials?: string; disabled: boolean; onChange: (value: string) => void }) => {
  const [expanded, setExpanded] = useState(false);
  const options = <div className="account-avatar-options" role="group" aria-label="Avatares disponíveis">{avatars.map(([id, label]) => {
      const source = `/avatars/${id}.webp`;
      return <button key={id} type="button" aria-label={label} aria-pressed={value === source} disabled={disabled} onClick={() => { onChange(source); setExpanded(false); }}>
        <Avatar size={48} src={source} /><span>{label}</span>
      </button>;
    })}</div>;
  return <Popover title="Escolha seu avatar" content={options} trigger="click" placement="bottomLeft" open={!disabled && expanded} onOpenChange={setExpanded}>
    <button className="account-avatar-trigger" type="button" disabled={disabled} aria-label="Escolher avatar" aria-haspopup="dialog" aria-expanded={expanded} onKeyDown={event => { if (event.key === 'Escape') setExpanded(false); }}>
      <Avatar size={48} src={value || undefined}>{initials}</Avatar>
    </button>
  </Popover>;
};
