// Pure archive logic for A Year Built From a Phone.
// No DOM access here, so every function can be unit tested in Node.
// The same aggregations are mirrored as Snowflake SQL in the sql/ package;
// when the live warehouse query lands, only the loader changes, not this file.

export const STATUSES = ["won", "lost", "submitted", "awaiting", "abandoned"];

export const STATUS_LABELS = {
  won: "Won",
  lost: "Lost",
  submitted: "Submitted",
  awaiting: "Awaiting result",
  abandoned: "Abandoned",
};

const MONTH_NAMES = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

const DATE_RE = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/;

export function isValidEventDate(value) {
  if (typeof value !== "string") return false;
  const match = DATE_RE.exec(value);
  if (!match) return false;
  const month = Number(match[2]);
  if (month < 1 || month > 12) return false;
  if (match[3] !== undefined) {
    const day = Number(match[3]);
    if (day < 1 || day > 31) return false;
    const parsed = new Date(Date.UTC(Number(match[1]), month - 1, day));
    return (
      parsed.getUTCFullYear() === Number(match[1]) &&
      parsed.getUTCMonth() === month - 1 &&
      parsed.getUTCDate() === day
    );
  }
  return true;
}

export function monthKey(date) {
  return typeof date === "string" ? date.slice(0, 7) : "";
}

export function monthLabel(key) {
  const match = /^(\d{4})-(\d{2})$/.exec(key || "");
  if (!match) return key || "";
  const name = MONTH_NAMES[Number(match[2]) - 1];
  return name ? `${name} ${match[1]}` : key;
}

export function dateLabel(date) {
  const match = DATE_RE.exec(date || "");
  if (!match) return date || "";
  const name = MONTH_NAMES[Number(match[2]) - 1];
  if (!name) return date;
  if (match[3] === undefined) return `${name} ${match[1]}`;
  return `${Number(match[3])} ${name} ${match[1]}`;
}

// Sort key: a month-only entry sits below dated entries in the same month.
function sortKey(date) {
  return date.length === 7 ? `${date}-00` : date;
}

export function normalizeEvents(rawEvents) {
  if (!Array.isArray(rawEvents)) return [];
  const events = [];
  for (const raw of rawEvents) {
    if (!raw || typeof raw !== "object") continue;
    if (!isValidEventDate(raw.date)) continue;
    if (!STATUSES.includes(raw.status)) continue;
    const title = typeof raw.title === "string" ? raw.title.trim() : "";
    if (!title) continue;
    events.push({
      id: typeof raw.id === "string" && raw.id ? raw.id : title.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
      date: raw.date,
      title,
      contest: typeof raw.contest === "string" ? raw.contest.trim() : "",
      technologies: Array.isArray(raw.technologies)
        ? [...new Set(raw.technologies.filter((t) => typeof t === "string" && t.trim()).map((t) => t.trim()))]
        : [],
      status: raw.status,
      summary: typeof raw.summary === "string" ? raw.summary.trim() : "",
      lesson: typeof raw.lesson === "string" ? raw.lesson.trim() : "",
      evidenceUrl:
        typeof raw.evidenceUrl === "string" && /^https?:\/\//.test(raw.evidenceUrl)
          ? raw.evidenceUrl
          : null,
    });
  }
  events.sort((a, b) => sortKey(b.date).localeCompare(sortKey(a.date)) || a.title.localeCompare(b.title));
  return events;
}

export function listMonths(events) {
  return [...new Set(events.map((e) => monthKey(e.date)))].sort().reverse();
}

