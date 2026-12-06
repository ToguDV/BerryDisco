import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { theme } from '../theme';
import { BerryText } from './BerryText';

/** A 16 dp spinner before the unchanged label; the button keeps its width. */
export function BusyLabel({ label, tone = 'primary' }: { label: string; tone?: 'primary' | 'onAccent' }) {
  return (
    <View style={styles.row}>
      <ActivityIndicator size="small" color={theme.color.text.primary} />
      <BerryText variant="labelMd" tone={tone}>
        {label}
      </BerryText>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: theme.space[2] },
});
