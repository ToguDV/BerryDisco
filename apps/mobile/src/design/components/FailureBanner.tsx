import { StyleSheet, View } from 'react-native';

import { failureMessage, failureRetryable } from '@/core/errors/apiFailure';
import { useFailureSurface } from '@/core/errors/failureSurface';
import { ErrorBanner } from './ErrorBanner';

export type FailureBannerProps = { onRetry?: (() => void) | undefined };

/**
 * The app-wide failure surface: at most one failure, dismissed by a retry or the next success
 * that clears the store. Screens that own their failure (a failed first page, a failed seek)
 * render their own `ErrorBanner` instead.
 */
export function FailureBanner({ onRetry }: FailureBannerProps) {
  const failure = useFailureSurface((state) => state.failure);
  if (!failure) return <View style={styles.none} />;
  const retry = failureRetryable(failure) && onRetry ? onRetry : undefined;
  return <ErrorBanner message={failureMessage(failure)} onRetry={retry ?? undefined} />;
}

const styles = StyleSheet.create({
  none: { height: 0 },
});
