-- The early-access list's sender (app roadmap item 16): beta waves and the
-- launch email, to confirmed people who chose each. Run once in the
-- swipethiscard-signup project's SQL editor, after early-access.sql. Safe to
-- re-run. Adds two tables and three functions; changes nothing that exists.
--
-- How a send happens (README "Sending to the list"):
--   1. The email's words live in the site repo, campaigns/<slug>.js, and go
--      live only with a deploy.
--   2. A campaign row here says who gets it: the audience (beta or launch),
--      optionally one country, optionally a wave size, a daily cap.
--   3. state = 'test' sends ONE copy to test_to, then the row falls back to
--      'draft'. state = 'sending' sends to the list, a daily batch at a time,
--      until everyone due has it; then 'done'. 'stopped' halts it.
--   Rows are created and states changed by hand, here, on Mehmet's word.
--
-- Same shape of access as early-access.sql: RLS on, no policies, no table
-- privileges; the website reaches these only through the functions below,
-- which only service_role may run.

create table if not exists public.ea_campaign (
  slug          text primary key check (slug ~ '^[a-z0-9-]{1,40}$'),  -- = campaigns/<slug>.js
  audience      text not null check (audience in ('beta', 'launch')),
  country       text check (country in ('US', 'OTHER')),              -- null: everyone
  wave_size     integer check (wave_size > 0),                        -- null: all who chose it
  daily_cap     integer not null default 30 check (daily_cap between 1 and 90),
  test_to       text check (test_to is null or length(test_to) <= 254),
  state         text not null default 'draft'
                  check (state in ('draft', 'test', 'sending', 'done', 'stopped')),
  created_at    timestamptz not null default now(),
  started_at    timestamptz,
  last_batch_at timestamptz,
  finished_at   timestamptz,
  constraint test_needs_address check (state <> 'test' or test_to is not null)
);

-- Who has had which email. Deleted with the address: unsubscribing removes
-- the person from the list and from this record at once.
create table if not exists public.ea_delivery (
  campaign  text not null references public.ea_campaign (slug),
  member    uuid not null references public.early_access (id) on delete cascade,
  status    text not null default 'sending' check (status in ('sending', 'sent')),
  sent_at   timestamptz not null default now(),
  primary key (campaign, member)
);
create index if not exists ea_delivery_member_idx on public.ea_delivery (member);

alter table public.ea_campaign enable row level security;
alter table public.ea_delivery enable row level security;
revoke all on public.ea_campaign, public.ea_delivery from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- ea_send_claim — one run of the sender. Picks the first campaign that is
-- armed ('test' first, then 'sending', oldest first) AND whose email the
-- deployed site knows. p_known is {"<slug>": {"audience": "beta"|"launch",
-- "live": bool}} from campaigns/index.js: a slug missing there, an audience
-- that disagrees, or an email marked test-only is never sent to the list.
--
-- Test: returns the one test address and drops the row back to 'draft'.
-- Live: at most one batch per 20 hours per campaign. Claims up to
-- min(daily cap, hashes given, what is left of the wave) people — confirmed,
-- chose this audience, in the campaign's country if it has one, not sent this
-- campaign, and for a beta wave not invited by an earlier wave — in signup
-- order. Each claimed person gets a new unsubscribe link (p_unsub_hashes[i];
-- the raw token exists only in the email); every earlier link keeps working.
-- Claimed means recorded as sent BEFORE the email goes, so nobody can get it
-- twice; a failed send is released by ea_send_result and retried next batch.
create or replace function public.ea_send_claim(p_known jsonb, p_unsub_hashes text[])
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  c public.ea_campaign%rowtype;
  n int;
  v_out jsonb;
