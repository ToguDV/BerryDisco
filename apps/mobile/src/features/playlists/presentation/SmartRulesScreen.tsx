import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import type { RuleMatch, SmartRuleField, SmartRuleOp } from '@/api/smartRule';
import { failureOf, type ApiFailure } from '@/core/errors/apiFailure';
import { useFailureSurface } from '@/core/errors/failureSurface';
import {
  AppBar,
  BerryText,
  Button,
  Chip,
  FailureBanner,
  Icon,
  IconButton,
  ListRow,
  Screen,
  SectionLabel,
  Sheet,
  SkeletonRows,
  TextField,
} from '@/design/components';
import { theme, toneColor } from '@/design/theme';
import { formatCount } from '@/features/library/domain/format';
import { t } from '@/i18n';

import type { PlaylistSummary } from '../domain/entities';
import {
  changeDraft,
  draftFromRule,
  initialDraft,
  kindFor,
  opsFor,
  ruleFields,
  specFor,
  validateRule,
  type SmartRuleDraft,
} from '../domain/smartRules';
import type { PlaylistsRepository } from '../data/playlistsApiRepository';
import { playlistsRepository } from '../data/playlistService';
import { playlistsKeys } from './queryKeys';
import { SmartRulesEditor } from './smartRulesEditor';
import { FailureView } from './widgets/failureView';
import { matchModeLabel, opSymbol } from './widgets/smartRuleCopy';

export type SmartRulesScreenProps = {
  /** Null (or absent) when creating: `/playlists/new`. */
  playlistId?: string | null;
  repository?: PlaylistsRepository;
};

const MATCHES: readonly RuleMatch[] = ['all', 'any'];

/**
 * Smart rules (screen 23): the contract's closed field/operator vocabulary, one row per rule,
 * and the server's evaluated count for the playlist being edited.
 *
 * There is no dry-run route in v1 (`API.md` §13), so the count shown is the last evaluation the
 * server committed (`Playlist.itemCount`). A new smart playlist has nothing to evaluate yet and
 * no number is invented: the count appears after the first save, and every later read
 * re-evaluates it.
 */
export function SmartRulesScreen({
  playlistId = null,
  repository = playlistsRepository,
}: SmartRulesScreenProps) {
  const router = useRouter();
  const editing = playlistId !== null;
  const detail = useQuery<PlaylistSummary, ApiFailure>({
    queryKey: playlistsKeys.detail(playlistId ?? 'new'),
    queryFn: () => repository.playlist(playlistId ?? ''),
    enabled: editing,
  });

  const title = editing ? t('playlists.rules.title') : t('playlists.newSmartPlaylist');

  if (editing && detail.isPending) {
    return (
      <Screen>
        <AppBar title={title} onBack={() => router.back()} />
        <SkeletonRows count={8} />
      </Screen>
    );
  }
  if (editing && detail.error) {
    return (
      <Screen>
        <AppBar title={title} onBack={() => router.back()} />
        <FailureView failure={failureOf(detail.error)} onRetry={() => void detail.refetch()} />
      </Screen>
    );
  }

  const existing = editing ? detail.data : undefined;
  const rules = existing?.rules ?? null;
  const drafts: SmartRuleDraft[] =
    rules && rules.rules.length > 0 ? rules.rules.map(draftFromRule) : [initialDraft()];

  return (
    <SmartRulesForm
      key={playlistId ?? 'new'}
      playlistId={playlistId}
      repository={repository}
      initialName={existing?.name ?? ''}
      initialMatch={rules?.match ?? 'all'}
      initialDrafts={drafts}
      itemCount={existing ? existing.itemCount : null}
    />
  );
}

type FormProps = {
  playlistId: string | null;
  repository: PlaylistsRepository;
  initialName: string;
  initialMatch: RuleMatch;
  initialDrafts: readonly SmartRuleDraft[];
  /** The server's last evaluation, or null when nothing has been evaluated yet. */
  itemCount: number | null;
};

