/// <reference types="vitest/config" />
import { getViteConfig } from 'astro/config';

const floor = (statements: number, branches: number, functions: number, lines: number) => ({
  statements,
  branches,
  functions,
  lines,
});

export const folderFloors = {
  'src/components/Home/**': floor(100, 95, 100, 100),
  'src/components/Hub/**': floor(100, 86, 100, 100),
  'src/components/Marks/**': floor(98, 81, 96, 99),
  'src/components/PageBody/**': floor(100, 100, 100, 100),
  'src/components/PageParts/**': floor(100, 100, 100, 100),
  'src/components/Progress/**': floor(100, 90, 100, 100),
  'src/components/SiteBar/**': floor(97, 93, 92, 97),
  'src/components/SiteFooter/**': floor(100, 100, 100, 100),
  'src/components/Stack/**': floor(100, 100, 100, 100),
  'src/lib/**': floor(99, 97, 100, 99),
};

export default getViteConfig({
  test: {
    server: { deps: { inline: [/@odere-pro\//] } },
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          environment: 'happy-dom',
          include: ['src/**/*.test.ts'],
          exclude: ['src/**/*.render.test.ts'],
        },
      },
      {
        extends: true,
        test: { name: 'render', environment: 'node', include: ['src/**/*.render.test.ts'] },
      },
    ],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: [
        'src/**/*.test.ts',
        'src/lib/dom-fixture.ts',
        'src/lib/render-fixture.ts',
        'src/lib/structure-fixture.ts',
      ],
      reporter: ['text-summary', 'html'],
      reportsDirectory: 'coverage',
      thresholds: { statements: 99, branches: 94, functions: 99, lines: 99, ...folderFloors },
    },
  },
});
