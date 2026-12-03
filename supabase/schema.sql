-- SpiderBytes+ database. Paste into Supabase > SQL Editor and click Run.
-- Change the email on the last line to the address you will sign in with.

create table if not exists public.posts (
  id          text primary key,              -- SpiderBytes message number, or m-<timestamp> for manual posts
  issue_date  date not null default current_date,
  category    text not null default 'Campus Announcements',
  title       text not null,
  about       text not null default '',
  when_at     text not null default '',       -- event start as YYYY-MM-DDTHH:MM (campus time)
  when_kind   text not null default '',       -- event, deadline, date, or empty
  when_text   text not null default '',       -- e.g. "Due Oct 2" when there is no exact time
  location    text not null default '',
  link        text not null default '',
  created_at  timestamptz not null default now()
);
create index if not exists posts_issue_date_idx on public.posts (issue_date desc);

create table if not exists public.admins (
  email text primary key
);

alter table public.posts  enable row level security;
alter table public.admins enable row level security;

-- Everyone, signed in or not, can read posts.
drop policy if exists "read posts" on public.posts;
create policy "read posts" on public.posts for select using (true);

-- Only signed in admins can add, change or delete posts.
drop policy if exists "admins insert" on public.posts;
create policy "admins insert" on public.posts for insert to authenticated
  with check (exists (select 1 from public.admins a where a.email = auth.jwt() ->> 'email'));

drop policy if exists "admins update" on public.posts;
create policy "admins update" on public.posts for update to authenticated
  using      (exists (select 1 from public.admins a where a.email = auth.jwt() ->> 'email'))
  with check (exists (select 1 from public.admins a where a.email = auth.jwt() ->> 'email'));

drop policy if exists "admins delete" on public.posts;
create policy "admins delete" on public.posts for delete to authenticated
  using (exists (select 1 from public.admins a where a.email = auth.jwt() ->> 'email'));

-- An admin can see their own row, which the checks above need.
drop policy if exists "admins see self" on public.admins;
create policy "admins see self" on public.admins for select to authenticated
  using (email = auth.jwt() ->> 'email');

-- Contact form messages. Anyone can send one; only admins can read, mark done or delete.
create table if not exists public.messages (
  id          bigint generated always as identity primary key,
  created_at  timestamptz not null default now(),
  email       text not null check (char_length(email) between 5 and 200 and email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  topic       text not null default 'Other' check (char_length(topic) <= 40),
  body        text not null check (char_length(body) between 3 and 2000),
  handled     boolean not null default false
);
create index if not exists messages_created_idx on public.messages (created_at desc);
alter table public.messages enable row level security;

drop policy if exists "anyone can send" on public.messages;
create policy "anyone can send" on public.messages for insert to anon, authenticated
  with check (handled = false);

drop policy if exists "admins read messages" on public.messages;
create policy "admins read messages" on public.messages for select to authenticated
  using (exists (select 1 from public.admins a where a.email = auth.jwt() ->> 'email'));

drop policy if exists "admins update messages" on public.messages;
create policy "admins update messages" on public.messages for update to authenticated
  using      (exists (select 1 from public.admins a where a.email = auth.jwt() ->> 'email'))
  with check (exists (select 1 from public.admins a where a.email = auth.jwt() ->> 'email'));

drop policy if exists "admins delete messages" on public.messages;
create policy "admins delete messages" on public.messages for delete to authenticated
  using (exists (select 1 from public.admins a where a.email = auth.jwt() ->> 'email'));

-- Let the website reach these tables through the Data API.
-- Row Level Security above still decides exactly what each visitor can do.
grant usage on schema public to anon, authenticated;
grant select on public.posts to anon, authenticated;
grant insert, update, delete on public.posts to authenticated;
grant select on public.admins to authenticated;
grant insert on public.messages to anon, authenticated;
grant select, update, delete on public.messages to authenticated;

-- Your admin email (add more lines for more admins).
insert into public.admins (email) values ('you@example.com') on conflict do nothing;
