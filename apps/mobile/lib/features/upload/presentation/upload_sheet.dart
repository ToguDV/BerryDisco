import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/errors/api_failure.dart';
import '../../../design/tokens.g.dart';
import '../../../design/widgets/berry_empty_state.dart';
import '../../library/domain/format.dart';
import '../domain/upload_task.dart';
import 'upload_providers.dart';

/// The theme's filled button stretches to its parent's width, which is right in a
/// form and impossible in a header row. Same button, measured: the tokens' control
/// size instead of `double.infinity`.
final ButtonStyle _inlineButton = FilledButton.styleFrom(
  minimumSize: const Size(BerrySize.controlXl, BerrySize.controlLg),
  padding: const EdgeInsets.symmetric(
    horizontal: BerryComponent.buttonPrimaryPaddingX,
  ),
);

/// Opens the upload sheet at 90 % height (`design/DESIGN.md` §5.4).
Future<void> showUploadSheet(BuildContext context) {
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    backgroundColor: Colors.transparent,
    builder: (_) => const _SheetFrame(),
  );
}

class _SheetFrame extends StatelessWidget {
  const _SheetFrame();

  @override
  Widget build(BuildContext context) {
    return FractionallySizedBox(
      heightFactor: 0.9,
      child: Material(
        color: BerryColor.surfaceRaised,
        borderRadius: const BorderRadius.vertical(
          top: Radius.circular(BerryRadius.lg),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const SizedBox(height: BerrySpace.s2),
            Center(
              child: Container(
                width: BerryLayout.mobileSheetHandleWidth,
                height: BerrySpace.s1,
                decoration: BoxDecoration(
                  color: BerryColor.borderStrong,
                  borderRadius: BorderRadius.circular(BerryRadius.pill),
                ),
              ),
            ),
            const Expanded(child: UploadSheet()),
          ],
        ),
      ),
    );
  }
}

/// The upload surface: one row per file the queue knows about.
///
/// It reads `UploadSnapshot` from `upload_providers.dart` and calls the service's
/// own `cancel`/`retry`; it does not touch the engine, open a session or hold any
/// transfer state. Everything it shows is the queue's persisted state, so closing
/// the sheet changes nothing about the upload.
class UploadSheet extends ConsumerStatefulWidget {
  const UploadSheet({super.key});

  @override
  ConsumerState<UploadSheet> createState() => _UploadSheetState();
}

class _UploadSheetState extends ConsumerState<UploadSheet> {
  bool _picking = false;

  @override
  Widget build(BuildContext context) {
    final snapshot = ref.watch(uploadServiceProvider);
    final service = ref.read(uploadServiceProvider.notifier);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(
            BerryLayout.mobileScreenGutter,
            BerrySpace.s3,
            BerryLayout.mobileScreenGutter,
            BerrySpace.s2,
          ),
          child: Row(
            children: [
              Text('Uploads', style: BerryTypography.titleMd),
              const Spacer(),
              FilledButton.icon(
                onPressed: _picking ? null : _pick,
                style: _inlineButton,
                icon: const Icon(Icons.upload_file, size: BerrySize.iconMd),
                label: Text(_picking ? 'Choosing…' : 'Choose files'),
              ),
            ],
          ),
        ),
        if (snapshot.working)
          Padding(
            padding: const EdgeInsets.symmetric(
              horizontal: BerryLayout.mobileScreenGutter,
            ),
            child: LinearProgressIndicator(
              value: snapshot.progress,
              minHeight: BerryBorderWidth.focus,
              color: BerryComponent.uploadProgressFill,
              backgroundColor: BerryComponent.playerProgressTrack,
            ),
          ),
        Expanded(
          child: snapshot.tasks.isEmpty
              ? BerryEmptyState(
                  icon: Icons.upload_file,
                  label: 'No uploads',
                  action: FilledButton(
                    onPressed: _picking ? null : _pick,
                    style: _inlineButton,
                    child: const Text('Choose files'),
                  ),
                )
              : ListView.separated(
                  padding: const EdgeInsets.symmetric(vertical: BerrySpace.s2),
                  itemCount: snapshot.tasks.length,
                  separatorBuilder: (context, index) => const Divider(
                    height: BerryBorderWidth.hairline,
                    thickness: BerryBorderWidth.hairline,
                    color: BerryColor.borderSubtle,
                  ),
                  itemBuilder: (context, index) {
                    final task = snapshot.tasks[index];
                    return _TaskRow(
                      task: task,
                      onCancel: task.isTerminal
                          ? null
                          : () => service.cancel(task.localId),
                      onRetry: task.stage == UploadStage.failed
                          ? () => service.retry(task.localId)
                          : null,
                    );
                  },
                ),
        ),
      ],
    );
  }

  Future<void> _pick() async {
    setState(() => _picking = true);
    try {
      final files = await ref.read(audioPickerProvider).pickAudioFiles();
      if (files.isEmpty || !mounted) return;
      await ref.read(uploadServiceProvider.notifier).enqueue(files);
    } finally {
      if (mounted) setState(() => _picking = false);
    }
  }
}

