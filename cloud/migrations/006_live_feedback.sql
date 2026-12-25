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

-- The first name the live screen may show. Empty until the person agrees.
alter table "user" add column if not exists live_name text;

-- Made-up stars and users for trying the live screen. Never counted anywhere
-- else: people are in "user", stars are on GitHub.
create table if not exists live_demo (
  id bigserial primary key,
  kind text not null check (kind in ('star', 'user')),
  name text not null default '' check (char_length(name) <= 24),
  created_at timestamptz not null default now()
);

alter table feedback enable row level security;
alter table live_demo enable row level security;
