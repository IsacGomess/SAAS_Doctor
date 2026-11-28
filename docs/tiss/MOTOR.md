# Motor de faturamento SP/SADT

O motor prepara guias a partir de sessões realizadas registradas nas autorizações TISS. Quando o procedimento vem da evolução, a preparação usa a origem clínica confirmada e seus horários. Sessões manuais exigem comprovante registrado e podem receber horários explicitamente informados. A seleção é limitada a 300 sessões por fechamento, distribuídas em lotes de até 50 guias conforme o contrato.

## API

Os caminhos são relativos a `/api/tiss`. A flag `TISS_ENABLED=true`, a sessão, a assinatura do MED1 e as capacidades `tiss.read` e `tiss.billing.manage` são exigidas. Download exige também `tiss.billing.export`. Origin e CSRF protegem os comandos POST.

| Operação | Entrada e resultado |
| --- | --- |
| `POST /lotes/previsao` | Recebe `{ selecao: [{ autorizacaoId, sessoesIds?, dados?, linhas? }] }`. A omissão de `sessoesIds` seleciona as sessões realizadas ainda sem cobrança ou emissão. Retorna guias e lotes resumidos, pendências e `previewToken` se todas as guias forem válidas. A prévia não reserva e sua validade é de 15 minutos. |
| `POST /lotes` | Recebe a mesma `selecao`, `previewToken` e `requestId` UUID. Revalida a seleção e fecha todos os lotes juntos. `201` no fechamento, `200` para reconsulta do mesmo comando, `409` se a prévia, a origem ou a disponibilidade mudou. |
| `GET /lotes`, `GET /lotes/:id` | Listagem paginada e detalhe da emissão. Retorna lote, competência, versão, quantidade, valor, tamanhos e hashes. `id` é o identificador da emissão que contém um ou mais lotes. |
| `GET /lotes/:id/:numero/arquivo` | Devolve o arquivo arquivado conforme o contrato. O ZIP usa um XML por arquivo. O download verifica o SHA-256 e usa nome derivado do número do lote. |

Os dados reaproveitados incluem carteira vigente, paciente, solicitante, credenciais profissionais, unidade executante/CNES, contrato, registro ANS, TUSS e tarifa. A tarifa e o período de faturamento são avaliados na data de cada sessão. Valores usam centavos inteiros. `prazoEnvioDias`, quando configurado, conta dias corridos após a data de execução.

`dados` complementa os campos da guia com `atendimentoRN`, `cboSolicitante`, `dataSolicitacao`, `caraterAtendimento`, `tipoAtendimento`, `indicacaoAcidente`, `regimeAtendimento` e os campos condicionais da operação. O solicitante pode ser explicitamente identificado como o credenciamento e a entidade do contrato via `solicitanteDoContrato`, ou receber `codigoPrestadorSolicitante` e `nomeContratadoSolicitante`. `linhas` permite informar horários da sessão manual, técnica, via de acesso e equipe por `sessaoId`. O cadastro do profissional fornece nome, conselho, UF e número. O CBO e o credenciamento da equipe são explícitos.

Cada regra retorna pendência com código e campo, incluindo autorização/sessão quando identificáveis. Uma pendência bloqueia o fechamento da seleção. Horários da execução assistencial vêm do registro de origem. A versão inicial opera com procedimentos TUSS 22 e sessões registradas em autorização. Contratos com `exigirAssinaturaDigital` ficam bloqueados nesta versão. A assinatura digital, o preparo direto de atendimentos cuja regra dispense autorização, outras despesas e o espelho PDF são extensões.

## Agrupamento, versão e imutabilidade

