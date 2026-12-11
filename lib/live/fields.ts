import { LIVE_LIMITS, type LiveFocus } from "./protocol";

// Which form field somebody is in, in words every browser can find again: the text of the field's label
// (`Field` / `FieldLabel` of components/ui/field.tsx) and its position among the fields that share that text.
// Ids and input names differ between browsers or are missing (rich text, image lists); labels do not.
// Browser only.

const FIELD = '[data-slot="field"]';
/** The content area of the management panel (dashboard layout). */
export const LIVE_AREA = "[data-live-area]";

const labelOf = (field: Element) =>
  (field.querySelector('[data-slot="field-label"]')?.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, LIVE_LIMITS.label);

const fieldsLabelled = (label: string) => [...document.querySelectorAll(`${LIVE_AREA} ${FIELD}`)].filter((f) => labelOf(f) === label);

/** The field an element (the focused one) belongs to; null outside the content area or outside any field. */
export function focusOf(target: EventTarget | null): LiveFocus | null {
  if (!(target instanceof Element) || !target.closest(LIVE_AREA)) return null;
  const field = target.closest(FIELD);
  const label = field ? labelOf(field) : "";
  if (!field || !label) return null;
  return { label, nth: Math.max(0, fieldsLabelled(label).indexOf(field)) };
}

/** The same field on this screen, if it has one. */
export const findField = (focus: LiveFocus): Element | null => fieldsLabelled(focus.label)[focus.nth] ?? null;

/**
 * What to point at for an element: itself while it is on screen; otherwise the tab that hides it
 * (form tabs keep their panels mounted but hidden), following nested tabs outwards.
 */
export function visibleAnchor(element: Element): Element | null {
  let current: Element | null = element;
  for (let depth = 0; current && depth < 4; depth++) {
    if (current.getClientRects().length) return current;
    let panel: Element | null = current.closest('[role="tabpanel"]');
    // The innermost panel may be showing while one further out is hidden.
    while (panel && panel.getClientRects().length) panel = panel.parentElement?.closest('[role="tabpanel"]') ?? null;
    if (!panel) return null;
    const labelledBy = panel.getAttribute("aria-labelledby");
    current = (labelledBy && document.getElementById(labelledBy)) || (panel.id ? document.querySelector(`[role="tab"][aria-controls="${panel.id}"]`) : null);
  }
  return null;
}
