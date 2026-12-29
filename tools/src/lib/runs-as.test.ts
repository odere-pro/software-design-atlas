/**
 * The "Runs as" names: a member's wild names and the products its capability
 * rows lead with, taken in turn, each product once, five at most.
 */

import { describe, expect, it } from 'vitest';

import { blockSection, productPattern, repeats, rowProducts, RUNS_AS_MAX, runsAsNames, wildNames } from './runs-as.js';

const PAGE = `---
title: Breaker
---

# Breaker

Intro.

## In the wild
<!--meta block=wild-->

- **opossum** — The Node breaker. {#wild-opossum}
- **[Hystrix](https://github.com/Netflix/Hystrix)** — The JVM one. {#wild-hystrix}
- A bare example with no name. {#wild-bare}
- **\`resilience4j\`** — Code in the name. {#wild-r4j}

## Operating it
<!--meta block=production-->

- **Not a wild name** — It sits in another block.
`;

const CAPABILITY = `# Store

## What each cloud calls it
<!--meta block=mapping-->

| Capability | AWS | Azure | Google Cloud | Open source |
| --- | --- | --- | --- | --- |
| Queue | Amazon SQS, SNS fan-out | Istio-based add-on for Azure Service Bus | no direct equivalent | RabbitMQ; Kafka |
| Topic | Amazon SNS | Event Grid | Pub/Sub | NATS |
`;

const REGISTRY = {
  aws: ['Amazon SQS', 'SQS', 'SNS', 'Amazon SNS'],
  azure: ['Azure Service Bus', 'Event Grid'],
  google: ['Pub/Sub'],
  oss: ['RabbitMQ', 'Kafka', 'NATS'],
};
const COLUMNS = ['aws', 'azure', 'google', 'oss'];

describe('blockSection', () => {
  it('cuts one block from its heading to the next heading, a heading inside a fence kept', () => {
    const md = ['# P', '', '## In the wild', '<!--meta block=wild-->', '', '- **a** — b.', '', '```text', '## not a heading', '```', '', '## Next', '<!--meta block=production-->', '', 'x'].join('\n');
    expect(blockSection(md, 'wild')).toBe(['## In the wild', '<!--meta block=wild-->', '', '- **a** — b.', '', '```text', '## not a heading', '```', ''].join('\n'));
    expect(blockSection(md, 'production')).toBe(['## Next', '<!--meta block=production-->', '', 'x'].join('\n'));
  });

  it('is null for a block the page lacks, or a meta line under no heading', () => {
    expect(blockSection(PAGE, 'mapping')).toBeNull();
    expect(blockSection('Intro.\n<!--meta block=wild-->\n\n- **a** — b.', 'wild')).toBeNull();
  });
});

describe('wildNames', () => {
  it('reads the bold name of every wild item, a link or code inside it as plain text, and skips an item with none', () => {
    expect(wildNames(PAGE)).toEqual(['opossum', 'Hystrix', 'resilience4j']);
  });

  it('is empty on a page with no wild block', () => {
    expect(wildNames('# X\n\n## Explained\n<!--meta block=explain-->\n\n- **Not it** — no.\n')).toEqual([]);
  });
});

describe('rowProducts', () => {
  it('takes the registered name that opens each part of each provider cell, in column order', () => {
    expect(rowProducts(CAPABILITY, 'mapping-row-1', COLUMNS, REGISTRY)).toEqual(['Amazon SQS', 'SNS', 'RabbitMQ', 'Kafka']);
    expect(rowProducts(CAPABILITY, 'mapping-row-2', COLUMNS, REGISTRY)).toEqual(['Amazon SNS', 'Event Grid', 'Pub/Sub', 'NATS']);
  });

  it('gives nothing for a row the page lacks, or a provider with no registered names', () => {
    expect(rowProducts(CAPABILITY, 'mapping-row-9', COLUMNS, REGISTRY)).toEqual([]);
    expect(rowProducts(CAPABILITY, 'mapping-row-1', COLUMNS, {})).toEqual([]);
  });
});

describe('productPattern', () => {
  it('prefers the longest name and never matches inside a longer word', () => {
    const re = productPattern(['SQS', 'Amazon SQS', 'Batch']) as RegExp;
    expect([...'Amazon SQS and Batching'.matchAll(re)].map((m) => m[0])).toEqual(['Amazon SQS']);
    expect(productPattern([])).toBeNull();
  });
});

describe('runsAsNames', () => {
  it('takes wild and product names in turn, the wild name first', () => {
    expect(runsAsNames(['a', 'b'], ['X', 'Y', 'Z'])).toEqual(['a', 'X', 'b', 'Y', 'Z']);
  });

  it('stops at five', () => {
    expect(RUNS_AS_MAX).toBe(5);
    expect(runsAsNames(['a', 'b', 'c', 'd'], ['W', 'X', 'Y', 'Z'])).toEqual(['a', 'W', 'b', 'X', 'c']);
  });

  it('drops a name that repeats a chosen one as whole words, case aside', () => {
    expect(repeats('Amazon SQS redrive policy', 'sqs')).toBe(true);
    expect(repeats('Google', 'Go')).toBe(false);
    expect(runsAsNames(['Amazon SQS redrive policy', 'Envoy'], ['SQS', 'envoy', 'Service Bus'])).toEqual(['Amazon SQS redrive policy', 'Envoy', 'Service Bus']);
  });
});
