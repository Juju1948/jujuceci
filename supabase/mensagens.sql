-- Executar uma vez no SQL Editor após configurar as contas do álbum.
begin;
create table if not exists private.bilhetes (
  id bigint generated always as identity primary key,
  remetente text not null,
  destino text not null check (destino <> remetente),
  mensagem text not null check (char_length(mensagem) between 1 and 4000),
  enviado timestamptz not null default now(),
  lido timestamptz
);
alter table private.bilhetes enable row level security;
revoke all on private.bilhetes from public, anon, authenticated;
create index if not exists bilhetes_pendentes on private.bilhetes(destino, remetente, id) where lido is null;

-- Os dois endereços são determinados no servidor e nunca devolvidos ao cliente.
create or replace function public.correio(acao text, texto text default null, numero bigint default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  eu text;
  outro text;
  nome text;
  itens jsonb;
begin
  if public.is_couple_member() is not true then
    raise insufficient_privilege;
  end if;
  select a.email, b.email, split_part(b.display_name, ' ', 1)
    into eu, outro, nome
    from auth.users u join private.couple_members a on a.email = lower(u.email)
    join private.couple_members b on b.slot <> a.slot
    where u.id = auth.uid();
  if outro is null then return jsonb_build_object('incompleto', true); end if;

  if acao = 'enviar' then
    if texto is null or texto !~ '[^[:space:]]' or char_length(texto) > 4000 then
      raise exception 'Mensagem inválida';
    end if;
    insert into private.bilhetes(remetente,destino,mensagem) values(eu,outro,btrim(texto));
  elsif acao = 'ler' then
    update private.bilhetes set lido = now()
      where id = numero and destino = eu and remetente = outro and lido is null;
  elsif acao = 'listar' then
    select coalesce(jsonb_agg(to_jsonb(t) order by t.id desc), '[]'::jsonb) into itens
    from (
      select id, remetente = eu as meu, mensagem, enviado, lido
      from private.bilhetes
      where ((remetente = eu and destino = outro) or (destino = eu and remetente = outro))
        and (numero is null or id < numero)
      order by id desc limit 20
    ) t;
  elsif acao is distinct from 'estado' then
    raise exception 'Acção inválida';
  end if;
  return jsonb_build_object('nome',nome,'itens',itens,'novas',
    (select count(*) from private.bilhetes where destino = eu and remetente = outro and lido is null));
end;
$$;
revoke all on function public.correio(text,text,bigint) from public,anon,authenticated;
grant execute on function public.correio(text,text,bigint) to authenticated;
commit;
