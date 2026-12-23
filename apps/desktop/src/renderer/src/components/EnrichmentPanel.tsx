import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ExternalLink } from 'lucide-react';
import type {
  AlbumEnrichment,
  ArtistEnrichment,
  MetadataEnrichment,
  TrackEnrichment,
} from '@berrydisco/contracts';
import { request } from '../lib/api';
import { errorMessage, failureCode } from '../lib/errors';
import { formatCount, formatDuration } from '../lib/format';
import { isAllowedEnrichmentLinkUrl } from '../../../shared/external-links.js';
import { Badge, Button, ErrorBanner, SkeletonRows, cx } from './ui';

interface EnrichmentPanelProps {
  entityType: 'artist' | 'album' | 'track';
  entityId: string;
  enrichment: MetadataEnrichment | null;
  onEnriched?: (payload: MetadataEnrichment) => void;
}

export interface EnrichmentFactLink {
  type: string;
  url: string;
}

export interface EnrichmentFact {
  label: string;
  kind: 'text' | 'list' | 'links';
  value?: string;
  values?: string[];
  links?: EnrichmentFactLink[];
  numeric?: boolean;
}

function pushTextFact(
  facts: EnrichmentFact[],
  label: string,
  value: unknown,
  numeric = false,
): void {
  if (typeof value !== 'string') return;
  const text = value.trim();
  if (!text) return;
  facts.push({ label, kind: 'text', value: text, numeric });
}

function pushListFact(facts: EnrichmentFact[], label: string, value: unknown): void {
  if (!Array.isArray(value)) return;
  const values = value
    .filter((entry): entry is string => typeof entry === 'string')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  if (values.length === 0) return;
  facts.push({ label, kind: 'list', values });
}

function safeHttpUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username !== '' || url.password !== '') return null;
  return url.toString();
}

function safeLinks(value: unknown): EnrichmentFactLink[] {
  if (!Array.isArray(value)) return [];
  const links: EnrichmentFactLink[] = [];
  for (const entry of value) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    if (typeof record.type !== 'string' || typeof record.url !== 'string') continue;
    const type = record.type.trim();
    const url = safeHttpUrl(record.url);
    if (!type || url === null || !isAllowedEnrichmentLinkUrl(url)) continue;
    links.push({ type, url });
  }
  return links;
}

function pushLinksFact(facts: EnrichmentFact[], links: unknown): void {
  const safe = safeLinks(links);
  if (safe.length === 0) return;
  facts.push({ label: 'Links', kind: 'links', links: safe });
}

function artistFacts(enrichment: ArtistEnrichment): EnrichmentFact[] {
  const facts: EnrichmentFact[] = [];
  pushTextFact(facts, 'Type', enrichment.type);
  pushTextFact(facts, 'Area', enrichment.area);
  pushTextFact(facts, 'Begin', enrichment.beginDate);
  pushTextFact(facts, 'End', enrichment.endDate);
  pushListFact(facts, 'Aliases', enrichment.aliases);
  pushListFact(facts, 'Genres', enrichment.genres);
  pushListFact(facts, 'Members', enrichment.members);
  if (enrichment.popularity) {
    const { fans, albums } = enrichment.popularity;
    pushTextFact(facts, 'Fans', typeof fans === 'number' ? formatCount(fans) : null, true);
    pushTextFact(facts, 'Albums', typeof albums === 'number' ? formatCount(albums) : null, true);
  }
  pushListFact(facts, 'Tags', enrichment.tags);
  const links = safeLinks(enrichment.links);
  const wikipediaUrl = safeHttpUrl(enrichment.wikipediaUrl);
  if (
    wikipediaUrl !== null &&
    !links.some((link) => link.type === 'wikipedia' && link.url === wikipediaUrl)
  ) {
    links.push({ type: 'wikipedia', url: wikipediaUrl });
  }
  pushLinksFact(facts, links);
  return facts;
}

function albumFacts(enrichment: AlbumEnrichment): EnrichmentFact[] {
  const facts: EnrichmentFact[] = [];
  pushTextFact(facts, 'First release', enrichment.firstReleaseDate);
  pushTextFact(facts, 'Type', enrichment.primaryType);
  pushListFact(facts, 'Secondary types', enrichment.secondaryTypes);
  pushListFact(facts, 'Genres', enrichment.genres);
  pushListFact(facts, 'Tags', enrichment.tags);
  pushTextFact(facts, 'Artist credit', enrichment.artistCredit);
  pushLinksFact(facts, enrichment.links);
  return facts;
}

function trackFacts(enrichment: TrackEnrichment): EnrichmentFact[] {
  const facts: EnrichmentFact[] = [];
  pushTextFact(facts, 'First release', enrichment.firstReleaseDate);
  pushTextFact(
    facts,
    'Length',
    typeof enrichment.lengthMs === 'number' ? formatDuration(enrichment.lengthMs) : null,
    true,
  );
  pushListFact(facts, 'ISRCs', enrichment.isrcs);
  pushListFact(facts, 'Genres', enrichment.genres);
  pushListFact(facts, 'Tags', enrichment.tags);
  pushTextFact(facts, 'Artist credit', enrichment.artistCredit);
  return facts;
}

