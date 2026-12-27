// Display units for depths and heights. All data is in meters; this only
// changes how numbers are shown. The choice is remembered between visits.

const FEET_PER_METER = 3.28084;
const KEY = "bathy.units";

export const UNITS = {
  m: { id: "m", label: "m", name: "meters", fromMeters: (m) => m },
  ft: { id: "ft", label: "ft", name: "feet", fromMeters: (m) => m * FEET_PER_METER },
};

let current = load();
const listeners = new Set();

function load() {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved && UNITS[saved]) return UNITS[saved];
  } catch {
    // Storage unavailable: fall through to the default.
  }
  return UNITS.m;
}

export const getUnits = () => current;

export function setUnits(id) {
  if (!UNITS[id] || current.id === id) return;
  current = UNITS[id];
  try {
    localStorage.setItem(KEY, id);
  } catch {
    // Not remembered, but still applied.
  }
  for (const fn of listeners) fn(current);
}

export function onUnitsChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export const toDisplay = (meters) => current.fromMeters(meters);
export const toMeters = (value) => value / current.fromMeters(1);

const grouped = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });

// "4,210" — a whole number in the current units.
export const formatNumber = (meters) => grouped.format(Math.round(toDisplay(meters)));

// "4,210 m"
export const formatLength = (meters) => `${formatNumber(meters)} ${current.label}`;

// "−120 m" / "+80 m" with a true minus sign.
export function formatSigned(meters) {
  const v = Math.round(toDisplay(meters));
  if (v === 0) return `0 ${current.label}`;
  return `${v > 0 ? "+" : "−"}${grouped.format(Math.abs(v))} ${current.label}`;
}

// A "nice" round step (1, 2 or 5 × 10^n) close to `raw`.
export function niceStep(raw) {
  if (!(raw > 0)) return 1;
  const power = 10 ** Math.floor(Math.log10(raw));
  const f = raw / power;
  // Nearest of 1, 2, 5, 10 on a log scale.
  const candidates = [1, 2, 5, 10];
  let best = 1;
  for (const c of candidates) {
    if (Math.abs(Math.log(f / c)) < Math.abs(Math.log(f / best))) best = c;
  }
  return best * power;
}
