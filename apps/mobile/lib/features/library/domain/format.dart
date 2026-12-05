/// Number and date formatting, fixed by `design/DESIGN.md` §7.
///
/// These are pure functions so they can be tested without a widget, and so no
/// screen invents its own format ("3.4 minutes", "204 s", "1,5 GB").
library;

const List<String> _monthsShort = <String>[
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

/// Durations are `m:ss`, and `h:mm:ss` only above an hour.
String formatDurationMs(int milliseconds) {
  // A negative duration is not a duration; print zero instead of Dart's negative
  // modulo (`-1 % 60 == 59`), which would render `0:59`.
  final totalSeconds = milliseconds <= 0 ? 0 : (milliseconds / 1000).round();
  final seconds = totalSeconds % 60;
  final totalMinutes = totalSeconds ~/ 60;
  final minutes = totalMinutes % 60;
  final hours = totalMinutes ~/ 60;
  final ss = seconds.toString().padLeft(2, '0');
  if (hours > 0) {
    return '$hours:${minutes.toString().padLeft(2, '0')}:$ss';
  }
  return '$minutes:$ss';
}

/// Binary sizes with one decimal: `412.8 MB`, `1.2 GB`.
String formatBytes(int bytes) {
  const units = <String>['B', 'KB', 'MB', 'GB', 'TB'];
  var value = bytes.toDouble();
  var unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  if (unit == 0) return '${value.round()} ${units[unit]}';
  return '${value.toStringAsFixed(1)} ${units[unit]}';
}

/// `320 kbps`, `1411 kbps`.
String formatBitrate(int kbps) => '$kbps kbps';

/// `44.1 kHz`, `96 kHz`.
String formatSampleRate(int hertz) {
  final kilohertz = hertz / 1000;
  final text = kilohertz == kilohertz.roundToDouble()
      ? kilohertz.toStringAsFixed(0)
      : kilohertz.toStringAsFixed(1);
  return '$text kHz';
}

/// Thousands separators, no compacting: `9,214`.
String formatCount(int value) {
  final digits = value.abs().toString();
  final buffer = StringBuffer(value < 0 ? '-' : '');
  for (var index = 0; index < digits.length; index++) {
    if (index > 0 && (digits.length - index) % 3 == 0) buffer.write(',');
    buffer.write(digits[index]);
  }
  return buffer.toString();
}

/// Relative under seven days (`3 days ago`), absolute after (`12 Nov 2026`).
String formatDate(DateTime instant, {DateTime? now}) {
  final reference = (now ?? DateTime.now()).toUtc();
  final value = instant.toUtc();
  final difference = reference.difference(value);
  if (difference.isNegative) return _absolute(value);
  final days = difference.inDays;
  if (days < 1) {
    final hours = difference.inHours;
    if (hours < 1) return 'Just now';
    return hours == 1 ? '1 hour ago' : '$hours hours ago';
  }
  if (days == 1) return 'Yesterday';
  if (days < 7) return '$days days ago';
  return _absolute(value);
}

String _absolute(DateTime value) {
  final day = value.day.toString();
  final month = _monthsShort[value.month - 1];
  return '$day $month ${value.year}';
}
