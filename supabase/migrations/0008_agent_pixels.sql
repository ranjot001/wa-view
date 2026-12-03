-- Meta (Facebook) Pixel per staff member. Customers who arrive through that person's ad
-- link (/r/<code>) get their pixel on every page, plus button events (Start Chat = Lead).
-- Set it on /admin/staff. Run after 0007. Safe to re-run.

alter table public.profiles add column if not exists meta_pixel_id text;
do $$ begin
  alter table public.profiles add constraint profiles_meta_pixel_id_format
    check (meta_pixel_id is null or meta_pixel_id ~ '^[0-9]{5,20}$');
exception when duplicate_object then null; end $$;

-- First pixel: the "mks" ad link.
update public.profiles set meta_pixel_id = '1664806912008704'
where ref_code = 'mks' and meta_pixel_id is null;
