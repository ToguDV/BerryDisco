/// The closed vocabulary of `components.schemas.SmartRule`, plus the client-side
/// check that runs **before** a request is made.
///
/// The contract closes both enums and says values are "validated against the
/// field/op combination on write" (`docs/api/openapi.yaml`, `SmartRule`), and
/// `ADR-0006` fixes the value shapes: strings for `genre/artist/album/codec`,
/// integers for `year/playCount/durationMs` and for `withinDays`, ISO-8601 for
/// `addedAt/lastPlayedAt`, an array for `in`. `metadataConfidence` compares against
/// `low|medium|high`, `bitrateMode` against `lossless|lossy`.
///
/// Sending a pair the server would reject wastes a round trip and, worse, could
/// read as "no tracks match". So the form refuses the same pairs first, with the
/// same one-line copy the rest of the app uses (`design/DESIGN.md` §7).
library;

import 'package:material_ui/material_ui.dart';

import '../../../core/json/smart_rule.dart';
import 'playlist_entities.dart';

/// Shape of a rule's operand, which decides the input and the parse.
enum RuleOperandKind { text, integer, instant, choice }

/// What a field accepts.
///
/// The operator set is the contract's enum, narrowed to the operators that mean
/// something for that field's type: `contains` on a number is not a rule, and
/// `withinDays` on a genre is not a rule either.
@immutable
final class RuleFieldSpec {
  const RuleFieldSpec({
    required this.field,
    required this.label,
    required this.kind,
    required this.ops,
    this.choices = const <String>[],
  });

  final SmartRuleField field;

  /// One or two words, for the field picker.
  final String label;

  final RuleOperandKind kind;
  final Set<SmartRuleOp> ops;

  /// Closed values for [RuleOperandKind.choice].
  final List<String> choices;
}

/// Every field of the contract, in the order a picker shows them.
const List<RuleFieldSpec> ruleFields = <RuleFieldSpec>[
  RuleFieldSpec(
    field: SmartRuleField.year,
    label: 'Year',
    kind: RuleOperandKind.integer,
    ops: <SmartRuleOp>{
      SmartRuleOp.eq,
      SmartRuleOp.neq,
      SmartRuleOp.inList,
      SmartRuleOp.gt,
      SmartRuleOp.gte,
      SmartRuleOp.lt,
      SmartRuleOp.lte,
    },
  ),
  RuleFieldSpec(
    field: SmartRuleField.playCount,
    label: 'Plays',
    kind: RuleOperandKind.integer,
    ops: <SmartRuleOp>{
      SmartRuleOp.eq,
      SmartRuleOp.neq,
      SmartRuleOp.inList,
      SmartRuleOp.gt,
      SmartRuleOp.gte,
      SmartRuleOp.lt,
      SmartRuleOp.lte,
    },
  ),
  RuleFieldSpec(
    field: SmartRuleField.durationMs,
    label: 'Duration',
    kind: RuleOperandKind.integer,
    ops: <SmartRuleOp>{
      SmartRuleOp.eq,
      SmartRuleOp.neq,
      SmartRuleOp.gt,
      SmartRuleOp.gte,
      SmartRuleOp.lt,
      SmartRuleOp.lte,
    },
  ),
  RuleFieldSpec(
    field: SmartRuleField.addedAt,
    label: 'Added',
    kind: RuleOperandKind.instant,
    ops: <SmartRuleOp>{
      SmartRuleOp.withinDays,
      SmartRuleOp.gt,
      SmartRuleOp.gte,
      SmartRuleOp.lt,
      SmartRuleOp.lte,
    },
  ),
  RuleFieldSpec(
    field: SmartRuleField.lastPlayedAt,
    label: 'Last played',
    kind: RuleOperandKind.instant,
    ops: <SmartRuleOp>{
      SmartRuleOp.withinDays,
      SmartRuleOp.gt,
      SmartRuleOp.gte,
      SmartRuleOp.lt,
      SmartRuleOp.lte,
    },
  ),
  RuleFieldSpec(
    field: SmartRuleField.genre,
    label: 'Genre',
    kind: RuleOperandKind.text,
    ops: <SmartRuleOp>{
      SmartRuleOp.eq,
      SmartRuleOp.neq,
      SmartRuleOp.inList,
      SmartRuleOp.contains,
    },
  ),
  RuleFieldSpec(
    field: SmartRuleField.artist,
    label: 'Artist',
    kind: RuleOperandKind.text,
    ops: <SmartRuleOp>{
      SmartRuleOp.eq,
      SmartRuleOp.neq,
      SmartRuleOp.inList,
      SmartRuleOp.contains,
    },
  ),
  RuleFieldSpec(
    field: SmartRuleField.album,
    label: 'Album',
    kind: RuleOperandKind.text,
    ops: <SmartRuleOp>{
      SmartRuleOp.eq,
      SmartRuleOp.neq,
      SmartRuleOp.inList,
      SmartRuleOp.contains,
    },
  ),
  RuleFieldSpec(
    field: SmartRuleField.codec,
    label: 'Codec',
    kind: RuleOperandKind.text,
    ops: <SmartRuleOp>{SmartRuleOp.eq, SmartRuleOp.neq, SmartRuleOp.inList},
  ),
  RuleFieldSpec(
    field: SmartRuleField.bitrateMode,
    label: 'Bitrate',
    kind: RuleOperandKind.choice,
    choices: <String>['lossless', 'lossy'],
    ops: <SmartRuleOp>{SmartRuleOp.eq, SmartRuleOp.neq, SmartRuleOp.inList},
  ),
  RuleFieldSpec(
    field: SmartRuleField.metadataConfidence,
    label: 'Confidence',
    kind: RuleOperandKind.choice,
    choices: <String>['low', 'medium', 'high'],
    ops: <SmartRuleOp>{SmartRuleOp.eq, SmartRuleOp.neq, SmartRuleOp.inList},
  ),
];

