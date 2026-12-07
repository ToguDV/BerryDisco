import { Pressable, StyleSheet } from 'react-native';

import { theme } from '../theme';
import { BerryText } from './BerryText';
import { Icon } from '../Icon';

export type ChipProps = {
  label: string;
  selected?: boolean;
  onPress?: () => void;
  testID?: string;
};

/** Interactive filter chip: 32 dp, pill, selected = overlay fill + berry.400 border + check. */
export function Chip({ label, selected = false, onPress, testID }: ChipProps) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.chip,
        selected && styles.selected,
        pressed && styles.pressed,
      ]}
    >
      {selected ? (
        <Icon name="check" size={theme.size.icon.sm} color={theme.color.accent.berry[400]} style={styles.check} />
      ) : null}
      <BerryText variant="labelMd" tone={selected ? 'primary' : 'secondary'}>
        {label}
      </BerryText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    height: theme.size.control.md - theme.space[1],
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: theme.space[3],
    borderRadius: theme.radius.pill,
    borderWidth: theme.borderWidth.hairline,
    borderColor: theme.color.border.strong,
  },
  selected: {
    backgroundColor: theme.color.surface.overlay,
    borderColor: theme.color.accent.berry[400],
  },
  check: { marginRight: theme.space[2] },
  pressed: { backgroundColor: theme.color.surface.raised },
});
