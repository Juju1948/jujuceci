-- Apenas leitura. Executar no SQL Editor do projecto.
select
  exists(select 1 from private.couple_members where slot = 1) as convite_lino,
  u.id is not null as conta_criada,
  u.email_confirmed_at is not null as email_confirmado,
  u.raw_app_meta_data ->> 'provider' as fornecedor,
  exists(select 1 from auth.identities i where i.user_id = u.id
         and i.provider = 'google' and lower(i.identity_data ->> 'email') = m.email) as google_corresponde,
  u.last_sign_in_at as ultimo_login,
  (select public from storage.buckets where id = 'our-moments') as bucket_publico,
  (select count(*) from storage.objects where bucket_id = 'our-moments') as ficheiros,
  (select count(*) from storage.objects where bucket_id = 'our-moments'
    and name ~* '^[^/]+\.(jpe?g|webp|png)$') as fotos_na_raiz,
  (select count(*) from public.memories) as memorias
from (values (1)) as pedido(slot)
left join private.couple_members m on m.slot = pedido.slot
left join auth.users u on lower(u.email) = m.email;
