/// Hand-written codec for `SmartRule` from [`docs/api/openapi.yaml`].
///
/// The contract models a rule operand as `string | number | boolean | array of
/// string|number`. That union has no single Dart representation, so the generated
/// client maps the whole `SmartRule` schema to this file through
/// `generation.type_mappings` in `swagger_parser.yaml` instead of emitting a
/// silently wrong type. Everything else in `lib/api` is generated.
///
/// This is contract code, not a second source of truth: the field and operator
/// vocabularies are the closed enums from `components.schemas.SmartRule`.
library;

/// Track attribute compared by a smart rule.
enum SmartRuleField {
  year('year'),
  addedAt('addedAt'),
  genre('genre'),
  artist('artist'),
  album('album'),
  playCount('playCount'),
  lastPlayedAt('lastPlayedAt'),
  bitrateMode('bitrateMode'),
  durationMs('durationMs'),
  codec('codec'),
  metadataConfidence('metadataConfidence');

  const SmartRuleField(this.wire);

  /// Value as it appears on the wire.
  final String wire;

  static SmartRuleField fromWire(String wire) => values.firstWhere(
    (field) => field.wire == wire,
    orElse: () => throw FormatException('Unknown smart-rule field: $wire'),
  );
}

/// Comparison operator of a smart rule.
enum SmartRuleOp {
  eq('eq'),
  neq('neq'),
  inList('in'),
  gt('gt'),
  gte('gte'),
  lt('lt'),
  lte('lte'),
  withinDays('withinDays'),
  contains('contains');

  const SmartRuleOp(this.wire);

  /// Value as it appears on the wire. `inList` serialises as `in`.
  final String wire;

  static SmartRuleOp fromWire(String wire) => values.firstWhere(
    (op) => op.wire == wire,
    orElse: () => throw FormatException('Unknown smart-rule operator: $wire'),
  );
}

/// Comparison operand. Exactly one shape is valid per `(field, op)` pair.
sealed class SmartRuleOperand {
  const SmartRuleOperand();

  /// Decodes an operand from its wire form.
  factory SmartRuleOperand.fromJson(Object? json) => switch (json) {
    bool() => SmartRuleBool(json),
    num() => SmartRuleNumber(json),
    String() => SmartRuleText(json),
    List<Object?>() => SmartRuleSelection(
      json.cast<Object>().toList(growable: false),
    ),
    _ => throw FormatException(
      'Unsupported smart-rule operand: ${json.runtimeType}',
    ),
  };

  /// Encodes the operand back to its wire form.
  Object toJson();
}

/// String operand (`genre`, `artist`, `album`, `codec`, ISO-8601 instants).
final class SmartRuleText extends SmartRuleOperand {
  const SmartRuleText(this.value);

  /// Operand as sent by the client.
  final String value;

  @override
  Object toJson() => value;
}

/// Numeric operand (`year`, `playCount`, `durationMs`, `withinDays`).
final class SmartRuleNumber extends SmartRuleOperand {
  const SmartRuleNumber(this.value);

  /// Operand as sent by the client.
  final num value;

  @override
  Object toJson() => value;
}

/// Boolean operand.
final class SmartRuleBool extends SmartRuleOperand {
  const SmartRuleBool(this.value);

  /// Operand as sent by the client.
  final bool value;

  @override
  Object toJson() => value;
}

/// Array operand for the `in` operator.
final class SmartRuleSelection extends SmartRuleOperand {
  const SmartRuleSelection(this.values);

  /// Operand values, each a `String` or a `num`.
  final List<Object> values;

  @override
  Object toJson() => values;
}

/// One comparison in a smart-collection rule tree.
final class SmartRule {
  const SmartRule({required this.field, required this.op, required this.value});

  /// Decodes a rule from its wire form.
  factory SmartRule.fromJson(Map<String, Object?> json) => SmartRule(
    field: SmartRuleField.fromWire(json['field'] as String),
    op: SmartRuleOp.fromWire(json['op'] as String),
    value: SmartRuleOperand.fromJson(json['value']),
  );

  /// Track attribute being compared.
  final SmartRuleField field;

  /// Comparison operator.
  final SmartRuleOp op;

  /// Comparison operand.
  final SmartRuleOperand value;

  /// Encodes the rule to its wire form.
  Map<String, Object?> toJson() => {
    'field': field.wire,
    'op': op.wire,
    'value': value.toJson(),
  };
}

/// Codec entry point referenced by `generation.type_mappings`.
SmartRule smartRuleFromJson(Map<String, Object?> json) =>
    SmartRule.fromJson(json);

/// Codec entry point referenced by `generation.type_mappings`.
Map<String, Object?> smartRuleToJson(SmartRule rule) => rule.toJson();
