const failures: Record<string, string> = {
  page_permissions_required: 'Faltam permissões de Páginas ou Instagram na autorização. Revise o acesso concedido ao StellaVia no Facebook.',
  page_instagram_unavailable: 'A Meta retornou Páginas, mas não disponibilizou o Instagram profissional vinculado. Revise o vínculo e o acesso à conta.',
  no_pages_returned: 'O Facebook não disponibilizou nenhuma Página nesta autorização. Revise as Páginas selecionadas e seu acesso a elas.',
  no_linked_page: 'A Meta não retornou uma Página vinculada à conta selecionada. Autorize a Página correspondente no Facebook.',
  account_not_authorized: 'A conta selecionada não veio na autorização da Meta. Selecione a Página vinculada a essa conta profissional.',
  authorization_cancelled: 'A autorização foi cancelada na Meta.',
  meta_authorization_failed: 'A Meta não concluiu a autorização. Verifique as permissões e tente novamente.',
};
export const knownConnectionFailure = (reason?: string) => reason && Object.hasOwn(failures, reason) ? reason : 'authorization_failed';
export const connectionFailureMessage = (reason: string | null) => reason && Object.hasOwn(failures, reason) ? failures[reason] : 'Não foi possível concluir a conexão. Verifique a autorização e tente novamente.';
