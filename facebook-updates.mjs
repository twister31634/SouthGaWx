const page = 'https://www.facebook.com/Stormchasingemt';
const dateFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric',
  hour: 'numeric', minute: '2-digit', timeZoneName: 'short'
});

function safeLink(value, image = false) {
  try {
    const url = new URL(value);
    const host = url.hostname;
    if (url.protocol !== 'https:' || url.port || url.username || url.password) return null;
    return (image ? host.endsWith('.fbcdn.net') || host.endsWith('.fbsbx.com') :
      ['www.facebook.com', 'facebook.com', 'm.facebook.com'].includes(host)) ? url.href : null;
  } catch { return null; }
}
function fallback(status, list, message) {
  list.replaceChildren();
  status.replaceChildren(document.createTextNode(message + ' '));
  const link = document.createElement('a');
  link.href = page;
  link.textContent = 'Open the Facebook page ↗';
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  status.append(link);
}
function card(row) {
  const link = safeLink(row?.link);
  const picture = safeLink(row?.image, true);
  const text = typeof row?.text === 'string' ? row.text.slice(0,850) : '';
  const timestamp = Date.parse(row?.time);
  if (!link || !Number.isFinite(timestamp) || (!picture && !text)) return null;
  const post = document.createElement('article');
  post.className = 'fb-post';
  const time = document.createElement('time');
  time.dateTime = new Date(timestamp).toISOString();
  time.textContent = dateFormat.format(timestamp);
  post.append(time);
  if (text) {
    const body = document.createElement('p');
    body.textContent = text;
    post.append(body);
  }
  if (picture) {
    const img = document.createElement('img');
    img.alt = 'Image attached to the Facebook post';
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('error', () => img.remove(), { once: true });
    img.src = picture;
    post.append(img);
  }
  const more = document.createElement('a');
  more.href = link;
  more.target = '_blank';
  more.rel = 'noopener noreferrer';
  more.textContent = 'View post on Facebook ↗';
  post.append(more);
  return post;
}

const root = document.getElementById('facebook-updates');
if (root) {
  const status = root.querySelector('.fb-status');
  const list = root.querySelector('.fb-posts');
  const raw = root.dataset.endpoint;
  let endpoint;
  try {
    if (raw) {
      const url = new URL(raw, location.href);
      if ((url.protocol === 'https:' || url.origin === location.origin) &&
          !url.username && !url.password && !url.search && !url.hash) endpoint = url;
    }
  } catch {}
  let busy = false;
  async function loadPosts() {
    if (busy || !endpoint) return;
    busy = true;
    try {
      const resp = await fetch(endpoint, {
        cache: 'no-store', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(8000)
      });
      if (!resp.ok) throw new Error();
      const data = await resp.json();
      const age = Date.now() - Date.parse(data.updatedAt);
      if (!Number.isFinite(age) || age < -60_000 || age >= 60*60_000) throw new Error();
      if (data.state === 'empty') return fallback(status, list, 'No public posts are available here right now.');
      if (!['stale','fresh'].includes(data.state) || !Array.isArray(data.posts)) throw new Error();
      const cards = data.posts.slice(0,6).map(card).filter(Boolean);
      if (!cards.length) throw new Error();
      status.textContent = (data.state === 'stale' || age >= 15*60_000 ? 'Saved posts. Last sync: ' : 'Last synced: ') +
        dateFormat.format(new Date(data.updatedAt));
      list.replaceChildren(...cards);
    } catch {
      fallback(status, list, 'Facebook updates are temporarily unavailable here.');
    } finally {
      busy = false;
    }
  }
  if (endpoint) {
    void loadPosts();
    setInterval(() => { if (!document.hidden) void loadPosts(); }, 300_000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) void loadPosts(); });
  } else fallback(status, list, 'Updates are available directly on Facebook.');
}
