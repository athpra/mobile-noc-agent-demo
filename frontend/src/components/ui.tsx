import { Check, Copy, Info } from 'lucide-react'
import { Fragment, useState, type ReactNode } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'

const linkProps: Components = {
  a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel="noreferrer noopener" />,
}
const inlineProps: Components = { ...linkProps, p: ({ children }) => <Fragment>{children}</Fragment> }

/**
 * Markdown from the agent and the tools (GFM tables included). Raw HTML in
 * it is not rendered, so model or tool output cannot inject markup.
 */
export function Markdown({ text, inline = false }: { text: string; inline?: boolean }) {
  const Tag = inline ? 'span' : 'div'
  return (
    <Tag className="md">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={inline ? inlineProps : linkProps}>
        {text}
      </ReactMarkdown>
    </Tag>
  )
}

export function SectionTitle({ title, note }: { title: string; note?: string }) {
  return (
    <div className="section-title">
      <h2>{title}</h2>
      {note && <small>{note}</small>}
    </div>
  )
}

export function Notice({ tone, icon, children }: { tone: 'warning' | 'error' | 'info'; icon?: ReactNode; children: ReactNode }) {
  return (
    <div className={`notice ${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      {icon}
      <div>{children}</div>
    </div>
  )
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <b>{title}</b>
      {children}
    </div>
  )
}

/** "?" style help: shows on hover and on keyboard focus. */
export function Help({ text }: { text: string }) {
  return (
    <span className="help" tabIndex={0} role="note" aria-label={text} data-tip={text}>
      <Info size={14} aria-hidden="true" />
    </span>
  )
}

const PY_TOKENS =
  /(#[^\n]*)|("""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|\b(and|as|assert|break|class|continue|def|del|elif|else|except|False|finally|for|from|global|if|import|in|is|lambda|None|nonlocal|not|or|pass|raise|return|True|try|while|with|yield)\b|\b(\d+(?:\.\d+)?)\b|\b(print|len|range|sorted|sum|min|max|round|list|dict|set|str|int|float)(?=\()/g

function highlightPython(code: string): ReactNode[] {
  const out: ReactNode[] = []
  let last = 0
  for (const m of code.matchAll(PY_TOKENS)) {
    const at = m.index
    if (at > last) out.push(code.slice(last, at))
    const kind = m[1] ? 'tok-comment' : m[2] ? 'tok-string' : m[3] ? 'tok-keyword' : m[4] ? 'tok-number' : 'tok-builtin'
    out.push(
      <span key={at} className={kind}>
        {m[0]}
      </span>,
    )
    last = at + m[0].length
  }
  if (last < code.length) out.push(code.slice(last))
  return out
}

function diffLines(diff: string): ReactNode[] {
  return diff.replace(/\n$/, '').split('\n').map((line, i) => {
    const kind =
      line.startsWith('+++') || line.startsWith('---')
        ? 'diff-file'
        : line.startsWith('+')
          ? 'diff-add'
          : line.startsWith('-')
            ? 'diff-del'
            : line.startsWith('@@')
              ? 'diff-hunk'
              : undefined
    return (
      // One block per line, so each line's background spans the full width.
      <span key={i} className={kind ? `diff-line ${kind}` : 'diff-line'}>
        {line || ' '}
      </span>
    )
  })
}

/** Code with a copy button; Python is highlighted and diffs are coloured per line. */
export function CodeBlock({ code, language = 'text' }: { code: string; language?: 'python' | 'diff' | 'text' }) {
  const [copied, setCopied] = useState(false)
  const copy = () => {
    void navigator.clipboard?.writeText(code).then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    })
  }
  return (
    <div className="code">
      <button type="button" className="code-copy" onClick={copy} aria-label={copied ? 'Copied' : 'Copy to clipboard'}>
        {copied ? <Check size={14} /> : <Copy size={14} />}
      </button>
      <pre>
        <code>{language === 'python' ? highlightPython(code) : language === 'diff' ? diffLines(code) : code}</code>
      </pre>
    </div>
  )
}
