'use client';

import { useRef, useState } from 'react';

export function VideoPlayer({ src, poster, externalUrl }: { src: string; poster?: string | null; externalUrl: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  return <div className="videoPlayer"><video ref={video} src={src} poster={poster || undefined} controls playsInline preload="metadata"
    onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onError={() => setFailed(true)} />
    {!playing && !failed && <button type="button" className="videoPlay" aria-label="Reproduzir vídeo"
      onClick={() => void video.current?.play().catch(() => setFailed(true))}>▶</button>}
    {failed && <a className="videoFailed" href={externalUrl} target="_blank" rel="noreferrer">Vídeo indisponível aqui · Abrir no Instagram ↗</a>}</div>;
}
