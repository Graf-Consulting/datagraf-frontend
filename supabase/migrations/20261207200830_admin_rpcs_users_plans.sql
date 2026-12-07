-- RPCs de leitura e reativação para a tela de admin: usuários e planos (prioridade alta, 07/12)
--
-- Padrão de todas as RPCs de admin (levantamento-tela-admin.md, seção 4):
-- * security definer, search_path = '', tabelas com schema qualificado;
-- * primeira linha v_actor := private.require_admin() (JWT do admin logado + releitura de user_roles);
--   quem não é admin ativo recebe 42501;
-- * EXECUTE só para authenticated (anon, public e service_role não chamam: sem JWT não há autor);
-- * escritas gravam audit_log via private.audit;
-- * erros: 42501 não admin, P0002 não encontrado, 22023 parâmetro inválido;
-- * listas devolvem { total, rows } (offset) ou { rows, next_cursor } (cursor), p_limit entre 1 e 200.
--
-- As tabelas de public não têm GRANT SELECT para authenticated/service_role (default privileges do
-- projeto, ver supabase/README.md). Por isso toda leitura do painel passa por estas funções.

-- Validação comum de paginação
create function private.check_page(p_limit integer, p_offset integer default 0) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if p_limit is null or p_limit < 1 or p_limit > 200 then
    raise exception 'p_limit deve estar entre 1 e 200' using errcode = '22023';
  end if;
  if p_offset is null or p_offset < 0 then
    raise exception 'p_offset não pode ser negativo' using errcode = '22023';
  end if;
end $$;

-- Nome de exibição vindo do provedor de login
create function private.display_name(p_meta jsonb) returns text
language sql immutable set search_path = '' as $$
  select nullif(btrim(coalesce(p_meta ->> 'full_name', p_meta ->> 'name', '')), '');
$$;

-- 3.1 Lista de usuários com papel, status, plano e consumo do ciclo aberto.
-- Plano e ciclo só aparecem para cliente (internos não têm limite). p_plan_slug filtra clientes.
create function public.admin_list_users(
  p_busca     text             default null,
  p_role      public.app_role    default null,
  p_status    public.user_status default null,
  p_plan_slug text             default null,
  p_limit     integer          default 25,
  p_offset    integer          default 0
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_actor uuid := private.require_admin();
  v_busca text := nullif(btrim(p_busca), '');
  v_res   jsonb;
begin
  perform private.check_page(p_limit, p_offset);
  if p_plan_slug is not null and not exists (select 1 from public.plans where slug = p_plan_slug) then
    raise exception 'plano % não existe', p_plan_slug using errcode = '22023';
  end if;
  if v_busca is not null then
    v_busca := '%' || replace(replace(replace(v_busca, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;

  with base as (
    select u.id, u.email, private.display_name(u.raw_user_meta_data) as nome,
           u.raw_app_meta_data ->> 'provider' as provider,
           u.created_at, u.last_sign_in_at, u.banned_until,
           r.role, r.status,
           case when r.role = 'cliente' then p.slug end              as plan_slug,
           case when r.role = 'cliente' then q.anchor_date end       as anchor_date,
           case when r.role = 'cliente' then q.contract_end_date end as contract_end_date
    from auth.users u
    left join public.user_roles  r on r.user_id = u.id
    left join public.user_quotas q on q.user_id = u.id
    left join public.plans       p on p.id = q.plan_id
    where (v_busca is null or u.email ilike v_busca
           or coalesce(private.display_name(u.raw_user_meta_data), '') ilike v_busca)
      and (p_role is null or r.role = p_role)
      and (p_status is null or r.status = p_status)
      and (p_plan_slug is null or (r.role = 'cliente' and p.slug = p_plan_slug))
  ),
  page as (
    select * from base order by email nulls last, id limit p_limit offset p_offset
  )
  select jsonb_build_object(
    'total', (select count(*) from base),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id', pg.id, 'email', pg.email, 'nome', pg.nome, 'provider', pg.provider,
        'created_at', pg.created_at, 'last_sign_in_at', pg.last_sign_in_at,
        'banned_until', pg.banned_until, 'role', pg.role, 'status', pg.status,
        'plan_slug', pg.plan_slug, 'anchor_date', pg.anchor_date,
        'contract_end_date', pg.contract_end_date,
        'period', case when pg.role = 'cliente' then (
          select jsonb_build_object(
            'id', qp.id, 'start', qp.period_start, 'end', qp.period_end,
            'counters', coalesce((
              select jsonb_agg(jsonb_build_object('chave', c.chave, 'usadas', c.usadas, 'limite', c.limite)
                               order by c.chave)
              from public.usage_counters c where c.quota_period_id = qp.id), '[]'::jsonb))
          from public.quota_periods qp
          where qp.user_id = pg.id and qp.closed_at is null) end
      ) order by pg.email nulls last, pg.id)
      from page pg), '[]'::jsonb)
  ) into v_res;

  return v_res;
end $$;

