// Copies users, profiles, settings, conversations and messages from the old Supabase
// project to the new one over the HTTP APIs (no old DB password needed). Keeps every ID.
// Idempotent: run it again just before switching over to pick up the latest messages.
//
// Customers' passwords don't matter (they're rotated on every number login). Staff get a
// temporary password, written to $STAFF_PW_FILE, because password hashes can't be read
// over the API.
//
// Env: OLD_SUPABASE_URL OLD_SERVICE_KEY NEW_SUPABASE_URL NEW_SERVICE_KEY STAFF_PW_FILE
import { randomBytes } from "node:crypto";
import { writeFileSync, existsSync, readFileSync } from "node:fs";

const { OLD_SUPABASE_URL: OLD_RAW, OLD_SERVICE_KEY: OK, NEW_SUPABASE_URL: NEW_RAW, NEW_SERVICE_KEY: NK, STAFF_PW_FILE } = process.env;
if (!OLD_RAW || !OK || !NEW_RAW || !NK || !STAFF_PW_FILE) throw new Error("Missing env");
const strip = (u) => u.replace(/\/+$/, "");
const OLD = strip(OLD_RAW);
const NEW = strip(NEW_RAW);

const h = (key, extra = {}) => ({ apikey: key, Authorization: `Bearer ${key}`, ...extra });

async function call(base, key, path, init = {}) {
  const res = await fetch(`${base}${path}`, { ...init, headers: h(key, init.headers) });
  const text = await res.text();
  if (!res.ok) throw Object.assign(new Error(`${init.method ?? "GET"} ${path}: ${res.status} ${text}`), { status: res.status, text });
  return text ? JSON.parse(text) : null;
}

// Read a whole table from the old project, paging past the 1000-row API limit.
async function readAll(table, order) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const res = await fetch(`${OLD}/rest/v1/${table}?select=*&order=${order}`, {
      headers: h(OK, { Range: `${from}-${from + 999}`, "Range-Unit": "items" }),
    });
    if (!res.ok) throw new Error(`read ${table}: ${res.status} ${await res.text()}`);
    const rows = await res.json();
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}

async function upsert(table, rows, onConflict = "id") {
  for (let i = 0; i < rows.length; i += 500) {
    await call(NEW, NK, `/rest/v1/${table}?on_conflict=${onConflict}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify(rows.slice(i, i + 500)),
    });
  }
}

// ---- 1. Auth users (same IDs)
const profiles = await readAll("profiles", "created_at.asc");
const staffIds = new Set(profiles.filter((p) => p.is_admin).map((p) => p.id));

const oldUsers = [];
for (let page = 1; ; page++) {
  const { users } = await call(OLD, OK, `/auth/v1/admin/users?page=${page}&per_page=1000`);
  oldUsers.push(...users);
  if (users.length < 1000) break;
}
const existingIds = new Set();
for (let page = 1; ; page++) {
  const { users } = await call(NEW, NK, `/auth/v1/admin/users?page=${page}&per_page=1000`);
  users.forEach((u) => existingIds.add(u.id));
  if (users.length < 1000) break;
}

const staffPw = existsSync(STAFF_PW_FILE) ? JSON.parse(readFileSync(STAFF_PW_FILE, "utf8")) : {};
let created = 0;
for (const u of oldUsers) {
  if (existingIds.has(u.id)) continue;
  const isStaff = staffIds.has(u.id);
  const password = isStaff ? randomBytes(9).toString("base64url") : randomBytes(24).toString("base64url");
  const body = {
    id: u.id,
    email: u.email || undefined,
    email_confirm: !!u.email,
    phone: u.phone || undefined,
    phone_confirm: !!u.phone,
    password,
    user_metadata: u.user_metadata ?? {},
    app_metadata: u.app_metadata ?? {},
  };
  if (u.banned_until && Date.parse(u.banned_until) > Date.now()) body.ban_duration = "876000h";
  await call(NEW, NK, "/auth/v1/admin/users", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (isStaff) staffPw[u.email ?? u.id] = password;
  created++;
}
writeFileSync(STAFF_PW_FILE, JSON.stringify(staffPw, null, 2), { mode: 0o600 });
console.log(`   users: ${oldUsers.length} on old, ${created} created on new`);

// ---- 2. Profiles (the auth trigger made bare rows; fill them in). Staff get roles + email.
const emailById = new Map(oldUsers.map((u) => [u.id, u.email ?? null]));
await upsert(
  "profiles",
  profiles.map((p) => ({
    ...p,
    staff_role: p.staff_role ?? (p.is_admin ? "admin" : null),
    email: p.email ?? (p.is_admin ? emailById.get(p.id) ?? null : null),
  }))
);
console.log(`   profiles: ${profiles.length}`);

// ---- 3. Settings
const settings = await readAll("app_settings", "id.asc");
await upsert("app_settings", settings);

// ---- 4. Conversations, then messages (oldest first, so reply_to targets exist).
const conversations = await readAll("conversations", "created_at.asc");
await upsert("conversations", conversations);
const messages = await readAll("messages", "created_at.asc");
await upsert("messages", messages);
// Inserting messages re-stamps last_message_at via trigger; put the originals back.
await upsert("conversations", conversations);
console.log(`   conversations: ${conversations.length}, messages: ${messages.length}`);
