"use client";

import React, { useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import { Highlight, themes } from "prism-react-renderer";
import { Check, Copy, ExternalLink, ChevronRight, Image as ImageIcon, ZoomIn } from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

/** Check whether a URL points to an image (including ChatGPT/OpenAI inline image URLs) */
function isImageUrl(url?: string): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (trimmed.startsWith("data:image/") || trimmed.startsWith("/api/images/")) return true;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (
      host === "images.openai.com" ||
      host.endsWith(".oaidalleapiprodscus.blob.core.windows.net") ||
      parsed.searchParams.get("purpose") === "inline"
    ) {
      return true;
    }
    const pathname = parsed.pathname.toLowerCase();
    return /\.(png|jpe?g|webp|gif|svg|avif|bmp)$/i.test(pathname);
  } catch {
    return /\.(png|jpe?g|webp|gif|svg|avif|bmp)(\?.*)?$/i.test(trimmed);
  }
}

/**
 * Convert standalone ChatGPT-style image links `[alt](https://images.openai.com/...)`
 * into Markdown image syntax `![alt](...)`, skipping fenced code blocks.
 */
function wrapPlainHexColors(line: string): string {
  // Preserve inline code spans and URLs so we only wrap standalone HEX codes in plain text
  const parts = line.split(/(`[^`]*`|https?:\/\/[^\s)]+)/g);
  return parts
    .map((part) => {
      if (part.startsWith("`") || part.startsWith("http://") || part.startsWith("https://")) {
        return part;
      }
      return part.replace(
        /(^|[\s(>|:;,])(#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3}))(?=$|[\s)<.,;:!?|])/g,
        "$1`$2`"
      );
    })
    .join("");
}

const PALETTE_LINE_RE =
  /^\s*(?:[-*]\s+)?([^#\n`]+?)\s*(?:[:—–-]\s*)?`?(#[0-9a-fA-F]{6}|#[0-9a-fA-F]{3})`?\s*$/;

function parsePaletteLine(line: string): { label: string; hex: string } | null {
  if (!line || line.includes("http://") || line.includes("https://")) return null;
  const trimmed = line.trim();
  if (trimmed.startsWith("#") || trimmed.startsWith(">")) return null;
  const match = line.match(PALETTE_LINE_RE);
  if (!match) return null;
  const label = match[1].replace(/\s*[:—–-]\s*$/, "").trim();
  if (!label || label.length > 60) return null;
  return { label, hex: match[2].toUpperCase() };
}

function normalizeChatGptImages(content: string): string {
  const lines = content.split("\n");
  const result: string[] = [];
  let inFence = false;
  const standaloneLinkRe = /^\s*\[((?:\\.|[^\]])*)\]\((https?:\/\/[^\s)]+)\)\s*$/;

  let i = 0;
  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) {
      inFence = !inFence;
      result.push(rawLine);
      i++;
      continue;
    }

    if (inFence) {
      result.push(rawLine);
      i++;
      continue;
    }

    // Group 2+ consecutive (or single-blank-line-separated) "Label #HEX" lines into a palette block
    const firstItem = parsePaletteLine(rawLine);
    if (firstItem) {
      const paletteItems: { label: string; hex: string }[] = [firstItem];
      let j = i + 1;
      while (j < lines.length) {
        const nextLine = lines[j];
        if (nextLine.trim() === "" && j + 1 < lines.length) {
          const afterBlank = parsePaletteLine(lines[j + 1]);
          if (afterBlank) {
            paletteItems.push(afterBlank);
            j += 2;
            continue;
          }
          break;
        }
        const nextItem = parsePaletteLine(nextLine);
        if (nextItem) {
          paletteItems.push(nextItem);
          j++;
          continue;
        }
        break;
      }

      if (paletteItems.length >= 2) {
        result.push("```palette");
        paletteItems.forEach((item) => {
          result.push(`${item.label}|${item.hex}`);
        });
        result.push("```");
        i = j;
        continue;
      }
    }

    const processed = rawLine.replace(
      /\\<(\/?)(details|summary|strong|em|b|i|code|kbd|mark|br)(\b[^>]*)>/gi,
      "<$1$2$3>"
    );
    const match = processed.match(standaloneLinkRe);
    if (match && isImageUrl(match[2])) {
      result.push(`![${match[1]}](${match[2]})`);
    } else {
      result.push(wrapPlainHexColors(processed));
    }
    i++;
  }

  return result.join("\n");
}