export function listTechnologies(events) {
  const counts = new Map();
  for (const event of events) {
    for (const tech of event.technologies) counts.set(tech, (counts.get(tech) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([tech]) => tech);
}

export function filterEvents(events, filters = {}) {
  const { month = "", status = "", technology = "", query = "" } = filters;
  const needle = query.trim().toLowerCase();
  return events.filter((event) => {
    if (month && monthKey(event.date) !== month) return false;
    if (status && event.status !== status) return false;
    if (technology && !event.technologies.includes(technology)) return false;
    if (needle) {
      const haystack = [
        event.title,
        event.contest,
        event.summary,
        event.lesson,
        STATUS_LABELS[event.status],
        ...event.technologies,
      ]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(needle)) return false;
    }
    return true;
  });
}

function emptyStatusCounts() {
  return Object.fromEntries(STATUSES.map((s) => [s, 0]));
}

function nextMonth(key) {
  const [year, month] = key.split("-").map(Number);
  const next = month === 12 ? [year + 1, 1] : [year, month + 1];
  return `${next[0]}-${String(next[1]).padStart(2, "0")}`;
}

// Monthly rhythm with quiet months kept in, so gaps stay visible.
export function aggregateByMonth(events) {
  if (events.length === 0) return [];
  const byMonth = new Map();
  for (const event of events) {
    const key = monthKey(event.date);
    if (!byMonth.has(key)) byMonth.set(key, { month: key, label: monthLabel(key), total: 0, byStatus: emptyStatusCounts() });
    const row = byMonth.get(key);
    row.total += 1;
    row.byStatus[event.status] += 1;
  }
  const keys = [...byMonth.keys()].sort();
  const rows = [];
  let cursor = keys[0];
  const last = keys[keys.length - 1];
  while (cursor <= last) {
    rows.push(
      byMonth.get(cursor) || { month: cursor, label: monthLabel(cursor), total: 0, byStatus: emptyStatusCounts() },
    );
    cursor = nextMonth(cursor);
  }
  return rows;
}

export function aggregateByStatus(events) {
  const counts = emptyStatusCounts();
  for (const event of events) counts[event.status] += 1;
  const total = events.length;
  return STATUSES.map((status) => ({
    status,
    label: STATUS_LABELS[status],
    count: counts[status],
    share: total === 0 ? 0 : counts[status] / total,
  }));
}

// One row per technology, like a LATERAL FLATTEN over the technologies array.
export function aggregateByTechnology(events) {
  const rows = new Map();
  for (const event of events) {
    for (const tech of event.technologies) {
      if (!rows.has(tech)) rows.set(tech, { technology: tech, total: 0, byStatus: emptyStatusCounts() });
      const row = rows.get(tech);
      row.total += 1;
      row.byStatus[event.status] += 1;
    }
  }
  return [...rows.values()].sort(
    (a, b) => b.total - a.total || a.technology.localeCompare(b.technology),
  );
}

export function summarize(events) {
  const counts = emptyStatusCounts();
  for (const event of events) counts[event.status] += 1;
  const decided = counts.won + counts.lost;
  const months = aggregateByMonth(events);
  const activeMonths = months.filter((m) => m.total > 0);
  const busiest = activeMonths.reduce((best, m) => (best && best.total >= m.total ? best : m), null);
  return {
    total: events.length,
    ...counts,
    decided,
    winRate: decided === 0 ? null : counts.won / decided,
    monthsActive: activeMonths.length,
    firstMonth: months.length ? months[0].month : null,
    lastMonth: months.length ? months[months.length - 1].month : null,
    busiestMonth: busiest,
    technologyCount: listTechnologies(events).length,
  };
}

// Inclusive calendar span from the first recorded entry to the last.
// The year started late, so this span is the honest headline number.
export function archiveSpan(events) {
  const dated = events.filter((e) => /^\d{4}-\d{2}-\d{2}$/.test(e.date)).map((e) => e.date).sort();
  if (dated.length === 0) return null;
  const first = dated[0];
  const last = dated[dated.length - 1];
  const daysInclusive = Math.round((parseISODate(last) - parseISODate(first)) / 86400000) + 1;
  return { first, last, daysInclusive };
}

// Lesson taxonomy: transparent keyword matching over the lesson text,
// mirroring V_EVENT_LESSON_THEMES in sql/03_analytics.sql keyword for
// keyword. Themes are multi-label, so counts can sum past the entry count.
// "other" means no keyword matched, which is itself a signal to read those
// lessons by hand. It is a reading aid, not machine learning.
export const LESSON_THEMES = [
  { id: "adoption", label: "Adoption", keywords: ["adopt", "user", "pilot", "tester", "audience", "feedback", "people", "install", "played", "community"] },
  { id: "proof", label: "Proof", keywords: ["proof", "evidence", "demo", "test", "verif", "measur", "record", "baseline", "public", "show"] },
  { id: "scope", label: "Scope", keywords: ["scope", "focus", "cut", "simple", "smaller", "narrow", "small", "limit", "volume", "split"] },
  { id: "polish", label: "Polish", keywords: ["polish", "design", "visual", "video", "presentation", "frame", "theme", "identity"] },
  { id: "timing", label: "Timing", keywords: ["deadline", "late", "early", "rush", "timing", "schedule", "streak", "daily", "waiting"] },
];

// The polish theme also matches the standalone word "ui". A bare substring
// match would flag every lesson containing "build", so both this module and
// the SQL use a word boundary for that one keyword.
const UI_WORD = /\bui\b/i;

export function classifyLesson(event) {
  const lesson = typeof event?.lesson === "string" ? event.lesson : "";
  if (!lesson.trim()) return [];
  const lower = lesson.toLowerCase();
  return LESSON_THEMES
    .filter((theme) =>
      theme.keywords.some((keyword) => lower.includes(keyword)) ||
      (theme.id === "polish" && UI_WORD.test(lesson)))
    .map((theme) => theme.id);
}

export function aggregateLessonTaxonomy(events) {
  const withLessons = events.filter((e) => e.lesson && e.lesson.trim());
  const counts = Object.fromEntries(LESSON_THEMES.map((t) => [t.id, 0]));
  let other = 0;
  for (const event of withLessons) {
    const themes = classifyLesson(event);
    if (themes.length === 0) other += 1;
    for (const id of themes) counts[id] += 1;
  }
  const rows = LESSON_THEMES.map((theme) => ({
    theme: theme.id,
    label: theme.label,
    count: counts[theme.id],
    share: withLessons.length === 0 ? 0 : counts[theme.id] / withLessons.length,
  }));
  rows.push({
    theme: "other",
    label: "Other",
    count: other,
    share: withLessons.length === 0 ? 0 : other / withLessons.length,
  });
  rows.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  return { eventsWithLessons: withLessons.length, rows };
}

// One row per contest, mirroring V_CONTEST_RESULTS. Repeat attempts stay
// visible instead of being averaged away.
export function aggregateByContest(events) {
  const rows = new Map();
  for (const event of events) {
    if (!event.contest) continue;
    if (!rows.has(event.contest)) {
      rows.set(event.contest, { contest: event.contest, total: 0, byStatus: emptyStatusCounts(), stillOpen: 0 });
    }
    const row = rows.get(event.contest);
    row.total += 1;
    row.byStatus[event.status] += 1;
    if (event.status === "submitted" || event.status === "awaiting") row.stillOpen += 1;
  }
  return [...rows.values()].sort(
    (a, b) => b.total - a.total || a.contest.localeCompare(b.contest),
  );
}

export function evidenceCoverage(events) {
  const withEvidence = events.filter((e) => e.evidenceUrl).length;
  return {
    withEvidence,
    total: events.length,
    share: events.length === 0 ? 0 : withEvidence / events.length,
  };
}

// Shipping pace over exact-day entries: gaps between consecutive entries,
// the longest silence, and the densest seven day window. Mirrors
// V_SHIPPING_PACE in the SQL package.
export function shippingPace(events) {
  const dated = events
    .filter((e) => /^\d{4}-\d{2}-\d{2}$/.test(e.date))
    .map((e) => e.date)
    .sort();
  if (dated.length === 0) return null;
  const span = archiveSpan(events);
  const gaps = [];
  for (let i = 1; i < dated.length; i += 1) {
    gaps.push({
      from: dated[i - 1],
      to: dated[i],
      days: Math.round((parseISODate(dated[i]) - parseISODate(dated[i - 1])) / 86400000),
    });
  }
  const sortedGapDays = gaps.map((g) => g.days).sort((a, b) => a - b);
  const medianGapDays = sortedGapDays.length === 0
    ? null
    : sortedGapDays.length % 2 === 1
      ? sortedGapDays[(sortedGapDays.length - 1) / 2]
      : (sortedGapDays[sortedGapDays.length / 2 - 1] + sortedGapDays[sortedGapDays.length / 2]) / 2;
  const longestGap = gaps.reduce((best, gap) => (best && best.days >= gap.days ? best : gap), null);
  let busiestWindow = { count: 0, start: dated[0], end: dated[0] };
  for (const start of dated) {
    const inWindow = dated.filter((d) => {
      const diff = Math.round((parseISODate(d) - parseISODate(start)) / 86400000);
      return diff >= 0 && diff < 7;
    });
    if (inWindow.length > busiestWindow.count) {
      busiestWindow = { count: inWindow.length, start, end: inWindow[inWindow.length - 1] };
    }
  }
  return {
    datedEntries: dated.length,
    spanDays: span ? span.daysInclusive : null,
    entriesPerWeek: span ? dated.length / (span.daysInclusive / 7) : null,
    medianGapDays,
    longestGap,
    busiestWindow,
  };
}

export function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function toMarkdown(meta, events) {
  const summary = summarize(events);
  const lines = [
    `# ${meta?.title || "A Year Built From a Phone"}`,
    "",
    `Archive of ${meta?.owner || "Andi Pangeran Maulana"}. ${meta?.snapshotLabel || ""}`.trim(),
    "",
    `${summary.total} entries: ${summary.won} won, ${summary.lost} lost, ${summary.submitted} submitted, ${summary.awaiting} awaiting result, ${summary.abandoned} abandoned.`,
    "",
  ];
  let currentMonth = "";
  for (const event of events) {
    const key = monthKey(event.date);
    if (key !== currentMonth) {
      currentMonth = key;
      lines.push(`## ${monthLabel(key)}`, "");
    }
    lines.push(`### ${event.title} (${STATUS_LABELS[event.status]})`);
    lines.push("");
    lines.push(`- Date: ${dateLabel(event.date)}`);
    if (event.contest) lines.push(`- Contest: ${event.contest}`);
    if (event.technologies.length) lines.push(`- Technologies: ${event.technologies.join(", ")}`);
    if (event.evidenceUrl) lines.push(`- Evidence: ${event.evidenceUrl}`);
    lines.push("");
    if (event.summary) lines.push(event.summary, "");
    if (event.lesson) lines.push(`Lesson: ${event.lesson}`, "");
  }
  if (meta?.sourceNote) lines.push("---", "", meta.sourceNote, "");
  return lines.join("\n");
}

export function toJSONExport(meta, events) {
  return JSON.stringify({ meta: meta || {}, summary: summarize(events), events }, null, 2);
}

export const CAPSULE_LIMITS = { nameMax: 40, intentionMin: 3, intentionMax: 280, maxYearsAhead: 5 };

// Capsule themes use the same vocabulary as the lesson taxonomy and the
// CAPSULE_2027 table, so 2026 lessons and 2027 intentions compare directly.
export const CAPSULE_THEMES = [...LESSON_THEMES.map((t) => t.id), "other"];

function parseISODate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  const ok =
    parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
  return ok ? parsed : null;
}

