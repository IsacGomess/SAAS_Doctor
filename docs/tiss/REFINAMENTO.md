# Refinamento operacional do MED1 TISS

## Evidência da jornada anterior

O mantenedor executou a jornada real no Safari com o frontend e o backend do MED1 e MongoDB descartável em replica set. As 12 etapas foram concluídas em 38,469 segundos, com um teste aprovado, zero falhas e zero ignorados. A jornada verificou a exportação XML contra o XSD oficial, a rejeição de cobrança duplicada e o isolamento entre clínicas com as mesmas permissões. Essa evidência corresponde à versão anterior a este refinamento.

## Fluxo em revisão

```mermaid
flowchart LR
  A[Dados da clínica] --> B[Convênios da clínica]
  B --> C[Contratos e tarifas]
  B --> D[Cobertura e carteirinha]
  C --> E{Elegível na data do atendimento}
  D --> E
  E -->|Sim| F[Autorização e agendamento]
  E -->|Pendência| G[Orientar correção na origem]
  F --> H[Procedimento confirmado]
  H --> I[Conferência e fechamento]
```

O faturista precisa distinguir a operadora ANS do convênio da clínica, ver os contratos pelo nome e concluir a configuração em três grupos. A recepção precisa salvar a carteirinha mesmo quando o contrato ainda está em preparação. O prontuário continua exigindo a assinatura clínica. O visual usa as tabelas, campos compactos, avisos e painéis do MED1. A seção **Contratos e tarifas** mostra o estado da vigência e os procedimentos disponíveis por nome e código.

| Estado | Evidência esperada |
| --- | --- |
| Carregando | Consulta e gravação sinalizadas com ações estáveis. |
| Vazio | Cada grupo indica o primeiro cadastro necessário. |
| Erro | Aviso imediatamente acima da ação, campo apontado e valores preservados. |
| Parcial | Cobertura salva e dependência financeira visível no planejamento. |
| Sucesso | Convênio vinculado, contrato publicado ou rascunho salvo com continuidade. |
| Permissão | Ações disponíveis conforme capacidades e escopo efetivo no servidor. |

Conferir as larguras de desktop `1440x900`, tablet `768x1024` e celular `390x844`. Verificar nomes longos, teclado, foco, toque e formulários com erro. A evidência visual anterior está no [roteiro operacional](OPERACAO.md#e2e-com-mongodb-real).

## Causas e decisões

- `ClinicService.create` incluía Unimed, Bradesco Saúde, Amil, SulAmérica, Cassi e Golden Cross para cada clínica. A listagem já consultava os convênios legados pelo `clinicaId`. O seed deixou de popular clínicas novas. Os cadastros anteriores continuam utilizáveis. A alteração de estado de um convênio passou a usar o escopo da clínica tanto na leitura quanto na gravação.
- A seção **Convênios** pesquisa o CADOP e reutiliza o vínculo ou convênio compatível da clínica. O registro ANS distingue operadoras homônimas. Os contratos continuam vinculados ao contexto comercial da própria clínica.
- `202609` identifica uma edição TUSS, enquanto um código de procedimento tem oito dígitos. A busca considera a data, o código ou o nome e distingue catálogo ausente, código ausente e código fora de vigência. `50000144` corresponde a Consulta ambulatorial em fisioterapia no pacote oficial usado no teste. A API escolhe uma edição publicada pela competência quando a revisão ainda não fixa uma edição e valida a vigência de cada termo.
- A trava de 02/12/2026 vinha do atributo HTML `min` e da regra de iniciar revisões a partir da data da anterior. As datas são civis e o padrão de preenchimento usa `America/Recife`. Um rascunho é uma revisão preservada no histórico e fica fora do cálculo financeiro. A publicação pode corrigir o início antes de haver movimento no recorte. O fechamento e as revisões usam a mesma guarda MongoDB por clínica. O motor preserva lotes arquivados e considera a competência mensal dos mesmos na proteção retroativa. A anotação manual de cobrança já efetuada disputa a guarda e sua realização é identificada pelo ID da sessão.
- O cadastro da cobertura exigia uma revisão vigente do contrato no dia em que começava a cobertura. A carteira agora pode ser cadastrada com um convênio da própria clínica e um contrato pendente. A identificação interna é gerada quando omitida. Planejamento e emissão conferem o vínculo, a data e a configuração; a guia continua dependendo de tarifa válida e do procedimento TUSS vigente. Autorizações já emitidas preservam sua referência contratual.
- Validações nativas e rejeições do servidor exibem aviso junto à ação e associam os campos conhecidos a mensagens em português. Formulários preservam os valores digitados. A configuração usa a identidade, os componentes e os padrões responsivos do MED1.

O CADOP validado tem 1.101 registros únicos. O ZIP oficial TUSS 22 da edição 202609 tem 5.969 termos. Os importadores e a publicação idempotente no perfil local verificado continuam compartilhados entre clínicas. [Perfil de desenvolvimento](DESENVOLVIMENTO.md)

## Verificação deste refinamento

Passaram 174 testes de backend e 9 de frontend, lint dos arquivos React envolvidos, build isolado do frontend e a validação XSD da suíte. Três testes de backend são opt-in. O novo E2E usa o CSV oficial CADOP, o ZIP oficial TUSS e registros clínicos sintéticos. Ele cobre vínculo sem duplicidade, rascunho, busca TUSS por nome e código, correção retroativa, carteirinha pendente, bloqueio após fechamento e a grade nos três tamanhos, além da jornada existente.

O sandbox retornou `listen EPERM` em `127.0.0.1` antes de iniciar a jornada e na porta 4517 do Plan Canvas. A nova aceitação real, a inspeção integral de acessibilidade e a verificação visual nas três larguras aguardam execução externa. Um ensaio de interface com transporte simulado verificou no Safari o alerta acima do botão de repetição do fechamento e o reaproveitamento da chave idempotente. Essa verificação complementa a regressão. [Comando da jornada real](OPERACAO.md#e2e-com-mongodb-real)

Foram usadas as skills instaladas `ecc:frontend-design-direction`, `ecc:plan-canvas`, `ecc:agent-introspection-debugging`, `ecc:security-review` e `ecc:e2e-testing`. Os agentes `convenios_refinamento`, `busca_tuss` e `feedback_operacional` cuidaram dos fluxos independentes. A revisão de segurança de contratos e cobertura identificou pontos de vigência e concorrência corrigidos na integração.

## Validação manual no VS Code

1. Inicie `npm run dev` nos diretórios `backend` e `frontend` com o perfil de testes já configurado. [Perfil local](DESENVOLVIMENTO.md)
2. Em **Minha Clínica → Dados do prestador para o TISS**, confira os três grupos. Em **Convênios**, pesquise **323080**, selecione GEAP e vincule. Repita a busca para conferir o vínculo já existente e abra **Ver contratos**.
3. Em **Contratos e tarifas**, salve um rascunho. Busque **Consulta ambulatorial em fisioterapia** ou **50000144**, escolha o procedimento, informe o valor e publique. Em um contrato de teste sem faturamentos, abra a revisão e antecipe a data inicial. Confira as duas versões no histórico.
4. Em **Pacientes → Convênios e autorizações**, salve a carteirinha de um convênio sem contrato e deixe o fim da cobertura em branco. Confira a pendência na agenda por convênio e repita com o contrato elegível. Em uma tela estreita, tente confirmar com um campo obrigatório em branco e confira a mensagem acima da ação e junto ao campo.

A jornada automatizada do Mac usa um MongoDB descartável e não herda o ambiente do VS Code. [Comando do Safari e MongoDB](OPERACAO.md#e2e-com-mongodb-real)
