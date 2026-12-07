import { StyleSheet, View } from 'react-native';

import { theme } from '../theme';
import { BerryText } from './BerryText';
import { Button } from './Button';
import { Icon } from '../Icon';

export type ErrorBannerProps = {
  message: string;
  onRetry?: () => void;
};

/** One line, one icon, an optional Retry. Never dismissible by itself: it names a state. */
export function ErrorBanner({ message, onRetry }: ErrorBannerProps) {
  return (
    <View accessibilityRole="alert" style={styles.banner}>
      <Icon name="alert-circle" size={theme.size.icon.md} color={theme.color.semantic.danger} />
      <BerryText variant="bodyMd" style={styles.message} numberOfLines={2}>
        {message}
      </BerryText>
      {onRetry ? (
        <Button label="Retry" variant="ghost" size="md" onPress={onRetry} style={styles.action} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space[3],
    paddingHorizontal: theme.layout.mobile.screenGutter,
    paddingVertical: theme.space[3],
    backgroundColor: theme.color.surface.raised,
    borderBottomWidth: theme.borderWidth.hairline,
    borderBottomColor: theme.color.border.subtle,
  },
  message: { flex: 1, minWidth: 0 },
  action: { paddingHorizontal: theme.space[2] },
});
