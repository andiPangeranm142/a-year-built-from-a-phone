import { test } from "node:test";
import assert from "node:assert/strict";

import {
  aggregateByContest,
  aggregateByMonth,
  aggregateByStatus,
  aggregateByTechnology,
  aggregateLessonTaxonomy,
  archiveSpan,
  classifyLesson,
  dateLabel,
  daysUntil,
  escapeHtml,
  evidenceCoverage,
  filterEvents,
  isValidEventDate,
  listMonths,
  listTechnologies,
  monthLabel,
  normalizeEvents,
  shippingPace,
  summarize,
  toJSONExport,
  toMarkdown,
  validateCapsule,
} from "../lib/archive-core.js";
import { loadArchive } from "../lib/data-loader.js";

const RAW = [
  {
    id: "a",
    date: "2026-11-28",
    title: "Alpha",
    contest: "Contest One",
    technologies: ["TypeScript", "Snowflake"],
    status: "won",
    summary: "Shipped from a phone.",
    lesson: "Small scope wins.",
    evidenceUrl: "https://example.com/a",
  },
  {
    id: "b",
    date: "2026-11",
    title: "Beta",
    contest: "Contest Two",
    technologies: ["Solidity"],
    status: "lost",
    summary: "Judges wanted adoption proof.",
    lesson: "Evidence beats polish.",
    evidenceUrl: null,
  },
  {
    id: "c",
    date: "2026-09-03",
    title: "Gamma",
    contest: "Contest Three",
    technologies: ["TypeScript", "React"],
    status: "awaiting",
    summary: "Waiting on the announcement.",
    lesson: "",
    evidenceUrl: "not-a-url",
  },
  {
    id: "d",
    date: "2026-09-20",
    title: "Delta",
    contest: "Contest Four",
    technologies: ["React"],
    status: "abandoned",
    summary: "Dropped before the deadline.",
    lesson: "Kill weak ideas early.",
    evidenceUrl: null,
  },
];

const events = normalizeEvents(RAW);

test("normalizeEvents sorts newest first and drops invalid rows", () => {
  const messy = normalizeEvents([
    ...RAW,
    { id: "x", date: "2026-13-01", title: "Bad month", status: "won" },
    { id: "y", date: "2026-10-01", title: "Bad status", status: "maybe" },
    { id: "z", date: "2026-10-01", title: "  ", status: "won" },
    null,
    "nope",
  ]);
  assert.deepEqual(messy.map((e) => e.id), ["a", "b", "d", "c"]);
});

test("normalizeEvents sanitizes evidenceUrl and deduplicates technologies", () => {
  const [gamma] = normalizeEvents([
    { date: "2026-01-05", title: "T", status: "submitted", technologies: ["React", "React", " "], evidenceUrl: "javascript:alert(1)" },
  ]);
  assert.deepEqual(gamma.technologies, ["React"]);
  assert.equal(gamma.evidenceUrl, null);
  assert.equal(events.find((e) => e.id === "c").evidenceUrl, null);
});

test("isValidEventDate accepts month precision and rejects impossible days", () => {
  assert.equal(isValidEventDate("2026-11"), true);
  assert.equal(isValidEventDate("2026-11-28"), true);
  assert.equal(isValidEventDate("2026-02-30"), false);
  assert.equal(isValidEventDate("28-11-2026"), false);
  assert.equal(isValidEventDate(20261128), false);
});

test("date and month labels read like a ledger", () => {
  assert.equal(dateLabel("2026-11-28"), "28 Nov 2026");
  assert.equal(dateLabel("2026-11"), "Nov 2026");
  assert.equal(monthLabel("2026-09"), "Sep 2026");
});

test("filterEvents combines month, status, technology and text search", () => {
  assert.deepEqual(filterEvents(events, { month: "2026-09" }).map((e) => e.id), ["d", "c"]);
  assert.deepEqual(filterEvents(events, { status: "lost" }).map((e) => e.id), ["b"]);
  assert.deepEqual(filterEvents(events, { technology: "React" }).map((e) => e.id), ["d", "c"]);
  assert.deepEqual(filterEvents(events, { query: "adoption" }).map((e) => e.id), ["b"]);
  assert.deepEqual(filterEvents(events, { query: "typescript" }).map((e) => e.id), ["a", "c"]);
  assert.deepEqual(
    filterEvents(events, { month: "2026-09", status: "awaiting", query: "waiting" }).map((e) => e.id),
    ["c"],
  );
  assert.equal(filterEvents(events, { query: "nothing matches this" }).length, 0);
  assert.equal(filterEvents(events).length, 4);
});

test("listMonths and listTechnologies feed the filter controls", () => {
  assert.deepEqual(listMonths(events), ["2026-11", "2026-09"]);
  assert.deepEqual(listTechnologies(events), ["React", "TypeScript", "Snowflake", "Solidity"]);
});

