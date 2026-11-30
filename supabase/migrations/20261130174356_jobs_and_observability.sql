-- Jobs (renovação de ciclos e TTL de reservas) e views de observabilidade (backlog V1-E3-T5, E4-T3, E8)

create extension if not exists pg_cron;

select cron.schedule('roles-renew-periods', '15 3 * * *', 'select private.renew_all_periods()');      -- 00:15 BRT
select cron.schedule('roles-expire-reservations', '*/5 * * * *', 'select private.expire_reservations()');

-- Uso por ciclo: usado e não usado por chave (histórico de cada mês)
create view public.usage_by_period with (security_invoker = true) as
select p.id as quota_period_id, p.user_id, pl.slug as plan_slug, p.seq, p.period_start, p.period_end,
       p.closed_at, c.chave, c.limite, c.usadas, c.limite - c.usadas as nao_usado,
       round(100.0 * c.usadas / nullif(c.limite, 0), 1) as pct_uso
from public.quota_periods p
join public.plans pl on pl.id = p.plan_id
join public.usage_counters c on c.quota_period_id = p.id;

-- Uso por dia (só tracking; nenhuma checagem lê esta view)
create view public.usage_daily with (security_invoker = true) as
select (e.reserved_at at time zone 'America/Sao_Paulo')::date as dia, e.user_id, e.role_snapshot,
       e.acao, e.modo,
       sum(e.quantidade) filter (where e.status = 'confirmado') as confirmadas,
       sum(e.quantidade) filter (where e.status = 'estornado')  as estornadas,
       sum(e.quantidade) filter (where e.status = 'reservado')  as reservadas
from public.usage_events e
group by 1, 2, 3, 4, 5;

-- Saúde do mecanismo: estornos por TTL e rejeições (403/429) por dia
create view public.usage_health with (security_invoker = true) as
select dia, sum(ttl) as estornos_ttl, sum(r403) as rejeicoes_403, sum(r429) as rejeicoes_429
from (
  select (refunded_at at time zone 'America/Sao_Paulo')::date as dia, count(*) as ttl, 0 as r403, 0 as r429
  from public.usage_events where refund_reason = 'ttl' group by 1
  union all
  select (created_at at time zone 'America/Sao_Paulo')::date, 0,
         count(*) filter (where http_status = 403), count(*) filter (where http_status = 429)
  from public.usage_rejections group by 1
) t
group by dia;

revoke all on public.usage_by_period, public.usage_daily, public.usage_health from anon;

-- Funções internas não são executáveis por clientes da API (só is_admin, usada nas policies)
revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_admin(uuid) to authenticated;
alter default privileges in schema private revoke execute on functions from public;
