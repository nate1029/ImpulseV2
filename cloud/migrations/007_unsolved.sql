-- What was not solved, and only fixes that explain their error.
--   * unsolved_record: errors nobody got past, simulator checks that never
--     passed, and parts Impulse knows nothing about. An error signature, the
--     board, library names and how it ended; never code, never a prompt.
--   * fix_record.explained: whether the change touched what the error is
--     about. A build broken by its surroundings (a full disk, a toolchain
--     hiccup) also "succeeds after an edit", and must not teach anyone.
--   * recipe_record.approved: nobody's sketch reaches another person unread.
-- Everything is additive: apps already installed keep working.

create table if not exists unsolved_record (
  id bigserial primary key,
  user_id text not null references "user"(id) on delete cascade,
  signature_hash text not null,
  signature text not null,
  kind text not null check (kind in ('compile', 'upload', 'simulate', 'knowledge')),
  failure_code text,
  board text,
  core text,
  core_version text,
  libraries text[] not null default '{}',
  error_excerpt text not null,
  ended text not null check (ended in ('gave_up', 'out_of_steps', 'abandoned', 'no_knowledge')),
  attempts int not null default 1,
  model text,
  app_version text,
  created_at timestamptz not null default now()
);
create index if not exists unsolved_signature_time on unsolved_record (signature_hash, created_at desc);
create index if not exists unsolved_user_time on unsolved_record (user_id, created_at desc);
create index if not exists unsolved_time on unsolved_record (created_at desc);
alter table unsolved_record enable row level security;

alter table fix_record add column if not exists explained boolean;
-- Compile fixes recorded so far whose error names no place or name in the sketch.
update fix_record set explained = false
 where kind = 'compile' and explained is null
   and signature not like '%<file>:%' and signature not like '%undefined reference%';
-- The playbook is derived from fix_record and is rebuilt from it.
delete from fix_playbook p where not exists (
  select 1 from fix_record r where r.signature_hash = p.signature_hash and md5(r.diff) = p.diff_hash and r.explained is not false);

alter table recipe_record add column if not exists approved boolean not null default false;
