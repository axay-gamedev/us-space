-- us-space: private two-person relationship space
-- Apply with: supabase db push
begin;

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'Someone',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.rooms (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'Our space' check (char_length(name) between 1 and 80),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists public.room_members (
  room_id uuid not null references public.rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'member')),
  joined_at timestamptz not null default now(),
  primary key (room_id, user_id)
);

-- One active private room per account. Leave the room before creating/joining another.
create unique index if not exists room_members_one_room_per_user on public.room_members(user_id);

create table if not exists public.room_invites (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  code_hash text not null unique,
  created_by uuid not null references auth.users(id),
  expires_at timestamptz not null default (now() + interval '7 days'),
  used_by uuid references auth.users(id),
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  sender_id uuid not null references auth.users(id),
  kind text not null default 'text' check (kind in ('text', 'audio')),
  body text not null default '',
  media_path text,
  duration_seconds integer,
  created_at timestamptz not null default now(),
  constraint messages_payload_check check (
    (kind = 'text' and char_length(trim(body)) between 1 and 5000 and media_path is null)
    or
    (kind = 'audio' and media_path is not null and char_length(media_path) > 0 and body = '')
  ),
  constraint messages_audio_duration_check check (duration_seconds is null or duration_seconds between 1 and 3600)
);

create index if not exists messages_room_created_idx on public.messages(room_id, created_at desc);

