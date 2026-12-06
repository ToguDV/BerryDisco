import 'package:flutter_test/flutter_test.dart';

import 'package:berrydisco/core/errors/api_failure.dart';
import 'package:berrydisco/core/json/smart_rule.dart';
import 'package:berrydisco/features/playlists/data/playlists_api_repository.dart';
import 'package:berrydisco/features/playlists/domain/playlist_entities.dart';
import 'package:berrydisco/features/playlists/domain/smart_rules.dart';
import 'package:berrydisco/features/playlists/presentation/smart_rules_editor.dart';

import '../../support/fake_playlists.dart';

/// `AC-27`: the rule vocabulary is closed, and a pair the contract does not allow
/// is refused **before** any request is made — never sent, never silently empty.
void main() {
  group('the closed vocabulary', () {
    test(
      'every contract field appears exactly once, with its own operators',
      () {
        expect(
          ruleFields.map((spec) => spec.field).toSet(),
          SmartRuleField.values.toSet(),
          reason: 'a missing field would hide a supported rule from the form',
        );
        for (final spec in ruleFields) {
          expect(spec.ops, isNotEmpty);
          for (final op in spec.ops) {
            expect(SmartRuleOp.values.contains(op), isTrue);
          }
        }
      },
    );

    test('an operator outside the field\'s type is rejected', () {
      // `withinDays` is a day count on a date, not a genre comparison.
      expect(
        validateRule(
          field: SmartRuleField.genre,
          op: SmartRuleOp.withinDays,
          rawValue: '30',
        ),
        'That operator does not fit this field.',
      );
      // `contains` is substring matching on text, not on a number.
      expect(
        validateRule(
          field: SmartRuleField.year,
          op: SmartRuleOp.contains,
          rawValue: '199',
        ),
        'That operator does not fit this field.',
      );
      // The form does not even offer these pairs.
      expect(
        opsFor(SmartRuleField.year),
        isNot(contains(SmartRuleOp.contains)),
      );
      expect(
        opsFor(SmartRuleField.genre),
        isNot(contains(SmartRuleOp.withinDays)),
      );
    });

    test('operands are typed by the contract', () {
      expect(
        validateRule(
          field: SmartRuleField.year,
          op: SmartRuleOp.gte,
          rawValue: 'nineteen',
        ),
        'Enter a whole number.',
      );
      expect(
        validateRule(
          field: SmartRuleField.addedAt,
          op: SmartRuleOp.withinDays,
          rawValue: '0',
        ),
        'Enter a number of days.',
      );
      expect(
        validateRule(
          field: SmartRuleField.addedAt,
          op: SmartRuleOp.gt,
          rawValue: 'last year',
        ),
        'Enter a date as 2026-01-31.',
      );
      expect(
        validateRule(
          field: SmartRuleField.bitrateMode,
          op: SmartRuleOp.eq,
          rawValue: 'flac',
        ),
        'Choose lossless or lossy.',
      );
      expect(
        validateRule(
          field: SmartRuleField.genre,
          op: SmartRuleOp.eq,
          rawValue: '  ',
        ),
        'Enter a value.',
      );
      expect(
        validateRule(
          field: SmartRuleField.genre,
          op: SmartRuleOp.eq,
          rawValue: 'techno',
        ),
        isNull,
      );
      expect(
        validateRule(
          field: SmartRuleField.year,
          op: SmartRuleOp.gte,
          rawValue: '2010',
        ),
        isNull,
      );
    });

    test('a valid rule serialises exactly as the contract declares it', () {
      final within = parseRule(
        field: SmartRuleField.addedAt,
        op: SmartRuleOp.withinDays,
        rawValue: '30',
      );
      expect(within?.toJson(), <String, Object?>{
        'field': 'addedAt',
        'op': 'withinDays',
        'value': 30,
      });

      final genre = parseRule(
        field: SmartRuleField.genre,
        op: SmartRuleOp.eq,
        rawValue: 'techno',
      );
      expect(genre?.toJson()['field'], 'genre');
      expect(genre?.toJson()['value'], 'techno');

      final inList = parseRule(
        field: SmartRuleField.year,
        op: SmartRuleOp.inList,
        rawValue: '1999, 2000',
      );
      expect(inList?.toJson()['op'], 'in');
      expect(inList?.toJson()['value'], <Object>[1999, 2000]);

      // A rule tree is one group, ANDed or ORed, never both.
      final group = groupFromDrafts(
        match: RuleMatch.any,
        drafts: <SmartRuleDraft>[
          SmartRuleDraft.initial(SmartRuleField.year),
          const SmartRuleDraft(
            field: SmartRuleField.genre,
            op: SmartRuleOp.eq,
            value: 'techno',
          ),
        ],
      ).group!;
      final wire = toWireRules(group).toJson() as Map<String, Object?>;
      expect(wire.keys, <String>['any']);
      expect((wire['any']! as List<Object?>), hasLength(2));
    });

    test('a draft round-trips from a server rule', () {
      const rule = SmartRule(
        field: SmartRuleField.bitrateMode,
        op: SmartRuleOp.eq,
        value: SmartRuleText('lossless'),
      );
      final draft = SmartRuleDraft.fromRule(rule);
      expect(draft.field, SmartRuleField.bitrateMode);
      expect(draft.value, 'lossless');
      expect(draft.error, isNull);
    });
  });

  group('saving the form', () {
    late FakePlaylistsRepository repository;
    late List<ApiFailure> failures;
    late List<String> changed;
    late SmartRulesEditor editor;

    setUp(() {
      repository = FakePlaylistsRepository();
      failures = <ApiFailure>[];
      changed = <String>[];
      editor = SmartRulesEditor(
        repository: repository,
        onFailure: failures.add,
        onChanged: changed.add,
      );
    });

    test('an invalid field/op pair never becomes a request', () async {
      final result = await editor.save(
        name: 'Late night',
        match: RuleMatch.all,
        drafts: const <SmartRuleDraft>[
          // The contract's closed enums do not allow `withinDays` on a genre, and
          // nothing here asks the server to find out the hard way.
          SmartRuleDraft(
            field: SmartRuleField.genre,
            op: SmartRuleOp.withinDays,
            value: '30',
          ),
        ],
      );

      expect(result.saved, isFalse);
      expect(result.error, 'That operator does not fit this field.');
      expect(repository.createdSmart, isEmpty);
      expect(repository.updatedRules, isEmpty);
      expect(
        failures,
        isEmpty,
        reason: 'this is a form error, not a server failure',
      );
    });

    test('an empty rule list is refused locally', () async {
      final result = await editor.save(
        name: 'Late night',
        match: RuleMatch.all,
        drafts: const <SmartRuleDraft>[],
      );
      expect(result.error, 'Add at least one rule.');
      expect(repository.createdSmart, isEmpty);
    });

    test('a nameless new playlist is refused locally', () async {
      final result = await editor.save(
        name: '   ',
        match: RuleMatch.all,
        drafts: <SmartRuleDraft>[SmartRuleDraft.initial()],
      );
      expect(result.error, 'Enter a name.');
      expect(repository.createdSmart, isEmpty);
    });

    test('a valid group is sent once, and the caches are told', () async {
      final result = await editor.save(
        name: '90s techno',
        match: RuleMatch.all,
        drafts: const <SmartRuleDraft>[
          SmartRuleDraft(
            field: SmartRuleField.year,
            op: SmartRuleOp.gte,
            value: '2010',
          ),
          SmartRuleDraft(
            field: SmartRuleField.genre,
            op: SmartRuleOp.eq,
            value: 'techno',
          ),
        ],
      );

      expect(result.saved, isTrue);
      expect(repository.createdSmart, hasLength(1));
      expect(repository.createdSmart.single.match, RuleMatch.all);
      expect(repository.createdSmart.single.rules, hasLength(2));
      expect(changed, <String>['smart-created']);
      // The server evaluated the rules on write: the count is the server's, not a
      // client-side guess.
      expect(result.playlist?.itemCount, 7);
    });

    test(
      'editing existing rules PATCHes the playlist instead of creating one',
      () async {
        final result = await editor.save(
          playlistId: 'p1',
          match: RuleMatch.any,
          drafts: <SmartRuleDraft>[
            const SmartRuleDraft(
              field: SmartRuleField.playCount,
              op: SmartRuleOp.eq,
              value: '0',
            ),
          ],
        );

        expect(result.saved, isTrue);
        expect(repository.updatedRules, hasLength(1));
        expect(repository.createdSmart, isEmpty);
        expect(repository.updatedRules.single.match, RuleMatch.any);
      },
    );
  });
}
