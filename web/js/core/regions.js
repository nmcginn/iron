// The 17 muscle regions, in PLAN § Exercise catalog order. The catalog generator, the muscle
// map and the picker all share this list, so a region exists in exactly one place.

/** @typedef {"chest"|"front_delts"|"rear_delts"|"biceps"|"triceps"|"forearms"|"abs"|"obliques"|"traps"|"upper_back"|"lower_back"|"glutes"|"quads"|"hamstrings"|"adductors"|"abductors"|"calves"} Region */

/** @type {readonly {id: Region, label: string}[]} */
export const REGIONS = [
  { id: "chest", label: "Chest" },
  { id: "front_delts", label: "Front delts" },
  { id: "rear_delts", label: "Rear delts" },
  { id: "biceps", label: "Biceps" },
  { id: "triceps", label: "Triceps" },
  { id: "forearms", label: "Forearms" },
  { id: "abs", label: "Abs" },
  { id: "obliques", label: "Obliques" },
  { id: "traps", label: "Traps" },
  { id: "upper_back", label: "Upper back" },
  { id: "lower_back", label: "Lower back" },
  { id: "glutes", label: "Glutes" },
  { id: "quads", label: "Quads" },
  { id: "hamstrings", label: "Hamstrings" },
  { id: "adductors", label: "Adductors" },
  { id: "abductors", label: "Abductors" },
  { id: "calves", label: "Calves" },
];

/** @type {readonly Region[]} */
export const REGION_IDS = REGIONS.map((region) => region.id);
