import { StyleSheet, View } from 'react-native';

import { theme } from '../theme';

/** A 1 px `border.subtle` rule. The hairline is a token; the 1 is not written here. */
export function Divider() {
  return <View style={styles.rule} />;
}

const styles = StyleSheet.create({
  rule: {
    height: theme.borderWidth.hairline,
    backgroundColor: theme.color.border.subtle,
  },
});
