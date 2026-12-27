import { Fragment, type ReactNode } from 'react';

interface GlassMarkdownProps {
  children: string;
  inline?: boolean;
  className?: string;
}

const INLINE_TOKEN_RE = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\((?:https?:\/\/|mailto:)[^)\s]+\)|\*[^*\n]+\*)/g;

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const parts = text.split(INLINE_TOKEN_RE);
  return parts.map((part, idx) => {
    const key = `${keyPrefix}-${idx}`;
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={key} className="font-semibold text-[var(--text-primary)]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={key}
          className="rounded bg-[var(--accent-soft)] px-1 py-0.5 font-mono text-[0.92em] text-[var(--accent-text)]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith('[') && part.includes('](') && part.endsWith(')')) {
      const splitAt = part.indexOf('](');
      const label = part.slice(1, splitAt);
      const href = part.slice(splitAt + 2, -1);
      if (/^(?:https?:\/\/|mailto:)/i.test(href)) {
        return (
          <a
            key={key}
            href={href}
            target="_blank"
            rel="noreferrer"
            className="underline decoration-[var(--accent)]/60 underline-offset-2 hover:text-[var(--accent-text)]"
          >
            {label}
          </a>
        );
      }
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return <em key={key}>{part.slice(1, -1)}</em>;
    }
    return <Fragment key={key}>{part}</Fragment>;
  });
}

/**
 * Zero-dependency safe inline Markdown renderer styled for Graphite x Liquid Glass UI.
 * Supports bold, italic, inline code, links (http/https/mailto), and bullet lists without dangerouslySetInnerHTML.
 */
export function GlassMarkdown({ children, inline = false, className = '' }: GlassMarkdownProps) {
  if (inline) {
    return <span className={`reading-width inline ${className}`}>{renderInline(children, 'in')}</span>;
  }

  const lines = children.split(/\r?\n/);
  return (
    <div className={`reading-width space-y-1.5 ${className}`}>
      {lines.map((line, i) => {
        const trimmed = line.trim();
        if (!trimmed) return null;
        if (/^[-*]\s+/.test(trimmed)) {
          return (
            <div key={i} className="flex items-start gap-2 pl-2">
              <span aria-hidden="true" className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-current opacity-60" />
              <span>{renderInline(trimmed.replace(/^[-*]\s+/, ''), `li-${i}`)}</span>
            </div>
          );
        }
        return <p key={i}>{renderInline(line, `p-${i}`)}</p>;
      })}
    </div>
  );
}
