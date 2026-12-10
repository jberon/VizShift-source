/**
 * Shared guard so Radix dialogs survive clicks on the interactive tour card.
 *
 * The tour card is portaled to document.body, so Radix treats any click on it
 * as an "outside" interaction for every open Dialog and dismisses the dialog
 * mid-tour. This guard preventDefault()s the outside-dismiss ONLY when the
 * event originated inside the tour card; clicks anywhere else outside still
 * dismiss as usual.
 *
 * Applied centrally in `client/src/components/ui/dialog.tsx` so any dialog a
 * future tour step (or floating helper reusing the testid) points into is
 * covered without per-dialog one-off handlers.
 */

/** Stable selector for the tour's floating card (see InteractiveTour.tsx). */
export const TOUR_CARD_SELECTOR = '[data-testid="tour-tooltip"]';

/**
 * Returns true (and cancels the dismissal) when the outside-interaction event
 * targets the tour card. Works for both PointerDownOutside and FocusOutside
 * events emitted by Radix's DismissableLayer.
 */
export function guardTourInteractOutside(event: {
  target: EventTarget | null;
  preventDefault: () => void;
}): boolean {
  const target = event.target as Element | null;
  if (target?.closest?.(TOUR_CARD_SELECTOR)) {
    event.preventDefault();
    return true;
  }
  return false;
}
