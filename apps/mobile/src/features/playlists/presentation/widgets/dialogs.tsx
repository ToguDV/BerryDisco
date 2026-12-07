import { StyleSheet, View } from 'react-native';

import { Button, TextField } from '@/design/components';
import {
  ConfirmDialog as DesignConfirmDialog,
  DialogFrame,
  type ConfirmDialogProps,
} from '@/design/components/ConfirmDialog';
import { theme } from '@/design/theme';
import { t } from '@/i18n';

/**
 * The dialog a playlist screen needs, on the one Android modal the design system allows
 * (`DESIGN_SYSTEM` §7.11): title, data only, actions right-aligned, Cancel on the safe side.
 *
 * It is controlled: the screen owns the field text, so a parent re-render cannot silently reset a
 * half-typed name and a failed save can leave the dialog open with what was typed.
 *
 * The confirm is not playlist-specific — Settings confirms a sign-out with the same card — so it
 * lives in `@/design/components/ConfirmDialog`. The wrapper below exists only to keep the ids the
 * playlist screen and its test already address.
 */

export type { ConfirmDialogProps };

/** The shared confirm, with the playlist screen's established test ids. */
export function ConfirmDialog(props: ConfirmDialogProps) {
  return (
    <DesignConfirmDialog
      testID="playlist-confirm-dialog"
      confirmTestID="playlist-confirm-delete"
      {...props}
    />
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
  saveLabel = t('playlists.actions.save'),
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
          label={t('playlists.actions.name')}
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
        <Button
          label={t('common.cancel')}
          variant="ghost"
          size="md"
          onPress={onCancel}
          disabled={busy}
        />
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

const styles = StyleSheet.create({
  body: { gap: theme.space[4] },
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: theme.space[2],
  },
});
