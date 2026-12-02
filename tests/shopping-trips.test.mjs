// Plain-Node integration test for the "someone else has been shopping"
// notification (worker/index.js's recordShoppingActivity / checkShoppingTrips).
//
// Two halves, because they prove different things:
//
// 1. Real Worker + real local D1 (wrangler dev): the opt-in preference on
//    /push/reminder-settings, and the shopping_trips row after real toggles,
//    "mark all bought" and a cron tick (driven through /__scheduled, so wrangler
//    dev runs with --test-scheduled). This validates the SQL against the real
//    schema and the HTTP wiring.
// 2. The same functions against a small fake D1 with a mocked `fetch`, to prove
//    *who is pushed and when*. A real Worker can't be observed delivering a
//    push here: the Web Push library refuses non-HTTPS endpoints, and workerd
//    won't trust a throwaway local HTTPS receiver. Same approach (and same
//    implementation-coupled stub) as tests/push-notifications.test.mjs.
//
// Run: node tests/shopping-trips.test.mjs
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { startWorker, seedAndLogin, runSql, querySql } from "./_helpers.mjs";
import {
  recordShoppingActivity, checkShoppingTrips, isTripActive, shoppingFinishedPayload, SHOPPING_TRIP,
} from "../worker/index.js";

const PORT = 8816;
const RUN_ID = Date.now().toString(36);
const PASS = "Test-password-123!";

async function main() {
  const worker = await startWorker({ port: PORT, extraArgs: ["--test-scheduled"] });
  try {
    await runWorkerTests(worker.base);
    console.log("\nAll shopping-trip worker tests passed.");
  } finally {
    await worker.teardown();
  }

  pureTests();
  await deliveryTests();
  console.log("All shopping-trip notification logic tests passed.");
}

// ---------- 1. real Worker + real D1 ----------

async function addItem(base, auth, name) {
  const res = await fetch(`${base}/list`, { method: "POST", headers: auth, body: JSON.stringify({ name, qty: 1, category: "Other" }) });
  assert.equal(res.status, 200, `adding ${name}`);
  return (await res.json()).id;
}

async function toggle(base, auth, id) {
  const res = await fetch(`${base}/list/${id}/toggle`, { method: "POST", headers: auth });
  assert.equal(res.status, 200, "toggle should succeed even though tracking a trip is a side effect");
}

async function subscriberKeys() {
  const kp = await webcrypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const raw = await webcrypto.subtle.exportKey("raw", kp.publicKey);
  return {
    p256dh: Buffer.from(raw).toString("base64url"),
    auth: Buffer.from(webcrypto.getRandomValues(new Uint8Array(16))).toString("base64url"),
  };
}

