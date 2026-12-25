-- What people tell us, always with who said it. `origin` says whether the words
-- are their own, the website's suggestion, or a suggestion they changed.
create table if not exists feedback (
  id bigserial primary key,
  user_id text not null references "user"(id) on delete cascade,
  message text not null check (char_length(message) between 1 and 1000),
  topics text[] not null default '{}',
  origin text not null default 'own' check (origin in ('own', 'suggested', 'edited')),
  source text not null default 'sign-up',
  created_at timestamptz not null default now()
);
create index if not exists feedback_user on feedback (user_id, created_at desc);
create index if not exists feedback_time on feedback (created_at desc);

-- The first name on the live screen: null until the website has said it, '' when
-- the person switched it off.
alter table "user" add column if not exists live_name text;

-- People who registered on paper, added by hand from the live screen's remote.
-- They count on the live screen and are no accounts: everyone with an account is
-- in "user", whether they signed up on the website or in the app.
create table if not exists paper_entry (
  id bigserial primary key,
  name text not null default '' check (char_length(name) <= 60),
  contact text not null default '' check (char_length(contact) <= 120),
  message text not null default '' check (char_length(message) <= 1000),
  done_at timestamptz,
  added_by text references "user"(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists paper_entry_time on paper_entry (created_at desc);

-- Ticked off in the remote's list of everyone who registered.
alter table "user" add column if not exists done_at timestamptz;

alter table feedback enable row level security;
alter table paper_entry enable row level security;
