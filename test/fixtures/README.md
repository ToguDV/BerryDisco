# Audio fixtures

Synthetic tones, generated with ffmpeg for the test suite. No copyrighted music.

| File | Purpose |
| --- | --- |
| `01-test-track.flac` | FLAC, complete tags, embedded PNG cover. |
| `02-mp3-track.mp3` | MP3, complete tags, no cover. |
| `03-alac.m4a` | ALAC in MP4; must be rejected at import with `unsupported_codec`. |
| `04-untagged.mp3` | MP3 with no tags; exercises filename fallback and `metadataConfidence: low`. |
| `05-second-track.flac` | Second FLAC with distinct bytes and tags. |
| `06-aac-faststart.m4a` | AAC in MP4 with `moov` before `mdat` (`-movflags +faststart`); forces the tag writer to shift chunk offsets. |

Regenerate with:

```bash
ffmpeg -f lavfi -i "sine=frequency=440:duration=2" -f lavfi -i "color=c=blue:s=600x600:d=1" \
  -map 0:a -map 1:v -c:a flac -c:v png -disposition:v attached_pic \
  -metadata title="Test Track" -metadata artist="Test Artist" -metadata album="Test Album" \
  -metadata date=2020 -metadata genre="Techno" -metadata track=1 01-test-track.flac

ffmpeg -f lavfi -i "sine=frequency=660:duration=2" -c:a aac -b:a 32k -movflags +faststart \
  -metadata title="AAC Faststart" -metadata artist="Test Artist" -metadata album="Test Album" \
  -metadata date=2021 -metadata track=3 06-aac-faststart.m4a
```
