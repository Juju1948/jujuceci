-- Executar no SQL Editor de um projecto Supabase dedicado a este site.
-- Nenhuma conta tem acesso enquanto configure-members.sql não for preenchido.
begin;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists private.couple_members (
  slot smallint primary key check (slot in (1, 2)),
  email text not null unique check (email = lower(trim(email)) and position('@' in email) > 1),
  display_name text not null check (length(display_name) between 1 and 80)
);
alter table private.couple_members enable row level security;
revoke all on private.couple_members from public, anon, authenticated;

-- A função não recebe email/UUID do cliente. Lê a identidade autenticada e a
-- lista privada no servidor. A remoção da lista bloqueia os pedidos seguintes.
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

create table if not exists public.memories (
  id uuid primary key,
  title text not null check (length(trim(title)) between 1 and 120),
  taken_on date,
  photo_path text not null unique,
  thumb_path text not null unique,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  constraint memory_photo_path check (photo_path = id::text || '/photo.jpg'),
  constraint memory_thumb_path check (thumb_path = id::text || '/thumb.jpg')
);
create index if not exists memories_created_idx on public.memories (created_at desc, id desc);
alter table public.memories enable row level security;
revoke all on public.memories from public, anon, authenticated;
grant select, insert on public.memories to authenticated;

drop policy if exists "couple_read_memories" on public.memories;
create policy "couple_read_memories" on public.memories for select to authenticated
  using ((select public.is_couple_member()));
drop policy if exists "couple_insert_memories" on public.memories;
create policy "couple_insert_memories" on public.memories for insert to authenticated
  with check ((select public.is_couple_member()) and created_by = (select auth.uid()));

-- Não tornar este bucket público. As imagens só são servidas com JWT + RLS.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('our-moments', 'our-moments', false, 5242880, array['image/jpeg'])
on conflict (id) do update set public = false,
  file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "couple_read_photos" on storage.objects;
create policy "couple_read_photos" on storage.objects for select to authenticated
  using (bucket_id = 'our-moments' and (select public.is_couple_member()));
drop policy if exists "couple_upload_photos" on storage.objects;
create policy "couple_upload_photos" on storage.objects for insert to authenticated
  with check (bucket_id = 'our-moments' and (select public.is_couple_member())
    and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/(photo|thumb)\.jpg$');
-- Só permite limpar um envio falhado: fotos já associadas ao álbum não são apagáveis.
drop policy if exists "couple_cleanup_uploads" on storage.objects;
create policy "couple_cleanup_uploads" on storage.objects for delete to authenticated
  using (bucket_id = 'our-moments' and (select public.is_couple_member())
    and not exists (select 1 from public.memories m where m.photo_path = name or m.thumb_path = name));

-- Activar no Dashboard: Authentication > Hooks > Before User Created.
-- Além do RLS, impede a criação de novas contas fora dos dois emails.
create or replace function public.before_user_created(event jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if coalesce(event -> 'user' -> 'app_metadata' ->> 'provider', '') <> 'google'
    or not exists (
      select 1 from private.couple_members
      where email = lower(event -> 'user' ->> 'email')
    ) then
    return jsonb_build_object('error', jsonb_build_object(
      'http_code', 403, 'message', 'Este cantinho está reservado às duas contas convidadas.'
    ));
  end if;
  return '{}'::jsonb;
end;
$$;
revoke all on function public.before_user_created(jsonb) from public, anon, authenticated;
grant usage on schema public to supabase_auth_admin;
grant execute on function public.before_user_created(jsonb) to supabase_auth_admin;

commit;
