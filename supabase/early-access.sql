-- Early-access signup list (D-238 cl. 14–18, docs/WEBSITE_W2_PLAN.md §2).
-- Supabase project swipethiscard-signup (ref zyztkzztwxtfxsqluwpj), Tessvane LLC.
-- Run once in the project's SQL editor. Safe to re-run: every statement is
-- idempotent or replaces what it defines.
--
-- Shape of access: both tables have row-level security on and NO policies,
-- and no role but the owner holds table privileges. The website's function
-- reaches the data only through the four functions at the bottom, which run
-- as their owner (security definer) and are executable by service_role only.
-- The public (anon) key can do nothing here.

create extension if not exists citext with schema extensions;
create extension if not exists pg_cron;

create table if not exists public.early_access (
  id                     uuid primary key default gen_random_uuid(),
  email                  extensions.citext not null unique
                           check (length(email) <= 254),
  wants_beta             boolean not null,
  wants_launch           boolean not null,
  country                text not null check (country in ('US', 'OTHER')),
  ref                    text check (ref ~ '^[a-z0-9_-]{1,40}$'),   -- the ?ref= campaign tag, if any
  created_at             timestamptz not null default now(),
  confirmed_at           timestamptz,                               -- null until the email link is tapped
  confirm_token_hash     text,                                      -- SHA-256 of the link's token; cleared on confirm
  confirm_sent_at        timestamptz,
  unsubscribe_token_hash text not null unique,                      -- SHA-256; the raw token only ever lives in the emails
  constraint chose_something check (wants_beta or wants_launch)
);
create index if not exists early_access_confirm_idx on public.early_access (confirm_token_hash);
-- A resent confirmation carries a new unsubscribe link; the earlier emails'
-- links must keep working, so their hashes are kept here (a few at most:
-- one resend a day, and an unconfirmed signup is deleted after 7 days).
alter table public.early_access
  add column if not exists earlier_unsub_hashes text[] not null default '{}';

-- Abuse counter: a keyed one-way hash of the visitor's internet address,
-- never the address itself; rows older than an hour are deleted.
create table if not exists public.early_access_rate (
  ip_hash  text not null,
  seen_at  timestamptz not null default now()
);
create index if not exists early_access_rate_idx on public.early_access_rate (ip_hash, seen_at);

alter table public.early_access      enable row level security;
alter table public.early_access_rate enable row level security;
revoke all on public.early_access, public.early_access_rate from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- ea_signup — one signup attempt, decided atomically.
-- Returns 'send' (send the confirmation email now), 'skip' (say "check your
-- inbox" but send nothing: already confirmed, or an email already went out in
-- the last 24 hours), or 'limited' (refuse: too many attempts from this
-- address, or the daily send budget is spent).
create or replace function public.ea_signup(
  p_email text, p_beta boolean, p_launch boolean, p_country text, p_ref text,
  p_ip_hash text, p_confirm_hash text, p_unsub_hash text
) returns text
language plpgsql security definer set search_path = '' as $$
declare
  r public.early_access%rowtype;
begin
  -- 5 attempts per internet address per hour.
  delete from public.early_access_rate where seen_at < now() - interval '1 hour';
  if (select count(*) from public.early_access_rate where ip_hash = p_ip_hash) >= 5 then
    return 'limited';
  end if;
  insert into public.early_access_rate (ip_hash) values (p_ip_hash);

  select * into r from public.early_access where email operator(extensions.=) p_email::extensions.citext for update;  -- explicit: search_path is empty, and a bare = would compare case-sensitively

  if not found then
    -- Daily budget: Resend's Free plan (100 a day) is shared with Velnoriq.
    if (select count(*) from public.early_access where confirm_sent_at > now() - interval '24 hours') >= 60 then
      return 'limited';
    end if;
    insert into public.early_access
      (email, wants_beta, wants_launch, country, ref, confirm_token_hash, confirm_sent_at, unsubscribe_token_hash)
    values
      (p_email, p_beta, p_launch, p_country, p_ref, p_confirm_hash, now(), p_unsub_hash)
    on conflict (email) do nothing;
    if found then return 'send'; end if;
    return 'skip';  -- lost a race with an identical signup; theirs sends
  end if;

  if r.confirmed_at is not null then
    return 'skip';  -- already on the list; choices change only by writing to us
  end if;

  -- Unconfirmed: take the newest choices; resend at most once a day.
  if r.confirm_sent_at is not null and r.confirm_sent_at > now() - interval '24 hours' then
    update public.early_access
       set wants_beta = p_beta, wants_launch = p_launch, country = p_country,
           ref = coalesce(p_ref, r.ref)
     where id = r.id;
    return 'skip';
  end if;
  if (select count(*) from public.early_access where confirm_sent_at > now() - interval '24 hours') >= 60 then
    return 'limited';
  end if;
  update public.early_access
     set wants_beta = p_beta, wants_launch = p_launch, country = p_country,
         ref = coalesce(p_ref, r.ref),
         confirm_token_hash = p_confirm_hash, confirm_sent_at = now(),
         earlier_unsub_hashes = r.earlier_unsub_hashes || r.unsubscribe_token_hash,
         unsubscribe_token_hash = p_unsub_hash
   where id = r.id;
  return 'send';
end $$;

-- ea_send_failed — the email did not go out: let the next attempt send at once.
create or replace function public.ea_send_failed(p_confirm_hash text) returns void
language sql security definer set search_path = '' as $$
  update public.early_access set confirm_sent_at = null
   where confirm_token_hash = p_confirm_hash and confirmed_at is null;
$$;

-- ea_confirm — the link in the email. Returns what the signup chose,
-- {"beta": bool, "launch": bool}, so the "on the list" page can name it; null
-- if nothing was confirmed. A link works for 7 days from when it was sent, and
-- once. (Was "returns boolean" until 2026-11-28; the drop makes the change of
-- return type re-runnable. The grants below are re-applied after it.)
drop function if exists public.ea_confirm(text);
create function public.ea_confirm(p_confirm_hash text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_beta boolean; v_launch boolean;
begin
  update public.early_access
     set confirmed_at = now(), confirm_token_hash = null
   where confirm_token_hash = p_confirm_hash
     and confirmed_at is null
     and coalesce(confirm_sent_at, created_at) > now() - interval '7 days'
  returning wants_beta, wants_launch into v_beta, v_launch;
  if not found then return null; end if;
  return jsonb_build_object('beta', v_beta, 'launch', v_launch);
end $$;

-- ea_unsubscribe — deletes the address outright, from the link in any email
-- it was sent. True if a row was deleted.
create or replace function public.ea_unsubscribe(p_unsub_hash text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.early_access
   where unsubscribe_token_hash = p_unsub_hash or p_unsub_hash = any (earlier_unsub_hashes);
  return found;
end $$;

revoke all on function public.ea_signup(text, boolean, boolean, text, text, text, text, text),
                       public.ea_send_failed(text), public.ea_confirm(text), public.ea_unsubscribe(text)
  from public, anon, authenticated;
grant execute on function public.ea_signup(text, boolean, boolean, text, text, text, text, text),
                          public.ea_send_failed(text), public.ea_confirm(text), public.ea_unsubscribe(text)
  to service_role;

-- Hourly clean-up: unconfirmed signups 7 days after their last email,
-- abuse-counter rows after an hour.
select cron.schedule('early-access-cleanup', '17 * * * *', $job$
  delete from public.early_access
   where confirmed_at is null and coalesce(confirm_sent_at, created_at) < now() - interval '7 days';
  delete from public.early_access_rate where seen_at < now() - interval '1 hour';
$job$);
