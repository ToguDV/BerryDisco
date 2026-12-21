import { useEffect, useRef, useState, type ReactNode } from 'react';
import type {
  AlbumEnrichment,
  ArtistEnrichment,
  MetadataEnrichment,
  TrackEnrichment,
} from '@berrydisco/contracts';
import { request } from '../lib/api';
import { errorMessage, failureCode } from '../lib/errors';
import { formatDuration } from '../lib/format';
import { Button, ErrorBanner } from './ui';

interface EnrichmentPanelProps {
  entityType: 'artist' | 'album' | 'track';
  entityId: string;
  enrichment: MetadataEnrichment | null;
  onEnriched?: (payload: MetadataEnrichment) => void;
}

export interface EnrichmentFact {
  label: string;
  value: string;
}

function pushFact(
  facts: EnrichmentFact[],
  label: string,
  value: string | string[] | null | undefined,
): void {
  if (value === null || value === undefined) return;
  const text = Array.isArray(value) ? value.filter((entry) => entry.length > 0).join(', ') : value.trim();
  if (!text) return;
  facts.push({ label, value: text });
}

function artistFacts(enrichment: ArtistEnrichment): EnrichmentFact[] {
  const facts: EnrichmentFact[] = [];
  pushFact(facts, 'Type', enrichment.type);
  pushFact(facts, 'Area', enrichment.area);
  pushFact(facts, 'Begin', enrichment.beginDate);
  pushFact(facts, 'End', enrichment.endDate);
  pushFact(facts, 'Tags', enrichment.tags);
  return facts;
}

function albumFacts(enrichment: AlbumEnrichment): EnrichmentFact[] {
  const facts: EnrichmentFact[] = [];
  pushFact(facts, 'First release', enrichment.firstReleaseDate);
  pushFact(facts, 'Type', enrichment.primaryType);
  pushFact(facts, 'Secondary types', enrichment.secondaryTypes);
  pushFact(facts, 'Tags', enrichment.tags);
  pushFact(facts, 'Artist credit', enrichment.artistCredit);
  return facts;
}

function trackFacts(enrichment: TrackEnrichment): EnrichmentFact[] {
  const facts: EnrichmentFact[] = [];
  pushFact(facts, 'First release', enrichment.firstReleaseDate);
  pushFact(
    facts,
    'Length',
    enrichment.lengthMs === null ? null : formatDuration(enrichment.lengthMs),
  );
  pushFact(facts, 'ISRCs', enrichment.isrcs);
  pushFact(facts, 'Tags', enrichment.tags);
  pushFact(facts, 'Artist credit', enrichment.artistCredit);
  return facts;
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
  if (code === 'not_found') return 'No MusicBrainz match was found.';
  if (code === 'service_unavailable') return 'MusicBrainz did not answer.';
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

  return (
    <section className="section">
      <div className="section-head">
        <h2 className="t-title-sm">Metadata</h2>
        <Button variant="secondary" loading={busy} onClick={() => void fetchMetadata()}>
          {displayed ? 'Refresh from MusicBrainz' : 'Fetch from MusicBrainz'}
        </Button>
      </div>
      {error ? <ErrorBanner message={error} /> : null}
      {displayed && facts.length > 0 ? (
        <ul className="stat-list">
          {facts.map((fact) => (
            <li key={fact.label} className="stat-row">
              <span className="stat-main">
                <span className="t-body-md">{fact.label}</span>
              </span>
              <span className="t-body-md enrichment-value">{fact.value}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
