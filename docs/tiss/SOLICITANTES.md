# Solicitantes na guia SP/SADT do MED1

## Matriz normativa

Escopo desta matriz: faturamento SP/SADT, troca do prestador executante com a operadora, Comunicação 04.03.00. Conferência em 06/12/2026 no componente Conteúdo e Estrutura 202511, planilha oficial nas abas **loteGuias** e **Guia de SP SADT**, no Organizacional 202609 e nos XSD `tissGuiasV4_03_00.xsd`, `tissComplexTypesV4_03_00.xsd` e `tissSimpleTypesV4_03_00.xsd`. [Edição oficial e pacotes da ANS](https://www.gov.br/ans/pt-br/assuntos/prestadores/padrao-para-troca-de-informacao-de-saude-suplementar-2013-tiss/padrao-tiss-setembro-2026)

| Campo da guia | Obrigatoriedade | Tratamento no MED1 |
| --- | --- | --- |
| 13. Código do contratado solicitante na operadora | Obrigatório na legenda e na mensagem `loteGuias`, até 14 caracteres. O XSD do tipo genérico do contratado admite escolha com CPF ou CNPJ. | O fluxo SP/SADT segue a regra do código da operadora indicada na legenda. Se o solicitante deixou de informar o código e é diferente do executante, a declaração explícita permite `99999999999999`. Para o mesmo contratado, o código vem do contrato selecionado. |
| 14. Nome do contratado solicitante | Obrigatório, até 70 caracteres. Nome civil, razão social ou nome fantasia, segundo o prestador identificado. | Usa o cadastro contratual se for o mesmo prestador ou o nome informado a partir do documento. O nome do executante fica separado. |
| 15. Nome do profissional solicitante | Condicionado a o contratado solicitante ser pessoa jurídica. O elemento `nomeProfissional` tem `minOccurs="0"` no XSD. | O cadastro de pessoas externas pede o nome para identificação e reutilização. O MED1 inclui o nome quando conhecido. |
| 16. Conselho profissional | Obrigatório. TUSS 26 e tipo `dm_conselhoProfissional`. | Seleção pelo domínio. Em Outros Conselhos, o cadastro identifica também o conselho real, preservado no snapshot. |
| 17. Registro no conselho | Obrigatório. Até 15 caracteres no XSD. | Mantém o número informado, incluindo zeros à esquerda. |
| 18. UF do conselho | Obrigatória. TUSS 59 e tipo `dm_UF`. | A sigla informada é codificada pelo domínio, inclusive EX se for o caso. |
| 19. CBO do solicitante | Obrigatório. TUSS 24, seis dígitos e tipo `dm_CBOS`. | Pesquisa por nome ou código na edição 202609. A emissão confere a ocupação na data da solicitação e contra o XSD da comunicação. A exceção usa uma justificativa explícita na autorização quando o CBO do externo não pôde ser obtido. |
| Nome do conselho quando se usa Outros, justificativa e identidade interna | Dados locais de cadastro e auditoria. | O XML recebe apenas os elementos previstos no XSD. Para o CBO excepcional, o código segue no XML e a justificativa segue no snapshot cifrado. |

O código `999999` consta na tabela 24. A ANS restringe seu uso à hipótese excepcional de o prestador executante não conseguir obter o CBO do solicitante, na troca prestador–operadora. O MED1 usa a exceção somente no grupo de solicitante de SP/SADT, com declaração do operador e quando nenhum CBO real está disponível. O código fica fora dos resultados de ocupação e é rejeitado no grupo executante. [Componente Organizacional 202609, item 265](https://www.gov.br/ans/pt-br/assuntos/prestadores/padrao-para-troca-de-informacao-de-saude-suplementar-2013-tiss/PadroTISS_ComponenteOrganizacional_202609.pdf#page=71) · [FAQ IDSS da ANS](https://www.gov.br/ans/pt-br/assuntos/informacoes-e-avaliacoes-de-operadoras/FAQ_IDSS_anobase_2024_vf_site_CORRIGIDO.pdf#page=12)

## Particularidades das operadoras

- **GEAP** documenta a digitação conforme a definição ANS, a validação estrutural da remessa e um fluxo próprio para tratamento seriado. Separei as regras do portal do conteúdo do XML. O manual público consultado não confirmou uma exigência distinta para CBO, conselho ou UF do solicitante. [Manual do prestador](https://www.geap.org.br/wp-content/uploads/Manual-do-Prestador-TMS_V3_15_08_2024_com_recurso_glosa.pdf) · [Orientação sobre tratamento seriado](https://www.geap.org.br/comunicado/faturamento-de-guias-sadt-tratamento-seriado/)
- **Bradesco Saúde** publica um checklist para referenciados com orientações específicas sobre a carteirinha, o credenciamento e o documento de faturamento. As marcações são de um formulário mais antigo e não comprovam limites atuais para os campos do solicitante no XML 04.03.00. A aceitação dos códigos excepcionais no portal e eventuais regras adicionais do contrato permanecem para homologação com cada operadora. [Checklist público da Bradesco Saúde](https://www3.bradescoseguros.com.br/upload/br/saude/Check%20List%20Ref%20vs13.pdf#page=3)

## Operação e histórico

Em **Convênios e autorizações**, no paciente ou no prontuário, selecione o tipo de solicitante. O registro externo pede inicialmente o nome e pode receber os demais dados depois. A reutilização usa conselho, UF e registro dentro da clínica. Para cadastros parciais sem essa identidade, a busca permite seleção explícita sem fundir homônimos. Completar o cadastro acrescenta somente dados que estavam em branco e registra o ator e a revisão do cadastro. O registro fica em uma coleção TISS, independente de usuários, assinatura comercial e agenda.

A autorização preserva as credenciais conhecidas no momento do cadastro. A preparação pode completar lacunas usando o cadastro no mesmo tenant. Cada emissão consolidada mantém o solicitante, o executante e os dados do prestador no snapshot cifrado já existente. Autorizações anteriores continuam registradas com o membro de origem. A conferência aponta os campos faltantes antes do fechamento.

O perfil local autorizado do TISS inclui os índices de `tiss_solicitantes_externos` no provisionamento regular. O catálogo CBO está versionado em `tiss.cbo.json`, com 168 termos extraídos da aba Tab 24 da planilha de demais terminologias. O script `backend/scripts/preparar-tuss24.py` confere o SHA-256 do mesmo pacote oficial usado na TUSS 22 e reproduz o JSON sem conexão com o MongoDB. [Jornada E2E e comando de validação](OPERACAO.md#e2e-com-mongodb-real)

## Verificação

Passaram 58 testes direcionados de rotas, emissão e executor Playwright, incluindo validação de XML externo pelo XSD 04.03.00, isolamento, reutilização, cadastro parcial e uso excepcional do CBO. O build e o lint dos componentes TISS passaram. A jornada real anterior continua registrada em [Refinamento](REFINAMENTO.md). A versão ampliada do Playwright foi interrompida antes de iniciar o MongoDB descartável por `listen EPERM` em loopback e aguarda confirmação no Mac.

Na execução real registrada em `backend/.cache/tiss-e2e/falha-a38ukt`, as 12 etapas operacionais passaram, incluindo solicitantes internos, externos completos e parciais, fechamento, download, hash e XSD. O login da segunda clínica retornou HTTP 200. O contexto confirmou clínica distinta com as mesmas permissões, e os cadastros consultados estavam vazios. A aba Lotes foi aberta, mas o GET de lotes retornou HTTP 429 do limite geral de 500 requisições por IP em 15 minutos. A captura mostra o estado de erro de carregamento, sem lotes de outra clínica exibidos. A consulta do servidor usa o `clinicaId` da sessão autenticada na listagem e no download.

O E2E passou a abrir Pacientes e Faturamento pelos links do Dashboard, mantendo a mesma sessão e evitando recargas completas. O Chromium agora exige HTTP 200 no GET disparado pela aba Lotes antes de verificar o estado vazio. Os quatro HTTP 404 do acesso cruzado continuam obrigatórios. Passaram 14 regressões de emissão e Playwright, incluindo a listagem com lote apenas na clínica de origem. O aceite integral permanece pendente de nova execução real. [Comando para repetir no Mac](OPERACAO.md#e2e-com-mongodb-real)

### Nova execução real e transição da segunda clínica

A execução `falha-hLLiQ2` voltou a concluir as 12 etapas operacionais. O contexto e a captura mostram o Dashboard da **Clínica Isolada E2E**, viewport restaurado a 1440 × 900, menu lateral aberto e link **Pacientes** visível. O POST de login saiu sem cookies da primeira sessão e retornou 200. O GET de contexto confirmou clínica diferente com as mesmas capacidades, e as listas de convênios, vínculos e solicitantes externos retornaram 200 e vazias. Nenhum GET da lista de pacientes ou de lotes foi disparado na segunda clínica, pois o clique em Pacientes falhou antes da navegação. O trace não registra HTTP 429 nessa tentativa; o último cabeçalho do limitador geral indicava 22 requisições disponíveis.

O DOM contém um `NavLink` com `href="/dashboard/patients"`, título **Pacientes**, um ícone Bootstrap e um `span` com o rótulo. O Playwright considera o conteúdo de `::before` ao calcular nomes acessíveis. O ícone fornece um glifo nesse pseudo-elemento, enquanto o seletor anterior exigia o nome exato sem o ícone. A alternativa pelo título intersectava o contêiner do menu em vez do link descendente. A aba Lotes tem destino explícito em `aria-controls="tiss-painel-lotes"`. A automação usa papel e `href` para os links e papel e `aria-controls` para a aba. Nenhuma alteração foi necessária no MED1.

#### Requisições observadas

O trace registrou 434 respostas de API na execução. Os endpoints mais frequentes foram CSRF (54), assinatura (44), clínica (36), usuário (32), vínculos TISS (21), contratos (17), faturadoras (17) e unidades executantes (16). O contador do servidor pode incluir solicitações interrompidas que o trace não contabiliza como respostas. Após o início do último login, houve 28 respostas, todas HTTP 200.

| Endpoint na segunda clínica | Respostas |
| --- | ---: |
| GET /api/clinics/me | 5 |
| GET /api/users/csrf-token | 5 |
| GET /api/users/me | 4 |
| GET /api/billing/subscription | 4 |
| GET /api/tiss/contexto | 2 |
| GET /api/reports/dashboard-summary | 2 |
| GET /api/reports/plans-weekly | 2 |
| POST /api/users/login | 1 |
| GET /api/convenios/list | 1 |
| GET /api/tiss/convenios/vinculos | 1 |
| GET /api/tiss/autorizacoes/solicitantes-externos | 1 |

As repetições concentram-se na inicialização de sessão, clínica e assinatura e são compatíveis com múltiplos consumidores desses dados e com o Strict Mode do Vite em desenvolvimento. A abertura de Faturamento na etapa 10 também fazia uma recarga que produziu 15 respostas de API antes da primeira consulta de lotes, incluindo 13 de inicialização do Dashboard. Essa abertura agora usa o link real na sessão já montada. A navegação da segunda clínica segue o mesmo padrão.

#### Condições de aceite

A jornada exige HTTP 200 do login e do contexto da segunda clínica, identidade distinta com as mesmas permissões, três cadastros vazios, a rota de Pacientes com GET 200 e a lista vazia, a rota de Faturamento com GET 200 de lotes e o histórico vazio. Depois exige HTTP 404 para autorização, contrato, download do XML e alteração do agendamento da primeira clínica. O Playwright observa as requisições disparadas pela interface; no Safari o proxy da fixture confirma seus status. Os timeouts e os limites permanecem os mesmos.

Passaram 15 regressões dos executores e a regressão de fechamento e isolamento da listagem com XSD oficial. O aceite integral permanece pendente porque a nova tentativa no sandbox foi interrompida em `listen EPERM`, antes de iniciar o MongoDB. [Comando para repetir no Mac](OPERACAO.md#e2e-com-mongodb-real)
