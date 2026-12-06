import { StyleSheet, View } from 'react-native';

import { failureMessage, failureRetryable, type ApiFailure } from '@/core/errors/apiFailure';
import { ErrorBanner } from '@/design/components';
import { theme } from '@/design/theme';

/**
 * A failure this screen owns: the first page did not load, or the rules screen's playlist read
 * failed. One line and a Retry when a retry can help (`failureRetryable`), never the server's
 * prose. Failures the screen does *not* own go to `useFailureSurface().show`.
 */
export function FailureView({
  failure,
  onRetry,
}: {
  failure: ApiFailure;
  onRetry?: (() => void) | undefined;
}) {
  const retry = onRetry && failureRetryable(failure) ? onRetry : undefined;
  return (
    <View style={styles.wrap}>
      <ErrorBanner message={failureMessage(failure)} onRetry={retry} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingTop: theme.space[2] },
});
