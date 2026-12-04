-- POOL · Histórico do GPS fora do banco (passo 1 de 3)
-- Cria: pasta privada "historico-gps" no Storage, tabela arquivos_gps (registro dos dias arquivados)
-- e duas funções que montam o CSV de um dia. NÃO apaga nada.
insert into storage.buckets (id, name, public) values ('historico-gps', 'historico-gps', false)
on conflict (id) do nothing;

create table if not exists public.arquivos_gps (
  dia date primary key,
  linhas int not null,
  bytes int not null,
  caminho text not null,
  arquivado_em timestamptz not null default now()
);
alter table public.arquivos_gps enable row level security;
drop policy if exists leitura on public.arquivos_gps;
create policy leitura on public.arquivos_gps for select to anon, authenticated using (true);
grant select on public.arquivos_gps to anon, authenticated;
grant all on public.arquivos_gps to service_role;

create or replace function public.posicoes_csv(p_dia date)
returns table(linhas int, csv text)
language sql stable security definer set search_path = public as $$
  select count(*)::int,
         'em,veiculo,motorista,lat,lng,precisao,velocidade,fonte' || E'\n' ||
         coalesce(string_agg(
           to_char(p.em at time zone 'America/Sao_Paulo', 'YYYY-MM-DD"T"HH24:MI:SS') || ',' ||
           coalesce(v.codigo, p.veiculo_id::text) || ',' ||
           coalesce(replace(m.nome, ',', ' '), coalesce(p.motorista_id::text, '')) || ',' ||
           p.lat || ',' || p.lng || ',' || coalesce(p.precisao::text, '') || ',' ||
           coalesce(p.velocidade::text, '') || ',' || coalesce(p.fonte, ''),
           E'\n' order by p.em), '')
  from public.posicoes p
  left join public.veiculos v on v.id = p.veiculo_id
  left join public.motoristas m on m.id = p.motorista_id
  where p.em >= (p_dia::timestamp at time zone 'America/Sao_Paulo')
    and p.em <  ((p_dia + 1)::timestamp at time zone 'America/Sao_Paulo');
$$;
revoke all on function public.posicoes_csv(date) from public, anon, authenticated;
grant execute on function public.posicoes_csv(date) to service_role;

create or replace function public.dias_gps_pendentes()
returns setof date language sql stable security definer set search_path = public as $$
  select distinct (em at time zone 'America/Sao_Paulo')::date d from public.posicoes
  where (em at time zone 'America/Sao_Paulo')::date < (now() at time zone 'America/Sao_Paulo')::date
    and (em at time zone 'America/Sao_Paulo')::date not in (select dia from public.arquivos_gps)
  order by 1;
$$;
revoke all on function public.dias_gps_pendentes() from public, anon, authenticated;
grant execute on function public.dias_gps_pendentes() to service_role;

select 'passo 1 ok' as resultado;