async function runWorkerTests(BASE) {
  const origin = BASE.replace(/\/api$/, "");
  const shopperA = `trip_a_${RUN_ID}`;
  const { auth: authA } = await seedAndLogin(BASE, shopperA, PASS);

  // A second member on the same list.
  const added = await fetch(`${BASE}/list-users`, {
    method: "POST", headers: authA, body: JSON.stringify({ email: `trip_b_${RUN_ID}@example.test`, name: "Bea" }),
  });
  assert.equal(added.status, 200);
  const { username: shopperB, password: passB } = await added.json();
  const loginB = await fetch(`${BASE}/login`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: shopperB, password: passB }),
  });
  const authB = { Authorization: `Bearer ${(await loginB.json()).token}`, "Content-Type": "application/json" };

  // ---- the opt-in is per device, off by default, and an older client can't clobber it ----
  const endpointB = `https://push.test/trip-b-${RUN_ID}`;
  const sub = await fetch(`${BASE}/push/subscribe`, {
    method: "POST", headers: authB, body: JSON.stringify({ endpoint: endpointB, keys: await subscriberKeys() }),
  });
  assert.equal(sub.status, 200);
  const settings = (extra) => fetch(`${BASE}/push/reminder-settings`, {
    method: "POST", headers: authB,
    body: JSON.stringify({
      endpoint: endpointB, meal_reminder_enabled: false, meal_reminder_time: "18:00",
      weekly_reminder_enabled: false, weekly_reminder_time: "18:00", weekly_reminder_day: 6, ...extra,
    }),
  });
  const readNotify = (endpoint) =>
    fetch(`${BASE}/push/reminder-settings?endpoint=${encodeURIComponent(endpoint)}`, { headers: authB }).then((r) => r.json()).then((j) => j.shopping_finish_notify);

  assert.equal(await readNotify(endpointB), false, "off by default for a subscribed device");
  assert.equal(await readNotify("https://push.test/not-subscribed"), false, "off for an unsubscribed device");
  assert.equal((await settings({ shopping_finish_notify: "yes" })).status, 200);
  assert.equal(await readNotify(endpointB), false, "a non-boolean value is ignored, not coerced to on");
  assert.equal((await settings({ shopping_finish_notify: true })).status, 200);
  assert.equal(await readNotify(endpointB), true);
  assert.equal((await settings({})).status, 200);
  assert.equal(await readNotify(endpointB), true, "omitting the field (an older client) keeps the stored choice");
  console.log("  - shopping notifications are an opt-in, per-device setting that defaults to off");

  const trip = async () => (await querySql("SELECT username, item_count, ended FROM shopping_trips"))[0];

  // ---- emptying the list ends a counted trip on the spot ----
  const first = [];
  for (let i = 1; i <= 3; i++) first.push(await addItem(BASE, authA, `Trip one ${i} ${RUN_ID}`));
  await toggle(BASE, authA, first[0]);
  assert.deepEqual(await trip(), { username: shopperA, item_count: 1, ended: 0 }, "the first purchase starts a trip");
  await toggle(BASE, authA, first[1]);
  await toggle(BASE, authA, first[2]);
  assert.deepEqual(await trip(), { username: shopperA, item_count: 3, ended: 1 }, "emptying the list ends the trip");
  console.log("  - purchases build a trip, and emptying the list ends it");

  // ---- a trip with items left, undo, and the cron ----
  const second = [];
  for (let i = 1; i <= 6; i++) second.push(await addItem(BASE, authA, `Trip two ${i} ${RUN_ID}`));
  for (const id of second.slice(0, 3)) await toggle(BASE, authA, id);
  assert.deepEqual(await trip(), { username: shopperA, item_count: 3, ended: 0 }, "a new trip starts after the previous one ended");
  await toggle(BASE, authA, second[2]); // undo
  assert.equal((await trip()).item_count, 2, "undoing a purchase takes it off the trip's count");

  const cron = async () => {
    const res = await fetch(`${origin}/__scheduled?cron=*%2F15+*+*+*+*`);
    assert.ok(res.ok, "scheduled event accepted");
    await new Promise((r) => setTimeout(r, 300)); // the handler's waitUntil work finishes just after the response
  };
  await cron();
  assert.equal((await trip()).ended, 0, "a trip that is still recent isn't ended by the cron");
  await runSql("UPDATE shopping_trips SET last_activity_at = 0;");
  await cron();
  assert.equal((await trip()).ended, 1, "the cron ends a trip once it has been quiet past the idle gap");
  console.log("  - undo adjusts the count, and the cron ends only idle trips");

  // ---- a purchase after an idle trip the cron hasn't reached starts a fresh trip ----
  await toggle(BASE, authA, second[3]);
  assert.deepEqual(await trip(), { username: shopperA, item_count: 1, ended: 0 }, "buying after the trip ended starts a new one");
  await runSql("UPDATE shopping_trips SET last_activity_at = 0;");
  await toggle(BASE, authA, second[4]);
  assert.deepEqual(await trip(), { username: shopperA, item_count: 1, ended: 0 }, "an idle trip is replaced, not extended, by the next purchase");
  console.log("  - the next purchase after an idle gap starts a new trip");

  // ---- "mark all bought" counts toward, and ends, a trip ----
  const swept = await fetch(`${BASE}/list/mark-all-bought`, { method: "POST", headers: authA });
  assert.equal(swept.status, 200);
  const t = await trip();
  assert.equal(t.ended, 1, "marking everything bought ends the trip");
  assert.ok(t.item_count >= SHOPPING_TRIP.minItems, "the sweep's items count toward the trip");
  console.log("  - \"mark all bought\" ends the trip");

  // ---- trips are tracked for whoever is shopping ----
  const third = [];
  for (let i = 1; i <= 3; i++) third.push(await addItem(BASE, authB, `Trip three ${i} ${RUN_ID}`));
  for (const id of third) await toggle(BASE, authB, id);
  assert.deepEqual(await trip(), { username: shopperB, item_count: 3, ended: 1 }, "the other member's trip is attributed to them");
  console.log("  - the trip is attributed to whoever is shopping");
}

// ---------- 2. pure helpers ----------

