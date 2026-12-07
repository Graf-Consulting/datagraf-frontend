# Supabase: roles e cotas (v1)

Migrations versionadas do projeto `datagraf`. Toda mudança de schema entra aqui, por PR, e nunca
como SQL solto no dashboard. Os nomes dos arquivos batem com as versões já aplicadas no projeto
remoto (`supabase migration list` mostra as duas colunas iguais).

| Migration                        | O que faz                                                                                                                                                                          |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `…_roles_quotas_schema`          | Tabelas (`user_roles`, `plans`, `user_quotas`, `quota_periods`, `usage_counters`, `usage_events`, `audit_log`, `platform_config`), RLS e seeds dos planos `teste` e `starter-pack` |
| `…_quota_resolution_and_cycles`  | `resolve_effective_limits` (único lugar que calcula limite) e o ciclo mensal ancorado na liberação                                                                                 |
| `…_role_assignment_and_jwt_hook` | `assign_initial_role`, trigger de cadastro e Custom Access Token Hook                                                                                                              |
| `…_backfill_existing_users`      | Papel dos usuários que já existiam, pelo mesmo caminho do trigger                                                                                                                  |
| `…_usage_reservation`            | `reserve_usage` (UPDATE condicional atômico), `confirm_usage`, `refund_usage`, TTL                                                                                                 |
| `…_admin_layer`                  | Funções `admin_*`: validam o admin no banco e gravam `audit_log`                                                                                                                   |
| `…_jobs_and_observability`       | Jobs `pg_cron` (renovação diária e TTL a cada 5 min) e views de uso                                                                                                                |
| `…_no_auto_promotion`            | Todo usuário nasce `cliente`, qualquer que seja o provedor (revisão da Q-14: sem auto-promoção por login Google)                                                                   |
| `…_simulator_access_modes`       | Modos do simulador em `acessos` (`single_pair`, `od_matrix`, `multimodal_alternatives`) e `simulador.sync_max_pares`                                                               |
| `…_simulator_config`             | RPC `simulator_config()` para a API (D34): só `sync_max_pares` e `reservation_ttl_seconds`, só `service_role`                                                                      |

## Regras que não podem ser quebradas

1. **Limite só em `resolve_effective_limits`.** Nenhuma rota, página ou função calcula limite por
   conta própria. Na v2 o ramo de organização entra dentro dela.
2. **Escrita de papel, cota ou plano só pelas funções `admin_*`**, chamadas com o JWT do admin.
   Elas conferem o papel no banco e gravam `audit_log`. Nada de `UPDATE` solto.
3. **Reserva atômica.** O débito é um único `UPDATE … WHERE usadas + :qtd <= limite RETURNING`.
   Nunca ler o saldo e depois escrever.
4. **Banir, nunca deletar.** As FKs para `auth.users` são `ON DELETE RESTRICT`; `usage_events` e
   `audit_log` recusam `DELETE`.
5. **Chaves de limite com janela mensal** (`simulacoes_por_mes`, `consultas_por_mes`). O CI recusa
   chaves com sufixo diário. Se um dia voltar uma janela diária, ela entra como chave nova.

## Contrato para a FastAPI

Chamadas com a service role (`/rest/v1/rpc/...`). `reserve_usage`, `confirm_usage` e `refund_usage`
devolvem JSON com `http_status` lógico; `resolve_effective_limits` e `simulator_config` devolvem os
dados direto.

| Função                                                                                 | Uso                                         | Respostas                                                                                                                       |
| -------------------------------------------------------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `reserve_usage(p_user_id, p_acao, p_modo, p_quantidade, p_idempotency_key, p_linhas?)` | antes de executar                           | 200, 400, 403 (sem papel, banido, fora de `acessos`), 409 (chave de outro usuário), 429 (sem cota ou linhas acima do teto)      |
| `confirm_usage(p_event_id)`                                                            | sucesso                                     | 200 (idempotente), 404, 409 (já estornado)                                                                                      |
| `refund_usage(p_event_id, p_motivo)`                                                   | erro (`erro`) ou cancelamento (`cancelado`) | 200 (idempotente), 404, 409 (já confirmado)                                                                                     |
| `resolve_effective_limits(p_user_id)`                                                  | consulta                                    | limite efetivo, papel e `bypass`                                                                                                |
| `simulator_config()`                                                                   | ler configuração do simulador               | `{ sync_max_pares, reservation_ttl_seconds }` da `platform_config` (defaults 500 e 3600); executável apenas pela `service_role` |

`p_acao`: `simulador` ou `extrator`. `p_modo` do simulador: `single_pair`, `od_matrix` ou
`multimodal_alternatives`. Síncrono ou fila não é modo: a API decide comparando os pares de cálculo
com `sync_max_pares` (lido de `simulator_config()`). Analista e admin passam pelo mesmo ciclo (o
evento é gravado), só sem checagem de limite. Reserva não confirmada volta ao saldo após
`reservation_ttl_seconds` (em `platform_config`, hoje 3600 s; ajustar para 2× o timeout real da
operação).

