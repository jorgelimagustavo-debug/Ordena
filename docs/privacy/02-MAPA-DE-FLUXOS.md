# 02. Mapa de fluxos de dados

```mermaid
flowchart LR
  C[Cliente final<br/>navegador] -->|HTTPS: pedido, nome, WhatsApp, endereço| V[Vercel<br/>site estático + CDN]
  C -->|HTTPS: RPCs públicas place_order, get_storefront| S[(Supabase SP<br/>Postgres, Auth, Storage, Realtime)]
  L[Lojista e equipe<br/>navegador] -->|HTTPS + JWT| S
  L --> V
  S -->|Edge Function billing-checkout: valor, id da cobrança| MP[Mercado Pago]
  MP -->|webhook assinado: id e status do pagamento| S
  S -->|Edge Function menu-import-extract: arquivo do cardápio| G[Google Gemini API]
  S -->|SMTP: e-mail do destinatário + link| E[Provedor de e-mail<br/>PENDENTE: Titan ou Resend]
  C -.->|wa.me: o próprio cliente envia| W[WhatsApp / Meta]
  S -.->|desligado: lista fechada de eventos| N[n8n]
  L -.->|desligado: uso minimizado| P[PostHog]
  S -.->|FUTURO NEXA: mensagens e mídia| WA[Meta Cloud API]
  S -.->|FUTURO NEXA: histórico curto da conversa| G
```
Linha cheia: ativo em produção. Linha tracejada: depende de ação do usuário, desligado ou só no branch.

## Fornecedores (suboperadores)
| Fornecedor | Função | Dados pessoais que recebe | Local | Transferência internacional | Status |
|---|---|---|---|---|---|
| **Supabase** | banco, autenticação, arquivos, tempo real, funções | todos os da tabela de inventário | região São Paulo (projeto) | backups e suporte: **confirmar** no DPA do Supabase | ativo |
| **Vercel** | hospedagem do site e CDN | IP e agente nos logs de acesso; o site não grava dados próprios | global | sim (art. 33) | ativo; **plano Hobby não permite uso comercial** (ver relatório) |
| **Mercado Pago** | cobrança da assinatura | o pagador digita os dados no Mercado Pago; o ORDENA recebe só id, status e valor | Brasil | — | ativo, **sandbox** até autorização |
| **Google (Gemini API)** | leitura de cardápio por IA | arquivo do cardápio (normalmente sem dado pessoal) | EUA/global | sim | ativo, com teto de gasto |
| **Provedor SMTP** | e-mails do Auth | e-mail do destinatário, nome, links | **PENDENTE** | a confirmar | ativo; Titan com erro 535 registrado |
| **Meta (WhatsApp)** | link `wa.me` | nada sai do ORDENA: o cliente envia pelo próprio app | — | — | ativo (manual) |
| **PostHog** | análise de uso | id aleatório e eventos minimizados | EUA ou UE | sim | **desligado** |
| **n8n** | automações | sem dados pessoais | **PENDENTE** | a confirmar | **desligado** |
| **Meta Cloud API** (NEXA) | WhatsApp automático | telefone, nome do perfil, mensagens, mídia | global | sim | **branch, não publicado** |

## Pontos de atenção
1. **Gemini:** pelos termos da API do Google, o uso **sem cobrança ativa** (camada gratuita) pode ter o conteúdo usado para
   melhorar produtos do Google; com cobrança ativa, não. **Confirmar que a chave está num projeto com faturamento** antes do
   NEXA e antes de anunciar a importação por IA. Conferir em [Gemini API Additional Terms](https://ai.google.dev/gemini-api/terms).
2. **Transferências internacionais:** a Resolução CD/ANPD nº 19/2024 regula as cláusulas-padrão. Conferir se os contratos
   de Vercel, Google, Supabase e PostHog trazem cláusulas aceitas (validação jurídica pontual).
3. **localStorage:** nome e WhatsApp do cliente ficam salvos no aparelho dele para o próximo pedido; já informado na
   Política. Manter o botão de apagar (Suas lojas / Seus pedidos).
