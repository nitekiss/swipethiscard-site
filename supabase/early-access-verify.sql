-- Usta verification: grants, cron, and every function path on throwaway rows.
do $$
declare d text; b boolean; n int;
begin
  -- Access: the public keys can do nothing; only service_role runs the functions.
  assert not has_table_privilege('anon', 'public.early_access', 'select'), 'anon can read list';
  assert not has_table_privilege('authenticated', 'public.early_access', 'select'), 'authenticated can read list';
  assert not has_table_privilege('service_role', 'public.early_access', 'select'), 'service_role can read table directly';
  assert not has_function_privilege('anon', 'public.ea_signup(text,boolean,boolean,text,text,text,text,text)', 'execute'), 'anon can sign up';
  assert not has_function_privilege('anon', 'public.ea_unsubscribe(text)', 'execute'), 'anon can unsubscribe';
  assert has_function_privilege('service_role', 'public.ea_signup(text,boolean,boolean,text,text,text,text,text)', 'execute'), 'service_role cannot sign up';
  assert has_function_privilege('service_role', 'public.ea_confirm(text)', 'execute'), 'service_role cannot confirm';
  assert not has_function_privilege('anon', 'public.ea_confirm(text)', 'execute'), 'anon can confirm';
  assert not has_function_privilege('authenticated', 'public.ea_confirm(text)', 'execute'), 'authenticated can confirm';
  assert (select relrowsecurity from pg_class where oid = 'public.early_access'::regclass), 'RLS off';
  assert (select relrowsecurity from pg_class where oid = 'public.early_access_rate'::regclass), 'RLS off on rate';
  assert exists (select 1 from cron.job where jobname = 'early-access-cleanup' and schedule = '17 * * * *'), 'cron job missing';

  -- New signup sends; a repeat within 24h says "check your inbox" but sends nothing.
  d := public.ea_signup('a@example.invalid', true, false, 'US', 'ig', 'usta-test-1', 'usta-c1', 'usta-u1');
  assert d = 'send', 'new: ' || d;
  d := public.ea_signup('A@Example.invalid', false, true, 'OTHER', null, 'usta-test-1', 'usta-c1b', 'usta-u1b');
  assert d = 'skip', 'repeat (case-insensitive): ' || d;
  select count(*) into n from public.early_access where email = 'a@example.invalid' and wants_launch and not wants_beta and country = 'OTHER' and ref = 'ig';
  assert n = 1, 'repeat should take newest choices, keep ref';

  -- Confirm: wrong link no; right link once.
  assert public.ea_confirm('usta-nope') is null, 'bad hash confirmed';
  assert public.ea_confirm('usta-c1') = '{"beta": false, "launch": true}'::jsonb, 'good hash did not confirm, or wrong choices';
  assert public.ea_confirm('usta-c1') is null, 'link worked twice';
  d := public.ea_signup('a@example.invalid', true, true, 'US', null, 'usta-test-1', 'usta-c1c', 'usta-u1c');
  assert d = 'skip', 'confirmed resignup: ' || d;

  -- Email failure lets the next attempt send at once.
  d := public.ea_signup('b@example.invalid', true, true, 'US', null, 'usta-test-2', 'usta-c2', 'usta-u2');
  assert d = 'send', 'b new: ' || d;
  perform public.ea_send_failed('usta-c2');
  d := public.ea_signup('b@example.invalid', true, true, 'US', null, 'usta-test-2', 'usta-c2b', 'usta-u2b');
  assert d = 'send', 'after failure: ' || d;

  -- A link older than 7 days no longer confirms.
  update public.early_access set confirm_sent_at = now() - interval '8 days' where email = 'b@example.invalid';
  assert public.ea_confirm('usta-c2b') is null, 'expired link confirmed';

  -- Unsubscribe deletes the row outright.
  assert public.ea_unsubscribe('usta-u1'), 'unsubscribe failed';
  assert not exists (select 1 from public.early_access where email = 'a@example.invalid'), 'row survived unsubscribe';

  -- A resend a day later: the first email's unsubscribe link still deletes.
  d := public.ea_signup('e@example.invalid', true, false, 'US', null, 'usta-test-4', 'usta-c4', 'usta-u4');
  assert d = 'send', 'e new: ' || d;
  update public.early_access set confirm_sent_at = now() - interval '25 hours' where email = 'e@example.invalid';
  d := public.ea_signup('e@example.invalid', true, false, 'US', null, 'usta-test-4', 'usta-c4b', 'usta-u4b');
  assert d = 'send', 'e resend: ' || d;
  assert public.ea_confirm('usta-c4') is null, 'superseded confirm link worked';
  assert public.ea_unsubscribe('usta-u4'), 'first email unsubscribe link dead after resend';
  assert not exists (select 1 from public.early_access where email = 'e@example.invalid'), 'e survived unsubscribe';

  -- Five attempts an hour per internet address; the sixth is refused.
  for i in 1..5 loop
    d := public.ea_signup('c' || i || '@example.invalid', true, false, 'US', null, 'usta-test-3', 'usta-c3-' || i, 'usta-u3-' || i);
  end loop;
  d := public.ea_signup('c6@example.invalid', true, false, 'US', null, 'usta-test-3', 'usta-c3-6', 'usta-u3-6');
  assert d = 'limited', 'sixth attempt: ' || d;

  -- Clean up every test row.
  delete from public.early_access where email::text like '%@example.invalid';
  delete from public.early_access_rate where ip_hash like 'usta-test-%';
  raise notice 'ALL CHECKS PASSED';
end $$;

select
  (select count(*) from public.early_access)      as list_rows_left,
  (select count(*) from public.early_access_rate) as rate_rows_left,
  'ALL CHECKS PASSED' as result;
