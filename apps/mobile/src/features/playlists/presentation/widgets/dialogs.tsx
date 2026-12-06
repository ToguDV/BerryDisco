import type { ReactNode } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';

import { BerryText, Button, TextField } from '@/design/components';
import { theme } from '@/design/theme';

/**
 * The two dialogs a playlist screen needs, on the one Android modal the design system allows
 * (`DESIGN_SYSTEM` §7.11): title, data only, actions right-aligned, Cancel on the safe side.
 *
 * They are controlled: the screen owns the field text, so a parent re-render cannot silently
 * reset a half-typed name and a failed save can leave the dialog open with what was typed.
 */

type FrameProps = {
  visible: boolean;
  title: string;
  busy?: boolean;
  onCancel: () => void;
  children: ReactNode;
  testID?: string;
};

function DialogFrame({ visible, title, busy = false, onCancel, children, testID }: FrameProps) {
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onCancel}
      statusBarTranslucent
    >
      <View style={styles.root} testID={testID}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close"
          style={styles.scrim}
          onPress={busy ? undefined : onCancel}
        />
        <View style={styles.card}>
          <BerryText variant="titleMd" numberOfLines={2}>
            {title}
          </BerryText>
          {children}
        </View>
      </View>
    </Modal>
  );
}

export type NameDialogProps = {
  visible: boolean;
  title: string;
  value: string;
  onChangeText: (value: string) => void;
  onCancel: () => void;
  onSave: () => void;
  busy?: boolean;
  saveLabel?: string;
};

/** A name field and the two actions. `Save` is unavailable while the field is empty. */
export function NameDialog({
  visible,
  title,
  value,
  onChangeText,
  onCancel,
  onSave,
  busy = false,
  saveLabel = 'Save',
}: NameDialogProps) {
  return (
    <DialogFrame
      visible={visible}
      title={title}
      busy={busy}
      onCancel={onCancel}
      testID="playlist-name-dialog"
    >
      <View style={styles.body}>
        <TextField
          label="Name"
          value={value}
          onChangeText={onChangeText}
          autoFocus
          editable={!busy}
          autoCapitalize="sentences"
          returnKeyType="done"
          onSubmitEditing={onSave}
          testID="playlist-name-field"
        />
      </View>
      <View style={styles.actions}>
        <Button label="Cancel" variant="ghost" size="md" onPress={onCancel} disabled={busy} />
        <Button
          label={saveLabel}
          size="md"
          busy={busy}
          disabled={value.trim().length === 0}
          onPress={onSave}
          testID="playlist-name-save"
        />
      </View>
    </DialogFrame>
  );
}

export type ConfirmDialogProps = {
  visible: boolean;
  title: string;
  /** One data line. Never an explanation, never a restatement of the title. */
  body: string;
  onCancel: () => void;
  onConfirm: () => void;
  busy?: boolean;
  cancelLabel?: string;
  confirmLabel?: string;
};

export function ConfirmDialog({
  visible,
  title,
  body,
  onCancel,
  onConfirm,
  busy = false,
  cancelLabel = 'Keep',
  confirmLabel = 'Delete',
}: ConfirmDialogProps) {
  return (
    <DialogFrame
      visible={visible}
      title={title}
      busy={busy}
      onCancel={onCancel}
      testID="playlist-confirm-dialog"
    >
      <BerryText variant="bodyMd" tone="secondary" style={styles.bodyText}>
        {body}
      </BerryText>
      <View style={styles.actions}>
        <Button label={cancelLabel} variant="ghost" size="md" onPress={onCancel} disabled={busy} />
        <Button
          label={confirmLabel}
          variant="destructive"
          size="md"
          busy={busy}
          onPress={onConfirm}
          testID="playlist-confirm-delete"
        />
      </View>
    </DialogFrame>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  scrim: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: theme.color.scrim.modal,
  },
  card: {
    width: '100%',
    // `DESIGN_SYSTEM` §7.11: a modal is 560 wide at most; on a phone the gutters decide.
    maxWidth: 560,
    marginHorizontal: theme.space[4],
    padding: theme.space[6],
    gap: theme.space[4],
    borderRadius: theme.radius.lg,
    borderWidth: theme.borderWidth.hairline,
    borderColor: theme.color.border.subtle,
    backgroundColor: theme.color.surface.overlay,
  },
  body: { gap: theme.space[4] },
  bodyText: { marginTop: theme.space[2] },
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: theme.space[2],
  },
});
