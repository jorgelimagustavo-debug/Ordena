# Política de Segurança da Informação

> **RASCUNHO v0.1 — não vigente.** Descreve as medidas que existem hoje. **O ORDENA não possui certificação de segurança** (como ISO 27001 ou SOC 2) e não afirma possuir.

## 1. Princípios
Coletar só o necessário, separar os dados de cada estabelecimento, dar a cada pessoa só o acesso de que ela precisa e registrar as ações administrativas.

## 2. Medidas técnicas em uso
- **Conexão criptografada (HTTPS)** em todo o site.
- **Isolamento entre estabelecimentos no banco de dados:** cada tabela tem regras de acesso por linha (RLS). Uma loja não lê os dados de outra, mesmo que alguém tente chamar o sistema diretamente.
- **Permissões por função:** dono, gerente, atendente, garçom, cozinha e entregador veem só o que a função permite. O controle é feito no banco, não apenas na tela.
- **Senhas:** guardadas só em forma cifrada pelo provedor de autenticação. A equipe do ORDENA não consegue ver senhas.
- **Chaves administrativas** ficam só no servidor e nunca vão para o navegador nem para o código público.
- **Pagamentos:** os dados de cartão são digitados no Mercado Pago. Os avisos de pagamento são conferidos por assinatura digital.
- **Arquivos:** os arquivos de importação ficam em área privada; só as imagens do cardápio são públicas.
- **Registro de auditoria** das ações sensíveis (equipe, planos, exclusões e exceções), sem gravar dados pessoais desnecessários.
- **Testes automáticos** das regras de acesso a cada mudança no banco, em ambiente isolado e sem dados reais.
- **Inteligência artificial:** envia só o necessário, com proteção contra instruções maliciosas e lista fechada de ações permitidas.

## 3. Medidas em implantação
[PENDENTE — itens do checklist de lançamento]
- Ativar a proteção contra senhas vazadas no provedor de autenticação.
- Passar a política de segurança de conteúdo (CSP) do modo de observação para o modo bloqueante.
- Definir os prazos de guarda dos registros de auditoria.
- Verificação em duas etapas para administradores da plataforma.

## 4. Fornecedores
Hospedagem e banco de dados em provedores de nuvem reconhecidos (Supabase, na região de São Paulo, e Vercel). Avaliamos as práticas de segurança e os termos de tratamento de dados de cada um.

## 5. Como relatar uma vulnerabilidade
Escreva para suporte@ordenaapp.com.br com o assunto "Segurança". Pedimos que:
- não acesse, altere nem apague dados de terceiros;
- não faça ataques de negação de serviço nem testes automatizados em massa;
- dê um prazo razoável para a correção antes de divulgar.

Responderemos o recebimento em até [PENDENTE: 5] dias úteis. Não há programa de recompensa.

## 6. Incidentes
Temos um procedimento interno de resposta a incidentes. Quando um incidente puder causar risco ou dano relevante, comunicamos a ANPD e os afetados no prazo da regulamentação (Resolução CD/ANPD nº 15/2024) e avisamos os estabelecimentos envolvidos.

## 7. Responsabilidade compartilhada
O estabelecimento também cuida da segurança: senhas fortes, contas individuais para a equipe, retirada do acesso de quem sai e aparelhos protegidos.
