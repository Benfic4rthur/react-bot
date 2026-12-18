export interface FlowNode {
  id: string;
  label: string;
  shape: "box" | "round" | "decision";
  incomingLabels: string[];
}

export interface Flowchart {
  columns: FlowNode[][];
}

const HEADER = /^(?:flowchart|graph)(?:\s+(?:TD|TB|BT|LR|RL))?\s*;?$/iu;
const ARROW = /\s*(?:-->|---|==>|-\.->|--\s+[^-]+?\s+-->|==\s+[^=]+?\s+==>)(?:\|([^|]*)\|)?\s*/u;
const NODE =
  /^([A-Za-z0-9_]+)\s*(?:\(\((.+)\)\)|\(\[(.+)\]\)|\[\((.+)\)\]|\[\[(.+)\]\]|\[(.+)\]|\((.+)\)|\{(.+)\}|>(.+)\])?$/u;
const MAX_NODES = 40;

export function isFlowchartSource(language: string | undefined, text: string): boolean {
  const lang = (language ?? "").trim().toLowerCase();
  const first = text.trim().split("\n")[0]?.trim() ?? "";
  return (lang === "mermaid" || lang === "" || lang === "flowchart") && HEADER.test(first);
}

export function parseFlowchart(text: string): Flowchart | null {
  const lines = text
    .split("\n")
    .map((line) => line.replace(/%%.*$/u, "").trim())
    .filter(Boolean);
  if (!lines[0] || !HEADER.test(lines[0])) return null;
  const nodes = new Map<string, FlowNode>();
  const edges: { from: string; to: string; label: string }[] = [];
  const order: string[] = [];

  const readNode = (raw: string): string | null => {
    const match = NODE.exec(raw.trim());
    if (!match?.[1]) return null;
    const id = match[1];
    const rawLabel = match.slice(2).find((part) => part !== undefined);
    const shape: FlowNode["shape"] =
      match[8] !== undefined ? "decision" : match[7] !== undefined || match[2] !== undefined ? "round" : "box";
    const existing = nodes.get(id);
    if (existing) {
      if (rawLabel !== undefined) {
        existing.label = cleanLabel(rawLabel);
        existing.shape = shape;
      }
      return id;
    }
    nodes.set(id, { id, label: rawLabel === undefined ? id : cleanLabel(rawLabel), shape, incomingLabels: [] });
    order.push(id);
    return id;
  };

  for (const line of lines.slice(1)) {
    if (/^(?:subgraph|end|style|classDef|class|linkStyle|click|direction)\b/iu.test(line)) continue;
    for (const statement of line
      .split(";")
      .map((part) => part.trim())
      .filter(Boolean)) {
      const parts: string[] = [];
      const labels: string[] = [];
      let rest = statement;
      for (;;) {
        const match = ARROW.exec(rest);
        if (!match) break;
        parts.push(rest.slice(0, match.index));
        labels.push(edgeLabel(match[0], match[1]));
        rest = rest.slice(match.index + match[0].length);
      }
      parts.push(rest);
      const ids: string[] = [];
      for (const part of parts) {
        const group: string[] = [];
        for (const piece of part.split("&")) {
          const id = readNode(piece);
          if (!id) return null;
          group.push(id);
        }
        ids.push(group.join("&"));
      }
      for (let index = 0; index + 1 < ids.length; index += 1) {
        for (const from of (ids[index] ?? "").split("&")) {
          for (const to of (ids[index + 1] ?? "").split("&")) {
            edges.push({ from, to, label: labels[index] ?? "" });
          }
        }
      }
    }
    if (nodes.size > MAX_NODES) return null;
  }
  if (nodes.size < 2 || edges.length === 0) return null;

  const rank = new Map<string, number>(order.map((id) => [id, 0]));
  for (let pass = 0; pass <= nodes.size; pass += 1) {
    let changed = false;
    for (const edge of edges) {
      const next = (rank.get(edge.from) ?? 0) + 1;
      if (next > (rank.get(edge.to) ?? 0)) {
        if (pass === nodes.size) return null;
        rank.set(edge.to, next);
        changed = true;
      }
    }
    if (!changed) break;
  }
  for (const edge of edges) {
    if (edge.label) nodes.get(edge.to)?.incomingLabels.push(edge.label);
  }
  const columns: FlowNode[][] = [];
  for (const id of order) {
    const node = nodes.get(id);
    if (!node) continue;
    const column = rank.get(id) ?? 0;
    columns[column] ??= [];
    columns[column].push(node);
  }
  return { columns: columns.filter((column) => column.length > 0) };
}

function edgeLabel(arrow: string, piped: string | undefined): string {
  if (piped) return cleanLabel(piped);
  const inline = /^\s*(?:--|==)\s+(.+?)\s+(?:-->|==>)\s*$/u.exec(arrow);
  return inline?.[1] ? cleanLabel(inline[1]) : "";
}

function cleanLabel(value: string): string {
  return value
    .trim()
    .replace(/^["']|["']$/gu, "")
    .replace(/<br\s*\/?>/giu, " ")
    .replace(/\s+/gu, " ");
}
