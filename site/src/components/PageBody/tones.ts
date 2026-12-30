import type { BlockNode } from '@odere-pro/ui-components-kit-markdown';

const ICONS = { good: 'check', bad: 'error' } as const;

export type Tone = keyof typeof ICONS;

export interface ToneFacts {
  readonly label: string;
  readonly tone: Tone;
}

export type ToneNode = Extract<BlockNode, { type: 'callout' }> & {
  readonly tone?: Tone;
  readonly anchor?: string;
};

export const toneOf = (fact: string, value: string): Tone | undefined =>
  fact === 'polarity' && Object.hasOwn(ICONS, value) ? (value as Tone) : undefined;

export const iconOf = (tone: Tone): (typeof ICONS)[Tone] => ICONS[tone];
