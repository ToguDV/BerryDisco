import type { ReactNode } from 'react';
import { Modal, Pressable, StyleSheet, View, type DimensionValue } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { theme } from '../theme';
import { BerryText } from './BerryText';

export type SheetProps = {
  visible: boolean;
  onDismiss?: () => void;
  /** Title is optional: the upload sheet has one, a pure list sheet may not. */
  title?: string;
  children: ReactNode;
  testID?: string;
  /** A destructive sheet does not dismiss on scrim tap (DESIGN_SYSTEM §7.11). */
  dismissOnScrim?: boolean;
  /**
   * A sheet that owns the whole task (upload) is 90 % tall even when it is empty, so its empty
   * state sits where the rows will; a picker sheet is content-sized.
   */
  height?: DimensionValue;
};

/**
 * Android bottom sheet: full-bleed, top radius `xl`, 36×4 handle 12 dp below the top, at most
 * 90 % of the screen height, safe-area bottom padding. No drag physics — the mockup has none
 * and a gesture that cannot be tested on this host is a promise we cannot keep.
 */
export function Sheet({
  visible,
  onDismiss,
  title,
  children,
  testID,
  dismissOnScrim = true,
  height,
}: SheetProps) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onDismiss} statusBarTranslucent>
      <View style={styles.root} testID={testID}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close"
          style={styles.scrim}
          onPress={dismissOnScrim ? onDismiss : undefined}
        />
        <View style={[styles.sheet, height === undefined ? null : { height }, { paddingBottom: insets.bottom }]}>
          <View style={styles.handle} />
          {title ? (
            <View style={styles.titleRow}>
              <View style={styles.titleText}>
                <BerryText variant="titleMd">{title}</BerryText>
              </View>
            </View>
          ) : null}
          {children}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end' },
  scrim: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: theme.color.scrim.modal,
  },
  sheet: {
    maxHeight: '90%',
    backgroundColor: theme.color.surface.raised,
    borderTopLeftRadius: theme.radius.xl,
    borderTopRightRadius: theme.radius.xl,
    paddingTop: theme.space[2],
  },
  handle: {
    alignSelf: 'center',
    width: theme.layout.mobile.sheetHandleWidth,
    height: theme.layout.mobile.sheetHandleHeight,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.color.border.strong,
    marginBottom: theme.space[3],
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: theme.layout.mobile.screenGutter,
    paddingBottom: theme.space[2],
  },
  titleText: { flex: 1 },
});