test("aggregateByMonth keeps quiet months so gaps stay visible", () => {
  const rows = aggregateByMonth(events);
  assert.deepEqual(rows.map((r) => r.month), ["2026-09", "2026-10", "2026-11"]);
  assert.equal(rows[1].total, 0);
  assert.equal(rows[2].byStatus.won, 1);
  assert.equal(rows[2].byStatus.lost, 1);
  assert.deepEqual(aggregateByMonth([]), []);
});

test("aggregateByStatus reports counts and shares in ledger order", () => {
  const rows = aggregateByStatus(events);
  assert.deepEqual(rows.map((r) => r.status), ["won", "lost", "submitted", "awaiting", "abandoned"]);
  assert.equal(rows[0].count, 1);
  assert.equal(rows[0].share, 0.25);
  assert.equal(rows[2].count, 0);
});

test("aggregateByTechnology flattens the array like LATERAL FLATTEN", () => {
  const rows = aggregateByTechnology(events);
  const react = rows.find((r) => r.technology === "React");
  assert.equal(react.total, 2);
  assert.equal(react.byStatus.abandoned, 1);
  assert.equal(react.byStatus.awaiting, 1);
  assert.equal(rows[0].total, 2);
});

test("summarize computes the headline numbers honestly", () => {
  const summary = summarize(events);
  assert.equal(summary.total, 4);
  assert.equal(summary.won, 1);
  assert.equal(summary.decided, 2);
  assert.equal(summary.winRate, 0.5);
  assert.equal(summary.monthsActive, 2);
  assert.equal(summary.technologyCount, 4);
  assert.equal(summary.busiestMonth.month, "2026-09");
  assert.equal(summarize([]).winRate, null);
});

test("toMarkdown groups by month and carries lessons and evidence", () => {
  const md = toMarkdown({ title: "A Year Built From a Phone", owner: "Andi Pangeran Maulana", snapshotLabel: "Snapshot, 31 Dec 2026", sourceNote: "Source note." }, events);
  assert.match(md, /^# A Year Built From a Phone/);
  assert.match(md, /## Nov 2026/);
  assert.match(md, /### Alpha \(Won\)/);
  assert.match(md, /Lesson: Evidence beats polish\./);
  assert.match(md, /Evidence: https:\/\/example\.com\/a/);
  assert.match(md, /Source note\./);
  assert.ok(!md.includes("\u2014"), "export must not contain an em dash");
});

test("toJSONExport round-trips meta, summary and events", () => {
  const parsed = JSON.parse(toJSONExport({ title: "T" }, events));
  assert.equal(parsed.meta.title, "T");
  assert.equal(parsed.summary.total, 4);
  assert.equal(parsed.events.length, 4);
});

test("escapeHtml neutralizes markup in archive text", () => {
  assert.equal(escapeHtml('<script>"x"</script>'), "&lt;script&gt;&quot;x&quot;&lt;/script&gt;");
  assert.equal(escapeHtml(null), "");
});

test("validateCapsule accepts a future intention and trims it", () => {
  const result = validateCapsule(
    { name: "  Andi ", intention: "  Ship one product people pay for. ", openDate: "2027-12-31" },
    "2026-12-31",
  );
  assert.equal(result.ok, true);
  assert.deepEqual(result.value, { name: "Andi", intention: "Ship one product people pay for.", openDate: "2027-12-31", theme: "other" });
});

test("validateCapsule rejects empty, past, impossible and far future input", () => {
  const today = "2026-12-31";
  assert.equal(validateCapsule({ name: "", intention: "", openDate: "" }, today).ok, false);
  assert.ok(validateCapsule({ intention: "Win once.", openDate: "2026-12-31" }, today).errors.openDate);
  assert.ok(validateCapsule({ intention: "Win once.", openDate: "2027-02-30" }, today).errors.openDate);
  assert.ok(validateCapsule({ intention: "Win once.", openDate: "2040-01-01" }, today).errors.openDate);
  assert.ok(validateCapsule({ name: "x".repeat(41), intention: "Win once.", openDate: "2027-06-01" }, today).errors.name);
  assert.ok(validateCapsule({ intention: "x".repeat(281), openDate: "2027-06-01" }, today).errors.intention);
});

test("daysUntil counts whole days and tolerates bad input", () => {
  assert.equal(daysUntil("2027-01-31", "2026-12-31"), 31);
  assert.equal(daysUntil("nope", "2026-12-31"), null);
});

test("loadArchive returns normalized events with an honest source label", async () => {
  const fetchFn = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ meta: { title: "T", owner: "O" }, events: RAW }),
  });
  const loaded = await loadArchive({ fetchFn });
  assert.equal(loaded.events.length, 4);
  assert.equal(loaded.source.kind, "snapshot");
  assert.match(loaded.source.label, /Snapshot fallback/);
});

