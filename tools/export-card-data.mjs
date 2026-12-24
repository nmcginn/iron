// Writes crates/tetsu-card/data/card.json from the web app's own files (`make card-data`).

import { readFileSync, writeFileSync } from "node:fs";
import { CARD_DATA_PATH, cardData } from "./card-data-lib.mjs";

writeFileSync(CARD_DATA_PATH, cardData(readFileSync("web/css/app.css", "utf8")));
console.log(`wrote ${CARD_DATA_PATH}`);
