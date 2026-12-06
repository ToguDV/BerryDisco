import { useCallback, useRef, useState, type ReactElement } from 'react';
import {
  FlatList,
  StyleSheet,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { ListFooter } from '@/design/components';
import { theme } from '@/design/theme';
import { apiConfig } from '@/core/config/apiConfig';
import { failureMessage } from '@/core/errors/apiFailure';

import { isNearEnd } from '../pagedMerge';
import type { PagedQuery } from '../usePagedQuery';
import { ListFailure } from './listFeedback';
import { PullToRefresh } from './pullToRefresh';

export type PagedListProps<T> = {
  page: PagedQuery<T>;
  keyOf: (item: T) => string;
  renderRow: (item: T, index: number) => ReactElement;
  /** Shown when the first page came back empty, never for a failure. */
  empty: ReactElement;
  /** Shown while the first page is in flight. */
  skeleton: ReactElement;
  /** A detail header that stays visible while the rows load, fail or are empty. */
  header?: ReactElement;
  numColumns?: number;
  columnWrapperStyle?: StyleProp<ViewStyle>;
  contentContainerStyle?: StyleProp<ViewStyle>;
  itemSeparator?: ReactElement;
  testID?: string;
};

/**
 * The one cursor list: skeleton, failure, empty, then rows with pull-to-refresh, a footer and a
 * 600 dp prefetch. Every browse screen uses it so "load more" behaves identically in all four
 * lists (the Flutter client shared `PagedController` for the same reason).
 */
export function PagedList<T>({
  page,
  keyOf,
  renderRow,
  empty,
  skeleton,
  header,
  numColumns = 1,
  columnWrapperStyle,
  contentContainerStyle,
  itemSeparator,
  testID,
}: PagedListProps<T>) {
  const [refreshing, setRefreshing] = useState(false);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    void page.refresh().finally(() => setRefreshing(false));
  }, [page.refresh]);

  const onScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
      if (
        isNearEnd(
          {
            contentHeight: contentSize.height,
            viewportHeight: layoutMeasurement.height,
            offsetY: contentOffset.y,
          },
          apiConfig.paginationPrefetchPx,
        )
      ) {
        page.loadMore();
      }
    },
    [page.loadMore],
  );

  // Pull-to-refresh resets the query, which empties `data` for the length of the refetch. The
  // rows that were on screen stay mounted so the refresh control is not replaced by a skeleton
  // mid-gesture; a refresh that fails still falls through to the failure branch below.
  const previousRows = useRef<readonly T[]>([]);
  if (page.items.length > 0) previousRows.current = page.items;
  const items = page.loading && previousRows.current.length > 0 ? previousRows.current : page.items;

  const noRows = items.length === 0;
  const rowState = page.loading ? (
    skeleton
  ) : page.failure ? (
    <ListFailure failure={page.failure} onRetry={() => void page.refresh()} />
  ) : (
    empty
  );

  if (noRows && !header) return rowState;

  return (
    <FlatList<T>
      testID={testID}
      style={styles.list}
      data={noRows ? [] : [...items]}
      keyExtractor={keyOf}
      renderItem={({ item, index }) => renderRow(item, index)}
      numColumns={numColumns}
      columnWrapperStyle={numColumns > 1 ? columnWrapperStyle : undefined}
      contentContainerStyle={[
        { paddingBottom: theme.space[2] },
        numColumns > 1 ? { padding: theme.layout.mobile.screenGutter } : null,
        contentContainerStyle,
      ]}
      ItemSeparatorComponent={itemSeparator ? () => itemSeparator : undefined}
      ListHeaderComponent={header}
      ListEmptyComponent={rowState}
      ListFooterComponent={
        noRows ? undefined : (
          <ListFooter
            hasMore={page.hasMore}
            loading={page.loadingMore}
            failureMessage={
              page.loadMoreFailure ? failureMessage(page.loadMoreFailure) : undefined
            }
            onLoadMore={page.loadMore}
            onRetry={() => void page.refetch()}
          />
        )
      }
      refreshControl={<PullToRefresh refreshing={refreshing} onRefresh={onRefresh} />}
      onScroll={onScroll}
      scrollEventThrottle={16}
      showsVerticalScrollIndicator={false}
      removeClippedSubviews={false}
    />
  );
}

const styles = StyleSheet.create({
  // The list is the flex child under the app bar; without this it sizes to its content and a
  // short page leaves the footer floating halfway up the screen.
  list: { flex: 1 },
});
