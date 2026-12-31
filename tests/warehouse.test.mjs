import { test } from "node:test";
import assert from "node:assert/strict";

import {
  WAREHOUSE_QUESTIONS,
  buildSnowflakeRequest,
  findQuestion,
  missingEnv,
  normalizeSnowflakeRows,
} from "../lib/warehouse-queries.js";

test("every allowlisted question reads one view and only selects", () => {
  assert.equal(WAREHOUSE_QUESTIONS.length, 6);
  const ids = new Set();
  for (const question of WAREHOUSE_QUESTIONS) {
    assert.ok(!ids.has(question.id), `duplicate question id ${question.id}`);
    ids.add(question.id);
    assert.match(question.sql, /^SELECT /);
    assert.ok(question.sql.includes(`YEAR_FROM_A_PHONE.ARCHIVE.${question.view}`));
    assert.ok(!/\b(INSERT|UPDATE|DELETE|DROP|CREATE|ALTER|MERGE|COPY)\b/.test(question.sql));
    assert.ok(question.columns.length >= 2);
  }
  assert.equal(findQuestion("rhythm").view, "V_MONTHLY_RHYTHM");
  assert.equal(findQuestion("drop-table"), null);
  assert.equal(findQuestion(""), null);
});

test("buildSnowflakeRequest refuses unknown questions and missing secrets", async () => {
  const env = { SNOWFLAKE_ACCOUNT: "xy12345-ap-southeast-1", SNOWFLAKE_TOKEN: "token" };
  assert.equal(await buildSnowflakeRequest(env, "not-a-question"), null);
  assert.equal(await buildSnowflakeRequest({}, "rhythm"), null);
  assert.equal(await buildSnowflakeRequest(null, "rhythm"), null);
  assert.deepEqual(missingEnv({}), ["SNOWFLAKE_ACCOUNT", "SNOWFLAKE_TOKEN"]);
  assert.deepEqual(missingEnv(env), []);
  // A hostile account value can never bend the request URL.
  assert.equal(
    await buildSnowflakeRequest({ SNOWFLAKE_ACCOUNT: "evil.example.com/x", SNOWFLAKE_TOKEN: "t" }, "rhythm"),
    null,
  );
  // A half configured JWT mode reports exactly what is missing.
  assert.deepEqual(missingEnv({ SNOWFLAKE_ACCOUNT: "acct", SNOWFLAKE_USER: "reader" }), [
    "SNOWFLAKE_PRIVATE_KEY",
    "SNOWFLAKE_PUBLIC_KEY_FP",
  ]);
});

test("buildSnowflakeRequest pins role, warehouse and the fixed statement", async () => {
  const request = await buildSnowflakeRequest(
    { SNOWFLAKE_ACCOUNT: "XY12345", SNOWFLAKE_TOKEN: "secret-token" },
    "pace",
  );
  assert.equal(request.url, "https://xy12345.snowflakecomputing.com/api/v2/statements");
  const body = JSON.parse(request.init.body);
  assert.equal(body.role, "ARCHIVE_READER");
  assert.equal(body.warehouse, "ARCHIVE_WH");
  assert.equal(body.database, "YEAR_FROM_A_PHONE");
  assert.equal(body.schema, "ARCHIVE");
  assert.equal(body.statement, findQuestion("pace").sql);
  assert.equal(request.init.headers.Authorization, "Bearer secret-token");
  assert.equal(
    request.init.headers["X-Snowflake-Authorization-Token-Type"],
    "PROGRAMMATIC_ACCESS_TOKEN",
  );
});

test("normalizeSnowflakeRows maps a completed result set to typed rows", () => {
  const rows = normalizeSnowflakeRows({
    resultSetMetaData: {
      rowType: [{ name: "STATUS" }, { name: "EVENT_COUNT" }, { name: "PCT_OF_YEAR" }],
    },
    data: [
      ["lost", "7", "22.6"],
      ["won", "1", null],
    ],
  });
  assert.deepEqual(rows, [
    { status: "lost", event_count: 7, pct_of_year: 22.6 },
    { status: "won", event_count: 1, pct_of_year: null },
  ]);
});

test("normalizeSnowflakeRows rejects running statements and error payloads", () => {
  assert.equal(normalizeSnowflakeRows(null), null);
  assert.equal(normalizeSnowflakeRows({ statementHandle: "abc" }), null);
  assert.equal(normalizeSnowflakeRows({ code: "390100", message: "nope" }), null);
  assert.equal(normalizeSnowflakeRows({ resultSetMetaData: { rowType: [{}] }, data: [] }), null);
});
