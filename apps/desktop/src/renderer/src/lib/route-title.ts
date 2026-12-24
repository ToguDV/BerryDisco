/** Top-level route titles shared by the breadcrumb and the document title. */
export const ROUTE_TITLES: Readonly<Record<string, string>> = {
  '/': 'Home',
  '/tracks': 'All tracks',
  '/albums': 'Albums',
  '/artists': 'Artists',
  '/genres': 'Genres',
  '/playlists': 'Playlists',
  '/for-you': 'For you',
  '/stats': 'Stats',
  '/search': 'Search',
  '/organise': 'Organise library',
  '/needs-review': 'Needs review',
  '/settings': 'Settings',
};

export const DETAIL_PARENTS: ReadonlyArray<[RegExp, string]> = [
  [/^\/albums\/[^/]+$/, 'Albums'],
  [/^\/artists\/[^/]+$/, 'Artists'],
  [/^\/genres\/[^/]+$/, 'Genres'],
  [/^\/playlists\/[^/]+$/, 'Playlists'],
];

export function routeTitleForPath(pathname: string): string {
  const title = ROUTE_TITLES[pathname];
  if (title) return title;
  const detail = DETAIL_PARENTS.find(([pattern]) => pattern.test(pathname));
  return detail?.[1] ?? 'BerryDisco';
}

export function documentTitle(screenTitle: string | null | undefined): string {
  const clean = screenTitle?.trim();
  return clean ? `${clean} — BerryDisco` : 'BerryDisco';
}
