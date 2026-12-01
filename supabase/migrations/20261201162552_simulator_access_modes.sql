-- Modos do simulador em `acessos` + teto de execução síncrona (v1, 2ª rodada, 01/12)
--
-- REGISTRO CONCEITUAL
-- * `acessos` = QUAIS formas de simular o cliente contratou (decisão de contrato). O simulador tem
--   três formas, com chaves de modo em inglês; os nomes de produto (extrator, simulador) não mudam:
--     simulador:single_pair               par único (antes "simulador:par_unico")
--     simulador:od_matrix                 matriz OD
--     simulador:multimodal_alternatives   alternativas multimodal
--   A API chama reserve_usage com p_modo = 'single_pair' | 'od_matrix' | 'multimodal_alternatives';
--   private.has_access aceita a ação inteira ("simulador") ou "simulador:<modo>".
-- * sync × async NÃO é entitlement. A API conta os pares de cálculo da requisição e decide a
--   execução comparando com platform_config 'simulador.sync_max_pares' (abaixo).
--
-- Escritas pelas funções admin_* (auditadas; nesta migration o autor fica nulo, como no bootstrap).
-- admin_update_plan_limits também atualiza o limits_snapshot do ciclo ABERTO de quem está no plano.
-- Ciclos fechados e usage_events não são tocados: histórico é imutável.
-- Não mexe em simulacoes_por_mes, consultas_por_mes, extrator_linhas_por_consulta nem
-- pares_simulacao_total (chave opcional, sem seed).

select public.admin_update_plan_limits('teste',
  (select limits from public.plans where slug = 'teste')
  || jsonb_build_object('acessos', jsonb_build_array('extrator', 'simulador:single_pair')));

select public.admin_update_plan_limits('starter-pack',
  (select limits from public.plans where slug = 'starter-pack')
  || jsonb_build_object('acessos', jsonb_build_array('extrator', 'simulador:single_pair',
                                                     'simulador:od_matrix',
                                                     'simulador:multimodal_alternatives')));

-- Rename em overrides de cliente, se houver (em 01/12 não havia nenhum)
select public.admin_set_override(uq.user_id,
  jsonb_set(uq.overrides, '{acessos}',
    (select coalesce(jsonb_agg(case when a = 'simulador:par_unico' then 'simulador:single_pair' else a end), '[]'::jsonb)
       from jsonb_array_elements_text(uq.overrides -> 'acessos') a)))
from public.user_quotas uq
where uq.overrides -> 'acessos' ? 'simulador:par_unico';

-- Teto de execução síncrona do simulador.
-- Fronteira sync/async decidida pela API por volume de PARES DE CÁLCULO: cada impedância marcada na
-- matriz OD é um cálculo completo por par (ex.: 10 pares × 3 impedâncias = 30 pares de cálculo).
-- Até o teto, roda síncrono; acima, vai para fila. Valor inicial 500, calibrável sem deploy
-- (é só uma linha em platform_config). A calibração usa os dados do piloto interno (usage_events).
insert into public.platform_config (key, value)
values ('simulador.sync_max_pares', '500'::jsonb)
on conflict (key) do nothing;
