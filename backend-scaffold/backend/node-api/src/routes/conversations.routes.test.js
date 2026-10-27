import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { signToken } from "../middleware/auth.js";

process.env.JWT_SECRET = "test-secret";
const { default: router, deps } = await import("./conversations.routes.js");

const ALICE = "11111111-1111-4111-8111-111111111111";
const BOB = "22222222-2222-4222-8222-222222222222";
const ALICE_CONV = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ALICE_EMPTY_CONV = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const MISSING_CONV = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const conversations = [
  { id: ALICE_CONV, user_id: ALICE },
  { id: ALICE_EMPTY_CONV, user_id: ALICE },
];
const messages = [
  { id: "m1", conversation_id: ALICE_CONV, role: "user", content: "private question", citations: [], created_at: 1 },
  { id: "m2", conversation_id: ALICE_CONV, role: "assistant", content: "private answer", citations: [], created_at: 2 },
];

// Fake DB that honours the ownership conditions the real SQL expresses.
deps.query = async (sql, params) => {
  if (/FROM conversations c\s+JOIN ai_responses r/.test(sql)) {
    const [id, userId] = params;
    const owned = conversations.some((c) => c.id === id && c.user_id === userId);
    const rows = owned ? messages.filter((m) => m.conversation_id === id) : [];
    return { rows, rowCount: rows.length };
  }
  if (/SELECT 1 FROM conversations WHERE id = \$1 AND user_id = \$2/.test(sql)) {
    const rows = conversations.filter((c) => c.id === params[0] && c.user_id === params[1]);
    return { rows, rowCount: rows.length };
  }
  throw new Error(`Unexpected query: ${sql}`);
};

let server;
let base;
before(async () => {
  const app = express();
  app.use(express.json());
  app.use("/conversations", router);
  app.use((err, _req, res, _next) => res.status(500).json({ error: "Something went wrong." }));
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((resolve) => server.close(resolve)));

const get = (id, userId) => fetch(`${base}/conversations/${id}/messages`, {
  headers: userId ? { Authorization: `Bearer ${signToken({ id: userId, role: "patient" })}` } : {},
});

test("owner can read messages from their own conversation", async () => {
  const res = await get(ALICE_CONV, ALICE);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body.messages.map((m) => m.id), ["m1", "m2"]);
});

test("owner can read an empty conversation they own", async () => {
  const res = await get(ALICE_EMPTY_CONV, ALICE);
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()).messages, []);
});

test("another user cannot read messages and gets no content", async () => {
  const res = await get(ALICE_CONV, BOB);
  assert.equal(res.status, 404);
  const text = JSON.stringify(await res.json());
  assert.doesNotMatch(text, /private/);
});

test("foreign, nonexistent, and malformed IDs are indistinguishable", async () => {
  const foreign = await get(ALICE_CONV, BOB);
  const missing = await get(MISSING_CONV, BOB);
  const malformed = await get("not-a-uuid", BOB);
  const bodies = await Promise.all([foreign, missing, malformed].map(async (r) => [r.status, await r.json()]));
  assert.deepEqual(bodies[0], bodies[1]);
  assert.deepEqual(bodies[0], bodies[2]);
});

test("unauthenticated requests are rejected", async () => {
  const res = await get(ALICE_CONV);
  assert.equal(res.status, 401);
});
