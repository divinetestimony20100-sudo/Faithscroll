-- Candidate-only comments and reactions stage. Local isolated validation only; never apply to shared Supabase without separate review.
-- The existing comments feature flag is intentionally left false. Legal status is not modified.

create table public.post_comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.content_posts(id) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete cascade,
  parent_id uuid references public.post_comments(id) on delete set null,
  body text not null check (char_length(body) <= 500),
  status text not null default 'pending_review' check (status in ('pending_review','approved','rejected','removed')),
  idempotency_key uuid not null,
  is_pinned boolean not null default false,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  deleted_at timestamptz,
  unique (author_id, post_id, idempotency_key),
  unique (id, post_id),
  foreign key (parent_id, post_id) references public.post_comments(id, post_id) on delete cascade,
  check (parent_id is null or parent_id <> id),
  check (not is_pinned or (parent_id is null and status = 'approved' and deleted_at is null))
);
create index post_comments_visible_page_idx on public.post_comments(post_id, created_at desc, id desc)
  where status = 'approved' and deleted_at is null;
create index post_comments_review_queue_idx on public.post_comments(created_at, id)
  where status = 'pending_review' and deleted_at is null;
create unique index post_comments_one_pin_per_post_idx on public.post_comments(post_id)
  where is_pinned and deleted_at is null;

create table public.post_reactions (
  post_id uuid not null references public.content_posts(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('like','amen')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (post_id, user_id)
);
create index post_reactions_count_idx on public.post_reactions(post_id, kind);
create trigger post_reactions_touch before update on public.post_reactions
  for each row execute function private.touch_updated_at();

-- Compact append-only moderation history. Never stores comment text or request payloads.
create table public.comment_audit_events (
  id bigint generated always as identity primary key,
  comment_id uuid not null,
  post_id uuid not null,
  actor_id uuid not null references public.profiles(id),
  action text not null check (action in ('approve','reject','remove','pin','unpin')),
  request_id uuid not null,
  created_at timestamptz not null default now()
);
create index comment_audit_events_target_idx on public.comment_audit_events(comment_id, created_at);
create or replace function private.reject_comment_audit_mutation()
returns trigger language plpgsql set search_path = pg_catalog
as $$ begin raise exception 'comment_audit_append_only'; end $$;
create trigger comment_audit_no_update before update or delete on public.comment_audit_events
  for each row execute function private.reject_comment_audit_mutation();
create trigger comment_audit_no_truncate before truncate on public.comment_audit_events
  for each statement execute function private.reject_comment_audit_mutation();

alter table public.post_comments enable row level security;
alter table public.post_reactions enable row level security;
alter table public.comment_audit_events enable row level security;
revoke all on public.post_comments, public.post_reactions, public.comment_audit_events from public, anon, authenticated;
revoke all on public.post_comments, public.post_reactions, public.comment_audit_events from service_role;
grant select, insert, update, delete on public.post_comments, public.post_reactions to service_role;
grant select, insert on public.comment_audit_events to service_role;
grant usage, select on sequence public.comment_audit_events_id_seq to service_role;
revoke all on function private.reject_comment_audit_mutation() from public, anon, authenticated, service_role;

comment on table public.post_comments is 'Server-owned synthetic-account comments; approved rows alone are visible; deleted rows are tombstones.';
comment on table public.post_reactions is 'Server-owned one-like-or-amen reaction per synthetic test account and post.';
comment on table public.comment_audit_events is 'Append-only minimal moderation events; comment body text is intentionally excluded.';
