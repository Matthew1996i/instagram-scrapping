-- Apenas hashtags cadastradas e ativas.
SELECT id,hashtag,url,interval_seconds,last_scanned_at,last_search_status,last_search_error
FROM public.monitored_hashtags WHERE enabled ORDER BY hashtag;

-- Postagens vinculadas a qualquer hashtag monitorada ativa, sem repetir postagens.
-- Para selecionar só #blefaroplastia, adicione no EXISTS: AND t.normalized_term='#blefaroplastia'.
SELECT p.shortcode,p.url AS link_postagem,m.caption AS postagem,m.metrics,
  a.username AS autor,a.url AS link_perfil_autor,p.geographic_status,p.country_code
FROM public.captured_posts p
LEFT JOIN public.media m USING(shortcode)
LEFT JOIN public.accounts a ON a.id=m.owner_id
WHERE p.geographic_status<>'excluded' AND EXISTS (
  SELECT 1 FROM public.monitored_terms t WHERE t.enabled AND t.search_type='hashtag' AND (
    EXISTS(SELECT 1 FROM public.term_posts tp WHERE tp.term_id=t.id AND tp.shortcode=p.shortcode)
    OR EXISTS(SELECT 1 FROM public.post_sources s WHERE s.term_id=t.id AND s.shortcode=p.shortcode)
  )
) ORDER BY p.last_seen DESC,p.shortcode;

-- Comentários dessas postagens; um comentário aparece uma vez mesmo se vários monitores coincidirem.
SELECT c.id,c.text AS comentario,c.username AS autor,c.profile_url AS link_perfil_autor,
  c.url AS link_comentario,p.url AS link_postagem,m.caption AS postagem,
  c.created_at AS publicado_em,c.like_count AS curtidas,c.parent_id AS resposta_a
FROM public.comments c JOIN public.captured_posts p USING(shortcode)
LEFT JOIN public.media m USING(shortcode)
WHERE NOT c.is_placeholder AND p.geographic_status<>'excluded' AND EXISTS (
  SELECT 1 FROM public.monitored_terms t WHERE t.enabled AND t.search_type='hashtag' AND (
    EXISTS(SELECT 1 FROM public.term_posts tp WHERE tp.term_id=t.id AND tp.shortcode=p.shortcode)
    OR EXISTS(SELECT 1 FROM public.post_sources s WHERE s.term_id=t.id AND s.shortcode=p.shortcode)
  )
) ORDER BY c.created_at DESC NULLS LAST,c.id;
