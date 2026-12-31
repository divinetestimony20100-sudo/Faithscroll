#!/usr/bin/env python3
"""Generate synthetic, non-personal Story media samples for local testing only."""
from __future__ import annotations

import hashlib
import json
import math
import shutil
import struct
import subprocess
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FIXTURE_DIR = ROOT / "backend" / "supabase" / "tests" / "fixtures" / "story-media"
SAMPLE_RATE = 44_100
DURATION_SECONDS = 2


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def make_tone(path: Path) -> None:
    frames = bytearray()
    amplitude = 5000
    for sample in range(SAMPLE_RATE * DURATION_SECONDS):
        value = int(amplitude * math.sin(2 * math.pi * 440 * sample / SAMPLE_RATE))
        frames.extend(struct.pack("<h", value))
    with wave.open(str(path), "wb") as output:
        output.setnchannels(1)
        output.setsampwidth(2)
        output.setframerate(SAMPLE_RATE)
        output.writeframes(frames)


def make_video(path: Path) -> None:
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise SystemExit("ffmpeg is required to generate the synthetic MP4 fixture.")
    command = [
        ffmpeg,
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "testsrc2=size=360x640:rate=24:duration=2",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=660:sample_rate=44100:duration=2",
        "-shortest",
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-crf",
        "32",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        "48k",
        "-movflags",
        "+faststart",
        "-map_metadata",
        "-1",
        "-y",
        str(path),
    ]
    subprocess.run(command, check=True)


def main() -> None:
    FIXTURE_DIR.mkdir(parents=True, exist_ok=True)
    audio = FIXTURE_DIR / "synthetic-tone-440hz.wav"
    video = FIXTURE_DIR / "synthetic-test-pattern.mp4"
    make_tone(audio)
    make_video(video)

    manifest = {
        "purpose": "Synthetic Story media fixtures for local-only testing. No real people, recordings, or user data.",
        "duration_seconds": DURATION_SECONDS,
        "files": [
            {
                "file": audio.name,
                "mime_type": "audio/wav",
                "description": "Mono 44.1 kHz, 16-bit, 440 Hz sine wave.",
                "bytes": audio.stat().st_size,
                "sha256": sha256(audio),
            },
            {
                "file": video.name,
                "mime_type": "video/mp4",
                "description": "Synthetic test-pattern video with an embedded 660 Hz sine tone.",
                "bytes": video.stat().st_size,
                "sha256": sha256(video),
            },
        ],
        "synthetic_identities": [
            {"label": "story-owner-a", "email": "story-owner-a@example.invalid"},
            {"label": "story-viewer-b", "email": "story-viewer-b@example.invalid"},
            {"label": "story-reviewer-c", "email": "story-reviewer-c@example.invalid"},
        ],
        "legal_controls": {
            "legal_status": "hold",
            "official_story_publication": "disabled",
            "seeded_accounts": False,
        },
    }
    (FIXTURE_DIR / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote synthetic fixtures to {FIXTURE_DIR.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
