// Charts as SVG, from the positions core/chart.js works out. They are hidden from screen readers:
// every screen that draws one has the same numbers as text (PLAN § Progress).

import { axisSteps, barRects, linePoints, place } from "../core/chart.js";
import { svg } from "./dom.js";

const PLOT_HEIGHT = 150;
const TOP = 8; // half a line of text, for the label on the top line
const BOTTOM = 22; // the words under the chart
const UNDER = TOP + PLOT_HEIGHT + BOTTOM - 6;
const CORNER = 4;
const DOT_ROOM = 8; // beside the first and last point of a line, so their dots aren't cut
const MANY = 40; // points in a line, and big dots would run into each other

/** @param {number} width in CSS px, so that text in the drawing is its real size */
const canvas = (width) =>
  svg("svg", {
    viewBox: `0 0 ${width} ${TOP + PLOT_HEIGHT + BOTTOM}`,
    class: "chart",
    "aria-hidden": "true",
    focusable: "false",
  });

/** @param {string} words @param {number} x @param {number} y @param {"start" | "middle" | "end"} anchor */
function label(words, x, y, anchor) {
  const el = svg("text", { x, y, class: "chart-text", "text-anchor": anchor });
  el.textContent = words;
  return el;
}

/**
 * An empty chart: its axis on the left, and a line across at each step.
 * @param {readonly number[]} steps
 * @param {{width: number, number: (n: number) => string}} chart
 * @returns {{el: SVGElement, left: number, up: import("../core/chart.js").Range}} `left` is where
 *   the drawing starts, and `up` the values at its bottom and top
 */
function axis(steps, { width, number }) {
  const words = steps.map(number);
  const left = Math.max(...words.map((w) => w.length)) * 8 + 8; // no digit is wider than 8 px at 12
  const low = steps[0] ?? 0;
  const up = /** @type {const} */ ([low, steps.length > 1 ? (steps.at(-1) ?? 0) : low + 1]);
  const el = canvas(width);
  steps.forEach((step, i) => {
    const y = TOP + PLOT_HEIGHT - place(step, up, PLOT_HEIGHT);
    el.append(
      svg("line", { x1: left, x2: width, y1: y, y2: y, class: "chart-line" }),
      label(words[i] ?? "", left - 8, y + 4, "end"),
    );
  });
  return { el, left, up };
}

/** @param {{x: number, y: number, width: number, height: number}} r round on top, square below */
function barPath({ x, y, width, height }) {
  const c = Math.min(CORNER, width / 2, height);
  return `M${x},${y + height}V${y + c}q0,${-c} ${c},${-c}h${width - 2 * c}q${c},0 ${c},${c}V${y + height}z`;
}

/**
 * @param {{
 *   bars: {value: number, title: string}[],
 *   width: number,
 *   number: (n: number) => string,
 *   from: string,
 *   to: string,
 * }} chart `title` shows when the mouse is over a bar's column. `number` writes a value on the
 *   axis. `from` and `to` go under the first and last bar.
 */
export function barChart({ bars, width, number, from, to }) {
  const values = bars.map((b) => b.value);
  const { el, left, up } = axis(axisSteps(0, Math.max(...values)), { width, number });
  const max = up[1];
  const slot = (width - left) / bars.length;
  barRects(values, { width: width - left, height: PLOT_HEIGHT, max }).forEach((r, i) => {
    const column = svg("g", { transform: `translate(${left} ${TOP})` });
    const title = svg("title", {});
    title.textContent = bars[i]?.title ?? "";
    column.append(
      title,
      svg("rect", { x: i * slot, y: 0, width: slot, height: PLOT_HEIGHT, class: "chart-hit" }),
      svg("path", { d: barPath(r), class: "chart-bar" }),
    );
    el.append(column);
  });
  el.append(label(from, left, UNDER, "start"), label(to, width, UNDER, "end"));
  return el;
}

/**
 * @param {{
 *   points: {x: number, y: number, title: string}[],
 *   width: number,
 *   number: (n: number) => string,
 *   from: string,
 *   to: string,
 * }} chart at least one point, in the order the line goes through them. `title` shows when the
 *   mouse is over its dot. `from` and `to` go under the first and last point; when all of them are
 *   at one `x` there is only `from`, under the dots in the middle.
 */
export function lineChart({ points, width, number, from, to }) {
  const values = points.map((p) => p.y);
  const { el, left, up } = axis(axisSteps(Math.min(...values), Math.max(...values), 1), {
    width,
    number,
  });
  const room = width - left - 2 * DOT_ROOM;
  const across = /** @type {const} */ ([points[0]?.x ?? 0, points.at(-1)?.x ?? 0]);
  const placed = linePoints(points, { width: room, height: PLOT_HEIGHT, across, up });
  const drawing = svg("g", { transform: `translate(${left + DOT_ROOM} ${TOP})` });
  drawing.append(
    svg("path", { d: `M${placed.map((p) => `${p.x},${p.y}`).join("L")}`, class: "chart-path" }),
    ...placed.map(({ x: cx, y: cy }, i) => {
      const dot = svg("g", {});
      const title = svg("title", {});
      title.textContent = points[i]?.title ?? "";
      dot.append(
        title,
        svg("circle", { cx, cy, r: 10, class: "chart-hit" }),
        svg("circle", { cx, cy, r: points.length > MANY ? 2 : 4, class: "chart-bar" }),
      );
      return dot;
    }),
  );
  el.append(drawing);
  if (across[0] === across[1]) el.append(label(from, left + DOT_ROOM + room / 2, UNDER, "middle"));
  else el.append(label(from, left, UNDER, "start"), label(to, width, UNDER, "end"));
  return el;
}

/** @param {number} value @param {number} max @returns {SVGElement} a bar as wide as its share */
export function rowBar(value, max) {
  const share = place(value, [0, max], 100);
  /** @param {number} percent @param {number} rx */
  const bar = (percent, rx) =>
    svg("rect", { width: `${percent}%`, height: "100%", rx, class: "chart-bar" });
  const el = svg("svg", { class: "chart-row-bar", "aria-hidden": "true", focusable: "false" });
  el.append(bar(share, CORNER), bar(share / 2, 0)); // the second squares the end it starts from
  return el;
}