- O motor mantém uma linha por sessão e só agrega na mesma guia quando autorização, cobertura, contrato e suas revisões permitem. `agruparPorCompetencia` separa os meses. Com a regra desativada, a mesma guia pode preservar diferentes datas e competências. `separarSeriados` separa remessas por classificação declarada. `exigirSeriadoCompleto` exige seleção da série concluída. `guiaUnicaPorAutorizacao` bloqueia seleção parcial ou conflito com a divisão por competência ou revisão. `exigirComprovacao` protege o perfil documental. `permitirValorZero` é explícito na revisão.
- Lotes são separados por destinatário, credenciamento, unidade, entidade, revisão do contrato, versão, formato e regras aplicáveis. A divisão verifica o número de guias e o tamanho real do arquivo. O limite do motor é de 4 MiB por arquivo. O fechamento total respeita o limite de 14 MiB para o documento BSON.
- O XML usa a edição `04.03.00`, literal `4.03.00` no cabeçalho, e bytes ISO-8859-1. O MD5 do epílogo segue os valores textuais na ordem da mensagem. O SHA-256 identifica os bytes arquivados. A geração e a validação usam o XSD do pacote ANS fixado pelo SHA-256. Caracteres incompatíveis geram pendência. [Componente Organizacional 202609, §148](https://www.gov.br/ans/pt-br/assuntos/prestadores/padrao-para-troca-de-informacao-de-saude-suplementar-2013-tiss/PadroTISS_ComponenteOrganizacional_202609.pdf#page=49) · [Pacote oficial de Comunicação](https://www.gov.br/ans/pt-br/assuntos/prestadores/padrao-para-troca-de-informacao-de-saude-suplementar-2013-tiss/PadroTISSComunicao_202511.zip)
- A numeração interna usa uma sequência global persistente, com 20 posições para a guia e 12 para lote e transação. Repetições recuperam os números originais. Tentativas interrompidas podem deixar lacunas. Em implantação junto de emissão externa, a série deve começar em uma faixa acordada com o prestador.
- A transação revalida a prévia, compara as revisões das autorizações e grava o snapshot, os arquivos, as reservas e a autoria. Os índices únicos protegem o comando por clínica e ator e as chaves de cobrança por sessão e execução. Em topologias com transações, toda revisão de contrato ou cobertura e todo fechamento partilham a mesma guarda por clínica. A topologia standalone, confirmada pelo servidor, mantém a revisão simples e bloqueia o fechamento. Na evolução, a transação usa somente um marcador técnico oculto com `timestamps: false` para ordenar o fechamento frente ao cancelamento. A evolução clínica continua sem chamadas para o TISS.
- O snapshot e seus arquivos são selados com AES-256-GCM sob chave externa e vinculados ao ID e à clínica. A consulta lê os bytes originais. Exportação e protocolo são estágios distintos. A reserva TISS impede o registro manual separado da mesma cobrança. Pagamento, protocolo e eventual reapresentação serão vinculados à emissão original.

## Provisionamento local e teste

É preciso um MongoDB com transações para fechar, as coleções e índices de `EmissaoTiss`, `SequenciaEmissaoTiss` e `GuardaEmissaoTiss`, `xmllint` no PATH e `TISS_ARQUIVO_KEY` com 32 bytes aleatórios em Base64, fora do repositório. A chave deve ser compartilhada pelos processos que fecham ou baixam lotes. Os processos que publicam revisões usam a guarda mesmo sem a chave de exportação. A chave da senha da autorização continua separada.

Provisionamento do XSD em diretório novo com o pacote oficial já baixado:

```sh
python3 backend/scripts/preparar-xsd-tiss.py /caminho/PadroTISSComunicao_202511.zip /caminho/xsd-tiss-040300
```

`TISS_XSD_DIR` aponta para esse diretório. O processo confere o checksum dos XSD e valida cópias privadas com resolução de rede desativada.

Teste opt-in, a partir de `backend/`, em terminal com loopback e MongoDB local:

```sh
env -i PATH="$PATH" NODE_ENV=test TISS_TEST_MONGOD=1 TISS_TEST_MONGOD_RS=1 \
  TISS_TEST_TUSS_ZIP="$HOME/Downloads/Padrao_TISS_Representacao_de_Conceitos_em_Saude_202609.zip" \
  TISS_TEST_XSD_ZIP="$HOME/Downloads/PadroTISSComunicao_202511.zip" \
  node --test tests/tissMongo.test.js
```

O teste inicializa o replica set em `127.0.0.1` com diretório temporário próprio, confere o alvo e descarta os dados. As chaves do cenário são sintéticas.
