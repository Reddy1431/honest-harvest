-- Phase 6: two protections found in the final review.

-- Only a customer whose food was sent can add photos of a problem, and at most 40, so that nobody can fill our 1 GB of storage.
create function private.may_add_photo() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.orders where customer_id = private.my_customer_id() and status in ('shipped', 'delivered'))
    and (select count(*) < 40 from storage.objects where bucket_id = 'problems' and (storage.foldername(name))[1] = (select auth.uid())::text)
$$;
drop policy "customers add photos of a problem" on storage.objects;
create policy "customers add photos of a problem" on storage.objects for insert to authenticated
  with check (bucket_id = 'problems' and (storage.foldername(name))[1] = (select auth.uid())::text and private.may_add_photo());

-- Razorpay's messages hold a customer's email and phone number. After 90 days only the message number stays, so that a repeat is still recognised.
create function private.empty_old_messages() returns void
language sql security definer set search_path = '' as $$
  update public.webhook_events set payload = '{}' where received_at < now() - interval '90 days' and payload <> '{}'
$$;
select cron.schedule('empty-old-messages', '30 20 * * *', 'select private.empty_old_messages()');

revoke all on function private.may_add_photo, private.empty_old_messages from public, anon, authenticated, service_role;
grant execute on function private.may_add_photo to authenticated;
