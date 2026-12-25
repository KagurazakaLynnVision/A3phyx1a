import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

interface GlassMarkdownProps {
  children: string;
  inline?: boolean;
  className?: string;
}

/**
 * Safe GFM Markdown renderer styled for Graphite × Liquid Glass UI.
 * Supports bold, inline code, links, lists, and tables without dangerouslySetInnerHTML.
 */
export function GlassMarkdown({ children, inline = false, className = '' }: GlassMarkdownProps) {
  return (
    <div className={inline ? `inline ${className}` : `space-y-1.5 ${className}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          p: ({ children: node }) => (inline ? <span>{node}</span> : <p>{node}</p>),
          strong: ({ children: node }) => (
            <strong className="font-semibold text-[var(--text-primary)]">{node}</strong>
          ),
          code: ({ children: node }) => (
            <code className="rounded bg-[var(--accent-soft)] px-1 py-0.5 font-mono text-[0.92em] text-[var(--accent-text)]">
              {node}
            </code>
          ),
          a: ({ href, children: node }) => (
            <a
              href={href}
              target="_blank"
              rel="noreferrer"
              className="underline decoration-[var(--accent)]/60 underline-offset-2 hover:text-[var(--accent-text)]"
            >
              {node}
            </a>
          ),
          ul: ({ children: node }) => <ul className="list-disc space-y-1 pl-4">{node}</ul>,
          ol: ({ children: node }) => <ol className="list-decimal space-y-1 pl-4">{node}</ol>,
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
