-- Staff accounts (admins + agents) with chat assignment, and de-duplicated sends.
-- Run after 0001–0004. Safe to re-run.
--
-- Roles (profiles.staff_role, only meaningful when profiles.is_admin = true):
--   'admin' – sees and manages every chat, assigns chats, manages staff and settings.
--   'agent' – sees ONLY the chats assigned to them.
-- Existing admins become 'admin'. A staff row with no role is treated as 'admin' so
-- accounts made by hand the old way (is_admin = true) keep full access.

-- ---------------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------------
alter table public.profiles add column if not exists staff_role text;
alter table public.profiles add column if not exists email text;
do $$ begin
  alter table public.profiles add constraint profiles_staff_role_check
    check (staff_role is null or staff_role in ('admin', 'agent'));
exception when duplicate_object then null; end $$;
update public.profiles set staff_role = 'admin' where is_admin and staff_role is null;
update public.profiles p set email = u.email
  from auth.users u
  where p.id = u.id and p.is_admin and p.email is null;

-- Retried sends carry the same client_id; the unique index turns a duplicate into an error
-- the server resolves by returning the original message.
alter table public.messages add column if not exists client_id uuid;
create unique index if not exists idx_messages_client_id on public.messages(client_id) where client_id is not null;

create index if not exists idx_conversations_assigned on public.conversations(assigned_admin, last_message_at desc);
create index if not exists idx_messages_user_created on public.messages(created_at) where sender_type = 'user';

-- ---------------------------------------------------------------------------
-- 2. Helpers
-- ---------------------------------------------------------------------------
-- is_admin() keeps meaning "any staff member" (admin or agent).
create or replace function public.is_owner()
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select coalesce(
    (select is_admin and coalesce(staff_role, 'admin') = 'admin' from public.profiles where id = auth.uid()),
    false
  );
$$;

-- The signed-in user may see this conversation: its customer, a full admin, or the agent
-- it is assigned to.
create or replace function public.can_access_conversation(conv uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select public.is_owner() or exists (
    select 1 from public.conversations c
    where c.id = conv
      and (c.user_id = auth.uid() or (c.assigned_admin = auth.uid() and public.is_admin()))
  );
$$;

-- ---------------------------------------------------------------------------
-- 3. Row-level security (reads only; all writes go through the server)
-- ---------------------------------------------------------------------------
drop policy if exists "read own or admin" on public.profiles;
create policy "read own or admin" on public.profiles
  for select using (
    id = auth.uid()
    or public.is_owner()
    or (public.is_admin() and (
      is_admin -- staff can see each other's names
      or exists (
        select 1 from public.conversations c
        where c.user_id = profiles.id and c.assigned_admin = auth.uid()
      )
    ))
  );

drop policy if exists "read own or admin conv" on public.conversations;
create policy "read own or admin conv" on public.conversations
  for select using (
    user_id = auth.uid()
    or public.is_owner()
    or (assigned_admin = auth.uid() and public.is_admin())
  );

drop policy if exists "read conv messages" on public.messages;
create policy "read conv messages" on public.messages
  for select using (public.can_access_conversation(conversation_id));

-- Storage: same rule, folder name = conversation id.
drop policy if exists "chat media read" on storage.objects;
create policy "chat media read" on storage.objects
  for select to authenticated using (
    bucket_id = 'chat-media'
    and public.can_access_conversation(((storage.foldername(name))[1])::uuid)
  );

drop policy if exists "chat media upload" on storage.objects;
create policy "chat media upload" on storage.objects
  for insert to authenticated with check (
    bucket_id = 'chat-media'
    and public.can_access_conversation(((storage.foldername(name))[1])::uuid)
  );

-- ---------------------------------------------------------------------------
-- 4. Realtime channels
--    calls:lobby            -> full admins (every incoming call)
--    calls:agent:<user id>  -> that agent (calls from their assigned chats)
--    admin:conversations    -> any staff (rows are still filtered by RLS above)
--    call:<conv>, conv:<conv> -> whoever can access that conversation
-- ---------------------------------------------------------------------------
drop policy if exists "sprinter realtime read" on realtime.messages;
create policy "sprinter realtime read" on realtime.messages
  for select to authenticated using (
    case
      when realtime.topic() = 'calls:lobby' then public.is_owner()
      when realtime.topic() = 'admin:conversations' then public.is_admin()
      when realtime.topic() = 'calls:agent:' || auth.uid()::text then public.is_admin()
      when realtime.topic() like 'call:%' then
        public.can_access_conversation(nullif(substring(realtime.topic() from 6), '')::uuid)
      when realtime.topic() like 'conv:%' then
        public.can_access_conversation(nullif(substring(realtime.topic() from 6), '')::uuid)
      else false
    end
  );

drop policy if exists "sprinter realtime write" on realtime.messages;
create policy "sprinter realtime write" on realtime.messages
  for insert to authenticated with check (
    realtime.topic() like 'call:%'
    and public.can_access_conversation(nullif(substring(realtime.topic() from 6), '')::uuid)
  );
