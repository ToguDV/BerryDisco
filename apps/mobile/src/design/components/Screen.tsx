import { StyleSheet, View, type ViewProps } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { theme } from '../theme';

export type ScreenProps = ViewProps & {
  /** Screens inside the tab shell leave the bottom to the nav bar. */
  edges?: ('top' | 'bottom')[];
};

/** Route background. One surface, one top inset; the shell owns the bottom. */
export function Screen({ edges = ['top'], style, children, ...rest }: ScreenProps) {
  const insets = useSafeAreaInsets();
  return (
    <View
      {...rest}
      style={[
        styles.root,
        edges.includes('top') && { paddingTop: insets.top },
        edges.includes('bottom') && { paddingBottom: insets.bottom },
        style,
      ]}
    >
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.color.surface.canvas },
});
