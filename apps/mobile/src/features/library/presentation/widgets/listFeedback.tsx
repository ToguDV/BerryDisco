import { StyleSheet, View } from 'react-native';

import { failureMessage, failureRetryable, type ApiFailure } from '@/core/errors/apiFailure';
import { Button, ErrorBanner } from '@/design/components';
import { theme } from '@/design/theme';
import { t } from '@/i18n';

export type ListFailureProps = {
  failure: ApiFailure;
  /** Omitted when retrying is not honest (a 404 will 404 again). */
  onRetry?: () => void;
};

/** First-page failure: one line and a Retry, above an empty list. */
export function ListFailure({ failure, onRetry }: ListFailureProps) {
  const retry = onRetry && failureRetryable(failure) ? onRetry : undefined;
  return (
    <View style={styles.wrap}>
      <ErrorBanner message={failureMessage(failure)} onRetry={retry} />
    </View>
  );
}

export type DetailFailureProps = ListFailureProps & { onBack?: () => void };

/**
 * Failure surface for a detail screen. A `not_found` is not retryable and not a crash: the item
 * left the library, so the screen says so once and offers the way back (DESIGN.md §7).
 */
export function DetailFailure({ failure, onRetry, onBack }: DetailFailureProps) {
  const missing =
    failure.kind === 'server' && (failure.code === 'not_found' || failure.status === 404);
  if (missing) {
    return (
      <View style={styles.wrap}>
        <ErrorBanner message={failureMessage(failure)} />
        {onBack ? (
          <Button
            label={t('library.back')}
            variant="ghost"
            onPress={onBack}
            style={styles.back}
          />
        ) : null}
      </View>
    );
  }
  const retry = onRetry && failureRetryable(failure) ? onRetry : undefined;
  return (
    <View style={styles.wrap}>
      <ErrorBanner message={failureMessage(failure)} onRetry={retry} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingTop: theme.space[2] },
  back: {
    alignSelf: 'flex-start',
    marginTop: theme.space[3],
    marginLeft: theme.layout.mobile.screenGutter,
  },
});