-- 3.2 Detalhe de um usuário. Inclui plans_disponiveis (planos ativos) para o seletor de plano.
create function public.admin_get_user(p_target uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_actor uuid := private.require_admin();
  v_user  auth.users;
  v_role  public.user_roles;
begin
  if p_target is null then
    raise exception 'p_target é obrigatório' using errcode = '22023';
  end if;
  select * into v_user from auth.users where id = p_target;
  if not found then
    raise exception 'usuário % não existe', p_target using errcode = 'P0002';
  end if;
  select * into v_role from public.user_roles where user_id = p_target;

  return jsonb_build_object(
    'user', jsonb_build_object(
      'id', v_user.id, 'email', v_user.email, 'nome', private.display_name(v_user.raw_user_meta_data),
      'provider', v_user.raw_app_meta_data ->> 'provider', 'created_at', v_user.created_at,
      'last_sign_in_at', v_user.last_sign_in_at, 'banned_until', v_user.banned_until),
    'role', v_role.role,
    'status', v_role.status,
    'sessions_ativas', (select count(*) from auth.sessions s where s.user_id = p_target),
    'quota', case when v_role.role = 'cliente' then (
      select jsonb_build_object(
        'plan_slug', p.slug, 'plan_nome', p.nome, 'overrides', q.overrides,
        'anchor_date', q.anchor_date, 'contract_end_date', q.contract_end_date,
        'released_by', q.released_by,
        'released_by_email', (select x.email from auth.users x where x.id = q.released_by),
        'released_at', q.released_at)
      from public.user_quotas q join public.plans p on p.id = q.plan_id
      where q.user_id = p_target) end,
    'effective_limits', private.resolve_effective_limits(p_target),
    'current_period', case when v_role.role = 'cliente' then (
      select jsonb_build_object('id', qp.id, 'seq', qp.seq, 'start', qp.period_start,
                                'end', qp.period_end, 'counters', private.summarize_period(qp.id))
      from public.quota_periods qp
      where qp.user_id = p_target and qp.closed_at is null) end,
    'periods', coalesce((
      select jsonb_agg(x.obj order by x.period_start desc, x.created_at desc)
      from (
        select qp.period_start, qp.created_at,
               jsonb_build_object('id', qp.id, 'seq', qp.seq, 'plan_slug', pl.slug,
                                  'start', qp.period_start, 'end', qp.period_end,
                                  'closed_at', qp.closed_at,
                                  'usage_summary', coalesce(qp.usage_summary, private.summarize_period(qp.id))) as obj
        from public.quota_periods qp join public.plans pl on pl.id = qp.plan_id
        where qp.user_id = p_target
        order by qp.period_start desc, qp.created_at desc
        limit 12) x), '[]'::jsonb),
    'recent_audit', coalesce((
      select jsonb_agg(x.obj order by x.id desc)
      from (
        select a.id, jsonb_build_object('id', a.id, 'created_at', a.created_at, 'acao', a.acao,
                                        'actor_id', a.actor_id, 'actor_email', ua.email,
                                        'before', a.before, 'after', a.after, 'nota', a.nota) as obj
        from public.audit_log a left join auth.users ua on ua.id = a.actor_id
        where a.target_user_id = p_target
        order by a.id desc
        limit 20) x), '[]'::jsonb),
    'plans_disponiveis', coalesce((
      select jsonb_agg(jsonb_build_object('slug', slug, 'nome', nome) order by slug)
      from public.plans where ativo), '[]'::jsonb)
  );
end $$;

-- 3.7 Planos com a contagem de clientes em cada um
create function public.admin_list_plans() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_actor uuid := private.require_admin();
begin
  return jsonb_build_object(
    'total', (select count(*) from public.plans),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'slug', p.slug, 'nome', p.nome, 'ativo', p.ativo, 'limits', p.limits,
        'updated_at', p.updated_at,
        'clientes', (select count(*) from public.user_quotas q
                     join public.user_roles r on r.user_id = q.user_id and r.role = 'cliente'
                     where q.plan_id = p.id)
      ) order by p.slug)
      from public.plans p), '[]'::jsonb));
end $$;

-- 3.5 Reativar usuário banido. Idempotente. O front chama depois a Admin API do Auth com
-- ban_duration 'none'; se essa chamada falhar, o Auth continua barrando (estado seguro) e dá para repetir.
create function public.admin_unban_user(p_target uuid, p_nota text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_actor  uuid := private.require_admin();
  v_before public.user_roles;
begin
  if p_target is null then
    raise exception 'p_target é obrigatório' using errcode = '22023';
  end if;
  select * into v_before from public.user_roles where user_id = p_target for update;
  if not found then
    raise exception 'usuário sem papel' using errcode = 'P0002';
  end if;
  if v_before.status = 'ativo' then
    return jsonb_build_object('changed', false, 'status', 'ativo');
  end if;

  update public.user_roles set status = 'ativo', updated_at = now() where user_id = p_target;
  perform private.audit(v_actor, p_target, 'unban_user',
    jsonb_build_object('status', v_before.status), jsonb_build_object('status', 'ativo'), p_nota);
  return jsonb_build_object('changed', true, 'status', 'ativo');
end $$;

revoke all on function private.check_page(integer, integer) from public, anon, authenticated, service_role;
revoke all on function private.display_name(jsonb) from public, anon, authenticated, service_role;

revoke all on function public.admin_list_users(text, public.app_role, public.user_status, text, integer, integer) from public, anon, service_role;
revoke all on function public.admin_get_user(uuid) from public, anon, service_role;
revoke all on function public.admin_list_plans() from public, anon, service_role;
revoke all on function public.admin_unban_user(uuid, text) from public, anon, service_role;

grant execute on function public.admin_list_users(text, public.app_role, public.user_status, text, integer, integer) to authenticated;
grant execute on function public.admin_get_user(uuid) to authenticated;
grant execute on function public.admin_list_plans() to authenticated;
grant execute on function public.admin_unban_user(uuid, text) to authenticated;