function SmartRulesForm({
  playlistId,
  repository,
  initialName,
  initialMatch,
  initialDrafts,
  itemCount,
}: FormProps) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const showFailure = useFailureSurface((state) => state.show);
  const [name, setName] = useState(initialName);
  const [match, setMatch] = useState<RuleMatch>(initialMatch);
  const [drafts, setDrafts] = useState<SmartRuleDraft[]>([...initialDrafts]);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const editor = useMemo(
    () =>
      new SmartRulesEditor({
        repository,
        onFailure: showFailure,
        onChanged: () => {
          void queryClient.invalidateQueries({ queryKey: playlistsKeys.all() });
        },
      }),
    [queryClient, repository, showFailure],
  );

  const isNew = playlistId === null;

  const save = useCallback(async () => {
    if (saving) return;
    setSaving(true);
    setFormError(null);
    const result = await editor.save({ playlistId, name, match, drafts });
    setSaving(false);
    if (result.playlist) {
      router.back();
      return;
    }
    if (result.error) setFormError(result.error);
  }, [drafts, editor, match, name, playlistId, router, saving]);

  const updateDraft = (index: number, next: SmartRuleDraft) => {
    setDrafts((current) => current.map((draft, position) => (position === index ? next : draft)));
  };

  return (
    <Screen>
      <FailureBanner />
      <AppBar
        title={isNew ? t('playlists.newSmartPlaylist') : t('playlists.rules.title')}
        onBack={() => router.back()}
        textAction={{
          label: t('playlists.actions.save'),
          busy: saving,
          onPress: () => void save(),
          testID: 'smart-rules-save',
        }}
      />
      <ScrollView
        testID="smart-rules-form"
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {isNew ? (
          <TextField
            label={t('playlists.actions.name')}
            value={name}
            onChangeText={setName}
            autoCapitalize="sentences"
            editable={!saving}
            testID="smart-rules-name"
          />
        ) : null}
        <View style={styles.matchRow}>
          {MATCHES.map((option) => (
            <Chip
              key={option}
              label={matchModeLabel(option)}
              selected={option === match}
              onPress={() => setMatch(option)}
              testID={`smart-rules-match-${option}`}
            />
          ))}
        </View>
        {drafts.map((draft, index) => (
          <View key={index} style={index > 0 ? styles.ruleSeparated : undefined}>
            <RuleRow
              index={index}
              draft={draft}
              removable={drafts.length > 1}
              onChange={(next) => updateDraft(index, next)}
              onRemove={() =>
                setDrafts((current) => current.filter((_entry, position) => position !== index))
              }
            />
          </View>
        ))}
        <View style={styles.addRow}>
          <Button
            label={t('playlists.rules.addRule')}
            variant="ghost"
            size="md"
            onPress={() => setDrafts((current) => [...current, initialDraft()])}
            testID="smart-rules-add"
          />
        </View>
        {formError ? (
          <BerryText variant="bodySm" tone="danger" style={styles.formError}>
            {formError}
          </BerryText>
        ) : null}
        {itemCount !== null ? (
          <SectionLabel
            title={t('playlists.rules.matches')}
            value={t('playlists.rules.matchCount', { count: formatCount(itemCount) })}
          />
        ) : null}
      </ScrollView>
    </Screen>
  );
}

type RuleRowProps = {
  index: number;
  draft: SmartRuleDraft;
  removable: boolean;
  onChange: (next: SmartRuleDraft) => void;
  onRemove: () => void;
};

