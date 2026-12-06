import { Slot, usePathname, useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { FailureBanner } from '@/design/components';
import { theme } from '@/design/theme';
import { BottomNav } from '@/design/components/BottomNav';
import { MiniPlayer } from '@/features/player/presentation/MiniPlayer';

const TABS = [
  { key: 'library', label: 'Library', icon: 'disc' },
  { key: 'search', label: 'Search', icon: 'search' },
  { key: 'playlists', label: 'Playlists', icon: 'list-music' },
  { key: 'settings', label: 'Settings', icon: 'sliders' },
] as const;

function activeTab(pathname: string): string {
  if (pathname.startsWith('/search')) return 'search';
  if (pathname.startsWith('/playlists') || pathname.startsWith('/collections')) return 'playlists';
  if (pathname.startsWith('/settings')) return 'settings';
  return 'library';
}

/**
 * The Android shell: failure banner, the routed screen, the mini player, then the 72 dp bar.
 * Everything above the bar scrolls; the bar never moves.
 */
export default function TabsLayout() {
  const pathname = usePathname();
  const router = useRouter();
  return (
    <View style={styles.root}>
      <FailureBanner />
      <View style={styles.content}>
        <Slot />
      </View>
      <MiniPlayer />
      <BottomNav
        tabs={[...TABS]}
        active={activeTab(pathname)}
        onSelect={(key) => router.replace(`/${key}`)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.color.surface.canvas },
  content: { flex: 1 },
});
