# Synthetic Story media fixtures

This directory is reserved for locally generated, non-personal Story media. `manifest.json` records the test tone, generated test-pattern video, hashes, and synthetic identity labels. The generator requires `ffmpeg` with the `libx264` encoder.

Regenerate the fixtures through the repository's outbound-blocking wrapper:

```bash
./scripts/local-supabase.sh run python3 scripts/generate-story-media-fixtures.py
```

The `@example.invalid` addresses are labels only. The manifest does not create Auth users or seed application tables. Keep the Stories feature flag off by default, leave the legal status at `hold`, and do not publish official content. The media samples are not evidence of Story browser or Expo playback behavior.
