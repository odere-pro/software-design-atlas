import type { PageRecord } from '../../../tools/src/kb/record';
import { lastModified } from './git-date';
import type { PageFacts } from './page-meta';
import { crumbsOf } from './routes';
import type { Status } from './site-types';

export const factsOf = (record: PageRecord): PageFacts => ({
  route: record.route,
  title: record.title,
  description: record.description,
  area: record.area,
  status: record.status as Status,
  owner: record.owner,
  tags: record.tags,
  aliases: record.aliases,
  solves: record.solves,
  modified: lastModified(record.source.path),
  place: { kind: record.kind, band: record.band, group: record.group },
  trail: crumbsOf(record.area, record.route, record.title),
});
