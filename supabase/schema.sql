-- =====================================================================
-- Painel HYDRO POOL — esquema do banco (Supabase / PostgreSQL)
-- Rode este arquivo uma vez no SQL Editor do Supabase.
-- =====================================================================

create extension if not exists "pgcrypto";

-- ---------- Função utilitária: updated_at automático ----------
create or replace function public.set_updated()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;

-- ---------- Perfis de acesso ----------
-- Todo usuário criado no Supabase Auth ganha um perfil.
-- papel: 'admin' (tudo), 'editor' (cria/edita demandas), 'leitor' (só visualiza)
create table if not exists public.perfis (
  id uuid primary key references auth.users(id) on delete cascade,
  nome text,
  email text,
  papel text not null default 'editor' check (papel in ('admin','editor','leitor')),
  created_at timestamptz not null default now()
);

create or replace function public.novo_usuario()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.perfis (id, email, nome, papel)
  values (new.id, new.email, split_part(new.email,'@',1),
          case when (select count(*) from public.perfis) = 0 then 'admin' else 'editor' end)
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.novo_usuario();

-- usuários que já existiam antes deste script (o mais antigo vira admin)
insert into public.perfis (id, email, nome, papel)
select u.id, u.email, split_part(u.email,'@',1),
       case when row_number() over (order by u.created_at) = 1
             and not exists (select 1 from public.perfis where papel='admin') then 'admin' else 'editor' end
from auth.users u
on conflict (id) do nothing;

create or replace function public.meu_papel()
returns text language sql stable security definer set search_path = public as $$
  select coalesce((select papel from public.perfis where id = auth.uid()), 'leitor');
$$;

-- ---------- Cadastros ----------
create table if not exists public.motoristas (
  id uuid primary key default gen_random_uuid(),
  nome text not null unique,
  funcao text default 'Motorista II',
  matricula text,
  admissao date,
  escolaridade text,
  area_atuacao text,            -- Interno / Externo / Interno e Externo
  cnh text,
  primeira_habilitacao date,
  liberacao_dirigir text,
  inicio_pool text,             -- texto livre: "Ambientação", "1 ano e 3 meses"...
  treinamentos text,
  foto text,                    -- foto reduzida (data URL JPEG ~30 KB)
  ativo boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid
);

create table if not exists public.veiculos (
  id uuid primary key default gen_random_uuid(),
  codigo text not null unique,  -- ex.: POOL 001, RESERVA 002
  categoria text not null default 'POOL' check (categoria in ('POOL','Reserva','Táxi','Outro')),
  placa text,
  modelo text,
  ativo boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid
);

create table if not exists public.tipos_demanda (
  id uuid primary key default gen_random_uuid(),
  nome text not null unique,
  cor text not null default '#43807A',
  descricao text,
  ativo boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid
);

-- ---------- Demandas (POOL interno, extras e táxi em uma única tabela) ----------
create table if not exists public.demandas (
  id uuid primary key default gen_random_uuid(),
  data date not null,
  hora time,                    -- horário de saída
  hora_fim time,                -- horário de chegada
  canal text not null default 'POOL Interno'
        check (canal in ('POOL Interno','Extra POOL','Táxi Externo')),
  tipo_id uuid references public.tipos_demanda(id) on delete set null,
  gerencia text,                -- gerência solicitante (GEADM, GAINF...)
  area text,                    -- área atendida
  solicitante text,             -- solicitante / passageiro / nome do cliente
  vinculo text check (vinculo in ('Hydro','Terceiro')),
  origem text,
  destino text,
  rota text,
  veiculo_id uuid references public.veiculos(id) on delete set null,
  motorista_id uuid references public.motoristas(id) on delete set null,
  status text not null default 'Pendente'
        check (status in ('Pendente','Em tratamento','Aprovado','Rejeitado','Em andamento','Concluído','Cancelado')),
  prioridade text not null default 'Normal' check (prioridade in ('Baixa','Normal','Alta','Urgente')),
  observacao text,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  updated_at timestamptz not null default now(),
  updated_by uuid
);
create index if not exists demandas_data_idx on public.demandas (data desc);
create index if not exists demandas_canal_idx on public.demandas (canal);
create index if not exists demandas_motorista_idx on public.demandas (motorista_id);

create table if not exists public.horas_extras (
  id uuid primary key default gen_random_uuid(),
  motorista_id uuid not null references public.motoristas(id) on delete cascade,
  data date not null,
  horas numeric(5,2) not null check (horas >= 0 and horas <= 24),
  motivo text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid
);
create index if not exists he_data_idx on public.horas_extras (data desc);

