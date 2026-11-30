-- Camada comum do painel admin (backlog V1-E6/E7). Disciplina obrigatória: toda escrita de
-- papel/cota/plano passa por estas funções, que validam o admin (leitura fresca do banco) e auditam.
-- Chamadas pelo Next.js com o JWT do próprio admin (auth.uid() = autor da auditoria).
-- Conexão direta ao banco (SQL editor, superusuário) sem JWT = bootstrap: autor nulo na auditoria.

create function private.require_admin() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    if session_user = 'authenticator' then   -- chamada via API sem usuário (anon/service role)
      raise exception 'apenas admin' using errcode = '42501';
    end if;
    return null;                              -- bootstrap via SQL direto
  end if;
  if not private.is_admin(v_uid) then
    raise exception 'apenas admin' using errcode = '42501';
  end if;
  return v_uid;
end $$;

create function private.audit(p_actor uuid, p_target uuid, p_acao text, p_before jsonb,
                              p_after jsonb, p_nota text) returns void
language sql security definer set search_path = '' as $$
  insert into public.audit_log (actor_id, target_user_id, acao, before, after, nota)
  values (p_actor, p_target, p_acao, p_before, p_after,
          coalesce(p_nota, case when p_actor is null then 'bootstrap (SQL)' end));
$$;

create function private.active_admins() returns integer
language sql stable security definer set search_path = '' as $$
  select count(*)::integer from public.user_roles where role = 'admin' and status = 'ativo';
$$;

