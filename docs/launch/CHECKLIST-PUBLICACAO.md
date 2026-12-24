# Checklist de lançamento público

Legenda: **[B]** bloqueia o lançamento · **[R]** recomendado antes · **[D]** pode vir depois. A coluna "Quem" diz se depende de você (P), do contador (C), do advogado (A) ou é técnico (T).

## 1. Empresa e identificação
- [ ] **[B] P/C** Definir quem é o fornecedor: CNPJ (MEI, ME ou outra forma) ou pessoa física. Confirmar com o contador o enquadramento e se a atividade de software (SaaS) cabe no regime escolhido.
- [ ] **[B] P** Preencher razão social, documento e endereço nos 7 documentos (`grep -n PENDENTE docs/legal/*.md`).
- [ ] **[B] C** Emissão de nota fiscal de serviço para as assinaturas.
- [ ] **[R] P** Registrar o enquadramento como agente de pequeno porte (Resolução CD/ANPD nº 2/2022) ou indicar um encarregado. Manter o canal suporte@ordenaapp.com.br.
- [ ] **[R] P** Marca: verificar no INPI a disponibilidade de "ORDENA" na classe de software (não usar ® antes do registro concedido).

## 2. Documentos
- [ ] **[B] P** Decidir os `[PENDENTE]`: prazos de aviso, retenção, regra do plano anual, arrependimento, foro e horário de suporte.
- [ ] **[R] A** Validação jurídica pontual de: limitação de responsabilidade, foro, arrependimento e transferência internacional.
- [ ] **[B] T** Aplicar a migration 0054 em produção (**com a sua autorização**) e publicar as versões 1.0 (ver `docs/compliance/03`).
- [ ] **[B] T** Gravar o aceite no cadastro (`accept_legal_documents(..., 'signup')`).
- [ ] **[R] T** Trocar `/privacidade` e `/termos` pelos textos publicados.

## 3. Infraestrutura
- [ ] **[B] P** **Vercel:** o plano Hobby não permite uso comercial. Migrar para o Pro (conferir o preço atual na página da Vercel) ou para outra hospedagem antes de cobrar clientes.
- [ ] **[B] T** **E-mail:** o SMTP atual (Titan) dá erro 535. Configurar a Resend (ou outro provedor) com SPF, DKIM e DMARC no domínio e testar confirmação e redefinição de senha.
- [ ] **[R] P** Plano do Supabase: avaliar o Pro (backups diários, sem pausa por inatividade).
- [ ] **[R] T** Backups: confirmar a frequência e fazer um teste de restauração em outro projeto.

## 4. Segurança
- [ ] **[B] P** Ativar a **proteção contra senhas vazadas** (Supabase → Auth → Attack Protection).
- [ ] **[R] P** MFA para as contas de administrador da plataforma e para Supabase, Vercel, GitHub, Mercado Pago e Google Cloud.
- [ ] **[R] T** CSP em modo bloqueante, depois de 1 a 2 semanas sem violações registradas.
- [ ] **[R] T** Definir a retenção de `audit_logs` e criar a limpeza agendada.
- [ ] **[R] T** Varredura de segredos no repositório (`git log -p | grep -iE "sk_|service_role|secret"`) e no histórico.
- [ ] **[D] T** Limite de requisições nas funções públicas (`place_order` e `quote_order`) e alertas de erro.

### Testes de segurança antes do lançamento
1. `npm run test:db`: tudo verde (isolamento entre lojas, papéis, planos, LGPD).
2. `npm test`, `npm run lint` e `npm run build`.
3. Com duas lojas de teste, tentar ler pedidos, clientes e arquivos da outra loja pela API (`supabase-js` com o token da loja A): tudo deve ser negado.
4. Como `anon`: só as 7 funções públicas respondem; `select` em `customers`, `orders` e `legal_acceptances` volta vazio ou dá erro.
5. Webhook do Mercado Pago: aviso sem assinatura ou com assinatura inválida deve ser recusado; pagamento de produção em ambiente sandbox deve ser recusado.
6. Upload: arquivo acima de 10 MB e tipo não permitido devem ser recusados; não deve dar para gravar na pasta de outra loja.
7. Advisors do Supabase sem nenhum alerta novo de nível ERROR.
8. Conferir no navegador que nenhuma chave `service_role` aparece nos arquivos JS publicados.

## 5. Privacidade
- [ ] **[B] T** Aplicar a correção do `erase_customer` (0054).
- [ ] **[R] P** Confirmar que a chave do Gemini usa a camada **paga**.
- [ ] **[R] T** Opt-in de marketing **desmarcado** no checkout da vitrine (hoje é só no painel).
- [ ] **[R] T** Exclusão automática dos arquivos de importação de cardápio.
- [ ] **[D] T** Exclusão de conta do lojista pelo próprio painel.

## 6. Cobrança
- [ ] **[B] P** Conta do Mercado Pago de produção no nome do fornecedor; trocar `MP_ENV` (**com a sua autorização**).
- [ ] **[B] P** Confirmar os preços definitivos dos planos.
- [ ] **[R] T** Comprovante por e-mail após o pagamento.
- [ ] **[R] P** Processo de devolução no arrependimento (7 dias).

## 7. NEXA (só se for lançado junto)
- [ ] **[B] T** Retenção e expurgo de mensagens, mais a exclusão por número.
- [ ] **[B] T** Aviso de atendimento automático na primeira mensagem.
- [ ] **[B] P** Conta Meta Business verificada, número aprovado e cobrança da Meta entendida.
- [ ] **[B] P** Camada paga do Gemini.

## 8. Publicação
- [ ] **[B] P** Revisar e aprovar o branch `feat/lancamento-conformidade`.
- [ ] **[B] P** Autorizar: aplicar a 0054, fazer merge no `main` e o deploy de produção.
- [ ] **[R] T** Depois do deploy: testar `/legal`, `/privacidade/solicitar`, cadastro, login, pedido na vitrine e a loja morge (que deve continuar intacta).
