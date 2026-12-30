import type {
  Block,
  BodyNode,
  Flow,
  Inline,
  Item,
  TableNode,
} from '../../../../tools/src/lib/kb-record';
import { toneOf, type ToneFacts } from './tones';

export interface Fence {
  readonly id: string | null;
  readonly lang: string;
  readonly code: string;
  readonly summary: string;
  readonly caption: string;
  readonly wide: boolean;
}

export interface PageBody {
  readonly text: string;
  readonly fences: readonly Fence[];
  readonly tones: readonly ToneFacts[];
}

interface Content {
  readonly intro: readonly BodyNode[];
  readonly blocks: readonly Block[];
}

const NOTE = '[!NOTE]';

const DELIMITER = { left: ':--', right: '--:', center: ':-:' } as const;

const named = (md: string, id: string | null): string => (id === null ? md : `${md} {#${id}}`);

const anchor = (id: string | null): string => (id === null ? '' : `<a id="${id}"></a>`);

const joined = (parts: readonly string[]): string =>
  parts.filter((part) => part !== '').join('\n\n');

const indentRest = (text: string, width: number): string =>
  text
    .split('\n')
    .map((line, i) => (i === 0 || line === '' ? line : `${' '.repeat(width)}${line}`))
    .join('\n');

const quoted = (text: string): string =>
  text
    .split('\n')
    .map((line) => (line === '' ? '>' : `> ${line}`))
    .join('\n');

const plain = (inline: Inline | null): string => inline?.text ?? '';

class Writer {
  readonly fences: Fence[] = [];

  readonly tones: ToneFacts[] = [];

  nodes(nodes: readonly BodyNode[]): string {
    return joined(nodes.map((node) => this.node(node)));
  }

  private node(node: BodyNode): string {
    switch (node.type) {
      case 'paragraph':
        return named(node.md, node.id);
      case 'heading':
        return `${'#'.repeat(node.depth)} ${named(node.md, node.id)}`;
      case 'group': {
        const tone = node.heading.id === null ? toneOf(node.fact, node.value) : undefined;
        if (tone === undefined)
          return joined([
            `### ${named(node.heading.md, node.heading.id)}`,
            this.nodes(node.content),
          ]);
        this.tones.push({ label: node.heading.text, tone });
        return quoted(joined([NOTE, `### ${node.heading.md}`, this.nodes(node.content)]));
      }
      case 'list':
        return joined([
          anchor(node.id),
          node.items
            .map((item, i) =>
              this.item(item, node.ordered ? `${String((node.start ?? 1) + i)}. ` : '- '),
            )
            .join('\n'),
        ]);
      case 'table':
        return joined([anchor(node.id), this.table(node)]);
      case 'figure':
        return this.fence({
          id: node.id,
          lang: node.lang ?? '',
          code: node.code,
          summary: '',
          caption: plain(node.caption),
          wide: node.wide,
        });
      case 'code':
        return this.fence({
          id: node.id,
          lang: node.lang ?? '',
          code: node.code,
          summary: '',
          caption: '',
          wide: false,
        });
      case 'sketch':
        if (node.form === 'prose')
          return joined([
            anchor(node.id),
            quoted(joined([node.summary?.md ?? '', this.nodes(node.content)])),
          ]);
        return this.fence({
          id: node.id,
          lang: node.lang ?? '',
          code: node.code ?? '',
          summary: plain(node.summary),
          caption: plain(node.caption),
          wide: node.wide,
        });
      case 'quote':
        return joined([anchor(node.id), quoted(this.nodes(node.content))]);
      case 'html':
        return node.md;
    }
  }

  private item(item: Item, marker: string): string {
    const task = item.checked === null ? '' : item.checked ? '[x] ' : '[ ] ';
    let text = named(item.md, item.id);
    for (const node of item.content) {
      const md = this.node(node satisfies Flow);
      text =
        text === ''
          ? md
          : `${text}${node.type === 'list' && node.id === null ? '\n' : '\n\n'}${md}`;
    }
    return `${marker}${task}${indentRest(text, marker.length)}`;
  }

  private table(node: TableNode): string {
    const row = (cells: readonly Inline[], id: string | null): string =>
      `| ${cells.map((cell, i) => (i === 0 ? `${anchor(id)}${cell.md}` : cell.md)).join(' | ')} |`;
    const delimiter = `| ${node.align.map((a) => (a === null ? '---' : DELIMITER[a])).join(' | ')} |`;
    return [row(node.header, null), delimiter, ...node.rows.map((r) => row(r.cells, r.id))].join(
      '\n',
    );
  }

  private fence(fence: Fence): string {
    this.fences.push(fence);
    const longest = Math.max(0, ...[...fence.code.matchAll(/`+/g)].map((m) => m[0].length));
    const ticks = '`'.repeat(Math.max(3, longest + 1));
    return `${ticks}text\n${fence.code === '' ? ' ' : fence.code}\n${ticks}`;
  }
}

export function pageBody(content: Content): PageBody {
  const writer = new Writer();
  const text = joined([
    writer.nodes(content.intro),
    ...content.blocks.map((block) =>
      joined([`## ${named(block.heading.md, block.id)}`, writer.nodes(block.content)]),
    ),
  ]);
  return { text, fences: writer.fences, tones: writer.tones };
}