/// Spec of [field]. Every contract field is in [ruleFields], so this cannot miss.
RuleFieldSpec specFor(SmartRuleField field) =>
    ruleFields.firstWhere((spec) => spec.field == field);

/// Operators valid for [field], in the order a picker shows them.
List<SmartRuleOp> opsFor(SmartRuleField field) {
  final spec = specFor(field);
  return <SmartRuleOp>[
    for (final op in SmartRuleOp.values)
      if (spec.ops.contains(op)) op,
  ];
}

/// The operand shape of one `(field, op)` pair.
///
/// `withinDays` is always a day count, whatever the field type, and `in` is always
/// a list of the field's own scalar type.
RuleOperandKind kindFor(SmartRuleField field, SmartRuleOp op) {
  if (op == SmartRuleOp.withinDays) return RuleOperandKind.integer;
  return specFor(field).kind;
}

/// One rule being edited: the three wire fields, with the operand still as the
/// text the user typed.
@immutable
final class SmartRuleDraft {
  const SmartRuleDraft({
    required this.field,
    required this.op,
    required this.value,
  });

  /// A draft for [field] with the field's first operator and a sensible start
  /// value, so adding a rule never produces an invalid one by default.
  factory SmartRuleDraft.initial([SmartRuleField field = SmartRuleField.year]) {
    final spec = specFor(field);
    final op = opsFor(field).first;
    final value = switch (kindFor(field, op)) {
      RuleOperandKind.integer => op == SmartRuleOp.withinDays ? '30' : '2000',
      RuleOperandKind.instant => '2020-01-01',
      RuleOperandKind.choice => spec.choices.first,
      RuleOperandKind.text => '',
    };
    return SmartRuleDraft(field: field, op: op, value: value);
  }

  /// Builds a draft from an already-valid rule.
  factory SmartRuleDraft.fromRule(SmartRule rule) {
    final operand = rule.value;
    return SmartRuleDraft(
      field: rule.field,
      op: rule.op,
      value: switch (operand) {
        SmartRuleText(:final value) => value,
        SmartRuleNumber(:final value) => value is int ? '$value' : '$value',
        SmartRuleBool(:final value) => '$value',
        SmartRuleSelection(:final values) => values.join(', '),
      },
    );
  }

  final SmartRuleField field;
  final SmartRuleOp op;

  /// Raw operand text. Comma separated for `in`.
  final String value;

  RuleOperandKind get kind => kindFor(field, op);

  /// Null when the draft is a valid rule, otherwise the one-line reason.
  String? get error => validateRule(field: field, op: op, rawValue: value);

  /// The rule, or null when [error] is not null.
  SmartRule? get rule => parseRule(field: field, op: op, rawValue: value);

  SmartRuleDraft copyWith({
    SmartRuleField? field,
    SmartRuleOp? op,
    String? value,
  }) {
    final nextField = field ?? this.field;
    final ops = opsFor(nextField);
    // Changing the field can invalidate the operator; keep the operator when it
    // still applies and fall back to the field's first one when it does not.
    final nextOp = op ?? (ops.contains(this.op) ? this.op : ops.first);
    return SmartRuleDraft(
      field: nextField,
      op: nextOp,
      value: value ?? (field == null ? this.value : ''),
    );
  }

  @override
  bool operator ==(Object other) =>
      other is SmartRuleDraft &&
      other.field == field &&
      other.op == op &&
      other.value == value;

  @override
  int get hashCode => Object.hash(field, op, value);
}