class _TaskRow extends StatelessWidget {
  const _TaskRow({required this.task, this.onCancel, this.onRetry});

  final UploadTask task;
  final VoidCallback? onCancel;
  final VoidCallback? onRetry;

  @override
  Widget build(BuildContext context) {
    final stage = _stageCopy(task);
    return Padding(
      padding: const EdgeInsets.symmetric(
        horizontal: BerryLayout.mobileScreenGutter,
        vertical: BerrySpace.s2,
      ),
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  task.filename,
                  style: BerryTypography.titleSm,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
                const SizedBox(height: BerrySpace.px),
                Row(
                  children: [
                    Flexible(
                      child: Text(
                        stage,
                        style: BerryTypography.bodySm.copyWith(
                          color: task.stage == UploadStage.failed
                              ? BerryColor.semanticDanger
                              : BerryColor.textTertiary,
                        ),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                    Text(
                      ' · ',
                      style: BerryTypography.bodySm.copyWith(
                        color: BerryColor.textTertiary,
                      ),
                    ),
                    Text(
                      formatBytes(task.sizeBytes),
                      style: BerryTypography.numericMd.copyWith(
                        color: BerryColor.textTertiary,
                      ),
                    ),
                  ],
                ),
                if (!task.isTerminal) ...[
                  const SizedBox(height: BerrySpace.s1),
                  LinearProgressIndicator(
                    value: task.progress,
                    minHeight: BerryBorderWidth.hairline,
                    color: task.stage == UploadStage.hashing
                        ? BerryComponent.uploadProgressFill
                        : BerryComponent.uploadProgressFill,
                    backgroundColor: BerryComponent.playerProgressTrack,
                  ),
                ],
              ],
            ),
          ),
          if (onRetry != null)
            IconButton(
              onPressed: onRetry,
              icon: const Icon(Icons.refresh),
              iconSize: BerrySize.iconMd,
              color: BerryColor.textSecondary,
              tooltip: 'Retry',
            ),
          if (onCancel != null)
            IconButton(
              onPressed: onCancel,
              icon: const Icon(Icons.close),
              iconSize: BerrySize.iconMd,
              color: BerryColor.textTertiary,
              tooltip: 'Cancel',
            ),
        ],
      ),
    );
  }

  /// Per-file stage text: the queue's own vocabulary, one line, no explanation
  /// (`design/DESIGN.md` §5.4 and §7).
  static String _stageCopy(UploadTask task) => switch (task.stage) {
    UploadStage.queued => 'Queued',
    UploadStage.hashing => 'Checking',
    UploadStage.uploading => 'Uploading ${(task.progress * 100).round()} %',
    UploadStage.importing => 'Importing',
    UploadStage.done => 'Added',
    UploadStage.duplicate => 'Already in library',
    UploadStage.failed => _failureCopy(task.errorCode),
  };

  /// The shared copy table, not a new sentence per row. An import failure carries
  /// the same vocabulary as an error envelope (`failure_copy.dart`).
  static String _failureCopy(String? code) {
    final local = UploadCopy.forLocalCode(code);
    if (local != null) return local;
    return ApiFailureCopy.of(
      ServerFailure(
        statusCode: 0,
        code: code == null ? null : errorCodeFromWire(code),
      ),
    );
  }
}
