import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/platform/secure_window.dart';
import '../../../design/tokens.g.dart';
import '../../../design/widgets/busy_label.dart';
import 'auth_controller.dart';

/// Screen 2 of the inventory: credentials against the known server.
///
/// The server origin is data, shown once; the failure line is one line, at most
/// twelve words, and the action is the button itself (DESIGN.md §7).
class LoginScreen extends ConsumerStatefulWidget {
  const LoginScreen({super.key});

  @override
  ConsumerState<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends ConsumerState<LoginScreen> {
  final TextEditingController _email = TextEditingController();
  final TextEditingController _password = TextEditingController();
  String? _localError;

  @override
  void initState() {
    super.initState();
    // The only screen with a password field, so the only one the OS may not screenshot
    // (SECURITY.md §4.2 M8).
    unawaited(SecureWindow.enable());
  }

  @override
  void dispose() {
    unawaited(SecureWindow.disable());
    _email.dispose();
    _password.dispose();
    super.dispose();
  }

  Future<void> _signIn() async {
    setState(() => _localError = null);
    await ref
        .read(authControllerProvider.notifier)
        .signIn(email: _email.text, password: _password.text);
  }

  @override
  Widget build(BuildContext context) {
    final auth = ref.watch(authControllerProvider);
    final failure = auth.failure;
    final error = _localError ?? failure?.message;

    return Scaffold(
      appBar: AppBar(
        title: const Text('Sign in'),
        actions: [
          IconButton(
            tooltip: 'Change server',
            icon: const Icon(Icons.dns_outlined),
            onPressed: auth.busy
                ? null
                : () =>
                      ref.read(authControllerProvider.notifier).changeServer(),
          ),
        ],
      ),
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
                  if (auth.server != null)
                    Text(
                      auth.server!.origin,
                      style: BerryTypography.numericMd.copyWith(
                        color: BerryColor.textSecondary,
                      ),
                      textAlign: TextAlign.center,
                    ),
                  const SizedBox(height: BerrySpace.s6),
                  TextField(
                    controller: _email,
                    enabled: !auth.busy,
                    keyboardType: TextInputType.emailAddress,
                    autocorrect: false,
                    autofillHints: const [AutofillHints.username],
                    decoration: const InputDecoration(labelText: 'Email'),
                  ),
                  const SizedBox(height: BerrySpace.s3),
                  TextField(
                    controller: _password,
                    enabled: !auth.busy,
                    obscureText: true,
                    autocorrect: false,
                    enableSuggestions: false,
                    autofillHints: const [AutofillHints.password],
                    decoration: const InputDecoration(labelText: 'Password'),
                    onSubmitted: (_) => _signIn(),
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
                    onPressed: auth.busy ? null : _signIn,
                    child: auth.busy
                        ? const BusyLabel('Sign in')
                        : const Text('Sign in'),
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
