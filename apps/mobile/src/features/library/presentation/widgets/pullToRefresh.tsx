import { RefreshControl, type RefreshControlProps } from 'react-native';

import { theme } from '@/design/theme';

export type PullToRefreshProps = {
  refreshing: boolean;
  onRefresh: () => void;
} & Omit<RefreshControlProps, 'refreshing' | 'onRefresh' | 'colors' | 'tintColor' | 'progressBackgroundColor'>;

/**
 * The one pull-to-refresh indicator: the berry accent on `surface.raised`, so it reads as the
 * same control on every browse screen. `tintColor` is iOS, `colors` is Android; both come from
 * the tokens, never from a literal.
 */
export function PullToRefresh({ refreshing, onRefresh, ...rest }: PullToRefreshProps) {
  return (
    <RefreshControl
      // `react-native-web` clones this element as the *container* of the scroll view and hands
      // it the style and the children (`ScrollView/index.js`). A wrapper that swallowed those
      // props rendered an empty list on web while looking correct in Jest. They are forwarded
      // here; on native the platform ignores both.
      {...rest}
      refreshing={refreshing}
      onRefresh={onRefresh}
      tintColor={theme.color.accent.berry[500]}
      colors={[theme.color.accent.berry[500]]}
      progressBackgroundColor={theme.color.surface.raised}
    />
  );
}
