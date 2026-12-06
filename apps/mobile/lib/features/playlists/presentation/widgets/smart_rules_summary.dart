import 'package:material_ui/material_ui.dart';

import '../../../../core/json/smart_rule.dart';
import '../../../../design/tokens.g.dart';
import '../../domain/playlist_entities.dart';
import '../../domain/smart_rules.dart';

/// A rule tree, rendered as data: one line per rule with its field, operator and
/// value, under the match mode.
///
/// This is the *explanation* `AC-27` asks for — "why is this track here" — without
/// a paragraph: the rules are the same closed vocabulary the server evaluated
/// (`ADR-0006`), so nothing is paraphrased and nothing can drift.
class SmartRulesSummary extends StatelessWidget {
  const SmartRulesSummary({required this.group, super.key});

  final RuleGroup group;

  /// Operator as it reads in a list, not as it is spelled on the wire.
  static String symbolFor(SmartRuleOp op) => switch (op) {
    SmartRuleOp.eq => '=',
    SmartRuleOp.neq => '≠',
    SmartRuleOp.gt => '>',
    SmartRuleOp.gte => '≥',
    SmartRuleOp.lt => '<',
    SmartRuleOp.lte => '≤',
    SmartRuleOp.withinDays => 'within',
    SmartRuleOp.contains => 'contains',
    SmartRuleOp.inList => 'in',
  };

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          BerryTypography.labelXsUppercase
              ? group.match.label.toUpperCase()
              : group.match.label,
          style: BerryTypography.labelXs.copyWith(
            color: BerryColor.textTertiary,
          ),
        ),
        const SizedBox(height: BerrySpace.s2),
        if (group.isEmpty)
          Text(
            'No rules',
            style: BerryTypography.bodySm.copyWith(
              color: BerryColor.textTertiary,
            ),
          )
        else
          for (final rule in group.rules)
            Padding(
              padding: const EdgeInsets.only(bottom: BerrySpace.s1),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      '${specFor(rule.field).label} ${symbolFor(rule.op)}',
                      style: BerryTypography.bodySm.copyWith(
                        color: BerryColor.textSecondary,
                      ),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                  const SizedBox(width: BerrySpace.s2),
                  Text(
                    _operand(rule.value),
                    style: BerryTypography.numericMd.copyWith(
                      color: BerryColor.textPrimary,
                    ),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                ],
              ),
            ),
      ],
    );
  }

  static String _operand(SmartRuleOperand operand) => switch (operand) {
    SmartRuleText(:final value) => value,
    SmartRuleNumber(:final value) => '$value',
    SmartRuleBool(:final value) => '$value',
    SmartRuleSelection(:final values) => values.join(', '),
  };
}