function pureTests() {
  const trip = { last_activity_at: 1_000_000, ended: 0 };
  assert.equal(isTripActive(null, 5), false, "no trip is not active");
  assert.equal(isTripActive(trip, 1_000_000 + SHOPPING_TRIP.idleMs - 1), true, "within the idle gap");
  assert.equal(isTripActive(trip, 1_000_000 + SHOPPING_TRIP.idleMs), false, "at the idle gap");
  assert.equal(isTripActive({ ...trip, ended: 1 }, 1_000_001), false, "an ended trip is never active");

  assert.equal(shoppingFinishedPayload("Anna", 12, 3).body, "Anna har handlet: 12 varer kjøpt, 3 igjen");
  assert.equal(shoppingFinishedPayload("Anna", 1, 0).body, "Anna har handlet: 1 vare kjøpt, ingenting igjen");
  assert.equal(shoppingFinishedPayload("Anna", 4, 0).url, "/app.html");
  console.log("  - isTripActive and the notification text");
}

// ---------- 3. delivery decisions (fake D1, mocked fetch, real VAPID crypto) ----------

async function genKeys() {
  const sub = await webcrypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const raw = await webcrypto.subtle.exportKey("raw", sub.publicKey);
  return {
    p256dh: Buffer.from(raw).toString("base64url"),
    auth: Buffer.from(webcrypto.getRandomValues(new Uint8Array(16))).toString("base64url"),
  };
}

// A stand-in for the few queries recordShoppingActivity / checkShoppingTrips /
// finishShoppingTrip issue; `unbought` is how many items are left on the list.
function makeFakeDB({ subs, unbought = 0, users = {} }) {
  const state = { trips: new Map(), subs, unbought, users };
  const copy = (row) => (row ? { ...row } : null);

  function prepare(sql) {
    let b = [];
    return {
      bind(...args) { b = args; return this; },
      async first() {
        if (sql.includes("FROM shopping_trips WHERE list_id")) return copy(state.trips.get(b[0]));
        if (sql.includes("COUNT(*) AS n FROM list_items")) return { n: state.unbought };
        if (sql.includes("SELECT name FROM users")) return state.users[b[0]] ? { name: state.users[b[0]] } : null;
        throw new Error(`fake DB: unhandled first(): ${sql}`);
      },
      async all() {
        if (sql.includes("FROM push_subscriptions WHERE list_id = ?1 AND shopping_finish_notify = 1")) {
          return { results: state.subs.filter((s) => s.list_id === b[0] && s.shopping_finish_notify === 1) };
        }
        if (sql.includes("FROM shopping_trips WHERE ended = 0 AND last_activity_at < ?1")) {
          return { results: [...state.trips.entries()].filter(([, t]) => !t.ended && t.last_activity_at < b[0]).map(([list_id, t]) => ({ list_id, ...t })) };
        }
        throw new Error(`fake DB: unhandled all(): ${sql}`);
      },
      async run() {
        if (sql.trim().startsWith("INSERT INTO shopping_trips")) {
          state.trips.set(b[0], { username: b[1], last_activity_at: b[2], item_count: b[3], ended: 0 });
          return { meta: { changes: 1 } };
        }
        const t = state.trips.get(b[0]);
        if (sql.includes("SET ended = 1")) {
          if (!t || t.ended) return { meta: { changes: 0 } };
          t.ended = 1;
          return { meta: { changes: 1 } };
        }
        if (sql.includes("MAX(item_count + ?2, 0)")) {
          if (t && !t.ended) t.item_count = Math.max(t.item_count + b[1], 0);
          return { meta: { changes: t && !t.ended ? 1 : 0 } };
        }
        if (sql.includes("item_count = item_count + ?2, last_activity_at = ?3")) {
          if (t && !t.ended) { t.item_count += b[1]; t.last_activity_at = b[2]; }
          return { meta: { changes: t && !t.ended ? 1 : 0 } };
        }
        if (sql.includes("DELETE FROM push_subscriptions")) return { meta: { changes: 0 } };
        throw new Error(`fake DB: unhandled run(): ${sql}`);
      },
    };
  }
  return { db: { prepare }, state };
}

