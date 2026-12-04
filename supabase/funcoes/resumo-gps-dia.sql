-- POOL · Resumo diário do GPS por carro (passo 3) — usado pela planilha do Google Sheets.
-- Só leitura: um resumo por carro por dia (horário de Brasília). Não apaga nada.
-- km: soma dos trechos entre posições seguidas com até 5 min de intervalo, ignorando
--     tremor do GPS (trecho < 15 m) e saltos impossíveis (> 150 km/h).
create or replace function public.resumo_gps_dia(p_dia date)
returns table(dia date, carro text, motoristas text, primeira text, ultima text, posicoes int,
              km numeric, min_com_sinal int, passagens int, locais text)
language sql stable security definer set search_path = public as $$
  with p as (
    select p.*, lag(p.em) over w ant_em, lag(p.lat) over w ant_lat, lag(p.lng) over w ant_lng
    from public.posicoes p
    where p.em >= (p_dia::timestamp at time zone 'America/Sao_Paulo')
      and p.em <  ((p_dia + 1)::timestamp at time zone 'America/Sao_Paulo')
      and (p.precisao is null or p.precisao <= 80)
    window w as (partition by p.veiculo_id order by p.em)
  ), s as (
    select p.*, case when p.em - p.ant_em <= interval '5 minutes' then public.dist_m(p.ant_lat, p.ant_lng, p.lat, p.lng)::numeric end d,
           extract(epoch from p.em - p.ant_em)::numeric t
    from p
  )
  select p_dia, coalesce(v.codigo, s.veiculo_id::text),
         string_agg(distinct m.nome, ' / '),
         to_char(min(s.em) at time zone 'America/Sao_Paulo', 'HH24:MI'),
         to_char(max(s.em) at time zone 'America/Sao_Paulo', 'HH24:MI'),
         count(*)::int,
         round(coalesce(sum(s.d) filter (where s.d > 15 and s.d / nullif(s.t, 0) * 3.6 <= 150), 0) / 1000, 1),
         round(coalesce(sum(s.t) filter (where s.d is not null), 0) / 60)::int,
         (select count(*)::int from public.passagens_cerca pc where pc.veiculo_id = s.veiculo_id and pc.data = p_dia),
         (select string_agg(distinct pc.local_nome, ', ') from public.passagens_cerca pc where pc.veiculo_id = s.veiculo_id and pc.data = p_dia)
  from s
  left join public.veiculos v on v.id = s.veiculo_id
  left join public.motoristas m on m.id = s.motorista_id
  group by s.veiculo_id, v.codigo
  order by 2;
$$;
grant execute on function public.resumo_gps_dia(date) to anon, authenticated, service_role;

select * from public.resumo_gps_dia((now() at time zone 'America/Sao_Paulo')::date);
