import { StyleSheet, View } from 'react-native';

import type { RuleGroup } from '@/api/smartRule';
import { BerryText } from '@/design/components';
import { theme } from '@/design/theme';
import { t } from '@/i18n';

import { summarizeGroup } from '../../domain/smartRules';
import { ruleFieldLine, ruleOperand } from './smartRuleCopy';

/**
 * A rule tree rendered as data: one line per rule under its match mode.
 *
 * This is the explanation AC-27 asks for ("why is this track here") without a paragraph: the
 * rules are the same closed vocabulary the server evaluated, so nothing is paraphrased.
 */
export function SmartRulesSummary({ group }: { group: RuleGroup }) {
  return (
    <View style={styles.wrap} testID="smart-rules-summary">
      <BerryText variant="labelXs" tone="tertiary">
        {summarizeGroup(group)}
      </BerryText>
      {group.rules.length === 0 ? (
        <BerryText variant="bodySm" tone="tertiary">
          {t('playlists.rules.empty')}
        </BerryText>
      ) : (
        group.rules.map((rule, index) => (
          <View key={`${rule.field}-${rule.op}-${index}`} style={styles.line}>
            <BerryText variant="bodySm" tone="secondary" numberOfLines={1} style={styles.field}>
              {ruleFieldLine(rule)}
            </BerryText>
            <BerryText variant="numericMd" numberOfLines={1} style={styles.operand}>
              {ruleOperand(rule.value)}
            </BerryText>
          </View>
        ))
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    paddingHorizontal: theme.layout.mobile.screenGutter,
    paddingTop: theme.space[2],
    paddingBottom: theme.space[2],
    gap: theme.space[2],
  },
  line: { flexDirection: 'row', alignItems: 'baseline', gap: theme.space[2] },
  field: { flexShrink: 1 },
  operand: { flexShrink: 0 },
});
