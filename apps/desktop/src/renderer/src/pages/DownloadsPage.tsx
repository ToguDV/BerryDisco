import { useState, type FormEvent, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Navigate } from 'react-router-dom';
import { AlertTriangle, Download, RefreshCw, Search, SearchX } from 'lucide-react';
import type {
  SoulseekDownload,
  SoulseekDownloadList,
  SoulseekSearch,
} from '@berrydisco/contracts';
import { get, request } from '../lib/api';
import { canUseSoulseek } from '../lib/capabilities';
import {
  downloadActionPath,
  downloadErrorText,
  hasActiveDownloads,
  isActiveDownloadStatus,
  soulseekErrorText,
  soulseekSearchPath,
  soulseekStatusLabel,
  type DownloadAction,
} from '../lib/soulseek';
import { formatBitrate, formatBytes, formatCount, formatDuration } from '../lib/format';
import { useSessionState } from '../lib/session';
import { useUi } from '../store/ui';
import { Button, EmptyState, ErrorBanner, PageHeader, SkeletonRows, cx } from '../components/ui';

function codeOf(error: unknown): string | null {
  if (error && typeof error === 'object' && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === 'string' ? code : null;
  }
  return null;
}

function statusTone(status: SoulseekDownload['status']): string {
  switch (status) {
    case 'succeeded':
      return 'pill pill-aqua';
    case 'failed':
      return 'pill b-danger-soft';
    case 'awaiting_confirmation':
      return 'pill pill-gold';
    case 'cancelled':
      return 'pill';
    default:
      return 'pill pill-accent';
  }
}

/**
 * Opt-in Soulseek acquisition (ADR-0031), gated on the `soulseek` capability and
 * `features.soulseek`. Search results arrive by polling the server-side search; a download
 * becomes a durable server record and the page polls the list while anything is active.
 */
