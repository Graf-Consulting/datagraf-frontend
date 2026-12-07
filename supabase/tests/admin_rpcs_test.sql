-- Testes das RPCs de admin (migrations 20261207200830, 20261207200926, 20261207201008)
--
-- Como rodar: SQL Editor do Supabase ou psql como postgres, o arquivo inteiro. Roda numa transação
-- e termina em ROLLBACK: nada fica gravado. Sucesso = NOTICE "TESTES OK"; falha = erro "FALHOU ...".
-- Precisa de pelo menos um admin ativo e um cliente no banco.
--
-- Simula as chamadas como o PostgREST faz: SET ROLE (anon/authenticated) + request.jwt.claims.

begin;

-- Executa p_sql; se p_code for null espera sucesso, senão espera exatamente esse SQLSTATE.
create function pg_temp.expect(p_label text, p_sql text, p_code text default null) returns void
language plpgsql as $f$
begin
  execute p_sql;
  if p_code is not null then
    raise exception 'FALHOU %: esperava erro %, mas passou', p_label, p_code using errcode = 'XX001';
  end if;
exception
  when sqlstate 'XX001' then raise;
  when others then
    if p_code is not null and sqlstate = p_code then return; end if;
    raise exception 'FALHOU %: sqlstate % (%)', p_label, sqlstate, sqlerrm using errcode = 'XX001';
end $f$;

-- Troca o papel e o JWT da "requisição"
create function pg_temp.act_as(p_role text, p_uid uuid default null) returns void
language plpgsql as $f$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims',
    case when p_uid is null then '' else jsonb_build_object('sub', p_uid, 'role', p_role)::text end, true);
  if p_role is not null then
    execute format('set local role %I', p_role);
  end if;
end $f$;

do $test$
declare
  v_admin uuid;
  v_cli   uuid;
  v_r     jsonb;
  v_n     integer;
  v_fn    text;
  v_calls text[] := array[
    'select public.admin_list_users()',
    'select public.admin_get_user(''00000000-0000-0000-0000-000000000000'')',
    'select public.admin_list_plans()',
    'select public.admin_unban_user(''00000000-0000-0000-0000-000000000000'')',
    'select public.admin_list_audit()',
    'select public.admin_list_usage_events(p_from => now())',
    'select public.admin_set_contract_end_date(''00000000-0000-0000-0000-000000000000'', null)',
    'select public.admin_get_config()',
    'select public.admin_set_config(''simulador.sync_max_pares'', ''600'')',
    'select public.admin_usage_overview(current_date, current_date)'
  ];
