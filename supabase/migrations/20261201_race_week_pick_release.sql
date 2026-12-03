-- Release each window on race-week Monday once the previous window is published.
begin;

create or replace function public.pick_window_opens_at(p_race_id bigint)
returns timestamptz
language sql
stable
security definer
set search_path = public
as $$
  select date_trunc('week', min(member.race_date) at time zone 'America/Indiana/Indianapolis')
    at time zone 'America/Indiana/Indianapolis'
  from public.races anchor
  join public.races member on member.season_id = anchor.season_id
    and member.pick_window_key = anchor.pick_window_key
  where anchor.id = p_race_id and not anchor.is_archived and not member.is_archived;
$$;
revoke all on function public.pick_window_opens_at(bigint) from public, anon;
grant execute on function public.pick_window_opens_at(bigint) to authenticated, service_role;

-- Internal to the pick trigger, field snapshot and final reminder delivery check.
create schema if not exists pick_window_private;
revoke all on schema pick_window_private from public;
grant usage on schema pick_window_private to authenticated, service_role;

create or replace function pick_window_private.release_issue(p_race_id bigint)
returns text
language plpgsql
stable
set search_path = public
as $$
declare
  selected public.races%rowtype;
  unpublished_names text;
begin
  select * into selected from public.races where id = p_race_id and not is_archived;
  if not found then
    return 'Select a non-archived race.';
  end if;

  if now() < public.pick_window_opens_at(p_race_id) then
    return 'Picks open Monday of race week.';
  end if;

  with prior_window as (
    select race.pick_window_key
    from public.races race
    where race.season_id = selected.season_id and not race.is_archived
      and race.round_number < (
        select min(member.round_number) from public.races member
        where member.season_id = selected.season_id
          and member.pick_window_key = selected.pick_window_key and not member.is_archived
      )
    order by race.round_number desc
    limit 1
  )
  select string_agg(race.race_name, ', ' order by race.round_number)
    into unpublished_names
  from public.races race join prior_window using (pick_window_key)
  where race.season_id = selected.season_id and not race.is_archived
    and race.results_status <> 'published';

  if unpublished_names is not null then
    return 'Picks are unavailable until results are published for: ' || unpublished_names || '.';
  end if;

  if selected.pick_format = 'indy_500' and not (
    select count(*) = 33 and count(distinct qualifying_position) = 33
      and bool_and(qualifying_position between 1 and 33
        and group_number = least(8, 1 + (qualifying_position - 1) / 4))
    from public.race_driver_groups where race_id = selected.id
  ) then
    return 'Import the complete 33-driver qualifying order before opening Indianapolis 500 picks.';
  end if;

  return null;
end;
$$;
revoke all on function pick_window_private.release_issue(bigint) from public;
grant execute on function pick_window_private.release_issue(bigint) to authenticated, service_role;

create or replace function public.enforce_pick_deadline()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  release_issue text;
  pick_lock_at timestamptz;
  selected_is_archived boolean;
  selected_pick_format text;
  selected_qualifying_start_at timestamptz;
  selected_season_id bigint;
  selected_start_at timestamptz;
begin
  if current_setting('mound_hounds.restore_mode', true) = 'on' then
    return new;
  end if;

  select
    race.qualifying_start_at,
    race.race_date,
    race.is_archived,
    race.pick_format,
    race.season_id
  into
    selected_qualifying_start_at,
    selected_start_at,
    selected_is_archived,
    selected_pick_format,
    selected_season_id
  from public.races race
  where race.id = new.race_id;

  if selected_qualifying_start_at is null or selected_start_at is null then
    raise exception 'Race not found for pick submission';
  end if;

  if selected_is_archived then
    raise exception 'Picks are disabled for archived races.';
  end if;

  if not public.is_registered_for_season(new.user_id, selected_season_id) then
    raise exception 'Register for this league season before submitting picks.';
  end if;

  if not exists (
    select 1
    from public.league_seasons season
    where season.id = selected_season_id
      and season.status = 'active'
  ) then
    raise exception 'Picks are only accepted for the active league season.';
  end if;

  release_issue := pick_window_private.release_issue(new.race_id);
  if release_issue is not null then
    raise exception '%', release_issue;
  end if;

  pick_lock_at := case
    when selected_pick_format = 'indy_500' then selected_start_at
    else selected_qualifying_start_at
  end;

  if now() >= pick_lock_at then
    if selected_pick_format = 'indy_500' then
      raise exception 'Picks are locked because the race has already started.';
    end if;
    raise exception 'Picks are locked because qualifying has already started.';
  end if;

  return new;
