// Where things go in a chart. Numbers in, positions out: ui/chart.js draws them.

/** @typedef {readonly [low: number, high: number]} Range */

const ROUND = [1, 2, 5, 10];
const PARTS = 4; // about how many steps an axis is split into

/**
 * @param {number} low
 * @param {number} high
 * @param {number} [smallest] never a smaller step than this. 1 for a line, or half a rep would be
 *   on the axis and a difference of 0.1 would look like a cliff
 * @returns {number[]} evenly spaced round numbers that reach from `low` or below to `high` or
 *   above. With nothing between the two, they start at 0.
 */
export function axisSteps(low, high, smallest = 0) {
  if (high === low) {
    return high === 0 ? [0] : axisSteps(Math.min(0, high), Math.max(0, high), smallest);
  }
  const raw = Math.max((high - low) / PARTS, smallest);
  const size = 10 ** Math.floor(Math.log10(raw));
  const step = size * (ROUND.find((n) => n * size >= raw) ?? 10);
  // The tiny amounts and the rounding are because 0.3 / 0.05 is 5.999999999999999.
  const first = Math.floor(low / step + 1e-9);
  const count = Math.ceil(high / step - 1e-9) - first + 1;
  return Array.from({ length: count }, (_, i) => Number(((first + i) * step).toPrecision(12)));
}

/**
 * @param {number} value
 * @param {Range} range
 * @param {number} length how long the axis is
 * @returns {number} how far along it `value` goes, or the middle when the range is a single value
 */
export function place(value, [low, high], length) {
  return high === low ? length / 2 : ((value - low) / (high - low)) * length;
}

/**
 * @param {readonly number[]} values
 * @param {{width: number, height: number, max: number, thickest?: number}} area `max` is the value
 *   at the top
 * @returns {{x: number, y: number, width: number, height: number}[]} one bar for each value,
 *   standing on `height` and sharing the width evenly. Above 0 a bar is never too low to see.
 */
export function barRects(values, { width, height, max, thickest = 24 }) {
  const slot = width / values.length;
  const barWidth = Math.min(thickest, slot - 2);
  return values.map((value, i) => {
    const barHeight = value > 0 ? Math.max(2, place(value, [0, max], height)) : 0;
    return {
      x: i * slot + (slot - barWidth) / 2,
      y: height - barHeight,
      width: barWidth,
      height: barHeight,
    };
  });
}

/**
 * @param {readonly {x: number, y: number}[]} points
 * @param {{width: number, height: number, across: Range, up: Range}} area the values at its edges
 * @returns {{x: number, y: number}[]} positions from the top left. Each point goes where its own
 *   `x` says, so points that are unevenly far apart stay that way.
 */
export function linePoints(points, { width, height, across, up }) {
  return points.map((p) => ({
    x: place(p.x, across, width),
    y: height - place(p.y, up, height),
  }));
}