/** Safe sanitize schema allowing details/summary and standard formatting while preventing arbitrary unsafe HTML (scripts, iframes, on* handlers) */
const markdownSanitizeSchema = {
  ...defaultSchema,
  tagNames: [
    ...(defaultSchema.tagNames || []),
    "details",
    "summary",
    "kbd",
    "mark",
    "sup",
    "sub",
    "abbr",
  ],
  attributes: {
    ...defaultSchema.attributes,
    details: ["open", "className"],
    summary: ["className"],
    code: [...(defaultSchema.attributes?.code || []), "className", "inline"],
    span: [...(defaultSchema.attributes?.span || []), "className"],
    div: [...(defaultSchema.attributes?.div || []), "className"],
    a: [...(defaultSchema.attributes?.a || []), "target", "rel", "className"],
    img: [...(defaultSchema.attributes?.img || []), "src", "alt", "title", "width", "height", "loading", "className"],
  },
};

/** Normalize language name for Prism */
function normalizeLanguage(lang?: string): string {
  if (!lang) return "typescript";
  const clean = lang.toLowerCase().trim();
  switch (clean) {
    case "js":
    case "javascript":
      return "javascript";
    case "ts":
    case "typescript":
      return "typescript";
    case "tsx":
      return "tsx";
    case "jsx":
      return "jsx";
    case "py":
    case "python":
      return "python";
    case "html":
    case "xml":
    case "svg":
      return "markup";
    case "css":
    case "scss":
    case "sass":
      return "css";
    case "json":
      return "json";
    case "sql":
      return "sql";
    case "bash":
    case "sh":
    case "shell":
    case "zsh":
      return "bash";
    case "cpp":
    case "c":
      return "cpp";
    case "go":
      return "go";
    case "rust":
    case "rs":
      return "rust";
    case "yaml":
    case "yml":
      return "yaml";
    case "markdown":
    case "md":
      return "markdown";
    default:
      return clean || "clike";
  }
}

/** Code block with Prism syntax highlighting and 1-click Copy */
export function CodeBlock({
  code,
  language,
}: {
  code: string;
  language: string;
}) {
  const [copied, setCopied] = useState(false);
  const normalizedLang = normalizeLanguage(language);

  const handleCopy = () => {
    navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="relative group my-2.5 rounded-lg border border-border/80 overflow-hidden bg-[#1e1e1e] text-zinc-100 shadow-sm text-xs">
      {/* Header bar with Language tag and Copy button */}
      <div className="flex items-center justify-between px-3 py-1.5 bg-[#252526] border-b border-border/40 text-[11px] text-zinc-400 font-mono select-none">
        <span className="uppercase tracking-wider font-semibold text-[10px] text-zinc-300">
          {language || "code"}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="h-6 px-2 rounded hover:bg-zinc-700/60 border border-transparent hover:border-zinc-600/60 text-[11px] text-zinc-300 hover:text-white transition-all flex items-center gap-1.5 font-sans cursor-pointer"
          title="Скопировать код"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-emerald-400" />
              <span className="text-emerald-400 font-medium">Скопировано!</span>
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" />
              <span>Копировать</span>
            </>
          )}
        </button>
      </div>

      {/* Highlighted Code */}
      <Highlight theme={themes.vsDark} code={code.trimEnd()} language={normalizedLang}>
        {({ style, tokens, getLineProps, getTokenProps }) => (
          <pre
            style={style}
            className="p-3 m-0 overflow-x-auto font-mono text-[11px] leading-relaxed select-text bg-[#1e1e1e]"
          >
            {tokens.map((line, i) => {
              const lineProps = getLineProps({ line });
              return (
                <div key={i} {...lineProps} className="table-row">
                  <span className="table-cell select-none pr-3 text-right text-zinc-600 font-mono text-[10px] opacity-70 w-6">
                    {i + 1}
                  </span>
                  <span className="table-cell">
                    {line.map((token, key) => {
                      const tokenProps = getTokenProps({ token });
                      return <span key={key} {...tokenProps} />;
                    })}
                  </span>
                </div>
              );
            })}
          </pre>
        )}
      </Highlight>
    </div>
  );
}

const HEX_COLOR_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

