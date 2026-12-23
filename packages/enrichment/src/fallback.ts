import type { AlbumEnrichment } from '@berrydisco/contracts';
import {
  deezerAlbumCoverUrl,
  deezerArtistImageUrl,
  fetchDeezerAlbumDetail,
  lookupDeezerAlbum,
  lookupDeezerArtist,
  lookupDeezerTrack,
  mapDeezerAlbumEnrichment,
  mapDeezerArtistEnrichment,
  mapDeezerTrackEnrichment,
} from './deezer.js';
import type { ArtistImageDownload } from './image.js';
import {
  DEEZER_IMAGE_HOSTS,
  ENRICHMENT_MAX_LINKS,
  EnrichmentNotFoundError,
  EnrichmentUnavailableError,
  WIKIMEDIA_IMAGE_HOSTS,
  createMusicBrainzEnricher,
  createSafeEnrichmentHttpClient,
  downloadEnrichmentImage,
  fetchWikipediaSummary,
  musicBrainzUserAgent,
  resolveWikipediaArticleByName,
  type AlbumLookupResult,
  type ArtistLookupResult,
  type Enricher,
  type EnrichmentWarning,
  type EnrichmentWarningStage,
  type MusicBrainzEnricherOptions,
  type SafeEnrichmentHttpClient,
} from './musicbrainz.js';

/**
 * Fallback enrichment chain (ADR-0029): MusicBrainz is primary; Deezer supplies facts, artist
 * photos, album covers and popularity when MusicBrainz has no match or is unavailable, and
 * augments a successful MusicBrainz row best-effort. Wikipedia/Wikidata (English, then Spanish)
 * supplies the biography. Every request goes through the same guarded client and rate limiter.
 */

export type FallbackEnricherOptions = MusicBrainzEnricherOptions;

function isProviderError(
  error: unknown,
): error is EnrichmentNotFoundError | EnrichmentUnavailableError {
  return error instanceof EnrichmentNotFoundError || error instanceof EnrichmentUnavailableError;
}

function reasonOf(error: unknown): string {
  return error instanceof EnrichmentUnavailableError ? error.reason : 'unexpected_error';
}

function combineLookupErrors(mbError: unknown, deezerError: unknown): Error {
  if (mbError instanceof EnrichmentUnavailableError) return mbError;
  if (deezerError instanceof EnrichmentUnavailableError) return deezerError;
  return new EnrichmentNotFoundError();
}

function mergeLinks(
  base: ReadonlyArray<{ type: string; url: string }>,
  extra: ReadonlyArray<{ type: string; url: string }>,
): Array<{ type: string; url: string }> {
  const merged = [...base];
  for (const link of extra) {
    if (merged.length >= ENRICHMENT_MAX_LINKS) break;
    if (merged.some((entry) => entry.type === link.type && entry.url === link.url)) continue;
    merged.push({ type: link.type, url: link.url });
  }
  return merged;
}

interface ChosenImage {
  download: ArtistImageDownload | null;
  source: 'deezer' | 'wikimedia' | null;
}

