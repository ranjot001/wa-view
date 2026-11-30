// Copies every chat-media file referenced by a message from the old Supabase project to
// the new one, then points messages.media_url at the new project.
// Env: OLD_SUPABASE_URL, OLD_SERVICE_KEY, NEW_SUPABASE_URL, NEW_SERVICE_KEY
const { OLD_SUPABASE_URL: OLD_RAW, OLD_SERVICE_KEY: OK, NEW_SUPABASE_URL: NEW_RAW, NEW_SERVICE_KEY: NK } = process.env;
if (!OLD_RAW || !OK || !NEW_RAW || !NK) throw new Error("Missing env");
const strip = (u) => u.replace(/\/+$/, "");
const OLD = strip(OLD_RAW);
const NEW = strip(NEW_RAW);

// Retry transient network failures (dropped keep-alive connections, etc.).
const rawFetch = globalThis.fetch;
const fetch = async (url, init) => {
  for (let i = 0; ; i++) {
    try {
      return await rawFetch(url, init);
    } catch (e) {
      if (i >= 3) throw e;
      await new Promise((r) => setTimeout(r, 1000 * (i + 1)));
    }
  }
};

const BUCKET = "chat-media";
const auth = (key) => ({ apikey: key, Authorization: `Bearer ${key}` });
const PREFIX = `${OLD}/storage/v1/object/public/${BUCKET}/`;

async function rest(base, key, path, init = {}) {
  const res = await fetch(`${base}/rest/v1/${path}`, { ...init, headers: { ...auth(key), ...init.headers } });
  if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
}

const rows = await rest(NEW, NK, "messages?select=id,media_url&media_url=not.is.null");
let copied = 0;
for (const r of rows) {
  if (!r.media_url.startsWith(PREFIX)) continue; // already moved / not ours
  const objectPath = decodeURIComponent(r.media_url.slice(PREFIX.length));

  const src = await fetch(`${OLD}/storage/v1/object/${BUCKET}/${objectPath}`, { headers: auth(OK) });
  if (!src.ok) {
    console.warn(`   skip ${objectPath}: ${src.status}`);
    continue;
  }
  const body = Buffer.from(await src.arrayBuffer());
  const up = await fetch(`${NEW}/storage/v1/object/${BUCKET}/${objectPath}`, {
    method: "POST",
    headers: { ...auth(NK), "Content-Type": src.headers.get("content-type") ?? "application/octet-stream", "x-upsert": "true" },
    body,
  });
  if (!up.ok) throw new Error(`upload ${objectPath}: ${up.status} ${await up.text()}`);

  const newUrl = `${NEW}/storage/v1/object/public/${BUCKET}/${r.media_url.slice(PREFIX.length)}`;
  await rest(NEW, NK, `messages?id=eq.${r.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify({ media_url: newUrl }),
  });
  copied++;
}
console.log(`   ${copied} file(s) copied`);
