/**
 * Settings tab: server identity, the single account, and the two sign-out paths.
 *
 * Screen 17 of the inventory (`DESIGN.md` §4), a one-to-one port of
 * `settings_screen.dart`: a `ListView` of plain rows under three section headers, no cards and no
 * dividers. Every secondary line is data; nothing here explains the app (R1).
 *
 * The screen does not navigate. `app/_layout.tsx` owns "where is the user" and redirects a
 * signed-out session to `/login` (or `/connect` when no server is remembered), so a sign-out
 * needs no `<Redirect>` here and there is still exactly one description of the route.
 */

import { useRouter } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { useAuth } from '@/core/services';
import { failureMessage, failureOf, type ApiFailure } from '@/core/errors/apiFailure';
import { useMutationReplayRuntime } from '@/features/playlists/presentation/mutationReplayRuntime';
import {
  AppBar,
  BerryText,
  Button,
  DialogFrame,
  EmptyState,
  ErrorBanner,
  Icon,
  ListRow,
  Screen,
  SectionHeader,
  Skeleton,
  TextField,
  theme,
  toneColor,
} from '@/design/components';
import { ConfirmDialog } from '@/design/components/ConfirmDialog';
import { t } from '@/i18n';

import {
  serverInfoRepository,
  type ServerInfoRepository,
} from '../data/serverInfoRepository';
import {
  organiseRepository,
  type OrganisePlanSummary,
  type OrganiseRepository,
} from '../data/organiseRepository';
import { serverDescriptionLine } from '../domain/serverDescription';
import { useCapability } from './useCapability';
import { useServerInfo } from './useServerInfo';

/** The dialog names the move count and shows the first moves of the capped plan, as paths. */
const ORGANISE_DIALOG_ENTRY_LIMIT = 10;

export type SettingsScreenProps = {
  /** Injected by tests; the app passes the singleton wired to the API client. */
  repository?: ServerInfoRepository;
  organise?: OrganiseRepository;
};

