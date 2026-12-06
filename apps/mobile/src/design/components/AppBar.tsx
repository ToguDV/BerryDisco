import { StyleSheet, View } from 'react-native';

import { theme } from '../theme';
import { BerryText } from './BerryText';
import { Button } from './Button';
import { IconButton } from './IconButton';
import type { LucideIcon } from 'lucide-react-native';

export type AppBarAction = {
  icon: LucideIcon;
  label: string;
  onPress: () => void;
  disabled?: boolean;
};

export type AppBarProps = {
  title?: string;
  /** `eyebrow` renders `label-xs` uppercase, for a context that is not a title. */
  titleVariant?: 'title' | 'eyebrow';
  centerTitle?: boolean;
  /** A text action in the bar (`Save`, `Done`). At most one, per DESIGN_SYSTEM §7.1. */
  textAction?: {
    label: string;
    onPress: () => void;
    disabled?: boolean;
    busy?: boolean;
    testID?: string;
  };
  /** A back chevron, rendered as the leading action. */
  onBack?: () => void;
  backLabel?: string;
  /** Leading control instead of a back arrow (e.g. the player's collapse chevron). */
  leading?: AppBarAction;
  actions?: AppBarAction[];
};

/**
 * The Android top bar: 56 dp, one `title-lg` line, actions on the right.
 * No shadow, no border, no centred title — the mockup has none of those.
 */
export function AppBar({
  title,
  titleVariant = 'title',
  centerTitle = false,
  textAction,
  onBack,
  backLabel = 'Back',
  leading,
  actions = [],
}: AppBarProps) {
  return (
    <View style={styles.bar} accessibilityRole="header">
      {onBack ? (
        <IconButton
          icon="chevron-left"
          label={backLabel}
          onPress={onBack}
          size="lg"
          style={styles.leading}
        />
      ) : null}
      {leading ? (
        <IconButton
          icon={leading.icon}
          label={leading.label}
          onPress={leading.onPress}
          size="lg"
          style={styles.leading}
        />
      ) : onBack ? null : (
        <View style={styles.leadingSpacer} />
      )}
      <BerryText
        variant={titleVariant === 'eyebrow' ? 'labelXs' : 'titleLg'}
        tone={titleVariant === 'eyebrow' ? 'tertiary' : 'primary'}
        numberOfLines={1}
        center={centerTitle}
        style={styles.title}
      >
        {title ?? ''}
      </BerryText>
      <View style={styles.actions}>
        {textAction ? (
          <Button
            label={textAction.label}
            variant="ghost"
            size="md"
            busy={textAction.busy}
            disabled={textAction.disabled}
            onPress={textAction.onPress}
            testID={textAction.testID}
          />
        ) : null}
        {actions.map((action) => (
          <IconButton
            key={action.label}
            icon={action.icon}
            label={action.label}
            onPress={action.onPress}
            size="lg"
            disabled={action.disabled}
          />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    height: theme.layout.mobile.appbarHeight,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: theme.space[1],
    backgroundColor: theme.color.surface.canvas,
  },
  leading: { marginLeft: theme.space[0] },
  leadingSpacer: { width: theme.space[4] },
  title: { flex: 1, minWidth: 0 },
  actions: { flexDirection: 'row', alignItems: 'center' },
});
