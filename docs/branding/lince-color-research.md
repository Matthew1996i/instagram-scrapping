# Lince — pesquisa de marca e aplicação de cor

> Primeira revisão. A direção aprofundada e os valores aplicados estão em
> [Lince — marca, percepção e sistema visual](lince-design-system.md).

Data: 13/10/2026. Pesquisa documental, sem entrevistas ou teste de percepção.
Esta direção revisa a aplicação inicial de azul; não registra uma nova aplicação
como concluída. Os valores abaixo são escolhas propostas para o Lince, não cores
copiadas das referências.

## Contexto e posicionamento

O produto reúne acompanhamento de perfis, métricas, análise da marca e gestão de
workspaces. O público inferido dessas funções inclui gestores de marca, analistas
e equipes de marketing. A proposta é percepção atenta que ajuda a decidir.

Direção recomendada: precisão, clareza e discrição. O símbolo felino e a Sora no
nome dão identidade; a interface deve favorecer comparação e leitura de dados.
A preferência do usuário por azul é uma restrição do projeto. Não há evidência
nesta pesquisa de que azul, isoladamente, torne um produto mais confiável ou caro.

## Referências e conclusões

| Referência primária | Evidência consultada | Aplicação ao Lince |
| --- | --- | --- |
| [Brandwatch](https://www.brandwatch.com/) | Posiciona ferramentas de inteligência de consumidores e gestão social em torno de decisões de negócio. | Comunicar entendimento e decisão, com dados como conteúdo principal. Não transportar a composição de um site comercial para tabelas do produto. |
| [Talkwalker](https://www.talkwalker.com/) | Reúne monitoramento, benchmarking e insights de audiência. | Referência de categoria e linguagem de produto, sem presumir capacidades equivalentes no Lince. |
| [Linear Brand Guidelines](https://linear.app/brand) | Define azul dessaturado, uso monocromático do nome e respiro na aplicação da marca. | Manter o logo monocromático e usar cor com consistência. A regra de aplicação específica da Linear não é uma regra universal para o Lince. |
| [Atlassian — Color](https://atlassian.design/foundations/color) | Distingue papéis neutral, brand, selected, focused, success e danger; pede um sinal adicional à cor para seleção. | Separar ação, seleção, foco e status. Não usar azul para todos os elementos. |
| [IBM Carbon — Color usage](https://v10.carbondesignsystem.com/guidelines/color/usage/) | Separa fundos neutros, interatividade, texto e suporte semântico por tokens. | Reservar o azul forte a interações e manter a estrutura da informação neutra. Fonte consultada: documentação v10. |

As conclusões de direção para o Lince são interpretação de design, não resultados
de pesquisa de usuários. As páginas comerciais foram usadas para posicionamento;
não foram tratadas como auditorias das interfaces autenticadas dos concorrentes.

## Diagnóstico da aplicação atual

- O fundo, o cabeçalho da tabela, os avatares de iniciais, as bordas e os textos
  secundários receberam variações azuladas simultaneamente. Isso distribui a
  assinatura de marca por elementos sem função interativa.
- O azul do botão principal e da navegação selecionada já tem um papel claro.
- Os avatares de iniciais representam pessoas, não ações. Devem voltar ao neutro.
- O cabeçalho de tabela organiza colunas, não expressa seleção. Deve ser neutro.
- Logo, títulos, ícones comuns e textos secundários não precisam ser azulados.
- O aspecto refinado depende também de hierarquia, alinhamento, tipografia,
  consistência dos estados e qualidade dos dados; aumentar cor não resolve isso.

## Paleta proposta por papel

| Papel | Valor proposto | Uso |
| --- | --- | --- |
| Ação primária | `#254B80` | Criar, adicionar, salvar, entrar; branco no conteúdo do botão. |
| Hover da ação | `#1C3A65` | Hover e pressionamento com diferenciação explícita. |
| Seleção: texto/ícone | `#254B80` | Item atual da navegação, opção selecionada e aba ativa. |
| Seleção: fundo | `#EAF0F9` | Área restrita ao item selecionado, junto de borda ou indicador. |
| Seleção: borda | `#C8D7EC` | Contorno discreto do item selecionado. |
| Foco de teclado | `#3B66A0` | Contorno de foco visível, independente do estado selecionado. |
| Canvas neutro | `#F4F5F6` | Fundo atrás de painéis. |
| Superfície | `#FFFFFF` | Tabelas, formulários, cards e drawers. |
| Superfície secundária neutra | `#F8F9FA` | Sidebar e cabeçalhos de tabela. |
| Borda neutra | `#E5E7EB` | Estrutura e separadores. |
| Texto principal | `#171A1F` | Títulos, conteúdo e ícones comuns. |
| Texto secundário | `#66707C` | Descrições e metadados. |
| Sucesso | `#4F7953` | Status positivo; acompanhado de texto. |
| Perigo | `#B94E3C` | Excluir, revogar e mensagens de erro. |

O contraste calculado entre `#254B80` e branco é aproximadamente 8,76:1.
Esse cálculo verifica apenas esse par, não a acessibilidade de toda a interface.

## Mapa de aplicação

| Elemento | Tratamento recomendado |
| --- | --- |
| Logo e nome | Monocromático, sem recolorir o PNG para azul. |
| Header e títulos | Neutros; hierarquia pela tipografia e pelo espaçamento. |
| Sidebar | Fundo neutro; azul apenas no destino selecionado. |
| Toolbar | Neutra; ação principal azul, busca e filtro neutros. |
| Tabela | Cabeçalho e linhas neutros; hover neutro; seleção explícita pode usar azul claro. |
| Avatar de iniciais | Neutro, sem sugerir que a pessoa está selecionada. |
| Paginação | Footer neutro; página atual com contorno/texto azul. |
| Drawer | Estrutura neutra; salvar azul, cancelar neutro, excluir vermelho. |
| Inputs | Neutros; borda/contorno azul durante foco; erro mantém vermelho. |
| Links | Azul quando a apresentação precisa comunicar navegação. Nome de perfil pode manter o tratamento existente com hover e foco identificáveis. |
| Gráficos | Paleta própria de dados; azul pode ser série principal. Preservar significado, legenda e consistência entre séries, sem substituição global de cores. |
| Status | Cor semântica, com texto; ativo não vira azul apenas por ser a cor da marca. |
| Login | Manter fotografia e logo monocromático; azul no CTA. Não tingir a fotografia inteira. |

## Ordem de correção após esta pesquisa

1. Neutralizar cabeçalhos, avatares, bordas, fundos e textos secundários.
2. Manter azul nos CTAs e separar tokens de seleção e foco dos de marca.
3. Remover overrides locais que contradigam o tema global.
4. Conferir tabela com dados/vazia, navegação aberta/recolhida, drawer e login.
5. Validar contraste dos pares efetivamente utilizados e navegação por teclado.

Não aplicar uma troca global de tons em gráficos, estados de erro ou imagens.
