'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition, type FormEvent } from 'react';
import { register } from '@/app/actions';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export function AddProfileForm() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState('');

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setError('');
    startTransition(async () => {
      try { await register(data); form.reset(); router.refresh(); }
      catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível adicionar o perfil.'); }
    });
  }

  return <form onSubmit={submit} className="flex flex-col gap-3 px-5 pt-4 sm:flex-row sm:items-end">
    <label className="flex min-w-0 flex-1 flex-col gap-2 text-xs font-medium text-[#a4aabb]">
      Usuário do Instagram
      <Input name="username" placeholder="@usuario" required maxLength={31}
        className="h-10 rounded-[5px] border-[#44485a] bg-[#141722] px-3 text-[#f5f6fa] placeholder:text-[#777d8f]" />
    </label>
    <Button type="submit" disabled={pending} className="h-10 rounded-[5px] bg-[#a892ff] px-5 text-[#111321] hover:bg-[#bcabff]">
      {pending ? 'Adicionando…' : 'Adicionar'}
    </Button>
    {error && <p className="m-0 text-xs text-[#ff9e9e] sm:basis-full" role="alert">{error}</p>}
  </form>;
}
