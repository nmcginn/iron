// The summary's "about 3 grand pianos" line (PLAN § Summary screen fun). Pure: a volume in,
// a sentence out.

/** @typedef {{count: number, singular: string, plural: string, text: string}} FunEquivalent */

// Sorted by weight. Plurals are spelled out because "bus" and "wolf"-style rules are not
// worth a rule; the table is fixed.
const OBJECTS = [
  { weight_lb: 15, singular: "bowling ball", plural: "bowling balls" },
  { weight_lb: 70, singular: "golden retriever", plural: "golden retrievers" },
  { weight_lb: 400, singular: "blue whale heart", plural: "blue whale hearts" },
  { weight_lb: 600, singular: "vending machine", plural: "vending machines" },
  { weight_lb: 990, singular: "grand piano", plural: "grand pianos" },
  { weight_lb: 1000, singular: "polar bear", plural: "polar bears" },
  { weight_lb: 2600, singular: "giraffe", plural: "giraffes" },
  { weight_lb: 2900, singular: "compact car", plural: "compact cars" },
  { weight_lb: 13000, singular: "African elephant", plural: "African elephants" },
  { weight_lb: 25000, singular: "school bus", plural: "school buses" },
];

const MAX_COUNT = 20;

/**
 * The largest object that fits into `volumeLb` between 1 and 20 times. The count rounds down,
 * so "about 3 grand pianos" never claims more than you lifted, and 15 lb is exactly one
 * bowling ball.
 *
 * Past 21 school buses (525,000 lb, far beyond one workout) no object lands in range; the bus
 * is reported with its real count rather than hiding the line.
 *
 * @param {number} volumeLb
 * @returns {FunEquivalent | null} null below 15 lb, or for anything that isn't a finite number
 */
export function funEquivalent(volumeLb) {
  if (!Number.isFinite(volumeLb)) return null;
  const smallest = OBJECTS[0];
  if (!smallest || volumeLb < smallest.weight_lb) return null;
  let pick = smallest;
  for (const object of OBJECTS) {
    const count = Math.floor(volumeLb / object.weight_lb);
    if (count >= 1 && count <= MAX_COUNT) pick = object;
  }
  // Nothing landed in 1–20 (a volume beyond the table): fall back to the heaviest object.
  if (Math.floor(volumeLb / pick.weight_lb) > MAX_COUNT) {
    pick = OBJECTS[OBJECTS.length - 1] ?? pick;
  }
  const count = Math.floor(volumeLb / pick.weight_lb);
  const name = count === 1 ? pick.singular : pick.plural;
  return { count, singular: pick.singular, plural: pick.plural, text: `about ${count} ${name}` };
}