function enrichmentDescription(
  entityType: EnrichmentPanelProps['entityType'],
  enrichment: MetadataEnrichment,
): string | null {
  if (entityType !== 'artist') return null;
  const description = (enrichment as ArtistEnrichment).description;
  if (typeof description !== 'string') return null;
  const text = description.trim();
  return text.length > 0 ? text : null;
}

export function enrichmentFacts(
  entityType: 'artist' | 'album' | 'track',
  enrichment: MetadataEnrichment,
): EnrichmentFact[] {
  if (entityType === 'artist') return artistFacts(enrichment as ArtistEnrichment);
  if (entityType === 'album') return albumFacts(enrichment as AlbumEnrichment);
  return trackFacts(enrichment as TrackEnrichment);
}

function enrichmentPath(entityType: EnrichmentPanelProps['entityType'], entityId: string): string {
  if (entityType === 'artist') return `/artists/${entityId}/enrich`;
  if (entityType === 'album') return `/albums/${entityId}/enrich`;
  return `/tracks/${entityId}/enrich`;
}

function enrichmentErrorMessage(error: unknown): string {
  const code = failureCode(error) ?? (error instanceof Error ? error.message : null);
  if (code === 'not_found') return 'No metadata match was found.';
  if (code === 'service_unavailable') return 'Metadata provider did not answer.';
  return errorMessage(code);
}

export function EnrichmentPanel({
  entityType,
  entityId,
  enrichment,
  onEnriched,
}: EnrichmentPanelProps): ReactNode {
  const [displayed, setDisplayed] = useState<MetadataEnrichment | null>(enrichment);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const entityKey = `${entityType}:${entityId}`;
  const currentEntityRef = useRef(entityKey);
  const mountedRef = useRef(true);
  const requestSeqRef = useRef(0);
  currentEntityRef.current = entityKey;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestSeqRef.current += 1;
    };
  }, []);

  useEffect(() => {
    setDisplayed(enrichment);
  }, [enrichment]);

  useEffect(() => {
    requestSeqRef.current += 1;
    setDisplayed(enrichment);
    setBusy(false);
    setError(null);
  }, [entityType, entityId]);

  const fetchMetadata = async (): Promise<void> => {
    const entity = `${entityType}:${entityId}`;
    const sequence = requestSeqRef.current + 1;
    requestSeqRef.current = sequence;
    setError(null);
    setBusy(true);
    const isCurrent = (): boolean =>
      mountedRef.current &&
      sequence === requestSeqRef.current &&
      currentEntityRef.current === entity;
    try {
      const payload = await request<MetadataEnrichment>(
        'POST',
        enrichmentPath(entityType, entityId),
      );
      if (!isCurrent()) return;
      setDisplayed(payload);
      onEnriched?.(payload);
    } catch (fetchError) {
      if (!isCurrent()) return;
      setError(enrichmentErrorMessage(fetchError));
    } finally {
      if (isCurrent()) setBusy(false);
    }
  };

  const facts = displayed ? enrichmentFacts(entityType, displayed) : [];
  const description = displayed ? enrichmentDescription(entityType, displayed) : null;

  return (
    <section className="section">
      <div className="section-head">
        <h2 className="t-title-sm">Metadata</h2>
        {displayed ? (
          <Button variant="secondary" loading={busy} onClick={() => void fetchMetadata()}>
            Refresh metadata
          </Button>
        ) : null}
      </div>
      {error ? <ErrorBanner message={error} /> : null}
      {displayed && (description !== null || facts.length > 0) ? (
        <div className="metadata-card">
          {description !== null ? (
            <p className="t-body-sm metadata-description">{description}</p>
          ) : null}
          {facts.length > 0 ? (
            <dl className="metadata-grid">
              {facts.map((fact) => (
                <div
                  key={fact.label}
                  className={cx('metadata-fact', fact.kind !== 'text' && 'metadata-fact-wide')}
                >
                  <dt className="t-label-xs metadata-label">{fact.label}</dt>
                  <dd className="metadata-value">
                    {fact.kind === 'links' && fact.links ? (
                      <span className="metadata-links">
                        {fact.links.map((link, index) => (
                          <a
                            key={`${link.type}:${link.url}:${index}`}
                            className="t-label-md metadata-link"
                            href={link.url}
                          >
                            {link.type}
                            <ExternalLink className="icon-sm" aria-hidden />
                          </a>
                        ))}
                      </span>
                    ) : fact.kind === 'list' && fact.values ? (
                      <span className="metadata-chips">
                        {fact.values.map((entry, index) => (
                          <Badge key={`${entry}:${index}`}>{entry}</Badge>
                        ))}
                      </span>
                    ) : (
                      <span className={fact.numeric ? 't-numeric-md' : 't-body-sm'}>{fact.value}</span>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          ) : null}
        </div>
      ) : !displayed ? (
        <SkeletonRows count={1} />
      ) : null}
    </section>
  );
}
