# Símbolo da Lince

A referência fornecida pelo usuário orienta apenas a ideia de um felino atento e o contraste monocromático. A versão final usa outra pose e outra construção: cabeça de gato em perfil, olhar elevado e curva aberta no pescoço, sem reproduzir capuz, rosto frontal ou recortes da referência.

O símbolo acompanha o nome em Sora SemiBold 600, com espaçamento de letras de -0.035em. No sidebar recolhido, aparece apenas o símbolo.

- Asset final: `web/public/branding/lince-symbol.png`.
- Aplicação: `web/src/components/brand/brand-wordmark.tsx`.
- Geração: ferramenta integrada `image_gen`, com fundo transparente.
- Entrega no app: `next/image`, com dimensões fixas e otimização automática.

## Prompt utilizado

O nome no briefing original era Nítida; o símbolo gerado não contém texto e acompanha a marca Lince.

Create an ORIGINAL logo symbol for Nítida, a brand-intelligence analytics app. The broad inspiration is an attentive, perceptive feline rendered with bold monochrome negative space. Do not reproduce any supplied reference. Design a completely new silhouette: a sleek CAT HEAD IN RIGHT-FACING PROFILE, with a compact short feline muzzle, a slightly raised gaze, two elegant pointed ears (one foreground, one small ear behind), one clear almond-shaped negative-space eye, a strong smooth curved back of the head, and a confident open lower-neck sweep. Visual idea: curiosity and clear perception. Sophisticated independent design-studio identity, calm and intelligent rather than aggressive or cartoonish. Make the face and profile unmistakably feline, not a fox, wolf, dog, bird or lion. Use 2–3 bold coherent shapes, balanced medium weight, excellent smooth curves and strong silhouette. No hood, cloak, mask, enclosure, central front-facing face, dangling strings, whiskers, letter N, surrounding badge or circular frame. It must be structurally different from a cat inside a hood. Solid near-black #111210 on a genuinely TRANSPARENT background, with transparent eye and open negative spaces. Flat vector-style graphic only, no texture, grain, shading, gradients, highlights, 3D or mockup. Single symbol, no text. Square output. TIGHT COMPOSITION: symbol spans 90% of the canvas, with 5% even clearspace, not a small mark floating in a large canvas. Designed to remain recognizable at 24–32px.

## Tipografia

Fonte escolhida: [Sora no Google Fonts](https://fonts.google.com/specimen/Sora), peso 600. A geometria e as aberturas das letras acompanham os recortes do símbolo felino. A aplicação é restrita ao logo; a interface mantém a tipografia existente. O arquivo WOFF2 latino fica hospedado localmente, com licença em `web/src/app/fonts/Sora-OFL.txt`.