export function createFallbackEnricher(options: FallbackEnricherOptions): Enricher {
  const client: SafeEnrichmentHttpClient =
    options.client ??
    createSafeEnrichmentHttpClient({
      dnsLookup: options.dnsLookup,
      transport: options.transport,
      rateLimiter: options.rateLimiter,
      timeoutMs: options.timeoutMs,
      maxBytes: options.maxBytes,
      maxRedirects: options.maxRedirects,
      sleep: options.sleep,
      headers: { 'User-Agent': musicBrainzUserAgent(options.contact) },
    });
  const mb = createMusicBrainzEnricher({
    ...options,
    client,
    deferArtistImage: true,
  });
  const now = options.now ?? (() => new Date());

  const warn = (
    entityType: EnrichmentWarning['entityType'],
    stage: EnrichmentWarningStage,
    reason: string,
  ): void => {
    options.onWarning?.({ entityType, stage, reason });
  };

  async function chooseArtistImage(
    deezerUrl: URL | null,
    wikipediaUrl: string | null,
  ): Promise<ChosenImage> {
    if (deezerUrl) {
      try {
        return {
          download: await downloadEnrichmentImage(client, deezerUrl, DEEZER_IMAGE_HOSTS),
          source: 'deezer',
        };
      } catch (error) {
        if (!isProviderError(error)) throw error;
        warn('artist', 'deezer_artist_image', reasonOf(error));
      }
    }
    if (wikipediaUrl) {
      try {
        return {
          download: await downloadEnrichmentImage(client, wikipediaUrl, WIKIMEDIA_IMAGE_HOSTS),
          source: 'wikimedia',
        };
      } catch (error) {
        if (!isProviderError(error)) throw error;
        warn('artist', 'wikipedia_image', reasonOf(error));
      }
    }
    return { download: null, source: null };
  }

  function applyImage(
    enrichment: ArtistLookupResult['enrichment'],
    chosen: ChosenImage,
  ): ArtistLookupResult['enrichment'] {
    if (!chosen.download || !chosen.source) return enrichment;
    return {
      ...enrichment,
      image: {
        contentType: chosen.download.contentType,
        sha256: chosen.download.sha256,
        source: chosen.source,
      },
    };
  }

  async function deezerOnlyArtist(
    record: Record<string, unknown>,
    name: string,
  ): Promise<ArtistLookupResult> {
    let enrichment = mapDeezerArtistEnrichment(record, now().toISOString());
    let wikipediaImageUrl: string | null = null;
    try {
      const article = await resolveWikipediaArticleByName(client, name);
      if (article) {
        try {
          const summary = await fetchWikipediaSummary(client, article.language, article.title);
          if (summary.description) {
            enrichment = {
              ...enrichment,
              description: summary.description,
              descriptionSource: 'wikipedia',
            };
          }
          enrichment = { ...enrichment, wikipediaUrl: summary.wikipediaUrl };
          wikipediaImageUrl = summary.imageUrl;
        } catch (error) {
          if (!isProviderError(error)) throw error;
          enrichment = { ...enrichment, wikipediaUrl: article.url };
          warn('artist', 'wikipedia_summary', reasonOf(error));
        }
      }
    } catch (error) {
      if (!isProviderError(error)) throw error;
      warn('artist', 'wikipedia_summary', reasonOf(error));
    }
    const chosen = await chooseArtistImage(deezerArtistImageUrl(record), wikipediaImageUrl);
    enrichment = applyImage(enrichment, chosen);
    return { enrichment, image: chosen.download };
  }

  async function lookupArtistDetailed({ name }: { name: string }): Promise<ArtistLookupResult> {
    let mbResult: ArtistLookupResult | null = null;
    let mbError: unknown = null;
    try {
      mbResult = await mb.lookupArtistDetailed!({ name });
    } catch (error) {
      if (!isProviderError(error)) throw error;
      mbError = error;
    }

    let deezerRecord: Record<string, unknown> | null = null;
    let deezerError: unknown = null;
    try {
      deezerRecord = await lookupDeezerArtist(client, name);
    } catch (error) {
      if (!isProviderError(error)) throw error;
      deezerError = error;
    }

    if (!mbResult) {
      if (!deezerRecord) throw combineLookupErrors(mbError, deezerError);
      return deezerOnlyArtist(deezerRecord, name);
    }

    let enrichment = mbResult.enrichment;
    let deezerImageUrl: URL | null = null;
    if (deezerRecord) {
      try {
        const mapped = mapDeezerArtistEnrichment(deezerRecord, enrichment.fetchedAt);
        enrichment = {
          ...enrichment,
          deezerId: mapped.deezerId ?? null,
          popularity: mapped.popularity ?? null,
          links: mergeLinks(enrichment.links ?? [], mapped.links ?? []),
        };
        deezerImageUrl = deezerArtistImageUrl(deezerRecord);
      } catch (error) {
        if (!isProviderError(error)) throw error;
        warn('artist', 'deezer_artist', reasonOf(error));
      }
    } else if (deezerError instanceof EnrichmentUnavailableError) {
      warn('artist', 'deezer_artist', deezerError.reason);
    }

    let wikipediaImageUrl = mbResult.pendingImageUrl ?? null;
    if (!enrichment.wikipediaUrl && !enrichment.description) {
      try {
        const article = await resolveWikipediaArticleByName(client, name);
        if (article) {
          try {
            const summary = await fetchWikipediaSummary(client, article.language, article.title);
            if (summary.description) {
              enrichment = {
                ...enrichment,
                description: summary.description,
                descriptionSource: 'wikipedia',
              };
            }
            enrichment = { ...enrichment, wikipediaUrl: summary.wikipediaUrl };
            wikipediaImageUrl = wikipediaImageUrl ?? summary.imageUrl;
          } catch (error) {
            if (!isProviderError(error)) throw error;
            enrichment = { ...enrichment, wikipediaUrl: article.url };
            warn('artist', 'wikipedia_summary', reasonOf(error));
          }
        }
      } catch (error) {
        if (!isProviderError(error)) throw error;
        warn('artist', 'wikipedia_summary', reasonOf(error));
      }
    }

    const chosen = await chooseArtistImage(deezerImageUrl, wikipediaImageUrl);
    enrichment = applyImage(enrichment, chosen);
    return { enrichment, image: chosen.download };
  }

  async function downloadDeezerCover(
    record: Record<string, unknown>,
    detail: Record<string, unknown> | null,
  ): Promise<ArtistImageDownload | null> {
    const coverUrl = deezerAlbumCoverUrl(detail) ?? deezerAlbumCoverUrl(record);
    if (!coverUrl) return null;
    try {
      return await downloadEnrichmentImage(client, coverUrl, DEEZER_IMAGE_HOSTS);
    } catch (error) {
      if (!isProviderError(error)) throw error;
      warn('album', 'deezer_album_cover', reasonOf(error));
      return null;
    }
  }

  async function deezerOnlyAlbum(
    record: Record<string, unknown>,
  ): Promise<AlbumLookupResult> {
    const fetchedAt = now().toISOString();
    let enrichment: AlbumEnrichment = mapDeezerAlbumEnrichment(record, fetchedAt);
    let detail: Record<string, unknown> | null = null;
    if (enrichment.deezerId != null) {
      try {
        detail = await fetchDeezerAlbumDetail(client, enrichment.deezerId);
        enrichment = mapDeezerAlbumEnrichment(record, fetchedAt, detail);
      } catch (error) {
        if (!isProviderError(error)) throw error;
        warn('album', 'deezer_album', reasonOf(error));
      }
    }
    const cover = await downloadDeezerCover(record, detail);
    if (cover) {
      enrichment = {
        ...enrichment,
        cover: { contentType: cover.contentType, sha256: cover.sha256, source: 'deezer' },
      };
    }
    return { enrichment, cover };
  }

  async function lookupAlbumDetailed(input: {
    title: string;
    artist: string;
  }): Promise<AlbumLookupResult> {
    let mbEnrichment: AlbumEnrichment | null = null;
    let mbError: unknown = null;
    try {
      mbEnrichment = (await mb.lookupAlbumDetailed!(input)).enrichment;
    } catch (error) {
      if (!isProviderError(error)) throw error;
      mbError = error;
    }

    let deezerRecord: Record<string, unknown> | null = null;
    let deezerError: unknown = null;
    try {
      deezerRecord = await lookupDeezerAlbum(client, input.title, input.artist);
    } catch (error) {
      if (!isProviderError(error)) throw error;
      deezerError = error;
    }

    if (!mbEnrichment) {
      if (!deezerRecord) throw combineLookupErrors(mbError, deezerError);
      return deezerOnlyAlbum(deezerRecord);
    }

    let enrichment = mbEnrichment;
    let cover: ArtistImageDownload | null = null;
    if (deezerRecord) {
      try {
        const mapped = mapDeezerAlbumEnrichment(deezerRecord, enrichment.fetchedAt);
        enrichment = {
          ...enrichment,
          deezerId: mapped.deezerId ?? null,
          links: mergeLinks(enrichment.links ?? [], mapped.links ?? []),
        };
        cover = await downloadDeezerCover(deezerRecord, null);
        if (cover) {
          enrichment = {
            ...enrichment,
            cover: { contentType: cover.contentType, sha256: cover.sha256, source: 'deezer' },
          };
        }
      } catch (error) {
        if (!isProviderError(error)) throw error;
        warn('album', 'deezer_album', reasonOf(error));
      }
    } else if (deezerError instanceof EnrichmentUnavailableError) {
      warn('album', 'deezer_album', deezerError.reason);
    }
    return { enrichment, cover };
  }

  return {
    async lookupArtist(input) {
      return (await lookupArtistDetailed(input)).enrichment;
    },
    lookupArtistDetailed,

    async lookupAlbum(input) {
      return (await lookupAlbumDetailed(input)).enrichment;
    },
    lookupAlbumDetailed,

    async lookupTrack({ title, artist }) {
      try {
        return await mb.lookupTrack({ title, artist });
      } catch (mbError) {
        if (!isProviderError(mbError)) throw mbError;
        let record: Record<string, unknown> | null = null;
        let deezerError: unknown = null;
        try {
          record = await lookupDeezerTrack(client, title, artist);
        } catch (error) {
          if (!isProviderError(error)) throw error;
          deezerError = error;
        }
        if (!record) throw combineLookupErrors(mbError, deezerError);
        return mapDeezerTrackEnrichment(record, now().toISOString());
      }
    },
  };
}
