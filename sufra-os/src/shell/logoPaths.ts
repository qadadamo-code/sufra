/**
 * The Sufra plate mark (same artwork as sufra-web's favicon and public/favicon.svg) as plain SVG markup, for the places
 * that need a string rather than a component: the opening animation and the receipt logo.
 */
export const SUFRA_TEAL = "#0d5a53";
export const SUFRA_BRASS = "#a8700c";

/** the mark in its colours (brass rim, cream plate, teal olive) */
export const SUFRA_MARK_SVG =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="29" fill="${SUFRA_BRASS}"/>` +
  `<circle cx="32" cy="32" r="22.5" fill="none" stroke="#f3e7cf" stroke-width="2.4"/><circle cx="32" cy="32" r="16" fill="#f7f3ea"/>` +
  `<circle cx="38" cy="27" r="5" fill="${SUFRA_TEAL}"/></svg>`;

/** the mark in solid black on white, for thermal paper */
export const SUFRA_MARK_PAPER_SVG =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="29" fill="#000"/>` +
  `<circle cx="32" cy="32" r="22.5" fill="none" stroke="#fff" stroke-width="2.4"/><circle cx="32" cy="32" r="16" fill="#fff"/>` +
  `<circle cx="38" cy="27" r="5" fill="#000"/></svg>`;
