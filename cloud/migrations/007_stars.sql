-- Who starred the repository, as GitHub tells us the moment it happens
-- (cloud/src/stars.js). Public GitHub names; a star taken back is deleted.
create table if not exists star (
  name text primary key check (char_length(name) <= 60),
  starred_at timestamptz not null default now()
);
create index if not exists star_time on star (starred_at desc);
alter table star enable row level security;