begin
  if coalesce(array_length(p_unsub_hashes, 1), 0) = 0 then
    raise exception 'ea_send_claim: no unsubscribe hashes given';
  end if;

  select * into c from public.ea_campaign k
   where k.state in ('test', 'sending')
     and p_known ? k.slug
     and p_known -> k.slug ->> 'audience' = k.audience
     and (k.state = 'test' or coalesce((p_known -> k.slug ->> 'live')::boolean, false))
   order by (k.state = 'test') desc, k.created_at
   limit 1
   for update skip locked;
  if not found then return null; end if;

  if c.state = 'test' then
    update public.ea_campaign set state = 'draft' where slug = c.slug;
    return jsonb_build_object('slug', c.slug, 'mode', 'test', 'recipients',
      jsonb_build_array(jsonb_build_object('to', c.test_to, 'i', 0)));
  end if;

  if c.last_batch_at is not null and c.last_batch_at > now() - interval '20 hours' then
    return jsonb_build_object('slug', c.slug, 'mode', 'live', 'waiting', true, 'recipients', '[]'::jsonb);
  end if;

  n := least(c.daily_cap, coalesce(array_length(p_unsub_hashes, 1), 0));
  if c.wave_size is not null then
    n := least(n, c.wave_size - (select count(*) from public.ea_delivery d where d.campaign = c.slug)::int);
  end if;

  -- (Row locks and row_number() cannot share one select: lock, then number.)
  with locked as (
    select e.id, e.created_at
      from public.early_access e
     where n > 0
       and e.confirmed_at is not null
       and case c.audience when 'beta' then e.wants_beta else e.wants_launch end
       and (c.country is null or e.country = c.country)
       and not exists (select 1 from public.ea_delivery d where d.member = e.id and d.campaign = c.slug)
       and (c.audience <> 'beta' or not exists (
             select 1 from public.ea_delivery d join public.ea_campaign k on k.slug = d.campaign
              where d.member = e.id and k.audience = 'beta'))
     order by e.created_at, e.id
     limit greatest(n, 0)
     for update of e skip locked
  ), due as (
    select l.id, row_number() over (order by l.created_at, l.id) as i from locked l
  ), rotated as (
    update public.early_access e
       set earlier_unsub_hashes = e.earlier_unsub_hashes || e.unsubscribe_token_hash,
           unsubscribe_token_hash = p_unsub_hashes[due.i]
      from due
     where e.id = due.id
    returning e.id, e.email, due.i
  ), recorded as (
    insert into public.ea_delivery (campaign, member)
    select c.slug, r.id from rotated r
    returning member
  )
  select coalesce(jsonb_agg(jsonb_build_object('to', r.email::text, 'i', r.i) order by r.i), '[]'::jsonb)
    into v_out
    from rotated r;

  if jsonb_array_length(v_out) = 0 then
    update public.ea_campaign set state = 'done', finished_at = now() where slug = c.slug;
    return jsonb_build_object('slug', c.slug, 'mode', 'live', 'done', true, 'recipients', v_out);
  end if;
  update public.ea_campaign
     set last_batch_at = now(), started_at = coalesce(started_at, now())
   where slug = c.slug;
  return jsonb_build_object('slug', c.slug, 'mode', 'live', 'recipients', v_out);
end $$;

-- ea_send_result — after each email: sent, or released for the next batch.
create or replace function public.ea_send_result(p_slug text, p_unsub_hash text, p_ok boolean)
returns void
language plpgsql security definer set search_path = '' as $$
declare v_member uuid;
begin
  select id into v_member from public.early_access where unsubscribe_token_hash = p_unsub_hash;
  if not found then return; end if;  -- unsubscribed in the seconds between
  if p_ok then
    update public.ea_delivery set status = 'sent', sent_at = now()
     where campaign = p_slug and member = v_member;
  else
    delete from public.ea_delivery where campaign = p_slug and member = v_member and status = 'sending';
  end if;
end $$;

-- ea_campaign_report — for the SQL editor: where every campaign stands.
-- "due" counts who would still get it; "stuck" is a claim whose send never
-- reported back (the run was cut off) — at most once means it is not resent.
create or replace function public.ea_campaign_report()
returns table (slug text, state text, audience text, country text, wave_size int, daily_cap int,
               sent bigint, stuck bigint, due bigint, last_batch_at timestamptz)
language sql security definer set search_path = '' as $$
  select k.slug, k.state, k.audience, k.country, k.wave_size, k.daily_cap,
         (select count(*) from public.ea_delivery d where d.campaign = k.slug and d.status = 'sent'),
         (select count(*) from public.ea_delivery d where d.campaign = k.slug and d.status = 'sending'
                                                     and d.sent_at < now() - interval '1 hour'),
         (select count(*) from public.early_access e
           where e.confirmed_at is not null
             and case k.audience when 'beta' then e.wants_beta else e.wants_launch end
             and (k.country is null or e.country = k.country)
             and not exists (select 1 from public.ea_delivery d where d.member = e.id and d.campaign = k.slug)
             and (k.audience <> 'beta' or not exists (
                   select 1 from public.ea_delivery d join public.ea_campaign j on j.slug = d.campaign
                    where d.member = e.id and j.audience = 'beta'))),
         k.last_batch_at
    from public.ea_campaign k
   order by k.created_at;
$$;

revoke all on function public.ea_send_claim(jsonb, text[]), public.ea_send_result(text, text, boolean),
                       public.ea_campaign_report()
  from public, anon, authenticated;
grant execute on function public.ea_send_claim(jsonb, text[]), public.ea_send_result(text, text, boolean)
  to service_role;
