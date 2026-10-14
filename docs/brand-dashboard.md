# Visão da marca

`/brand` consolida os perfis explicitamente selecionados em **Gerenciar perfis**.
Não presume que todos os perfis cadastrados pertencem à mesma marca.
A configuração usa `brand_workspaces` no banco de escrita da API, separado da fonte
de produção durante os testes somente leitura. Não dispara eventos de scraping.

## Indicadores e evidências

- Comentários compartilhados são deduplicados por publicação e ID.
- Pessoas são deduplicadas pelo usuário normalizado; recorrência requer duas publicações distintas.
- Todos os usuários da marca são excluídos do público, inclusive ao filtrar uma unidade.
- Sentimento e intenção reutilizam as classificações contextuais por comentário.
- **Precisa de atenção** filtra dúvidas sem resposta pública, pedidos de agendamento
  sem retorno público e comentários negativos. As listas podem se sobrepor.
- Perguntas são candidatas identificadas pelo detector existente de texto/interrogação;
  os pedidos de agendamento usam a classificação contextual.
- Respostas públicas são vinculadas pelo encadeamento de `parentId`, inclusive
  respostas consecutivas e aninhadas. O primeiro retorno determina o tempo de resposta.
- Os modais usam as evidências do carregamento principal, sem nova análise ou consulta.
- Ausência de resposta significa ausência **registrada dentro do período**, não prova
  de que não houve atendimento privado ou fora do intervalo.

## Datas e comparação

O filtro aceita até **1 ano de calendário**, com data e hora inicial e final em
`America/Sao_Paulo`. Calendário, horários, digitação e API validam o mesmo limite.
As datas selecionadas não são deslocadas pelo fuso do navegador nem ampliadas
para o dia inteiro. Os atalhos preenchem dias completos; a seleção manual mantém
as horas escolhidas. A comparação cobre a mesma duração, em milissegundos,
imediatamente antes do início selecionado. Gráficos e evidências usam esses
mesmos limites.
Não calcula crescimento percentual com base zero; mostra o valor anterior e a
diferença absoluta. Análise ou período indisponíveis não viram zero.

## Desempenho e fonte

Respostas completas ficam em `audience_period_dashboard`, no banco local de escrita.
O cache mantém o último resultado completo visível e atualiza em segundo plano
depois de cinco minutos; falhas não substituem um resultado válido.
Não existe polling periódico da análise. Classificações de comentários/contexto
são persistidas e reutilizadas entre períodos; apenas evidência nova requer análise.
Lista de perfis e metadados possuem cache persistente no teste somente leitura.
Períodos nunca consultados ainda dependem da conexão com a fonte e da classificação
inicial. `API_CACHE_SCOPE` preserva a identidade da fonte quando muda somente o túnel.

Esta visão mede conversas nas publicações monitoradas do Instagram; não apresenta
menções em toda a internet, localização do público, ROI ou causalidade de campanhas.
