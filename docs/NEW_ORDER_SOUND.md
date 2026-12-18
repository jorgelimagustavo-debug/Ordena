# Som de novo pedido

Alerta sonoro da fila de **Pedidos** quando entra pedido novo com o painel aberto. É tudo local, no navegador: não grava nada no banco e não depende de plano. Impressão e WhatsApp não mudam. A **Cozinha** não toca som nesta entrega.

## Onde fica
- **Pedidos:** o botão de alto-falante, ao lado de "Pausar pedidos", abre a janela "Som de novo pedido". O ícone mostra se o som está ligado ou desligado.
- **Configurações:** o cartão "Som de novo pedido", logo abaixo de "Impressão de pedidos".
  - Fica fora do bloqueio de edição da loja, porque é uma preferência do aparelho.
  - Funcionários sem permissão para editar a loja também podem ajustar.
- **Código:**
  - regras em `src/lib/newOrderAlert.ts`;
  - componentes em `src/components/OrderSound.tsx`: `useSoundPrefs`, `OrderSoundFields` e `OrderSoundCard`;
  - fila em `src/pages/app/Orders.tsx`.

## Opções (por aparelho e navegador)
| Campo | Valores | Chave no localStorage |
|---|---|---|
| Toque | Suave, Cozinha (sino), **Duplo** (padrão), Urgente | `ordena:alerta-toque` |
| Ao receber pedido | Desligado, Tocar 1 vez, Tocar 2 vezes, Tocar 3 vezes, **Repetir até aceitar** (padrão) | `ordena:alerta-repeticao` |

- **Sons:** gerados pelo próprio navegador (Web Audio), sem arquivo e sem dependência nova.
- **Duração:** cada toque dura no máximo cerca de 1 s.
- **Padrão:** é o comportamento de antes, com dois bipes repetidos a cada 20 s até o pedido ser aberto ou aceito.
- **Ligar de novo:** o ícone e a "repetição anterior" (`ordena:alerta-repeticao-anterior`) fazem o som voltar à última repetição usada.
- **Migração:** a chave antiga `ordena:alerta-som = off` é lida uma vez e vira "Desligado". Em seguida ela é removida. Se já houver uma escolha nova, a escolha nova vale.
- **Sincronização:** as telas e as abas abertas recebem a mudança na hora, pelo evento local `ordena:alerta-prefs` e pelo `storage`.

## Testar som
- Toca o toque escolhido e, no mesmo clique, libera o som do navegador (bloqueio de autoplay).
- **Eventos:**
  - emite `ordena:alert-sound` com `{ played, tone, test: true }`;
  - o teste não conta como pedido anunciado.
- **Mensagens:**
  - com sucesso: "Som liberado neste aparelho.";
  - se o navegador não liberar: pede para verificar o volume e as permissões do site.

## Proteção contra toque duplicado
- **Por pedido:** cada pedido guarda quantas vezes tocou de verdade (`n`) e quando foi a última tentativa (`at`).
  - O registro fica em `ordena:pedidos-anunciados:<loja>`, vale por 12 h e guarda no máximo 300 ids saneados.
  - A decisão é a função pura `decideAlert`.
- **Pedido ainda não anunciado:** toca na hora. Vários pedidos ao mesmo tempo geram um só toque.
- **Pedido já anunciado:** só volta a tocar depois de 20 s e enquanto não atingir o limite escolhido (1, 2, 3 ou sem limite).
- **Não fazem tocar de novo:**
  - eventos repetidos do tempo real (INSERT, UPDATE, reconexão);
  - outro pedido mudando de status;
  - pedido saindo da lista (confirmado em outro aparelho ou cancelado);
  - recarregar a página;
  - ligar ou liberar o som de novo.
- **Várias abas:** uma trava curta em `ordena:alerta-trava:<loja>` (1,5 s) faz só uma aba decidir e tocar por vez. O registro compartilhado impede a segunda aba de repetir.
- **Sem localStorage** (modo privado restrito ou erro): a trava não bloqueia e cada aba segue sozinha. Nada quebra.
- **Som bloqueado pelo navegador:**
  - a aba emite o evento com `played: false` e mostra "Ativar som";
  - essas tentativas ficam num registro só da aba e não gastam a vez;
  - quando o som é liberado, o pedido toca na hora.

## Compatibilidade
- **Evento:** `ordena:alert-sound` continua sendo emitido a cada aviso, com `played: false` quando o som está bloqueado. Agora traz também `tone`.
- **Funções antigas:** `soundEnabled()` e `setSoundEnabled()` continuam existindo e funcionam em cima da repetição.
- **Limite:** com a aba em segundo plano por muito tempo, o navegador pode espaçar as repetições.

## Testes
- `src/lib/newOrderAlert.test.ts` (vitest) cobre:
  - preferências e migração;
  - toques e opções de repetição;
  - limites de 1, 2 e 3 vezes e "até aceitar";
  - pedido que sai da lista;
  - som bloqueado seguido de liberação;
  - registro corrompido;
  - trava entre abas, inclusive sem localStorage;
  - duas abas tocando o mesmo pedido uma vez só.
- `scripts/e2e-sound.mjs` roda **só no Supabase local** e se recusa a rodar com uma URL remota. Ele cobre:
  - migração de "desligado";
  - janela e opções;
  - Testar som;
  - repetição 1x;
  - eventos do tempo real e recarga sem novo toque;
  - pedido novo tocando 1 vez;
  - duas abas com 1 toque no total;
  - Configurações sincronizando com a fila;
  - celular sem rolagem lateral;
  - console sem erros.
- `scripts/e2e-orders.mjs` continua validando o padrão (repetição a cada 20 s, para ao abrir, pedido novo pelo tempo real).
