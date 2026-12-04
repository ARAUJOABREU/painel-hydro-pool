-- Versão do gatilho processar_posicao() que estava no banco até 04/12/2026 (cópia de segurança).
-- Para voltar a ela: rode este arquivo inteiro no SQL Editor do Supabase.
CREATE OR REPLACE FUNCTION public.processar_posicao()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare e public.estado_cerca; l public.locais; achado public.locais; aberto public.locais; folga float8;
begin
  if new.precisao is not null and new.precisao > 80 then return new; end if;
  folga := least(coalesce(new.precisao, 15), 15);
  select * into e from public.estado_cerca where veiculo_id = new.veiculo_id for update;
  if not found then insert into public.estado_cerca (veiculo_id) values (new.veiculo_id) returning * into e; end if;
  if e.ultima_pos is not null and new.em < e.ultima_pos then return new; end if; -- posição atrasada: só histórico
  if e.aberta_id is not null and e.ultima_pos is not null and new.em - e.ultima_pos > interval '2 minutes' then
    update public.passagens_cerca set saida = e.ultimo_dentro, permanencia_s = extract(epoch from e.ultimo_dentro - entrada)::int, sem_dados = true where id = e.aberta_id;
    e.aberta_id := null; e.aberta_local := null; e.fora := 0;
  end if;
  e.ultima_pos := new.em;
  if e.aberta_id is not null then
    select * into aberto from public.locais where id = e.aberta_local;
    if found and public.dentro_cerca(aberto, new.lat, new.lng, folga + 20) then
      e.ultimo_dentro := new.em; e.fora := 0;
    else
      e.fora := e.fora + 1;
      if e.fora >= 2 then
        update public.passagens_cerca set saida = e.ultimo_dentro, permanencia_s = extract(epoch from e.ultimo_dentro - entrada)::int where id = e.aberta_id;
        e.aberta_id := null; e.aberta_local := null; e.fora := 0;
      end if;
    end if;
  end if;
  if e.aberta_id is null then
    achado := null;
    for l in select * from public.locais where ativo order by public.dist_m(new.lat, new.lng, lat, lng) limit 8 loop
      if public.dentro_cerca(l, new.lat, new.lng, folga) then achado := l; exit; end if;
    end loop;
    if achado.id is null then e.cand_local := null; e.cand_em := null;
    elsif e.cand_local = achado.id then
      e.aberta_id := gen_random_uuid(); e.aberta_local := achado.id; e.ultimo_dentro := new.em; e.fora := 0;
      insert into public.passagens_cerca (id, data, local_id, local_nome, motorista_id, veiculo_id, entrada, origem)
      values (e.aberta_id, (e.cand_em at time zone 'America/Sao_Paulo')::date, achado.id, achado.nome, new.motorista_id, new.veiculo_id, e.cand_em, 'servidor');
      e.cand_local := null; e.cand_em := null;
    else e.cand_local := achado.id; e.cand_em := new.em;
    end if;
  end if;
  update public.estado_cerca set aberta_id = e.aberta_id, aberta_local = e.aberta_local, ultimo_dentro = e.ultimo_dentro, fora = e.fora,
    cand_local = e.cand_local, cand_em = e.cand_em, ultima_pos = e.ultima_pos where veiculo_id = new.veiculo_id;
  insert into public.posicao_atual (veiculo_id, motorista_id, lat, lng, precisao, velocidade, em, local_nome)
  values (new.veiculo_id, new.motorista_id, new.lat, new.lng, new.precisao, new.velocidade, new.em, (select nome from public.locais where id = e.aberta_local))
  on conflict (veiculo_id) do update set motorista_id = excluded.motorista_id, lat = excluded.lat, lng = excluded.lng, precisao = excluded.precisao,
    velocidade = excluded.velocidade, em = excluded.em, local_nome = excluded.local_nome
  where public.posicao_atual.em <= excluded.em;
  return new;
end $function$;
