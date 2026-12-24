# Direitos do titular: procedimento

Base: LGPD, arts. 18 e 19. **Prazo interno: 15 dias** para a resposta completa. Confirmação simples: imediata, quando possível.

## 1. Canais
- Formulário público `/privacidade/solicitar`: monta um e-mail para suporte@ordenaapp.com.br e **não grava nada** no sistema.
- E-mail direto para suporte@ordenaapp.com.br, com o assunto começando por `[LGPD]`.
- Clientes de uma loja também podem pedir **à própria loja**, que é a controladora e consegue resolver no painel.

## 2. Quem decide
- **Cliente final** (pedido, reserva, comanda, CRM, NEXA): a loja é a controladora. O ORDENA, como operador, **encaminha à loja em até 2 dias úteis** e ajuda tecnicamente. Se a loja não responder em 10 dias, ou se o pedido for de exclusão e a loja estiver inativa, o ORDENA avalia agir como operador, registrando o motivo.
- **Conta do painel** (lojista, equipe, entregador com login): o ORDENA é o controlador e responde diretamente.

## 3. Passo a passo
1. **Registrar** o pedido numa planilha privada de controle (data, canal, tipo, loja e prazo), **sem copiar dados desnecessários**.
2. **Confirmar a identidade** de forma proporcional: responder pelo mesmo e-mail ou WhatsApp usado na loja ou no cadastro. **Não pedir CPF nem foto de documento**, salvo em caso de dúvida séria e com justificativa.
3. **Localizar os dados.** No painel da loja: Clientes ou CRM → perfil. No MASTER: estabelecimento → equipe.
4. **Executar:**
   - **Acesso e portabilidade:** exportação de clientes do CRM (CSV) ou o perfil do cliente; para conta do painel, os dados do perfil e da loja.
   - **Correção:** editar no perfil do cliente, ou a própria pessoa corrige no painel.
   - **Exclusão:** botão "Excluir dados" no perfil do cliente, que chama `erase_customer`. Pedidos, entregas, reservas e comandas ficam **anonimizados** (os valores ficam, para fins contábeis) e o cadastro é apagado.
   - **Revogar marketing:** desmarcar a autorização de marketing no perfil.
   - **Conta do painel:** exclusão manual pelo administrador da plataforma (veja o item 5).
5. **Responder** por escrito, dizendo o que foi feito e o que foi mantido (e por quê, por exemplo uma obrigação fiscal).
6. **Fechar** o registro com a data.

## 4. Limites legítimos
Pode ser mantido o que a lei exige guardar (registros de acesso por 6 meses, documentos fiscais e de cobrança pelo prazo do contador) e o que for necessário para o exercício de direitos. O motivo deve ser explicado ao titular.

## 5. Lacunas conhecidas
- **Exclusão de conta do lojista** ainda é manual, feita pelo admin com apoio do suporte técnico. Proposta: uma função `request_account_deletion` com 30 dias de carência. **Decisão empresarial.**
- Não existe tela de "baixar meus dados" para o lojista. Por enquanto, a exportação é manual pelo suporte.
- O NEXA (fora de produção) precisa de exclusão por número de WhatsApp antes do lançamento.
