-- New-message notifications: unread counts + last-message preview on each chat (for the
-- WhatsApp-style inbox badges and popups) and web-push subscriptions (phone/desktop
-- notifications). Run after 0006. Safe to re-run.

-- ---------------------------------------------------------------------------
-- 1. Unread count + preview, kept up to date by the message trigger
-- ---------------------------------------------------------------------------
-- unread_count = customer messages staff haven't read yet. Reset when a staff member
-- opens the chat (/api/admin/conversation action "read") or replies in it.
alter table public.conversations add column if not exists unread_count int not null default 0;
alter table public.conversations add column if not exists last_message_preview text;
alter table public.conversations add column if not exists last_message_sender sender_type;

create or replace function public.message_preview(body text, media media_type)
returns text
language sql
immutable
as $$
  select case
    when nullif(btrim(body), '') is not null then left(regexp_replace(btrim(body), '\s+', ' ', 'g'), 160)
    when media = 'audio' then '🎤 Voice message'
    when media = 'image' then '📷 Photo'
    else '📎 Attachment'
  end;
$$;

create or replace function public.bump_conversation()
returns trigger
language plpgsql
as $$
begin
  update public.conversations
    set last_message_at = new.created_at,
        last_message_preview = public.message_preview(new.body, new.media_type),
        last_message_sender = new.sender_type,
        unread_count = case
          when new.sender_type = 'user' then unread_count + 1
          when new.sender_type = 'admin' then 0 -- replying means staff have read it
          else unread_count
        end
  where id = new.conversation_id;
  return new;
end;
$$;

-- Backfill the preview from each chat's latest message.
update public.conversations c
set last_message_preview = public.message_preview(m.body, m.media_type),
    last_message_sender = m.sender_type
from (
  select distinct on (conversation_id) conversation_id, body, media_type, sender_type
  from public.messages
  order by conversation_id, created_at desc
) m
where m.conversation_id = c.id and c.last_message_preview is null;

-- Start unread counts fresh, except chats waiting for an agent right now: count the
-- customer's messages since the last staff reply.
update public.conversations c
set unread_count = (
  select count(*) from public.messages m
  where m.conversation_id = c.id
    and m.sender_type = 'user'
    and m.created_at > coalesce(
      (select max(created_at) from public.messages a where a.conversation_id = c.id and a.sender_type = 'admin'),
      '-infinity'
    )
)
where c.status = 'pending_human' and c.unread_count = 0;

-- ---------------------------------------------------------------------------
-- 2. Web-push subscriptions (one row per browser/device). Server-only table.
-- ---------------------------------------------------------------------------
create table if not exists public.push_subscriptions (
  endpoint text primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_push_subscriptions_user on public.push_subscriptions(user_id);
alter table public.push_subscriptions enable row level security; -- no policies: service role only

-- ---------------------------------------------------------------------------
-- 3. Realtime: staff popups listen on their own private channel
-- ---------------------------------------------------------------------------
drop policy if exists "sprinter realtime read" on realtime.messages;
create policy "sprinter realtime read" on realtime.messages
  for select to authenticated using (
    case
      when realtime.topic() = 'calls:lobby' then public.is_owner()
      when realtime.topic() in ('admin:conversations', 'admin:alerts') then public.is_admin()
      when realtime.topic() = 'calls:agent:' || auth.uid()::text then public.is_admin()
      when realtime.topic() like 'call:%' then
        public.can_access_conversation(nullif(substring(realtime.topic() from 6), '')::uuid)
      when realtime.topic() like 'conv:%' then
        public.can_access_conversation(nullif(substring(realtime.topic() from 6), '')::uuid)
      else false
    end
  );