end;
$$;

create or replace function public.ensure_race_pick_field_snapshot(p_race_id bigint)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  selected_race public.races%rowtype;
  release_issue text;
  snapshot_count integer := 0;
  window_race public.races%rowtype;
begin
  select * into selected_race
  from public.races
  where id = p_race_id;

  if selected_race.id is null then
    raise exception 'Selected race was not found.';
  end if;

  -- A restored historical pick validates against its restored race field.
  if current_setting('mound_hounds.restore_mode', true) is distinct from 'on' then
    release_issue := pick_window_private.release_issue(p_race_id);
    if release_issue is not null then
      raise exception '%', release_issue;
    end if;
  end if;

  for window_race in
    select *
    from public.races race
    where race.pick_window_key = selected_race.pick_window_key
    order by race.id
    for update
  loop
    if window_race.is_archived then
      raise exception 'Archived races cannot open a pick field.';
    end if;

    if window_race.field_frozen_at is null then
      if window_race.pick_format = 'standard' then
        insert into public.race_driver_groups (
          race_id,
          driver_id,
          group_number,
          qualifying_position
        )
        select
          window_race.id,
          driver.id,
          driver.group_number,
          null
        from public.drivers driver
        where driver.is_active = true
        on conflict (race_id, driver_id) do nothing;
      end if;

      select count(*)::integer into snapshot_count
      from public.race_driver_groups
      where race_id = window_race.id;

      if window_race.pick_format = 'indy_500' and snapshot_count <> 33 then
        raise exception 'Import the complete 33-driver qualifying order before opening Indianapolis 500 picks.';
      end if;

      if window_race.pick_format = 'standard' and (
        snapshot_count < 6 or exists (
          select group_number
          from generate_series(1, 6) as expected(group_number)
          where not exists (
            select 1
            from public.race_driver_groups race_group
            where race_group.race_id = window_race.id
              and race_group.group_number = expected.group_number
          )
        )
      ) then
        raise exception 'Every standard pick group must contain at least one active driver before picks can open.';
      end if;

      update public.races
      set field_frozen_at = timezone('utc', now())
      where id = window_race.id;
    end if;
  end loop;

  select count(*)::integer into snapshot_count
  from public.race_driver_groups
  where race_id = p_race_id;

  return snapshot_count;
end;
$$;

