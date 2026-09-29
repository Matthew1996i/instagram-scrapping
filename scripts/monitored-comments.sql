-- Connection: Instagram API (Docker), database instagram, schema public.
SELECT comentario.id, comentario.text AS comentario, comentario.username AS autor,
  comentario.profile_url AS link_perfil_autor, comentario.url AS link_comentario,
  postagem.shortcode AS id_postagem,
  COALESCE(midia.caption,midia.description,midia.title) AS texto_postagem,
  postagem.url AS link_postagem,comentario.created_at AS publicado_em,
  comentario.like_count AS curtidas_comentario,comentario.parent_id AS resposta_a,
  postagem.country_code AS pais,postagem.geographic_status AS status_geografico
FROM public.comments comentario JOIN public.captured_posts postagem USING(shortcode)
LEFT JOIN public.media midia USING(shortcode)
WHERE NOT comentario.is_placeholder AND postagem.geographic_status<>'excluded'
  AND EXISTS(SELECT 1 FROM public.post_sources origem
    JOIN public.monitored_accounts monitor ON monitor.id=origem.monitor_account_id
    WHERE origem.shortcode=comentario.shortcode AND monitor.username='ipr.blefaroplastia')
ORDER BY comentario.created_at DESC NULLS LAST,comentario.id;
