-- Backfill (ajuste 1): mesmo caminho do trigger de cadastro, sem UPDATE solto em auth.users.
-- Resultado esperado em 30/11: os 6 usuários como cliente (o colaborador entrou pela Microsoft).
-- Em seguida, promover o primeiro admin pelo runbook de deploy (supabase/README.md).
select private.assign_initial_role(id) from auth.users order by created_at;
