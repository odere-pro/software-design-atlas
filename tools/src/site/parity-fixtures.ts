import fs from 'node:fs';
import path from 'node:path';

import { CONTRACTS, SCHEMA_BASES, SCHEMA_DIR, schemaUrl } from '../contract/contract.js';
import { DATA } from '../kb/corpus.js';
import type { PageRecord } from '../kb/record.js';
import { writeRecordFixture } from '../lib/fixtures.js';
import type { BodyNode, Inline } from '../lib/kb-record.js';
import { makeSandbox, type Sandbox } from '../lib/sandbox.js';
import { address, builtAssets, builtPage, GLOSSARY_JSON, markup, type BuiltPage } from './site-fixtures.js';
import { readContract } from './site-records.js';

export interface ParitySite {
  readonly dist: ReadonlyMap<string, string>;
  readonly repo: ReadonlyMap<string, string>;
  readonly records: readonly PageRecord[];
}

const marker = (id: string | null): string => (id === null ? '' : `<span id="${id}" tabindex="-1"></span>`);

const own = (id: string | null): string => (id === null ? '' : ` id="${id}"`);

const link = (route: string, title: string): string => `<a class="ui-link" href="${address(route)}">${markup(title)}</a>`;

function fence(n: { readonly id: string | null; readonly lang: string | null; readonly code: string }, captions: readonly (Inline | null)[]): string {
  const caption = captions.flatMap((part) => (part === null ? [] : [markup(part.text)])).join(' ');
  const drawn =
    n.lang === 'mermaid'
      ? `<div class="diagram" role="group" tabindex="0" aria-label="${caption || 'Diagram'}"><svg id="d-${String(n.id)}"><text>drawn</text></svg></div>`
      : `<pre><code>${markup(n.code)}</code></pre><button type="button">Copy</button>`;
  return n.lang === 'mermaid' || caption !== ''
    ? `<figure class="ui-figure"${own(n.id)}>${drawn}${caption === '' ? '' : `<figcaption>${caption}</figcaption>`}</figure>`
    : `<div class="ui-copy-button"${own(n.id)}>${drawn}</div>`;
}

function render(n: BodyNode, itemText: (text: string) => string): string {
  const all = (nodes: readonly BodyNode[]): string => nodes.map((c) => render(c, itemText)).join('');
  switch (n.type) {
    case 'paragraph':
      return `<p>${marker(n.id)}${markup(n.text)}</p>`;
    case 'heading':
      return `<h${String(n.depth)}${own(n.id)}>${markup(n.text)}</h${String(n.depth)}>`;
    case 'group':
      return `<h3${own(n.heading.id)}>${markup(n.heading.text)}</h3>${all(n.content)}`;
    case 'list': {
      const tag = n.ordered ? 'ol' : 'ul';
      return `${marker(n.id)}<${tag}>${n.items.map((item) => `<li>${marker(item.id)}${itemText(item.text)}${all(item.content)}</li>`).join('')}</${tag}>`;
    }
    case 'table': {
      const cells = (list: readonly Inline[], id: string | null): string => list.map((cell, i) => `<td>${i === 0 ? marker(id) : ''}${markup(cell.text)}</td>`).join('');
      return `${marker(n.id)}<table><thead><tr>${cells(n.header, null)}</tr></thead><tbody>${n.rows.map((row) => `<tr>${cells(row.cells, row.id)}</tr>`).join('')}</tbody></table>`;
    }
    case 'figure':
      return fence(n, [n.caption]);
    case 'code':
      return fence(n, []);
    case 'sketch':
      return n.code === null
        ? `${marker(n.id)}<blockquote>${n.summary === null ? '' : `<p><strong>${markup(n.summary.text)}</strong></p>`}${all(n.content)}</blockquote>`
        : fence({ id: n.id, lang: n.lang, code: n.code }, [n.summary, n.caption]);
    case 'quote':
      return `${marker(n.id)}<blockquote>${all(n.content)}</blockquote>`;
    case 'html':
      return n.md.startsWith('<') ? n.md : '';
  }
}