/** Clickable inline color swatch pill with one-click HEX copy */
function ColorSwatchBadge({ hex }: { hex: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    navigator.clipboard.writeText(hex);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      title={`Скопировать цвет ${hex}`}
      className="inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded-md border border-border bg-card hover:bg-muted/60 font-mono text-[11px] font-medium text-foreground align-middle transition-colors cursor-pointer"
    >
      <span
        className="inline-block h-3.5 w-3.5 rounded-[3px] border border-border shrink-0"
        style={{ backgroundColor: hex }}
      />
      <span>{hex}</span>
      {copied ? (
        <Check className="h-3 w-3 text-primary shrink-0" />
      ) : (
        <Copy className="h-2.5 w-2.5 text-muted-foreground shrink-0" />
      )}
    </button>
  );
}

/** Clean aligned palette list block for grouped "Label #HEX" lines */
function ColorPaletteBlock({ raw }: { raw: string }) {
  const [copiedHex, setCopiedHex] = useState<string | null>(null);
  const items = raw
    .split("\n")
    .map((line) => {
      const sepIdx = line.lastIndexOf("|");
      if (sepIdx === -1) return null;
      return {
        label: line.slice(0, sepIdx).trim(),
        hex: line.slice(sepIdx + 1).trim(),
      };
    })
    .filter((item): item is { label: string; hex: string } => Boolean(item && item.hex));

  if (items.length === 0) return null;

  const handleCopy = (hex: string) => {
    navigator.clipboard.writeText(hex);
    setCopiedHex(hex);
    setTimeout(() => setCopiedHex((prev) => (prev === hex ? null : prev)), 1500);
  };

  return (
    <div className="my-2.5 rounded-lg border border-border bg-card overflow-hidden divide-y divide-border/60">
      {items.map((item, idx) => {
        const isCopied = copiedHex === item.hex;
        return (
          <button
            key={`${item.hex}-${idx}`}
            type="button"
            onClick={() => handleCopy(item.hex)}
            title={`Нажмите, чтобы скопировать ${item.hex}`}
            className="w-full flex items-center justify-between gap-3 px-3 py-2 text-left hover:bg-muted/40 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <span
                className="h-5 w-5 rounded-md border border-border shrink-0"
                style={{ backgroundColor: item.hex }}
              />
              <span className="text-xs font-medium text-foreground truncate">
                {item.label}
              </span>
            </div>
            <span className="inline-flex items-center gap-1.5 font-mono text-xs text-muted-foreground shrink-0">
              <span>{item.hex}</span>
              {isCopied ? (
                <Check className="h-3.5 w-3.5 text-primary shrink-0" />
              ) : (
                <Copy className="h-3 w-3 shrink-0" />
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}

interface ElementWithNodeProps {
  children?: React.ReactNode;
  node?: {
    tagName?: string;
  };
}

function MarkdownSummary({ children }: { children?: React.ReactNode }) {
  return <>{children}</>;
}

function isSummaryElement(
  child: React.ReactNode
): child is React.ReactElement<ElementWithNodeProps> {
  if (!React.isValidElement<ElementWithNodeProps>(child)) return false;
  if (child.type === "summary" || child.type === MarkdownSummary) return true;
  if (typeof child.type === "function" && child.type.name === "summary") return true;
  if (child.props?.node?.tagName === "summary") return true;
  return false;
}

/** Smooth animated Accordion component for Markdown details/summary */
function MarkdownAccordion({
  open: initialOpen,
  className = "",
  children,
}: {
  open?: boolean | string;
  className?: string;
  children?: React.ReactNode;
}) {
  const isDefaultOpen =
    initialOpen === "" ||
    initialOpen === true ||
    initialOpen === "open" ||
    initialOpen === "true";
  const [isOpen, setIsOpen] = useState(isDefaultOpen);

  const childArray = React.Children.toArray(children);
  const summaryElement = childArray.find(isSummaryElement);
  const otherChildren = summaryElement
    ? childArray.filter((c) => c !== summaryElement)
    : childArray;

  const summaryContent = summaryElement
    ? summaryElement.props.children
    : "Подробнее";

  return (
    <div
      className={`my-2.5 rounded-lg border border-border/80 bg-card overflow-hidden text-xs shadow-2xs transition-colors ${className || ""}`}
    >
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-expanded={isOpen}
        className={`w-full flex items-center gap-2 px-3 py-2 cursor-pointer font-medium text-foreground bg-muted/30 hover:bg-muted/60 transition-colors select-none text-left ${
          isOpen ? "border-b border-border/60" : ""
        }`}
      >
        <ChevronRight
          className={`h-3.5 w-3.5 shrink-0 transition-transform duration-200 ease-out ${
            isOpen ? "rotate-90 text-primary" : "text-muted-foreground"
          }`}
        />
        <span className="flex-1 leading-snug">{summaryContent}</span>
      </button>

      <div
        className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
          isOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
        }`}
      >
        <div className="overflow-hidden">
          {otherChildren.length > 0 && (
            <div className="p-3 pt-2.5 space-y-2 bg-background/50 text-foreground/90">
              {otherChildren}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** Safe inline/block image renderer with click-to-zoom lightbox and graceful fallback */
function MarkdownImage({
  src,
  alt,
}: {
  src?: string;
  alt?: string;
}) {
  const [failed, setFailed] = useState(false);
  const [zoomOpen, setZoomOpen] = useState(false);
  if (!src) return null;

  const cleanAlt = alt?.replace(/\\([\[\]])/g, "$1").trim() || "";

  if (failed) {
    return (
      <a
        href={src}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 my-1.5 rounded-lg border border-border bg-muted/30 text-primary hover:bg-primary/5 text-xs font-medium"
      >
        <ImageIcon className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate max-w-[320px]">{cleanAlt || "Открыть изображение"}</span>
        <ExternalLink className="h-3 w-3 shrink-0" />
      </a>
    );
  }

  return (
    <span className="block my-2.5">
      <button
        type="button"
        onClick={() => setZoomOpen(true)}
        title="Нажмите, чтобы увеличить"
        className="relative inline-block max-w-full group cursor-zoom-in text-left"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt={cleanAlt}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="max-h-[420px] w-auto max-w-full rounded-lg border border-border bg-muted/20 object-contain transition-colors group-hover:border-primary/50"
        />
        <span className="absolute bottom-2 right-2 p-1.5 rounded-md bg-background/85 border border-border text-foreground opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none">
          <ZoomIn className="h-3.5 w-3.5 text-primary" />
        </span>
      </button>
      {cleanAlt && cleanAlt.toLowerCase() !== "image" && (
        <span className="block text-[11px] text-muted-foreground mt-1 leading-snug">
          {cleanAlt}
        </span>
      )}

      <Dialog open={zoomOpen} onOpenChange={setZoomOpen}>
        <DialogContent className="p-3 gap-2 sm:max-w-[90vw] w-fit max-w-[95vw] max-h-[92vh] flex flex-col border border-border">
          <DialogTitle className="sr-only">
            {cleanAlt || "Просмотр изображения"}
          </DialogTitle>
          <div className="flex items-center justify-center overflow-auto min-h-0">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={src}
              alt={cleanAlt}
              referrerPolicy="no-referrer"
              className="max-h-[80vh] max-w-[86vw] w-auto h-auto rounded-md object-contain"
            />
          </div>
          <div className="flex items-center justify-between gap-3 pt-1.5 border-t border-border text-[11px] text-muted-foreground">
            <span className="truncate max-w-[60vw]">
              {cleanAlt && cleanAlt.toLowerCase() !== "image" ? cleanAlt : "Изображение"}
            </span>
            <a
              href={src}
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary hover:underline font-medium inline-flex items-center gap-1 shrink-0"
            >
              <span>Оригинал</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </DialogContent>
      </Dialog>
    </span>
  );
}

export interface MarkdownViewerProps {
  content: string;
  className?: string;
  onToggleCheckbox?: (lineIndex: number) => void;
}

export function MarkdownViewer({
  content,
  className = "",
}: MarkdownViewerProps) {
  if (!content) return null;
  const normalizedContent = normalizeChatGptImages(content);

  return (
    <div className={`text-xs leading-relaxed text-foreground space-y-2 select-text ${className}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeRaw, [rehypeSanitize, markdownSanitizeSchema]]}
        components={{
          h1: ({ children }) => (
            <h1 className="text-sm font-bold text-foreground mt-3 mb-1.5 first:mt-0 tracking-tight">
              {children}
            </h1>
          ),
          h2: ({ children }) => (
            <h2 className="text-xs font-bold text-foreground mt-2.5 mb-1 tracking-tight">
              {children}
            </h2>
          ),
          h3: ({ children }) => (
            <h3 className="text-xs font-semibold text-foreground mt-2 mb-1">
              {children}
            </h3>
          ),
          h4: ({ children }) => (
            <h4 className="text-[11px] font-semibold text-foreground mt-1.5 mb-0.5">
              {children}
            </h4>
          ),
          p: ({ children }) => (
            <p className="my-1.5 leading-relaxed text-foreground/90 first:mt-0 last:mb-0">
              {children}
            </p>
          ),
          strong: ({ children }) => (
            <strong className="font-semibold text-foreground">{children}</strong>
          ),
          em: ({ children }) => <em className="italic">{children}</em>,
          del: ({ children }) => <del className="opacity-60 line-through">{children}</del>,
          blockquote: ({ children }) => {
            return (
              <blockquote className="border-l-2 border-primary pl-3 py-1.5 my-2.5 bg-primary/5 rounded-r text-xs text-foreground/90 leading-relaxed">
                {children}
              </blockquote>
            );
          },
          ul: ({ children }) => (
            <ul className="list-disc pl-5 my-1.5 space-y-0.5 text-xs text-foreground/90 marker:text-primary">
              {children}
            </ul>
          ),
          ol: ({ children }) => (
            <ol className="list-decimal pl-5 my-1.5 space-y-0.5 text-xs text-foreground/90 marker:text-primary font-mono marker:font-sans">
              {children}
            </ol>
          ),
          li: ({ children }) => <li className="text-xs leading-relaxed">{children}</li>,
          hr: () => <hr className="my-3 border-border/60" />,
          img: ({ src, alt }) => (
            <MarkdownImage
              src={typeof src === "string" ? src : undefined}
              alt={typeof alt === "string" ? alt : undefined}
            />
          ),
          a: ({ href, children }) => {
            if (isImageUrl(href)) {
              return (
                <MarkdownImage
                  src={href}
                  alt={typeof children === "string" ? children : undefined}
                />
              );
            }
            return (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary hover:underline font-medium inline-flex items-center gap-0.5"
              >
                <span>{children}</span>
                <ExternalLink className="h-2.5 w-2.5 shrink-0" />
              </a>
            );
          },
          details: ({ children, open, className }) => (
            <MarkdownAccordion open={open as boolean | string | undefined} className={className}>
              {children}
            </MarkdownAccordion>
          ),
          summary: MarkdownSummary,
          table: ({ children }) => (
            <div className="my-2.5 overflow-x-auto rounded-lg border border-border/80 bg-card">
              <table className="w-full text-xs text-left border-collapse min-w-full">
                {children}
              </table>
            </div>
          ),
          thead: ({ children }) => (
            <thead className="bg-muted/60 text-foreground font-semibold border-b border-border/80">
              {children}
            </thead>
          ),
          tbody: ({ children }) => (
            <tbody className="divide-y divide-border/40 bg-card">{children}</tbody>
          ),
          tr: ({ children }) => (
            <tr className="hover:bg-muted/30 transition-colors">{children}</tr>
          ),
          th: ({ children }) => (
            <th className="px-3 py-2 text-[11px] font-semibold text-foreground">
              {children}
            </th>
          ),
          td: ({ children }) => (
            <td className="px-3 py-1.5 text-xs text-foreground/90 align-top">
              {children}
            </td>
          ),
          input: ({ type, checked }) => {
            if (type === "checkbox") {
              return (
                <span
                  className={`inline-flex items-center justify-center h-3.5 w-3.5 rounded-[4px] border mr-1.5 align-middle select-none ${
                    checked
                      ? "bg-primary text-primary-foreground border-primary"
                      : "border-border bg-background"
                  }`}
                >
                  {checked && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                </span>
              );
            }
            return null;
          },
          code: ({ className, children, node: _node, ...props }) => {
            const match = /language-(\w+)/.exec(className || "");
            const isCodeBlock = match || String(children).includes("\n");

            if (isCodeBlock) {
              if (match?.[1] === "palette") {
                return <ColorPaletteBlock raw={String(children).replace(/\n$/, "")} />;
              }
              return (
                <CodeBlock
                  code={String(children).replace(/\n$/, "")}
                  language={match ? match[1] : ""}
                />
              );
            }

            const textContent = String(children).trim();
            if (HEX_COLOR_RE.test(textContent)) {
              return <ColorSwatchBadge hex={textContent} />;
            }

            return (
              <code
                className="px-1.5 py-0.5 rounded bg-muted font-mono text-[11px] text-primary border border-border/40 font-medium"
                {...props}
              >
                {children}
              </code>
            );
          },
        }}
      >
        {normalizedContent}
      </ReactMarkdown>
    </div>
  );
}

/**
 * Backward-compatible helper to render markdown text in any component.
 */
export function renderMarkdown(
  text: string,
  onToggleCheckbox?: (lineIndex: number) => void
): React.ReactNode {
  if (!text) return null;
  return <MarkdownViewer content={text} onToggleCheckbox={onToggleCheckbox} />;
}
