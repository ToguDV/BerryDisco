import { StyleSheet, View } from 'react-native';

import { theme } from '../theme';
import { BerryText } from './BerryText';
import { Icon, type IconRef } from '../Icon';

export type BadgeProps = {
  /** One word, the name of the state. `Already in library` is the duplicate state's name. */
  label?: string;
  tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'berry' | 'teal';
  icon?: IconRef;
  dot?: boolean;
};

const toneMap = {
  neutral: { text: theme.color.text.secondary, mark: undefined },
  success: { text: theme.color.semantic.success, mark: theme.color.semantic.success },
  warning: { text: theme.color.semantic.warning, mark: theme.color.semantic.warning },
  danger: { text: theme.color.semantic.danger, mark: theme.color.semantic.danger },
  info: { text: theme.color.semantic.info, mark: theme.color.semantic.info },
  berry: { text: theme.color.accent.berry[400], mark: theme.color.accent.berry[500] },
  teal: { text: theme.color.accent.teal[500], mark: theme.color.accent.teal[500] },
} as const;

/** Neutral pill; semantic tone lives in the dot/icon and the text, never in a filled pill. */
export function Badge({ label, tone = 'neutral', icon, dot = false }: BadgeProps) {
  const values = toneMap[tone];
  return (
    <View style={styles.badge} accessibilityLabel={label}>
      {dot ? <View style={[styles.dot, { backgroundColor: values.mark }]} /> : null}
      {icon ? <Icon name={icon} size={theme.size.icon.sm} color={values.text} /> : null}
      {label ? (
        <BerryText variant="labelMd" style={{ color: values.text }}>
          {label}
        </BerryText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    height: theme.component.badge.height,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space[1],
    paddingHorizontal: theme.component.badge.paddingX,
    borderRadius: theme.component.badge.radius,
    backgroundColor: theme.component.badge.bg,
    alignSelf: 'flex-start',
  },
  dot: { width: theme.space[1] + 2, height: theme.space[1] + 2, borderRadius: theme.radius.pill },
});
