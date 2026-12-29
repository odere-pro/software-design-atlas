import { experimental_AstroContainer as AstroContainer } from 'astro/container';

type Renderable = Parameters<AstroContainer['renderToString']>[0];

type RenderOptions = Parameters<AstroContainer['renderToString']>[1];

export async function renderComponent(
  component: unknown,
  options: RenderOptions = {},
): Promise<string> {
  const container = await AstroContainer.create();
  return container.renderToString(component as Renderable, options);
}
