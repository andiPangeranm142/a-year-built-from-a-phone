// The warehouse question allowlist, shared by the site and the read-only
// backend in functions/api/questions.js.
//
// Every question the Snowflake page can ask is defined here exactly once:
// the SQL shown to the visitor, the view it reads, and the columns the
// result table renders. The backend accepts a question id and nothing else.
// Caller supplied SQL, table names, and sort columns never reach Snowflake,
// and the reader role behind the backend can select these views only.
//
// The warehouse was loaded and verified on 31 December 2026, but the site
// is not connected to it until the backend is deployed with its platform
// secret. Until then the site computes the same answers from the committed
// snapshot with the logic in archive-core.js and labels them as snapshot
// results. No live result is claimed before rows actually return from the
// warehouse.

import { signSnowflakeJwt } from "./snowflake-jwt.js";

export const WAREHOUSE_QUESTIONS = [
  {
    id: "rhythm",
    tab: "Rhythm",
    question: "What was the rhythm of the year, including quiet months?",
    view: "V_MONTHLY_RHYTHM",
    note: "A twelve month spine is left joined to the events, so a month with no entries shows up as zero instead of disappearing and flattering the rhythm.",
    sql: `SELECT event_month, total_events, won, lost,
       submitted, awaiting, abandoned, with_evidence
FROM YEAR_FROM_A_PHONE.ARCHIVE.V_MONTHLY_RHYTHM
ORDER BY event_month;`,
    columns: [
      { key: "month", label: "Month" },
      { key: "total", label: "Total", num: true },
      { key: "won", label: "Won", num: true },
      { key: "lost", label: "Lost", num: true },
      { key: "submitted", label: "Submitted", num: true },
      { key: "awaiting", label: "Awaiting", num: true },
      { key: "abandoned", label: "Abandoned", num: true },
    ],
  },
  {
    id: "pace",
    tab: "Pace",
    question: "How fast did entries actually ship, and where was the silence?",
    view: "V_SHIPPING_PACE",
    note: "Gaps between consecutive dated entries, measured with LAG. The longest silence and the densest seven days say more about this year than any monthly average.",
    sql: `SELECT dated_entries, span_days, entries_per_week,
       median_gap_days, longest_gap_days,
       longest_gap_from, longest_gap_to,
       busiest_7d_entries, busiest_7d_start
FROM YEAR_FROM_A_PHONE.ARCHIVE.V_SHIPPING_PACE;`,
    columns: [
      { key: "measure", label: "Measure" },
      { key: "value", label: "Value", num: true },
    ],
  },
  {
    id: "outcomes",
    tab: "Outcomes",
    question: "How did the year break down by result?",
    view: "V_STATUS_DISTRIBUTION",
    note: "Every entry keeps its honest status. Open entries are counted as open, never folded into losses to make the story cleaner.",
    sql: `SELECT status, event_count, pct_of_year
FROM YEAR_FROM_A_PHONE.ARCHIVE.V_STATUS_DISTRIBUTION
ORDER BY event_count DESC;`,
    columns: [
      { key: "status", label: "Result" },
      { key: "count", label: "Entries", num: true },
      { key: "share", label: "Share of year", num: true },
    ],
  },
  {
    id: "technology",
    tab: "Technology",
    question: "Which technologies carried the year, and how did each one fare?",
    view: "V_TECHNOLOGY_RESULTS",
    note: "LATERAL FLATTEN explodes the technologies array, so an entry counts once per technology it used. Win rate uses only decided entries, won plus lost, as the denominator.",
    sql: `SELECT technology, events, won, lost, win_rate_decided
FROM YEAR_FROM_A_PHONE.ARCHIVE.V_TECHNOLOGY_RESULTS
ORDER BY events DESC, technology
LIMIT 10;`,
    columns: [
      { key: "technology", label: "Technology" },
      { key: "total", label: "Entries", num: true },
      { key: "won", label: "Won", num: true },
      { key: "lost", label: "Lost", num: true },
      { key: "winRate", label: "Win rate (decided)", num: true },
    ],
  },
  {
    id: "lessons",
    tab: "Lessons",
    question: "What kinds of lessons did the year teach?",
    view: "V_LESSON_TAXONOMY",
    note: "A transparent keyword taxonomy over the lesson text, multi-label, with the keyword lists visible in the SQL. It is a reading aid, not machine learning.",
    sql: `SELECT events_with_lessons, adoption, proof, scope,
       polish, timing, other
FROM YEAR_FROM_A_PHONE.ARCHIVE.V_LESSON_TAXONOMY;`,
    columns: [
      { key: "theme", label: "Lesson theme" },
      { key: "count", label: "Lessons", num: true },
      { key: "share", label: "Share of lessons", num: true },
    ],
  },
  {
    id: "contests",
    tab: "Contests",
    question: "Where were repeat attempts made, and what is still open?",
    view: "V_CONTEST_RESULTS",
    note: "Every contest, one row each, so the entries column adds up to the whole year. Repeat attempts stay visible instead of being averaged away, and still open counts submitted plus awaiting.",
    sql: `SELECT contest, events, won, lost, still_open, abandoned
FROM YEAR_FROM_A_PHONE.ARCHIVE.V_CONTEST_RESULTS
ORDER BY events DESC, contest;`,
    columns: [
      { key: "contest", label: "Contest" },
      { key: "total", label: "Entries", num: true },
      { key: "won", label: "Won", num: true },
      { key: "lost", label: "Lost", num: true },
      { key: "stillOpen", label: "Still open", num: true },
      { key: "abandoned", label: "Abandoned", num: true },
    ],
  },
];

