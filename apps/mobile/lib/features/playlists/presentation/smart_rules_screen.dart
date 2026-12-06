import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/json/smart_rule.dart';
import '../../../design/tokens.g.dart';
import '../../library/domain/format.dart';
import '../domain/playlist_entities.dart';
import '../domain/smart_rules.dart';
import 'playlists_providers.dart';
import 'smart_rules_editor.dart';
import 'widgets/smart_rules_summary.dart';

/// The rules form: the contract's closed field/operator vocabulary, one row per
/// rule, and the server's evaluated count for the playlist being edited.
///
/// There is no dry-run route in v1 (`docs/api/API.md` §13), so the count shown is
/// the last evaluation the server committed (`Playlist.itemCount`). For a new smart
/// playlist there is nothing to evaluate yet and no number is invented: the count
/// appears after the first save, and every later read re-evaluates it.
class SmartRulesScreen extends ConsumerStatefulWidget {
  const SmartRulesScreen({this.playlistId, super.key});

  /// Null when creating.
  final String? playlistId;

  @override
  ConsumerState<SmartRulesScreen> createState() => _SmartRulesScreenState();
}

class _SmartRulesScreenState extends ConsumerState<SmartRulesScreen> {
  late RuleMatch _match;
  late List<SmartRuleDraft> _drafts;
  late final TextEditingController _nameController;
  int? _evaluatedCount;
  String? _formError;
  bool _saving = false;

  bool get _isNew => widget.playlistId == null;

  @override
  void initState() {
    super.initState();
    final existing = widget.playlistId == null
        ? null
        : ref.read(playlistDetailProvider(widget.playlistId!)).value;
    _match = existing?.rules?.match ?? RuleMatch.all;
    _drafts = existing?.rules?.rules.isEmpty ?? true
        ? <SmartRuleDraft>[SmartRuleDraft.initial()]
        : <SmartRuleDraft>[
            for (final rule in existing!.rules!.rules)
              SmartRuleDraft.fromRule(rule),
          ];
    _nameController = TextEditingController(text: existing?.name ?? '');
    _evaluatedCount = existing?.itemCount;
  }

  @override
  void dispose() {
    _nameController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: Text(_isNew ? 'New smart playlist' : 'Rules'),
        actions: [
          TextButton(
            onPressed: _saving ? null : _save,
            child: Text(_saving ? 'Saving…' : 'Save'),
          ),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.symmetric(
          horizontal: BerryLayout.mobileScreenGutter,
          vertical: BerrySpace.s3,
        ),
        children: [
          if (_isNew)
            TextField(
              controller: _nameController,
              style: BerryTypography.bodyMd,
              decoration: const InputDecoration(labelText: 'Name'),
              textCapitalization: TextCapitalization.sentences,
            ),
          if (_isNew) const SizedBox(height: BerrySpace.s4),
          Row(
            children: [
              for (final match in RuleMatch.values)
                Padding(
                  padding: const EdgeInsets.only(right: BerrySpace.s2),
                  child: ChoiceChip(
                    label: Text(match.label),
                    selected: match == _match,
                    onSelected: (_) => setState(() => _match = match),
                    backgroundColor: BerryColor.surfaceDefault,
                    selectedColor: BerryColor.surfaceSelected,
                    labelStyle: BerryTypography.labelMd.copyWith(
                      color: match == _match
                          ? BerryColor.textPrimary
                          : BerryColor.textSecondary,
                    ),
                    side: const BorderSide(color: BerryColor.borderSubtle),
                    shape: const StadiumBorder(),
                    showCheckmark: false,
                  ),
                ),
            ],
          ),
          const SizedBox(height: BerrySpace.s3),
          for (var index = 0; index < _drafts.length; index++)
            _RuleRow(
              key: ValueKey<int>(index),
              draft: _drafts[index],
              onChanged: (next) => setState(() => _drafts[index] = next),
              onRemove: _drafts.length == 1
                  ? null
                  : () => setState(() => _drafts.removeAt(index)),
            ),
          const SizedBox(height: BerrySpace.s2),
          Align(
            alignment: Alignment.centerLeft,
            child: TextButton.icon(
              onPressed: () =>
                  setState(() => _drafts.add(SmartRuleDraft.initial())),
              icon: const Icon(Icons.add, size: BerrySize.iconMd),
              label: const Text('Add rule'),
            ),
          ),
          if (_formError != null) ...[
            const SizedBox(height: BerrySpace.s2),
            Text(
              _formError!,
              style: BerryTypography.bodySm.copyWith(
                color: BerryColor.semanticDanger,
              ),
            ),
          ],
          if (_evaluatedCount != null) ...[
            const SizedBox(height: BerrySpace.s4),
            SectionLabel(
              label: 'Matches',
              value: '${formatCount(_evaluatedCount!)} tracks',
            ),
          ],
        ],
      ),
    );
  }

  Future<void> _save() async {
    final editor = ref.read(smartRulesEditorProvider);
    setState(() {
      _saving = true;
      _formError = null;
    });
    final result = await editor.save(
      playlistId: widget.playlistId,
      name: _nameController.text,
      match: _match,
      drafts: _drafts,
    );
    if (!mounted) return;
    setState(() {
      _saving = false;
      _formError = result.error;
      _evaluatedCount = result.playlist?.itemCount ?? _evaluatedCount;
    });
    if (result.saved && mounted) context.pop();
  }
}