create table if not exists public.message_reactions (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  message_id uuid not null references public.messages(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  emoji text not null default '♥' check (emoji in ('♥', '♡', '😂', '🥹', '✨')),
  created_at timestamptz not null default now(),
  unique (message_id, user_id)
);

create table if not exists public.calendar_events (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  title text not null check (char_length(trim(title)) between 1 and 120),
  description text not null default '',
  event_date date not null,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists calendar_events_room_date_idx on public.calendar_events(room_id, event_date);

create table if not exists public.journal_entries (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  author_id uuid not null references auth.users(id),
  entry_type text not null default 'note' check (entry_type in ('note', 'letter')),
  body text not null check (char_length(trim(body)) between 1 and 10000),
  unlock_at timestamptz,
  created_at timestamptz not null default now(),
  constraint letters_unlock_check check (entry_type = 'letter' or unlock_at is null)
);

create index if not exists journal_entries_room_created_idx on public.journal_entries(room_id, created_at desc);

create table if not exists public.memories (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  author_id uuid not null references auth.users(id),
  caption text not null default '',
  media_path text not null,
  created_at timestamptz not null default now()
);

create index if not exists memories_room_created_idx on public.memories(room_id, created_at desc);

-- Helpers are SECURITY DEFINER to avoid recursive RLS when checking room membership.
create or replace function public.is_room_member(p_room_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.room_members rm
    where rm.room_id = p_room_id and rm.user_id = auth.uid()
  );
$$;

create or replace function public.shares_room_with(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.room_members mine
    join public.room_members theirs on theirs.room_id = mine.room_id
    where mine.user_id = auth.uid() and theirs.user_id = p_user_id
  );
$$;

revoke all on function public.is_room_member(uuid) from public;
revoke all on function public.shares_room_with(uuid) from public;
grant execute on function public.is_room_member(uuid) to authenticated;
grant execute on function public.shares_room_with(uuid) to authenticated;

-- Serialize membership changes by locking the parent room before counting.
create or replace function public.enforce_two_room_members()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_count integer;
begin
  perform 1 from public.rooms where id = new.room_id for update;
  select count(*) into v_count from public.room_members where room_id = new.room_id;
  if v_count >= 2 then
    raise exception 'This private room already has two members.' using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists room_members_two_limit on public.room_members;
create trigger room_members_two_limit
before insert on public.room_members
for each row execute function public.enforce_two_room_members();

-- Create the owner's profile, room, membership and one-time invite atomically.
create or replace function public.create_private_room(
  p_room_name text,
  p_display_name text,
  p_invite_code text
)
returns uuid
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_room_id uuid;
begin
  if v_user is null then raise exception 'Sign in first.' using errcode = '28000'; end if;
  if p_invite_code is null or char_length(p_invite_code) < 16 then
    raise exception 'Invalid invite code.' using errcode = '22023';
  end if;
  if exists (select 1 from public.room_members where user_id = v_user) then
    raise exception 'Your account is already in a private room.' using errcode = '23505';
  end if;

  insert into public.profiles(id, display_name)
  values (v_user, coalesce(nullif(trim(p_display_name), ''), 'Someone'))
  on conflict (id) do update set display_name = excluded.display_name, updated_at = now();

  insert into public.rooms(name, created_by)
  values (coalesce(nullif(trim(p_room_name), ''), 'Our space'), v_user)
  returning id into v_room_id;

  insert into public.room_members(room_id, user_id, role)
  values (v_room_id, v_user, 'owner');

  insert into public.room_invites(room_id, code_hash, created_by, expires_at)
  values (v_room_id, encode(extensions.digest(lower(trim(p_invite_code)), 'sha256'), 'hex'), v_user, now() + interval '7 days');

  return v_room_id;
end;
$$;

-- Join by a one-use, seven-day invite. Room row lock prevents two simultaneous joins.
create or replace function public.join_private_room(
  p_invite_code text,
  p_display_name text
)
returns uuid
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_invite public.room_invites%rowtype;
  v_count integer;
begin
  if v_user is null then raise exception 'Sign in first.' using errcode = '28000'; end if;
  if p_invite_code is null or char_length(trim(p_invite_code)) < 16 then
    raise exception 'That invite code is not valid.' using errcode = '22023';
  end if;
  if exists (select 1 from public.room_members where user_id = v_user) then
    raise exception 'Your account is already in a private room.' using errcode = '23505';
  end if;

  select * into v_invite
  from public.room_invites
  where code_hash = encode(extensions.digest(lower(trim(p_invite_code)), 'sha256'), 'hex')
    and used_at is null
    and expires_at > now()
  for update;

  if not found then raise exception 'Invite code is invalid, expired, or already used.' using errcode = '22023'; end if;

  perform 1 from public.rooms where id = v_invite.room_id for update;
  select count(*) into v_count from public.room_members where room_id = v_invite.room_id;
  if v_count >= 2 then raise exception 'This room already has two members.' using errcode = '23514'; end if;

  insert into public.profiles(id, display_name)
  values (v_user, coalesce(nullif(trim(p_display_name), ''), 'Someone'))
  on conflict (id) do update set display_name = excluded.display_name, updated_at = now();

  insert into public.room_members(room_id, user_id, role)
  values (v_invite.room_id, v_user, 'member');

  update public.room_invites set used_by = v_user, used_at = now() where id = v_invite.id;
  return v_invite.room_id;
end;
$$;

-- Rotate an invite if the second person has not joined yet.
create or replace function public.create_room_invite(p_room_id uuid, p_invite_code text)
returns timestamptz
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_expiry timestamptz := now() + interval '7 days';
  v_count integer;
begin
  if auth.uid() is null or not public.is_room_member(p_room_id) then
    raise exception 'You are not a member of this room.' using errcode = '42501';
  end if;
  if p_invite_code is null or char_length(p_invite_code) < 16 then
    raise exception 'Invalid invite code.' using errcode = '22023';
  end if;
  perform 1 from public.rooms where id = p_room_id for update;
  select count(*) into v_count from public.room_members where room_id = p_room_id;
  if v_count >= 2 then raise exception 'This room already has two members.' using errcode = '23514'; end if;

  update public.room_invites set expires_at = now(), used_at = coalesce(used_at, now())
  where room_id = p_room_id and used_at is null;

  insert into public.room_invites(room_id, code_hash, created_by, expires_at)
  values (p_room_id, encode(extensions.digest(lower(trim(p_invite_code)), 'sha256'), 'hex'), auth.uid(), v_expiry);
  return v_expiry;
end;
$$;

create or replace function public.leave_private_room(p_room_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = '28000'; end if;
  delete from public.room_members where room_id = p_room_id and user_id = auth.uid();
  if not found then raise exception 'You are not a member of this room.' using errcode = '42501'; end if;
end;
$$;

revoke all on function public.create_private_room(text, text, text) from public;
revoke all on function public.join_private_room(text, text) from public;
revoke all on function public.create_room_invite(uuid, text) from public;
revoke all on function public.leave_private_room(uuid) from public;
grant execute on function public.create_private_room(text, text, text) to authenticated;
grant execute on function public.join_private_room(text, text) to authenticated;
grant execute on function public.create_room_invite(uuid, text) to authenticated;
grant execute on function public.leave_private_room(uuid) to authenticated;

-- Keep updated_at current when editable records change.
create or replace function public.set_updated_at()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin new.updated_at = now(); return new; end;
$$;
drop trigger if exists calendar_events_set_updated_at on public.calendar_events;
create trigger calendar_events_set_updated_at before update on public.calendar_events
for each row execute function public.set_updated_at();
drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at before update on public.profiles
for each row execute function public.set_updated_at();

-- Row Level Security.
alter table public.profiles enable row level security;
alter table public.rooms enable row level security;
alter table public.room_members enable row level security;
alter table public.room_invites enable row level security;
alter table public.messages enable row level security;
alter table public.message_reactions enable row level security;
alter table public.calendar_events enable row level security;
alter table public.journal_entries enable row level security;
alter table public.memories enable row level security;

drop policy if exists "profiles_read_self_and_roommate" on public.profiles;
create policy "profiles_read_self_and_roommate" on public.profiles for select to authenticated
using (id = auth.uid() or public.shares_room_with(id));
drop policy if exists "profiles_insert_self" on public.profiles;
create policy "profiles_insert_self" on public.profiles for insert to authenticated with check (id = auth.uid());
drop policy if exists "profiles_update_self" on public.profiles;
create policy "profiles_update_self" on public.profiles for update to authenticated
using (id = auth.uid()) with check (id = auth.uid());

drop policy if exists "rooms_read_members" on public.rooms;
create policy "rooms_read_members" on public.rooms for select to authenticated using (public.is_room_member(id));

drop policy if exists "room_members_read_room" on public.room_members;
create policy "room_members_read_room" on public.room_members for select to authenticated using (public.is_room_member(room_id));

drop policy if exists "messages_read_room" on public.messages;
create policy "messages_read_room" on public.messages for select to authenticated using (public.is_room_member(room_id));
drop policy if exists "messages_insert_as_self" on public.messages;
create policy "messages_insert_as_self" on public.messages for insert to authenticated
with check (
  sender_id = auth.uid() and public.is_room_member(room_id)
  and (kind = 'text' or (
    kind = 'audio'
    and split_part(media_path, '/', 1) = room_id::text
    and split_part(media_path, '/', 2) = auth.uid()::text
  ))
);
drop policy if exists "messages_delete_own" on public.messages;
create policy "messages_delete_own" on public.messages for delete to authenticated
using (sender_id = auth.uid() and public.is_room_member(room_id));

drop policy if exists "reactions_read_room" on public.message_reactions;
create policy "reactions_read_room" on public.message_reactions for select to authenticated using (public.is_room_member(room_id));
drop policy if exists "reactions_insert_self" on public.message_reactions;
create policy "reactions_insert_self" on public.message_reactions for insert to authenticated
with check (user_id = auth.uid() and public.is_room_member(room_id)
  and exists (select 1 from public.messages m where m.id = public.message_reactions.message_id and m.room_id = public.message_reactions.room_id));
drop policy if exists "reactions_delete_self" on public.message_reactions;
create policy "reactions_delete_self" on public.message_reactions for delete to authenticated using (user_id = auth.uid());

drop policy if exists "events_read_room" on public.calendar_events;
create policy "events_read_room" on public.calendar_events for select to authenticated using (public.is_room_member(room_id));
drop policy if exists "events_insert_room" on public.calendar_events;
create policy "events_insert_room" on public.calendar_events for insert to authenticated
with check (created_by = auth.uid() and public.is_room_member(room_id));
drop policy if exists "events_update_own" on public.calendar_events;
create policy "events_update_own" on public.calendar_events for update to authenticated
using (created_by = auth.uid() and public.is_room_member(room_id))
with check (created_by = auth.uid() and public.is_room_member(room_id));
drop policy if exists "events_delete_own" on public.calendar_events;
create policy "events_delete_own" on public.calendar_events for delete to authenticated
using (created_by = auth.uid() and public.is_room_member(room_id));

drop policy if exists "journal_read_room_and_unlocked_letters" on public.journal_entries;
create policy "journal_read_room_and_unlocked_letters" on public.journal_entries for select to authenticated
using (
  public.is_room_member(room_id)
  and (entry_type = 'note' or unlock_at is null or unlock_at <= now() or author_id = auth.uid())
);
drop policy if exists "journal_insert_self" on public.journal_entries;
create policy "journal_insert_self" on public.journal_entries for insert to authenticated
with check (author_id = auth.uid() and public.is_room_member(room_id));
drop policy if exists "journal_update_own" on public.journal_entries;
create policy "journal_update_own" on public.journal_entries for update to authenticated
using (author_id = auth.uid() and public.is_room_member(room_id))
with check (author_id = auth.uid() and public.is_room_member(room_id));
drop policy if exists "journal_delete_own" on public.journal_entries;
create policy "journal_delete_own" on public.journal_entries for delete to authenticated
using (author_id = auth.uid() and public.is_room_member(room_id));

drop policy if exists "memories_read_room" on public.memories;
create policy "memories_read_room" on public.memories for select to authenticated using (public.is_room_member(room_id));
drop policy if exists "memories_insert_self" on public.memories;
create policy "memories_insert_self" on public.memories for insert to authenticated
with check (
  author_id = auth.uid() and public.is_room_member(room_id)
  and split_part(media_path, '/', 1) = room_id::text
  and split_part(media_path, '/', 2) = auth.uid()::text
);
drop policy if exists "memories_delete_own" on public.memories;
create policy "memories_delete_own" on public.memories for delete to authenticated
using (author_id = auth.uid() and public.is_room_member(room_id));

grant select, insert, update on public.profiles to authenticated;
grant select on public.rooms, public.room_members to authenticated;
grant select, insert, delete on public.messages to authenticated;
grant select, insert, delete on public.message_reactions to authenticated;
grant select, insert, update, delete on public.calendar_events to authenticated;
grant select, insert, update, delete on public.journal_entries to authenticated;
grant select, insert, delete on public.memories to authenticated;

-- Private object storage. Object paths are: <room_uuid>/<user_uuid>/<filename>.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('room-media', 'room-media', false, 26214400,
  array['image/jpeg','image/png','image/webp','image/gif','audio/webm','audio/ogg','audio/mp4','audio/mpeg','audio/wav','audio/x-m4a'])
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "room_media_read_members" on storage.objects;
create policy "room_media_read_members" on storage.objects for select to authenticated
using (bucket_id = 'room-media' and public.is_room_member(((storage.foldername(name))[1])::uuid));
drop policy if exists "room_media_upload_own_folder" on storage.objects;
create policy "room_media_upload_own_folder" on storage.objects for insert to authenticated
with check (
  bucket_id = 'room-media'
  and public.is_room_member(((storage.foldername(name))[1])::uuid)
  and (storage.foldername(name))[2] = auth.uid()::text
);
drop policy if exists "room_media_delete_own_folder" on storage.objects;
create policy "room_media_delete_own_folder" on storage.objects for delete to authenticated
using (
  bucket_id = 'room-media'
  and public.is_room_member(((storage.foldername(name))[1])::uuid)
  and (storage.foldername(name))[2] = auth.uid()::text
);

alter table public.messages replica identity full;
alter table public.message_reactions replica identity full;
alter table public.calendar_events replica identity full;
alter table public.journal_entries replica identity full;
alter table public.memories replica identity full;
alter table public.room_members replica identity full;

-- Realtime topics are private and only current room members may subscribe/publish presence.
-- Supabase already enables RLS on realtime.messages; only add policies here.
drop policy if exists "room_members_select_private_realtime_topic" on realtime.messages;
create policy "room_members_select_private_realtime_topic" on realtime.messages
for select to authenticated
using (
  realtime.topic() like 'private-room:%'
  and public.is_room_member(split_part(realtime.topic(), ':', 2)::uuid)
);
drop policy if exists "room_members_insert_private_realtime_topic" on realtime.messages;
create policy "room_members_insert_private_realtime_topic" on realtime.messages
for insert to authenticated
with check (
  realtime.topic() like 'private-room:%'
  and public.is_room_member(split_part(realtime.topic(), ':', 2)::uuid)
);

-- Enable Realtime publication for shared data (safe to rerun).
do $$
declare t text;
begin
  foreach t in array array['messages','message_reactions','calendar_events','journal_entries','memories','room_members'] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

commit;