begin
  select user_id into v_admin from public.user_roles where role = 'admin' and status = 'ativo' limit 1;
  select user_id into v_cli   from public.user_roles where role = 'cliente' order by created_at limit 1;
  if v_admin is null or v_cli is null then
    raise exception 'FALHOU pré-condição: precisa de um admin ativo e um cliente';
  end if;
  -- usuários com '%' no e-mail (esperado da busca com curinga escapado), lido antes de trocar o papel
  select count(*) into v_n from auth.users where email like '%\%%';
  -- 3 eventos sintéticos do cliente para testar a paginação por cursor (desfeitos no rollback)
  insert into public.usage_events (user_id, acao, modo, quantidade, role_snapshot, expires_at, idempotency_key, reserved_at)
  select v_cli, 'simulador', 'single_pair', 1, 'cliente', now() + interval '1 hour',
         'teste-admin-rpcs-' || g, now() - make_interval(mins => g)
  from generate_series(1, 3) g;

  -- 1. anon e cliente recebem 42501 em todas as funções
  foreach v_fn in array v_calls loop
    perform pg_temp.act_as('anon');
    perform pg_temp.expect('anon: ' || v_fn, v_fn, '42501');
    perform pg_temp.act_as('authenticated', v_cli);
    perform pg_temp.expect('cliente: ' || v_fn, v_fn, '42501');
  end loop;

  -- 2. admin consegue chamar; parâmetros inválidos dão 22023; inexistente dá P0002
  perform pg_temp.act_as('authenticated', v_admin);

  v_r := public.admin_list_users(p_limit => 2);
  if (v_r ->> 'total')::int < 2 or jsonb_array_length(v_r -> 'rows') > 2 then
    raise exception 'FALHOU admin_list_users: %', v_r;
  end if;
  perform pg_temp.expect('list_users limit 201', 'select public.admin_list_users(p_limit => 201)', '22023');
  perform pg_temp.expect('list_users offset -1', 'select public.admin_list_users(p_offset => -1)', '22023');
  perform pg_temp.expect('list_users plano inexistente', 'select public.admin_list_users(p_plan_slug => ''nao-existe'')', '22023');
  v_r := public.admin_list_users(p_busca => '%');   -- curinga escapado: não casa com tudo
  if (v_r ->> 'total')::int <> v_n then
    raise exception 'FALHOU admin_list_users busca com curinga: %', v_r ->> 'total';
  end if;

  v_r := public.admin_get_user(v_cli);
  if v_r -> 'quota' is null or jsonb_array_length(v_r -> 'plans_disponiveis') < 1 then
    raise exception 'FALHOU admin_get_user: %', v_r;
  end if;
  perform pg_temp.expect('get_user inexistente', 'select public.admin_get_user(gen_random_uuid())', 'P0002');
  perform pg_temp.expect('get_user null', 'select public.admin_get_user(null)', '22023');

  v_r := public.admin_list_plans();
  if (v_r ->> 'total')::int < 1 then raise exception 'FALHOU admin_list_plans: %', v_r; end if;

  -- 3. ban + unban (idempotente) com auditoria
  v_r := public.admin_unban_user(v_cli);
  if (v_r ->> 'changed')::boolean then raise exception 'FALHOU unban de ativo deveria ser no-op: %', v_r; end if;
  perform public.admin_ban_user(v_cli, 'teste');
  v_r := public.admin_unban_user(v_cli, 'teste');
  if not (v_r ->> 'changed')::boolean then raise exception 'FALHOU unban: %', v_r; end if;
  perform pg_temp.expect('unban inexistente', 'select public.admin_unban_user(gen_random_uuid())', 'P0002');

  -- 4. auditoria e eventos de uso
  v_r := public.admin_list_audit(p_target => v_cli, p_limit => 1);
  if v_r -> 'rows' -> 0 ->> 'acao' <> 'unban_user' or v_r ->> 'next_cursor' is null then
    raise exception 'FALHOU admin_list_audit: %', v_r;
  end if;
  v_r := public.admin_list_audit(p_target => v_cli, p_limit => 1, p_cursor => (v_r ->> 'next_cursor')::bigint);
  if v_r -> 'rows' -> 0 ->> 'acao' <> 'ban_user' then raise exception 'FALHOU cursor da auditoria: %', v_r; end if;
  perform pg_temp.expect('list_audit limit 0', 'select public.admin_list_audit(p_limit => 0)', '22023');
  perform pg_temp.expect('list_audit to<from', 'select public.admin_list_audit(p_from => now(), p_to => now() - interval ''1 day'')', '22023');

  v_r := public.admin_list_usage_events(p_target => v_cli, p_limit => 2);
  if jsonb_array_length(v_r -> 'rows') <> 2 or v_r ->> 'next_cursor' is null then
    raise exception 'FALHOU admin_list_usage_events página 1: %', v_r;
  end if;
  v_r := public.admin_list_usage_events(p_target => v_cli, p_limit => 2, p_cursor => v_r ->> 'next_cursor');
  if jsonb_array_length(v_r -> 'rows') <> 1 or v_r ->> 'next_cursor' is not null
     or v_r -> 'rows' -> 0 ->> 'idempotency_key' is not null then
    raise exception 'FALHOU admin_list_usage_events página 2: %', v_r;
  end if;
  perform public.admin_list_usage_events(p_from => now() - interval '30 days');
  perform pg_temp.expect('usage_events sem filtro', 'select public.admin_list_usage_events()', '22023');
  perform pg_temp.expect('usage_events cursor ruim', 'select public.admin_list_usage_events(p_target => gen_random_uuid(), p_cursor => ''xyz'')', '22023');

  -- 5. fim de contrato
  v_r := public.admin_set_contract_end_date(v_cli, current_date + 180, 'teste');
  if not (v_r ->> 'changed')::boolean then raise exception 'FALHOU set_contract_end_date: %', v_r; end if;
  perform pg_temp.expect('contrato antes da âncora', format('select public.admin_set_contract_end_date(%L, %L)', v_cli, date '2000-01-01'), '22023');
  perform pg_temp.expect('contrato de não cliente', format('select public.admin_set_contract_end_date(%L, null)', v_admin), 'P0002');

  -- 6. platform_config
  v_r := public.admin_get_config();
  if not exists (select 1 from jsonb_array_elements(v_r -> 'rows') x
                 where x ->> 'key' = 'simulador.sync_max_pares' and (x ->> 'editavel')::boolean)
     or exists (select 1 from jsonb_array_elements(v_r -> 'rows') x
                where x ->> 'key' = 'corporate_email_domain' and (x ->> 'editavel')::boolean) then
    raise exception 'FALHOU admin_get_config: %', v_r;
  end if;
  v_r := public.admin_set_config('simulador.sync_max_pares', '801', 'teste');
  if not (v_r ->> 'changed')::boolean then raise exception 'FALHOU set_config: %', v_r; end if;
  perform pg_temp.expect('config texto',      'select public.admin_set_config(''simulador.sync_max_pares'', ''"abc"'')', '22023');
  perform pg_temp.expect('config zero',       'select public.admin_set_config(''simulador.sync_max_pares'', ''0'')', '22023');
  perform pg_temp.expect('config fração',     'select public.admin_set_config(''reservation_ttl_seconds'', ''90.5'')', '22023');
  perform pg_temp.expect('config ttl baixo',  'select public.admin_set_config(''reservation_ttl_seconds'', ''10'')', '22023');
  perform pg_temp.expect('config plano ruim', 'select public.admin_set_config(''default_plan_slug'', ''"nao-existe"'')', '22023');
  perform pg_temp.expect('config não editável', 'select public.admin_set_config(''corporate_email_domain'', ''"x.com"'')', '42501');
  perform pg_temp.expect('config desconhecida', 'select public.admin_set_config(''qualquer'', ''1'')', '42501');

  -- 7. painel de uso
  v_r := public.admin_usage_overview(current_date - 30, current_date);
  if not (v_r ? 'daily' and v_r ? 'health' and v_r ? 'top_users') then
    raise exception 'FALHOU admin_usage_overview: %', v_r;
  end if;
  perform pg_temp.expect('overview 93 dias', 'select public.admin_usage_overview(current_date - 93, current_date)', '22023');
  perform pg_temp.expect('overview null',    'select public.admin_usage_overview(null, current_date)', '22023');

  -- 8. my_effective_limits continua devolvendo role e status (usado pelo requireAdmin do front)
  v_r := public.my_effective_limits();
  if v_r ->> 'role' <> 'admin' or v_r ->> 'status' <> 'ativo' then
    raise exception 'FALHOU my_effective_limits: %', v_r;
  end if;

  -- 9. auditoria das escritas, com o admin como autor
  perform pg_temp.act_as(null);
  select count(*) into v_n from public.audit_log
   where actor_id = v_admin and created_at = now()
     and acao in ('ban_user', 'unban_user', 'set_contract_end_date', 'set_config');
  if v_n <> 4 then
    raise exception 'FALHOU auditoria: esperava 4 linhas do admin nesta transação, achou %', v_n;
  end if;

  raise notice 'TESTES OK';
end $test$;

rollback;
