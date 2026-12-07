import { Redirect } from 'expo-router';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { useAuth } from '@/core/services';
import { theme } from '@/design/theme';
import { BerryText } from '@/design/components';
import { t } from '@/i18n';

/** The cold-start gate: restoring → word only, then connect/login/library. */
export default function Index() {
  const phase = useAuth((state) => state.phase);
  const server = useAuth((state) => state.server);

  if (phase === 'restoring') {
    return (
      <View style={styles.center}>
        <BerryText variant="titleLg" tone="secondary">
          {t('common.appName')}
        </BerryText>
        <ActivityIndicator
          accessibilityLabel={t('common.loading')}
          size="small"
          color={theme.color.text.tertiary}
          style={styles.spinner}
        />
      </View>
    );
  }
  if (phase === 'signedIn') return <Redirect href="/library" />;
  return <Redirect href={server ? '/login' : '/connect'} />;
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.color.surface.canvas },
  spinner: { marginTop: theme.space[6] },
});
