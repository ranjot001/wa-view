-- Agent links for ads: reddycustomerscare.com/r/<code> assigns the customer's chat to the
-- staff member with that code. Run after 0005. Safe to re-run.

-- The staff member's link code (lowercase letters, digits, dashes).
alter table public.profiles add column if not exists ref_code text;
do $$ begin
  alter table public.profiles add constraint profiles_ref_code_format
    check (ref_code is null or ref_code ~ '^[a-z0-9][a-z0-9-]{1,29}$');
exception when duplicate_object then null; end $$;
create unique index if not exists idx_profiles_ref_code on public.profiles(ref_code) where ref_code is not null;

-- Which link a chat came in through (kept even if the chat is later reassigned).
alter table public.conversations add column if not exists ref_code text;
create index if not exists idx_conversations_ref_code on public.conversations(ref_code) where ref_code is not null;