-- Alterar papel. Revoga as sessões do alvo para o novo papel valer no próximo login.
create function public.admin_set_role(p_target uuid, p_role public.app_role, p_nota text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_actor  uuid := private.require_admin();
  v_before public.user_roles;
begin
  select * into v_before from public.user_roles where user_id = p_target for update;
  if not found then
    raise exception 'usuário sem papel (ainda não fez login?)' using errcode = 'P0002';
  end if;
  if v_before.role = p_role then
    return jsonb_build_object('changed', false, 'role', p_role);
  end if;
  if v_before.role = 'admin' and v_before.status = 'ativo' and private.active_admins() <= 1 then
    raise exception 'não é possível rebaixar o último admin ativo';
  end if;

  update public.user_roles set role = p_role, updated_at = now() where user_id = p_target;
  if p_role = 'cliente' then
    perform private.current_quota_period(p_target);   -- garante plano default + ciclo
  end if;
  perform private.sync_role_mirror(p_target);
  perform private.revoke_sessions(p_target);
  perform private.audit(v_actor, p_target, 'set_role',
    jsonb_build_object('role', v_before.role), jsonb_build_object('role', p_role), p_nota);
  return jsonb_build_object('changed', true, 'role', p_role);
end $$;

-- Liberar plano (starter pack) ou rebaixar para teste. A data de hoje vira a âncora (Q-15).
create function public.admin_release_plan(p_target uuid, p_plan_slug text,
                                          p_overrides jsonb default '{}'::jsonb,
                                          p_contract_end_date date default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_actor  uuid := private.require_admin();
  v_plan   public.plans;
  v_role   public.app_role;
  v_before public.user_quotas;
  v_open   uuid;
  v_pid    uuid;
begin
  select role into v_role from public.user_roles where user_id = p_target;
  if v_role is distinct from 'cliente' then
    raise exception 'planos só se aplicam a clientes';
  end if;
  select * into v_plan from public.plans where slug = p_plan_slug and ativo;
  if not found then
    raise exception 'plano % não existe ou está inativo', p_plan_slug;
  end if;
  if jsonb_typeof(coalesce(p_overrides, '{}'::jsonb)) <> 'object' then
    raise exception 'overrides deve ser um objeto JSON';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('quota_period:' || p_target::text, 0));
  select * into v_before from public.user_quotas where user_id = p_target;

  select id into v_open from public.quota_periods where user_id = p_target and closed_at is null;
  if v_open is not null then
    perform private.close_period(v_open);
  end if;

  insert into public.user_quotas (user_id, plan_id, overrides, anchor_date, contract_end_date, released_by, released_at)
  values (p_target, v_plan.id, coalesce(p_overrides, '{}'::jsonb), private.today(), p_contract_end_date, v_actor, now())
  on conflict (user_id) do update
    set plan_id = excluded.plan_id, overrides = excluded.overrides, anchor_date = excluded.anchor_date,
        contract_end_date = excluded.contract_end_date, released_by = excluded.released_by,
        released_at = excluded.released_at;

  v_pid := private.open_period(p_target, 0);

  perform private.audit(v_actor, p_target, 'release_plan', to_jsonb(v_before),
    (select to_jsonb(q) from public.user_quotas q where q.user_id = p_target) || jsonb_build_object('plan_slug', p_plan_slug),
    null);
  return jsonb_build_object('plan', p_plan_slug, 'period_id', v_pid, 'anchor_date', private.today());
end $$;

-- Overrides do cliente (ex.: plano generoso de parceiro). Vale já no ciclo aberto.
create function public.admin_set_override(p_target uuid, p_overrides jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_actor  uuid := private.require_admin();
  v_before jsonb;
begin
  if jsonb_typeof(coalesce(p_overrides, '{}'::jsonb)) <> 'object' then
    raise exception 'overrides deve ser um objeto JSON';
  end if;
  perform private.current_quota_period(p_target);   -- garante a linha de user_quotas
  select overrides into v_before from public.user_quotas where user_id = p_target for update;
  if not found then
    raise exception 'overrides só se aplicam a clientes';
  end if;
  update public.user_quotas set overrides = coalesce(p_overrides, '{}'::jsonb) where user_id = p_target;
  perform private.refresh_open_period(p_target);
  perform private.audit(v_actor, p_target, 'set_override',
    jsonb_build_object('overrides', v_before), jsonb_build_object('overrides', p_overrides), null);
  return private.resolve_effective_limits(p_target);
end $$;

-- Ajustar os limites de um plano sem código novo. Vale já nos ciclos abertos de quem usa o plano.
create function public.admin_update_plan_limits(p_plan_slug text, p_limits jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_actor  uuid := private.require_admin();
  v_before jsonb;
  r record;
begin
  if jsonb_typeof(p_limits) <> 'object' then
    raise exception 'limits deve ser um objeto JSON';
  end if;
  select limits into v_before from public.plans where slug = p_plan_slug for update;
  if not found then
    raise exception 'plano % não existe', p_plan_slug;
  end if;
  update public.plans set limits = p_limits, updated_at = now() where slug = p_plan_slug;
  for r in select uq.user_id from public.user_quotas uq join public.plans p on p.id = uq.plan_id
           where p.slug = p_plan_slug loop
    perform private.refresh_open_period(r.user_id);
  end loop;
  perform private.audit(v_actor, null, 'update_plan_limits',
    jsonb_build_object('plan', p_plan_slug, 'limits', v_before),
    jsonb_build_object('plan', p_plan_slug, 'limits', p_limits), null);
  return jsonb_build_object('plan', p_plan_slug, 'limits', p_limits);
end $$;

create function public.admin_revoke_sessions(p_target uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := private.require_admin();
  v_n     integer;
begin
  v_n := private.revoke_sessions(p_target);
  perform private.audit(v_actor, p_target, 'revoke_sessions', null, jsonb_build_object('sessions', v_n), null);
  return jsonb_build_object('sessions_revoked', v_n);
end $$;

-- Desligamento (Q-19), parte do banco: status desativado + sessões revogadas + auditoria.
-- O banimento no Auth (ban_duration '876000h') é feito pelo painel com a Admin API, logo antes.
-- Banir, nunca deletar: auth.users e o histórico ficam preservados.
create function public.admin_ban_user(p_target uuid, p_nota text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_actor  uuid := private.require_admin();
  v_before public.user_roles;
  v_n      integer;
begin
  if p_target = v_actor then
    raise exception 'um admin não pode banir a si mesmo';
  end if;
  select * into v_before from public.user_roles where user_id = p_target for update;
  if not found then
    raise exception 'usuário sem papel' using errcode = 'P0002';
  end if;
  if v_before.role = 'admin' and v_before.status = 'ativo' and private.active_admins() <= 1 then
    raise exception 'não é possível banir o último admin ativo';
  end if;
  update public.user_roles set status = 'desativado', updated_at = now() where user_id = p_target;
  v_n := private.revoke_sessions(p_target);
  perform private.audit(v_actor, p_target, 'ban_user',
    jsonb_build_object('status', v_before.status),
    jsonb_build_object('status', 'desativado', 'sessions_revoked', v_n), p_nota);
  return jsonb_build_object('status', 'desativado', 'sessions_revoked', v_n);
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.admin_set_role(uuid, public.app_role, text)',
    'public.admin_release_plan(uuid, text, jsonb, date)',
    'public.admin_set_override(uuid, jsonb)',
    'public.admin_update_plan_limits(text, jsonb)',
    'public.admin_revoke_sessions(uuid)',
    'public.admin_ban_user(uuid, text)'
  ] loop
    execute format('revoke execute on function %s from public, anon, service_role', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