class _RuleRow extends StatelessWidget {
  const _RuleRow({
    required this.draft,
    required this.onChanged,
    required this.onRemove,
    super.key,
  });

  final SmartRuleDraft draft;
  final ValueChanged<SmartRuleDraft> onChanged;
  final VoidCallback? onRemove;

  @override
  Widget build(BuildContext context) {
    final error = draft.error;
    return Padding(
      padding: const EdgeInsets.only(bottom: BerrySpace.s3),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                flex: 4,
                child: DropdownButtonFormField<SmartRuleField>(
                  // Recreated when the field changes, so the ops list and the
                  // chosen operator can never disagree.
                  key: ValueKey<String>('field-${draft.field.wire}'),
                  initialValue: draft.field,
                  isExpanded: true,
                  dropdownColor: BerryColor.surfaceOverlay,
                  style: BerryTypography.bodyMd,
                  decoration: const InputDecoration(labelText: 'Field'),
                  items: [
                    for (final field in ruleFields)
                      DropdownMenuItem(
                        value: field.field,
                        child: Text(field.label),
                      ),
                  ],
                  onChanged: (field) {
                    if (field == null) return;
                    onChanged(draft.copyWith(field: field));
                  },
                ),
              ),
              const SizedBox(width: BerrySpace.s2),
              Expanded(
                flex: 3,
                child: DropdownButtonFormField<SmartRuleOp>(
                  // A field change can drop the chosen operator; a fresh element
                  // with a fresh `initialValue` is what keeps the two in sync.
                  key: ValueKey<String>(
                    'op-${draft.field.wire}-${draft.op.wire}',
                  ),
                  initialValue: draft.op,
                  isExpanded: true,
                  dropdownColor: BerryColor.surfaceOverlay,
                  style: BerryTypography.bodyMd,
                  decoration: const InputDecoration(labelText: 'Op'),
                  items: [
                    for (final op in opsFor(draft.field))
                      DropdownMenuItem(
                        value: op,
                        child: Text(SmartRulesSummary.symbolFor(op)),
                      ),
                  ],
                  onChanged: (op) {
                    if (op == null) return;
                    onChanged(draft.copyWith(op: op));
                  },
                ),
              ),
              if (onRemove != null)
                IconButton(
                  onPressed: onRemove,
                  icon: const Icon(Icons.close),
                  iconSize: BerrySize.iconMd,
                  color: BerryColor.textTertiary,
                  tooltip: 'Remove',
                ),
            ],
          ),
          const SizedBox(height: BerrySpace.s2),
          _OperandField(draft: draft, onChanged: onChanged),
          if (error != null) ...[
            const SizedBox(height: BerrySpace.s1),
            Text(
              error,
              style: BerryTypography.bodySm.copyWith(
                color: BerryColor.semanticDanger,
              ),
            ),
          ],
        ],
      ),
    );
  }
}

class _OperandField extends StatelessWidget {
  const _OperandField({required this.draft, required this.onChanged});

  final SmartRuleDraft draft;
  final ValueChanged<SmartRuleDraft> onChanged;

  @override
  Widget build(BuildContext context) {
    final spec = specFor(draft.field);
    if (draft.kind == RuleOperandKind.choice) {
      return DropdownButtonFormField<String>(
        key: ValueKey<String>('value-${draft.field.wire}-${draft.op.wire}'),
        initialValue: spec.choices.contains(draft.value.toLowerCase())
            ? draft.value.toLowerCase()
            : spec.choices.first,
        isExpanded: true,
        dropdownColor: BerryColor.surfaceOverlay,
        style: BerryTypography.bodyMd,
        decoration: const InputDecoration(labelText: 'Value'),
        items: [
          for (final choice in spec.choices)
            DropdownMenuItem(value: choice, child: Text(choice)),
        ],
        onChanged: (value) {
          if (value == null) return;
          onChanged(draft.copyWith(value: value));
        },
      );
    }
    return TextFormField(
      key: ValueKey<String>('${draft.field.wire}-${draft.op.wire}'),
      initialValue: draft.value,
      style: BerryTypography.bodyMd,
      keyboardType: draft.kind == RuleOperandKind.integer
          ? const TextInputType.numberWithOptions(signed: false)
          : TextInputType.text,
      decoration: InputDecoration(
        labelText: 'Value',
        hintText: draft.kind == RuleOperandKind.instant ? '2026-01-31' : null,
      ),
      onChanged: (value) => onChanged(draft.copyWith(value: value)),
    );
  }
}

/// A label and its number: the only two things this screen may still say after
/// the rules themselves (`DESIGN.md` R1).
class SectionLabel extends StatelessWidget {
  const SectionLabel({required this.label, required this.value, super.key});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        Text(
          BerryTypography.labelXsUppercase ? label.toUpperCase() : label,
          style: BerryTypography.labelXs.copyWith(
            color: BerryColor.textTertiary,
          ),
        ),
        const SizedBox(width: BerrySpace.s2),
        Text(value, style: BerryTypography.numericMd),
      ],
    );
  }
}
