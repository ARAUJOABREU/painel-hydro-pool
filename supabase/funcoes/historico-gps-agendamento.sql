-- POOL · Histórico do GPS fora do banco (passo 2 de 2): agendamento
-- 1) 03:37 (Brasília) todo dia: arquiva no Storage os dias que faltam (função arquivar-gps).
-- 2) 03:57 (Brasília) todo dia: apaga do banco as posições com mais de 15 dias,
--    MAS só de dias que já têm arquivo em arquivos_gps. Dia sem arquivo nunca é apagado.
--    (Antes apagava tudo com mais de 45 dias, sem arquivar.)
select cron.schedule('arquivar-gps', '37 6 * * *', $$
  select net.http_post(url := 'https://rjecimutcmnegnmvdzpj.supabase.co/functions/v1/arquivar-gps',
    headers := '{"Content-Type":"application/json"}'::jsonb, body := '{}'::jsonb, timeout_milliseconds := 120000)
$$);

select cron.schedule('limpar-posicoes', '57 6 * * *', $$
  delete from public.posicoes
  where em < now() - interval '15 days'
    and (em at time zone 'America/Sao_Paulo')::date in (select dia from public.arquivos_gps)
$$);

select jobname, schedule from cron.job order by jobname;
