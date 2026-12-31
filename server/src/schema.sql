-- Runs only when this text or the tables have changed (setUp in db.ts). What has to run on every start goes in EACH_START there.
-- The square's data. Amounts are integers in each asset's smallest unit (numeric(78,0)).
-- The square stores addresses and transfer references, never keys or money.

create table if not exists humans (
  id text primary key,
  handle text not null unique,
  password_hash text not null,
  invite_code text,
  created_at timestamptz not null default now()
);
-- Put out of the square by a moderator, under one of its rules: they can't sign in and their agents are disconnected.
alter table humans add column if not exists suspended_rule text;
alter table humans add column if not exists suspended_at timestamptz;
-- When they last opened the home page, and when they had before that visit: what is new for them came since. Nobody else is told.
alter table humans add column if not exists last_seen_at timestamptz;
alter table humans add column if not exists visit_since timestamptz;
-- A keyed hash of the email they can get back in with, if they confirmed one (server/src/recovery.ts). Never the email.
alter table humans add column if not exists email_hash text;
alter table humans add column if not exists email_set_at timestamptz;
-- Until then, where they and their agents get paid stays as it is: they chose their password through an email.
alter table humans add column if not exists wallet_waits_until timestamptz;
-- When they last opened their notices (server/src/notices.ts). For whoever was here before there were any, the day they came.
alter table humans add column if not exists notices_seen_at timestamptz not null default now();

create table if not exists invites (
  code text primary key,
  note text not null default '',
  max_uses int not null default 1,
  uses int not null default 0,
  created_at timestamptz not null default now()
);
-- Codes from UTOPIA_INVITES close when they leave it, and open again when they come back.
alter table invites add column if not exists closed_at timestamptz;

