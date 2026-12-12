const KEY = 'facebook:v1';
const STALE = 15 * 60_000;
const MAX_AGE = 60 * 60_000;
const MAX_POSTS = 6;
const fields = 'id,from{id},message,created_time,permalink_url,full_picture,is_published,is_hidden,privacy,targeting';

export function allowedUrl(value, type) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    const host = url.hostname;
    if (type === 'post') {
      if (!['www.facebook.com','facebook.com','m.facebook.com'].includes(host)) return null;
      if (!/^\/(?:[\w.]+\/(?:posts|videos)\/[^/]+|(?:story|permalink|photo)\.php|reel\/\d+|share\/(?:p|v|r)\/[\w-]+)\/?$/i.test(url.pathname)) return null;
      for (const key of [...url.searchParams.keys()]) {
        if (!['story_fbid','fbid','id','v'].includes(key)) url.searchParams.delete(key);
      }
      url.hash = '';
    } else if (!host.endsWith('.fbcdn.net') && !host.endsWith('.fbsbx.com')) return null;
    return url.href;
  } catch { return null; }
}

export function selectPublicPosts(items, pageId, now = Date.now()) {
  const selected = [], seen = new Set();
  for (const row of items) {
    if (!row || row.from?.id !== pageId || typeof row.id !== 'string' || seen.has(row.id)) continue;
    if (!new RegExp('^' + pageId + '_[0-9]+$').test(row.id)) continue;
    if (row.is_published !== true || row.is_hidden !== false || row.privacy?.value !== 'EVERYONE') continue;
    if (row.targeting != null && (typeof row.targeting !== 'object' || Array.isArray(row.targeting) || Object.keys(row.targeting).length)) continue;
    if (row.privacy.allow || row.privacy.deny || row.privacy.friends || row.privacy.networks) continue;
    const link = allowedUrl(row.permalink_url, 'post');
    const image = allowedUrl(row.full_picture, 'image');
    const text = typeof row.message === 'string' ? row.message.trim().slice(0, 850) : '';
    const time = Date.parse(row.created_time);
    if (!link || !Number.isFinite(time) || time > now + 60_000 || (!text && !image)) continue;
    seen.add(row.id);
    selected.push({ text, time: new Date(time).toISOString(), link, image });
  }
  return selected.sort((a,b) => b.time.localeCompare(a.time)).slice(0, MAX_POSTS);
}

export async function refresh(env, fetcher = fetch, now = Date.now()) {
  const page = env.FB_PAGE_ID;
  const version = env.FB_GRAPH_VERSION;
  if (!/^\d+$/.test(page ?? '') || !/^v\d+\.\d+$/.test(version ?? '') ||
      !env.FB_PAGE_ACCESS_TOKEN || env.FB_PUBLIC_PAGE_VERIFIED !== 'yes') return 'not_configured';
  try {
    const url = new URL('https://graph.facebook.com/' + version + '/' + page + '/published_posts');
    url.searchParams.set('fields', fields);
    url.searchParams.set('limit', '20');
    const result = await fetcher(url, {
      headers: { Authorization: 'Bearer ' + env.FB_PAGE_ACCESS_TOKEN, Accept: 'application/json' },
      redirect: 'error', signal: AbortSignal.timeout(12000)
    });
    if (!result.ok) {
      // Do not keep broadcasting cached content when visibility/authorization may have changed.
      if ([400,401,403,404].includes(result.status)) await env.FEED.delete(KEY);
      return 'upstream_failed';
    }
    const data = await result.json();
    if (!Array.isArray(data?.data)) return 'invalid_response';
    const posts = selectPublicPosts(data.data, page, now);
    await env.FEED.put(KEY, JSON.stringify({ updatedAt: new Date(now).toISOString(), posts }), { expirationTtl: 3600 });
    return posts.length ? 'updated' : 'empty';
  } catch { return 'upstream_failed'; }
}

export async function serve(request, env, now = Date.now()) {
  const origin = request.headers.get('Origin');
  const allowedOrigins = (env.SITE_ORIGINS || '').split(',').map(x => x.trim());
  const headers = { 'Cache-Control': 'no-store', 'Vary': 'Origin', 'X-Content-Type-Options': 'nosniff' };
  if (origin && allowedOrigins.includes(origin)) headers['Access-Control-Allow-Origin'] = origin;
  const reply = (body,status=200) => Response.json(body, { status, headers });
  if (new URL(request.url).pathname !== '/facebook-updates') return reply({ state: 'unavailable' },404);
  if (request.method !== 'GET') return reply({ state: 'unavailable' },405);
  if (origin && !allowedOrigins.includes(origin)) return reply({ state: 'unavailable' },403);
  if (env.FB_PUBLIC_PAGE_VERIFIED !== 'yes' || !env.FB_PAGE_ACCESS_TOKEN) return reply({state:'unavailable'},503);
  try {
    const snapshot = await env.FEED.get(KEY, 'json');
    const age = now - Date.parse(snapshot?.updatedAt);
    if (!Number.isFinite(age) || age < -60_000 || age >= MAX_AGE || !Array.isArray(snapshot.posts)) {
      return reply({ state: 'unavailable' },503);
    }
    return reply({ ...snapshot, state: !snapshot.posts.length ? 'empty' : age >= STALE ? 'stale' : 'fresh' });
  } catch { return reply({ state: 'unavailable' },503); }
}

export default {
  fetch: serveWrapper,
  async scheduled(_controller, env) {
    const result = await refresh(env);
    // Report only a fixed status; never log a Graph response or credentials.
    console.log('Facebook snapshot:', result);
  }
};
function serveWrapper(request, env) { return serve(request, env); }
