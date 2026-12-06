import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { theme } from '../theme';
import { Button } from './Button';
import { ErrorBanner } from './ErrorBanner';

export type ListFooterProps = {
  hasMore: boolean;
  loading: boolean;
  failureMessage?: string;
  onLoadMore: () => void;
  onRetry: () => void;
};

/** The one list footer: 64 dp Spinner · banner · Load more. Nothing else lives here. */
export function ListFooter({ hasMore, loading, failureMessage, onLoadMore, onRetry }: ListFooterProps) {
  if (loading) {
    return (
      <View style={styles.wrap}>
        <ActivityIndicator size="small" color={theme.color.text.tertiary} />
      </View>
    );
  }
  if (failureMessage) {
    return <ErrorBanner message={failureMessage} onRetry={onRetry} />;
  }
  if (!hasMore) return null;
  return (
    <View style={styles.wrap}>
      <Button label="Load more" variant="ghost" size="md" onPress={onLoadMore} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    height: theme.size.artwork.row + theme.space[2],
    alignItems: 'center',
    justifyContent: 'center',
  },
});
