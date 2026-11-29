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

Dados de faturamento, catálogo TUSS, XSD e chaves de arquivo continuam com os requisitos do motor. A ativação local provisiona índices e permissões. [Provisionamento do motor SP/SADT](MOTOR.md#provisionamento-local-e-teste)

## Verificação

A suíte passou com 139 testes do backend e 7 do frontend, sem falhas. A execução separada do teste opt-in com MongoDB descartável foi bloqueada pelo sandbox ao abrir a porta de loopback (`EPERM`). Os 22 cenários da rotina de desenvolvimento usaram dados sintéticos e MongoDB simulado. Eles confirmaram rejeição de produção e chaves live antes da conexão, zero gravações em destino divergente, sem as coleções de teste ou com coleções live, preservação da revogação em corrida, isolamento por clínica, idempotência e ativação da flag somente após o provisionamento. O teste do processo padrão confirmou que ele mantém o provisionador fora da inicialização.
