# TISS no desenvolvimento

O `npm run dev` do backend pode habilitar o TISS e provisionar a concessão de uma conta administrativa na base de testes já usada pelo MED1. O frontend usa seu comando de desenvolvimento habitual. As variáveis existentes de MongoDB, Stripe, sessão e origem continuam no `.env` do backend.

## Perfil local

Preencha uma vez o arquivo `backend/.env.tiss.local`. O Git ignora esse arquivo. Informe apenas o host e o nome exato de um banco separado do banco de produção, além do e-mail já cadastrado na base de testes.

```dotenv
TISS_DEV_ENABLED=true
TISS_DEV_MONGO_HOST=cluster-de-testes.exemplo.mongodb.net
TISS_DEV_MONGO_DB=nome_do_banco_de_testes
TISS_DEV_ADMIN_EMAIL=administrador@exemplo.invalid
```

Para uma conexão `mongodb+srv`, informe o hostname SRV. Em uma conexão direta, informe o host e a porta, como `127.0.0.1:27017`. Se a URI lista vários hosts, use os mesmos pares separados por vírgula. Use `NODE_ENV=development` no backend. Quando ausente, o comando de desenvolvimento assume esse valor para o perfil. As chaves Stripe `sk_test_` e `rk_test_` são aceitas.

Inicie o backend e o frontend com `npm run dev`. Entre como o usuário configurado. **Dashboard → Faturamento TISS** aparece após o servidor validar a sessão, o vínculo com a clínica, uma assinatura de teste `active` ou `trialing` e a concessão. O acesso ao contexto pode ser conferido em `GET /api/tiss/contexto`.

O perfil confere o host e o nome do banco definidos na URI antes de conectar. Destinos remotos exigem TLS com validação de certificado e hostname. Depois de conectar, verifica o banco efetivo e consulta o primário. Exige as coleções `subscriptions` e `processed_webhook_events`, já criadas pelo MED1 ao rodar com Stripe de teste, e recusa qualquer coleção de cobrança com sufixo `_live` usada pelo MED1. Somente depois de identificar uma conta administrativa ativa e sua clínica existente a rotina prepara os índices declarados do TISS e faz upsert das cinco capacidades para o par clínica e usuário. A reexecução mantém uma concessão. Uma revogação explícita continua valendo. [TLS no driver MongoDB](https://www.mongodb.com/docs/drivers/node/current/security/tls/)

A conexão já verificada é reaproveitada pelo servidor. A inicialização padrão `npm start` usa `src/server.js` e segue a flag `TISS_ENABLED` e as concessões explícitas. O perfil local é processado exclusivamente por `npm run dev`. Para desligar a ativação automática, use `TISS_DEV_ENABLED=false` e reinicie o backend. As concessões já gravadas continuam sujeitas às regras do módulo.

## Catálogo de operadoras e recursos do motor

Depois que o perfil verifica o destino de testes e provisiona as permissões, o backend consulta o relatório público de operadoras ativas da ANS (CADOP). O relatório é atualizado na inicialização quando a última consulta bem-sucedida tem pelo menos 24 horas. O backend preserva os seis dígitos do registro ANS, atualiza a operadora com o mesmo identificador e desativa as entradas anteriormente importadas que saíram do relatório. Os vínculos históricos continuam consultáveis por clínica. A aplicação mantém as operadoras já disponíveis se a consulta falhar. [Diretório oficial de operadoras ativas da ANS](https://dadosabertos.ans.gov.br/FTP/PDA/operadoras_de_plano_de_saude_ativas/)

Em Configurações, abra **Convênios**, pesquise pelo nome ou registro ANS e vincule a operadora diretamente à clínica. A operação requer permissão de configuração e reaproveita registros compatíveis da própria clínica. Depois do vínculo, o contrato pode ser cadastrado. Se a rede bloquear o download e o catálogo estiver vazio, baixe o CSV oficial e informe seu caminho no perfil local. [Relatório CADOP da ANS](https://dadosabertos.ans.gov.br/FTP/PDA/operadoras_de_plano_de_saude_ativas/Relatorio_cadop.csv)

O relatório oficial usa a coluna `REGISTRO_OPERADORA`. O importador aceita também `REGISTRO_ANS` para compatibilidade com arquivos anteriores.

O backend também procura em Downloads o ZIP oficial TUSS 202609 e o ZIP de comunicação 202511. Com Python 3 disponível, publica a tabela 22 após verificar a edição e a quantidade de termos e prepara o XSD 04.03.00 em cache privado. A emissão usa o `xmllint` e o XSD conferido. Informe caminhos diferentes no perfil local quando necessário. [Provisionamento do motor SP/SADT](MOTOR.md#provisionamento-local-e-teste)

```dotenv
TISS_DEV_ANS_CSV=/caminho/Relatorio_cadop.csv
TISS_DEV_ANS_ATUALIZAR=true
TISS_DEV_TUSS_ZIP=/caminho/Padrao_TISS_Representacao_de_Conceitos_em_Saude_202609.zip
TISS_DEV_XSD_ZIP=/caminho/PadroTISSComunicao_202511.zip
```

As quatro opções são facultativas. Retire o caminho do CSV após o uso para voltar à consulta direta à ANS. Use `TISS_DEV_ANS_ATUALIZAR` quando precisar antecipar a atualização. Os valores explícitos de `TISS_XSD_DIR`, `TISS_ARQUIVO_KEY` e `TISS_AUTORIZACAO_KEY` têm prioridade. Para um destino de testes sem material cifrado, o perfil gera as chaves faltantes em arquivos com permissão `0600` na pasta ignorada `backend/.cache/tiss-dev/`, separados pelo destino. Guarde as chaves locais para manter o acesso às emissões e autorizações cifradas. Em um banco de testes com dados cifrados anteriores, informe a chave original se ela estiver ausente no cache.

As falhas de preparação geram mensagens no terminal e permitem que o backend inicie. A importação do catálogo global ocorre na rotina de manutenção do perfil verificado. A API de clínica oferece busca e vinculação.

## Verificação

Após iniciar o backend com `npm run dev`, use **Minha Clínica → Dados do prestador para o TISS → Convênios** e busque por `323080` para conferir a GEAP. Na sessão local autenticada, `GET /api/tiss/tuss/22` lista as edições publicadas da tabela 22. O ZIP da edição `202609` contém 5.969 termos. Use **Contratos e tarifas** para pesquisar os procedimentos.

Os testes da rotina de desenvolvimento usam dados sintéticos e MongoDB simulado. Verificam o bloqueio de chaves live, host ou base divergente, ausência dos marcadores de teste, marcadores de produção e revogação de concessão. Cobrem publicação idempotente do catálogo, consulta por clínica e uso da flag somente após o provisionamento. O processo padrão continua fora desse provisionamento. Os resultados atualizados e o comando para o MongoDB e Safari reais estão no [roteiro operacional](OPERACAO.md#e2e-com-mongodb-real).
