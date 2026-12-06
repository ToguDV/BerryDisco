import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../design/tokens.g.dart';
import '../../../design/widgets/busy_label.dart';
import 'auth_controller.dart';

/// Screen 1 of the inventory: point the client at a server.
///
/// Two fields and one action. No subtitle, no explainer, no "welcome"
/// (DESIGN.md §1.1 R1, §7 copy budget).
class ConnectScreen extends ConsumerStatefulWidget {
  const ConnectScreen({super.key});

  @override
  ConsumerState<ConnectScreen> createState() => _ConnectScreenState();
}

class _ConnectScreenState extends ConsumerState<ConnectScreen> {
  final TextEditingController _address = TextEditingController();
  String? _localError;

  @override
  void dispose() {
    _address.dispose();
    super.dispose();
  }

  Future<void> _connect() async {
    final address = _address.text.trim();
    if (address.isEmpty) {
      setState(() => _localError = AuthCopy.invalidServer);
      return;
    }
    setState(() => _localError = null);
    await ref.read(authControllerProvider.notifier).connect(address);
  }

  @override
  Widget build(BuildContext context) {
    final auth = ref.watch(authControllerProvider);
    final failure = auth.failure;
    final error = _localError ?? failure?.message;

    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.symmetric(
              horizontal: BerryLayout.mobileScreenGutter,
            ),
            child: ConstrainedBox(
              constraints: BoxConstraints(
                maxWidth: BerryLayout.desktopContentMaxWidth / 3,
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    'BerryDisco',
                    style: BerryTypography.displayMd,
                    textAlign: TextAlign.center,
                  ),
                  const SizedBox(height: BerrySpace.s8),
                  TextField(
                    controller: _address,
                    enabled: !auth.busy,
                    keyboardType: TextInputType.url,
                    textInputAction: TextInputAction.done,
                    autocorrect: false,
                    decoration: const InputDecoration(
                      labelText: 'Server',
                      hintText: 'https://',
                    ),
                    onSubmitted: (_) => _connect(),
                  ),
                  if (error != null) ...[
                    const SizedBox(height: BerrySpace.s2),
                    Text(
                      error,
                      style: BerryTypography.bodySm.copyWith(
                        color: BerryColor.semanticDanger,
                      ),
                      maxLines: 2,
                    ),
                  ],
                  const SizedBox(height: BerrySpace.s4),
                  FilledButton(
                    onPressed: auth.busy ? null : _connect,
                    child: auth.busy
                        ? const BusyLabel('Connect')
                        : const Text('Connect'),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
