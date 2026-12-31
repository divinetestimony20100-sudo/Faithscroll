-- FaithScroll Phase B migration 0005: server-owned content and private media metadata.
-- This file is a local working-copy artifact only. It has NOT been applied or database-tested.
-- Clients receive no table grants or RLS policies. The Edge API uses service_role only
-- after authenticating a user and enforcing account, audience, moderation and legal-hold rules.

create type public.content_format as enum ('video', 'image', 'carousel', 'audio');
create type public.content_audience as enum ('public', 'friends', 'only_me');
create type public.content_status as enum ('draft', 'uploading', 'processing', 'pending_review', 'published', 'failed', 'removed');
create type public.content_moderation_status as enum ('pending', 'approved', 'rejected');
create type public.content_media_kind as enum ('image', 'video', 'audio');
create type public.content_media_role as enum ('primary', 'image', 'artwork', 'poster');
create type public.content_media_status as enum ('upload_pending', 'uploaded', 'processing', 'ready', 'failed', 'removed');

create table public.content_posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.profiles(id) on delete cascade,
  format public.content_format not null,
  title text check (title is null or char_length(title) between 1 and 160),
  caption text not null default '' check (char_length(caption) <= 5000),
  alt_text text check (alt_text is null or char_length(alt_text) between 1 and 500),
  audience public.content_audience not null default 'public',
  status public.content_status not null default 'draft',
  moderation_status public.content_moderation_status not null default 'pending',
  comments_enabled boolean not null default true,
  downloads_enabled boolean not null default false,
  duet_enabled boolean not null default false,
  stitch_enabled boolean not null default false,
  is_official boolean not null default false,
  idempotency_key uuid not null,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (author_id, idempotency_key),
  unique (id, author_id),
  check (format <> 'audio' or title is not null),
  check (format not in ('image', 'carousel') or alt_text is not null),
  check (status <> 'published' or (published_at is not null and moderation_status = 'approved'))
);

create table public.post_media_assets (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null,
  owner_id uuid not null,
  media_kind public.content_media_kind not null,
  role public.content_media_role not null,
  display_order smallint not null check (display_order between 0 and 10),
  bucket_id text not null default 'media' check (bucket_id = 'media'),
  storage_path text not null unique check (storage_path like 'staging/%'),
  expected_mime_type text not null,
  expected_size_bytes bigint not null check (expected_size_bytes between 1 and 52428800),
  actual_mime_type text,
  actual_size_bytes bigint check (actual_size_bytes is null or actual_size_bytes between 1 and 52428800),
  signature_verified boolean not null default false,
  width integer check (width is null or width between 1 and 16384),
  height integer check (height is null or height between 1 and 16384),
  duration_seconds numeric(12,3) check (duration_seconds is null or duration_seconds > 0),
  status public.content_media_status not null default 'upload_pending',
  upload_expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (post_id, owner_id) references public.content_posts(id, author_id) on delete cascade,
  unique (post_id, display_order),
  check (role not in ('artwork', 'poster') or media_kind = 'image'),
  check (status <> 'ready' or signature_verified)
);

create index content_posts_feed_page_idx
  on public.content_posts (published_at desc, id desc)
  where status = 'published' and audience = 'public' and moderation_status = 'approved';
create index content_posts_author_status_idx on public.content_posts (author_id, status, updated_at desc);
create index content_media_owner_status_idx on public.post_media_assets (owner_id, status, created_at desc);
create index content_media_post_order_idx on public.post_media_assets (post_id, display_order);

create trigger content_posts_touch before update on public.content_posts
  for each row execute function private.touch_updated_at();
create trigger post_media_assets_touch before update on public.post_media_assets
  for each row execute function private.touch_updated_at();

alter table public.content_posts enable row level security;
alter table public.post_media_assets enable row level security;
revoke all on public.content_posts, public.post_media_assets from public, anon, authenticated;
grant select, insert, update, delete on public.content_posts, public.post_media_assets to service_role;

comment on table public.content_posts is 'Server-owned FaithScroll multimedia posts. No client RLS policies until isolated authorization tests pass.';
comment on table public.post_media_assets is 'Private media metadata. Object bytes remain in the private Supabase media bucket.';