async function deliveryTests() {
  const kp = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const VAPID_PRIVATE_KEY = JSON.stringify(await webcrypto.subtle.exportKey("jwk", kp.privateKey));

  const sub = async (name, list_id, shopping_finish_notify, username = name) =>
    ({ endpoint: `https://push.test/${name}`, ...(await genKeys()), list_id, username, shopping_finish_notify });
  const subs = [
    await sub("alice", 5, 1),        // the shopper, opted in: never hears about her own trip
    await sub("bob", 5, 1),          // opted in
    await sub("cara", 5, 0),         // same list, did not opt in
    await sub("dave", 9, 1),         // opted in, but another household
  ];
  const alice = { username: "alice", list_id: 5 };
  const T0 = 10_000_000_000;

  async function scenario(unbought, fn) {
    const { db, state } = makeFakeDB({ subs, unbought, users: { alice: "Anna" } });
    const env = { DB: db, VAPID_PRIVATE_KEY, FEEDBACK_EMAIL: "test@example.com" };
    const sent = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (endpoint) => { sent.push(endpoint); return new Response(null, { status: 201 }); };
    try {
      await fn(env, state, sent);
    } finally {
      globalThis.fetch = origFetch;
    }
  }
  const buy = (env, n, at, user = alice) => recordShoppingActivity(env, user, n, at);

  await scenario(0, async (env, state, sent) => {
    await buy(env, 1, T0);
    await buy(env, 1, T0 + 1000);
    assert.deepEqual(sent, [], "nothing mid-trip");
    await buy(env, 1, T0 + 2000);
    assert.deepEqual(sent, ["https://push.test/bob"], "emptying the list sends only the opted-in others on the same list");
    await buy(env, 1, T0 + 3000);
    assert.equal(sent.length, 1, "a purchase after the trip ended doesn't resend it");
  });
  console.log("  - emptying the list notifies only opted-in devices of the others on that list, once");

  await scenario(0, async (env, state, sent) => {
    await buy(env, 1, T0);
    await buy(env, 1, T0 + 1000);
    await checkShoppingTrips(env, T0 + SHOPPING_TRIP.idleMs * 2);
    assert.deepEqual(sent, [], "a trip under the item threshold never notifies, even when it ends");
  });
  console.log("  - a trip under the threshold sends nothing");

  await scenario(0, async (env, state, sent) => {
    await buy(env, 1, T0);
    await buy(env, 1, T0 + 1000);
    await buy(env, -1, T0 + 2000); // undo
    await buy(env, 1, T0 + 3000);
    assert.deepEqual(sent, [], "an undone purchase doesn't count toward the threshold");
    await buy(env, 1, T0 + 4000);
    assert.equal(sent.length, 1, "the third net purchase does");
  });
  console.log("  - an undone purchase doesn't count toward the threshold");

  await scenario(2, async (env, state, sent) => {
    await buy(env, 3, T0); // items left on the list
    assert.deepEqual(sent, [], "items left: no immediate push");
    await checkShoppingTrips(env, T0 + SHOPPING_TRIP.idleMs - 1);
    assert.deepEqual(sent, [], "not idle long enough yet");
    await checkShoppingTrips(env, T0 + SHOPPING_TRIP.idleMs + 1);
    assert.deepEqual(sent, ["https://push.test/bob"], "the cron sends the idle trip's summary");
    await checkShoppingTrips(env, T0 + SHOPPING_TRIP.idleMs * 3);
    assert.equal(sent.length, 1, "a later tick never resends it");
  });
  console.log("  - a trip that leaves items behind is summarised once, by the cron, after the idle gap");

  await scenario(2, async (env, state, sent) => {
    await buy(env, 3, T0);
    await buy(env, 1, T0 + SHOPPING_TRIP.idleMs + 1); // the cron never got to the old trip
    assert.deepEqual(sent, ["https://push.test/bob"], "the old counted trip is finished, not silently overwritten");
    assert.deepEqual(state.trips.get(5), { username: "alice", last_activity_at: T0 + SHOPPING_TRIP.idleMs + 1, item_count: 1, ended: 0 }, "and the new purchase starts a fresh trip");
  });
  console.log("  - an idle trip the cron hasn't reached yet isn't lost when someone buys again");

  await scenario(0, async (env, state, sent) => {
    await buy(env, 5, T0); // "mark all bought" is one +N purchase
    assert.deepEqual(sent, ["https://push.test/bob"], "the sweep ends the trip with one notification");
  });
  console.log("  - \"mark all bought\" ends the trip with one notification");

  await scenario(0, async (env, state, sent) => {
    const failing = { prepare() { throw new Error("db down"); } };
    await recordShoppingActivity({ ...env, DB: failing }, alice, 1, T0);
    await checkShoppingTrips({ ...env, DB: { prepare: () => ({ bind() { return this; }, all: async () => ({ results: [{ list_id: 5, username: "alice", item_count: 9 }] }), run: async () => { throw new Error("db down"); } }) } }, T0 + SHOPPING_TRIP.idleMs * 2);
  });
  console.log("  - a database failure never escapes the tracking code");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
