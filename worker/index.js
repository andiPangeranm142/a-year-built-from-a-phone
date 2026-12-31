// Cloudflare Worker for A Year Built From a Phone.
//
// GET /api/questions?q=<question id> is the read-only warehouse backend.
// Every other request serves the static site from the assets binding.
//
// Security shape:
// - The only API input is a question id from the allowlist in
//   lib/warehouse-queries.js. Caller supplied SQL never reaches Snowflake.
// - Authentication is key-pair JWT as ARCHIVE_BACKEND_READER, a service
//   user holding only the views-only ARCHIVE_READER role. The private key
//   is a platform secret (SNOWFLAKE_PRIVATE_KEY); account, user, and public
//   key fingerprint are plain vars in wrangler.toml. No credential ever
//   reaches the browser.
// - Live results are cached at the edge for five minutes. The archive
//   changes rarely, and the warehouse auto-suspends between questions.
//
// Honesty shape: when the secret is not configured, or Snowflake does not
// answer with a completed result set, this returns source "snapshot" and
// the site computes the same answer from the committed dataset, labelled
// as a snapshot result. A live result is only ever labelled live when rows
// actually came back from the warehouse.

import {
  buildSnowflakeRequest,
  findQuestion,
  normalizeSnowflakeRows,
} from "../lib/warehouse-queries.js";

function json(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": status === 200 ? "public, max-age=300" : "no-store",
    },
  });
}

async function handleQuestions(request, env, ctx) {
  const url = new URL(request.url);
  const questionId = url.searchParams.get("q") || "";
  if (!findQuestion(questionId)) {
    return json({ error: "Unknown question id." }, 400);
  }

  const cache = globalThis.caches?.default;
  const cacheKey = new Request(url.toString(), { method: "GET" });
  if (cache) {
    const cached = await cache.match(cacheKey);
    if (cached) return cached;
  }

  const snapshot = () => json({ question: questionId, source: "snapshot", rows: null });
  const snowflakeRequest = await buildSnowflakeRequest(env, questionId).catch(() => null);
  if (!snowflakeRequest) return snapshot();

  try {
    const response = await fetch(snowflakeRequest.url, snowflakeRequest.init);
    if (!response.ok) return snapshot();
    const rows = normalizeSnowflakeRows(await response.json());
    if (!rows) return snapshot();
    const live = json({ question: questionId, source: "snowflake", rows });
    if (cache && ctx?.waitUntil) ctx.waitUntil(cache.put(cacheKey, live.clone()));
    return live;
  } catch {
    return snapshot();
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/api/questions") {
      if (request.method !== "GET") return json({ error: "Method not allowed." }, 405);
      return handleQuestions(request, env, ctx);
    }
    return env.ASSETS.fetch(request);
  },
};
