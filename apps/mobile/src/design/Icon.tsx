import {
  AlertCircle,
  ArrowLeft,
  Calendar,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleUser,
  Clock,
  Disc3,
  Download,
  Dumbbell,
  FileAudio,
  Folder,
  GripVertical,
  HardDrive,
  Info,
  ListMusic,
  Loader,
  LogOut,
  MoreVertical,
  Music,
  Pause,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Repeat,
  Repeat1,
  Search,
  Server,
  Settings2,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Tag,
  Trash2,
  Upload,
  UploadCloud,
  X,
  type LucideProps,
} from 'lucide-react-native';
import type { ComponentType } from 'react';

import { theme } from './theme';

/**
 * The one icon table. The set is Lucide (DESIGN_SYSTEM §9): 24 × 24 view box, stroke only,
 * `currentColor`, round caps. No icon font, no runtime download.
 *
 * Stroke width is chosen per rendered size so the painted stroke stays ~1.5 dp:
 * 16 → 2.0, 20 → 1.8, 24 → 1.5, 32 → 1.2. Never scale an icon to fake another size.
 */
export const icons = {
  'alert-circle': AlertCircle,
  'arrow-left': ArrowLeft,
  calendar: Calendar,
  check: Check,
  'chevron-down': ChevronDown,
  'chevron-left': ChevronLeft,
  'chevron-right': ChevronRight,
  clock: Clock,
  disc: Disc3,
  download: Download,
  dumbbell: Dumbbell,
  'file-audio': FileAudio,
  folder: Folder,
  'grip-vertical': GripVertical,
  'hard-drive': HardDrive,
  info: Info,
  'list-music': ListMusic,
  loader: Loader,
  'log-out': LogOut,
  'more-vertical': MoreVertical,
  music: Music,
  pause: Pause,
  play: Play,
  plus: Plus,
  radio: Radio,
  'refresh-cw': RefreshCw,
  repeat: Repeat,
  'repeat-1': Repeat1,
  search: Search,
  server: Server,
  'settings-2': Settings2,
  shuffle: Shuffle,
  'skip-back': SkipBack,
  'skip-forward': SkipForward,
  sliders: SlidersHorizontal,
  sparkles: Sparkles,
  tag: Tag,
  'trash-2': Trash2,
  upload: Upload,
  'upload-cloud': UploadCloud,
  user: CircleUser,
  x: X,
} as const;

export type IconName = keyof typeof icons;
export type IconComponent = ComponentType<LucideProps>;
export type IconRef = IconName | IconComponent;

export function resolveIcon(ref: IconRef): IconComponent {
  return typeof ref === 'string' ? icons[ref] : ref;
}

function strokeFor(size: number): number {
  if (size <= 16) return 2;
  if (size <= 20) return 1.8;
  if (size <= 24) return 1.5;
  return 1.2;
}

export type IconProps = {
  name: IconRef;
  size?: 16 | 20 | 24 | 32;
  /** Defaults to the surrounding text colour, like `currentColor`. */
  color?: string;
  /** Filled glyphs (play/pause) are drawn by the transport, not by the icon set. */
  fill?: string;
} & Omit<LucideProps, 'size' | 'color' | 'strokeWidth'>;

export function Icon({ name, size = 20, color = theme.color.text.secondary, fill, ...rest }: IconProps) {
  const Glyph = resolveIcon(name);
  return (
    <Glyph
      {...rest}
      size={size}
      color={color}
      fill={fill ?? 'none'}
      strokeWidth={strokeFor(size)}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  );
}
