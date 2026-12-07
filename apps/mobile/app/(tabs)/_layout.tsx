// `Tabs` re-exported from `expo-router` is deprecated in SDK 58 in favour of this path; both
// resolve to the JavaScript bottom-tab navigator, which is the one that takes a `tabBar`.
import { Tabs } from 'expo-router/js-tabs';

import { theme } from '@/design/theme';
import { t } from '@/i18n';

/**
 * The four destinations. They are a tab navigator, not a `Slot` plus `router.replace`, so each
 * tab stays mounted after its first visit: that is how its filter and its scroll offset survive
 * a switch for the session (`DESIGN.md`:268), and how Back pops a detail instead of leaving the
 * app (`:557`).
 *
 * No bar is rendered here. The 72 dp bar belongs to the root shell, below the mini player
 * (`DESIGN.md` §3.2, `:250`); a bar inside this navigator would sit between the content and the
 * mini player, and two bars would be two answers to "which tab is active". The shell's
 * `BottomNav` is this navigator's tab bar: it navigates to the same routes with `navigate`.
 */
export default function TabsLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: theme.color.surface.canvas },
      }}
      tabBar={() => null}
      // A tab that has been visited keeps its view, so returning to it restores the list
      // position rather than the top of it (`DESIGN.md`:268). Unvisited tabs still mount lazily.
      detachInactiveScreens={false}
    >
      <Tabs.Screen name="library" options={{ title: t('library.title') }} />
      <Tabs.Screen name="search" options={{ title: t('common.search') }} />
      <Tabs.Screen name="playlists" options={{ title: t('playlists.title') }} />
      <Tabs.Screen name="settings" options={{ title: t('settings.title') }} />
    </Tabs>
  );
}
