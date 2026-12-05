import 'entities.dart';

/// Album track order: disc, then track number, then title.
///
/// `GET /albums/{id}` does not embed tracks and the v1 sort vocabulary has no
/// disc/track field, so the contract tells the client to order them itself
/// (`docs/api/openapi.yaml`, `GET /albums/{albumId}`). Unknown numbers (`0` sort
/// after known ones) never move a track to the front of an album.
List<Track> orderAlbumTracks(Iterable<Track> tracks) {
  final ordered = List<Track>.of(tracks);
  ordered.sort((a, b) {
    final disc = _rank(a.discNo).compareTo(_rank(b.discNo));
    if (disc != 0) return disc;
    final track = _rank(a.trackNo).compareTo(_rank(b.trackNo));
    if (track != 0) return track;
    final title = a.title.toLowerCase().compareTo(b.title.toLowerCase());
    if (title != 0) return title;
    return a.id.compareTo(b.id);
  });
  return List<Track>.unmodifiable(ordered);
}

int _rank(int number) => number <= 0 ? 1 << 20 : number;
