import { NextResponse } from 'next/server';
import { getAnalysis, getJob, requestAnalysis } from '@/services/profiles/profiles.service';

type Context = { params: Promise<{ username: string }> };
const validUsername = (username: string) => /^[a-z0-9._]{1,30}$/.test(username);

export const POST = async (_request: Request, { params }: Context) => {
  const { username } = await params;
  if (!validUsername(username)) return NextResponse.json({ error: 'Perfil inválido' }, { status: 400 });
  try { return NextResponse.json(await requestAnalysis(username), { status: 202 }); }
  catch { return NextResponse.json({ error: 'Não foi possível iniciar a análise.' }, { status: 503 }); }
};

export const GET = async (request: Request, { params }: Context) => {
  const { username } = await params;
  if (!validUsername(username)) return NextResponse.json({ error: 'Perfil inválido' }, { status: 400 });
  const jobId = new URL(request.url).searchParams.get('job');
  if (jobId && !/^[0-9a-f-]{36}$/i.test(jobId))
    return NextResponse.json({ error: 'Job inválido' }, { status: 400 });
  try {
    const [analysis, job] = await Promise.all([getAnalysis(username), jobId ? getJob(jobId) : Promise.resolve(null)]);
    return NextResponse.json({ analysis, state: job?.state ?? null });
  } catch { return NextResponse.json({ error: 'Análise indisponível.' }, { status: 503 }); }
};