/// Validates one rule against the contract's closed vocabulary.
///
/// Returns null when the rule may be sent, or a one-line message of at most twelve
/// words. Nothing here throws and nothing here calls the server: a rejected rule
/// never becomes a request.
String? validateRule({
  required SmartRuleField field,
  required SmartRuleOp op,
  required String rawValue,
}) {
  final spec = specFor(field);
  if (!spec.ops.contains(op)) return 'That operator does not fit this field.';
  final raw = rawValue.trim();
  if (raw.isEmpty) return 'Enter a value.';
  if (op == SmartRuleOp.inList) {
    final parts = _split(raw);
    if (parts.isEmpty) return 'Enter at least one value.';
    for (final part in parts) {
      final problem = _validateScalar(field, op, part);
      if (problem != null) return problem;
    }
    return null;
  }
  if (op == SmartRuleOp.withinDays) {
    final days = int.tryParse(raw);
    if (days == null || days < 1) return 'Enter a number of days.';
    return null;
  }
  if (op == SmartRuleOp.contains) {
    // `contains` compares text; anything else is the wrong operand type.
    return spec.kind == RuleOperandKind.text
        ? null
        : 'That operator does not fit this field.';
  }
  return _validateScalar(field, op, raw);
}

/// Parses a validated rule into the hand-written codec type.
SmartRule? parseRule({
  required SmartRuleField field,
  required SmartRuleOp op,
  required String rawValue,
}) {
  if (validateRule(field: field, op: op, rawValue: rawValue) != null) {
    return null;
  }
  final raw = rawValue.trim();
  if (op == SmartRuleOp.inList) {
    // `in` takes an array of raw strings/numbers, not an array of operands.
    return SmartRule(
      field: field,
      op: op,
      value: SmartRuleSelection(<Object>[
        for (final part in _split(raw)) _rawValue(field, op, part),
      ]),
    );
  }
  return SmartRule(field: field, op: op, value: _operand(field, op, raw));
}

/// Validates a whole group: at least one rule, and every rule valid.
String? validateGroup(RuleGroup group) {
  if (group.isEmpty) return 'Add at least one rule.';
  for (final rule in group.rules) {
    final problem = validateRule(
      field: rule.field,
      op: rule.op,
      rawValue: SmartRuleDraft.fromRule(rule).value,
    );
    if (problem != null) return problem;
  }
  return null;
}

List<String> _split(String raw) => <String>[
  for (final part in raw.split(','))
    if (part.trim().isNotEmpty) part.trim(),
];

String? _validateScalar(SmartRuleField field, SmartRuleOp op, String raw) {
  final spec = specFor(field);
  return switch (kindFor(field, op)) {
    RuleOperandKind.integer =>
      int.tryParse(raw) == null ? 'Enter a whole number.' : null,
    RuleOperandKind.instant =>
      DateTime.tryParse(raw) == null ? 'Enter a date as 2026-01-31.' : null,
    RuleOperandKind.choice =>
      spec.choices.contains(raw.toLowerCase())
          ? null
          : 'Choose ${spec.choices.join(' or ')}.',
    RuleOperandKind.text => raw.isEmpty ? 'Enter a value.' : null,
  };
}

/// The scalar a `(field, op)` pair compares, as the wire carries it.
Object _rawValue(SmartRuleField field, SmartRuleOp op, String raw) =>
    switch (kindFor(field, op)) {
      RuleOperandKind.integer => int.parse(raw),
      RuleOperandKind.instant => DateTime.parse(raw).toUtc().toIso8601String(),
      RuleOperandKind.choice => raw.toLowerCase(),
      RuleOperandKind.text => raw,
    };

/// The same scalar wrapped in the operand the codec expects.
SmartRuleOperand _operand(SmartRuleField field, SmartRuleOp op, String raw) {
  final value = _rawValue(field, op, raw);
  return value is num ? SmartRuleNumber(value) : SmartRuleText(value as String);
}

/// Assembles the form into a rule tree, or explains why it cannot.
///
/// This is the gate `AC-27` asks for on the client side: a draft whose
/// `(field, op)` pair or whose operand type the contract does not allow produces
/// an error and no group, so no request is made at all.
({RuleGroup? group, String? error}) groupFromDrafts({
  required RuleMatch match,
  required List<SmartRuleDraft> drafts,
}) {
  if (drafts.isEmpty) return (group: null, error: 'Add at least one rule.');
  final rules = <SmartRule>[];
  for (final draft in drafts) {
    final rule = draft.rule;
    if (rule == null) {
      return (group: null, error: draft.error ?? 'That rule is not valid.');
    }
    rules.add(rule);
  }
  return (
    group: RuleGroup(match: match, rules: List<SmartRule>.unmodifiable(rules)),
    error: null,
  );
}
