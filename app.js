import {
  LESSON_THEMES,
  STATUSES,
  STATUS_LABELS,
  aggregateByContest,
  aggregateByMonth,
  aggregateByStatus,
  aggregateByTechnology,
  aggregateLessonTaxonomy,
  archiveSpan,
  dateLabel,
  daysUntil,
  escapeHtml,
  evidenceCoverage,
  filterEvents,
  listMonths,
  listTechnologies,
  monthKey,
  monthLabel,
  shippingPace,
  summarize,
  toJSONExport,
  toMarkdown,
  validateCapsule,
} from "./lib/archive-core.js";
import { loadArchive } from "./lib/data-loader.js";
import { WAREHOUSE_QUESTIONS, findQuestion } from "./lib/warehouse-queries.js";

const ROUTES = ["archive", "patterns", "snowflake", "capsule", "about"];
const CAPSULE_KEY = "glacier-ledger-capsule-2027";

const state = {
  meta: null,
  events: [],
  source: null,
  loaded: false,
  filters: { month: "", status: "", technology: "", query: "" },
  question: "rhythm",
  questionSource: "snapshot",
  liveRows: {},
  liveStatus: {}, // per question: "checking" | "live" | "snapshot"
  liveRequests: {}, // per question: in-flight promise, so we never spam
};

const $ = (selector) => document.querySelector(selector);
const els = {
  status: $("#app-status"),
  sourceLine: $("#source-line"),
  heroStats: $("#hero-stats"),
  ledger: $("#ledger"),
  resultCount: $("#result-count"),
  filters: $("#filters"),
  query: $("#filter-query"),
  month: $("#filter-month"),
  statusFilter: $("#filter-status"),
  technology: $("#filter-technology"),
  reset: $("#filter-reset"),
  patterns: $("#patterns-content"),
  snowflake: $("#snowflake-content"),
  aboutSource: $("#about-source"),
  dialog: $("#event-dialog"),
  dialogContent: $("#dialog-content"),
};

const STATUS_FILL = {
  won: "#177245",
  lost: "#ff6b4a",
  submitted: "#4d6a80",
  awaiting: "#e8a33d",
  abandoned: "#75858f",
};

/* ---------------- Routing: one navigation, switching views ---------------- */

function currentRoute() {
  const hash = window.location.hash.replace("#", "");
  return ROUTES.includes(hash) ? hash : "archive";
}

function applyRoute({ focusHeading = false } = {}) {
  const route = currentRoute();
  for (const name of ROUTES) {
    $(`#view-${name}`).hidden = name !== route;
  }
  for (const link of document.querySelectorAll(".main-nav a")) {
    if (link.dataset.route === route) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  requestAnimationFrame(moveNavIndicator);
  armReveals($(`#view-${route}`));
  if (focusHeading) {
    // Jump instantly: a smooth scroll from deep in the previous view left
    // the new heading sliding under the sticky bar on iPhone Safari.
    window.scrollTo(0, 0);
    const heading = $(`#view-${route} h1, #view-${route} h2`);
    heading?.focus({ preventScroll: true });
  }
  if (route === "snowflake" && state.loaded) ensureLiveQuestion(state.question);
}

window.addEventListener("hashchange", () => applyRoute({ focusHeading: true }));

/* Sliding nav indicator: one pill glides to the active route. */
function moveNavIndicator() {
  const nav = document.querySelector(".main-nav");
  const active = nav?.querySelector('a[aria-current="page"]');
  const pill = nav?.querySelector(".nav-indicator");
  if (!nav || !active || !pill) return;
  pill.style.width = `${active.offsetWidth}px`;
  pill.style.transform = `translateX(${active.offsetLeft}px)`;
  pill.classList.add("ready");
}
window.addEventListener("resize", moveNavIndicator);

/* Compact header once the reader is moving through the ledger. */
const topbar = document.querySelector(".topbar");
let ticking = false;
window.addEventListener("scroll", () => {
  if (ticking) return;
  ticking = true;
  requestAnimationFrame(() => {
    topbar?.classList.toggle("compact", window.scrollY > 90);
    ticking = false;
  });
}, { passive: true });

/* Reveal choreography: panels rise once when they enter the viewport.
   Reduced motion and no-JS readers simply see everything in place. */
const revealObserver = "IntersectionObserver" in window && !window.matchMedia("(prefers-reduced-motion: reduce)").matches
  ? new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.classList.add("in-view");
          revealObserver.unobserve(entry.target);
        }
      }
    }, { threshold: 0, rootMargin: "0px 0px 12% 0px" })
  : null;
function armReveals(root = document) {
  if (!revealObserver) return;
  for (const el of root.querySelectorAll(".reveal:not(.in-view)")) revealObserver.observe(el);
}

/* ---------------- Loading states ---------------- */

function renderSkeleton() {
  els.ledger.setAttribute("aria-busy", "true");
  els.ledger.innerHTML = `
    <div class="ledger" role="presentation">
      ${"<div class=\"skeleton-row\"><div class=\"skeleton-bar mid\"></div><div class=\"skeleton-bar short\"></div></div>".repeat(5)}
    </div>`;
  els.resultCount.textContent = "Loading entries.";
}

function renderLoadError(message) {
  els.ledger.setAttribute("aria-busy", "false");
  els.ledger.innerHTML = `
    <div class="state-panel">
      <h3>Entries did not load</h3>
      <p>${escapeHtml(message)} Check your connection, then load the archive again.</p>
      <button class="button button-primary" type="button" id="retry-load">Load the archive again</button>
    </div>`;
  $("#retry-load").addEventListener("click", () => init());
  els.resultCount.textContent = "";
  els.sourceLine.textContent = "Snapshot unavailable. Load the archive again to retry.";
}

function renderEmptyArchive() {
  els.ledger.setAttribute("aria-busy", "false");
  els.ledger.innerHTML = `
    <div class="state-panel">
      <h3>No entries yet</h3>
      <p>The snapshot holds no entries.</p>
    </div>`;
  els.resultCount.textContent = "0 entries in the archive.";
}

