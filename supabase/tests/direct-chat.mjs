// Run with Node and @electric-sql/pglite 0.6.3 installed locally. Uses only an in-memory database.
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import assert from "node:assert/strict";
const db = new PGlite();
const dir = new URL("../migrations/", import.meta.url);
const read = (name) =>
  fs.readFileSync(
    new URL(
      fs.readdirSync(dir).find((n) => n.includes(name)),
      dir,
    ),
    "utf8",
  );
const helper = (file, name) => {
  const sql = read(file);
  const start = sql.indexOf("create function joyryde_private." + name + "(");
  assert(start >= 0);
  return sql.slice(start, sql.indexOf("$$;", start) + 3);
};
try {
  await db.exec(
    `create role anon; create role authenticated; create schema auth;create schema joyryde_private; create table auth.users(id uuid primary key);
create table public.rider_handles(user_id uuid,handle text);create table joyryde_private.rider_blocks(blocker uuid,blocked uuid);
create function auth.uid() returns uuid language sql as $$select current_setting('test.me')::uuid$$;
` + helper("room_social_recaps", "visible_rider"),
  );
  const ids = [1, 2, 3].map((i) => "00000000-0000-4000-b000-00000000000" + i);
  for (const [i, id] of ids.entries())
    await db.exec(
      "insert into auth.users values('" +
        id +
        "');insert into rider_handles values('" +
        id +
        "','r" +
        i +
        "')",
    );
  await db.exec(
    "create table if not exists joyryde_private.friendships(sender uuid,recipient uuid,accepted boolean);insert into joyryde_private.friendships(sender,recipient,accepted) values('" +
      ids[0] +
      "','" +
      ids[1] +
      "',true);" +
      helper("friend_activity", "activity_friend"),
  );
  await db.exec(
    "create table joyryde_private.route_push_tokens(token text,user_id uuid,registered_at timestamptz);create table joyryde_private.rider_reports(reporter uuid,reported uuid,reported_handle text,reason text,details text,created_at timestamptz default now());" +
      read("direct_friend_chat"),
  );
  await db.exec("set role authenticated");
  async function call(i, j, op, args = {}) {
    await db.exec("set role authenticated;set test.me='" + ids[i] + "'");
    return (
      await db.query("select public.friend_chat($1,$2) r", [
        op,
        JSON.stringify({ peer: ids[j], ...args }),
      ])
    ).rows[0].r;
  }
  const send = { key: "a", body: "Hello", photo: "/9j/data" };
  await assert.rejects(call(2, 0, "send", send));
  await assert.rejects(call(0, 0, "thread"));
  const m = await call(0, 1, "send", send);
  assert(m.own);
  assert.equal((await call(0, 1, "send", send)).id, m.id);
  assert.equal((await call(1, 0, "inbox"))[ids[0]].unread, 1);
  await call(1, 0, "read", { message: m.id });
  assert.equal((await call(1, 0, "inbox"))[ids[0]].unread, 0);
  assert.equal(await call(1, 0, "photo", { message: m.id }), send.photo);
  await call(1, 0, "react", { message: m.id, emoji: "🔥" });
  await call(1, 0, "report", { message: m.id });
  const reply = await call(1, 0, "send", {
    message: m.id,
    body: "Hey",
    key: "b",
  });
  assert.equal(reply.quote, "Hello");
  await call(1, 0, "typing");
  const t = await call(0, 1, "thread");
  assert.equal(t.rows[0].reactions[0].mine, false);
  assert.equal(t.typing.length, 1);
  assert.equal(
    (await call(0, 1, "thread", { before: reply.id })).rows.length,
    1,
  );
  await db.exec(
    "reset role;insert into joyryde_private.friendships(sender,recipient,accepted) values('" +
      ids[0] +
      "','" +
      ids[2] +
      "',true)",
  );
  for (const op of ["photo", "read", "report", "react", "send"])
    await assert.rejects(call(2, 0, op, { ...send, message: m.id }));
  await db.exec(
    "reset role;insert into joyryde_private.rider_blocks values('" +
      ids[0] +
      "','" +
      ids[1] +
      "')",
  );
  assert.deepEqual(await call(1, 0, "inbox"), {});
  await assert.rejects(call(0, 1, "thread"));
  await assert.rejects(call(1, 0, "send", send));
  await db.exec(
    "reset role;delete from joyryde_private.rider_blocks;update joyryde_private.friendships set accepted=false",
  );
  await assert.rejects(call(1, 0, "thread"));
  console.log(
    "PASS DM: friends, no self, retry, reply, read, inbox, typing, report, photo, reactions, paging, cross-thread access, blocking & removal",
  );
} finally {
  await db.close();
}