export function SettingsScreen({
  repository = serverInfoRepository,
  organise = organiseRepository,
}: SettingsScreenProps) {
  const origin = useAuth((state) => state.server);
  const account = useAuth((state) => state.session?.account ?? null);
  const busy = useAuth((state) => state.busy);
  const signOut = useAuth((state) => state.signOut);
  const server = useServerInfo(origin, repository);
  // Queued playlist edits are pending work, and pending work is visible (DESIGN.md P6): the row
  // appears only while the queue is not empty, so a settled session shows no empty counter.
  const pendingEdits = useMutationReplayRuntime((state) => state.pending);
  const stats = useCapability('stats.detail', repository);
  const router = useRouter();
  // `ListTile(enabled:)` in the Flutter screen: a row with no account behind it does nothing.
  const canSignOut = !busy && account !== null;
  // Signing out is an access action, so it is a confirm, not a tap (DESIGN.md §2, §6.4). One
  // dialog instance per path: the two consequences differ, and the copy is fixed per scope.
  const [confirming, setConfirming] = useState<'device' | 'all' | null>(null);
  const [organisePlan, setOrganisePlan] = useState<OrganisePlanSummary | null>(null);
  const [organiseError, setOrganiseError] = useState<ApiFailure | null>(null);
  const [organisedEmpty, setOrganisedEmpty] = useState(false);
  const [organiseTyped, setOrganiseTyped] = useState('');
  const [organising, setOrganising] = useState(false);
  // Apply moves the user's files (AGENTS.md §2.6), so it sits behind the same typed gate as the
  // desktop (`DESIGN.md` §6): one tap on a confirm is not enough to rename a library.
  const organiseConfirmed =
    organiseTyped.trim().toUpperCase() === t('settings.organiseConfirmWord');
  const canOrganise = server.data?.capabilities.includes('library.organise') ?? false;

  function closeOrganise() {
    setOrganisePlan(null);
    setOrganiseTyped('');
    setOrganiseError(null);
  }

  async function openOrganise() {
    setOrganiseError(null);
    setOrganisedEmpty(false);
    try {
      const plan = await organise.plan();
      if (plan.moves === 0) {
        setOrganisedEmpty(true);
      } else {
        setOrganisePlan(plan);
      }
    } catch (error) {
      setOrganiseError(failureOf(error));
    }
  }

  async function confirmOrganise() {
    if (!organiseConfirmed || organising) return;
    setOrganising(true);
    setOrganiseError(null);
    try {
      await organise.apply();
      closeOrganise();
    } catch (error) {
      // The dialog stays open on failure: nothing moved, and the user is told so here,
      // with the typed word still in place for the Retry.
      setOrganiseError(failureOf(error));
    } finally {
      setOrganising(false);
    }
  }

  async function confirmSignOut() {
    const allDevices = confirming === 'all';
    await signOut(allDevices);
    setConfirming(null);
  }

  return (
    <Screen>
      <AppBar title={t('settings.title')} />
      <ScrollView contentContainerStyle={styles.list}>
        <SectionHeader title={t('common.server')} />
        <ServerIdentityRow origin={origin} server={server} />
        {server.data ? (
          <ListRow
            title={t('settings.capabilities')}
            leading={<Icon name="info" size={theme.size.icon.md} color={toneColor.tertiary} />}
            trailing={
              <BerryText variant="numericMd" tone="tertiary">
                {String(server.data.capabilities.length)}
              </BerryText>
            }
            testID="settings-capabilities"
          />
        ) : null}

        <SectionHeader title={t('settings.librarySection')} />
        <ListRow
          title={t('stats.title')}
          leading={
            <Icon
              name="clock"
              size={theme.size.icon.md}
              color={stats.available ? toneColor.tertiary : toneColor.disabled}
            />
          }
          onPress={stats.available ? () => router.push('/stats') : undefined}
          testID="settings-stats"
        />
        {canOrganise ? (
          <ListRow
            title={t('settings.organise')}
            leading={<Icon name="folder" size={theme.size.icon.md} color={toneColor.tertiary} />}
            onPress={() => void openOrganise()}
            testID="settings-organise"
          />
        ) : null}
        {organiseError && !organisePlan ? (
          <ErrorBanner
            message={failureMessage(organiseError)}
            onRetry={() => void openOrganise()}
          />
        ) : null}
        {organisedEmpty ? (
          <EmptyState icon="folder" title={t('settings.organised')} />
        ) : null}
        <ListRow
          title={t('downloads.title')}
          leading={<Icon name="hard-drive" size={theme.size.icon.md} color={toneColor.tertiary} />}
          onPress={() => router.push('/offline')}
          testID="settings-downloads"
        />

        <SectionHeader title={t('settings.accountSection')} />
        <ListRow
          title={account?.displayName ?? t('settings.signedOut')}
          secondary={account?.email}
          leading={<Icon name="user" size={theme.size.icon.md} color={toneColor.tertiary} />}
          testID="settings-account"
        />

        {pendingEdits > 0 ? (
          <>
            <SectionHeader title={t('settings.diagnosticsSection')} />
            <ListRow
              title={t('settings.pendingEdits')}
              leading={<Icon name="clock" size={theme.size.icon.md} color={toneColor.tertiary} />}
              trailing={
                <BerryText variant="numericMd" tone="tertiary">
                  {String(pendingEdits)}
                </BerryText>
              }
              testID="settings-pending-edits"
            />
          </>
        ) : null}

        <SectionHeader title={t('settings.sessionSection')} />
        <ListRow
          title={t('common.signOut')}
          leading={
            <Icon
              name="log-out"
              size={theme.size.icon.md}
              color={canSignOut ? toneColor.tertiary : toneColor.disabled}
            />
          }
          onPress={canSignOut ? () => setConfirming('device') : undefined}
          testID="settings-sign-out"
        />
        <ListRow
          title={t('settings.signOutAll')}
          leading={
            <Icon
              name="log-out"
              size={theme.size.icon.md}
              color={canSignOut ? toneColor.tertiary : toneColor.disabled}
            />
          }
          onPress={canSignOut ? () => setConfirming('all') : undefined}
          testID="settings-sign-out-all"
        />
      </ScrollView>

      <DialogFrame
        visible={organisePlan !== null && organisePlan.moves > 0}
        title={t('settings.organise')}
        busy={organising}
        onCancel={closeOrganise}
        testID="settings-organise-dialog"
      >
        <BerryText variant="bodyMd" tone="secondary" style={styles.dialogBody}>
          {t('settings.organiseBody', { moves: organisePlan?.moves ?? 0 })}
        </BerryText>
        <View style={styles.organiseEntries} testID="settings-organise-entries">
          {organisePlan?.entries.slice(0, ORGANISE_DIALOG_ENTRY_LIMIT).map((entry) => (
            <View key={entry.trackId} style={styles.organiseEntry}>
              <BerryText variant="numericMd" tone="tertiary" numberOfLines={2}>
                {entry.from}
              </BerryText>
              <BerryText variant="numericMd" numberOfLines={2}>
                {entry.to}
              </BerryText>
            </View>
          ))}
        </View>
        {organiseError ? (
          <ErrorBanner
            message={failureMessage(organiseError)}
            onRetry={() => void confirmOrganise()}
          />
        ) : null}
        <TextField
          label={t('settings.organiseTypeLabel')}
          value={organiseTyped}
          onChangeText={setOrganiseTyped}
          placeholder={t('settings.organiseConfirmWord')}
          autoCapitalize="characters"
          autoComplete="off"
          autoCorrect={false}
          testID="settings-organise-input"
        />
        <View style={styles.dialogActions}>
          <Button
            label={t('common.cancel')}
            variant="ghost"
            size="md"
            onPress={closeOrganise}
            disabled={organising}
          />
          <Button
            label={t('settings.organiseConfirm')}
            variant="destructive"
            size="md"
            busy={organising}
            onPress={() => void confirmOrganise()}
            disabled={!organiseConfirmed}
            testID="settings-organise-confirm"
          />
        </View>
      </DialogFrame>
      <ConfirmDialog
        visible={confirming === 'device'}
        title={t('settings.signOutDeviceTitle')}
        body={t('settings.signOutDeviceBody')}
        cancelLabel={t('common.cancel')}
        confirmLabel={t('common.signOut')}
        busy={busy}
        onCancel={() => setConfirming(null)}
        onConfirm={() => void confirmSignOut()}
        testID="settings-sign-out-dialog"
        confirmTestID="settings-sign-out-confirm"
      />
      <ConfirmDialog
        visible={confirming === 'all'}
        title={t('settings.signOutAll')}
        body={t('settings.signOutAllBody')}
        cancelLabel={t('common.cancel')}
        confirmLabel={t('common.signOut')}
        busy={busy}
        onCancel={() => setConfirming(null)}
        onConfirm={() => void confirmSignOut()}
        testID="settings-sign-out-all-dialog"
        confirmTestID="settings-sign-out-all-confirm"
      />
    </Screen>
  );
}

