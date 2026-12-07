-- RPCs da tela de admin: auditoria, eventos de uso e fim de contrato (prioridade média, 07/12)
-- Mesmo padrão de 20261207200830_admin_rpcs_users_plans (require_admin, EXECUTE só authenticated,
-- erros 42501 / P0002 / 22023, p_limit entre 1 e 200).

-- 3.6 Log de auditoria, do mais novo para o mais antigo. Cursor = id do último item recebido.
create function public.admin_list_audit(
  p_target uuid        default null,
  p_actor  uuid        default null,
  p_acao   text        default null,
  p_from   timestamptz default null,
  p_to     timestamptz default null,
  p_limit  integer     default 50,
  p_cursor bigint      default null
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_actor uuid := private.require_admin();
  v_rows  jsonb;
  v_n     integer;
  v_last  bigint;
begin
  perform private.check_page(p_limit, 0);
  if p_from is not null and p_to is not null and p_to < p_from then
    raise exception 'p_to anterior a p_from' using errcode = '22023';
  end if;

  select coalesce(jsonb_agg(x.obj order by x.id desc), '[]'::jsonb), count(*), min(x.id)
    into v_rows, v_n, v_last
  from (
    select a.id, jsonb_build_object(
             'id', a.id, 'created_at', a.created_at, 'acao', a.acao,
             'actor_id', a.actor_id, 'actor_email', ua.email,
             'target_user_id', a.target_user_id, 'target_email', ut.email,
             'before', a.before, 'after', a.after, 'nota', a.nota) as obj
    from public.audit_log a
    left join auth.users ua on ua.id = a.actor_id
    left join auth.users ut on ut.id = a.target_user_id
    where (p_target is null or a.target_user_id = p_target)
      and (p_actor  is null or a.actor_id = p_actor)
      and (p_acao   is null or a.acao = p_acao)
      and (p_from   is null or a.created_at >= p_from)
      and (p_to     is null or a.created_at <  p_to)
      and (p_cursor is null or a.id < p_cursor)
    order by a.id desc
    limit p_limit) x;

  return jsonb_build_object('rows', v_rows,
                            'next_cursor', case when v_n = p_limit then v_last end);
end $$;

-- 3.3 Eventos de uso. Exige p_target ou p_from (nunca a tabela inteira). Ordem reserved_at desc.
-- Cursor opaco "<reserved_at>|<id>" (texto), devolvido em next_cursor: o front só repassa.
create function public.admin_list_usage_events(
  p_target uuid                default null,
  p_from   timestamptz         default null,
  p_to     timestamptz         default null,
  p_acao   text                default null,
  p_status public.usage_status default null,
  p_limit  integer             default 50,
  p_cursor text                default null
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_actor uuid := private.require_admin();
  v_c_ts  timestamptz;
  v_c_id  uuid;
  v_rows  jsonb;
  v_n     integer;
  v_next  text;
begin
  perform private.check_page(p_limit, 0);
  if p_target is null and p_from is null then
    raise exception 'informe p_target ou p_from' using errcode = '22023';
  end if;
  if p_from is not null and p_to is not null and p_to < p_from then
    raise exception 'p_to anterior a p_from' using errcode = '22023';
  end if;
  if p_cursor is not null then
    begin
      v_c_ts := split_part(p_cursor, '|', 1)::timestamptz;
      v_c_id := split_part(p_cursor, '|', 2)::uuid;
    exception when others then
      raise exception 'p_cursor inválido' using errcode = '22023';
    end;
  end if;

  with page as (
    select e.*, u.email
    from public.usage_events e
    left join auth.users u on u.id = e.user_id
    where (p_target is null or e.user_id = p_target)
      and (p_from   is null or e.reserved_at >= p_from)
      and (p_to     is null or e.reserved_at <  p_to)
      and (p_acao   is null or e.acao = p_acao)
      and (p_status is null or e.status = p_status)
      and (p_cursor is null or (e.reserved_at, e.id) < (v_c_ts, v_c_id))
    order by e.reserved_at desc, e.id desc
    limit p_limit
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', id, 'user_id', user_id, 'email', email, 'acao', acao, 'modo', modo,
           'quantidade', quantidade, 'status', status, 'role_snapshot', role_snapshot,
           'quota_period_id', quota_period_id, 'reserved_at', reserved_at,
           'confirmed_at', confirmed_at, 'refunded_at', refunded_at, 'refund_reason', refund_reason)
         order by reserved_at desc, id desc), '[]'::jsonb),
         count(*),
         (array_agg(reserved_at::text || '|' || id::text order by reserved_at asc, id asc))[1]
    into v_rows, v_n, v_next
  from page;

  return jsonb_build_object('rows', v_rows,
                            'next_cursor', case when v_n = p_limit then v_next end);
end $$;

-- 3.4 Fim de contrato avulso. Não mexe em plano, âncora nem ciclo. Sem efeito nos limites na v1.
create function public.admin_set_contract_end_date(p_target uuid, p_date date, p_nota text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_actor  uuid := private.require_admin();
  v_quota  public.user_quotas;
begin
  if p_target is null then
    raise exception 'p_target é obrigatório' using errcode = '22023';
  end if;
  if not exists (select 1 from public.user_roles where user_id = p_target and role = 'cliente') then
    raise exception 'usuário não é cliente' using errcode = 'P0002';
  end if;
  select * into v_quota from public.user_quotas where user_id = p_target for update;
  if not found then
    raise exception 'cliente sem plano' using errcode = 'P0002';
  end if;
  if p_date is not null and p_date < v_quota.anchor_date then
    raise exception 'fim de contrato anterior à âncora (%)', v_quota.anchor_date using errcode = '22023';
  end if;
  if v_quota.contract_end_date is not distinct from p_date then
    return jsonb_build_object('changed', false, 'contract_end_date', p_date);
  end if;

  update public.user_quotas set contract_end_date = p_date where user_id = p_target;
  perform private.audit(v_actor, p_target, 'set_contract_end_date',
    jsonb_build_object('contract_end_date', v_quota.contract_end_date),
    jsonb_build_object('contract_end_date', p_date), p_nota);
  return jsonb_build_object('changed', true, 'contract_end_date', p_date);
end $$;

revoke all on function public.admin_list_audit(uuid, uuid, text, timestamptz, timestamptz, integer, bigint) from public, anon, service_role;
revoke all on function public.admin_list_usage_events(uuid, timestamptz, timestamptz, text, public.usage_status, integer, text) from public, anon, service_role;
revoke all on function public.admin_set_contract_end_date(uuid, date, text) from public, anon, service_role;

grant execute on function public.admin_list_audit(uuid, uuid, text, timestamptz, timestamptz, integer, bigint) to authenticated;
grant execute on function public.admin_list_usage_events(uuid, timestamptz, timestamptz, text, public.usage_status, integer, text) to authenticated;
grant execute on function public.admin_set_contract_end_date(uuid, date, text) to authenticated;
