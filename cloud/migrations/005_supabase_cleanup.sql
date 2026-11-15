-- Drop Better Auth tables that no longer exist.
drop table if exists verification cascade;
drop table if exists session cascade;
drop table if exists account cascade;
drop table if exists desktop_code cascade;

-- RLS on every public table. The pg connection (owner role) bypasses RLS;
-- the Supabase anon key (PostgREST) is blocked from direct table access.
do $$
declare
  tbl text;
begin
  for tbl in
    select tablename from pg_tables where schemaname = 'public'
  loop
    execute format('alter table %I enable row level security', tbl);
  end loop;
end $$;
