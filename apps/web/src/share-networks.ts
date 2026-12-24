/**
 * The addresses that open a network with a link of the site ready to post (docs/slices/P1-21.md, "The networks").
 * The Share popup's script writes them again when the language changes, so this module imports nothing.
 *
 * WhatsApp's and Telegram's are documented by their makers; the other three were not found in their current
 * documentation. None takes a picture.
 */

/** The networks, in the order they are drawn. */
export const NETWORKS = ['whatsapp', 'telegram', 'x', 'reddit', 'facebook'] as const;
export type Network = (typeof NETWORKS)[number];

/** Where `network` takes the address `url` with the words `title` beside it. */
export function networkAddress(network: Network, title: string, url: string): string {
  const link = encodeURIComponent(url);
  const words = encodeURIComponent(title);
  switch (network) {
    case 'whatsapp':
      return `https://wa.me/?text=${encodeURIComponent(`${title} ${url}`)}`;
    case 'telegram':
      return `https://t.me/share/url?url=${link}&text=${words}`;
    case 'x':
      return `https://x.com/intent/post?text=${words}&url=${link}`;
    case 'reddit':
      return `https://www.reddit.com/submit?url=${link}&title=${words}`;
    case 'facebook':
      return `https://www.facebook.com/sharer/sharer.php?u=${link}`;
  }
}
