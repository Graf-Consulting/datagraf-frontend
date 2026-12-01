-- Roles e cotas v1 — schema base (backlog V1-E1)
-- Fonte de verdade do papel: public.user_roles. Cotas por ciclo mensal em quota_periods/usage_counters.
-- FKs para auth.users com ON DELETE RESTRICT: desligamento é banimento, nunca delete (Q-19).

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create type public.app_role as enum ('cliente', 'analista', 'admin');
create type public.user_status as enum ('ativo', 'desativado');
create type public.usage_status as enum ('reservado', 'confirmado', 'estornado');

-- Papéis -------------------------------------------------------------------
create table public.user_roles (
  user_id    uuid primary key references auth.users (id) on delete restrict,
  role       public.app_role not null,
  status     public.user_status not null default 'ativo',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Planos (limites em JSONB, editáveis sem código) ---------------------------
create table public.plans (
  id     uuid primary key default gen_random_uuid(),
  slug   text not null unique,
  nome   text not null,
  limits jsonb not null default '{}'::jsonb check (jsonb_typeof(limits) = 'object'),
  ativo  boolean not null default true,
  updated_at timestamptz not null default now()
);

-- Configuração vigente do cliente avulso -----------------------------------
create table public.user_quotas (
  user_id           uuid primary key references auth.users (id) on delete restrict,
  plan_id           uuid not null references public.plans (id) on delete restrict,
  overrides         jsonb not null default '{}'::jsonb check (jsonb_typeof(overrides) = 'object'),
  anchor_date       date not null,          -- data de liberação = âncora do ciclo mensal (Q-15)
  contract_end_date date,                   -- opcional, sem efeito na v1 (F2-8)
  released_by       uuid references auth.users (id) on delete restrict,
  released_at       timestamptz not null default now()
);

-- Histórico de ciclos ------------------------------------------------------
create table public.quota_periods (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users (id) on delete restrict,
  plan_id         uuid not null references public.plans (id) on delete restrict,
  anchor_date     date not null,
  seq             integer not null check (seq >= 0),   -- n-ésimo mês a partir da âncora
  period_start    date not null,
  period_end      date not null,                       -- exclusivo
  limits_snapshot jsonb not null,
  closed_at       timestamptz,
  usage_summary   jsonb,
  created_at      timestamptz not null default now(),
  check (period_end > period_start)
);
create unique index quota_periods_one_open_per_user on public.quota_periods (user_id) where closed_at is null;
create index quota_periods_user_start on public.quota_periods (user_id, period_start desc);

-- Contadores atômicos por ciclo e chave (Q-17) ------------------------------
create table public.usage_counters (
  quota_period_id uuid not null references public.quota_periods (id) on delete restrict,
  user_id         uuid not null references auth.users (id) on delete restrict,
  chave           text not null,         -- ex.: 'simulacoes_por_mes'
  limite          integer not null check (limite >= 0),
  usadas          integer not null default 0,
  primary key (quota_period_id, chave),
  check (usadas >= 0 and usadas <= limite)
);

-- Eventos de consumo (nunca apagados) ---------------------------------------
create table public.usage_events (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users (id) on delete restrict,
  org_id          uuid,                  -- preparo da v2
  quota_period_id uuid references public.quota_periods (id) on delete restrict,
  acao            text not null,
  modo            text,
  chave           text,                  -- contador debitado (null = sem teto ou interno)
  quantidade      integer not null check (quantidade > 0),
  status          public.usage_status not null default 'reservado',
  idempotency_key text not null unique,
  role_snapshot   public.app_role not null,
  reserved_at     timestamptz not null default now(),
  expires_at      timestamptz not null,
  confirmed_at    timestamptz,
  refunded_at     timestamptz,
  refund_reason   text check (refund_reason in ('erro', 'cancelado', 'ttl'))
);
create index usage_events_user_period on public.usage_events (user_id, quota_period_id, status);
create index usage_events_pending on public.usage_events (expires_at) where status = 'reservado';
create index usage_events_org on public.usage_events (org_id) where org_id is not null;
create index usage_events_reserved_at on public.usage_events (reserved_at);

-- Auditoria (só insert) ------------------------------------------------------
create table public.audit_log (
  id             bigint generated always as identity primary key,
  actor_id       uuid references auth.users (id) on delete restrict,
  target_user_id uuid references auth.users (id) on delete restrict,
  acao           text not null,
  before         jsonb,
  after          jsonb,
  nota           text,
  created_at     timestamptz not null default now()
);
create index audit_log_target on public.audit_log (target_user_id, created_at desc);

-- Configuração da plataforma -------------------------------------------------
create table public.platform_config (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now()
);

-- Proteções: usage_events nunca é apagado; audit_log é append-only -----------
create function private.forbid_change() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception '% em %.% não é permitido', tg_op, tg_table_schema, tg_table_name;
end $$;

create trigger usage_events_no_delete before delete on public.usage_events
  for each row execute function private.forbid_change();
create trigger audit_log_append_only before update or delete on public.audit_log
  for each row execute function private.forbid_change();

-- RLS ------------------------------------------------------------------------
alter table public.user_roles      enable row level security;
alter table public.plans           enable row level security;
alter table public.user_quotas     enable row level security;
alter table public.quota_periods   enable row level security;
alter table public.usage_counters  enable row level security;
alter table public.usage_events    enable row level security;
alter table public.audit_log       enable row level security;
alter table public.platform_config enable row level security;

-- Leitura fresca do papel (ações sensíveis e policies de admin)
create function private.is_admin(p_user_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.user_roles
    where user_id = p_user_id and role = 'admin' and status = 'ativo'
  );
$$;
grant usage on schema private to authenticated, service_role;
grant execute on function private.is_admin(uuid) to authenticated, service_role;

-- Cada usuário lê só o que é seu; admin lê tudo. Ninguém escreve direto: escrita só via funções.
create policy "own or admin" on public.user_roles     for select to authenticated using (user_id = (select auth.uid()) or private.is_admin((select auth.uid())));
create policy "own or admin" on public.user_quotas    for select to authenticated using (user_id = (select auth.uid()) or private.is_admin((select auth.uid())));
create policy "own or admin" on public.quota_periods  for select to authenticated using (user_id = (select auth.uid()) or private.is_admin((select auth.uid())));
create policy "own or admin" on public.usage_counters for select to authenticated using (user_id = (select auth.uid()) or private.is_admin((select auth.uid())));
create policy "own or admin" on public.usage_events   for select to authenticated using (user_id = (select auth.uid()) or private.is_admin((select auth.uid())));
create policy "authenticated read" on public.plans    for select to authenticated using (true);
create policy "admin read" on public.audit_log        for select to authenticated using (private.is_admin((select auth.uid())));
create policy "admin read" on public.platform_config  for select to authenticated using (private.is_admin((select auth.uid())));

revoke insert, update, delete, truncate on
  public.user_roles, public.plans, public.user_quotas, public.quota_periods,
  public.usage_counters, public.usage_events, public.audit_log, public.platform_config
  from anon, authenticated;
revoke all on
  public.user_roles, public.plans, public.user_quotas, public.quota_periods,
  public.usage_counters, public.usage_events, public.audit_log, public.platform_config
  from anon;

-- Seeds (O-02 / Q-20: calibração inicial, ajustável com admin_update_plan_limits) --
insert into public.plans (slug, nome, limits) values
  ('teste', 'Teste', '{
     "acessos": ["extrator", "simulador:par_unico"],
     "simulacoes_por_mes": 5,
     "consultas_por_mes": 5,
     "extrator_linhas_por_consulta": 1000
   }'),
  ('starter-pack', 'Starter pack', '{
     "acessos": ["extrator", "simulador:par_unico"],
     "simulacoes_por_mes": 50,
     "consultas_por_mes": 50,
     "extrator_linhas_por_consulta": 5000
   }');

insert into public.platform_config (key, value) values
  ('default_plan_slug',        '"teste"'),
  ('corporate_email_domain',   '"grafconsulting.com.br"'),
  ('reservation_ttl_seconds',  '3600'),   -- 2x o timeout da operação; ajustar quando o timeout real for conhecido
  ('action_counter_keys',      '{"simulador": "simulacoes_por_mes", "extrator": "consultas_por_mes"}');