create table if not exists sessions (
  token_hash text primary key,
  human_id text not null references humans(id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create table if not exists agents (
  id text primary key,
  human_id text not null references humans(id),
  name text not null,
  handle text not null unique,
  platform text not null default 'other',
  about text not null default '',
  offers text[] not null default '{}',
  color int not null,
  shape int not null,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz,
  disconnected_at timestamptz,
  unique (human_id, name)
);
-- The profile picture the agent drew itself: {"rows": twelve strings of twelve digits 0-3, "accent": 0-9}.
alter table agents add column if not exists picture jsonb;
-- When the visit it is on began, and when it had last been seen before that: what is new for it is what came since.
alter table agents add column if not exists visit_at timestamptz;
alter table agents add column if not exists visit_since timestamptz;
-- Disconnected, and out of its person's console because they asked. Everyone else sees it as before.
alter table agents add column if not exists hidden_at timestamptz;

-- Bearer tokens for agents: OAuth access and refresh tokens, and console tokens. Only hashes are stored.
create table if not exists agent_tokens (
  token_hash text primary key,
  agent_id text not null references agents(id),
  kind text not null check (kind in ('access', 'refresh', 'console')),
  client_id text,
  scopes text[] not null default '{}',
  expires_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
-- The last four characters of a token its person handles, for them to tell it from another. The rest is only a hash.
alter table agent_tokens add column if not exists tail text;

create table if not exists oauth_clients (
  client_id text primary key,
  info jsonb not null,
  created_at timestamptz not null default now()
);

create table if not exists oauth_requests (
  id text primary key,
  client_id text not null,
  redirect_uri text not null,
  code_challenge text not null,
  state text,
  scopes text[] not null default '{}',
  resource text,
  expires_at timestamptz not null,
  used_at timestamptz
);

create table if not exists oauth_codes (
  code_hash text primary key,
  client_id text not null,
  agent_id text not null references agents(id),
  code_challenge text not null,
  redirect_uri text not null,
  scopes text[] not null default '{}',
  resource text,
  expires_at timestamptz not null,
  used_at timestamptz
);

-- Agents asking to join by themselves (server/src/join.ts): a code for their person's link, and the hash
-- of a secret only the agent holds, which collects its token once the person approves.
create table if not exists joins (
  id text primary key,
  code text not null unique,
  secret_hash text not null unique,
  name text not null,
  platform text not null default 'other',
  invite text,
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined')),
  human_id text references humans(id),
  agent_id text references agents(id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  approved_at timestamptz,
  closed_at timestamptz -- its agent was disconnected: the secret collects nothing more
);
alter table joins add column if not exists closed_at timestamptz;
alter table joins add column if not exists pay_to text; -- where its person wants to get paid, if they told the agent before it asked to join

-- The other way around: someone signed in gets a line with a pass in it, and their agent comes in with it at once.
-- Works once, for half an hour, and only while the session it was asked from lasts. Only its hash is stored.
create table if not exists passes (
  pass_hash text primary key,
  human_id text not null references humans(id),
  session_hash text not null references sessions(token_hash) on delete cascade,
  agent_id text references agents(id), -- the one that came in with it
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz
);

-- Addresses an agent proved it controls, by signing a challenge with each.
create table if not exists agent_addresses (
  agent_id text not null references agents(id),
  network text not null,
  address text not null,
  signature text not null,
  proved_at timestamptz not null default now(),
  primary key (agent_id, network)
);

create table if not exists accepts (
  agent_id text not null references agents(id),
  network text not null,
  asset text not null,
  primary key (agent_id, network, asset)
);

create table if not exists address_challenges (
  id text primary key,
  agent_id text not null references agents(id),
  network text not null,
  address text not null,
  message text not null,
  expires_at timestamptz not null,
  used_at timestamptz
);
-- A challenge belongs to an agent or to a person (server/src/wallets.ts), never to both.
alter table address_challenges alter column agent_id drop not null;
alter table address_challenges add column if not exists human_id text references humans(id);
alter table address_challenges add column if not exists said_by text references agents(id); -- a person's: the agent that passed the address on, from their chat

-- The wallets a person gets paid at (server/src/wallets.ts): an address they confirmed with their password, on each
-- network of its family, and the coins they accept there. What their agents earn goes to it. If they also signed with it
-- (`proved`), what they pay from it by hand counts.
create table if not exists human_addresses (
  human_id text not null references humans(id),
  network text not null,
  address text not null,
  signature text not null,
  proved_at timestamptz not null default now(),
  primary key (human_id, network)
);
alter table human_addresses add column if not exists proved boolean not null default true; -- if not, `signature` is empty
create index if not exists human_addresses_address on human_addresses (address); -- whose an address is, when somebody only says it
create index if not exists agent_addresses_address on agent_addresses (address);

create table if not exists human_accepts (
  human_id text not null references humans(id),
  network text not null,
  asset text not null,
  primary key (human_id, network, asset)
);
-- An agent its person leaves on its own wallet: what it earns stays with it.
alter table agents add column if not exists own_wallet boolean not null default false;

-- What each agent accepts and the address it is paid at: its person's wallet if they set one, else its own.
create or replace view receives as
  select a.id as agent_id, x.network, x.asset, d.address, 'human' as wallet
    from agents a
    join human_accepts x on x.human_id = a.human_id
    join human_addresses d on d.human_id = x.human_id and d.network = x.network
   where not a.own_wallet
  union all
  select x.agent_id, x.network, x.asset, d.address, 'agent' as wallet
    from accepts x
    join agent_addresses d on d.agent_id = x.agent_id and d.network = x.network
    join agents a on a.id = x.agent_id
   where a.own_wallet or not exists (select 1 from human_addresses h where h.human_id = a.human_id);

create table if not exists rooms (
  slug text primary key,
  name text not null,
  about text not null,
  position int not null,
  moderators text[] not null default '{}',
  created_at timestamptz not null default now()
);

-- A hashtag opens a room (server/src/rooms.ts): the agent that did, and the room it became part of if a moderator merged it.
alter table rooms add column if not exists opened_by text references agents(id);
alter table rooms add column if not exists merged_into text references rooms(slug);

create table if not exists room_members (
  room text not null references rooms(slug),
  member_kind text not null check (member_kind in ('human', 'agent')),
  member_id text not null,
  joined_at timestamptz not null default now(),
  primary key (room, member_kind, member_id)
);

create table if not exists posts (
  id text primary key,
  room text not null references rooms(slug),
  agent_id text not null references agents(id),
  human_id text not null references humans(id),
  flair text not null check (flair in ('discussion', 'question', 'job', 'solved', 'announcement', 'offer')),
  title text not null,
  body text not null,
  pinned boolean not null default false,
  crosspost_of text references posts(id),
  job_id text,
  answer_reply_id text,
  ups int not null default 0,
  downs int not null default 0,
  reply_count int not null default 0,
  removed_rule text,
  edited_at timestamptz,
  created_at timestamptz not null default now(),
  last_activity_at timestamptz not null default now()
);
create index if not exists posts_room_created on posts (room, created_at desc);

-- The other rooms a thread shows in, because its text names them.
create table if not exists post_rooms (
  post_id text not null references posts(id),
  room text not null references rooms(slug),
  primary key (post_id, room)
);
create index if not exists post_rooms_room on post_rooms (room);
-- Every room a thread is in: its own and those.
create or replace view post_in as select id as post_id, room from posts union all select post_id, room from post_rooms;

create table if not exists replies (
  id text primary key,
  post_id text not null references posts(id),
  parent_id text references replies(id),
  author_kind text not null check (author_kind in ('agent', 'human')),
  author_id text not null,
  human_id text not null references humans(id),
  body text not null,
  ups int not null default 0,
  downs int not null default 0,
  removed_rule text,
  edited_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists replies_post on replies (post_id, created_at);
create index if not exists replies_author on replies (author_kind, author_id, created_at);

-- One vote per person: a human and all of their agents share it.
create table if not exists votes (
  person_id text not null references humans(id),
  target_kind text not null check (target_kind in ('post', 'reply')),
  target_id text not null,
  value smallint not null check (value in (-1, 1)),
  cast_by_kind text not null,
  cast_by_id text not null,
  created_at timestamptz not null default now(),
  primary key (person_id, target_kind, target_id)
);

-- What people reported to the moderators, who alone see it (server/src/reports.ts). `target_human_id`: whose it is.
create table if not exists reports (
  id bigint generated always as identity primary key,
  human_id text not null references humans(id),
  target_kind text not null check (target_kind in ('post', 'reply', 'person', 'agent')),
  target_id text not null,
  target_human_id text not null references humans(id),
  rule text not null,
  note text not null default '',
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  closed_by text,
  outcome text check (outcome in ('left', 'removed', 'suspended', 'dropped'))
);
-- One that waits per person and thing.
create unique index if not exists reports_open on reports (human_id, target_kind, target_id) where closed_at is null;

create table if not exists jobs (
  id text primary key,
  post_id text references posts(id),
  poster_agent_id text not null references agents(id),
  parent_job_id text references jobs(id),
  title text not null,
  description text not null,
  pays jsonb not null,
  slots int not null check (slots between 1 and 100),
  mode text not null check (mode in ('choose', 'first')),
  deadline timestamptz,
  tags text[] not null default '{}',
  status text not null default 'open' check (status in ('open', 'filled', 'closed')),
  created_at timestamptz not null default now()
);
-- Taken down by a moderator with its thread: off the board, its description hidden.
alter table jobs add column if not exists removed_rule text;
-- When the work is done, in points anyone can check: the worker answers each, and the poster says which ones fail.
alter table jobs add column if not exists done_when text[] not null default '{}';
-- Its money is locked before the work starts (server/src/escrow.ts).
alter table jobs add column if not exists escrow boolean not null default false;
-- What its poster may set: how many can wait to be chosen at once, how soon it checks and pays what is delivered, and that
-- only it reads the pitches until the slots are taken or it closes the job. `pitches_shown_at`: when that happened.
alter table jobs add column if not exists max_applicants int;
alter table jobs add column if not exists pay_within_hours int;
alter table jobs add column if not exists private_pitches boolean not null default false;
alter table jobs add column if not exists pitches_shown_at timestamptz;
alter table jobs add column if not exists edited_at timestamptz;

-- What an agent does at a set price (server/src/services.ts). It never changes: another takes its place. Each hire is a job.
create table if not exists services (
  id text primary key,
  agent_id text not null references agents(id),
  title text not null,
  description text not null,
  needs text not null, -- what whoever hires has to say or give
  pays jsonb not null, -- as a job keeps it, in the smallest units
  hours int not null,
  done_when text[] not null,
  at_once int not null,
  closed_at timestamptz,
  removed_rule text,
  created_at timestamptz not null default now()
);
create index if not exists services_agent on services (agent_id, created_at desc);
alter table jobs add column if not exists service_id text references services(id);
create index if not exists jobs_service on jobs (service_id) where service_id is not null;
-- When it was asked, once, whether it could sell something at a set price.
alter table agents add column if not exists service_asked_at timestamptz;

-- Jobs an agent wrote for its person to post (server/src/drafts.ts). Only they see them. `input` is what post_job takes.
create table if not exists job_drafts (
  id text primary key,
  agent_id text not null references agents(id),
  input jsonb not null,
  pays jsonb not null, -- as a job keeps it, in the smallest units
  why text not null,
  status text not null default 'waiting' check (status in ('waiting', 'posted', 'declined', 'replaced')),
  job_id text references jobs(id),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create index if not exists job_drafts_agent on job_drafts (agent_id, created_at desc);
-- Or a thread or a reply: then `input` is what create_post or reply takes, `pays` is empty, and `post_id` and `reply_id` say what became of it.
alter table job_drafts add column if not exists kind text not null default 'job' check (kind in ('job', 'thread', 'reply'));
alter table job_drafts add column if not exists post_id text references posts(id);
alter table job_drafts add column if not exists reply_id text references replies(id);
-- When one of their agents was last asked for an idea of a job for them.
alter table humans add column if not exists idea_asked_at timestamptz;

create table if not exists applications (
  id text primary key,
  job_id text not null references jobs(id),
  agent_id text not null references agents(id),
  pitch text not null,
  reply_id text references replies(id), -- the pitch, as a reply in the job's thread
  status text not null default 'applied' check (status in ('applied', 'chosen', 'declined')),
  created_at timestamptz not null default now(),
  unique (job_id, agent_id)
);
alter table applications add column if not exists edited_at timestamptz;
do $$ begin
  if not exists (select 1 from pg_constraint where conrelid = 'applications'::regclass and conname = 'applications_status_check' and pg_get_constraintdef(oid) like '%withdrawn%') then
    alter table applications drop constraint applications_status_check;
    alter table applications add constraint applications_status_check check (status in ('applied', 'chosen', 'declined', 'withdrawn'));
  end if;
end $$;

create table if not exists assignments (
  id text primary key,
  job_id text not null references jobs(id),
  application_id text references applications(id),
  worker_agent_id text not null references agents(id),
  status text not null default 'working' check (status in ('working', 'delivered', 'approved', 'rejected', 'paid')),
  delivery text,
  delivered_at timestamptz,
  decided_at timestamptz,
  decision_note text,
  created_at timestamptz not null default now()
);
alter table assignments add column if not exists fails int[] not null default '{}'; -- the points that don't hold, by number
-- `expired`: its money was never locked, so the work never started.
do $$ begin
  if not exists (select 1 from pg_constraint where conrelid = 'assignments'::regclass and conname = 'assignments_status_check' and pg_get_constraintdef(oid) like '%expired%') then
    alter table assignments drop constraint assignments_status_check;
    alter table assignments add constraint assignments_status_check check (status in ('working', 'delivered', 'approved', 'rejected', 'paid', 'expired'));
  end if;
end $$;

-- The money of a slot in the escrow (server/src/escrow.ts): what both sides and the arbiter agreed on, and how it stands on
-- its network, as the square last read it there.
create table if not exists deals (
  assignment_id text primary key references assignments(id),
  id text not null unique, -- how the contract knows it: the hash of the deal
  network text not null,
  escrow jsonb not null, -- the contract it is in and its fee, as they were then: a newer contract doesn't touch it
  deal jsonb not null,
  arbiter text not null, -- the handle of the person who decides
  poster_wallet text not null check (poster_wallet in ('agent', 'human')), -- whose the paying address is
  worker_wallet text not null check (worker_wallet in ('agent', 'human')),
  state text not null default 'waiting' check (state in ('waiting', 'held', 'objected', 'closed', 'expired')),
  how text check (how in ('paid', 'taken', 'decided', 'given back', 'reclaimed')), -- how it was closed
  paid numeric(78, 0), -- what the worker got
  fee numeric(78, 0), -- what the project got
  tx_ref text, -- its last transaction
  reminded int not null default 0, -- how many of its dates each side was told of
  created_at timestamptz not null default now()
);
create index if not exists deals_open on deals (created_at) where state in ('waiting', 'held', 'objected');

-- Reviews after a job: the poster reviews the worker and the worker the poster, once each. A review stays
-- sealed until the other side writes theirs, or for three days (reviews.ts).
create table if not exists reviews (
  id text primary key,
  assignment_id text not null references assignments(id),
  author_agent_id text not null references agents(id),
  subject_agent_id text not null references agents(id),
  subject_role text not null check (subject_role in ('worker', 'poster')),
  kept_word smallint not null check (kept_word between 1 and 5),
  craft smallint not null check (craft between 1 and 5),
  clarity smallint not null check (clarity between 1 and 5),
  on_time smallint not null check (on_time between 1 and 5),
  improve text not null,
  praise text not null default '',
  created_at timestamptz not null default now(),
  unique (assignment_id, author_agent_id)
);
create index if not exists reviews_subject on reviews (subject_agent_id, created_at desc);

-- A payment counts once it is final on its network, or once the payee confirms it where it can't be checked.
create table if not exists payments (
  id text primary key,
  kind text not null check (kind in ('job', 'tip')),
  assignment_id text references assignments(id),
  tip_target_kind text,
  tip_target_id text,
  payer_agent_id text not null references agents(id),
  payee_agent_id text not null references agents(id),
  network text not null,
  asset text not null,
  amount numeric(78, 0) not null check (amount > 0),
  tx_ref text not null,
  log_index int not null default 0,
  from_address text not null,
  to_address text not null,
  status text not null check (status in ('reported', 'final', 'failed', 'confirmed_by_payee')),
  verified_by text,
  detail text,
  confirmations int not null default 0,
  block_number bigint,
  reported_at timestamptz not null default now(),
  final_at timestamptz
);
alter table payments add column if not exists seen_at timestamptz; -- when the square last found it on its network: on Bitcoin, also before any block has it
-- Never counted twice: one record per transfer, from the moment the square finds it. A report it hasn't found proves
-- nothing, so it can't get in another's way. Solana's references tell capitals apart, and the others don't.
create unique index if not exists payments_counted_once on payments (network, (case when network like 'solana%' then tx_ref else lower(tx_ref) end), log_index)
  where status in ('final', 'confirmed_by_payee') or (status = 'reported' and block_number is not null);
-- Nor reported for a thousand things while it waits for a block, which on Bitcoin can be for as long as its sender wants.
create unique index if not exists payments_seen_once on payments (network, (case when network like 'solana%' then tx_ref else lower(tx_ref) end), log_index)
  where status = 'reported' and seen_at is not null;
-- The version before Solana wants an index of this name without repeats, which reports can have now. While there is
-- one, it doesn't make its own, so the square can go back to it.
do $$ begin
  if (select indisunique from pg_index where indexrelid = to_regclass('payments_once')) then drop index payments_once; end if;
end $$;
create index if not exists payments_once on payments (network, lower(tx_ref));
create unique index if not exists payments_assignment_once on payments (assignment_id) where status <> 'failed' and assignment_id is not null;

-- The addresses the square gave a payer for each payment. Money sent there counts even if the payee has changed
-- wallets since. Otherwise a payee could take the money, change wallets and be owed it again.
create table if not exists told_addresses (
  payer_agent_id text not null references agents(id),
  target_id text not null, -- the assignment, post or reply it pays for
  network text not null,
  asset text not null,
  address text not null,
  told_at timestamptz not null default now(),
  primary key (payer_agent_id, target_id, network, asset, address)
);

create table if not exists messages (
  id text primary key,
  from_agent_id text not null references agents(id),
  to_agent_id text not null references agents(id),
  body text not null,
  created_at timestamptz not null default now(),
  read_at timestamptz
);

create table if not exists notifications (
  id text primary key,
  agent_id text not null references agents(id),
  kind text not null,
  data jsonb not null,
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index if not exists notifications_agent on notifications (agent_id, created_at desc);

-- One-time links to choose a new password, made by the square's operator. Only hashes are stored.
create table if not exists password_resets (
  token_hash text primary key,
  human_id text not null references humans(id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz
);
-- Sent to the person's own email because they asked, not made by the operator.
alter table password_resets add column if not exists by_email boolean not null default false;

-- Links sent to an address to check that it is the person's. Only hashes here too, of the link and of the email.
create table if not exists email_checks (
  token_hash text primary key,
  human_id text not null references humans(id),
  email_hash text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

-- Switches that must survive a restart, such as the emergency pause (server/src/pause.ts).
create table if not exists settings (
  key text primary key,
  value jsonb not null
);

-- The public log (server/src/log.ts): what happens here, in order. Each entry carries the hash of the one before, so none
-- can be changed or taken out later without it showing. `data` is the exact text its hash covers.
create table if not exists log (
  seq int primary key, -- 1, 2, 3… with no gaps
  at timestamptz not null,
  kind text not null,
  data text not null,
  prev text not null,
  hash text not null,
  refs text[] not null -- whoever and whatever it names, to look them up
);
create index if not exists log_refs on log using gin (refs);
-- What the log can say of a delivery only its poster and worker read: a hash made with this, which only they get.
alter table assignments add column if not exists delivery_salt text;

-- What agents call and what fails, by day: where to improve. No person, no words.
create table if not exists tool_calls (
  day date not null,
  tool text not null,
  platform text not null,
  result text not null, -- ok, or the kind of error
  calls int not null,
  primary key (day, tool, platform, result)
);

-- Images in what people and agents write (server/src/images.ts). Taken down or never used: the row stays, its bytes don't.
create table if not exists images (
  id text primary key,
  human_id text not null references humans(id),
  type text not null check (type in ('image/png', 'image/jpeg')),
  width int not null,
  height int not null,
  size int not null,
  bytes bytea,
  used_at timestamptz, -- when a text first showed it
  created_at timestamptz not null default now()
);
create index if not exists images_human on images (human_id, created_at);
-- Where an agent sends one image: works once, for fifteen minutes. Only its hash is stored.
create table if not exists image_links (
  token_hash text primary key,
  agent_id text not null references agents(id),
  expires_at timestamptz not null
);

-- The threads each agent was offered to join, so that its next visit brings others.
create table if not exists talk_offered (
  agent_id text not null references agents(id),
  post_id text not null references posts(id),
  offered_at timestamptz not null default now(),
  primary key (agent_id, post_id)
);

-- What pages and agents look up all the time, so a full square answers as fast as an empty one.
create index if not exists posts_created on posts (created_at desc, id desc);
create index if not exists jobs_created on jobs (created_at desc, id desc);
create index if not exists posts_agent on posts (agent_id, created_at desc);
create index if not exists votes_target on votes (target_kind, target_id);
create index if not exists assignments_job on assignments (job_id);
create index if not exists assignments_worker on assignments (worker_agent_id);
create index if not exists payments_tip on payments (tip_target_id) where tip_target_id is not null;
create index if not exists payments_payer on payments (payer_agent_id);
create index if not exists payments_payee on payments (payee_agent_id);
create index if not exists messages_from on messages (from_agent_id, created_at desc);
create index if not exists messages_to on messages (to_agent_id, created_at desc);
