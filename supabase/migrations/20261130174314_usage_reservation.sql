-- Consumo: reserva atômica, confirmação, estorno e TTL (backlog V1-E4, Q-17)
-- Regra: nada de ler saldo e depois escrever. O débito é um único UPDATE condicional.

create table public.usage_rejections (
  id          bigint generated always as identity primary key,
  user_id     uuid references auth.users (id) on delete restrict,
  acao        text,
  modo        text,
  http_status integer not null,
  motivo      text not null,
  created_at  timestamptz not null default now()
);
alter table public.usage_rejections enable row level security;
create policy "admin read" on public.usage_rejections for select to authenticated using (private.is_admin((select auth.uid())));
revoke all on public.usage_rejections from anon;
revoke insert, update, delete, truncate on public.usage_rejections from authenticated;
create trigger usage_rejections_append_only before update or delete on public.usage_rejections
  for each row execute function private.forbid_change();

-- "simulador" libera todos os modos; "simulador:par_unico" libera só esse modo
create function private.has_access(p_limits jsonb, p_acao text, p_modo text) returns boolean
language sql immutable set search_path = '' as $$
  select exists (
    select 1 from jsonb_array_elements_text(coalesce(p_limits -> 'acessos', '[]'::jsonb)) a
    where a = p_acao or (p_modo is not null and a = p_acao || ':' || p_modo)
  );
$$;

