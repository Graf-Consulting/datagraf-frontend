# Supabase: roles e cotas (v1)

Migrations versionadas do projeto `datagraf`. Toda mudança de schema entra aqui, por PR, e nunca
como SQL solto no dashboard. Os nomes dos arquivos batem com as versões já aplicadas no projeto
remoto (`supabase migration list` mostra as duas colunas iguais).

| Migration                           | O que faz                                                                                                                                                                          |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `…_roles_quotas_schema`             | Tabelas (`user_roles`, `plans`, `user_quotas`, `quota_periods`, `usage_counters`, `usage_events`, `audit_log`, `platform_config`), RLS e seeds dos planos `teste` e `starter-pack` |
| `…_quota_resolution_and_cycles`     | `resolve_effective_limits` (único lugar que calcula limite) e o ciclo mensal ancorado na liberação                                                                                 |
| `…_role_assignment_and_jwt_hook`    | `assign_initial_role`, trigger de cadastro e Custom Access Token Hook                                                                                                              |
| `…_backfill_existing_users`         | Papel dos usuários que já existiam, pelo mesmo caminho do trigger                                                                                                                  |
| `…_usage_reservation`               | `reserve_usage` (UPDATE condicional atômico), `confirm_usage`, `refund_usage`, TTL                                                                                                 |
| `…_admin_layer`                     | Funções `admin_*`: validam o admin no banco e gravam `audit_log`                                                                                                                   |
| `…_jobs_and_observability`          | Jobs `pg_cron` (renovação diária e TTL a cada 5 min) e views de uso                                                                                                                |
| `…_no_auto_promotion`               | Todo usuário nasce `cliente`, qualquer que seja o provedor (revisão da Q-14: sem auto-promoção por login Google)                                                                   |
| `…_simulator_access_modes`          | Modos do simulador em `acessos` (`single_pair`, `od_matrix`, `multimodal_alternatives`) e `simulador.sync_max_pares`                                                               |
| `…_simulator_config`                | RPC `simulator_config()` para a API (D34): só `sync_max_pares` e `reservation_ttl_seconds`, só `service_role`                                                                      |
| `…_admin_rpcs_users_plans`          | RPCs da tela de admin: `admin_list_users`, `admin_get_user`, `admin_list_plans`, `admin_unban_user`                                                                                |
| `…_admin_rpcs_audit_usage_contract` | `admin_list_audit`, `admin_list_usage_events`, `admin_set_contract_end_date`                                                                                                       |
| `…_admin_rpcs_config_overview`      | `admin_get_config`, `admin_set_config` (lista fechada de chaves editáveis), `admin_usage_overview`                                                                                 |

Testes SQL das RPCs de admin: [`tests/admin_rpcs_test.sql`](tests/admin_rpcs_test.sql). Rode o arquivo inteiro
como `postgres` (SQL Editor ou `psql`); ele termina em `ROLLBACK` e imprime `TESTES OK`.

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

## Permissões de leitura nas tabelas

As tabelas e views de `public` **não têm `SELECT`** para `anon`, `authenticated` nem `service_role`.
Conferido em 07/12/2026 com `has_table_privilege` (falso nas 12) e `pg_class.relacl`: os três papéis
só têm `TRUNCATE`/`REFERENCES`/`TRIGGER`/`MAINTAIN` (`Dxtm`).

**Origem:** não vem destas migrations. Vem dos _default privileges_ do projeto para objetos criados
por `postgres` em `public` (`pg_default_acl`): tabelas novas recebem só `Dxtm` para os três papéis e
funções novas não recebem `EXECUTE` para ninguém. É a configuração do projeto de não expor tabelas
novas na Data API automaticamente. As migrations de 30/11 foram escritas supondo o padrão antigo
(`SELECT` concedido): só revogam escrita e criam policies de leitura ("own or admin", "admin read")
que hoje nunca são alcançadas. Num projeto com o padrão antigo, as mesmas migrations deixariam o
`SELECT` aberto (filtrado pelas policies), ou seja, o comportamento depende do ambiente.

**Decisão em vigor:** leitura só por RPC `SECURITY DEFINER`. O próprio usuário usa
`my_effective_limits()`, a API usa as RPCs de `service_role` e o painel usa as `admin_*`. Nenhum código
deve depender de `.from('<tabela>')`.

**Para fixar isso em qualquer ambiente** (recomendado, ainda não aplicado), uma migration explícita:

```sql
revoke select on public.user_roles, public.plans, public.user_quotas, public.quota_periods,
  public.usage_counters, public.usage_events, public.usage_rejections, public.audit_log,
  public.platform_config, public.usage_by_period, public.usage_daily, public.usage_health
  from anon, authenticated, service_role;
```

As policies de leitura podem ficar como segunda barreira. Se algum dia for preciso ler direto, o
caminho é o oposto: `grant select on public.<tabela> to authenticated` (nunca para `anon`), e as policies
passam a filtrar.

## Contrato para a tela de admin

Todas as funções `admin_*` seguem o mesmo padrão:

- `security definer`, `search_path = ''`; a primeira linha chama `private.require_admin()`, que lê o
  `auth.uid()` do JWT e relê `user_roles` (admin **ativo**).
- `EXECUTE` só para `authenticated`. O front chama com o client do usuário logado, no servidor:
  `supabase.rpc('<função>', {...})`. Pela `service_role` não funciona, porque sem JWT não há autor
  para a auditoria.
