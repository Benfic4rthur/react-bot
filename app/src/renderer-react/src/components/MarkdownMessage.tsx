import type { OpenJobLinkResult } from "@openbot/contracts/ipc-jobs";
import type { Token, Tokens } from "marked";
import { createContext, type ReactNode, useContext, useState } from "react";
import { type Flowchart, isFlowchartSource, parseFlowchart } from "../lib/flowchart";
import { isListToken, isTableToken, markdownBlocks } from "../lib/markdown-blocks";

export type LinkOpener = (target: string) => Promise<OpenJobLinkResult>;

const LinkOpenerContext = createContext<LinkOpener | null>(null);

const LINK_NOTES: Partial<Record<OpenJobLinkResult, string>> = {
  missing: "arquivo não encontrado",
  blocked: "fora da pasta do projeto",
  revealed: "mostrado na pasta",
};

export function MarkdownMessage({
  text,
  activeBlock,
  onOpenLink,
}: {
  text: string;
  activeBlock?: number | null;
  onOpenLink?: LinkOpener;
}) {
  return (
    <LinkOpenerContext.Provider value={onOpenLink ?? null}>
      <MarkdownBlocks text={text} activeBlock={activeBlock} />
    </LinkOpenerContext.Provider>
  );
}

function MarkdownLink({ href, children }: { href: string; children: ReactNode }) {
  const open = useContext(LinkOpenerContext);
  const [note, setNote] = useState<string | null>(null);
  if (!open) {
    return (
      <span className="underline decoration-white/30" title={href}>
        {children}
      </span>
    );
  }
  return (
    <span>
      <button
        type="button"
        title={href}
        onClick={() => {
          setNote(null);
          void open(href)
            .then((result) => setNote(LINK_NOTES[result] ?? null))
            .catch(() => setNote("não foi possível abrir"));
        }}
        className="cursor-pointer text-sky-300 underline decoration-sky-300/40 underline-offset-2 transition hover:text-sky-200 hover:decoration-sky-200"
      >
        {children}
      </button>
      {note && <span className="ml-1.5 text-xs text-zinc-500">({note})</span>}
    </span>
  );
}

function MarkdownBlocks({ text, activeBlock }: { text: string; activeBlock?: number | null }) {
  let index = -1;
  const blocks = markdownBlocks(text).map((token) => {
    index += 1;
    const rendered = renderBlock(token, index);
    if (rendered === null || activeBlock === undefined || activeBlock === null) return rendered;
    return (
      <div
        key={`block-${index}`}
        className={
          index === activeBlock
            ? "-mx-2 rounded-lg bg-sky-400/[0.08] px-2 py-1 ring-1 ring-sky-300/25 transition-colors"
            : "transition-colors"
        }
      >
        {rendered}
      </div>
    );
  });
  return <div className="space-y-3 break-words text-sm leading-6 text-zinc-100">{blocks}</div>;
}

function renderBlocks(tokens: Token[] | undefined): ReactNode[] {
  return (tokens ?? []).map((token, index) => renderBlock(token, index));
}

function renderBlock(token: Token, key: number): ReactNode {
  if (isListToken(token)) return renderList(token, key);
  if (isTableToken(token)) return renderTable(token, key);
  switch (token.type) {
    case "space":
    case "def":
      return null;
    case "hr":
      return <hr key={key} className="border-white/[0.08]" />;
    case "heading":
      return (
        <p key={key} className={token.depth <= 2 ? "text-base font-semibold" : "font-semibold"}>
          {renderInline(token.tokens)}
        </p>
      );
    case "paragraph":
      return <p key={key}>{renderInline(token.tokens)}</p>;
    case "code": {
      const chart = isFlowchartSource(token.lang, token.text) ? parseFlowchart(token.text) : null;
      if (chart) return <FlowchartBlock key={key} chart={chart} source={token.text} />;
      return (
        <pre
          key={key}
          className="overflow-x-auto rounded-lg border border-white/[0.08] bg-[#0f1012] p-3 font-mono text-xs leading-5 text-zinc-200"
        >
          {token.text}
        </pre>
      );
    }
    case "blockquote":
      return (
        <blockquote key={key} className="space-y-2 border-l-2 border-white/[0.15] pl-3 text-zinc-300">
          {renderBlocks(token.tokens)}
        </blockquote>
      );
    case "html":
      return <p key={key}>{token.text}</p>;
    case "text":
      return <p key={key}>{"tokens" in token && token.tokens ? renderInline(token.tokens) : token.text}</p>;
  }
  return <p key={key}>{token.raw}</p>;
}

