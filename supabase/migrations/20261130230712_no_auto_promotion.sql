-- Remove a auto-promoção a analista por login Google (revisão da Q-14, 30/11)
--
-- O e-mail corporativo da GRAF é Microsoft 365, não Google Workspace. Qualquer pessoa com (ou que
-- já teve) uma caixa @grafconsulting.com.br pode criar uma conta Google pessoal com esse endereço,
-- confirmada por código, e o Google entrega email_verified = true. A conta sobrevive ao apagamento
-- da caixa, então um ex-colaborador nasceria analista (sem limite de cota) no primeiro login.
-- O claim `hd` do Google não resolve, porque só existe em domínios Google Workspace.
--
-- Nova regra: todo usuário nasce cliente, qualquer que seja o provedor. Analista e admin são sempre
-- promovidos manualmente (admin_set_role, auditado). A auto-promoção só volta com checagem do
-- tenant Azure da GRAF (evolução). A chave corporate_email_domain fica em platform_config para isso.

create or replace function private.assign_initial_role(p_user_id uuid) returns public.app_role
language plpgsql security definer set search_path = '' as $$
declare
  v_existing public.app_role;
  v_provider text;
begin
  select raw_app_meta_data ->> 'provider' into v_provider from auth.users where id = p_user_id;
  if not found then
    raise exception 'usuário % não existe', p_user_id;
  end if;

  select role into v_existing from public.user_roles where user_id = p_user_id;
  if found then
    perform private.sync_role_mirror(p_user_id);
    return v_existing;
  end if;

  insert into public.user_roles (user_id, role) values (p_user_id, 'cliente');
  perform private.current_quota_period(p_user_id);   -- provisiona plano default + 1º ciclo
  perform private.sync_role_mirror(p_user_id);

  insert into public.audit_log (actor_id, target_user_id, acao, before, after, nota)
  values (null, p_user_id, 'assign_initial_role', null,
          jsonb_build_object('role', 'cliente', 'provider', v_provider), 'automático (cadastro/backfill)');

  return 'cliente';
end $$;
