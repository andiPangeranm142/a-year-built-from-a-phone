// Single data entry point for the archive.
//
// Today this reads the committed snapshot at data/events.json. When the
// Snowflake warehouse query is wired up, this module is the only file that
// changes: it will return the same { meta, events, source } shape, with
// source.kind set to "snowflake" and an honest label describing the query.
// The UI never guesses where the data came from; it prints source.label.

import { normalizeEvents } from "./archive-core.js";

export const SNAPSHOT_URL = "data/events.json";

export async function loadArchive({ fetchFn = fetch, url = SNAPSHOT_URL } = {}) {
  let response;
  try {
    response = await fetchFn(url, { headers: { Accept: "application/json" } });
  } catch {
    throw new Error("The archive snapshot could not be reached. Check the connection and try again.");
  }
  if (!response.ok) {
    throw new Error(`The archive snapshot answered with status ${response.status}. Try again in a moment.`);
  }
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error("The archive snapshot is not valid JSON, so nothing was loaded.");
  }
  const meta = payload && typeof payload.meta === "object" && payload.meta !== null ? payload.meta : {};
  const events = normalizeEvents(payload?.events);
  return {
    meta: {
      title: meta.title || "A Year Built From a Phone",
      owner: meta.owner || "Andi Pangeran Maulana",
      snapshotLabel: meta.snapshotLabel || "",
      sourceNote: meta.sourceNote || "",
    },
    events,
    source: {
      kind: "snapshot",
      label: "Snapshot fallback: data/events.json. The warehouse is loaded and verified; live results wait on the backend secret.",
    },
  };
}
