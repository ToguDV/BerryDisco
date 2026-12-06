import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { theme } from '@/design/theme';

/**
 * The first-run column: one centred card on an empty canvas (`DESIGN.md` §5.1).
 *
 * Flutter did this with `Center` + `SingleChildScrollView` + `ConstrainedBox(maxWidth:
 * desktopContentMaxWidth / 3)`. The 480 dp maximum is therefore derived from the token, not
 * written down: 1440 / 3. The gutter is the mobile screen gutter, the same 16 dp.
 */
const columnMaxWidth = theme.layout.desktop.contentMaxWidth / 3;

export type AuthPaneProps = { children: ReactNode };

export function AuthPane({ children }: AuthPaneProps) {
  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      <View style={styles.column}>{children}</View>
    </ScrollView>
  );
}

/**
 * One token-sized vertical gap. The Flutter screens spaced their children with
 * `SizedBox(height: BerrySpace.sN)` (8/6/4/3/2), and the rhythm is part of the design, so it is
 * named here instead of being folded into a uniform `gap`.
 */
export function Gap({ size }: { size: 2 | 3 | 4 | 6 | 8 }) {
  return <View style={{ height: theme.space[size] }} />;
}

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  content: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: theme.layout.mobile.screenGutter,
  },
  column: { width: '100%', maxWidth: columnMaxWidth, alignSelf: 'center' },
});
