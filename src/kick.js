// Kick, as a second place to find moments.
//
// Twitch is watched live: chat moves, a clip appears, and the tool tries to be
// early. Kick is read differently, because Kick publishes something Twitch
// does not — one public list of the most-watched clips on the whole site, in
// every category, with their view counts. So there is nothing to detect and
// nothing to guess: the audience has already chosen, and this reads the result.
// Recency is what that trades away, on purpose; a clip here is hours old.
//
// What comes back is turned into the shape a Twitch clip has, and from there it
// goes down the same road as everything else: clustered into moments, ranked on
// what viewers did, cut, checked by the meter, titled from what a viewer typed.
// Only two things differ, and both are carried on the moment:
//
//   * where the video comes from. A Twitch moment is cut out of a recording at
//     a position. A Kick moment IS a clip, so the cut is the end of that clip
//     — the end, because a clipper presses the button after the thing happens.
//   * who is credited and what is linked. TERMS.md promises a credit and a
//     link back to the source with every short; for these that is the
//     streamer "on Kick" and the clip's own page.
//
// This is Kick's website feed, not a documented API. It needs no sign-in and
// is read with plain requests at a few an hour. If Kick changes or closes it,
// this source goes quiet and says so; nothing here tries to get round that.

import { ADULT_CATEGORIES, clipVerdict } from './decency.js';

const FEED = 'https://kick.com/api/v2/clips';

// TERMS.md: the tool identifies itself by name when it asks a site for a
// page, and never passes automated access off as a person's. Kick answers
// this the same as it answers a browser.
export const USER_AGENT = 'saturation-feed/1.0 (+https://github.com/allenwilk007-source/gta-6-clipping)';

const SLUG = /^[a-z0-9_-]{1,60}$/i;
const CLIP_ID = /^clip_[A-Za-z0-9]{10,40}$/;

/** The public page of a Kick clip — what a short links back to, and what is cut from. */
export function kickClipUrl(slug, clipId) {
  if (!SLUG.test(String(slug || '')) || !CLIP_ID.test(String(clipId || ''))) return null;
  return `https://kick.com/${String(slug).toLowerCase()}/clips/${clipId}`;
}

/** True for the only kind of address a Kick cut is ever made from. */
export const isKickClipUrl = (url) => /^https:\/\/kick\.com\/[a-z0-9_-]{1,60}\/clips\/clip_[A-Za-z0-9]{10,40}$/.test(String(url || ''));

/**
 * The most-watched clips on Kick over a period, most-watched first.
 *
 * `time` is Kick's own word for the period: day, week, month or all.
 */
export async function fetchKickClips({ time = 'day', pages = 3, fetchImpl = fetch } = {}) {
  const clips = [];
  const seen = new Set();
  let cursor = null;
  for (let page = 0; page < Math.max(1, pages); page += 1) {
    const url = new URL(FEED);
    url.searchParams.set('sort', 'view');
    url.searchParams.set('time', time);
    if (cursor) url.searchParams.set('cursor', cursor);
    const res = await fetchImpl(url, { headers: { accept: 'application/json', 'user-agent': USER_AGENT } });
    if (!res.ok) throw new Error(`Kick's clip list answered ${res.status}`);
    const body = await res.json();
    const batch = Array.isArray(body?.clips) ? body.clips : [];
    // The list has been seen to repeat a page; a repeat ends the walk.
    const fresh = batch.filter((clip) => clip?.id && !seen.has(clip.id));
    for (const clip of fresh) seen.add(clip.id);
    clips.push(...fresh);
    cursor = body?.nextCursor || null;
    if (!cursor || !fresh.length) break;
  }
  return clips;
}

/**
 * How many people follow a Kick channel, or null if Kick will not say.
 *
 * The clip list carries views but nothing about the channel, and views alone
 * can mislead: the day this was written a channel with nine followers had two
 * clips of twenty thousand views each on the weekly list.
 */
export async function fetchKickFollowers(slug, { fetchImpl = fetch } = {}) {
  if (!SLUG.test(String(slug || ''))) return null;
  const res = await fetchImpl(`https://kick.com/api/v2/channels/${String(slug).toLowerCase()}`, {
    headers: { accept: 'application/json', 'user-agent': USER_AGENT },
  });
  if (!res.ok) return null;
  const body = await res.json();
  const count = Number(body?.followers_count ?? body?.followersCount);
  return Number.isFinite(count) ? count : null;
}

