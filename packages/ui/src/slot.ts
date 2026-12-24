/**
 * What a slot of a component holds, drawn before the component decides what stands around it.
 *
 * `Astro.slots.has` answers yes for every slot a page writes, also when it writes one by a condition that is not met
 * (`{may && <Strip slot="strip" />}`). A frame drawn on that answer stands empty: the foot of a record without a strip
 * hid the tab bar from a person who may not decide. A component whose frame hangs on its slot asks here instead, and
 * draws the answer with `<Fragment set:html={…} />`; the markup is what Astro made of the slot, already escaped.
 */
export interface Slots {
  has(name: string): boolean;
  render(name: string): Promise<string>;
}

/** The markup of the slot, or undefined where nothing is drawn in it: spaces and comments are nothing. */
export async function slotMarkup(slots: Slots, name = 'default'): Promise<string | undefined> {
  if (!slots.has(name)) return undefined;
  const markup = await slots.render(name);
  return markup.replaceAll(/<!--[\s\S]*?-->/g, '').trim() === '' ? undefined : markup;
}
