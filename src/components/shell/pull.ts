/** Pull distance (px) at which releasing reloads the page. */
export const PULL_TRIGGER = 70;
/** Indicator never travels further than this. */
export const PULL_MAX = 110;

/** Maps finger travel to indicator travel with rubber-band resistance; upward travel gives 0. */
export function resistPull(dy: number): number {
  if (dy <= 0) return 0;
  return Math.min(PULL_MAX, dy * 0.5);
}
