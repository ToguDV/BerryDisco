-- Curated genre vocabulary (ADR-0006). Unknown genres are kept as-is by the
-- importer with a slug derived from the tag; this table only collapses the
-- spelling variants that would otherwise split a library.

INSERT INTO genres (id, slug, name) VALUES
  ('0194d3f2-0000-7000-8000-000000000001', 'ambient',        'Ambient'),
  ('0194d3f2-0000-7000-8000-000000000002', 'alternative',    'Alternative'),
  ('0194d3f2-0000-7000-8000-000000000003', 'blues',          'Blues'),
  ('0194d3f2-0000-7000-8000-000000000004', 'classical',      'Classical'),
  ('0194d3f2-0000-7000-8000-000000000005', 'country',        'Country'),
  ('0194d3f2-0000-7000-8000-000000000006', 'dance',          'Dance'),
  ('0194d3f2-0000-7000-8000-000000000007', 'disco',          'Disco'),
  ('0194d3f2-0000-7000-8000-000000000008', 'drum-and-bass',  'Drum & Bass'),
  ('0194d3f2-0000-7000-8000-000000000009', 'dubstep',        'Dubstep'),
  ('0194d3f2-0000-7000-8000-000000000010', 'electronic',     'Electronic'),
  ('0194d3f2-0000-7000-8000-000000000011', 'experimental',   'Experimental'),
  ('0194d3f2-0000-7000-8000-000000000012', 'folk',           'Folk'),
  ('0194d3f2-0000-7000-8000-000000000013', 'funk',           'Funk'),
  ('0194d3f2-0000-7000-8000-000000000014', 'gospel',         'Gospel'),
  ('0194d3f2-0000-7000-8000-000000000015', 'grunge',         'Grunge'),
  ('0194d3f2-0000-7000-8000-000000000016', 'hardcore',       'Hardcore'),
  ('0194d3f2-0000-7000-8000-000000000017', 'heavy-metal',    'Heavy Metal'),
  ('0194d3f2-0000-7000-8000-000000000018', 'hip-hop',        'Hip-Hop'),
  ('0194d3f2-0000-7000-8000-000000000019', 'house',          'House'),
  ('0194d3f2-0000-7000-8000-000000000020', 'indie',          'Indie'),
  ('0194d3f2-0000-7000-8000-000000000021', 'jazz',           'Jazz'),
  ('0194d3f2-0000-7000-8000-000000000022', 'latin',          'Latin'),
  ('0194d3f2-0000-7000-8000-000000000023', 'metal',          'Metal'),
  ('0194d3f2-0000-7000-8000-000000000024', 'new-wave',       'New Wave'),
  ('0194d3f2-0000-7000-8000-000000000025', 'opera',          'Opera'),
  ('0194d3f2-0000-7000-8000-000000000026', 'pop',            'Pop'),
  ('0194d3f2-0000-7000-8000-000000000027', 'punk',           'Punk'),
  ('0194d3f2-0000-7000-8000-000000000028', 'r-and-b',        'R&B'),
  ('0194d3f2-0000-7000-8000-000000000029', 'reggae',         'Reggae'),
  ('0194d3f2-0000-7000-8000-000000000030', 'rock',           'Rock'),
  ('0194d3f2-0000-7000-8000-000000000031', 'soul',           'Soul'),
  ('0194d3f2-0000-7000-8000-000000000032', 'soundtrack',     'Soundtrack'),
  ('0194d3f2-0000-7000-8000-000000000033', 'techno',         'Techno'),
  ('0194d3f2-0000-7000-8000-000000000034', 'trance',         'Trance'),
  ('0194d3f2-0000-7000-8000-000000000035', 'trip-hop',       'Trip-Hop'),
  ('0194d3f2-0000-7000-8000-000000000036', 'world',          'World')
ON CONFLICT DO NOTHING;

INSERT INTO genre_aliases (alias_key, genre_id) VALUES
  ('drum & bass',       '0194d3f2-0000-7000-8000-000000000008'),
  ('drum and bass',     '0194d3f2-0000-7000-8000-000000000008'),
  ('drum n bass',       '0194d3f2-0000-7000-8000-000000000008'),
  ('dnb',               '0194d3f2-0000-7000-8000-000000000008'),
  ('drumandbass',       '0194d3f2-0000-7000-8000-000000000008'),
  ('hip hop',           '0194d3f2-0000-7000-8000-000000000018'),
  ('hiphop',            '0194d3f2-0000-7000-8000-000000000018'),
  ('hip-hop',           '0194d3f2-0000-7000-8000-000000000018'),
  ('r&b',               '0194d3f2-0000-7000-8000-000000000028'),
  ('rnb',               '0194d3f2-0000-7000-8000-000000000028'),
  ('r and b',           '0194d3f2-0000-7000-8000-000000000028'),
  ('rhythm and blues',  '0194d3f2-0000-7000-8000-000000000028'),
  ('electronica',       '0194d3f2-0000-7000-8000-000000000010'),
  ('idm',               '0194d3f2-0000-7000-8000-000000000010'),
  ('heavy metal',       '0194d3f2-0000-7000-8000-000000000017'),
  ('heavy-metal',       '0194d3f2-0000-7000-8000-000000000017'),
  ('trip hop',          '0194d3f2-0000-7000-8000-000000000035'),
  ('triphop',           '0194d3f2-0000-7000-8000-000000000035'),
  ('new wave',          '0194d3f2-0000-7000-8000-000000000024'),
  ('new-wave',          '0194d3f2-0000-7000-8000-000000000024'),
  ('alt',               '0194d3f2-0000-7000-8000-000000000002'),
  ('alternative rock',  '0194d3f2-0000-7000-8000-000000000002'),
  ('indie rock',        '0194d3f2-0000-7000-8000-000000000020'),
  ('soundtracks',       '0194d3f2-0000-7000-8000-000000000032'),
  ('film score',        '0194d3f2-0000-7000-8000-000000000032'),
  ('world music',       '0194d3f2-0000-7000-8000-000000000036')
ON CONFLICT DO NOTHING;

-- Built-in smart collections. Their rules use the same closed vocabulary as
-- user-created smart playlists; `metadataConfidence` was added to that
-- vocabulary in M1 so "Needs review" is explainable like every other bucket.
INSERT INTO collections (id, slug, name, description, is_smart, is_built_in, rules) VALUES
  ('0194d3f2-1000-7000-8000-000000000001', 'recently-added', 'Recently added',
   'Everything added in the last 30 days.', true, true,
   '{"all":[{"field":"addedAt","op":"withinDays","value":30}]}'::jsonb),
  ('0194d3f2-1000-7000-8000-000000000002', 'needs-review', 'Needs review',
   'Tracks whose title, artist or album came from filename heuristics.', true, true,
   '{"all":[{"field":"metadataConfidence","op":"eq","value":"low"}]}'::jsonb),
  ('0194d3f2-1000-7000-8000-000000000003', 'never-played', 'Never played',
   'Tracks with no play event yet.', true, true,
   '{"all":[{"field":"playCount","op":"eq","value":0}]}'::jsonb),
  ('0194d3f2-1000-7000-8000-000000000004', 'lossless', 'Lossless',
   'FLAC, WAV and AIFF originals.', true, true,
   '{"all":[{"field":"bitrateMode","op":"eq","value":"lossless"}]}'::jsonb)
ON CONFLICT DO NOTHING;