- Escritas gravam `audit_log` com o admin como autor.
- Erros: `42501` não é admin (ou chave não editável), `P0002` não encontrado, `22023` parâmetro
  inválido. Outras regras de negócio (ex.: último admin) vêm como `P0001` com mensagem.
- Listas: `p_limit` entre 1 e 200. Paginação por offset devolve `{ total, rows }`; por cursor devolve
  `{ rows, next_cursor }` (`null` quando acabou; o front só repassa o valor).

| Função                                                                                          | O que faz                                    | Retorno                                                                                                                                                                                                                                                         |
| ----------------------------------------------------------------------------------------------- | -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `admin_list_users(p_busca?, p_role?, p_status?, p_plan_slug?, p_limit=25, p_offset=0)`          | lista com busca por e-mail ou nome           | `{ total, rows: [{ user_id, email, nome, provider, created_at, last_sign_in_at, banned_until, role, status, plan_slug, anchor_date, contract_end_date, period: { id, start, end, counters: [{ chave, usadas, limite }] } }] }`. Plano e ciclo só para `cliente` |
| `admin_get_user(p_target)`                                                                      | detalhe                                      | `{ user, role, status, sessions_ativas, quota, effective_limits, current_period, periods (12), recent_audit (20), plans_disponiveis }`                                                                                                                          |
| `admin_list_plans()`                                                                            | planos                                       | `{ total, rows: [{ slug, nome, ativo, limits, updated_at, clientes }] }`                                                                                                                                                                                        |
| `admin_set_role(p_target, p_role, p_nota?)`                                                     | promove ou rebaixa                           | `{ changed, role }`; encerra as sessões do alvo; não rebaixa o último admin                                                                                                                                                                                     |
| `admin_release_plan(p_target, p_plan_slug, p_overrides={}, p_contract_end_date?)`               | atribui ou troca plano                       | `{ plan, period_id, anchor_date }`; fecha o ciclo atual e abre outro com âncora em hoje                                                                                                                                                                         |
| `admin_set_override(p_target, p_overrides)`                                                     | overrides do cliente                         | limite efetivo novo; substitui o objeto inteiro                                                                                                                                                                                                                 |
| `admin_set_contract_end_date(p_target, p_date, p_nota?)`                                        | só o fim de contrato                         | `{ changed, contract_end_date }`; não mexe em âncora nem ciclo; `null` limpa                                                                                                                                                                                    |
| `admin_update_plan_limits(p_plan_slug, p_limits)`                                               | limites e acessos do plano                   | `{ plan, limits }`; substitui o objeto inteiro                                                                                                                                                                                                                  |
| `admin_ban_user(p_target, p_nota?)`                                                             | desativa e encerra sessões                   | `{ status, sessions_revoked }`; depois o front aplica `ban_duration: '876000h'`                                                                                                                                                                                 |
| `admin_unban_user(p_target, p_nota?)`                                                           | reativa                                      | `{ changed, status }`; idempotente; depois o front aplica `ban_duration: 'none'`                                                                                                                                                                                |
| `admin_revoke_sessions(p_target)`                                                               | encerra sessões                              | `{ sessions_revoked }`                                                                                                                                                                                                                                          |
| `admin_list_audit(p_target?, p_actor?, p_acao?, p_from?, p_to?, p_limit=50, p_cursor?)`         | auditoria                                    | `{ rows: [{ id, created_at, acao, actor_id, actor_email, target_user_id, target_email, before, after, nota }], next_cursor }`                                                                                                                                   |
| `admin_list_usage_events(p_target?, p_from?, p_to?, p_acao?, p_status?, p_limit=50, p_cursor?)` | eventos de uso; exige `p_target` ou `p_from` | `{ rows: [{ id, user_id, email, acao, modo, quantidade, status, role_snapshot, quota_period_id, reserved_at, confirmed_at, refunded_at, refund_reason }], next_cursor }`                                                                                        |
| `admin_get_config()`                                                                            | `platform_config`                            | `{ total, rows: [{ key, value, updated_at, editavel }] }`                                                                                                                                                                                                       |
| `admin_set_config(p_key, p_value, p_nota?)`                                                     | edita uma chave editável                     | `{ changed, key, value }`. Editáveis: `simulador.sync_max_pares` (1 a 100000), `reservation_ttl_seconds` (60 a 86400), `default_plan_slug` (plano ativo)                                                                                                        |
| `admin_usage_overview(p_from, p_to)`                                                            | painel de uso, até 92 dias                   | `{ from, to, daily, health, top_users }`                                                                                                                                                                                                                        |

`my_effective_limits()` (qualquer usuário logado) devolve `role` e `status` relidos do banco; é o que o
front usa para conferir se a pessoa é admin, já que não lê `user_roles`.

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

## Reativar um usuário banido

1. Em `/admin`, abrir o usuário e **Reativar** com uma nota (motivo). O painel chama
   `admin_unban_user` (status `ativo`, auditado) e depois a Admin API com `ban_duration: 'none'`.
2. Se o usuário era colaborador, a conta Microsoft 365 precisa ter sido reativada antes.
3. O usuário entra de novo; o papel que ele tinha antes do banimento continua o mesmo.

## Cliente que não renovou

O ciclo renova sozinho todo mês. Quando o contrato não renova, o admin abre o cliente em `/admin`
e libera o plano `teste`: fecha o ciclo atual (o histórico fica) e abre outro com âncora em hoje.
