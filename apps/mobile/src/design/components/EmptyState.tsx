import { StyleSheet, View } from 'react-native';

import { Icon, type IconRef } from '../Icon';
import { theme } from '../theme';
import { BerryText } from './BerryText';

export type EmptyStateProps = {
  icon: IconRef;
  /** At most three words (`DESIGN_SYSTEM` §7.12). */
  title: string;
  action?: React.ReactNode;
};

/** One 32 dp glyph, one short title, at most one action. No body copy, ever. */
export function EmptyState({ icon, title, action }: EmptyStateProps) {
  return (
    <View style={styles.wrap}>
      <Icon name={icon} size={theme.size.icon.xl} color={theme.color.text.tertiary} />
      <BerryText variant="titleMd" tone="secondary" center>
        {title}
      </BerryText>
      {action}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: theme.space[6],
    gap: theme.space[4],
  },
});
