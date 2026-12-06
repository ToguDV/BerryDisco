import { StyleSheet, View } from 'react-native';

import { theme } from '../theme';
import { BerryText } from './BerryText';

export type SectionHeaderProps = { title: string };

/** Section eyebrow: `label-xs` (uppercase comes from the token), 16 dp gutter. */
export function SectionHeader({ title }: SectionHeaderProps) {
  return (
    <View style={styles.wrap} accessibilityRole="header">
      <BerryText variant="labelXs" tone="tertiary">
        {title}
      </BerryText>
    </View>
  );
}

/** An eyebrow and a data value on one line (smart-rules "Matches · 42 tracks"). */
export function SectionLabel({ title, value }: { title: string; value: string }) {
  return (
    <View style={styles.row}>
      <BerryText variant="labelXs" tone="tertiary">
        {title}
      </BerryText>
      <BerryText variant="numericMd" tone="secondary">
        {value}
      </BerryText>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    paddingLeft: theme.layout.mobile.screenGutter,
    paddingRight: theme.layout.mobile.screenGutter,
    paddingTop: theme.space[4],
    paddingBottom: theme.space[2],
  },
  row: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: theme.space[2],
    paddingLeft: theme.layout.mobile.screenGutter,
    paddingRight: theme.layout.mobile.screenGutter,
    paddingTop: theme.space[4],
    paddingBottom: theme.space[2],
  },
});
