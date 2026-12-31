// Read-only warehouse backend for A Year Built From a Phone.
//
// Cloudflare Pages Function: GET /api/questions?q=<question id>
//
// Security shape:
// - The only input is a question id from the allowlist in
//   lib/warehouse-queries.js. Caller supplied SQL never reaches Snowflake.
// - Credentials come from platform environment secrets. The preferred mode
//   is key-pair JWT for ARCHIVE_BACKEND_READER: SNOWFLAKE_PRIVATE_KEY is the
//   only secret, with SNOWFLAKE_ACCOUNT, SNOWFLAKE_USER, and
//   SNOWFLAKE_PUBLIC_KEY_FP as plain configuration. A legacy token mode
//   (SNOWFLAKE_TOKEN) remains supported. Nothing secret lives in this
//   repository, and no credential ever reaches the browser.
// - The Snowflake service user holds the ARCHIVE_READER role from
//   sql/05_reader_access.sql: SELECT on the analytical views, nothing else.
// - Results are cached at the edge for five minutes. The archive changes
//   rarely, and the warehouse auto-suspends between questions.
//
// Honesty shape: when the environment is not configured, or Snowflake does
// not answer with a completed result set, this returns source "snapshot"
// and the site computes the same answer from the committed dataset, labelled
// as a snapshot result. A live result is only ever labelled live when rows
// actually came back from the warehouse.

import {
  buildSnowflakeRequest,
  findQuestion,
  normalizeSnowflakeRows,
} from "../../lib/warehouse-queries.js";

function json(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": status === 200 ? "public, max-age=300" : "no-store",
    },
  });
}

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const questionId = url.searchParams.get("q") || "";
  const question = findQuestion(questionId);
  if (!question) {
    return json({ error: "Unknown question id." }, 400);
  }

  const snowflakeRequest = await buildSnowflakeRequest(env, questionId).catch(() => null);
  if (!snowflakeRequest) {
    return json({ question: questionId, source: "snapshot", rows: null });
  }

  try {
    const response = await fetch(snowflakeRequest.url, snowflakeRequest.init);
    if (!response.ok) {
      return json({ question: questionId, source: "snapshot", rows: null });
    }
    const payload = await response.json();
    const rows = normalizeSnowflakeRows(payload);
    if (!rows) {
      return json({ question: questionId, source: "snapshot", rows: null });
    }
    return json({ question: questionId, source: "snowflake", rows });
  } catch {
    return json({ question: questionId, source: "snapshot", rows: null });
  }
}
