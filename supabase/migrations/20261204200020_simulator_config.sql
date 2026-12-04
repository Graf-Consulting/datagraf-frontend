-- RPC public.simulator_config() para a API (decisão D34 do PRD da API, 04/12)
--
-- A API precisa de configurações do simulador que moram em public.platform_config, mas a tabela só
-- é legível por admin. Em vez de dar SELECT na tabela, esta função devolve SOMENTE duas chaves,
-- nomeadas uma a uma. Nenhuma outra chave da platform_config sai por aqui, nem as que surgirem depois.
--
--   sync_max_pares           <- platform_config 'simulador.sync_max_pares'  (default 500)
--   reservation_ttl_seconds  <- platform_config 'reservation_ttl_seconds'   (default 3600)
--
-- Chave ausente (ou com valor que não é número) devolve o default em vez de falhar.
-- Executável apenas pela service_role (a API); anon e authenticated não chamam.

create or replace function public.simulator_config() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'sync_max_pares', coalesce(
      (select (value #>> '{}')::integer from public.platform_config
        where key = 'simulador.sync_max_pares' and jsonb_typeof(value) = 'number'),
      500),
    'reservation_ttl_seconds', coalesce(
      (select (value #>> '{}')::integer from public.platform_config
        where key = 'reservation_ttl_seconds' and jsonb_typeof(value) = 'number'),
      3600)
  );
$$;

comment on function public.simulator_config() is
  'Config do simulador para a API: { sync_max_pares, reservation_ttl_seconds } da platform_config, com defaults 500 e 3600. Só service_role.';

revoke all on function public.simulator_config() from public, anon, authenticated;
grant execute on function public.simulator_config() to service_role;

-- Seeds (já existiam em 04/12; idempotente, não sobrescreve valores calibrados)
insert into public.platform_config (key, value) values
  ('simulador.sync_max_pares', '500'::jsonb),
  ('reservation_ttl_seconds', '3600'::jsonb)
on conflict (key) do nothing;
