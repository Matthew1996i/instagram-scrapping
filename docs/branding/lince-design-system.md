# Lince — marca, percepção e sistema visual

Revisão aplicada em 13/10/2026. Substitui a primeira proposta de cores.

## O que a marca precisa comunicar

O Lince acompanha perfis, métricas e sinais sobre marcas. A direção escolhida é
um **instrumento de observação**: atento, preciso, discreto e legível. A sensação
pretendida é controle sobre a informação. Essa é uma hipótese de posicionamento,
derivada do produto e do briefing do usuário, não uma medição com clientes.

O nome curto, o felino e a Sora são os sinais de reconhecimento. A cor os organiza
em um sistema: navegação azul-noite, área clara para análise e azul de ação.
O acabamento depende da repetição coerente dessas decisões, não de mais elementos.

## O que a pesquisa permite afirmar

| Evidência | Consequência no software |
| --- | --- |
| A revisão de [Elliot e Maier, 2014](https://www.annualreviews.org/content/journals/10.1146/annurev-psych-010213-115035/) discute efeitos da cor, limitações metodológicas e generalização ainda incerta. | Não prometer que um hex gera confiança, luxo ou conversão. Avaliar a combinação e o contexto. |
| [NN/g: similaridade](https://www.nngroup.com/articles/gestalt-similarity/) explica como características compartilhadas sugerem relação e função. | Repetir azul em ações equivalentes; não dar a um título estático o tratamento de um link. |
| [NN/g: hierarquia](https://www.nngroup.com/articles/visual-hierarchy-ux-definition/) relaciona cor, contraste, escala e agrupamento à ordem de atenção. | Definir o que deve ser percebido primeiro antes de colorir. Manter tipografia compacta e agrupamentos claros. |
| [Carbon: cor](https://www.carbondesignsystem.com/building-blocks/foundations/color/overview) usa neutros para camadas e azul para ações. | Criar profundidade pelo contraste entre áreas; evitar tingir todas as bordas e tabelas. |
| [Atlassian: cor](https://atlassian.design/foundations/color) diferencia marca, neutros, seleção, foco e status. | Ação, localização atual, foco de teclado e erro precisam de tratamentos próprios. |
| [W3C: uso de cor](https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html) exige informação adicional à cor. | Manter texto nos status, indicador na navegação e borda no foco. |

Pesquisa de categoria: [Brandwatch](https://www.brandwatch.com/) e
[Talkwalker](https://www.talkwalker.com/) comunicam monitoramento e inteligência
voltados à decisão. Foram usados para entender posicionamento, não para presumir
capacidades do Lince ou copiar a UI dos produtos autenticados.
[Linear](https://linear.app/brand) reforça uma aplicação consistente e monocromática
da marca; a composição da interface do Lince continua própria.

## Como a cor funciona nesta interface

- **Matiz:** identifica uma família. Azul é a escolha do briefing para a marca;
  verde e vermelho continuam pertencendo a status, não à decoração.
- **Luminosidade:** separa navegação, conteúdo e elementos elevados. O bloco escuro
  delimita o espaço de orientação; os dados ficam em superfícies claras.
- **Saturação:** o azul mais vivo concentra atenção no CTA. Repeti-lo em textos,
  avatares e divisórias reduziria essa distinção.
- **Área ocupada:** uma faixa contínua produz uma assinatura mais reconhecível
  que dezenas de pequenas bordas tingidas. Esta é a interpretação escolhida para
  o Lince, não uma regra universal de interface.
- **Repetição:** cores iguais geram expectativas de comportamento semelhantes.
  Estado selecionado permanece reconhecível durante hover e foco.

Interpretação pretendida: o azul-noite dá peso visual à estrutura; o branco dá
clareza aos dados; o cobalto sinaliza ação. Não atribuímos a esses tons um efeito
psicológico universal. A percepção de sofisticação deve ser validada com usuários.

## Paleta e responsabilidades

| Papel | Valor | Aplicação |
| --- | --- | --- |
| Identidade estrutural | `#111D31` | Sidebar e base escura do painel fotográfico do login. |
| Texto na navegação | `#C4CFE0` | Destinos e conta. |
| Texto auxiliar na navegação | `#9BAEC9` | Categorias e workspace. |
| Navegação ativa | `#243E68` + branco | Fundo e contorno discretos, com `aria-current`; sem faixa lateral. |
| Ação principal | `#245AE8` | Entrar, adicionar, criar, salvar e links destacados. |
| Hover / pressionado | `#1D4CC9` / `#173FAE` | Feedback de interação. |
| Seleção clara | `#EDF2FF` | Opções explicitamente escolhidas. |
| Canvas | `#F4F5F5` | Área atrás dos painéis. |
| Superfície | `#FFFFFF` | Dados, formulário e drawers. |
| Cabeçalho / avatar neutro | `#F8F9F9` / `#F0F1F2` | Elementos estáticos, sem sugerir seleção. |
| Bordas | `#E2E4E7` / `#D4D8DE` | Estrutura e campos. |
| Texto | `#181E27` / `#6B7077` | Conteúdo e descrições. |
| Sucesso / perigo | `#4F7953` / `#B94E3C` | Significado operacional, com texto ou ícone. |

## Aplicação por tela e estado

- **Sidebar:** assinatura azul-noite, símbolo branco, contraste também recolhida.
  Workspace e conta usam o mesmo material; dropdowns em portal continuam claros.
- **Página:** título em tinta azul-noite, descrição neutra, tamanhos existentes.
  Não há faixa promocional, KPI inventado ou novo texto entre os dados.
- **Tabela:** branca, cabeçalho e avatares neutros, hover neutro, footer separado.
  O CTA tem mais ênfase que busca/filtro. Exclusão continua vermelha.
- **Drawer:** claro, salvar azul, cancelar neutro. Preservar X à direita e botões
  de footer com a mesma largura e altura previamente solicitadas.
- **Login:** mesma fotografia, logo branco e base azul-noite. Sem filtro azul na
  foto inteira. O formulário mantém superfície clara, CTA azul e erros a 6px.
- **Campos:** borda azul no foco, sem sombra, halo ou outline externo. Erros
  preservam borda vermelha. Botões e links mantêm foco de teclado próprio.
- **Título da aba:** `Nome da página | Lince`, favicon do felino. Perfis usam
  `@usuário | Lince`. A identidade da aba não depende de um título genérico.
- **Gráficos:** preservar legendas e significado de cada série. Nenhuma troca
  global de cores analíticas foi feita para acompanhar a marca.

## Densidade das dashboards

Perfil e Minha marca compartilham uma régua de layout. Os filtros ficam no header
da página, ao lado do título quando houver espaço, e em uma segunda linha em
telas menores. No desktop, o
resumo ocupa uma coluna com KPIs em 2×2; os gráficos ocupam as duas colunas ao
lado. Cards inferiores seguem os mesmos eixos, com altura útil compatível. Em
telas menores, os blocos se reorganizam sem remover indicadores, legendas ou
ações. Rankings usam cabeçalho de métricas único e linhas compactas, preservando
os rótulos para leitores de tela e a consulta ao histórico de cada publicação.

O mapa de comentários adota a leitura por pequenos quadrados de intensidade do
[gráfico de contribuições do GitHub](https://docs.github.com/en/account-and-profile/concepts/contributions-on-your-profile).
A adaptação mantém sete dias por 24 horas, horário de São Paulo e a consulta dos
comentários por faixa. A escala azul representa quantidade, sem sugerir sucesso
ou sentimento. A nuvem preserva sua variedade de cores, conforme a preferência
do usuário; a frequência continua codificada pelo tamanho, sem atribuir
sentimento às cores das palavras.

## Verificações

Contrastes calculados sobre os pares indicados, sem equivaler a auditoria integral:

| Par | Contraste |
| --- | --- |
| Branco / CTA `#245AE8` | 5,67:1 |
| Texto `#C4CFE0` / sidebar | 10,73:1 |
| Texto auxiliar `#9BAEC9` / sidebar | 7,47:1 |
| Branco / destino ativo | 10,69:1 |
| Texto secundário `#6B7077` / branco | 4,99:1 |

Foco do e-mail conferido no navegador: `box-shadow: none`, `outline: none` e borda
azul. Revisar login em desktop/mobile, sidebar aberta/recolhida, dropdown, drawer
e estados vazios sempre que mudar os tokens. A pesquisa é documental; não houve
teste de percepção de marca com usuários nem validação em aparelhos físicos.