/**
 * The server row, with a skeleton in the secondary slot while `/server/info` is in flight.
 *
 * `ListRow`'s secondary line is a string, so this one row lays itself out with the same tokens
 * (64 dp row, 16 dp gutter, 56 dp leading slot, `title-sm` over one data line) instead of
 * growing a node-valued prop on a shared component for a single caller. On failure there is no
 * secondary line at all: no banner, no retry — the Flutter screen did the same.
 */
function ServerIdentityRow(props: {
  origin: string | null;
  server: ReturnType<typeof useServerInfo>;
}) {
  const { origin, server } = props;
  return (
    <View style={styles.row} testID="settings-server">
      <View style={styles.leading}>
        <Icon name="server" size={theme.size.icon.md} color={toneColor.tertiary} />
      </View>
      <View style={styles.body}>
        <BerryText variant="titleSm" numberOfLines={1}>
          {origin ?? t('settings.notConnected')}
        </BerryText>
        {server.loading ? (
          <View testID="settings-server-loading">
            <Skeleton width={theme.space[20]} height={theme.space[3]} />
          </View>
        ) : server.data ? (
          <BerryText variant="numericMd" tone="tertiary" numberOfLines={1}>
            {serverDescriptionLine(server.data)}
          </BerryText>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  list: { paddingBottom: theme.space[8] },
  row: {
    minHeight: theme.layout.mobile.rowHeight,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: theme.layout.mobile.screenGutter,
    paddingVertical: theme.space[1],
    gap: theme.space[3],
  },
  leading: { width: theme.size.artwork.row, alignItems: 'center', justifyContent: 'center' },
  body: { flex: 1, minWidth: 0, gap: theme.space[1] },
  dialogBody: { marginTop: theme.space[2] },
  organiseEntries: { gap: theme.space[3] },
  organiseEntry: { gap: theme.space[1] },
  dialogActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: theme.space[2],
  },
});