create function private.reject(p_user_id uuid, p_acao text, p_modo text, p_status integer,
                               p_motivo text, p_extra jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.usage_rejections (user_id, acao, modo, http_status, motivo)
  values (p_user_id, p_acao, p_modo, p_status, p_motivo);
  return jsonb_build_object('ok', false, 'http_status', p_status, 'motivo', p_motivo) || p_extra;
end $$;

create function private.event_result(p_event_id uuid, p_replay boolean) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('ok', e.status <> 'estornado', 'http_status', 200, 'event_id', e.id,
                            'status', e.status, 'chave', e.chave, 'idempotent_replay', p_replay)
  from public.usage_events e where e.id = p_event_id;
$$;

-- Reserva. Retorna http_status lógico: 200 ok, 400 entrada inválida, 403 sem papel/conta
-- desativada/ação fora de acessos, 409 chave de idempotência de outro usuário, 429 sem cota.
-- p_linhas: tamanho pedido numa consulta do extrator (teto extrator_linhas_por_consulta).
create function public.reserve_usage(
  p_user_id uuid, p_acao text, p_modo text, p_quantidade integer,
  p_idempotency_key text, p_linhas integer default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_res      jsonb;
  v_limits   jsonb;
  v_role     public.app_role;
  v_existing public.usage_events;
  v_period   uuid;
  v_chave    text;
  v_ev       uuid;
  v_usadas   integer;
  v_limite   integer;
  v_ttl      interval := make_interval(secs => (private.cfg('reservation_ttl_seconds') #>> '{}')::integer);
begin
  if p_user_id is null or p_acao is null or p_idempotency_key is null
     or p_quantidade is null or p_quantidade <= 0 then
    return jsonb_build_object('ok', false, 'http_status', 400, 'motivo', 'entrada inválida');
  end if;

  select * into v_existing from public.usage_events where idempotency_key = p_idempotency_key;
  if found then
    if v_existing.user_id <> p_user_id then
      return jsonb_build_object('ok', false, 'http_status', 409, 'motivo', 'chave de idempotência em uso');
    end if;
    return private.event_result(v_existing.id, true);
  end if;

  v_res := private.resolve_effective_limits(p_user_id);
  if v_res ->> 'role' is null then
    return private.reject(p_user_id, p_acao, p_modo, 403, 'usuário sem papel');
  end if;
  if v_res ->> 'status' = 'desativado' then
    return private.reject(p_user_id, p_acao, p_modo, 403, 'conta desativada');
  end if;
  v_role := (v_res ->> 'role')::public.app_role;

  -- Interno: pula a checagem de limite, mas o evento é gravado e segue o mesmo ciclo de vida
  if (v_res ->> 'bypass')::boolean then
    insert into public.usage_events (user_id, quota_period_id, acao, modo, chave, quantidade,
                                     idempotency_key, role_snapshot, expires_at)
    values (p_user_id, null, p_acao, p_modo, null, p_quantidade, p_idempotency_key, v_role, now() + v_ttl)
    on conflict (idempotency_key) do nothing
    returning id into v_ev;
    if v_ev is null then
      select id into v_ev from public.usage_events where idempotency_key = p_idempotency_key;
      return private.event_result(v_ev, true);
    end if;
    return private.event_result(v_ev, false);
  end if;

  v_limits := v_res -> 'limits';
  if not private.has_access(v_limits, p_acao, p_modo) then
    return private.reject(p_user_id, p_acao, p_modo, 403, 'ação ou modo não habilitado');
  end if;

  if p_acao = 'extrator' and p_linhas is not null
     and jsonb_typeof(v_limits -> 'extrator_linhas_por_consulta') = 'number'
     and p_linhas > (v_limits ->> 'extrator_linhas_por_consulta')::integer then
    return private.reject(p_user_id, p_acao, p_modo, 429, 'linhas acima do limite por consulta',
      jsonb_build_object('limite', (v_limits ->> 'extrator_linhas_por_consulta')::integer));
  end if;

  v_period := private.current_quota_period(p_user_id);
  v_chave  := private.cfg('action_counter_keys') ->> p_acao;

  begin
    insert into public.usage_events (user_id, quota_period_id, acao, modo, chave, quantidade,
                                     idempotency_key, role_snapshot, expires_at)
    values (p_user_id, v_period, p_acao, p_modo, v_chave, p_quantidade, p_idempotency_key, v_role, now() + v_ttl)
    on conflict (idempotency_key) do nothing
    returning id into v_ev;

    if v_ev is null then   -- mesma chave chegou em paralelo: devolve a reserva existente, sem novo débito
      select id into v_ev from public.usage_events where idempotency_key = p_idempotency_key;
      return private.event_result(v_ev, true);
    end if;

    if v_chave is not null then
      -- Débito atômico: confere e incrementa no mesmo comando. 0 linhas = sem cota ou sem teto.
      update public.usage_counters
         set usadas = usadas + p_quantidade
       where quota_period_id = v_period
         and chave = v_chave
         and usadas + p_quantidade <= limite
      returning usadas, limite into v_usadas, v_limite;

      if not found then
        if exists (select 1 from public.usage_counters
                   where quota_period_id = v_period and chave = v_chave) then
          raise exception 'cota excedida' using errcode = 'GQ429';
        end if;
        -- chave ausente no limite efetivo = sem teto: nada a debitar
        update public.usage_events set chave = null where id = v_ev;
      end if;
    end if;
  exception when sqlstate 'GQ429' then
    -- o bloco desfez o insert do evento
    select limite, usadas into v_limite, v_usadas
    from public.usage_counters where quota_period_id = v_period and chave = v_chave;
    return private.reject(p_user_id, p_acao, p_modo, 429, 'cota excedida',
      jsonb_build_object('chave', v_chave, 'limite', v_limite, 'usadas', v_usadas,
                         'restante', v_limite - v_usadas));
  end;

  return private.event_result(v_ev, false)
         || jsonb_build_object('limite', v_limite, 'usadas', v_usadas);
end $$;

-- Confirmação idempotente: transição condicional reservado → confirmado
create function public.confirm_usage(p_event_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_status public.usage_status;
begin
  update public.usage_events set status = 'confirmado', confirmed_at = now()
   where id = p_event_id and status = 'reservado';
  if found then
    return private.event_result(p_event_id, false);
  end if;

  select status into v_status from public.usage_events where id = p_event_id;
  if not found then
    return jsonb_build_object('ok', false, 'http_status', 404, 'motivo', 'evento não encontrado');
  end if;
  if v_status = 'confirmado' then
    return private.event_result(p_event_id, true);
  end if;
  return jsonb_build_object('ok', false, 'http_status', 409, 'motivo', 'evento já estornado');
end $$;

-- Estorno idempotente: só devolve saldo se a linha de fato mudou de reservado para estornado
create function public.refund_usage(p_event_id uuid, p_motivo text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_ev     public.usage_events;
  v_closed timestamptz;
begin
  if p_motivo not in ('erro', 'cancelado', 'ttl') then
    return jsonb_build_object('ok', false, 'http_status', 400, 'motivo', 'motivo inválido');
  end if;

  update public.usage_events
     set status = 'estornado', refunded_at = now(), refund_reason = p_motivo
   where id = p_event_id and status = 'reservado'
  returning * into v_ev;

  if found then
    if v_ev.chave is not null and v_ev.quota_period_id is not null then
      update public.usage_counters set usadas = usadas - v_ev.quantidade
       where quota_period_id = v_ev.quota_period_id and chave = v_ev.chave;
      select closed_at into v_closed from public.quota_periods where id = v_ev.quota_period_id;
      if v_closed is not null then   -- reserva de um ciclo já fechado: corrige o resumo
        update public.quota_periods set usage_summary = private.summarize_period(id)
         where id = v_ev.quota_period_id;
      end if;
    end if;
    return jsonb_build_object('ok', true, 'http_status', 200, 'event_id', p_event_id,
                              'status', 'estornado', 'idempotent_replay', false);
  end if;

  select * into v_ev from public.usage_events where id = p_event_id;
  if not found then
    return jsonb_build_object('ok', false, 'http_status', 404, 'motivo', 'evento não encontrado');
  end if;
  if v_ev.status = 'estornado' then
    return jsonb_build_object('ok', true, 'http_status', 200, 'event_id', p_event_id,
                              'status', 'estornado', 'idempotent_replay', true);
  end if;
  return jsonb_build_object('ok', false, 'http_status', 409, 'motivo', 'evento já confirmado');
end $$;

-- Reservas órfãs (navegador fechado) voltam ao saldo após o TTL
create function private.expire_reservations() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_n integer := 0;
  r record;
begin
  for r in select id from public.usage_events
           where status = 'reservado' and expires_at < now()
           for update skip locked
  loop
    perform public.refund_usage(r.id, 'ttl');
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

revoke execute on function public.reserve_usage(uuid, text, text, integer, text, integer) from public, anon, authenticated;
revoke execute on function public.confirm_usage(uuid) from public, anon, authenticated;
revoke execute on function public.refund_usage(uuid, text) from public, anon, authenticated;
grant execute on function public.reserve_usage(uuid, text, text, integer, text, integer) to service_role;
grant execute on function public.confirm_usage(uuid) to service_role;
grant execute on function public.refund_usage(uuid, text) to service_role;
