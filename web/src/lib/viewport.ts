export const hasTouchKeyboard = () => matchMedia("(pointer: coarse)").matches;

export function reveal(element: Element | null | undefined, block: ScrollLogicalPosition = "nearest") {
  const prefersReducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  element?.scrollIntoView({ behavior: prefersReducedMotion ? "auto" : "smooth", block });
}
