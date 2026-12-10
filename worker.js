import { onRequestPost, onRequestOptions } from "./functions/api/proxy.js";

const SUPABASE_ORIGIN = "https://ngsfugndmboqquyksnwr.supabase.co";
// Read-only resources the browser may fetch through the caching DB proxy.
// Writes never pass through here (the client sends them straight to Supabase),
// so a cached read can never shadow a mutation endpoint.
const DB_RESOURCES = new Set([
  "jobs",
  "job_skills",
  "skills",
  "companies",
  "company_parser_configs",
  "dictionary_terms",
  "dictionary_categories",
  "job_lifecycle_events"
]);
const DB_CACHE_CONTROL = "public, max-age=60, s-maxage=300, stale-while-revalidate=3600";
const DB_CACHE_STORAGE_CONTROL = "public, max-age=300, stale-while-revalidate=3600";

async function handleDbProxy(request, ctx) {
  if (request.method !== "GET") {
    return new Response("Method is not allowed", {
      status: 405,
      headers: { Allow: "GET" }
    });
  }
  const url = new URL(request.url);
  const restPath = url.pathname.slice("/api/db/".length);
  const resource = restPath.split("/")[0];
  if (!DB_RESOURCES.has(resource)) {
    return new Response("Resource is not allowed", { status: 403 });
  }

  // PostgREST responses differ by the Prefer header (e.g. count=exact changes
  // Content-Range), so the cache key must include it.
  const prefer = request.headers.get("prefer") || "";
  const cache = globalThis.caches?.default;
  let cacheKey = null;
  if (cache) {
    const keyUrl = new URL(url.toString());
    keyUrl.searchParams.set("__prefer", prefer);
    cacheKey = new Request(keyUrl.toString(), { method: "GET" });
    const cached = await cache.match(cacheKey);
    if (cached) {
      const hit = new Response(cached.body, cached);
      hit.headers.set("X-Jobdex-Cache", "HIT");
      return hit;
    }
  }

  // "__v" is a client-side cache-busting token (bumped after writes); it is
  // part of the cache key but must not reach PostgREST.
  const upstreamParams = new URLSearchParams(url.search);
  upstreamParams.delete("__v");
  const query = upstreamParams.toString();
  const upstreamUrl = `${SUPABASE_ORIGIN}/rest/v1/${restPath}${query ? `?${query}` : ""}`;

  const headers = new Headers();
  for (const name of ["apikey", "authorization", "prefer", "accept"]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  headers.set("content-type", "application/json");

  const upstream = await fetch(upstreamUrl, { method: "GET", headers });
  const responseHeaders = new Headers();
  for (const name of ["content-type", "content-range", "content-location"]) {
    const value = upstream.headers.get(name);
    if (value) responseHeaders.set(name, value);
  }
  responseHeaders.set("Cache-Control", DB_CACHE_CONTROL);
  responseHeaders.set("X-Jobdex-Cache", "MISS");
  const response = new Response(await upstream.arrayBuffer(), {
    status: upstream.status,
    headers: responseHeaders
  });

  // Only plain 200 responses are stored: the Cache API cannot hold the 206
  // partial responses PostgREST returns for counted page requests.
  if (cache && cacheKey && upstream.status === 200) {
    const stored = response.clone();
    stored.headers.set("Cache-Control", DB_CACHE_STORAGE_CONTROL);
    const put = cache.put(cacheKey, stored).catch(() => {});
    if (ctx?.waitUntil) ctx.waitUntil(put);
    else await put;
  }
  return response;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/api/proxy") {
      if (request.method === "POST") return onRequestPost({ request });
      if (request.method === "OPTIONS") return onRequestOptions();
      return new Response("Method is not allowed", {
        status: 405,
        headers: { Allow: "POST, OPTIONS" }
      });
    }
    if (url.pathname.startsWith("/api/db/")) {
      return handleDbProxy(request, ctx);
    }
    if (url.pathname.startsWith("/api/")) {
      return new Response("Not found", { status: 404 });
    }
    return env.ASSETS.fetch(request);
  }
};