// todayISO is injected so the rule is testable without reading the clock.
export function validateCapsule(input, todayISO) {
  const errors = {};
  const name = typeof input?.name === "string" ? input.name.trim() : "";
  const intention = typeof input?.intention === "string" ? input.intention.trim() : "";
  const openDate = typeof input?.openDate === "string" ? input.openDate.trim() : "";
  const theme = typeof input?.theme === "string" && input.theme.trim() ? input.theme.trim() : "other";
  if (!CAPSULE_THEMES.includes(theme)) {
    errors.theme = "Pick one of the lesson themes, or Other.";
  }

  if (name.length > CAPSULE_LIMITS.nameMax) {
    errors.name = `Keep the nickname under ${CAPSULE_LIMITS.nameMax} characters.`;
  }
  if (intention.length < CAPSULE_LIMITS.intentionMin) {
    errors.intention = "Write one intention for 2027, in a sentence or less.";
  } else if (intention.length > CAPSULE_LIMITS.intentionMax) {
    errors.intention = `Keep the intention under ${CAPSULE_LIMITS.intentionMax} characters.`;
  }
  const today = parseISODate(todayISO);
  const open = parseISODate(openDate);
  if (!openDate) {
    errors.openDate = "Pick the date this capsule should open.";
  } else if (!open) {
    errors.openDate = "That date does not exist. Pick a real calendar date.";
  } else if (today) {
    const limit = new Date(Date.UTC(today.getUTCFullYear() + CAPSULE_LIMITS.maxYearsAhead, today.getUTCMonth(), today.getUTCDate()));
    if (open <= today) {
      errors.openDate = "The opening date must be in the future.";
    } else if (open > limit) {
      errors.openDate = `Pick a date within the next ${CAPSULE_LIMITS.maxYearsAhead} years.`;
    }
  }
  return {
    ok: Object.keys(errors).length === 0,
    errors,
    value: { name, intention, openDate, theme },
  };
}

export function daysUntil(openDateISO, todayISO) {
  const open = parseISODate(openDateISO);
  const today = parseISODate(todayISO);
  if (!open || !today) return null;
  return Math.round((open - today) / 86400000);
}
