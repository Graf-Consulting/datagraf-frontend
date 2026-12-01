-- Resolução de limite (função única, disciplina obrigatória) e ciclo mensal (backlog V1-E3)

create function private.cfg(p_key text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select value from public.platform_config where key = p_key;
$$;

-- Datas de negócio no fuso da operação
create function private.today() returns date
language sql stable set search_path = '' as $$
  select (now() at time zone 'America/Sao_Paulo')::date;
$$;

-- ÚNICO lugar que calcula limite. Interno → bypass; cliente → plano + overrides (override vence;
-- override null remove o teto); sem user_quotas → plano default. Chaves desconhecidas são ignoradas
-- por quem consome. Na v2 ganha o ramo de organização aqui dentro, sem mudar quem chama.
create function private.resolve_effective_limits(p_user_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_role   public.app_role;
  v_status public.user_status;
  v_limits jsonb;
  v_over   jsonb;
  v_slug   text;
begin
  select role, status into v_role, v_status from public.user_roles where user_id = p_user_id;
  if not found then
    return jsonb_build_object('role', null, 'status', null, 'bypass', false, 'plan', null, 'limits', null);
  end if;

  if v_role in ('analista', 'admin') then
    return jsonb_build_object('role', v_role, 'status', v_status, 'bypass', true, 'plan', null, 'limits', null);
  end if;

  select p.limits, uq.overrides, p.slug into v_limits, v_over, v_slug
  from public.user_quotas uq join public.plans p on p.id = uq.plan_id
  where uq.user_id = p_user_id;

  if not found then
    select limits, '{}'::jsonb, slug into v_limits, v_over, v_slug
    from public.plans where slug = private.cfg('default_plan_slug') #>> '{}';
  end if;

  return jsonb_build_object(
    'role', v_role, 'status', v_status, 'bypass', false, 'plan', v_slug,
    'limits', jsonb_strip_nulls(coalesce(v_limits, '{}'::jsonb) || coalesce(v_over, '{}'::jsonb))
  );
end $$;

-- Ciclo n = [âncora + n meses, âncora + n+1 meses). Sempre a partir da âncora, para não "escorregar"
-- (âncora 31/01 → 28/02, 31/03, 30/04...).
create function private.period_bounds(p_anchor date, p_seq integer, out period_start date, out period_end date)
language sql immutable set search_path = '' as $$
  select (p_anchor + make_interval(months => p_seq))::date,
         (p_anchor + make_interval(months => p_seq + 1))::date;
$$;

create function private.summarize_period(p_period_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(chave, jsonb_build_object(
           'limite', limite, 'usado', usadas, 'nao_usado', limite - usadas)), '{}'::jsonb)
  from public.usage_counters where quota_period_id = p_period_id;
$$;

create function private.close_period(p_period_id uuid) returns void
language sql security definer set search_path = '' as $$
  update public.quota_periods
     set closed_at = now(), usage_summary = private.summarize_period(id)
   where id = p_period_id and closed_at is null;
$$;

-- Abre o ciclo p_seq com snapshot congelado dos limites e um contador por chave *_por_mes
create function private.open_period(p_user_id uuid, p_seq integer) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uq     public.user_quotas;
  v_limits jsonb;
  v_b      record;
  v_id     uuid;
begin
  select * into v_uq from public.user_quotas where user_id = p_user_id;
  v_limits := private.resolve_effective_limits(p_user_id) -> 'limits';
  select * into v_b from private.period_bounds(v_uq.anchor_date, p_seq);

  insert into public.quota_periods (user_id, plan_id, anchor_date, seq, period_start, period_end, limits_snapshot)
  values (p_user_id, v_uq.plan_id, v_uq.anchor_date, p_seq, v_b.period_start, v_b.period_end, v_limits)
  returning id into v_id;

  insert into public.usage_counters (quota_period_id, user_id, chave, limite)
  select v_id, p_user_id, e.key, (e.value #>> '{}')::integer
  from jsonb_each(v_limits) e
  where e.key ~ '_por_mes$' and jsonb_typeof(e.value) = 'number';

  return v_id;
end $$;

-- Ciclo vigente do cliente. Fecha os vencidos e abre os seguintes (renovação indefinida, Q-21).
-- Interno → null. Cliente sem user_quotas recebe o plano default (nunca ilimitado por omissão).
create function private.current_quota_period(p_user_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_role  public.app_role;
  v_uq    public.user_quotas;
  v_p     public.quota_periods;
  v_today date := private.today();
  v_seq   integer;
begin
  select role into v_role from public.user_roles where user_id = p_user_id;
  if v_role is distinct from 'cliente' then
    return null;
  end if;

  -- caminho rápido, sem lock
  select * into v_p from public.quota_periods where user_id = p_user_id and closed_at is null;
  if found and v_p.period_start <= v_today and v_p.period_end > v_today then
    return v_p.id;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('quota_period:' || p_user_id::text, 0));

  select * into v_uq from public.user_quotas where user_id = p_user_id;
  if not found then
    insert into public.user_quotas (user_id, plan_id, anchor_date)
    select p_user_id, id, v_today from public.plans where slug = private.cfg('default_plan_slug') #>> '{}'
    on conflict (user_id) do nothing;
    select * into v_uq from public.user_quotas where user_id = p_user_id;
  end if;

  loop
    select * into v_p from public.quota_periods where user_id = p_user_id and closed_at is null;
    if not found then
      v_seq := 0;
      while (private.period_bounds(v_uq.anchor_date, v_seq)).period_end <= v_today loop
        v_seq := v_seq + 1;
      end loop;
      return private.open_period(p_user_id, v_seq);
    end if;
    if v_p.period_end > v_today then
      return v_p.id;
    end if;
    perform private.close_period(v_p.id);
    perform private.open_period(p_user_id, v_p.seq + 1);
  end loop;
end $$;

-- Reaplica limites atuais ao ciclo aberto (após mudança de override ou de plano).
-- Ciclos fechados nunca mudam. Teto abaixo do já usado vira "usado = limite".
create function private.refresh_open_period(p_user_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_pid    uuid;
  v_limits jsonb;
begin
  v_pid := private.current_quota_period(p_user_id);
  if v_pid is null then return; end if;
  v_limits := private.resolve_effective_limits(p_user_id) -> 'limits';

  update public.quota_periods set limits_snapshot = v_limits where id = v_pid;

  insert into public.usage_counters as c (quota_period_id, user_id, chave, limite)
  select v_pid, p_user_id, e.key, (e.value #>> '{}')::integer
  from jsonb_each(v_limits) e
  where e.key ~ '_por_mes$' and jsonb_typeof(e.value) = 'number'
  on conflict (quota_period_id, chave) do update set limite = greatest(excluded.limite, c.usadas);

  -- chave removida = sem teto: o contador sai; o uso segue registrado em usage_events
  delete from public.usage_counters
  where quota_period_id = v_pid
    and not (v_limits ? chave and jsonb_typeof(v_limits -> chave) = 'number');
end $$;

-- Job diário (pg_cron, migration de observabilidade)
create function private.renew_all_periods() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_n integer := 0;
  r record;
begin
  for r in select uq.user_id from public.user_quotas uq
           join public.user_roles ur on ur.user_id = uq.user_id
           where ur.role = 'cliente' and ur.status = 'ativo'
  loop
    perform private.current_quota_period(r.user_id);
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- Expostas via API --------------------------------------------------------------
-- Para a futura FastAPI (service role)
create function public.resolve_effective_limits(p_user_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select private.resolve_effective_limits(p_user_id);
$$;

-- Para o Next.js (JWT do próprio usuário): limites + ciclo vigente com saldo
create function public.my_effective_limits() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_res jsonb;
  v_pid uuid;
begin
  if v_uid is null then
    raise exception 'não autenticado' using errcode = '42501';
  end if;
  v_res := private.resolve_effective_limits(v_uid);
  v_pid := private.current_quota_period(v_uid);
  if v_pid is not null then
    v_res := v_res || jsonb_build_object('period', (
      select jsonb_build_object('id', p.id, 'start', p.period_start, 'end', p.period_end,
                                'counters', private.summarize_period(p.id))
      from public.quota_periods p where p.id = v_pid));
  end if;
  return v_res;
end $$;

revoke execute on function public.resolve_effective_limits(uuid) from public, anon, authenticated;
grant execute on function public.resolve_effective_limits(uuid) to service_role;
revoke execute on function public.my_effective_limits() from public, anon;
grant execute on function public.my_effective_limits() to authenticated;