function renderList(list: { ordered: boolean; items: Tokens.ListItem[] }, key: number): ReactNode {
  const items = keyed(list.items, "item").map(({ item, id }) => (
    <li key={id} className="pl-1">
      {renderListItem(item)}
    </li>
  ));
  return list.ordered ? (
    <ol key={key} className="list-decimal space-y-1 pl-5">
      {items}
    </ol>
  ) : (
    <ul key={key} className="list-disc space-y-1 pl-5">
      {items}
    </ul>
  );
}

function renderListItem(item: Tokens.ListItem): ReactNode[] {
  return item.tokens.map((child, position) => {
    if (child.type === "text")
      return <span key={child.raw}>{"tokens" in child && child.tokens ? renderInline(child.tokens) : child.text}</span>;
    return renderBlock(child, position);
  });
}

function renderTable(table: { header: Tokens.TableCell[]; rows: Tokens.TableCell[][] }, key: number): ReactNode {
  return (
    <div key={key} className="overflow-x-auto rounded-lg border border-white/[0.08]">
      <table className="w-full border-collapse text-left text-[13px]">
        <thead className="bg-white/[0.04]">
          <tr>
            {keyed(table.header, "head").map(({ item: cell, id }) => (
              <th key={id} className="border-b border-white/[0.08] px-3 py-2 font-semibold text-zinc-200">
                {renderInline(cell.tokens)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {keyed(table.rows, "row").map(({ item: row, id: rowId }) => (
            <tr key={rowId} className="border-b border-white/[0.05] last:border-b-0">
              {keyed(row, rowId).map(({ item: cell, id }) => (
                <td key={id} className="px-3 py-2 align-top text-zinc-300">
                  {renderInline(cell.tokens)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function renderInline(tokens: Token[] | undefined): ReactNode[] {
  return (tokens ?? []).map((token, index) => renderInlineToken(token, index));
}

function renderInlineToken(token: Token, key: number): ReactNode {
  switch (token.type) {
    case "strong":
      return (
        <strong key={key} className="font-semibold text-white">
          {renderInline(token.tokens)}
        </strong>
      );
    case "em":
      return <em key={key}>{renderInline(token.tokens)}</em>;
    case "del":
      return <del key={key}>{renderInline(token.tokens)}</del>;
    case "codespan":
      return (
        <code key={key} className="rounded bg-white/[0.07] px-1 py-0.5 font-mono text-[12px] text-zinc-200">
          {token.text}
        </code>
      );
    case "br":
      return <br key={key} />;
    case "link":
      return (
        <MarkdownLink key={key} href={token.href}>
          {renderInline(token.tokens)}
        </MarkdownLink>
      );
    case "text":
      return <span key={key}>{"tokens" in token && token.tokens ? renderInline(token.tokens) : token.text}</span>;
    case "escape":
    case "html":
      return <span key={key}>{token.text}</span>;
  }
  return <span key={key}>{token.raw}</span>;
}

function keyed<T>(items: readonly T[], prefix: string): Array<{ item: T; id: string }> {
  let position = 0;
  return items.map((item) => {
    position += 1;
    return { item, id: `${prefix}-${position}` };
  });
}

function FlowchartBlock({ chart, source }: { chart: Flowchart; source: string }) {
  const [showSource, setShowSource] = useState(false);
  return (
    <figure className="rounded-lg border border-white/[0.08] bg-[#0f1012] p-3">
      {showSource ? (
        <pre className="overflow-x-auto font-mono text-xs leading-5 text-zinc-200">{source}</pre>
      ) : (
        <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-3">
          {chart.columns.map((column, index) => (
            <div key={column.map((node) => node.id).join("-")} className="flex items-center gap-2">
              {index > 0 && (
                <span aria-hidden="true" className="text-zinc-500">
                  →
                </span>
              )}
              <div className="flex flex-col gap-2">
                {column.map((node) => (
                  <div
                    key={node.id}
                    className={`max-w-[11rem] border border-white/[0.12] bg-[#18191d] px-2.5 py-1.5 text-center text-xs leading-snug text-zinc-100 ${
                      node.shape === "decision"
                        ? "rounded-md border-amber-300/30 bg-amber-400/[0.06]"
                        : node.shape === "round"
                          ? "rounded-full"
                          : "rounded-md"
                    }`}
                  >
                    {node.incomingLabels.length > 0 && (
                      <span className="mb-0.5 block text-[10px] text-zinc-500">{node.incomingLabels.join(" / ")}</span>
                    )}
                    {node.label}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
      <figcaption className="mt-2 flex justify-end">
        <button
          type="button"
          onClick={() => setShowSource((value) => !value)}
          className="rounded px-1.5 text-[11px] text-zinc-500 transition hover:text-zinc-200"
        >
          {showSource ? "Ver diagrama" : "Ver código"}
        </button>
      </figcaption>
    </figure>
  );
}