test("loadArchive fails loudly on network, HTTP and JSON errors", async () => {
  await assert.rejects(() => loadArchive({ fetchFn: async () => { throw new Error("down"); } }), /could not be reached/);
  await assert.rejects(
    () => loadArchive({ fetchFn: async () => ({ ok: false, status: 404, json: async () => ({}) }) }),
    /status 404/,
  );
  await assert.rejects(
    () => loadArchive({ fetchFn: async () => ({ ok: true, status: 200, json: async () => { throw new Error("bad"); } }) }),
    /not valid JSON/,
  );
});

test("archiveSpan counts the inclusive calendar span, late start included", () => {
  const span = archiveSpan(normalizeEvents([
    { date: "2026-10-14", title: "First", status: "submitted" },
    { date: "2026-12-30", title: "Last", status: "submitted" },
    { date: "2026-11", title: "Month only", status: "lost" },
  ]));
  assert.deepEqual(span, { first: "2026-10-14", last: "2026-12-30", daysInclusive: 78 });
  assert.equal(archiveSpan([]), null);
});

test("classifyLesson mirrors the SQL taxonomy, ui word boundary included", () => {
  assert.deepEqual(classifyLesson({ lesson: "Adoption proof beats polish." }), ["adoption", "proof", "polish"]);
  // The word build contains ui but must not flag the polish theme.
  assert.deepEqual(classifyLesson({ lesson: "Build the thing first." }), []);
  assert.deepEqual(classifyLesson({ lesson: "The ui carried the demo." }), ["proof", "polish"]);
  assert.deepEqual(classifyLesson({ lesson: "" }), []);
  assert.deepEqual(classifyLesson({}), []);
});

test("aggregateLessonTaxonomy counts multi-label themes and other", () => {
  const taxonomy = aggregateLessonTaxonomy([
    { lesson: "Evidence beats claims." },
    { lesson: "One outside tester is proof." },
    { lesson: "Something entirely different happened." },
    { lesson: "" },
  ]);
  assert.equal(taxonomy.eventsWithLessons, 3);
  const byTheme = Object.fromEntries(taxonomy.rows.map((r) => [r.theme, r.count]));
  assert.equal(byTheme.proof, 2);
  assert.equal(byTheme.adoption, 1);
  assert.equal(byTheme.other, 1);
});

test("aggregateByContest keeps repeat attempts and open counts visible", () => {
  const rows = aggregateByContest(normalizeEvents([
    { id: "1", date: "2026-12-01", title: "A", contest: "Fest", status: "lost" },
    { id: "2", date: "2026-12-02", title: "B", contest: "Fest", status: "awaiting" },
    { id: "3", date: "2026-12-03", title: "C", contest: "Solo", status: "won" },
    { id: "4", date: "2026-12-04", title: "D", contest: "", status: "submitted" },
  ]));
  assert.equal(rows.length, 2);
  assert.equal(rows[0].contest, "Fest");
  assert.equal(rows[0].total, 2);
  assert.equal(rows[0].stillOpen, 1);
});

test("shippingPace finds the silence, the median gap and the densest week", () => {
  const pace = shippingPace(normalizeEvents([
    { id: "1", date: "2026-10-14", title: "A", status: "submitted" },
    { id: "2", date: "2026-10-18", title: "B", status: "submitted" },
    { id: "3", date: "2026-11-14", title: "C", status: "awaiting" },
    { id: "4", date: "2026-11-15", title: "D", status: "lost" },
    { id: "5", date: "2026-11-16", title: "E", status: "lost" },
    { id: "6", date: "2026-11", title: "Month only", status: "lost" },
  ]));
  assert.equal(pace.datedEntries, 5);
  assert.equal(pace.longestGap.days, 27);
  assert.equal(pace.longestGap.from, "2026-10-18");
  assert.equal(pace.medianGapDays, 2.5);
  assert.equal(pace.busiestWindow.count, 3);
  assert.equal(pace.busiestWindow.start, "2026-11-14");
  assert.equal(shippingPace([]), null);
});

test("evidenceCoverage counts only real evidence links", () => {
  const coverage = evidenceCoverage(normalizeEvents([
    { id: "1", date: "2026-12-01", title: "A", status: "won", evidenceUrl: "https://example.com" },
    { id: "2", date: "2026-12-02", title: "B", status: "lost", evidenceUrl: null },
  ]));
  assert.deepEqual(coverage, { withEvidence: 1, total: 2, share: 0.5 });
});

test("validateCapsule accepts a lesson theme and rejects unknown themes", () => {
  const ok = validateCapsule(
    { intention: "Ship with one outside tester.", openDate: "2027-12-31", theme: "adoption" },
    "2026-12-31",
  );
  assert.equal(ok.ok, true);
  assert.equal(ok.value.theme, "adoption");
  const bad = validateCapsule(
    { intention: "Ship with one outside tester.", openDate: "2027-12-31", theme: "fame" },
    "2026-12-31",
  );
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.theme);
});
