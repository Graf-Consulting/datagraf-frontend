-- Papel no cadastro e no JWT (backlog V1-E2)

-- Espelho do papel em auth.users.raw_app_meta_data (a fonte de verdade é public.user_roles)
create function private.sync_role_mirror(p_user_id uuid) returns void
language sql security definer set search_path = '' as $$
  update auth.users u
     set raw_app_meta_data = coalesce(u.raw_app_meta_data, '{}'::jsonb)
                             || jsonb_build_object('role', r.role)
    from public.user_roles r
   where r.user_id = u.id and u.id = p_user_id;
$$;

-- Revoga todas as sessões (os refresh tokens caem em cascata). O access token vigente expira
-- em até 900 s; ações sensíveis já relêem o papel do banco.
create function private.revoke_sessions(p_user_id uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_n integer;
begin
  delete from auth.sessions where user_id = p_user_id;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- ÚNICO caminho de atribuição automática de papel: usado pelo trigger de cadastro e pelo backfill.
-- Regra (Q-14): só Google com e-mail verificado do domínio corporativo vira analista; Microsoft e
-- qualquer outro caso nascem cliente. Nunca cria admin. Idempotente: não mexe em quem já tem papel.
create function private.assign_initial_role(p_user_id uuid) returns public.app_role
language plpgsql security definer set search_path = '' as $$
declare
  v_user     auth.users;
  v_existing public.app_role;
  v_role     public.app_role;
  v_email    text;
  v_domain   text;
  v_provider text;
  v_verified boolean;
begin
  select * into v_user from auth.users where id = p_user_id;
  if not found then
    raise exception 'usuário % não existe', p_user_id;
  end if;

  select role into v_existing from public.user_roles where user_id = p_user_id;
  if found then
    perform private.sync_role_mirror(p_user_id);
    return v_existing;
  end if;

  v_email    := lower(coalesce(v_user.email, ''));
  v_domain   := case when v_email ~ '^[^@]+@[^@]+$' then split_part(v_email, '@', 2) end;
  v_provider := v_user.raw_app_meta_data ->> 'provider';
  v_verified := coalesce((v_user.raw_user_meta_data ->> 'email_verified')::boolean, false);

  if v_provider = 'google' and v_verified
     and v_domain = (private.cfg('corporate_email_domain') #>> '{}') then
    v_role := 'analista';
  else
    v_role := 'cliente';
  end if;

  insert into public.user_roles (user_id, role) values (p_user_id, v_role);

  if v_role = 'cliente' then
    perform private.current_quota_period(p_user_id);   -- provisiona plano default + 1º ciclo
  end if;

  perform private.sync_role_mirror(p_user_id);

  insert into public.audit_log (actor_id, target_user_id, acao, before, after, nota)
  values (null, p_user_id, 'assign_initial_role', null,
          jsonb_build_object('role', v_role, 'provider', v_provider), 'automático (cadastro/backfill)');

  return v_role;
end $$;

create function private.on_auth_user_created() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.assign_initial_role(new.id);
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.on_auth_user_created();

-- Custom Access Token Hook: claim app_metadata.role lido do banco a cada emissão.
-- Conta desativada não recebe token. Ativar em Authentication → Hooks (Custom Access Token).
create function public.custom_access_token_hook(event jsonb) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  v_role   public.app_role;
  v_status public.user_status;
  v_claims jsonb := event -> 'claims';
begin
  select role, status into v_role, v_status
  from public.user_roles where user_id = (event ->> 'user_id')::uuid;

  if found and v_status = 'desativado' then
    return jsonb_build_object('error', jsonb_build_object(
      'http_code', 403, 'message', 'Conta desativada. Fale com o administrador.'));
  end if;

  if jsonb_typeof(v_claims -> 'app_metadata') is distinct from 'object' then
    v_claims := jsonb_set(v_claims, '{app_metadata}', '{}'::jsonb);
  end if;

  if v_role is not null then
    v_claims := jsonb_set(v_claims, '{app_metadata,role}', to_jsonb(v_role::text));
  else
    v_claims := v_claims #- '{app_metadata,role}';
  end if;

  return jsonb_set(event, '{claims}', v_claims);
end $$;

grant usage on schema public to supabase_auth_admin;
grant execute on function public.custom_access_token_hook(jsonb) to supabase_auth_admin;
revoke execute on function public.custom_access_token_hook(jsonb) from public, anon, authenticated;
grant select on table public.user_roles to supabase_auth_admin;
create policy "auth admin reads roles" on public.user_roles
  as permissive for select to supabase_auth_admin using (true);