export function recordPage(record: PageRecord, routes: ReadonlyMap<string, string>): BuiltPage {
  const waiting = [...record.relations];
  const related = (text: string): string => {
    const row = waiting.shift();
    return row === undefined || !text.startsWith(row.title) ? markup(text) : `${link(row.route, row.title)}${markup(text.slice(row.title.length))}`;
  };
  const [lead, ...above] = record.intro;
  const requires = record.prerequisites.requires.map((id) => `<li>${link(routes.get(id) as string, id)}: a note</li>`).join('');
  return {
    route: record.route,
    title: record.title,
    description: record.description,
    area: record.area,
    owner: record.owner,
    status: record.status,
    tags: record.tags.join(','),
    aliases: record.aliases,
    solves: record.solves,
    place: { kind: record.kind, band: record.band, group: record.group },
    markdown: true,
    record: true,
    opening: `${lead === undefined ? '' : `<p class="ui-lead">${markup(lead.type === 'paragraph' ? lead.text : '')}</p>`}${requires === '' ? '' : `<div class="ui-callout"><p>Read first</p><ul>${requires}</ul></div>`}`,
    body: [
      ...above.map((n) => render(n, markup)),
      ...record.blocks.map(
        (block) =>
          `<section class="ui-section" id="${String(block.id)}" tabindex="-1" data-section><h2>${markup(block.heading.text)}</h2>${block.content
            .map((n) => render(n, block.id === 'relationships' ? related : markup))
            .join('')}</section>`,
      ),
    ].join(''),
  };
}

export const REFERENCE_PAGE: BuiltPage = {
  route: '/reference/notes.html',
  title: 'Notes',
  description: 'Not a page of any kind',
  area: 'reference',
  markdown: true,
  body: '<p>Notes.</p>',
};

export const HOME_PAGE: BuiltPage = { route: '/index.html', title: 'KB', description: 'The home page', area: 'patterns', body: '<p>Home.</p>' };

export function writeAstroSite(sb: Sandbox, dist = 'site/dist'): void {
  writeRecordFixture(sb.dir);
  sb.write('docs/data/glossary.json', GLOSSARY_JSON);
  sb.copyRepo(SCHEMA_DIR);
  const pages = readContract(sb.dir).contract?.pages ?? [];
  const records = pages.map((page) => JSON.parse(page.json) as PageRecord);
  const routes = new Map(records.map((record) => [record.id, record.route]));
  for (const page of [HOME_PAGE, REFERENCE_PAGE, ...records.map((record) => recordPage(record, routes))]) sb.write(`${dist}${page.route}`, builtPage(page));
  builtAssets(sb, dist);
}

let built: ParitySite | undefined;

export function paritySite(): ParitySite {
  if (built !== undefined) return built;
  const sb = makeSandbox();
  try {
    writeAstroSite(sb);
    const files = readContract(sb.dir).contract as NonNullable<ReturnType<typeof readContract>['contract']>;
    const dist = new Map<string, string>();
    const records: PageRecord[] = [];
    const entries: Record<string, unknown>[] = [];
    for (const page of files.pages) {
      const record = JSON.parse(page.json) as PageRecord;
      records.push(record);
      dist.set(page.route.slice(1), sb.read(`site/dist${page.route}`));
      dist.set(page.record.slice(1), page.json);
      dist.set(record.markdown.slice(1), fs.readFileSync(path.join(sb.dir, page.source), 'utf8'));
      const { route, title, description, area, owner, status, tags, aliases, solves, id, kind, band, group, markdown } = record;
      entries.push({ route, title, description, area, owner, status, tags, aliases, solves, id, kind, band, group, record: page.record, headings: [], markdown });
    }
    dist.set('graph.json', files.graph);
    dist.set('index.json', `${JSON.stringify({ $schema: schemaUrl(SCHEMA_BASES.index), contract: CONTRACTS.index, generator: 'fixture', pages: entries }, null, 2)}\n`);
    const repo = new Map<string, string>([[DATA.model, sb.read(DATA.model)]]);
    for (const s of files.schemas) repo.set(`${SCHEMA_DIR}/${s.name}`, s.bytes.toString('utf8'));
    built = { dist, repo, records };
    return built;
  } finally {
    sb.cleanup();
  }
}

export function writeParitySite(sb: Sandbox, dist = 'site/dist'): void {
  const site = paritySite();
  for (const [file, text] of site.dist) sb.write(`${dist}/${file}`, text);
  for (const [file, text] of site.repo) sb.write(file, text);
}