export function DownloadsPage(): ReactNode {
  const session = useSessionState();
  const enabled = canUseSoulseek(session?.serverInfo);
  const queryClient = useQueryClient();
  const openTrack = useUi((state) => state.openTrack);
  const [query, setQuery] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [searchId, setSearchId] = useState<string | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingResultId, setPendingResultId] = useState<string | null>(null);
  const [activeAction, setActiveAction] = useState<{
    downloadId: string;
    action: DownloadAction;
  } | null>(null);

  const downloads = useQuery({
    queryKey: ['soulseek-downloads'],
    queryFn: () => get<SoulseekDownloadList>('/soulseek/downloads?limit=50'),
    enabled,
    retry: false,
    refetchInterval: (state) => {
      const data = state.state.data;
      return data && hasActiveDownloads(data.items) ? 1000 : false;
    },
  });

  const search = useQuery({
    queryKey: ['soulseek-search', searchId],
    queryFn: () => get<SoulseekSearch>(soulseekSearchPath(searchId!)),
    enabled: enabled && Boolean(searchId),
    retry: false,
    refetchInterval: (state) =>
      state.state.data?.state === 'complete' ? false : 1000,
  });

  const startSearch = useMutation({
    mutationFn: (searchText: string) =>
      request<SoulseekSearch>('POST', '/soulseek/searches', { query: searchText }),
    onSuccess: (data) => {
      setSearchError(null);
      setActionError(null);
      setSubmittedQuery(data.query || query.trim());
      setSearchId(data.searchId);
      queryClient.setQueryData(['soulseek-search', data.searchId], data);
    },
    onError: (error) => {
      setSearchError(soulseekErrorText(codeOf(error)));
    },
  });

  const createDownload = useMutation({
    mutationFn: (input: { searchId: string; resultId: string }) =>
      request<SoulseekDownload>('POST', '/soulseek/downloads', input),
    onSuccess: () => {
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: ['soulseek-downloads'] });
    },
    onError: (error) => {
      setActionError(soulseekErrorText(codeOf(error)));
    },
  });

  const runAction = useMutation({
    mutationFn: (input: { downloadId: string; action: DownloadAction }) =>
      request<SoulseekDownload>('POST', downloadActionPath(input.downloadId, input.action)),
    onSuccess: () => {
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: ['soulseek-downloads'] });
    },
    onError: (error) => {
      setActionError(soulseekErrorText(codeOf(error)));
    },
  });

  if (!enabled) return <Navigate to="/tracks" replace />;

  const activeSearch =
    search.data ?? (startSearch.data && startSearch.data.searchId === searchId ? startSearch.data : undefined);
  const results = activeSearch?.results ?? [];
  const searchRunning = startSearch.isPending || activeSearch?.state === 'running';
  const searchComplete = activeSearch?.state === 'complete' && !searchRunning;
  const searchFailure =
    searchError ?? (search.error ? soulseekErrorText(codeOf(search.error)) : null);

  function onSubmit(event: FormEvent): void {
    event.preventDefault();
    const text = query.trim();
    if (!text) return;
    setSearchError(null);
    setActionError(null);
    startSearch.mutate(text);
  }

  function beginAction(download: SoulseekDownload, action: DownloadAction): void {
    setActionError(null);
    setActiveAction({ downloadId: download.downloadId, action });
    runAction.mutate(
      { downloadId: download.downloadId, action },
      { onSettled: () => setActiveAction(null) },
    );
  }

  const items = downloads.data?.items ?? [];

  return (
    <div className="route downloads-page">
      <PageHeader
        title="Downloads"
        eyebrow={
          <>
            <span className="num">SOULSEEK</span> · opt-in
          </>
        }
      />

      <form className="downloads-search" onSubmit={onSubmit} role="search" aria-label="Search Soulseek">
        <div className="search-big">
          <Search className="ic" aria-hidden />
          <input
            value={query}
            aria-label="Search Soulseek"
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && query.length > 0) {
                event.preventDefault();
                event.stopPropagation();
                setQuery('');
              }
            }}
            autoComplete="off"
            spellCheck={false}
            placeholder="Search Soulseek…"
          />
          <Button type="submit" variant="primary" size="sm" loading={startSearch.isPending} disabled={query.trim().length === 0}>
            Search
          </Button>
        </div>
      </form>

      {searchFailure ? (
        <ErrorBanner
          message={searchFailure}
          onRetry={() => {
            if (searchId) void search.refetch();
            else if (query.trim()) startSearch.mutate(query.trim());
          }}
        />
      ) : null}

      {searchId ? (
        <section className="section downloads-results" aria-labelledby="soulseek-results-title">
          <div className="search-group-head">
            <h2 className="t-title-sm" id="soulseek-results-title">
              <Download className="ic-sm" aria-hidden /> Results
            </h2>
            {searchRunning ? (
              <span className="pill" role="status">
                Searching
              </span>
            ) : (
              <span className="pill">{formatCount(results.length)}</span>
            )}
            {activeSearch?.truncated ? <span className="pill pill-gold">Truncated</span> : null}
          </div>

          {searchRunning && results.length === 0 ? <SkeletonRows count={5} /> : null}

          {searchComplete && results.length === 0 ? (
            <EmptyState
              icon={<SearchX className="icon-xl" aria-hidden />}
              title={`No results for “${submittedQuery}”`}
            />
          ) : null}

          {results.length > 0 ? (
            <div className="downloads-table-wrap">
              <table className="downloads-table">
                <thead>
                  <tr>
                    <th scope="col">File</th>
                    <th scope="col">Format</th>
                    <th scope="col">Size</th>
                    <th scope="col">Bitrate</th>
                    <th scope="col">Length</th>
                    <th scope="col">Peer</th>
                    <th scope="col">
                      <span className="sr-only">Action</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {results.map((result) => {
                    const active = items.find(
                      (download) =>
                        download.resultId === result.id && isActiveDownloadStatus(download.status),
                    );
                    const pending = createDownload.isPending && pendingResultId === result.id;
                    return (
                      <tr key={result.id}>
                        <td className="dl-file">
                          <span className="dl-name">{result.filename}</span>
                          <span className="dl-folder t-numeric-xs dim">
                            {result.folder || result.username}
                          </span>
                        </td>
                        <td>
                          <span className="dl-formats">
                            <span className="pill">{result.format.toUpperCase()}</span>
                            {result.lossless ? <span className="pill pill-aqua">Lossless</span> : null}
                          </span>
                        </td>
                        <td className="t-numeric-sm">{formatBytes(result.sizeBytes)}</td>
                        <td className="t-numeric-sm">
                          {result.bitrateKbps === null ? '—' : formatBitrate(result.bitrateKbps)}
                        </td>
                        <td className="t-numeric-sm">
                          {result.durationMs === null ? '—' : formatDuration(result.durationMs)}
                        </td>
                        <td>
                          <span className="dl-peer">{result.username}</span>{' '}
                          {result.freeUploadSlot ? (
                            <span className="pill pill-aqua">Free slot</span>
                          ) : (
                            <span className="pill">
                              {result.queueLength === null ? 'Busy' : `Queue ${result.queueLength}`}
                            </span>
                          )}
                        </td>
                        <td className="dl-action">
                          {active ? (
                            <span className="pill">{soulseekStatusLabel(active.status)}</span>
                          ) : (
                            <Button
                              size="sm"
                              variant="primary"
                              loading={pending}
                              disabled={createDownload.isPending}
                              aria-label={`Download ${result.filename}`}
                              onClick={() => {
                                setActionError(null);
                                setPendingResultId(result.id);
                                createDownload.mutate(
                                  { searchId: activeSearch!.searchId, resultId: result.id },
                                  { onSettled: () => setPendingResultId(null) },
                                );
                              }}
                            >
                              Download
                            </Button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : null}
        </section>
      ) : null}

      {actionError ? <ErrorBanner message={actionError} /> : null}

      <section className="section downloads-queue" aria-labelledby="soulseek-downloads-title">
        <div className="search-group-head">
          <h2 className="t-title-sm" id="soulseek-downloads-title">
            Recent
          </h2>
          {items.length > 0 ? <span className="pill">{formatCount(items.length)}</span> : null}
        </div>

        {downloads.error ? (
          <ErrorBanner
            message={soulseekErrorText(codeOf(downloads.error))}
            onRetry={() => void downloads.refetch()}
          />
        ) : null}

        {downloads.isPending ? <SkeletonRows count={3} /> : null}

        {downloads.isSuccess && items.length === 0 ? (
          <EmptyState icon={<Download className="icon-xl" aria-hidden />} title="No downloads" />
        ) : null}

        {items.length > 0 ? (
          <ul className="download-list" aria-label="Soulseek downloads">
            {items.map((download) => {
              const active = isActiveDownloadStatus(download.status);
              const isThisAction =
                activeAction?.downloadId === download.downloadId ? activeAction.action : null;
              const busy = runAction.isPending;
              return (
                <li key={download.downloadId} className={cx('download-row', `is-${download.status}`)}>
                  <div className="download-main">
                    <div className="download-titleline">
                      <span className="download-name">{download.filename}</span>
                      <span className={statusTone(download.status)}>
                        {soulseekStatusLabel(download.status)}
                      </span>
                    </div>
                    <div className="download-meta t-numeric-xs dim">
                      <span>{download.format.toUpperCase()}</span>
                      <span>{formatBytes(download.sizeBytes)}</span>
                      <span>{download.username}</span>
                      {download.bitrateKbps === null ? null : (
                        <span>{formatBitrate(download.bitrateKbps)}</span>
                      )}
                    </div>
                    {active ? (
                      <div
                        className="upload-bar"
                        role="progressbar"
                        aria-label={`${download.filename} progress`}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={download.progress}
                      >
                        <i style={{ transform: `scaleX(${download.progress / 100})` }} />
                      </div>
                    ) : null}
                    {download.warnings.length > 0 ? (
                      <p className="download-warning">
                        <AlertTriangle className="ic-sm" aria-hidden /> {download.warnings[0]!.message}
                      </p>
                    ) : null}
                    {download.status === 'failed' && download.error ? (
                      <p className="download-error">
                        <AlertTriangle className="ic-sm" aria-hidden /> {downloadErrorText(download)}
                      </p>
                    ) : null}
                    {download.status === 'succeeded' ? (
                      <p className="download-success">
                        {download.alreadyInLibrary ? 'Already in library' : 'Added to library'}
                      </p>
                    ) : null}
                  </div>
                  <div className="download-actions">
                    {download.status === 'awaiting_confirmation' ? (
                      <>
                        <Button
                          size="sm"
                          variant="primary"
                          loading={isThisAction === 'confirm'}
                          disabled={busy && isThisAction !== 'confirm'}
                          onClick={() => beginAction(download, 'confirm')}
                        >
                          Add anyway
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          loading={isThisAction === 'cancel'}
                          disabled={busy && isThisAction !== 'cancel'}
                          onClick={() => beginAction(download, 'cancel')}
                        >
                          Discard
                        </Button>
                      </>
                    ) : null}
                    {download.status === 'queued' ||
                    download.status === 'downloading' ||
                    download.status === 'validating' ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        loading={isThisAction === 'cancel'}
                        disabled={busy && isThisAction !== 'cancel'}
                        onClick={() => beginAction(download, 'cancel')}
                      >
                        Cancel
                      </Button>
                    ) : null}
                    {download.status === 'failed' || download.status === 'cancelled' ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        icon={<RefreshCw className="ic-sm" aria-hidden />}
                        loading={isThisAction === 'retry'}
                        disabled={busy && isThisAction !== 'retry'}
                        onClick={() => beginAction(download, 'retry')}
                      >
                        Retry
                      </Button>
                    ) : null}
                    {download.status === 'succeeded' && download.trackId ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => openTrack(download.trackId!)}
                      >
                        Open track
                      </Button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : null}
      </section>
    </div>
  );
}