create or replace function public.admin_freeze_race_field(p_race_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = public
set lock_timeout = '3s'
set statement_timeout = '10s'
as $$
declare
  selected_race public.races%rowtype;
  selected_season public.league_seasons%rowtype;
  rows_frozen integer;
  was_frozen boolean;
begin
  if auth.role() is distinct from 'authenticated' or not public.is_admin(auth.uid()) then
    raise exception 'Only an admin can freeze a race field.' using errcode = '42501';
  end if;
  -- Fail promptly if roster/schedule maintenance is underway. These short-lived
  -- table locks prevent a partial driver read or changing window membership;
  -- NOWAIT avoids deadlocks with existing writers that lock rows in other orders.
  lock table public.races in share row exclusive mode nowait;
  lock table public.drivers in share mode nowait;
  select * into selected_race from public.races where id = p_race_id for update nowait;
  if not found or selected_race.is_archived then
    raise exception 'Select a non-archived race in the active season.';
  end if;
  select * into selected_season from public.league_seasons
    where id = selected_race.season_id for update nowait;
  if not found or selected_season.status <> 'active' then
    raise exception 'Fields can only be frozen for the active season.';
  end if;
  perform id from public.profiles where id = auth.uid() and role = 'admin' for share nowait;
  if not found then raise exception 'Admin access has changed. Refresh before trying again.'; end if;
  -- Lock every member before checking deadlines, including the first member when
  -- the admin opened the second doubleheader race.
  perform id from public.races where pick_window_key = selected_race.pick_window_key
    order by id for update nowait;
  if exists (select 1 from public.races where pick_window_key = selected_race.pick_window_key
    and (is_archived or season_id <> selected_race.season_id)) then
    raise exception 'The shared race window is not valid for field freezing.';
  end if;
  select bool_and(field_frozen_at is not null) into was_frozen
    from public.races where pick_window_key = selected_race.pick_window_key;
  if was_frozen then
    return jsonb_build_object('already_frozen', true, 'race_id', p_race_id);
  end if;
  if exists (select 1 from public.races where pick_window_key = selected_race.pick_window_key
    and now() >= case when pick_format = 'indy_500' then race_date else qualifying_start_at end) then
    raise exception 'This pick window has closed. Its field cannot be opened now.';
  end if;
  rows_frozen := public.ensure_race_pick_field_snapshot(p_race_id);
  perform public.write_admin_audit_event(
    'freeze_race_field', 'race', p_race_id::text,
    format('Froze the pick field for %s and its shared window.', selected_race.race_name),
    jsonb_build_object('field_frozen', false),
    jsonb_build_object('field_frozen', true, 'pick_window_key', selected_race.pick_window_key,
      'driver_count', rows_frozen)
  );
  return jsonb_build_object('already_frozen', false, 'race_id', p_race_id, 'driver_count', rows_frozen);
end;
$$;

create or replace function public.validate_pick_reminder_delivery(
  p_reminder_id bigint
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  anchor_race public.races%rowtype;
  current_reminder_type text;
  deadline_at timestamptz;
  missing_races jsonb;
  reminder_row public.pick_reminders%rowtype;
  window_races jsonb;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required.';
  end if;

  select * into reminder_row
  from public.pick_reminders reminder
  where reminder.id = p_reminder_id
    and reminder.delivery_status = 'pending';

  if reminder_row.id is null then
    return jsonb_build_object('valid', false);
  end if;

  select * into anchor_race
  from public.races race
  where race.id = reminder_row.race_id
    and race.is_archived = false;

  if anchor_race.id is null
    or pick_window_private.release_issue(anchor_race.id) is not null
    or not exists (
      select 1
      from public.league_seasons season
      where season.id = anchor_race.season_id
        and season.status = 'active'
    )
    or not exists (
      select 1
      from public.season_participants participant
      join public.profiles profile on profile.id = participant.profile_id
      where participant.profile_id = reminder_row.user_id
        and participant.season_id = anchor_race.season_id
        and participant.status = 'registered'
        and profile.is_active = true
    ) then
    return jsonb_build_object('valid', false);
  end if;

  deadline_at := case
    when anchor_race.pick_format = 'indy_500' then anchor_race.race_date
    else anchor_race.qualifying_start_at
  end;

  current_reminder_type := case
    when deadline_at <= now() then null
    when deadline_at - now() <= interval '4 hours' then '4h'
    when deadline_at - now() <= interval '2 days' then '2d'
    else null
  end;

  if current_reminder_type is distinct from reminder_row.reminder_type then
    return jsonb_build_object('valid', false);
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', race.id,
        'pick_format', race.pick_format,
        'pick_window_key', race.pick_window_key,
        'qualifying_start_at', race.qualifying_start_at,
        'race_date', race.race_date,
        'race_name', race.race_name,
        'round_number', race.round_number,
        'season_id', race.season_id
      )
      order by race.round_number, race.id
    ),
    '[]'::jsonb
  ) into window_races
  from public.races race
  where race.season_id = anchor_race.season_id
    and race.pick_window_key = anchor_race.pick_window_key
    and race.is_archived = false;

  select coalesce(
    jsonb_agg(race_row order by (race_row ->> 'round_number')::integer),
    '[]'::jsonb
  ) into missing_races
  from jsonb_array_elements(window_races) as window_race(race_row)
  where not exists (
    select 1
    from public.picks pick
    where pick.user_id = reminder_row.user_id
      and pick.race_id = (race_row ->> 'id')::bigint
  );

  if jsonb_array_length(missing_races) = 0 then
    return jsonb_build_object('valid', false);
  end if;

  return jsonb_build_object(
    'valid', true,
    'races', window_races,
    'missingRaces', missing_races
  );
end;
$$;

revoke all on function public.ensure_race_pick_field_snapshot(bigint) from public, anon, authenticated;
grant execute on function public.ensure_race_pick_field_snapshot(bigint) to service_role;
revoke all on function public.validate_pick_reminder_delivery(bigint) from public, anon, authenticated;
grant execute on function public.validate_pick_reminder_delivery(bigint) to service_role;

commit;