function RuleRow({ index, draft, removable, onChange, onRemove }: RuleRowProps) {
  const error = validateRule(draft);
  const kind = kindFor(draft.field, draft.op);
  const choices = specFor(draft.field).choices ?? [];
  const opOptions = opsFor(draft.field).map((op) => ({ value: op, label: opSymbol(op) }));
  const fieldOptions = ruleFields.map((spec) => ({ value: spec.field, label: spec.label }));

  return (
    <View style={styles.rule} testID={`smart-rule-${index}`}>
      <View style={styles.ruleTop}>
        <View style={styles.fieldCell}>
          <PickerField
            label={t('playlists.rules.field')}
            value={draft.field}
            options={fieldOptions}
            onSelect={(field: SmartRuleField) => onChange(changeDraft(draft, { field }))}
            testID={`smart-rule-field-${index}`}
          />
        </View>
        <View style={styles.opCell}>
          <PickerField
            label={t('playlists.rules.operator')}
            value={draft.op}
            options={opOptions}
            onSelect={(op: SmartRuleOp) => onChange(changeDraft(draft, { op }))}
            testID={`smart-rule-op-${index}`}
          />
        </View>
        {removable ? (
          <IconButton
            icon="x"
            label={t('playlists.rules.removeRule')}
            size="md"
            onPress={onRemove}
            testID={`smart-rule-remove-${index}`}
          />
        ) : null}
      </View>
      {kind === 'choice' ? (
        <PickerField
          label={t('playlists.rules.value')}
          value={draft.value.toLowerCase()}
          options={choices.map((choice) => ({ value: choice, label: choice }))}
          onSelect={(value: string) => onChange(changeDraft(draft, { value }))}
          testID={`smart-rule-value-${index}`}
        />
      ) : (
        <TextField
          label={t('playlists.rules.value')}
          value={draft.value}
          onChangeText={(value) => onChange(changeDraft(draft, { value }))}
          keyboardType={kind === 'integer' ? 'number-pad' : 'default'}
          autoCapitalize="none"
          autoCorrect={false}
          testID={`smart-rule-value-${index}`}
        />
      )}
      {error ? (
        <BerryText variant="bodySm" tone="danger" style={styles.ruleError}>
          {error}
        </BerryText>
      ) : null}
    </View>
  );
}

type Option<T extends string> = { value: T; label: string };

/**
 * A compact pressable field that opens a `Sheet` list — the picker the app has, without a new
 * dependency. The picker's accessible name carries both halves so a screen reader reads the
 * current value, not just the label.
 */
function PickerField<T extends string>({
  label,
  value,
  options,
  onSelect,
  testID,
}: {
  label: string;
  value: T;
  options: readonly Option<T>[];
  onSelect: (value: T) => void;
  testID?: string;
}) {
  const [open, setOpen] = useState(false);
  const current = options.find((option) => option.value === value);
  return (
    <>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${current?.label ?? ''}`}
        onPress={() => setOpen(true)}
        style={({ pressed }) => [styles.picker, pressed && styles.pickerPressed]}
      >
        <BerryText variant="labelMd" tone="secondary">
          {label}
        </BerryText>
        <View style={styles.pickerRow}>
          <BerryText variant="bodyMd" numberOfLines={1} style={styles.pickerValue}>
            {current?.label ?? ''}
          </BerryText>
          <Icon name="chevron-down" size={theme.size.icon.sm} color={toneColor.tertiary} />
        </View>
      </Pressable>
      <Sheet visible={open} onDismiss={() => setOpen(false)} title={label}>
        {options.map((option) => (
          <ListRow
            key={option.value}
            title={option.label}
            onPress={() => {
              setOpen(false);
              onSelect(option.value);
            }}
            trailing={
              option.value === value ? (
                <Icon name="check" size={theme.size.icon.md} color={theme.color.accent.berry[400]} />
              ) : undefined
            }
            testID={testID ? `${testID}-option-${option.value}` : undefined}
          />
        ))}
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: theme.layout.mobile.screenGutter,
    paddingVertical: theme.space[3],
    gap: theme.space[3],
    paddingBottom: theme.space[8],
  },
  matchRow: { flexDirection: 'row', gap: theme.space[2] },
  rule: { gap: theme.space[2] },
  ruleSeparated: {
    marginTop: theme.space[3],
    paddingTop: theme.space[4],
    borderTopWidth: theme.borderWidth.hairline,
    borderTopColor: theme.color.border.subtle,
  },
  ruleTop: { flexDirection: 'row', alignItems: 'flex-end', gap: theme.space[2] },
  fieldCell: { flex: 4 },
  opCell: { flex: 3 },
  ruleError: { marginTop: theme.space[1] },
  picker: { gap: theme.space[1] },
  pickerPressed: { opacity: theme.opacity.pressedScrim },
  pickerRow: {
    marginTop: theme.space[2],
    height: theme.size.control.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space[2],
    paddingHorizontal: theme.space[3],
    borderRadius: theme.component.input.radius,
    borderWidth: theme.borderWidth.hairline,
    borderColor: theme.component.input.border,
    backgroundColor: theme.component.input.bg,
  },
  pickerValue: { flex: 1, minWidth: 0 },
  addRow: { flexDirection: 'row', justifyContent: 'flex-start' },
  formError: { marginTop: theme.space[2] },
});
