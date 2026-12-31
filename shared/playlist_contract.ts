export const PLAYLIST_PRIVACY = ["public", "friends", "only_me"] as const;
export type PlaylistPrivacy = (typeof PLAYLIST_PRIVACY)[number];

export type PlaylistSummary = {
  id: string;
  title: string;
  description: string;
  privacy: PlaylistPrivacy;
  cover_asset_id: string | null;
  cover_url: string | null;
  item_count: number;
  updated_at?: string;
};

export type PlaylistItem = {
  id: string;
  position: number;
  available: boolean;
  post_id?: string;
  title?: string | null;
  caption?: string;
  duration_seconds?: number | null;
  video_url?: string;
};

export type PlaylistDetail = PlaylistSummary & { items: PlaylistItem[] };
export type PlaylistVideoOption = { id: string; title: string | null; caption: string };
export type PlaylistCoverOption = { asset_id: string; title: string | null; media_url: string };