/**
 * Kick's clips in the shape of Twitch's, so one clustering and one ranking
 * serve both — with the ones this tool should not or cannot use set aside and
 * counted by reason, so the log can say what the filter did rather than only
 * how much was left:
 *
 *   * under `minViews` — the list is "most-watched", and its tail is not;
 *   * not fit to repost, on what Kick and the clipper wrote (decency.js);
 *   * no public page to cut from and link to.
 *
 * `video_id` and `vod_offset` are left empty on purpose: a Kick clip has no
 * position in a recording, and saying 0 would file every one of a channel's
 * clips at the same second of the same stream.
 */
export function sortKickClips(kickClips, { minViews = 2000, allowMature = false, skip = ADULT_CATEGORIES } = {}) {
  const usable = [];
  const dropped = {};
  const drop = (reason) => {
    dropped[reason] = (dropped[reason] || 0) + 1;
  };
  for (const clip of kickClips || []) {
    const slug = clip?.channel?.slug;
    const url = kickClipUrl(slug, clip?.id);
    const views = Number(clip?.view_count ?? clip?.views) || 0;
    const category = String(clip?.category?.name || '').trim();
    if (!url || clip?.privacy === 'private') {
      drop('no public page');
      continue;
    }
    if (views < minViews) {
      drop(`under ${minViews} views`);
      continue;
    }
    const verdict = clipVerdict(clip, { allowMature, skipCategories: skip });
    if (!verdict.ok) {
      // The category's own name is left out of the tally, or every category
      // would be its own line.
      drop(verdict.why.replace(/ "[^"]*"/, ''));
      continue;
    }
    usable.push({
      id: clip.id,
      platform: 'kick',
      // Prefixed, so a Kick channel and a Twitch one can never be clustered
      // together or mistaken for each other by an id that happens to match.
      broadcaster_id: `kick:${clip.channel?.id ?? slug}`,
      broadcaster_name: clip.channel?.username || slug,
      kick_slug: String(slug).toLowerCase(),
      creator_name: clip.creator?.username || null,
      created_at: clip.created_at || null,
      view_count: views,
      title: clip.title || '',
      duration: Number(clip.duration) > 0 ? Number(clip.duration) : 30,
      game_id: clip.category?.id != null ? `kick:${clip.category.id}` : null,
      game_name: category || null,
      url,
      thumbnail_url: clip.thumbnail_url || null,
      video_id: null,
      vod_offset: null,
    });
  }
  return { usable, dropped };
}

/** The usable clips alone. */
export const asClips = (kickClips, options = {}) => sortKickClips(kickClips, options).usable;

/**
 * Finish a clustered moment that came from Kick: say where its video is and
 * what it should be credited as. Returns the moment, changed in place; a
 * moment that is not from Kick is returned untouched.
 *
 * Several Kick clips of one thing become one moment; the cut is made from the
 * most-watched of them, since that is the one the views were given to.
 */
export function finishKickMoment(moment, clipsById, { post = 5 } = {}) {
  if (!String(moment?.broadcasterId || '').startsWith('kick:')) return moment;
  const own = (moment.clipIds || []).map((id) => clipsById.get(id)).filter(Boolean);
  const best = own.sort((a, b) => b.view_count - a.view_count)[0];
  if (!best) return moment;
  const length = best.duration;
  Object.assign(moment, {
    platform: 'kick',
    game: best.game_name || moment.game || null,
    // Not a recording id — there is none — but it has to be something, and
    // something that is the same every time, so a clip is cut once.
    vodId: `kick-${best.id}`,
    cutUrl: best.url,
    link: best.url,
    deepLink: best.url,
    // The window code cuts `pre` seconds before this point and `post` after.
    // Putting it `post` seconds before the end makes the cut end where the
    // clip does, which is where the clipper pressed the button.
    offsetSeconds: 0,
    reactionOffsetSeconds: Math.max(0, Math.round(length - post)),
    // The clip is the story: all of it, up to the length limit, which keeps
    // the end (story.js).
    storyStartSeconds: 0,
    storyEndSeconds: Math.round(length),
    followers: Number.isFinite(best.followers) ? best.followers : null,
    title: best.title || moment.title || '',
    thumbnail: best.thumbnail_url || moment.thumbnail || null,
    exampleClipUrl: best.url,
  });
  return moment;
}
