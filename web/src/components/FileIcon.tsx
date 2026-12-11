import { File, FileArchive, FileBraces, FileCode, FileHeadphone, FileImage, FileSpreadsheet, FileTerminal, FileText, FileVideo, type LucideIcon } from 'lucide-react';

/**
 * An icon for a file by its extension. Office documents and PDFs get a page with a colored letter badge, in the
 * colors people know them by (Word blue, Excel green, PowerPoint orange, PDF red); other common kinds get a
 * tinted lucide file icon, and anything else a plain one.
 */

const BADGES: Array<{ exts: string[]; letter: string; color: string; label: string }> = [
  { exts: ['doc', 'docx', 'docm', 'dot', 'dotx', 'odt', 'rtf', 'wps'], letter: 'W', color: '#2b6cd4', label: 'Word 文档' },
  { exts: ['xls', 'xlsx', 'xlsm', 'xlsb', 'xlt', 'xltx', 'ods', 'et'], letter: 'X', color: '#1e8a4c', label: 'Excel 表格' },
  { exts: ['ppt', 'pptx', 'pptm', 'pps', 'ppsx', 'pot', 'potx', 'odp', 'dps'], letter: 'P', color: '#d24726', label: 'PowerPoint 演示文稿' },
  { exts: ['pdf'], letter: 'PDF', color: '#e0342b', label: 'PDF 文档' },
];

const KINDS: Array<{ exts: string[]; icon: LucideIcon; className: string }> = [
  { exts: ['csv', 'tsv'], icon: FileSpreadsheet, className: 'text-green-700 dark:text-green-400' },
  { exts: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'ico', 'tif', 'tiff', 'heic', 'avif'], icon: FileImage, className: 'text-violet-600 dark:text-violet-400' },
  { exts: ['zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'zst'], icon: FileArchive, className: 'text-amber-600 dark:text-amber-400' },
  { exts: ['mp3', 'wav', 'flac', 'aac', 'ogg', 'm4a'], icon: FileHeadphone, className: 'text-pink-600 dark:text-pink-400' },
  { exts: ['mp4', 'mov', 'avi', 'mkv', 'webm', 'wmv'], icon: FileVideo, className: 'text-pink-600 dark:text-pink-400' },
  { exts: ['json', 'jsonl', 'yaml', 'yml', 'toml', 'xml', 'ini'], icon: FileBraces, className: 'text-sky-600 dark:text-sky-400' },
  { exts: ['sh', 'bash', 'ps1', 'bat', 'cmd'], icon: FileTerminal, className: 'text-sky-600 dark:text-sky-400' },
  {
    exts: ['js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'py', 'java', 'c', 'h', 'cpp', 'hpp', 'cs', 'go', 'rs', 'rb', 'php', 'swift', 'kt', 'html', 'css', 'scss', 'vue', 'sql', 'r', 'm', 'lua'],
    icon: FileCode,
    className: 'text-sky-600 dark:text-sky-400',
  },
  { exts: ['md', 'markdown', 'txt', 'log', 'rst', 'tex'], icon: FileText, className: 'text-muted' },
];

function extOf(path: string): string {
  const name = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

export function FileIcon({ path, size = 20 }: { path: string; size?: number }) {
  const ext = extOf(path);
  const badge = BADGES.find((b) => b.exts.includes(ext));
  if (badge) return <BadgeIcon letter={badge.letter} color={badge.color} label={badge.label} size={size} />;
  const kind = KINDS.find((k) => k.exts.includes(ext));
  const Icon = kind?.icon ?? File;
  return <Icon size={size - 2} strokeWidth={1.7} className={`shrink-0 ${kind?.className ?? 'text-faint'}`} aria-hidden />;
}

/** A page with a folded corner and text lines, and the type's letter on a colored tile over its lower left. */
function BadgeIcon({ letter, color, label, size }: { letter: string; color: string; label: string; size: number }) {
  const wide = letter.length > 1;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className="shrink-0" role="img" aria-label={label}>
      <title>{label}</title>
      <path
        d="M8.5 2.5h7.8l5.2 5.2v13a1.3 1.3 0 0 1-1.3 1.3H8.5a1.3 1.3 0 0 1-1.3-1.3V3.8a1.3 1.3 0 0 1 1.3-1.3Z"
        style={{ fill: `color-mix(in srgb, ${color} 12%, var(--c-panel))`, stroke: `color-mix(in srgb, ${color} 55%, transparent)` }}
        strokeWidth="1.2"
      />
      <path d="M16.3 2.5v4.2a1 1 0 0 0 1 1h4.2" fill="none" style={{ stroke: `color-mix(in srgb, ${color} 55%, transparent)` }} strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M15.5 11.5h3.5M15.5 14.5h3.5M15.5 17.5h3.5" style={{ stroke: `color-mix(in srgb, ${color} 50%, transparent)` }} strokeWidth="1.2" strokeLinecap="round" />
      <rect x={wide ? 0.8 : 1.5} y="8" width={wide ? 14 : 12.5} height="12.5" rx="2.4" fill={color} />
      <text
        x={wide ? 7.8 : 7.75}
        y="14.4"
        fill="#fff"
        fontSize={wide ? 5.6 : 9}
        fontWeight="700"
        textAnchor="middle"
        dominantBaseline="central"
        fontFamily="'Inter Variable', system-ui, sans-serif"
        letterSpacing={wide ? -0.2 : 0}
      >
        {letter}
      </text>
    </svg>
  );
}
