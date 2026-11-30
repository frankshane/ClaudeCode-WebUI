/**
 * Claude writes math the way LaTeX and most chat UIs take it: `$…$` or `\(…\)` inline, `$$…$$` or `\[…\]`
 * on lines of their own for display. remark-math reads only dollars, and with single dollars on it also
 * turns prices ("本轮 $0.38，累计 $1.3") into math. So single-dollar math is off in remark-math, and this
 * rewrites what really is math into the forms it does read:
 *
 * - inline `$…$` (Pandoc's rule: no space just inside either dollar, and no digit or letter right after the
 *   closing one — which rules out "$5 and $10", "$5-$10" and "$HOME/$USER") and `\(…\)` become `$$…$$`;
 * - display math (`$$…$$` or `\[…\]` on its own line, on one line or several) becomes a `$$` fenced block.
 *
 * Fenced code, inline code and escaped `\$` are left alone. Inline math stays on one line.
 */
export function normalizeMath(text: string): string {
  if (!text.includes('$') && !text.includes('\\(') && !text.includes('\\[')) return text;

  const lines = text.split('\n');
  const out: string[] = [];
  let fence: { char: string; size: number } | null = null;
  /** Closing delimiter of the display block we're inside, if any. */
  let display: '$$' | '\\]' | null = null;
  let indent = '';

  for (const line of lines) {
    if (fence) {
      out.push(line);
      const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
      if (close && close[1][0] === fence.char && close[1].length >= fence.size) fence = null;
      continue;
    }
    if (display) {
      const trimmed = line.trimEnd();
      if (trimmed.endsWith(display)) {
        const rest = trimmed.slice(0, -display.length);
        if (rest.trim()) out.push(rest);
        out.push(`${indent}$$`);
        display = null;
      } else {
        out.push(line);
      }
      continue;
    }

    const open = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (open) {
      fence = { char: open[1][0], size: open[1].length };
      out.push(line);
      continue;
    }

    // Lines added for a display block keep the quote markers and line up under the list item's text.
    const [, quote, marker, body] = /^(\s*(?:>\s*)*)((?:(?:[-*+]|\d+[.)])\s+)?)(.*)$/.exec(line)!;
    const lead = quote + marker;
    const pad = quote + marker.replace(/\S/g, ' ');
    const trimmed = body.trim();
    // Display math on one line: `$$ … $$` or `\[ … \]` and nothing else.
    const one = /^\$\$((?:(?!\$\$).)+)\$\$$/.exec(trimmed) ?? /^\\\[((?:(?!\\\]).)+)\\\]$/.exec(trimmed);
    if (one) {
      out.push(`${lead}$$`, `${pad}${one[1].trim()}`, `${pad}$$`);
      continue;
    }
    // The opening line of display math over several lines.
    const start = /^(\$\$|\\\[)(.*)$/.exec(trimmed);
    if (start && !start[2].includes(start[1] === '$$' ? '$$' : '\\]')) {
      display = start[1] === '$$' ? '$$' : '\\]';
      indent = pad;
      out.push(`${lead}$$`);
      if (start[2].trim()) out.push(`${pad}${start[2].trim()}`);
      continue;
    }
    out.push(inlineMath(line));
  }
  // A display block still open at the end (the reply is streaming) is closed so it renders as math so far.
  if (display) out.push(`${indent}$$`);
  return out.join('\n');
}

/** Rewrites inline math on one line, skipping code spans and escapes. */
function inlineMath(line: string): string {
  if (!line.includes('$') && !line.includes('\\(')) return line;
  let out = '';
  let i = 0;
  while (i < line.length) {
    const c = line[i];
    if (c === '`') {
      const run = /^`+/.exec(line.slice(i))![0];
      const end = line.indexOf(run, i + run.length);
      const stop = end === -1 ? i + run.length : end + run.length;
      out += line.slice(i, stop);
      i = stop;
    } else if (c === '\\') {
      if (line[i + 1] === '(') {
        const end = line.indexOf('\\)', i + 2);
        if (end > i + 2) {
          out += `$$${line.slice(i + 2, end).trim()}$$`;
          i = end + 2;
          continue;
        }
      }
      out += line.slice(i, i + 2);
      i += 2;
    } else if (c === '$' && line[i + 1] === '$') {
      // Already double-dollar math; keep it as written.
      const end = line.indexOf('$$', i + 2);
      const stop = end === -1 ? i + 2 : end + 2;
      out += line.slice(i, stop);
      i = stop;
    } else if (c === '$') {
      const end = closingDollar(line, i);
      if (end === -1) {
        out += c;
        i++;
      } else {
        out += `$$${line.slice(i + 1, end)}$$`;
        i = end + 1;
      }
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** Where the `$` opening at `start` closes, by Pandoc's rule (tightened against letters after it), or -1. */
function closingDollar(line: string, start: number): number {
  const first = line[start + 1];
  if (first === undefined || /\s/.test(first)) return -1;
  for (let j = start + 1; j < line.length; j++) {
    const c = line[j];
    if (c === '\\') {
      j++;
      continue;
    }
    if (c === '`') return -1;
    if (c !== '$') continue;
    if (j === start + 1 || /\s/.test(line[j - 1]) || /[A-Za-z0-9]/.test(line[j + 1] ?? '')) continue;
    return j;
  }
  return -1;
}
