begin;
create or replace function public.is_couple_member()
returns boolean language sql stable security definer set search_path = ''
as $$
  select coalesce(
    auth.uid() is not null
    and (auth.jwt() -> 'amr') @> '[{"method":"oauth"}]'::jsonb
    and exists (
      select 1
      from private.couple_members m
      join auth.users u on lower(u.email) = m.email
      where u.id = auth.uid()
        and u.email_confirmed_at is not null
        -- O m?todo OAuth n?o distingue fornecedores. Recusar identidades amb?guas.
        and not exists (
          select 1 from auth.identities other_id
          where other_id.user_id = u.id and other_id.provider not in ('google', 'email')
        )
        and exists (
          select 1 from auth.identities i
          where i.user_id = u.id and i.provider = 'google'
            and lower(i.identity_data ->> 'email') = m.email
        )
    ), false
  );
$$;
revoke all on function public.is_couple_member() from public, anon, authenticated;
grant execute on function public.is_couple_member() to authenticated;

commit;
