-- Usta verification for early-access-sender.sql: access, and every path of
-- the sender's functions, on throwaway rows. The whole check runs inside one
-- block that is rolled back at the end, pass or fail — nothing it does stays,
-- and no real person on the list is ever picked: the throwaway rows are dated
-- 2000-01-01, so they come first in signup order, and every claim below asks
-- for no more people than there are throwaway rows due.
-- Success: the last query shows 0 / 0 / 0 and "ALL SENDER CHECKS PASSED";
-- a failed check stops with an error naming it.
do $$
declare
  r jsonb;
  id1 uuid; id3 uuid; id4 uuid;
  known jsonb := '{"usta-a": {"audience": "beta",   "live": true},
                   "usta-b": {"audience": "beta",   "live": true},
                   "usta-c": {"audience": "launch", "live": true}}';
begin
  begin
    -- Access: nobody reaches the tables; only service_role runs claim/result.
    assert not has_table_privilege('anon', 'public.ea_campaign', 'select'), 'anon reads campaigns';
    assert not has_table_privilege('service_role', 'public.ea_campaign', 'select'), 'service_role reads campaigns';
    assert not has_table_privilege('service_role', 'public.ea_delivery', 'select'), 'service_role reads deliveries';
    assert not has_function_privilege('anon', 'public.ea_send_claim(jsonb,text[])', 'execute'), 'anon claims';
    assert not has_function_privilege('authenticated', 'public.ea_send_claim(jsonb,text[])', 'execute'), 'authenticated claims';
    assert not has_function_privilege('anon', 'public.ea_send_result(text,text,boolean)', 'execute'), 'anon records';
    assert not has_function_privilege('anon', 'public.ea_campaign_report()', 'execute'), 'anon reports';
    assert not has_function_privilege('service_role', 'public.ea_campaign_report()', 'execute'), 'service_role reports';
    assert has_function_privilege('service_role', 'public.ea_send_claim(jsonb,text[])', 'execute'), 'service_role cannot claim';
    assert has_function_privilege('service_role', 'public.ea_send_result(text,text,boolean)', 'execute'), 'service_role cannot record';
    assert (select relrowsecurity from pg_class where oid = 'public.ea_campaign'::regclass), 'RLS off on campaigns';
    assert (select relrowsecurity from pg_class where oid = 'public.ea_delivery'::regclass), 'RLS off on deliveries';

    -- Throwaway people, in signup order:
    --  t4 beta US, never confirmed — must never be sent anything
    --  t1 beta US            t3 beta+launch US            t2 beta OTHER
    insert into public.early_access (email, wants_beta, wants_launch, country, created_at, confirmed_at, unsubscribe_token_hash)
    values ('t4@example.invalid', true, false, 'US',    '2000-01-01 00:00:00+00', null,  'usta-h4'),
           ('t1@example.invalid', true, false, 'US',    '2000-01-01 00:00:01+00', now(), 'usta-h1'),
           ('t3@example.invalid', true, true,  'US',    '2000-01-01 00:00:02+00', now(), 'usta-h3'),
           ('t2@example.invalid', true, false, 'OTHER', '2000-01-01 00:00:03+00', now(), 'usta-h2');
    select id into id1 from public.early_access where email = 't1@example.invalid';
    select id into id3 from public.early_access where email = 't3@example.invalid';
    select id into id4 from public.early_access where email = 't4@example.invalid';

    -- No hashes: refused outright.
    begin
      perform public.ea_send_claim(known, '{}');
      assert false, 'claim with no hashes ran';
    exception when raise_exception then null;
    end;

    -- Campaign A: a US beta wave of 2, one a day.
    insert into public.ea_campaign (slug, audience, country, wave_size, daily_cap, created_at)
    values ('usta-a', 'beta', 'US', 2, 1, '2000-01-01');
    assert public.ea_send_claim(known, '{usta-x}') is null, 'a draft was sent';

    -- Test mode needs an address; sends one copy, records nothing, falls back to draft.
    begin
      update public.ea_campaign set state = 'test' where slug = 'usta-a';
      assert false, 'test without an address allowed';
    exception when check_violation then null;
    end;
    update public.ea_campaign set state = 'test', test_to = 'hello@example.invalid' where slug = 'usta-a';
    r := public.ea_send_claim(known, '{usta-x}');
    assert r ->> 'mode' = 'test' and r -> 'recipients' -> 0 ->> 'to' = 'hello@example.invalid', 'test copy: ' || r::text;
    assert (select state from public.ea_campaign where slug = 'usta-a') = 'draft', 'test did not fall back to draft';
    assert not exists (select 1 from public.ea_delivery where campaign = 'usta-a'), 'test copy recorded';
    assert public.ea_send_claim(known, '{usta-x}') is null, 'test copy sent twice';

    -- Sending, but the deployed site does not vouch for it: nothing goes.
    update public.ea_campaign set state = 'sending' where slug = 'usta-a';
    assert public.ea_send_claim('{}', '{usta-x}') is null, 'unknown email sent';
    assert public.ea_send_claim('{"usta-a": {"audience": "beta", "live": false}}', '{usta-x}') is null, 'test-only email sent to list';
    assert public.ea_send_claim('{"usta-a": {"audience": "launch", "live": true}}', '{usta-x}') is null, 'audience mismatch sent';

    -- Day 1: t1 (t4 is unconfirmed). Gets a new link; the old one is kept.
    r := public.ea_send_claim(known, '{usta-n1,usta-n2}');
    assert r -> 'recipients' = '[{"to": "t1@example.invalid", "i": 1}]'::jsonb, 'day 1: ' || r::text;
    assert (select unsubscribe_token_hash = 'usta-n1' and 'usta-h1' = any (earlier_unsub_hashes)
              from public.early_access where id = id1), 'day 1 link not rotated';
    assert (select status from public.ea_delivery where campaign = 'usta-a' and member = id1) = 'sending', 'day 1 not claimed';
    perform public.ea_send_result('usta-a', 'usta-n1', true);
    assert (select status from public.ea_delivery where campaign = 'usta-a' and member = id1) = 'sent', 'day 1 not sent';

    -- Same day again: waits.
    r := public.ea_send_claim(known, '{usta-n3}');
    assert (r ->> 'waiting')::boolean and r -> 'recipients' = '[]'::jsonb, 'second batch same day: ' || r::text;

    -- Day 2: t3 (t2 is outside the US). Its email fails: released, not lost.
    update public.ea_campaign set last_batch_at = now() - interval '21 hours' where slug = 'usta-a';
    r := public.ea_send_claim(known, '{usta-n4}');
    assert r -> 'recipients' = '[{"to": "t3@example.invalid", "i": 1}]'::jsonb, 'day 2: ' || r::text;
    perform public.ea_send_result('usta-a', 'usta-n4', false);
    assert not exists (select 1 from public.ea_delivery where campaign = 'usta-a' and member = id3), 'failure not released';

    -- Day 3: t3 again, and this time it goes.
    update public.ea_campaign set last_batch_at = now() - interval '21 hours' where slug = 'usta-a';
    r := public.ea_send_claim(known, '{usta-n5}');
    assert r -> 'recipients' = '[{"to": "t3@example.invalid", "i": 1}]'::jsonb, 'day 3: ' || r::text;
    perform public.ea_send_result('usta-a', 'usta-n5', true);

    -- Day 4: the wave of 2 is full: done.
    update public.ea_campaign set last_batch_at = now() - interval '21 hours' where slug = 'usta-a';
    r := public.ea_send_claim(known, '{usta-n6}');
    assert (r ->> 'done')::boolean, 'wave full: ' || r::text;
    assert (select state from public.ea_campaign where slug = 'usta-a') = 'done', 'not marked done';
    assert public.ea_send_claim(known, '{usta-n6}') is null, 'done campaign sent';
    assert not exists (select 1 from public.ea_delivery where member = id4), 'unconfirmed person sent';

    -- Campaign B, a second beta wave, everywhere: skips t1 and t3 (already
    -- invited) and t4 (unconfirmed), so the first one due is t2.
    insert into public.ea_campaign (slug, audience, daily_cap, state, created_at)
    values ('usta-b', 'beta', 1, 'sending', '2000-01-02');
    r := public.ea_send_claim(known, '{usta-n7}');
    assert r -> 'recipients' = '[{"to": "t2@example.invalid", "i": 1}]'::jsonb, 'second wave: ' || r::text;
    update public.ea_campaign set state = 'stopped' where slug = 'usta-b';
    assert public.ea_send_claim(known, '{usta-n8}') is null, 'stopped campaign sent';

    -- Campaign C, the launch: a beta invitation does not stop the launch email.
    -- A test copy armed at the same time goes first.
    insert into public.ea_campaign (slug, audience, daily_cap, state, created_at)
    values ('usta-c', 'launch', 1, 'sending', '2000-01-03');
    update public.ea_campaign set state = 'test' where slug = 'usta-a';
    r := public.ea_send_claim(known, '{usta-n9}');
    assert r ->> 'slug' = 'usta-a' and r ->> 'mode' = 'test', 'test did not go first: ' || r::text;
    r := public.ea_send_claim(known, '{usta-n10}');
    assert r ->> 'slug' = 'usta-c' and r -> 'recipients' = '[{"to": "t3@example.invalid", "i": 1}]'::jsonb, 'launch: ' || r::text;

    -- Every link t3 has had still unsubscribes; the record of what we sent goes with it.
    assert public.ea_unsubscribe('usta-h3'), 'the signup email''s link stopped working';
    assert not exists (select 1 from public.early_access where id = id3), 't3 survived unsubscribe';
    assert not exists (select 1 from public.ea_delivery where member = id3), 't3''s send record survived';

    -- The report runs and counts.
    assert (select sent from public.ea_campaign_report() where slug = 'usta-a') = 1, 'report: a sent';
    assert (select state from public.ea_campaign_report() where slug = 'usta-b') = 'stopped', 'report: b state';

    raise exception using errcode = 'P0099', message = 'rollback';
  exception when sqlstate 'P0099' then
    raise notice 'ALL SENDER CHECKS PASSED — rolled back';
  end;
end $$;

-- Nothing stayed behind.
select
  (select count(*) from public.early_access where email::text like '%@example.invalid') as test_people_left,
  (select count(*) from public.ea_campaign where slug like 'usta-%')                    as test_campaigns_left,
  (select count(*) from public.ea_delivery)                                             as send_records,
  'ALL SENDER CHECKS PASSED' as result;
