-- Persisted `search_doc` for the `albums` and `artists` groups of `GET /search`.
--
-- `tracks` has had a stored, accent-folded `tsvector` (GIN) since 0001, but the
-- album and artist groups built their `tsvector` in the query
-- (`to_tsvector('simple', unaccent(...))` over joined columns). A computed
-- vector is never indexable, and the `OR` with the trigram predicates could not
-- use a bitmap scan either, so both groups sequential-scanned their tables on
-- every query while the trigram indexes from 0006_search_tuning.sql sat unused
-- for them. This gives both tables the tracks shape: a stored vector with a
-- GIN index, maintained by triggers so every writer (import, tag edit, direct
-- cataloguing) stays correct without touching its insert path. The vectors are
-- derived data, recomputing them is idempotent and loses nothing.

ALTER TABLE albums ADD COLUMN IF NOT EXISTS search_doc tsvector;
ALTER TABLE artists ADD COLUMN IF NOT EXISTS search_doc tsvector;

CREATE INDEX IF NOT EXISTS albums_search_idx ON albums USING gin (search_doc);
CREATE INDEX IF NOT EXISTS artists_search_idx ON artists USING gin (search_doc);

UPDATE artists
SET search_doc = to_tsvector('simple', unaccent(coalesce(name, '')));

UPDATE albums al
SET search_doc = to_tsvector(
  'simple',
  unaccent(coalesce(al.title, '') || ' ' || coalesce(aa.name, ''))
)
FROM artists aa
WHERE aa.id = al.album_artist_id;

CREATE OR REPLACE FUNCTION refresh_artist_search_doc() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.search_doc := to_tsvector('simple', unaccent(coalesce(NEW.name, '')));
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION refresh_album_search_doc() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  artist_name text;
BEGIN
  SELECT name INTO artist_name FROM artists WHERE id = NEW.album_artist_id;
  NEW.search_doc := to_tsvector(
    'simple',
    unaccent(coalesce(NEW.title, '') || ' ' || coalesce(artist_name, ''))
  );
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION refresh_albums_search_doc_for_artist() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE albums
  SET search_doc = to_tsvector(
    'simple',
    unaccent(coalesce(title, '') || ' ' || coalesce(NEW.name, ''))
  )
  WHERE album_artist_id = NEW.id;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS artists_search_doc_refresh ON artists;
CREATE TRIGGER artists_search_doc_refresh
  BEFORE INSERT OR UPDATE OF name ON artists
  FOR EACH ROW EXECUTE FUNCTION refresh_artist_search_doc();

DROP TRIGGER IF EXISTS albums_search_doc_refresh ON albums;
CREATE TRIGGER albums_search_doc_refresh
  BEFORE INSERT OR UPDATE OF title, album_artist_id ON albums
  FOR EACH ROW EXECUTE FUNCTION refresh_album_search_doc();

DROP TRIGGER IF EXISTS artists_albums_search_doc_refresh ON artists;
CREATE TRIGGER artists_albums_search_doc_refresh
  AFTER UPDATE OF name ON artists
  FOR EACH ROW WHEN (OLD.name IS DISTINCT FROM NEW.name)
  EXECUTE FUNCTION refresh_albums_search_doc_for_artist();
