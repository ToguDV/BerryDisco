import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../../../design/tokens.g.dart';
import '../../../design/widgets/berry_skeleton.dart';
import '../../../design/widgets/section_header.dart';
import '../../auth/presentation/auth_controller.dart';
import '../../library/presentation/library_providers.dart';

/// Settings tab: server identity, the single account, and the two sign-out paths.
///
/// Screen 17 of the inventory. Server-side session management (a device list) is
/// M3; `POST /auth/logout {allDevices:true}` is the v1 equivalent and is exposed
/// here. Every secondary line is data, never an explanation (DESIGN.md R1).
class SettingsScreen extends ConsumerWidget {
  const SettingsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final auth = ref.watch(authControllerProvider);
    final server = ref.watch(serverDescriptionProvider);
    final account = auth.session?.account;

    return Scaffold(
      appBar: AppBar(title: const Text('Settings')),
      body: ListView(
        children: [
          const SectionHeader('Server'),
          ListTile(
            leading: const Icon(Icons.dns_outlined),
            title: Text(auth.server?.origin ?? 'Not connected'),
            subtitle: server.when(
              loading: () => const BerrySkeleton(
                width: BerrySpace.s20,
                height: BerrySpace.s3,
              ),
              error: (error, _) => const SizedBox.shrink(),
              data: (description) => Text(
                '${description.name} · ${description.version} · api ${description.apiVersion}',
                style: BerryTypography.numericMd.copyWith(
                  color: BerryColor.textTertiary,
                ),
              ),
            ),
          ),
          if (server.value != null)
            ListTile(
              leading: const Icon(Icons.extension_outlined),
              title: Text('Capabilities'),
              trailing: Text(
                '${server.value!.capabilities.length}',
                style: BerryTypography.numericMd.copyWith(
                  color: BerryColor.textTertiary,
                ),
              ),
            ),
          const SectionHeader('Account'),
          ListTile(
            leading: const Icon(Icons.person_outline),
            title: Text(account?.displayName ?? 'Signed out'),
            subtitle: account == null
                ? null
                : Text(
                    account.email,
                    style: BerryTypography.bodySm.copyWith(
                      color: BerryColor.textTertiary,
                    ),
                  ),
          ),
          const SectionHeader('Session'),
          ListTile(
            leading: const Icon(Icons.logout),
            title: const Text('Sign out'),
            enabled: !auth.busy && account != null,
            onTap: () => ref.read(authControllerProvider.notifier).signOut(),
          ),
          ListTile(
            leading: const Icon(Icons.logout),
            title: const Text('Sign out all devices'),
            enabled: !auth.busy && account != null,
            onTap: () => ref
                .read(authControllerProvider.notifier)
                .signOut(allDevices: true),
          ),
        ],
      ),
    );
  }
}

/// Search tab placeholder. `GET /search` is reserved and unimplemented in v1
/// (`x-berry-milestone: M3`), so the destination is labelled instead of dead
/// (DESIGN.md §4 screens 19–22).
class SearchPlaceholderScreen extends StatelessWidget {
  const SearchPlaceholderScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Search')),
      body: Center(
        child: Text(
          'Arrives in M3',
          style: BerryTypography.titleMd.copyWith(
            color: BerryColor.textSecondary,
          ),
        ),
      ),
    );
  }
}
