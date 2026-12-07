import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon, type IconRef } from '../Icon';
import { theme } from '../theme';
import { BerryText } from './BerryText';

export type NavTab = {
  key: string;
  label: string;
  icon: IconRef;
};

export type BottomNavProps = {
  tabs: NavTab[];
  active: string;
  onSelect: (key: string) => void;
};

/**
 * 72 dp, four destinations, icon 24 above a `label-xs`. The bar is `surface.sunken` and does
 * not float, blur or lift (no gradients, no glass: DESIGN.md R3).
 */
export function BottomNav({ tabs, active, onSelect }: BottomNavProps) {
  const insets = useSafeAreaInsets();
  return (
    <View
      accessibilityRole="tablist"
      style={[
        styles.bar,
        { height: theme.layout.mobile.bottomNavHeight + insets.bottom, paddingBottom: insets.bottom },
      ]}
    >
      {tabs.map((tab) => {
        const selected = tab.key === active;
        return (
          <Pressable
            key={tab.key}
            accessibilityRole="tab"
            accessibilityLabel={tab.label}
            accessibilityState={{ selected }}
            onPress={() => onSelect(tab.key)}
            style={({ pressed }) => [styles.tab, pressed && styles.pressed]}
          >
            <Icon
              name={tab.icon}
              size={theme.size.icon.lg}
              color={selected ? theme.color.accent.berry[500] : theme.color.text.tertiary}
              style={styles.icon}
            />
            <BerryText
              variant="labelXs"
              style={{ color: selected ? theme.color.accent.berry[500] : theme.color.text.tertiary }}
            >
              {tab.label}
            </BerryText>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    backgroundColor: theme.color.surface.sunken,
    borderTopWidth: theme.borderWidth.hairline,
    borderTopColor: theme.color.border.subtle,
  },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: theme.space[1] },
  icon: { marginBottom: theme.space[1] },
  pressed: { backgroundColor: theme.color.surface.raised },
});
