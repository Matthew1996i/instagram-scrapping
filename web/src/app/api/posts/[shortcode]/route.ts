import { NextResponse } from 'next/server';
import { getPost } from '@/services/profiles/profiles.service';

export async function GET(_request: Request, { params }: { params: Promise<{ shortcode: string }> }) {
  const { shortcode } = await params;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(shortcode)) return NextResponse.json({ error: 'Código inválido' }, { status: 400 });
  try { return NextResponse.json(await getPost(shortcode)); }
  catch { return NextResponse.json({ error: 'Publicação indisponível' }, { status: 404 }); }
}
