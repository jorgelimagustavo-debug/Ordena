# E-mails do Ordena

Todos os e-mails do Ordena são enviados pelo **Supabase Auth**. Nenhum código do app monta ou envia e-mail diretamente.

| E-mail | Template no painel | Quando sai | Assunto |
|---|---|---|---|
| Confirmação de cadastro | Confirm signup | Cadastro e "reenviar confirmação" | Confirme seu cadastro no Ordena |
| Convite da equipe | Invite user | Função `staff-invite` (convite de funcionário sem conta) | Você foi convidado para uma equipe no Ordena |
| Redefinição de senha | Reset password | Tela "Recuperar senha" | Redefina sua senha do Ordena |
| Link de acesso | Magic link | Não usado pelo app hoje | Seu link de acesso ao Ordena |
| Troca de e-mail | Change email address | Não usado pelo app hoje | Confirme seu novo e-mail no Ordena |
| Reautenticação | Reauthentication | Não usado pelo app hoje | Seu código de confirmação do Ordena |

Os três últimos estão prontos para quando o app passar a usá-los. O Supabase também pode enviá-los por chamadas diretas à API.

## Como os templates são feitos

- **Fonte única:** `src/lib/emailTemplates.ts` (textos, assuntos e layout).
- **Arquivos gerados:** `node scripts/build-email-templates.mjs` grava os 6 HTMLs em `supabase/templates/`.
  - O Supabase local lê esses arquivos pelo `supabase/config.toml`.
  - Em produção, os mesmos arquivos são colados no painel (guia abaixo).
- **Padrão de todos os e-mails:**
  - português do Brasil (`lang="pt-BR"`), assinatura **Equipe Ordena** e contato `suporte@ordenaapp.com.br`;
  - layout em tabela de até 600 px, estilos no próprio elemento, sem CSS externo, script ou SVG (Gmail e Outlook);
  - botão com o link também escrito por extenso, para quando o botão não funcionar;
  - botão em laranja escuro `#C2410C`, com contraste AA para o texto branco.
- **Logo:**
  - `https://ordenaapp.com.br/email/ordena-logo-email.png`, publicada pelo site (`public/email/`);
  - PNG de 320×71 px gerado da logo oficial (`docs/marca/logo/ordena-logo-cor.svg`), com o fundo `#FAFAF9` do e-mail;
  - exibida em 160×35 px (`width`/`height` fixos), com `alt="ORDENA"`.
- **Variáveis do Supabase** (preenchidas no envio):
  - `{{ .ConfirmationURL }}` em todos, menos a reautenticação, que usa `{{ .Token }}`;
  - `{{ .Email }}` e `{{ .NewEmail }}`;
  - no convite, `{{ .Data.full_name }}`: cumprimenta pelo nome quando a loja informou.
- **Não mudou:** os links continuam os do próprio Supabase, então cadastro, convite e recuperação funcionam como antes. Banco, migrações, planos e preços não mudaram.

## Guia: aplicar em produção (painel do Supabase)

Faça isto **depois** que o site estiver publicado com a logo, para a imagem já existir no endereço acima.

1. **Abrir o projeto.** Entre em https://supabase.com/dashboard e abra o projeto **ORDENA** (`rwxxbsijionspnocilat`).
2. **Nome do remetente.**
   - Vá em **Authentication › Emails › SMTP Settings**.
   - Em **Sender name**, troque o nome atual (por exemplo "Odena Rezend") por **Ordena**.
   - Não mexa no e-mail do remetente, no servidor, na porta, no usuário nem na senha. Clique em **Save**.
3. **Os 6 templates.** Vá em **Authentication › Emails › Templates**. Para cada linha da tabela abaixo:
   1. abra o template pelo nome do painel (o nome pode variar um pouco, como "Confirm sign up");
   2. troque o **Subject** pelo assunto da tabela;
   3. no campo do corpo (**Message body**, modo código), apague tudo e cole o conteúdo inteiro do arquivo;
   4. clique em **Save**.

| Template no painel | Subject | Arquivo para colar |
|---|---|---|
| Confirm signup | Confirme seu cadastro no Ordena | `supabase/templates/confirmation.html` |
| Invite user | Você foi convidado para uma equipe no Ordena | `supabase/templates/invite.html` |
| Magic link | Seu link de acesso ao Ordena | `supabase/templates/magic_link.html` |
| Change email address | Confirme seu novo e-mail no Ordena | `supabase/templates/email_change.html` |
| Reset password | Redefina sua senha do Ordena | `supabase/templates/recovery.html` |
| Reauthentication | Seu código de confirmação do Ordena | `supabase/templates/reauthentication.html` |

   - Para copiar um arquivo, abra-o no GitHub, clique em **Raw**, selecione tudo e copie.
   - Cole exatamente como está, com as expressões entre `{{ }}`: o Supabase troca cada uma pelo link, código ou e-mail no envio.
4. **Teste real (confira o SMTP e a entrega).**
   - Em ordenaapp.com.br, peça **Recuperar senha** para um e-mail seu que já tem conta. Esse teste não cria conta nova.
   - Confira que o e-mail chegou na caixa de entrada (e não no spam), com o remetente **Ordena**, o assunto em português e a logo aparecendo.
   - Clique em **Criar nova senha** e confira que a tela de nova senha abre.
   - **Se o e-mail não chegar:**
     - Abra **Logs › Auth** no painel e procure o erro de envio.
     - `535` é senha ou plano do provedor de e-mail (o mesmo erro do Titan registrado antes). Outro código, me envie a mensagem.
     - Confira também a **SPF/DKIM** do domínio no provedor de e-mail.
   - Se puder, repita com um cadastro novo para ver a **confirmação de cadastro**, e com um convite de funcionário para ver o **convite**.
5. **Para desfazer:** cole de volta o texto anterior de cada template (o painel não guarda histórico, então copie o atual antes de colar o novo, se quiser guardar).

## Testes

- **Unitário (`src/lib/emailTemplates.test.ts`):**
  - os arquivos estão iguais ao gerador e o `config.toml` aponta para eles com o mesmo assunto;
  - português, sem textos do padrão em inglês, sem "Odena" nem "Rezend", assinatura Equipe Ordena;
  - logo PNG por HTTPS, 160×35, com `alt`; PNG de 320×71;
  - variáveis obrigatórias de cada e-mail.
- **E2E (`scripts/e2e-emails.mjs`, só Supabase local + Mailpit, 55 verificações):**
  - dispara os 6 e-mails de verdade pelo Auth local (cadastro, recuperação, link de acesso, convite com e sem nome, troca de e-mail e reautenticação);
  - lê cada um no Mailpit e confere assunto, português, variáveis preenchidas, logo, assinatura, botão e link;
  - confere a leitura em 375 px (sem rolagem lateral, logo em 160×35) e tira capturas;
  - apaga as contas criadas no fim.
  - O e-mail de cadastro só sai com `[auth.email] enable_confirmations = true` no `config.toml` local. O teste é rodado com essa linha acrescentada de forma temporária, que é removida depois.
