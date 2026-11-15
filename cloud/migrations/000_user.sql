-- The "user" table that 001–004 reference via FKs.
-- Columns use Better Auth's exact quoted names so those FKs hold.
-- id is the Supabase auth.users UUID cast to text.
create table if not exists "user" (
  id text primary key,
  name text not null default '',
  email text not null unique,
  image text,
  "emailVerified" boolean not null default false,
  role text not null default 'user',
  banned boolean not null default false,
  "banReason" text,
  "banExpires" timestamptz,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now()
);