---

## Runbook de deploy da v1 (ordem obrigatória)

Passos 1 a 3 já foram executados em 30/11/2026.

1. Aplicar as migrations (`supabase db push`, ou já aplicadas).
2. Conferir o backfill: os 6 usuários existentes ficaram `cliente`.
3. **Promover o primeiro admin.** O colaborador `@grafconsulting.com.br` entrou pela Microsoft e
   nasceu `cliente`; sem este passo o projeto fica sem admin e o painel não opera. No SQL Editor:

   ```sql
   select public.admin_set_role(
     (select id from auth.users where email = '<email-do-colaborador>'),
     'admin',
     'primeiro admin (bootstrap)'
   );
   ```

   Pelo SQL Editor não há JWT, então a auditoria registra autor nulo e nota "bootstrap".

4. **Ativar o hook:** Authentication → Hooks → Custom Access Token → função
   `public.custom_access_token_hook`.
5. **Expiração do token:** Authentication → Configuration → Sessions → Access token expiry = `900`.
6. **Secret key no servidor do Next.js** (Vercel): `SUPABASE_SECRET_KEY` (nunca `NEXT_PUBLIC_`).
7. O admin faz logout e login, e valida o token localmente (seção abaixo): `role = admin`,
   `exp_menos_iat = 900`.
8. Abrir `/admin` com ele e conferir que os outros 5 aparecem como `cliente`.

## Validar o token localmente

**Nunca cole um token válido em site de terceiros** (jwt.io incluído): ele vale como credencial
até expirar. Copie o access token (cookie `sb-<ref>-auth-token` ou `session.access_token`) para
uma variável de ambiente e rode, com `pip install pyjwt[crypto]`:

```bash
# token e chave por variável de ambiente, para não ficarem no histórico do shell
read -rs TOKEN && export TOKEN

# Projeto com JWT secret (HS256): Settings → API → JWT secret
read -rs SUPABASE_JWT_SECRET && export SUPABASE_JWT_SECRET
python3 -c 'import jwt, os, json; c = jwt.decode(os.environ["TOKEN"], os.environ["SUPABASE_JWT_SECRET"], algorithms=["HS256"], audience="authenticated"); print(json.dumps({"role": c["app_metadata"].get("role"), "exp_menos_iat": c["exp"] - c["iat"]}))'

# Projeto com chave assimétrica (ES256/RS256): verifica com a chave pública do JWKS
python3 -c 'import jwt, os, json; k = jwt.PyJWKClient("https://ntytzoomkgzsicxhiytg.supabase.co/auth/v1/.well-known/jwks.json").get_signing_key_from_jwt(os.environ["TOKEN"]); c = jwt.decode(os.environ["TOKEN"], k.key, algorithms=["ES256", "RS256"], audience="authenticated"); print(json.dumps({"role": c["app_metadata"].get("role"), "exp_menos_iat": c["exp"] - c["iat"]}))'
```

Saída esperada: `{"role": "admin", "exp_menos_iat": 900}`. Assinatura inválida faz o comando falhar.
Qual dos dois usar depende da signing key do projeto (Settings → JWT Keys).

## Runbook de onboarding de colaborador GRAF

Nenhum login auto-promove: todo usuário nasce `cliente`, seja Google ou Microsoft. O e-mail
corporativo é Microsoft 365, e uma conta Google criada com um endereço `@grafconsulting.com.br`
continua existindo depois que a caixa é apagada, por isso o domínio não basta para promover ninguém.

1. O colaborador faz o primeiro login com a conta Microsoft corporativa.
2. Avisa um admin.
3. O admin abre `/admin`, confere que o e-mail é `@grafconsulting.com.br` e que a pessoa está na
   lista de colaboradores ativos, e muda o papel para `analista` (ou `admin`) com uma nota.
4. A mudança encerra as sessões; o colaborador entra de novo e já vê o papel novo.

Até ser promovido, o colaborador usa a cota do plano `teste`, e o uso fica registrado.

## Runbook de desligamento de colaborador

A sessão aberta sobrevive à perda do e-mail corporativo, então os dois passos são obrigatórios, no
mesmo dia:

1. Desligar a conta no Microsoft 365.
2. Em `/admin`, abrir o usuário e **Banir** (digitar BANIR). O painel desativa no banco, encerra as
   sessões, grava a auditoria e aplica `ban_duration: '876000h'` pela Admin API.

O acesso cai em até 15 minutos (expiração do token); ações administrativas caem na hora, porque
relêem o papel do banco. A conta e o histórico ficam preservados.

## Cliente que não renovou

O ciclo renova sozinho todo mês. Quando o contrato não renova, o admin abre o cliente em `/admin`
e libera o plano `teste`: fecha o ciclo atual (o histórico fica) e abre outro com âncora em hoje.
