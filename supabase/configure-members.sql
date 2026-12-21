-- Substituir SOMENTE os dois endereços abaixo antes de executar no SQL Editor.
-- Não é publicado pelo frontend. Os lugares 1 e 2 limitam a lista a duas contas.
-- Reexecutar permite substituir as contas autorizadas.
begin;
do $$
declare
  lino_email text := 'SUBSTITUIR_LINO@example.invalid';
  cecilia_email text := 'SUBSTITUIR_CECILIA@example.invalid';
begin
  lino_email := lower(trim(lino_email));
  cecilia_email := lower(trim(cecilia_email));
  if lino_email like '%example.invalid' or cecilia_email like '%example.invalid'
    or position('@' in lino_email) < 2 or position('@' in cecilia_email) < 2
    or lino_email = cecilia_email then
    raise exception 'Preenche dois endereços Google reais e diferentes antes de executar.';
  end if;
  insert into private.couple_members (slot, email, display_name) values
    (1, lino_email, 'Lino Alfredo'), (2, cecilia_email, 'Cecilia Isaias')
  on conflict (slot) do update set email = excluded.email, display_name = excluded.display_name;
end;
$$;
commit;
