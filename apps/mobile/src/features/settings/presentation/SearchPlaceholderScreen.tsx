/**
 * Search tab placeholder: one centred word, no field, no dead link.
 *
 * `GET /search` is reserved and unimplemented in v1 (`x-berry-milestone: M3`), so the tab names
 * the milestone instead of opening a control that cannot answer (`DESIGN.md` §4 screen 20).
 * The Flutter client put this widget in `settings_screen.dart`; it keeps the settings feature
 * folder here for the same reason — it belongs to a tab, not to a search feature that does not
 * exist yet.
 */

import { StyleSheet, View } from 'react-native';

import { AppBar, BerryText, Screen } from '@/design/components';
import { t } from '@/i18n';

export function SearchPlaceholderScreen() {
  return (
    <Screen>
      <AppBar title={t('common.search')} />
      <View style={styles.body}>
        <BerryText variant="titleMd" tone="secondary" center>
          {t('settings.searchPlaceholder')}
        </BerryText>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
