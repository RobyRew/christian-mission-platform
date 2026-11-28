/**
 * Draws an Astro component to text, for the tests of the package's components (docs/slices/P1-11.md).
 * Nothing is served and no page is built: the component is rendered alone, as a fragment.
 */
import { experimental_AstroContainer as AstroContainer } from 'astro/container';

type Component = Parameters<AstroContainer['renderToString']>[0];

/** The markup a component draws with these props. */
export async function render(
  component: Component,
  props: Record<string, unknown>,
): Promise<string> {
  const container = await AstroContainer.create();
  return container.renderToString(component, { props, partial: true });
}
