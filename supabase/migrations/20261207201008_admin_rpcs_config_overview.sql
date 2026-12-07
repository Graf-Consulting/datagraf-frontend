-- RPCs da tela de admin: platform_config e painel de uso (prioridade média/baixa, 07/12)
-- Mesmo padrão de 20261207200830_admin_rpcs_users_plans.

-- Chaves de platform_config que o admin pode editar pela tela. Qualquer outra é só leitura:
-- corporate_email_domain e action_counter_keys mudam regra de negócio e só mudam por migration.
create function private.editable_config_keys() returns text[]
language sql immutable set search_path = '' as $$
  select array['simulador.sync_max_pares', 'reservation_ttl_seconds', 'default_plan_slug'];
$$;

-- Valida o valor de uma chave editável. Erro 22023 se tipo ou faixa estiverem errados.
create function private.validate_config_value(p_key text, p_value jsonb) returns void
language plpgsql stable security definer set search_path = '' as $$
declare
  v_num numeric;
begin
  if p_key in ('simulador.sync_max_pares', 'reservation_ttl_seconds') then
    if jsonb_typeof(p_value) is distinct from 'number' then
      raise exception '% deve ser um número inteiro', p_key using errcode = '22023';
    end if;
    v_num := (p_value #>> '{}')::numeric;
    if v_num <> trunc(v_num) then
      raise exception '% deve ser um número inteiro', p_key using errcode = '22023';
    end if;
    if p_key = 'simulador.sync_max_pares' and (v_num < 1 or v_num > 100000) then
      raise exception 'simulador.sync_max_pares deve estar entre 1 e 100000' using errcode = '22023';
    end if;
    if p_key = 'reservation_ttl_seconds' and (v_num < 60 or v_num > 86400) then
      raise exception 'reservation_ttl_seconds deve estar entre 60 e 86400' using errcode = '22023';
    end if;
  elsif p_key = 'default_plan_slug' then
    if jsonb_typeof(p_value) is distinct from 'string'
       or not exists (select 1 from public.plans where slug = p_value #>> '{}' and ativo) then
      raise exception 'default_plan_slug deve ser o slug de um plano ativo' using errcode = '22023';
    end if;
  end if;
end $$;

-- 3.9 Leitura de toda a platform_config, com a marca editavel por chave
create function public.admin_get_config() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_actor uuid := private.require_admin();
begin
  return jsonb_build_object(
    'total', (select count(*) from public.platform_config),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'key', c.key, 'value', c.value, 'updated_at', c.updated_at,
        'editavel', c.key = any (private.editable_config_keys())) order by c.key)
      from public.platform_config c), '[]'::jsonb));
end $$;

-- 3.9 Edição de uma chave editável. Chave fora da lista: 42501. Valor inválido: 22023. Auditada.
create function public.admin_set_config(p_key text, p_value jsonb, p_nota text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_actor  uuid := private.require_admin();
  v_before jsonb;
begin
  if p_key is null or not (p_key = any (private.editable_config_keys())) then
    raise exception 'chave % não é editável pela tela', p_key using errcode = '42501';
  end if;
  perform private.validate_config_value(p_key, p_value);

  select value into v_before from public.platform_config where key = p_key for update;
  if v_before is not distinct from p_value then
    return jsonb_build_object('changed', false, 'key', p_key, 'value', p_value);
  end if;

  insert into public.platform_config (key, value, updated_at) values (p_key, p_value, now())
  on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at;

  perform private.audit(v_actor, null, 'set_config',
    jsonb_build_object('key', p_key, 'value', v_before),
    jsonb_build_object('key', p_key, 'value', p_value), p_nota);
  return jsonb_build_object('changed', true, 'key', p_key, 'value', p_value);
end $$;

-- 3.10 Painel de uso de um intervalo de dias (fuso America/Sao_Paulo, como as views), até 92 dias.
create function public.admin_usage_overview(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_actor uuid := private.require_admin();
begin
  if p_from is null or p_to is null then
    raise exception 'p_from e p_to são obrigatórios' using errcode = '22023';
  end if;
  if p_to < p_from then
    raise exception 'p_to anterior a p_from' using errcode = '22023';
  end if;
  if p_to - p_from > 92 then
    raise exception 'intervalo máximo de 92 dias' using errcode = '22023';
  end if;

  return jsonb_build_object(
    'from', p_from, 'to', p_to,
    'daily', coalesce((
      select jsonb_agg(jsonb_build_object(
               'dia', dia, 'acao', acao, 'modo', modo, 'role', role_snapshot,
               'confirmadas', confirmadas, 'estornadas', estornadas, 'reservadas', reservadas)
             order by dia, acao, modo, role_snapshot)
      from (
        select d.dia, d.acao, d.modo, d.role_snapshot,
               coalesce(sum(d.confirmadas), 0) as confirmadas,
               coalesce(sum(d.estornadas), 0)  as estornadas,
               coalesce(sum(d.reservadas), 0)  as reservadas
        from public.usage_daily d
        where d.dia between p_from and p_to
        group by d.dia, d.acao, d.modo, d.role_snapshot) s), '[]'::jsonb),
    'health', coalesce((
      select jsonb_agg(jsonb_build_object(
               'dia', h.dia, 'estornos_ttl', h.estornos_ttl,
               'rejeicoes_403', h.rejeicoes_403, 'rejeicoes_429', h.rejeicoes_429) order by h.dia)
      from public.usage_health h
      where h.dia between p_from and p_to), '[]'::jsonb),
    'top_users', coalesce((
      select jsonb_agg(jsonb_build_object(
               'user_id', t.user_id, 'email', u.email, 'eventos', t.eventos, 'quantidade', t.quantidade)
             order by t.quantidade desc, t.eventos desc)
      from (
        select e.user_id, count(*) as eventos, sum(e.quantidade) as quantidade
        from public.usage_events e
        where e.status <> 'estornado'
          and (e.reserved_at at time zone 'America/Sao_Paulo')::date between p_from and p_to
        group by e.user_id
        order by sum(e.quantidade) desc
        limit 10) t
      left join auth.users u on u.id = t.user_id), '[]'::jsonb)
  );
end $$;

revoke all on function private.editable_config_keys() from public, anon, authenticated, service_role;
revoke all on function private.validate_config_value(text, jsonb) from public, anon, authenticated, service_role;

revoke all on function public.admin_get_config() from public, anon, service_role;
revoke all on function public.admin_set_config(text, jsonb, text) from public, anon, service_role;
revoke all on function public.admin_usage_overview(date, date) from public, anon, service_role;

grant execute on function public.admin_get_config() to authenticated;
grant execute on function public.admin_set_config(text, jsonb, text) to authenticated;
grant execute on function public.admin_usage_overview(date, date) to authenticated;
