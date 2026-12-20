/**
 * Text inside an uppercase style (`label-mono`, `btn-primary`). Browsers give assistive
 * technology the transformed text ("START SESSION", "SUN"), which some screen readers spell out
 * letter by letter; this gives them the words as written and draws the caps from a pseudo-element
 * (so the text is in the page once).
 */
export function Caps({ children }: { children: string }) {
  return (
    <>
      <span className="sr-only normal-case">{children}</span>
      <span aria-hidden data-caps={children} className="before:content-[attr(data-caps)]" />
    </>
  );
}
