import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../http/api_providers.dart';
import 'codec_allow_list.dart';

/// The extension allow-list the pickers offer, cached for the session.
///
/// One read of `GET /server/info` at first use, then the plain [Provider] lives for the
/// container's lifetime: opening the sheet twice does not ask twice, and a list the server
/// changes takes effect on the next launch (the server is authoritative at upload time anyway,
/// through `POST /uploads`).
///
/// A failed or absent call leaves [CodecAllowList] on [fallbackAllowedCodecs]: the picker still
/// opens, and the server still decides.
final codecAllowListProvider = Provider<CodecAllowList>((ref) {
  final allowList = CodecAllowList();
  final api = ref.watch(apiProvider);
  unawaited(() async {
    try {
      final info = await api.server.getServerInfo();
      allowList.adopt(info.limits.allowedCodecs);
    } on Object {
      // Keep the fallback. A picker that cannot be opened is worse than one offering the
      // reference set, and an unsupported file is still caught by the server.
    }
  }());
  return allowList;
});