export function findQuestion(id) {
  return WAREHOUSE_QUESTIONS.find((q) => q.id === id) || null;
}

// Two credential modes, both supplied by the hosting platform and never
// committed. Preferred: key-pair JWT for the ARCHIVE_BACKEND_READER service
// user, where only the private key is a secret. Legacy: a programmatic
// access token or OAuth token. The warehouse, database, schema, and role
// names are fixed by the SQL package.
export const REQUIRED_ENV = ["SNOWFLAKE_ACCOUNT", "SNOWFLAKE_TOKEN"];
export const JWT_REQUIRED_ENV = [
  "SNOWFLAKE_ACCOUNT",
  "SNOWFLAKE_PRIVATE_KEY",
  "SNOWFLAKE_USER",
  "SNOWFLAKE_PUBLIC_KEY_FP",
];

function hasValue(env, name) {
  return typeof env?.[name] === "string" && env[name].trim() !== "";
}

export function missingEnv(env) {
  if (!env || typeof env !== "object") return [...REQUIRED_ENV];
  const jwtStarted = JWT_REQUIRED_ENV.slice(1).some((name) => hasValue(env, name));
  const required = jwtStarted ? JWT_REQUIRED_ENV : REQUIRED_ENV;
  return required.filter((name) => !hasValue(env, name));
}

// Builds the Snowflake SQL API request for one allowlisted question.
// Returns null when the question is unknown or the environment is incomplete,
// so the caller can fall back to the snapshot without guessing.
export async function buildSnowflakeRequest(env, questionId) {
  const question = findQuestion(questionId);
  if (!question || missingEnv(env).length > 0) return null;
  const account = env.SNOWFLAKE_ACCOUNT.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]*$/.test(account)) return null;

  const jwtMode = hasValue(env, "SNOWFLAKE_PRIVATE_KEY");
  let authorization;
  let tokenType;
  if (jwtMode) {
    authorization = await signSnowflakeJwt({
      account: env.SNOWFLAKE_ACCOUNT,
      user: env.SNOWFLAKE_USER,
      fingerprint: env.SNOWFLAKE_PUBLIC_KEY_FP,
      privateKeyPem: env.SNOWFLAKE_PRIVATE_KEY,
    });
    tokenType = "KEYPAIR_JWT";
  } else {
    authorization = env.SNOWFLAKE_TOKEN;
    tokenType = env.SNOWFLAKE_TOKEN_TYPE || "PROGRAMMATIC_ACCESS_TOKEN";
  }

  return {
    url: `https://${account}.snowflakecomputing.com/api/v2/statements`,
    init: {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "a-year-built-from-a-phone/1.0",
        Accept: "application/json",
        Authorization: `Bearer ${authorization}`,
        "X-Snowflake-Authorization-Token-Type": tokenType,
      },
      body: JSON.stringify({
        statement: question.sql,
        timeout: 15,
        warehouse: "ARCHIVE_WH",
        database: "YEAR_FROM_A_PHONE",
        schema: "ARCHIVE",
        role: "ARCHIVE_READER",
        parameters: { QUERY_TAG: "archive-backend" },
      }),
    },
  };
}

// Normalizes a Snowflake SQL API response into row objects keyed by
// lowercased column name, with numeric strings converted to numbers.
// Returns null for anything that is not a completed result set, so a
// running statement or an error payload can never render as data.
export function normalizeSnowflakeRows(payload) {
  const rowType = payload?.resultSetMetaData?.rowType;
  const data = payload?.data;
  if (!Array.isArray(rowType) || !Array.isArray(data)) return null;
  const names = rowType.map((col) => String(col?.name || "").toLowerCase());
  if (names.some((name) => name === "")) return null;
  return data.map((row) => {
    if (!Array.isArray(row)) return {};
    const out = {};
    names.forEach((name, i) => {
      const value = row[i];
      const type = String(rowType[i]?.type || "").toLowerCase();
      if (value === null || value === undefined) out[name] = null;
      // Snowflake SQL API returns DATE as days since epoch and timestamps
      // as seconds since epoch; the site speaks ISO strings.
      else if (type === "date" && /^-?\d+$/.test(String(value))) {
        out[name] = new Date(Number(value) * 86400000).toISOString().slice(0, 10);
      } else if (type.startsWith("timestamp") && /^-?\d+(\.\d+)?$/.test(String(value))) {
        out[name] = new Date(Number(value) * 1000).toISOString();
      } else if (typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value)) out[name] = Number(value);
      else out[name] = value;
    });
    return out;
  });
}
