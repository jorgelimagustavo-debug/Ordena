# Posto Campos — Sistema visual do site

Direção: **"tradição de estrada, acabamento de marca"**. Base grafite profunda e
off-white quente, fotografia real em destaque e o vermelho da marca usado com
parcimônia, só onde há ação ou identidade (CTA, marcadores, detalhes do logo).

## Cores

| Token | Valor | Papel |
|---|---|---|
| `--ink` | `#121314` | Fundo das seções escuras, texto principal |
| `--graphite` | `#1d1f21` | Superfícies sobre fundo escuro (cards, header) |
| `--steel` | `#6d6e70` | Cinza do logo; textos de apoio em fundo claro escuro |
| `--mist` | `#f4f2ee` | Fundo claro alternado (off-white quente) |
| `--paper` | `#ffffff` | Cards e fundo claro principal |
| `--line` | `#e4e1db` | Divisórias em fundo claro |
| `--red` | `#d71920` | Vermelho da marca: CTA, marcadores, destaques |
| `--red-deep` | `#b3141a` | Hover do CTA, texto vermelho sobre claro (contraste AA) |
| `--wa` | `#1f9d55` | Apenas no ícone de status "aberto agora" |

Contraste: texto `--ink` sobre `--mist` 17:1; branco sobre `--red` 4,9:1;
`#b9b9b5` sobre `--ink` 9:1.

## Tipografia

- **Archivo** (400–800, variável, auto-hospedada): títulos, corpo e interface.
- **Instrument Serif itálico**: só para uma palavra de ênfase por título.
- Escala fluida com `clamp()`: H1 marca até 6,5rem; H2 2–3,6rem; corpo 1–1,0625rem.
- Rótulos (eyebrow) em caixa-alta, 0,75rem, espaçamento 0,16em.

## Espaço, forma e profundidade

- Escala de 4/8 px; seções com `clamp(72px, 10vw, 136px)` de respiro vertical.
- Raios: 6 px (pequenos), 16 px (cards), 24 px (fotos grandes), pílula nos botões.
- Sombras suaves e longas apenas em elementos flutuantes; cards planos com borda.

## Componentes

Botão (primário vermelho, secundário contorno, claro/escuro), chip de status,
card de serviço, mosaico de fotos (`<picture>` AVIF/WebP/JPG gerado no build),
cartão de vídeo com pôster, cartão de horário, faixa de CTA, rodapé.

## Movimento

Entrada suave (opacidade + 16 px) por IntersectionObserver, 600 ms,
`cubic-bezier(.2,.7,.2,1)`. Tudo desligado com `prefers-reduced-motion`.