-- triggers updated_at
do $$
declare t text;
begin
  foreach t in array array['motoristas','veiculos','tipos_demanda','demandas','horas_extras'] loop
    execute format('drop trigger if exists trg_upd on public.%I', t);
    execute format('create trigger trg_upd before update on public.%I for each row execute function public.set_updated()', t);
  end loop;
end $$;

-- ---------- Permissões das tabelas (as regras RLS abaixo filtram o que cada um pode fazer) ----------
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.motoristas, public.veiculos, public.tipos_demanda, public.demandas, public.horas_extras to anon, authenticated;
grant select, update on public.perfis to authenticated;

-- ---------- Segurança (RLS) ----------
-- Só usuários logados enxergam os dados. Leitores não alteram nada.
-- Cadastros (motoristas, veículos, tipos) só admin altera.
do $$
declare t text;
begin
  foreach t in array array['motoristas','veiculos','tipos_demanda','demandas','horas_extras','perfis'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists ler on public.%I', t);
    execute format('create policy ler on public.%I for select to authenticated using (true)', t);
  end loop;

  foreach t in array array['demandas','horas_extras'] loop
    execute format('drop policy if exists gravar on public.%I', t);
    execute format($p$create policy gravar on public.%I for all to authenticated
                    using (public.meu_papel() in ('admin','editor'))
                    with check (public.meu_papel() in ('admin','editor'))$p$, t);
  end loop;

  foreach t in array array['motoristas','veiculos','tipos_demanda'] loop
    execute format('drop policy if exists gravar on public.%I', t);
    execute format($p$create policy gravar on public.%I for all to authenticated
                    using (public.meu_papel() = 'admin')
                    with check (public.meu_papel() = 'admin')$p$, t);
  end loop;
end $$;

drop policy if exists admin_perfis on public.perfis;
create policy admin_perfis on public.perfis for update to authenticated
  using (public.meu_papel() = 'admin') with check (public.meu_papel() = 'admin');

-- ---------- Tempo real ----------
do $$
declare t text;
begin
  foreach t in array array['motoristas','veiculos','tipos_demanda','demandas','horas_extras','perfis'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;

-- ---------- Tipos de demanda padrão ----------
insert into public.tipos_demanda (nome, cor) values
  ('Trabalho', '#43807A'),
  ('Transporte de Materiais', '#B95946'),
  ('TFD', '#4A3041'),
  ('Lavagem do Veículo', '#5B8DB8'),
  ('Veículo para Manutenção', '#C99A2E'),
  ('Desligamento', '#7A6A8E'),
  ('Apoio RH / Treinamento', '#2F7D67'),
  ('Outros', '#8C8279')
on conflict (nome) do nothing;

-- ---------- Restrições de execução das funções internas ----------
revoke execute on function public.novo_usuario() from public, anon, authenticated;
revoke execute on function public.meu_papel() from public, anon;
grant execute on function public.meu_papel() to authenticated;

-- ---------- Acesso aberto (sem login) ----------
-- Ativo enquanto js/config.js tiver EXIGIR_LOGIN: false.
-- Para voltar a exigir login, apague estas regras: drop policy publico_total on public.<tabela>;
do $$
declare t text;
begin
  foreach t in array array['motoristas','veiculos','tipos_demanda','demandas','horas_extras'] loop
    execute format('drop policy if exists publico_total on public.%I', t);
    execute format('create policy publico_total on public.%I for all to anon using (true) with check (true)', t);
  end loop;
end $$;

-- ---------- Folhas do POOL (digitalização da folha manuscrita) ----------
create table if not exists public.folhas (
  id uuid primary key default gen_random_uuid(),
  nome_arquivo text,
  arquivo_path text,
  tipo_arquivo text,
  paginas int,
  status text not null default 'Enviada'
    check (status in ('Enviada','Lendo','Em revisão','Concluída','Erro')),
  erro text,
  conteudo jsonb,            -- leitura: {paginas:[{pagina,data,numero_carro,linhas:[...]}]}
  demandas_salvas int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid
);
drop trigger if exists trg_upd on public.folhas;
create trigger trg_upd before update on public.folhas for each row execute function public.set_updated();
alter table public.folhas enable row level security;
drop policy if exists ler on public.folhas;
create policy ler on public.folhas for select to authenticated using (true);
drop policy if exists gravar on public.folhas;
create policy gravar on public.folhas for all to authenticated
  using (public.meu_papel() in ('admin','editor')) with check (public.meu_papel() in ('admin','editor'));
drop policy if exists publico_total on public.folhas;
create policy publico_total on public.folhas for all to anon using (true) with check (true);
grant select, insert, update, delete on public.folhas to anon, authenticated;

alter table public.demandas add column if not exists folha_id uuid references public.folhas(id) on delete set null;
alter table public.demandas add column if not exists folha_pagina int;
alter table public.demandas add column if not exists folha_linha int;
create index if not exists demandas_folha_idx on public.demandas (folha_id);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('folhas', 'folhas', true, 26214400, array['application/pdf','image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;
drop policy if exists folhas_anon_ler on storage.objects;
create policy folhas_anon_ler on storage.objects for select to anon, authenticated using (bucket_id = 'folhas');
drop policy if exists folhas_anon_enviar on storage.objects;
create policy folhas_anon_enviar on storage.objects for insert to anon, authenticated with check (bucket_id = 'folhas');
drop policy if exists folhas_anon_apagar on storage.objects;
create policy folhas_anon_apagar on storage.objects for delete to anon, authenticated using (bucket_id = 'folhas');
-- (adicionar "folhas" à publicação supabase_realtime)

-- ---------- Id da planilha de origem (evita duplicar ao reimportar) ----------
alter table public.demandas add column if not exists id_origem text;
create index if not exists demandas_id_origem_idx on public.demandas (id_origem);

-- ---------- Atendimento pela Araújo Abreu ----------
alter table public.demandas add column if not exists atendimento text not null default 'Em tratamento'
  check (atendimento in ('Em tratamento','Atendido','Cancelado'));
alter table public.demandas add column if not exists avaliacao smallint check (avaliacao between 1 and 5);

-- ---------- Permissões da função de leitura (service_role) ----------
grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated;

-- ---------- Nº da folha + origem do registro (painel / folha / app do motorista) ----------
create sequence if not exists public.folha_numero_seq start 1;
alter table public.demandas add column if not exists folha_numero int;
alter table public.demandas add column if not exists origem_registro text default 'painel';
create index if not exists demandas_folha_numero_idx on public.demandas (folha_numero);
create or replace function public.proximos_numeros_folha(qtd int default 1)
returns setof bigint language sql security definer set search_path = public as $$
  select nextval('public.folha_numero_seq') from generate_series(1, greatest(1, least(qtd, 100)));
$$;
revoke execute on function public.proximos_numeros_folha(int) from public;
grant execute on function public.proximos_numeros_folha(int) to anon, authenticated;
grant usage, select on sequence public.folha_numero_seq to service_role;

-- hora em que o POOL chegou no destino (app do motorista)
alter table public.demandas add column if not exists hora_destino time;

-- ---------- tempo médio por rota (estimativa de chegada no destino) + viagem com vários passageiros ----------
create table if not exists public.tempos_rota (
  id bigint generated always as identity primary key,
  origem text not null, destino text not null,
  minutos numeric(6,1) not null, viagens int not null default 0,
  fonte text default 'planilha CONTROLE DO ATENDIMENTO POOL', updated_at timestamptz default now(),
  unique (origem, destino)
);
alter table public.tempos_rota enable row level security;
drop policy if exists publico_total on public.tempos_rota;
create policy publico_total on public.tempos_rota for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.tempos_rota to anon, authenticated;
grant all on public.tempos_rota to service_role;
alter table public.demandas add column if not exists viagem_id uuid;
alter table public.demandas add column if not exists hora_destino_estimada boolean default false;
create index if not exists demandas_viagem_idx on public.demandas (viagem_id);

-- acesso ao app do motorista pela matrícula (4 números, cadastro em Equipe)
create unique index if not exists motoristas_matricula_unica on public.motoristas (trim(matricula)) where coalesce(trim(matricula),'') <> '';
create or replace function public.entrar_app(mat text) returns table(id uuid, nome text, funcao text, foto text)
language sql stable security definer set search_path = public as $$
  select m.id, m.nome, m.funcao, m.foto from public.motoristas m
  where m.ativo and coalesce(trim(m.matricula),'') <> '' and trim(m.matricula) = trim(mat) limit 1;
$$;
revoke execute on function public.entrar_app(text) from public;
grant execute on function public.entrar_app(text) to anon, authenticated;

-- ---------- validades da equipe (CNH, liberações, treinamentos) e aviso por e-mail ----------
alter table public.motoristas
  add column if not exists cnh_vencimento date, add column if not exists lib_usina_em date, add column if not exists lib_usina_vence date,
  add column if not exists lib_mina_em date, add column if not exists lib_mina_vence date, add column if not exists inicio_pool_data date;
create table if not exists public.treinamentos (
  id uuid primary key default gen_random_uuid(), motorista_id uuid not null references public.motoristas(id) on delete cascade,
  nome text not null, realizado_em date, vence_em date, observacao text, created_at timestamptz default now(), updated_at timestamptz default now());
alter table public.treinamentos enable row level security;
create policy publico_total on public.treinamentos for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.treinamentos to anon, authenticated; grant all on public.treinamentos to service_role;
create table if not exists public.configuracoes (chave text primary key, valor text, updated_at timestamptz default now());
alter table public.configuracoes enable row level security;
create policy publico_total on public.configuracoes for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.configuracoes to anon, authenticated; grant all on public.configuracoes to service_role;
create table if not exists public.avisos_enviados (chave text primary key, enviado_em timestamptz default now());
alter table public.avisos_enviados enable row level security; grant all on public.avisos_enviados to service_role;
-- aviso diário às 08:07 (Brasília)
create extension if not exists pg_cron; create extension if not exists pg_net;
select cron.schedule('avisar-vencimentos', '7 11 * * *',
  $$ select net.http_post(url := 'https://rjecimutcmnegnmvdzpj.supabase.co/functions/v1/avisar-vencimentos', headers := '{"Content-Type":"application/json"}'::jsonb, body := '{}'::jsonb) $$);

-- motorista/veículo distribuídos pela proporção nos registros antigos (marcados para conferência)
alter table public.demandas add column if not exists motorista_estimado boolean default false;
alter table public.demandas add column if not exists veiculo_estimado boolean default false;

-- locais com cerca (GPS do app) e chegada real
create table if not exists public.locais (id text primary key, nome text not null, sinonimos text[] not null default '{}', lat double precision not null, lng double precision not null, raio_m int not null default 30, ativo boolean not null default true, updated_at timestamptz default now());
alter table public.locais enable row level security;
create policy publico_total on public.locais for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.locais to anon, authenticated; grant all on public.locais to service_role;
alter table public.demandas add column if not exists chegada_gps boolean default false;
-- (os 40 locais vêm do arquivo pool-cercas.json: painel → Cadastros → Importar cercas)

-- ---------- cercas: contorno opcional, pares colados juntados e passagens do carro ----------
alter table public.locais add column if not exists poligono jsonb;   -- [[lat,lng],...]; quando existe, vale no lugar do círculo
-- (em 02/12/2026 os pares CTH/Diretoria, Oficina/GEMAN, Armazém/Almoxarifado, GEMIN/GEMMI, Usina/Automação,
--  CMD/CDM, PS3/Mineroduto e PS1/PS2 viraram uma cerca só com todos os nomes; o segundo de cada par ficou ativo=false)
create table if not exists public.passagens_cerca (
  id uuid primary key, data date not null,
  local_id text references public.locais(id) on delete set null, local_nome text,
  motorista_id uuid references public.motoristas(id) on delete set null,
  veiculo_id uuid references public.veiculos(id) on delete set null,
  entrada timestamptz not null, saida timestamptz, permanencia_s int, sem_dados boolean default false,
  origem text default 'app', created_at timestamptz default now());
alter table public.passagens_cerca enable row level security;
create policy publico_total on public.passagens_cerca for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.passagens_cerca to anon, authenticated; grant all on public.passagens_cerca to service_role;

-- (02/12/2026) todas as cercas viraram polígono (16 cantos a partir do círculo), editáveis no mapa do painel

-- ===== Rastreio ao vivo (2026-12): posicoes, posicao_atual, estado_cerca =====
-- Tabelas, função dentro_cerca(), gatilho processar_posicao() (entrada/saída nas cercas calculadas no servidor)
-- e limpeza diária (45 dias) aplicadas pela migração "rastreio_posicoes_cercas_servidor".

-- 2026-12-17: processar_posicao() — posição com precisão entre 80 e 300 m (sem GPS bom) atualiza o carro no mapa,
-- mas não decide entrada/saída de cerca (migração posicao_imprecisa_atualiza_mapa).
-- 2026-12-17: cerca pequena (raio < 40 m) registra entrada com 1 posição dentro (migração cerca_pequena_entra_com_uma_posicao).