// Light count-up for the headline numbers. Instant under reduced motion,
// and the final value is always the real count, never an approximation.
const REDUCED_MOTION = window.matchMedia("(prefers-reduced-motion: reduce)");
function countUp(el, target) {
  if (REDUCED_MOTION.matches || target <= 1) {
    el.textContent = String(target);
    return;
  }
  const start = performance.now();
  const duration = 750;
  const tick = (now) => {
    const t = Math.min(1, (now - start) / duration);
    const eased = 1 - (1 - t) ** 3;
    el.textContent = String(Math.round(target * eased));
    if (t < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/* ---------------- Archive view ---------------- */

function renderHero() {
  const summary = summarize(state.events);
  const stats = [
    { label: "Entries kept", value: summary.total, cls: "" },
    { label: "Won", value: summary.won, cls: "stat-won" },
    { label: "Lost", value: summary.lost, cls: "stat-lost" },
    {
      label: "Still open",
      value: summary.submitted + summary.awaiting,
      cls: "",
    },
  ];
  const span = archiveSpan(state.events);
  const daysEl = $("#hero-days");
  if (daysEl && span) countUp(daysEl, span.daysInclusive);
  const reposEl = $("#hero-repos");
  if (reposEl && state.meta.publicRepos) reposEl.textContent = String(state.meta.publicRepos);
  els.heroStats.innerHTML = stats
    .map((s) => `<div class="${s.cls}"><dt>${s.label}</dt><dd data-count="${s.value}">${s.value}</dd></div>`)
    .join("");
  for (const dd of els.heroStats.querySelectorAll("dd[data-count]")) {
    countUp(dd, Number(dd.dataset.count));
  }
  renderHeroRail();
  els.sourceLine.textContent = state.meta.snapshotLabel || "";
  const noteSentences = (state.meta.sourceNote || "").split(". ").filter(Boolean);
  els.aboutSource.textContent = [noteSentences[0], noteSentences[noteSentences.length - 1]]
    .filter(Boolean)
    .map((x) => (x.endsWith(".") ? x : `${x}.`))
    .join(" ");
}

/* The 78 days as one rail of ticks in the hero. Quiet days stay faint,
   entry days light up in their result colour, so the sprint shape is
   visible before a single word is read. */
function renderHeroRail() {
  const rail = $("#hero-rail");
  if (!rail || state.events.length === 0) return;
  const dated = state.events.filter((e) => /^\d{4}-\d{2}-\d{2}$/.test(e.date));
  if (dated.length === 0) return;
  const start = dated.reduce((a, e) => (e.date < a ? e.date : a), dated[0].date);
  const end = dated.reduce((a, e) => (e.date > a ? e.date : a), dated[0].date);
  const days = Math.round((Date.parse(end) - Date.parse(start)) / 86400000) + 1;
  const byDay = new Map();
  for (const e of dated) {
    const offset = Math.round((Date.parse(e.date) - Date.parse(start)) / 86400000);
    if (!byDay.has(offset)) byDay.set(offset, e.status);
  }
  let ticks = "";
  for (let i = 0; i < days; i += 1) {
    const status = byDay.get(i);
    ticks += status
      ? `<span class="rail-tick lit" style="--tick:${STATUS_FILL[status]};--i:${i}"></span>`
      : `<span class="rail-tick" style="--i:${i}"></span>`;
  }
  rail.innerHTML = `<span class="hero-rail-label">${dateLabel(start)}</span><span class="hero-rail-ticks">${ticks}</span><span class="hero-rail-label">${dateLabel(end)}</span>`;
}

function fillFilterOptions() {
  const monthOptions = listMonths(state.events)
    .map((m) => `<option value="${m}">${monthLabel(m)}</option>`)
    .join("");
  els.month.innerHTML = `<option value="">All months</option>${monthOptions}`;

  const counts = Object.fromEntries(aggregateByStatus(state.events).map((r) => [r.status, r.count]));
  els.statusFilter.innerHTML =
    `<option value="">All results</option>` +
    STATUSES.map(
      (s) => `<option value="${s}">${STATUS_LABELS[s]} (${counts[s]})</option>`,
    ).join("");

  els.technology.innerHTML =
    `<option value="">All technologies</option>` +
    listTechnologies(state.events)
      .map((t) => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`)
      .join("");
}

function statusPill(status) {
  return `<span class="status-pill status-${status}">${STATUS_LABELS[status]}</span>`;
}

function renderLedger() {
  const visible = filterEvents(state.events, state.filters);
  const anyFilter = Object.values(state.filters).some((v) => v !== "");
  els.reset.disabled = !anyFilter;
  els.ledger.setAttribute("aria-busy", "false");
  els.resultCount.textContent =
    visible.length === state.events.length
      ? `Showing all ${visible.length} entries.`
      : `Showing ${visible.length} of ${state.events.length} entries.`;

  if (visible.length === 0) {
    els.ledger.innerHTML = `
      <div class="state-panel">
        <h3>No entries match those filters</h3>
        <p>Clear the search or reset to see all ${state.events.length} entries.</p>
        <button class="button button-primary" type="button" id="empty-reset">Reset filters</button>
      </div>`;
    $("#empty-reset").addEventListener("click", resetFilters);
    return;
  }

  let html = '<div class="ledger">';
  let currentMonth = "";
  for (const event of visible) {
    const key = monthKey(event.date);
    if (key !== currentMonth) {
      currentMonth = key;
      const inMonth = visible.filter((e) => monthKey(e.date) === key).length;
      html += `<div class="ledger-month">${monthLabel(key)}<span class="month-count">${inMonth} ${inMonth === 1 ? "entry" : "entries"}</span></div>`;
    }
    html += `
      <button class="ledger-row row-${event.status}" type="button" data-event-id="${escapeHtml(event.id)}"
              aria-haspopup="dialog" aria-label="${escapeHtml(event.title)}, ${STATUS_LABELS[event.status]}. Open details.">
        <span class="row-node" aria-hidden="true"></span><span class="row-date">${dateLabel(event.date)}</span>
        <span class="row-main">
          <span class="row-title">${escapeHtml(event.title)}</span>
          ${event.contest ? `<span class="row-contest">${escapeHtml(event.contest)}</span>` : ""}
          ${event.technologies.length ? `<span class="row-tech">${event.technologies.slice(0, 3).map((t) => `<span class="chip">${escapeHtml(t)}</span>`).join("")}${event.technologies.length > 3 ? `<span class="chip chip-more">+${event.technologies.length - 3} more</span>` : ""}</span>` : ""}
          ${event.evidenceUrl ? "" : `<span class="row-no-evidence">No public link</span>`}
        </span>
        ${statusPill(event.status)}
      </button>`;
  }
  html += "</div>";
  els.ledger.innerHTML = html;
  for (const row of els.ledger.querySelectorAll(".ledger-row")) {
    row.addEventListener("click", () => openEvent(row.dataset.eventId));
  }
}

function resetFilters() {
  state.filters = { month: "", status: "", technology: "", query: "" };
  els.query.value = "";
  els.month.value = "";
  els.statusFilter.value = "";
  els.technology.value = "";
  renderLedger();
}

function wireFilters() {
  els.filters.addEventListener("submit", (e) => e.preventDefault());
  els.query.addEventListener("input", () => {
    state.filters.query = els.query.value;
    renderLedger();
  });
  els.month.addEventListener("change", () => {
    state.filters.month = els.month.value;
    renderLedger();
  });
  els.statusFilter.addEventListener("change", () => {
    state.filters.status = els.statusFilter.value;
    renderLedger();
  });
  els.technology.addEventListener("change", () => {
    state.filters.technology = els.technology.value;
    renderLedger();
  });
  els.reset.addEventListener("click", resetFilters);
  $("#hero-losses").addEventListener("click", () => {
    resetFilters();
    state.filters.status = "lost";
    els.statusFilter.value = "lost";
    renderLedger();
    document.querySelector(".archive-layout")?.scrollIntoView({
      behavior: "auto",
      block: "start",
    });
  });
}

/* ---------------- Event detail dialog ---------------- */

let dialogReturnFocus = null;

function openEvent(id, { keepFocus = false } = {}) {
  const visible = filterEvents(state.events, state.filters);
  const index = visible.findIndex((e) => e.id === id);
  const event = index >= 0 ? visible[index] : state.events.find((e) => e.id === id);
  if (!event) return;
  if (!keepFocus) dialogReturnFocus = document.activeElement;
  const prev = index > 0 ? visible[index - 1] : null;
  const next = index >= 0 && index < visible.length - 1 ? visible[index + 1] : null;
  els.dialogContent.innerHTML = `
    <div class="dialog-body">
      <div class="dialog-top">
        ${statusPill(event.status)}
        <button class="dialog-close" type="button" id="dialog-close" aria-label="Close details">✕</button>
      </div>
      <p class="dialog-date">${dateLabel(event.date)}${index >= 0 ? ` · Entry ${index + 1} of ${visible.length} shown` : ""}</p>
      <h2 class="dialog-title" id="dialog-title">${escapeHtml(event.title)}</h2>
      ${event.contest ? `<p class="dialog-contest">${escapeHtml(event.contest)}</p>` : ""}
      ${event.technologies.length ? `<div class="row-tech">${event.technologies.map((t) => `<span class="chip">${escapeHtml(t)}</span>`).join("")}</div>` : ""}
      ${event.summary ? `<div class="dialog-section"><h3>What happened</h3><p>${escapeHtml(event.summary)}</p></div>` : ""}
      ${event.lesson ? `<div class="dialog-section dialog-lesson"><h3>The lesson it left</h3><p>${escapeHtml(event.lesson)}</p></div>` : ""}
      ${event.evidenceUrl ? `<p class="dialog-evidence"><a href="${escapeHtml(event.evidenceUrl)}" target="_blank" rel="noopener noreferrer">Open the public evidence</a></p>` : `<p class="dialog-no-evidence">No public link for this entry.</p>`}
      <div class="dialog-nav">
        <button class="button button-quiet" type="button" id="dialog-prev" ${prev ? "" : "disabled"}>Open newer entry</button>
        <button class="button button-quiet" type="button" id="dialog-next" ${next ? "" : "disabled"}>Open older entry</button>
      </div>
    </div>`;
  $("#dialog-close").addEventListener("click", () => els.dialog.close());
  if (prev) $("#dialog-prev").addEventListener("click", () => openEvent(prev.id, { keepFocus: true }));
  if (next) $("#dialog-next").addEventListener("click", () => openEvent(next.id, { keepFocus: true }));
  els.dialog.onkeydown = (e) => {
    if (e.key === "ArrowLeft" && prev) openEvent(prev.id, { keepFocus: true });
    if (e.key === "ArrowRight" && next) openEvent(next.id, { keepFocus: true });
  };
  if (!els.dialog.open) {
    if (typeof els.dialog.showModal === "function") els.dialog.showModal();
    else els.dialog.setAttribute("open", "");
  }
  $("#dialog-close").focus();
}

els.dialog.addEventListener("close", () => {
  if (dialogReturnFocus && document.contains(dialogReturnFocus)) dialogReturnFocus.focus();
  dialogReturnFocus = null;
});

els.dialog.addEventListener("click", (e) => {
  const rect = els.dialog.getBoundingClientRect();
  const inside =
    e.clientX >= rect.left && e.clientX <= rect.right &&
    e.clientY >= rect.top && e.clientY <= rect.bottom;
  if (!inside) els.dialog.close();
});

/* ---------------- Patterns view ---------------- */

// The twelve month spine of 2026, quiet months included, mirroring the
// Snowflake month spine so the late start is visible, not cropped away.
function fullYearMonths() {
  const byKey = new Map(aggregateByMonth(state.events).map((m) => [m.month, m]));
  const rows = [];
  for (let month = 1; month <= 12; month += 1) {
    const key = `2026-${String(month).padStart(2, "0")}`;
    rows.push(
      byKey.get(key) || {
        month: key,
        label: monthLabel(key),
        total: 0,
        byStatus: Object.fromEntries(STATUSES.map((status) => [status, 0])),
      },
    );
  }
  return rows;
}

function rhythmChart(months) {
  const max = Math.max(1, ...months.map((m) => m.total));
  const barW = months.length > 6 ? 34 : 54;
  const gap = months.length > 6 ? 18 : 34;
  const chartH = 190;
  const topPad = 26;
  const bottomPad = 34;
  const width = months.length * (barW + gap) + gap;
  const height = topPad + chartH + bottomPad;
  let bars = "";
  months.forEach((month, i) => {
    const x = gap + i * (barW + gap);
    let y = topPad + chartH;
    for (const status of STATUSES) {
      const count = month.byStatus[status];
      if (!count) continue;
      const h = Math.max(3, (count / max) * chartH);
      y -= h;
      bars += `<rect x="${x}" y="${y}" width="${barW}" height="${h}" rx="3" fill="${STATUS_FILL[status]}"><title>${month.label}: ${count} ${STATUS_LABELS[status].toLowerCase()}</title></rect>`;
    }
    if (month.total === 0) {
      bars += `<rect x="${x}" y="${topPad + chartH - 3}" width="${barW}" height="3" rx="1.5" fill="#cfdde6"><title>${month.label}: no entries</title></rect>`;
    }
    bars += `<text class="bar-total" x="${x + barW / 2}" y="${Math.max(14, y - 8)}" text-anchor="middle">${month.total}</text>`;
    bars += `<text x="${x + barW / 2}" y="${topPad + chartH + 20}" text-anchor="middle">${month.label.split(" ")[0]}</text>`;
  });
  const baseline = `<line x1="8" x2="${width - 8}" y1="${topPad + chartH}" y2="${topPad + chartH}" stroke="#a9c2d2" stroke-width="1"/>`;
  const label = months.map((m) => `${m.label}: ${m.total} entries`).join(", ");
  return `<svg class="rhythm-chart" style="max-width:${Math.min(760, months.length * 140 + 60)}px" viewBox="0 0 ${width} ${height}" role="img" aria-label="Entries per month. ${escapeHtml(label)}">${baseline}${bars}</svg>`;
}

function barRows(rows) {
  return `<div class="bar-list">${rows
    .map(
      (row) => `
      <div class="bar-row">
        <span class="bar-label">${escapeHtml(row.label)}</span>
        <span class="bar-track" role="img" aria-label="${escapeHtml(row.aria)}">${row.segments
          .map((s) => `<span class="bar-fill ${s.cls}" style="width:${s.pct}%"></span>`)
          .join("")}</span>
        <span class="bar-value">${escapeHtml(row.value)}</span>
      </div>`,
    )
    .join("")}</div>`;
}


// One time rail for the whole sprint: every dated entry is a point on its
// status lane, positioned by date between the first and last entry. The two
// annotations name the claims the picture carries, the longest silence and
// the densest week, both computed by shippingPace from the same dataset.
function timeRailFigure(pace) {
  const dated = state.events
    .filter((e) => /^\d{4}-\d{2}-\d{2}$/.test(e.date))
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date));
  if (!pace || dated.length === 0) return "";
  const start = dated[0].date;
  const end = dated[dated.length - 1].date;
  const spanMs = Date.parse(end) - Date.parse(start) || 1;
  const x = (iso) => ((Date.parse(iso) - Date.parse(start)) / spanMs) * 100;
  const counts = Object.fromEntries(
    STATUSES.map((status) => [status, dated.filter((e) => e.status === status).length]),
  );
  const lanes = STATUSES.map((status) => {
    const points = dated
      .filter((e) => e.status === status)
      .map((e) => `
          <button class="rail-point" type="button" data-event-id="${escapeHtml(e.id)}"
            style="left:${x(e.date).toFixed(2)}%;background:${STATUS_FILL[status]}"
            aria-label="${escapeHtml(e.title)}, ${STATUS_LABELS[status]}, ${dateLabel(e.date)}. Open entry details."
            title="${escapeHtml(e.title)} · ${dateLabel(e.date)}"></button>`)
      .join("");
    return `
      <div class="rail-lane">
        <span class="rail-lane-label"><span class="legend-swatch" style="background:${STATUS_FILL[status]}" aria-hidden="true"></span>${STATUS_LABELS[status]} <strong>${counts[status]}</strong></span>
        <span class="rail-track">${points}</span>
      </div>`;
  }).join("");
  const silenceLeft = x(pace.longestGap.from);
  const silenceWidth = Math.max(0, x(pace.longestGap.to) - silenceLeft);
  const denseLeft = x(pace.busiestWindow.start);
  const denseWidth = Math.max(1.5, x(pace.busiestWindow.end) - denseLeft);
  const summary =
    `${dated.length} entries from ${dateLabel(start)} to ${dateLabel(end)}. ` +
    STATUSES.map((status) => `${counts[status]} ${STATUS_LABELS[status].toLowerCase()}`).join(", ") +
    `. Longest silence ${pace.longestGap.days} days, ${dateLabel(pace.longestGap.from)} to ${dateLabel(pace.longestGap.to)}. ` +
    `Densest week ${pace.busiestWindow.count} entries, ${dateLabel(pace.busiestWindow.start)} to ${dateLabel(pace.busiestWindow.end)}.`;
  return `
    <figure class="panel panel-wide time-rail reveal" data-picture aria-label="Time rail of the year. ${escapeHtml(summary)}">
      <h3>78 days on one rail</h3>
      <div class="rail-annotations" aria-hidden="true">
        <span class="rail-annotation rail-annotation-silence" style="left:${silenceLeft.toFixed(2)}%;width:${silenceWidth.toFixed(2)}%">
          <span class="rail-annotation-text">${pace.longestGap.days} days of silence</span>
        </span>
        <span class="rail-annotation rail-annotation-dense" style="left:${denseLeft.toFixed(2)}%;width:${denseWidth.toFixed(2)}%">
          <span class="rail-annotation-text">${pace.busiestWindow.count} entries in 7 days</span>
        </span>
      </div>
      <div class="rail-lanes">${lanes}</div>
      <div class="rail-axis" aria-hidden="true">
        <span>${dateLabel(start)}</span>
        <span>${dateLabel(pace.longestGap.to)}</span>
        <span>${dateLabel(pace.busiestWindow.start)}</span>
        <span>${dateLabel(end)}</span>
      </div>
    </figure>`;
}

function renderPatterns() {
  const summary = summarize(state.events);
  const months = fullYearMonths();
  const statuses = aggregateByStatus(state.events);
  const technologies = aggregateByTechnology(state.events);
  const winPct = summary.winRate === null ? null : Math.round(summary.winRate * 100);

  const pace = shippingPace(state.events);
  const evidence = evidenceCoverage(state.events);
  const insights = `
    <div class="insight-row insight-row-4">
      <div class="insight reveal">
        <p class="insight-label">Busiest month</p>
        <p class="insight-value">${summary.busiestMonth ? summary.busiestMonth.label : "None yet"}</p>
        <p class="insight-note">${summary.busiestMonth ? `${summary.busiestMonth.total} of ${summary.total} entries.` : "Add entries to see the busiest month."}</p>
      </div>
      <div class="insight coral reveal">
        <p class="insight-label">Decided results</p>
        <p class="insight-value">${winPct === null ? "Undecided" : `${winPct}% won`}</p>
        <p class="insight-note">${summary.won} won, ${summary.lost} lost. Open entries excluded.</p>
      </div>
      <div class="insight amber reveal">
        <p class="insight-label">Still unresolved</p>
        <p class="insight-value">${summary.submitted + summary.awaiting} entries</p>
        <p class="insight-note">${summary.awaiting} awaiting, ${summary.submitted} submitted.</p>
      </div>
      <div class="insight reveal">
        <p class="insight-label">Shipping pace</p>
        <p class="insight-value">${pace ? `${pace.entriesPerWeek.toFixed(1)} a week` : "No pace yet"}</p>
        <p class="insight-note">${pace ? `Median gap: ${pace.medianGapDays} day between entries.` : "Add dated entries to measure the pace."}</p>
      </div>
    </div>`;

  const legend = STATUSES.map(
    (s) => `<span><span class="legend-swatch" style="background:${STATUS_FILL[s]}"></span>${STATUS_LABELS[s]}</span>`,
  ).join("");

  const statusRows = statuses.map((row) => ({
    label: row.label,
    aria: `${row.label}: ${row.count} of ${summary.total} entries`,
    segments: [{ cls: `fill-${row.status}`, pct: summary.total ? (row.count / summary.total) * 100 : 0 }],
    value: `${row.count} · ${Math.round(row.share * 100)}%`,
  }));

  const maxTech = Math.max(1, ...technologies.map((t) => t.total));
  const techRows = technologies.slice(0, 10).map((row) => ({
    label: row.technology,
    aria: `${row.technology}: ${row.total} entries, ${row.byStatus.won} won, ${row.byStatus.lost} lost`,
    segments: STATUSES.filter((s) => row.byStatus[s] > 0).map((s) => ({
      cls: `fill-${s}`,
      pct: (row.byStatus[s] / maxTech) * 100,
    })),
    value: `${row.total} ${row.total === 1 ? "entry" : "entries"}`,
  }));

  const taxonomy = aggregateLessonTaxonomy(state.events);
  const maxTheme = Math.max(1, ...taxonomy.rows.map((r) => r.count));
  const taxonomyRows = taxonomy.rows.map((row) => ({
    label: row.label,
    aria: `${row.label}: ${row.count} of ${taxonomy.eventsWithLessons} lessons`,
    segments: [{ cls: row.theme === "proof" ? "fill-lost" : row.theme === "other" ? "fill-abandoned" : "fill-tech", pct: (row.count / maxTheme) * 100 }],
    value: `${row.count} · ${Math.round(row.share * 100)}%`,
  }));

  els.patterns.innerHTML = `
    ${insights}
    <div class="patterns-grid">
      ${timeRailFigure(pace)}
      <div class="panel panel-wide reveal">
        <h3>The rhythm of the year</h3>
        <p class="panel-note">Entries per month, stacked by result.</p>
        ${rhythmChart(months)}
        <div class="chart-legend">${legend}</div>
      </div>
      <div class="panel reveal">
        <h3>Results so far</h3>
        ${barRows(statusRows)}
      </div>
      <div class="panel reveal">
        <h3>Technologies I kept reaching for</h3>
        <p class="panel-note">An entry counts once per technology it used, so these totals run past the entry count.</p>
        ${barRows(techRows)}
      </div>
      <div class="panel reveal">
        <h3>What the lessons kept saying</h3>
        <p class="panel-note">Keyword themes, counted the same way in the warehouse. One lesson can carry two themes. ${evidence.withEvidence} of ${evidence.total} entries have a public evidence link.</p>
        ${barRows(taxonomyRows)}
      </div>
    </div>`;
  armReveals(els.patterns);
  for (const point of els.patterns.querySelectorAll(".rail-point")) {
    point.addEventListener("click", (event) => {
      // Keyboard activation has no coordinates: open the focused point.
      if (event.detail === 0) {
        openEvent(point.dataset.eventId);
        return;
      }
      // Hit areas are 44px and December points sit a few pixels apart, so
      // resolve the tap to the nearest point centre in the same lane.
      const track = point.closest(".rail-track");
      let nearest = point;
      let nearestDistance = Infinity;
      for (const candidate of track.querySelectorAll(".rail-point")) {
        const rect = candidate.getBoundingClientRect();
        const distance = Math.abs(event.clientX - (rect.left + rect.width / 2));
        if (distance < nearestDistance) {
          nearestDistance = distance;
          nearest = candidate;
        }
      }
      openEvent(nearest.dataset.eventId);
    });
  }
}

/* ---------------- Snowflake view: warehouse question explorer ---------------- */

const SQL_CAPSULE = `-- Freeze 2026 as a zero-copy clone. Later loads into
-- ARCHIVE_EVENTS never touch the capsule.
CREATE TABLE IF NOT EXISTS ARCHIVE_EVENTS_2026_CAPSULE
    CLONE ARCHIVE_EVENTS;

-- 2027 intentions live in their own table, themed with the
-- same vocabulary as the lesson taxonomy, so the two years
-- can be compared theme by theme.
CREATE TABLE IF NOT EXISTS CAPSULE_2027 (
    intention_id   VARCHAR NOT NULL,
    theme          VARCHAR NOT NULL,
    intention      VARCHAR NOT NULL,
    target_date    DATE,
    success_signal VARCHAR,
    status         VARCHAR NOT NULL DEFAULT 'planned',
    created_at     TIMESTAMP_NTZ NOT NULL
                   DEFAULT CURRENT_TIMESTAMP()
);`;

const SQL_KEYWORDS =
  /\b(CREATE|OR|REPLACE|VIEW|WITH|AS|SELECT|FROM|TABLE|GENERATOR|ROWCOUNT|DATEADD|SEQ4|DATE|COUNT|COUNT_IF|IS|NOT|NULL|LEFT|JOIN|ON|GROUP|BY|AND|IN|ROUND|NULLIF|MIN|MAX|LATERAL|FLATTEN|INPUT|STRING|IF|EXISTS|CLONE|VARCHAR|TIMESTAMP_NTZ|DEFAULT|CURRENT_TIMESTAMP|ORDER|LIMIT|DESC)\b/g;

function highlightSql(sql) {
  return escapeHtml(sql).replace(
    /(--[^\n]*)|('[^']*')/g,
    (match, comment, str) => {
      if (comment) return `<span class="cm">${comment}</span>`;
      return `<span class="str">${str}</span>`;
    },
  ).replace(/\b(\d+(?:\.\d+)?)\b/g, '<span class="num">$1</span>').replace(SQL_KEYWORDS, (match, _group, offset, whole) => {
    // Skip keyword styling inside comment and string spans already inserted.
    const before = whole.slice(0, offset);
    const openSpans = (before.match(/<span class="(?:cm|str)">/g) || []).length;
    const closeSpans = (before.match(/<\/span>/g) || []).length;
    return openSpans > closeSpans ? match : `<span class="kw">${match}</span>`;
  });
}

function resultTable(columns, rows) {
  const head = columns
    .map((c) => `<th${c.num ? ' class="num"' : ""}>${escapeHtml(c.label)}</th>`)
    .join("");
  const body = rows
    .map(
      (row) =>
        `<tr>${columns
          .map((c) => `<td${c.num ? ' class="num"' : ""}>${escapeHtml(String(row[c.key] ?? ""))}</td>`)
          .join("")}</tr>`,
    )
    .join("");
  return `<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

// Snapshot answers for every allowlisted question, computed with the same
// logic as the SQL views. When the backend returns live warehouse rows,
// liveAnswer maps them into the same row shape and the label changes.
function snapshotAnswer(questionId) {
  const summary = summarize(state.events);
  switch (questionId) {
    case "rhythm":
      return {
        rows: fullYearMonths().map((m) => ({
          month: m.label, total: m.total, won: m.byStatus.won, lost: m.byStatus.lost,
          submitted: m.byStatus.submitted, awaiting: m.byStatus.awaiting,
          abandoned: m.byStatus.abandoned,
        })),
        insight: `December holds ${fullYearMonths()[11].total} of the ${summary.total} entries. The nine zero months before October are real. Nothing was recorded because nothing had started.`,
      };
    case "pace": {
      const pace = shippingPace(state.events);
      if (!pace) return { rows: [], insight: "No dated entries yet." };
      return {
        rows: [
          { measure: "Dated entries", value: pace.datedEntries },
          { measure: "Span, first to last entry", value: `${pace.spanDays} days` },
          { measure: "Entries per week", value: pace.entriesPerWeek.toFixed(2) },
          { measure: "Median gap between entries", value: `${pace.medianGapDays} day` },
          { measure: "Longest silence", value: `${pace.longestGap.days} days` },
          { measure: "Silence ran", value: `${dateLabel(pace.longestGap.from)} to ${dateLabel(pace.longestGap.to)}` },
          { measure: "Densest seven days", value: `${pace.busiestWindow.count} entries` },
          { measure: "Densest week started", value: dateLabel(pace.busiestWindow.start) },
        ],
        insight: `After ${pace.longestGap.days} quiet days, entries started landing a median of ${pace.medianGapDays} day apart. Short sprint, long silence before it.`,
      };
    }
    case "outcomes":
      return {
        rows: aggregateByStatus(state.events).map((r) => ({
          status: r.label, count: r.count, share: `${Math.round(r.share * 100)}%`,
        })),
        insight: `${summary.submitted + summary.awaiting} of ${summary.total} entries are still open, so the win rate will move. Right now it rests on ${summary.decided} decided entries.`,
      };
    case "technology": {
      const technologies = aggregateByTechnology(state.events);
      return {
        rows: technologies.slice(0, 10).map((t) => {
          const decided = t.byStatus.won + t.byStatus.lost;
          return {
            technology: t.technology, total: t.total, won: t.byStatus.won,
            lost: t.byStatus.lost,
            winRate: decided === 0 ? "n/a" : (t.byStatus.won / decided).toFixed(3),
          };
        }),
        insight: `${technologies[0].technology} shows up most. Most of the rest appear once. I tried a lot of tools and kept few of them.`,
      };
    }
    case "lessons": {
      const taxonomy = aggregateLessonTaxonomy(state.events);
      const top = [...taxonomy.rows].sort((a, b) => b.count - a.count)[0];
      return {
        rows: taxonomy.rows.map((r) => ({
          theme: r.label, count: r.count, share: `${Math.round(r.share * 100)}%`,
        })),
        insight: `${top.label} comes up in ${top.count} of ${taxonomy.eventsWithLessons} lessons, more than any other theme. The 2027 capsule is written against that.`,
      };
    }
    case "contests": {
      const contests = aggregateByContest(state.events);
      const repeats = contests.filter((c) => c.total > 1);
      return {
        rows: contests.map((c) => ({
          contest: c.contest, total: c.total, won: c.byStatus.won,
          lost: c.byStatus.lost, stillOpen: c.stillOpen,
          abandoned: c.byStatus.abandoned,
        })),
        insight: repeats.length
          ? `All ${contests.length} contests are listed and the entries add up to ${summary.total}. Only ${repeats.length} contests got a second attempt from me. I spread the year wide instead of going deep in one place.`
          : "No contest got a second attempt. I spread the year wide instead of going deep in one place.",
      };
    }
    default:
      return { rows: [], insight: "" };
  }
}

// Maps live warehouse rows (lowercased view columns) into the same row shape
// the snapshot answer uses, so the table and label are the only differences.
function liveAnswer(questionId, rows) {
  const pct = (v) => (v === null || v === undefined ? "" : `${Math.round(Number(v))}%`);
  switch (questionId) {
    case "rhythm":
      return rows.map((r) => ({
        month: monthLabel(String(r.event_month).slice(0, 7)), total: r.total_events,
        won: r.won, lost: r.lost, submitted: r.submitted, awaiting: r.awaiting,
        abandoned: r.abandoned,
      }));
    case "pace": {
      const r = rows[0] || {};
      return [
        { measure: "Dated entries", value: r.dated_entries },
        { measure: "Span, first to last entry", value: `${r.span_days} days` },
        { measure: "Entries per week", value: Number(r.entries_per_week).toFixed(2) },
        { measure: "Median gap between entries", value: `${r.median_gap_days} day` },
        { measure: "Longest silence", value: `${r.longest_gap_days} days` },
        { measure: "Silence ran", value: `${dateLabel(String(r.longest_gap_from).slice(0, 10))} to ${dateLabel(String(r.longest_gap_to).slice(0, 10))}` },
        { measure: "Densest seven days", value: `${r.busiest_7d_entries} entries` },
        { measure: "Densest week started", value: dateLabel(String(r.busiest_7d_start).slice(0, 10)) },
      ];
    }
    case "outcomes":
      return rows.map((r) => ({
        status: STATUS_LABELS[r.status] || r.status, count: r.event_count,
        share: pct(r.pct_of_year),
      }));
    case "technology":
      return rows.map((r) => ({
        technology: r.technology, total: r.events, won: r.won, lost: r.lost,
        winRate: r.win_rate_decided === null ? "n/a" : Number(r.win_rate_decided).toFixed(3),
      }));
    case "lessons": {
      const r = rows[0] || {};
      const total = r.events_with_lessons || 0;
      return [...LESSON_THEMES.map((t) => t.id), "other"]
        .map((id) => ({
          theme: id === "other" ? "Other" : LESSON_THEMES.find((t) => t.id === id).label,
          count: r[id],
          share: total ? `${Math.round((r[id] / total) * 100)}%` : "",
        }))
        .sort((a, b) => b.count - a.count || a.theme.localeCompare(b.theme));
    }
    case "contests":
      return rows.map((r) => ({
        contest: r.contest, total: r.events, won: r.won, lost: r.lost,
        stillOpen: r.still_open, abandoned: r.abandoned,
      }));
    default:
      return [];
  }
}

// Asks the read-only backend for live rows. Only attempted on a real host,
// never on localhost, so local preview stays clean and honest. Any failure
// leaves the snapshot answer in place with its snapshot label.
function fetchLiveRows(questionId, { force = false } = {}) {
  if (state.liveRows[questionId]) return Promise.resolve(state.liveRows[questionId]);
  if (state.liveRequests[questionId]) return state.liveRequests[questionId];
  if (!force && state.liveStatus[questionId] === "snapshot") return Promise.resolve(null);
  const host = window.location.hostname;
  if (!host || host === "localhost" || host === "127.0.0.1") {
    state.liveStatus[questionId] = "snapshot";
    return Promise.resolve(null);
  }
  state.liveStatus[questionId] = "checking";
  const request = (async () => {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const response = await fetch(`/api/questions?q=${encodeURIComponent(questionId)}`, {
        headers: { Accept: "application/json" },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!response.ok) throw new Error("backend");
      const payload = await response.json();
      if (payload.source !== "snowflake" || !Array.isArray(payload.rows)) throw new Error("snapshot");
      state.liveRows[questionId] = payload.rows;
      state.liveStatus[questionId] = "live";
      return payload.rows;
    } catch {
      state.liveStatus[questionId] = "snapshot";
      return null;
    } finally {
      delete state.liveRequests[questionId];
    }
  })();
  state.liveRequests[questionId] = request;
  return request;
}

// Opening the Snowflake view (or picking a question) runs it once against
// the warehouse, so the badge tells the truth without a manual Run press.
// Results are cached per question for the session; failures stay snapshot.
function ensureLiveQuestion(questionId) {
  if (state.liveRows[questionId] || state.liveStatus[questionId]) return;
  const activeId = document.activeElement?.id;
  fetchLiveRows(questionId).then(() => {
    if (currentRoute() !== "snowflake" || state.question !== questionId) return;
    renderSnowflake();
    if (activeId && document.getElementById(activeId)) {
      document.getElementById(activeId).focus({ preventScroll: true });
    }
  });
  if (currentRoute() === "snowflake" && state.question === questionId) renderSnowflake();
}

function renderSnowflake() {
  const question = findQuestion(state.question) || WAREHOUSE_QUESTIONS[0];
  const answer = snapshotAnswer(question.id);
  const live = state.liveRows[question.id];
  const rows = live ? liveAnswer(question.id, live) : answer.rows;
  const sourceBadge = live
    ? `<span class="source-badge live">Live warehouse result · ${question.view}</span>`
    : state.liveStatus[question.id] === "checking"
      ? `<span class="source-badge checking">Checking the warehouse · ${question.view}</span>`
      : `<span class="source-badge">Snapshot result · same logic as ${question.view}</span>`;

  const tabs = WAREHOUSE_QUESTIONS.map((q) => `
    <button class="question-tab" type="button" role="tab" id="qtab-${q.id}"
      aria-selected="${q.id === question.id}" aria-controls="question-panel"
      tabindex="${q.id === question.id ? "0" : "-1"}" data-question="${q.id}">${q.tab}</button>`).join("");

  els.snowflake.innerHTML = `
    <div class="pipeline" aria-label="How the archive reaches the warehouse">
      <div class="pipeline-step reveal"><span class="step-no">1</span><p><strong>Load the file.</strong> COPY INTO, then INSERT SELECT into ARCHIVE_EVENTS.</p></div>
      <div class="pipeline-step reveal"><span class="step-no">2</span><p><strong>One row per entry.</strong> Technologies in an ARRAY column.</p></div>
      <div class="pipeline-step reveal"><span class="step-no">3</span><p><strong>Query the views.</strong> The reader role sees eight views, nothing else.</p></div>
    </div>
    <p class="panel-note warehouse-proof">Loaded and verified 31 December 2026: 31 rows, and the reader role was refused the base tables. The sealed clone keeps the first load at 16 evidence links; the live table was resynced to 25 of 31, so that drift stays visible.</p>

    <div class="question-tabs" role="tablist" aria-label="Warehouse questions">${tabs}</div>

    <article class="panel query-card reveal" id="question-panel" role="tabpanel" aria-labelledby="qtab-${question.id}">
      <div class="query-head">
        <span class="query-tag">${question.view}</span>
        ${sourceBadge}
      </div>
      <h3>${escapeHtml(question.question)}</h3>
      <p class="panel-note">${escapeHtml(question.note)}</p>
      <pre class="sql-block" tabindex="0" aria-label="SQL for ${question.view}"><code>${highlightSql(question.sql)}</code></pre>
      <div class="query-actions">
        <button class="button button-primary" type="button" id="run-question">Run this question</button>
        <button class="button button-quiet" type="button" id="copy-sql">Copy SQL</button>
        <p class="form-status" id="query-status" role="status" aria-live="polite"></p>
      </div>
      <div id="question-result">
        <p class="result-insight">${escapeHtml(answer.insight)}</p>
        ${resultTable(question.columns, rows)}
      </div>
    </article>

    <details class="panel capsule-sql reveal">
      <summary>Sealing 2026: the zero-copy clone and the 2027 capsule table</summary>
      <p class="panel-note">The clone holds 2026 as first sealed, 16 evidence links, at no extra storage until it diverges. Beside it, the empty 2027 capsule table uses the same lesson themes, so next year the same questions compare intention against outcome.</p>
      <pre class="sql-block" tabindex="0" aria-label="SQL for the capsule clone and the 2027 intentions table"><code>${highlightSql(SQL_CAPSULE)}</code></pre>
    </details>`;

  armReveals(els.snowflake);
  for (const tab of els.snowflake.querySelectorAll(".question-tab")) {
    tab.addEventListener("click", () => selectQuestion(tab.dataset.question, { focus: false }));
    tab.addEventListener("keydown", (e) => {
      const ids = WAREHOUSE_QUESTIONS.map((q) => q.id);
      const i = ids.indexOf(tab.dataset.question);
      let next = null;
      if (e.key === "ArrowRight") next = ids[(i + 1) % ids.length];
      if (e.key === "ArrowLeft") next = ids[(i - 1 + ids.length) % ids.length];
      if (e.key === "Home") next = ids[0];
      if (e.key === "End") next = ids[ids.length - 1];
      if (next) {
        e.preventDefault();
        selectQuestion(next, { focus: true });
      }
    });
  }

  $("#copy-sql").addEventListener("click", async () => {
    const status = $("#query-status");
    try {
      await navigator.clipboard.writeText(question.sql);
      status.textContent = "SQL copied.";
      status.className = "form-status success";
    } catch {
      status.textContent = "This browser blocked the copy. Select the SQL above and copy it manually.";
      status.className = "form-status error";
    }
  });

  $("#run-question").addEventListener("click", () => runQuestion(question));
}

function selectQuestion(id, { focus }) {
  state.question = id;
  renderSnowflake();
  if (focus) $(`#qtab-${id}`)?.focus();
  ensureLiveQuestion(id);
}

// Running a question shows a brief working state, asks the backend for live
// rows, and lands on whichever source actually answered, labelled honestly.
async function runQuestion(question) {
  const status = $("#query-status");
  const result = $("#question-result");
  const button = $("#run-question");
  button.disabled = true;
  status.textContent = `Running ${question.view}…`;
  status.className = "form-status";
  result.setAttribute("aria-busy", "true");
  result.classList.add("result-running");
  const started = performance.now();
  const live = await fetchLiveRows(question.id, { force: true });
  const wait = REDUCED_MOTION.matches ? 0 : Math.max(0, 420 - (performance.now() - started));
  setTimeout(() => {
    renderSnowflake();
    const nextStatus = $("#query-status");
    if (nextStatus) {
      nextStatus.textContent = live
        ? `Live result from ${question.view}.`
        : `Snapshot result. The warehouse did not answer this time.`;
      nextStatus.className = "form-status success";
    }
  }, wait);
}

/* ---------------- Capsule view ---------------- */

function todayISO() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function readCapsule() {
  try {
    const raw = window.localStorage.getItem(CAPSULE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.intention !== "string" || typeof parsed.openDate !== "string") return null;
    return parsed;
  } catch {
    return null;
  }
}

function renderSavedCapsule(revealed = false) {
  const wrap = $("#capsule-saved");
  const capsule = readCapsule();
  if (!capsule) {
    wrap.innerHTML = `
      <div class="capsule-empty">
        <p>No capsule sealed yet.</p>
      </div>`;
    return;
  }
  const days = daysUntil(capsule.openDate, todayISO());
  const countdown =
    days === null ? "" :
    days > 1 ? `${days} days until it opens` :
    days === 1 ? "Opens tomorrow" :
    days === 0 ? "Today is the opening day" :
    "The opening date has passed. Read it and check what happened.";
  const themeLabel = capsule.theme
    ? (LESSON_THEMES.find((t) => t.id === capsule.theme)?.label ||
       capsule.theme.charAt(0).toUpperCase() + capsule.theme.slice(1))
    : "";
  wrap.innerHTML = `
    <div class="capsule-card">
      <p class="kicker">Sealed capsule</p>
      ${revealed
        ? `<blockquote>${escapeHtml(capsule.intention)}</blockquote>`
        : `<p class="capsule-sealed-text" aria-label="Intention hidden until you reveal it on this device">●●●●●●●●●●●●</p>`}
      <div class="capsule-meta">
        ${capsule.name ? `<span>For <strong>${escapeHtml(capsule.name)}</strong></span>` : ""}
        ${themeLabel ? `<span>Theme <strong>${escapeHtml(themeLabel)}</strong></span>` : ""}
        <span>Opens <strong>${dateLabel(capsule.openDate)}</strong></span>
        ${countdown ? `<span>${countdown}</span>` : ""}
      </div>
      <p class="capsule-seal-note">Hidden on this screen only. This is a local display seal, not server encryption, and the text stays in this browser.</p>
      <div class="capsule-actions">
        <button class="button button-quiet" type="button" id="capsule-reveal" aria-expanded="${revealed}">${revealed ? "Hide it again" : "Reveal on this device"}</button>
        <button class="button button-quiet" type="button" id="capsule-delete">Delete this capsule</button>
      </div>
    </div>`;
  $("#capsule-reveal").addEventListener("click", () => renderSavedCapsule(!revealed));
  $("#capsule-delete").addEventListener("click", () => {
    try {
      window.localStorage.removeItem(CAPSULE_KEY);
    } catch { /* storage unavailable; the card re-renders either way */ }
    renderSavedCapsule();
    const status = $("#capsule-status");
    status.textContent = "Capsule deleted from this browser.";
    status.className = "form-status";
  });
}

function wireCapsule() {
  const form = $("#capsule-form");
  const nameInput = $("#capsule-name");
  const intentionInput = $("#capsule-intention");
  const dateInput = $("#capsule-open-date");
  const themeInput = $("#capsule-theme");
  const count = $("#capsule-count");
  const status = $("#capsule-status");

  intentionInput.addEventListener("input", () => {
    count.textContent = String(intentionInput.value.length);
  });

  const fields = [
    { input: nameInput, error: $("#capsule-name-error"), key: "name" },
    { input: intentionInput, error: $("#capsule-intention-error"), key: "intention" },
    { input: themeInput, error: $("#capsule-theme-error"), key: "theme" },
    { input: dateInput, error: $("#capsule-open-date-error"), key: "openDate" },
  ];
  for (const field of fields) {
    field.input.setAttribute("aria-describedby", field.error.id);
    field.input.addEventListener("input", () => {
      field.error.hidden = true;
      field.input.removeAttribute("aria-invalid");
    });
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const result = validateCapsule(
      { name: nameInput.value, intention: intentionInput.value, openDate: dateInput.value, theme: themeInput.value },
      todayISO(),
    );
    let firstInvalid = null;
    for (const field of fields) {
      const message = result.errors[field.key];
      if (message) {
        field.error.textContent = message;
        field.error.hidden = false;
        field.input.setAttribute("aria-invalid", "true");
        firstInvalid = firstInvalid || field.input;
      } else {
        field.error.hidden = true;
        field.input.removeAttribute("aria-invalid");
      }
    }
    if (!result.ok) {
      status.textContent = "Not sealed yet. Fix the highlighted fields, then seal the capsule again.";
      status.className = "form-status error";
      firstInvalid?.focus();
      return;
    }
    try {
      window.localStorage.setItem(
        CAPSULE_KEY,
        JSON.stringify({ ...result.value, sealedAt: todayISO() }),
      );
    } catch {
      status.textContent = "This browser blocked local storage, so the capsule cannot be saved here. Allow site storage, then try again.";
      status.className = "form-status error";
      return;
    }
    renderSavedCapsule();
    status.textContent = `Sealed. Opens ${dateLabel(result.value.openDate)}.`;
    status.className = "form-status success";
    form.reset();
    count.textContent = "0";
  });

  renderSavedCapsule();
}

/* ---------------- About export ---------------- */

function download(filename, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function wireExport() {
  const status = $("#export-status");
  $("#export-markdown").addEventListener("click", () => {
    if (!state.loaded) {
      status.textContent = "Entries are still loading. Wait for the archive, then download again.";
      status.className = "form-status error";
      return;
    }
    download("a-year-built-from-a-phone.md", toMarkdown(state.meta, state.events), "text/markdown;charset=utf-8");
    status.textContent = "Markdown downloaded.";
    status.className = "form-status success";
  });
  $("#export-json").addEventListener("click", () => {
    if (!state.loaded) {
      status.textContent = "Entries are still loading. Wait for the archive, then download again.";
      status.className = "form-status error";
      return;
    }
    download("a-year-built-from-a-phone.json", toJSONExport(state.meta, state.events), "application/json;charset=utf-8");
    status.textContent = "JSON downloaded.";
    status.className = "form-status success";
  });
}

/* ---------------- Boot ---------------- */

async function init() {
  renderSkeleton();
  try {
    const loaded = await loadArchive();
    state.meta = loaded.meta;
    state.events = loaded.events;
    state.source = loaded.source;
    state.loaded = true;
    renderHero();
    fillFilterOptions();
    if (state.events.length === 0) renderEmptyArchive();
    else renderLedger();
    renderPatterns();
    renderSnowflake();
    if (currentRoute() === "snowflake") ensureLiveQuestion(state.question);
    els.status.textContent = `Archive loaded: ${state.events.length} entries.`;
  } catch (error) {
    renderLoadError(error instanceof Error ? error.message : "The snapshot file could not be read.");
    els.patterns.innerHTML = `<div class="state-panel"><h3>Patterns need the entries</h3><p>The archive did not load. Go back to the Archive view and load it again, then return here.</p></div>`;
    els.snowflake.innerHTML = `<div class="state-panel"><h3>Questions need the entries</h3><p>The archive did not load. Go back to the Archive view and load it again. The SQL also lives in the sql package in the repository.</p></div>`;
  }
}

applyRoute();
wireFilters();
wireCapsule();
wireExport();
init();

/* Hero particle field: one cream and cyan material morphing between
   a phone, the number 78, the day rail, and a crystal. Vanilla canvas,
   capped particles and DPR, paused off screen, static when reduced. */
function initParticleField() {
  const canvas = $("#crystal-canvas");
  if (!canvas || !canvas.getContext) return;
  const ctx = canvas.getContext("2d");
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const headline = $("#hero-headline");
  const dateEl = $("#hero-date");
  const chapterEl = $("#hero-chapter-count");
  const chapters = [
    { text: "The year started<br>in October.", shape: 1 },
    { text: "Losses stay<br>in the ledger.", shape: 2 },
    { text: "Proof, not<br>promises.", shape: 3 },
  ];
  let width = 0, height = 0, raf = 0, running = false, visible = true;
  let particles = [], targets = [], shapeIndex = 1, chapterIndex = 0;
  let morphStart = performance.now(), lastChapter = performance.now();
  let pointerX = 0, pointerY = 0, scrollShift = 0;
  const startDate = Date.UTC(2026, 9, 14), endDate = Date.UTC(2026, 11, 30);
  const months = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

  function sampleText(text) {
    const off = document.createElement("canvas");
    off.width = 420; off.height = 300;
    const octx = off.getContext("2d");
    octx.fillStyle = "#fff";
    octx.font = "800 230px -apple-system, BlinkMacSystemFont, sans-serif";
    octx.textAlign = "center"; octx.textBaseline = "middle";
    octx.fillText(text, 210, 158);
    const data = octx.getImageData(0, 0, 420, 300).data;
    const pts = [];
    for (let y = 0; y < 300; y += 5) for (let x = 0; x < 420; x += 5) {
      if (data[(y * 420 + x) * 4 + 3] > 120) pts.push([x / 420, y / 300]);
    }
    return pts;
  }
  function shapePoints(kind, count) {
    const pts = [];
    if (kind === 1) return sampleText("78");
    if (kind === 0) { // phone silhouette, cropped by the frame edge
      for (let i = 0; i < count; i++) {
        const t = i / count, side = i % 4;
        if (side === 0) pts.push([0.34 + t * 0.001, 0.06 + ((i * 37) % 100) / 100 * 0.88]);
        else if (side === 1) pts.push([0.86, 0.06 + ((i * 41) % 100) / 100 * 0.88]);
        else if (side === 2) pts.push([0.34 + ((i * 53) % 100) / 100 * 0.52, 0.06]);
        else pts.push([0.34 + ((i * 59) % 100) / 100 * 0.52, 0.94]);
      }
      return pts;
    }
    if (kind === 2) { // 78 day rail, lit days taller
      for (let i = 0; i < count; i++) {
        const day = i % 78, lit = (day * 29) % 10 < 3;
        pts.push([0.04 + day / 77 * 0.92, 0.72 - ((i * 31) % 100) / 100 * (lit ? 0.46 : 0.14)]);
      }
      return pts;
    }
    for (let i = 0; i < count; i++) { // crystal hexagon rings
      const ring = 0.16 + (i % 5) * 0.085, a = (i * 2.39996) % (Math.PI * 2);
      const hex = ring / Math.max(0.72, Math.cos(((a + Math.PI / 6) % (Math.PI / 3)) - Math.PI / 6));
      pts.push([0.58 + Math.cos(a) * hex * 0.82, 0.5 + Math.sin(a) * hex]);
    }
    return pts;
  }
  function setShape(kind) {
    shapeIndex = kind;
    const raw = shapePoints(kind, particles.length);
    targets = particles.map((_, i) => {
      const p = raw[Math.floor(i / particles.length * raw.length)] || [0.5, 0.5];
      return { x: p[0] * width, y: p[1] * height };
    });
    morphStart = performance.now();
  }
  function seed() {
    const count = Math.max(420, Math.min(950, Math.round(width * height / 520)));
    particles = Array.from({ length: count }, (_, i) => ({
      x: ((i * 137.5) % Math.max(width, 1)), y: ((i * 89.3) % Math.max(height, 1)),
      r: i % 11 === 0 ? 2.4 : 1.55, cyan: i % 4 === 0, phase: (i * 0.7) % 6.283,
    }));
    setShape(shapeIndex);
    for (const [i, p] of particles.entries()) { p.x = targets[i].x; p.y = targets[i].y; }
  }
  function resize() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    width = rect.width; height = rect.height;
    canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    seed(); draw(performance.now());
  }
  function draw(now) {
    ctx.clearRect(0, 0, width, height);
    const t = reduced ? 1 : Math.min(1, (now - morphStart) / 1500);
    const ease = 1 - Math.pow(1 - t, 3);
    for (const [i, p] of particles.entries()) {
      const target = targets[i];
      p.x += (target.x - p.x) * (reduced ? 1 : 0.045 + ease * 0.035);
      p.y += (target.y - p.y) * (reduced ? 1 : 0.045 + ease * 0.035);
      const drift = reduced ? 0 : Math.sin(now / 2600 + p.phase) * 2.2;
      const x = p.x + drift + pointerX * (p.cyan ? 7 : 3);
      const y = p.y + Math.cos(now / 3200 + p.phase) * (reduced ? 0 : 1.6) + pointerY * 4 - scrollShift;
      ctx.beginPath(); ctx.arc(x, y, p.r, 0, 6.283);
      ctx.fillStyle = p.cyan ? "rgba(91,205,245,0.92)" : "rgba(243,234,216,0.88)";
      ctx.fill();
    }
  }
  let chapterTimer = 0;
  function setChapter(next) {
    chapterIndex = next;
    const chapter = chapters[chapterIndex];
    if (headline) {
      // Clean fade only: the text swaps while fully transparent, so two
      // chapters are never visible together (ghosting on iPhone Safari).
      clearTimeout(chapterTimer);
      headline.classList.add("chapter-out");
      chapterTimer = setTimeout(() => {
        headline.innerHTML = chapter.text;
        headline.classList.remove("chapter-out");
      }, reduced ? 0 : 190);
    }
    if (chapterEl) chapterEl.textContent = `0${chapterIndex + 1} / 03`;
    setShape(chapter.shape);
    lastChapter = performance.now();
  }
  function loop(now) {
    if (!reduced && now - lastChapter > 4600) setChapter((chapterIndex + 1) % chapters.length);
    if (dateEl && !reduced) {
      const cycle = ((now - lastChapter) / 4600 + chapterIndex) / chapters.length;
      const date = new Date(startDate + Math.min(1, cycle) * (endDate - startDate));
      const label = `${date.getUTCDate()} ${months[date.getUTCMonth()]} 2026`;
      if (label !== dateEl.textContent) dateEl.textContent = label;
    }
    draw(now);
    if (running) raf = requestAnimationFrame(loop);
  }
  function start() { if (!running && visible && !document.hidden && !reduced) { running = true; raf = requestAnimationFrame(loop); } }
  function stop() { running = false; cancelAnimationFrame(raf); }
  resize();
  window.addEventListener("resize", resize);
  canvas.closest(".hero")?.addEventListener("pointermove", (event) => {
    const rect = canvas.getBoundingClientRect();
    pointerX = (event.clientX - rect.left) / rect.width - 0.5;
    pointerY = (event.clientY - rect.top) / rect.height - 0.5;
  });
  window.addEventListener("scroll", () => { scrollShift = Math.min(26, window.scrollY * 0.035); }, { passive: true });
  if (reduced) { if (dateEl) dateEl.textContent = "14 Oct to 30 Dec 2026"; return; }
  new IntersectionObserver((entries) => {
    visible = entries.some((entry) => entry.isIntersecting);
    if (visible) start(); else stop();
  }, { threshold: 0.04 }).observe(canvas);
  document.addEventListener("visibilitychange", () => { if (document.hidden) stop(); else start(); });
  start();
}
initParticleField();
