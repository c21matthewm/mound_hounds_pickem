-- Install only on the disposable E2E project. Publishing through the UI creates
-- immutable checkpoints whose author foreign key otherwise prevents test user cleanup.
begin;
create schema if not exists browser_fixture;

create or replace function browser_fixture.remove_test_checkpoints()
returns trigger language plpgsql set search_path = pg_catalog as $$
declare
  prior text := coalesce(current_setting('mound_hounds.restore_point_maintenance', true), 'off');
  test_admin text := split_part(old.team_name, ']', 1) || ']';
begin
  if old.team_name ~ '^\[PW (E2E|INDY) [0-9a-f]{8}\] Admin Team$' then
    perform set_config('mound_hounds.restore_point_maintenance', 'on', true);
    delete from public.season_restore_points
    where created_by = old.id and source = 'result_checkpoint'
      and regexp_replace(label, ' \(winner pending\)$', '') in (
        'Finalized R90: ' || test_admin || ' Race A',
        'Finalized R92: ' || test_admin || ' Indianapolis 500'
      );
    perform set_config('mound_hounds.restore_point_maintenance', prior, true);
  end if;
  return old;
end;
$$;

create or replace trigger cleanup_browser_fixture before delete on public.profiles
for each row execute function browser_fixture.remove_test_checkpoints();
commit;
