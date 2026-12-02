// node --test src/kick.test.js    (or: npm test)
//
// Kick as a second source. Nothing here touches the network: the list Kick
// publishes is replayed from clips of the shape it really sends.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { autoclipConfig, selectForAutoclip, toCut } from './autoclip.js';
import { clipBasename, sourceId, ytDlpArgs } from './clip.js';
import { USER_AGENT, asClips, fetchKickClips, finishKickMoment, isKickClipUrl, kickClipUrl } from './kick.js';
import { clusterClips, mergeChatCandidates, scoreMoments } from './moments.js';
import { creditFor, postPartsFor, siteOf } from './shortform.js';
import { Store } from './store.js';

const NOW = Date.parse('2026-12-02T20:00:00Z');
const ID = (n) => `clip_01M8SSBADKEF6Z27TGJW7X7CK${n}`;

/** One clip, as Kick's list sends it. */
const kick = (over = {}) => ({
  id: ID('F'),
  title: 'Gave himself 10 secs, messed up',
  privacy: 'public',
  view_count: 21_704,
  duration: 180,
  created_at: new Date(NOW - 5 * 3600_000).toISOString(),
  is_mature: false,
  category: { id: 12, name: 'Chess', slug: 'chess' },
  creator: { id: 9, username: 'somefan', slug: 'somefan' },
  channel: { id: 777, username: 'GMHikaru', slug: 'gmhikaru' },
  thumbnail_url: 'https://clips.kick.com/t.webp',
  ...over,
});

describe('reading Kick’s list', () => {
  const page = (clips, nextCursor = null) => ({ ok: true, status: 200, json: async () => ({ clips, nextCursor }) });

  test('it asks for the most-watched, names itself, and follows the cursor', async () => {
    const asked = [];
    const fetchImpl = async (url, options) => {
      asked.push({ url: String(url), agent: options.headers['user-agent'] });
      return asked.length === 1 ? page([kick({ id: ID('A') })], 'next') : page([kick({ id: ID('B') })]);
    };
    const clips = await fetchKickClips({ time: 'day', pages: 3, fetchImpl });
    assert.deepEqual(clips.map((c) => c.id), [ID('A'), ID('B')]);
    assert.match(asked[0].url, /^https:\/\/kick\.com\/api\/v2\/clips\?sort=view&time=day$/);
    assert.match(asked[1].url, /cursor=next/);
    // TERMS.md: it identifies itself by name, never as a browser.
    assert.ok(asked.every((a) => a.agent === USER_AGENT && /saturation-feed/.test(a.agent) && !/mozilla/i.test(a.agent)));
  });

  test('a page that repeats ends the walk, because the real list has been seen to', async () => {
    let calls = 0;
    const fetchImpl = async () => {
      calls += 1;
      return page([kick({ id: ID('A') })], 'again');
    };
    assert.equal((await fetchKickClips({ pages: 5, fetchImpl })).length, 1);
    assert.equal(calls, 2);
  });

  test('a refusal is an error the feed can report, not an empty list', async () => {
    await assert.rejects(fetchKickClips({ fetchImpl: async () => ({ ok: false, status: 403 }) }), /403/);
  });
});

describe('which Kick clips are used', () => {
  test('the tail of a most-watched list is not most-watched', () => {
    assert.equal(asClips([kick({ view_count: 1999 })], { minViews: 2000 }).length, 0);
    assert.equal(asClips([kick({ view_count: 2000 })], { minViews: 2000 }).length, 1);
  });

  test('gambling categories are left out', () => {
    for (const name of ['Slots & Casino', 'Poker', 'Sports Betting', 'Blackjack']) {
      assert.equal(asClips([kick({ category: { id: 1, name } })]).length, 0, name);
    }
    assert.equal(asClips([kick({ category: { id: 1, name: 'Just Chatting' } })]).length, 1);
  });

  test('a clip with no page to cut from and link to is dropped, not guessed at', () => {
    assert.equal(asClips([kick({ channel: { id: 1, username: 'x', slug: null } })]).length, 0);
    assert.equal(asClips([kick({ id: 'not-a-clip-id' })]).length, 0);
    assert.equal(asClips([kick({ channel: { id: 1, username: 'x', slug: '../../etc' } })]).length, 0);
  });

  test('it comes out in the shape a Twitch clip has, marked as Kick’s', () => {
    const [clip] = asClips([kick()]);
    assert.equal(clip.broadcaster_id, 'kick:777');
    assert.equal(clip.broadcaster_name, 'GMHikaru');
    assert.equal(clip.view_count, 21_704);
    assert.equal(clip.url, `https://kick.com/gmhikaru/clips/${ID('F')}`);
    // No position in a recording, and it does not pretend to one.
    assert.equal(clip.video_id, null);
    assert.equal(clip.vod_offset, null);
  });
});

/** Kick clips taken the whole way to scored, finished moments. */
function moments(raw, { chatSpikes = new Map(), followers = 500_000 } = {}) {
  const clips = asClips(raw);
  // What the feed adds after asking Kick how big each channel is.
  for (const clip of clips) clip.followers = followers;
  const byId = new Map(clips.map((c) => [c.id, c]));
  const scored = scoreMoments(clusterClips(clips, { gapSeconds: 30 }), { now: NOW, chatSpikes });
  for (const m of scored) finishKickMoment(m, byId, { post: 5 });
  return scored;
}

describe('a Kick moment', () => {
  test('is cut from the END of the clip, where the clipper pressed the button', () => {
    const [m] = moments([kick({ duration: 180 })]);
    // pre 25 / post 5 around 175 is seconds 150 to 180 of a 180-second clip.
    assert.equal(m.reactionOffsetSeconds, 175);
    assert.equal(toCut(m, NOW).offsetSeconds, 175);
    const [short] = moments([kick({ duration: 12 })]);
    assert.equal(short.reactionOffsetSeconds, 7); // 0 to 12: the whole clip
  });

  test('carries where its video is, and what to link and credit', () => {
    const [m] = moments([kick()]);
    assert.equal(m.platform, 'kick');
    assert.equal(m.game, 'Chess');
    assert.equal(m.cutUrl, `https://kick.com/gmhikaru/clips/${ID('F')}`);
    assert.equal(m.link, m.cutUrl);
    assert.equal(m.deepLink, m.cutUrl, 'not a twitch.tv/videos link built from a made-up id');
    assert.equal(m.vodId, `kick-${ID('F')}`);
  });

  test('several clips of one thing are one moment, cut from the most-watched', () => {
    const at = new Date(NOW - 3600_000).toISOString();
    const [m, ...rest] = moments([
      kick({ id: ID('A'), view_count: 3000, created_at: at, title: 'small one' }),
      kick({ id: ID('B'), view_count: 90_000, created_at: new Date(Date.parse(at) + 10_000).toISOString(), title: 'the big one' }),
    ]);
    assert.equal(rest.length, 0);
    assert.equal(m.saturation, 2);
    assert.equal(m.clipViews, 93_000);
    assert.equal(m.vodId, `kick-${ID('B')}`);
    assert.equal(m.title, 'the big one');
  });

  test('does not borrow the Twitch chat of a streamer with the same name', () => {
    // xQc is on both. His Twitch chat spiking says nothing about a Kick clip.
    const spikes = new Map([['xqc', { z: 9, reaction: 12 }]]);
    const [m] = moments([kick({ channel: { id: 5, username: 'xQc', slug: 'xqc' } })], { chatSpikes: spikes });
    assert.equal(m.reaction, 0);
    assert.equal(m.chat, null);
  });

  test('and a Twitch chat spike is not folded into it either', () => {
    const [m] = moments([kick({ channel: { id: 5, username: 'xQc', slug: 'xqc' }, created_at: new Date(NOW).toISOString() })]);
    const spike = { broadcaster: 'xqc', firstClipAt: new Date(NOW).toISOString(), chatCandidate: { chat: { z: 9 } } };
    const merged = mergeChatCandidates([m], [spike]);
    assert.equal(merged.length, 2, 'two different streams, two rows');
    assert.notEqual(m.source, 'both');
  });

  test('a Twitch moment passes through untouched', () => {
    const twitch = { broadcasterId: '44424631', vodId: '2941376205', clipIds: ['x'] };
    assert.deepEqual(finishKickMoment({ ...twitch }, new Map()), twitch);
  });
});

describe('the collector and a Kick moment', () => {
  const cfg = { ...autoclipConfig({}), games: ['*'], channels: [], perHour: 50, perChannelPerHour: 50, maxPerPoll: 50, pre: 25, post: 5 };

  test('hours old is not stale for a list of what was already watched', () => {
    const fiveHours = moments([kick()]);
    assert.equal(selectForAutoclip(fiveHours, { now: NOW, cfg }).picks.length, 1);
    // The same age on Twitch is long past the point of being first.
    const twitch = [{ ...fiveHours[0], id: 't', platform: undefined, vodId: '123', broadcasterId: '1', viewers: 50_000 }];
    assert.equal(selectForAutoclip(twitch, { now: NOW, cfg }).skipped.stale, 1);
  });

  test('but it does go stale in the end', () => {
    const old = moments([kick({ created_at: new Date(NOW - 40 * 3600_000).toISOString() })]);
    assert.equal(selectForAutoclip(old, { now: NOW, cfg }).skipped.stale, 1);
  });

  test('the same clip is cut once, however many polls it stays on the list', () => {
    const [m] = moments([kick()]);
    const { picks } = selectForAutoclip([m], { now: NOW, cfg, cuts: [{ ...toCut(m, NOW - 60_000), momentId: 'another-id' }] });
    assert.equal(picks.length, 0);
  });

  test('a channel list still decides: a Kick channel not on it is not cut', () => {
    const [m] = moments([kick()]);
    assert.equal(selectForAutoclip([m], { now: NOW, cfg: { ...cfg, channels: ['nickeh30'] } }).skipped['not-automated'], 1);
    assert.equal(selectForAutoclip([m], { now: NOW, cfg: { ...cfg, channels: ['gmhikaru'] } }).picks.length, 1);
  });

  test('only a channel with a big following is cut unasked', () => {
    const big = moments([kick()], { followers: 229_596 });
    const small = moments([kick()], { followers: 22_674 });
    const unknown = moments([kick()], { followers: null });
    assert.equal(selectForAutoclip(big, { now: NOW, cfg }).picks.length, 1);
    assert.equal(selectForAutoclip(small, { now: NOW, cfg }).skipped['not-popular'], 1);
    // Nine followers and twenty thousand views was a real row on Kick's list.
    assert.equal(selectForAutoclip(moments([kick()], { followers: 9 }), { now: NOW, cfg }).skipped['not-popular'], 1);
    assert.equal(selectForAutoclip(unknown, { now: NOW, cfg }).skipped['not-popular'], 1, 'a size nobody can vouch for is not popular');
  });

  test('a channel put on the list by name is cut whatever its size', () => {
    const small = moments([kick()], { followers: 12 });
    assert.equal(selectForAutoclip(small, { now: NOW, cfg: { ...cfg, channels: ['gmhikaru'] } }).picks.length, 1);
  });

  test('the floor can be moved, or taken away', () => {
    const small = moments([kick()], { followers: 22_674 });
    assert.equal(selectForAutoclip(small, { now: NOW, cfg: { ...cfg, minKickFollowers: 20_000 } }).picks.length, 1);
    assert.equal(selectForAutoclip(small, { now: NOW, cfg: { ...cfg, minKickFollowers: 0 } }).picks.length, 1);
  });

  test('its clip views are kept, so the uploader can rank it like any other', () => {
    const store = new Store(':memory:');
    const clips = asClips([kick()]);
    const [m] = moments([kick()]);
    store.recordPoll({ gameId: 'g', at: new Date(NOW), moments: [m], clipsById: new Map(clips.map((c) => [c.id, c])) });
    assert.deepEqual(store.crowdFor({ momentId: m.id, vodId: m.vodId, offsetSeconds: 175 }), { clips: 1, clippers: 1, views: 21_704 });
  });
});

describe('cutting from Kick', () => {
  test('the only other address a cut is made from is a Kick clip’s page, exactly', () => {
    assert.equal(isKickClipUrl(kickClipUrl('gmhikaru', ID('F'))), true);
    for (const url of [
      'https://kick.com/gmhikaru',
      'https://evil.example/gmhikaru/clips/' + ID('F'),
      'http://kick.com/gmhikaru/clips/' + ID('F'),
      `https://kick.com/gmhikaru/clips/${ID('F')}?x=1`,
      `https://kick.com/gmhikaru/clips/${ID('F')} --exec calc`,
    ]) {
      assert.equal(isKickClipUrl(url), false, url);
      assert.throws(() => ytDlpArgs({ vodId: `kick-${ID('F')}`, url, start: 0, end: 30, outTemplate: 'o' }), /not an address/);
    }
  });

  test('the downloader is pointed at the clip, and a Twitch cut is as it was', () => {
    const url = kickClipUrl('gmhikaru', ID('F'));
    assert.equal(ytDlpArgs({ vodId: `kick-${ID('F')}`, url, start: 150, end: 180, outTemplate: 'o' }).at(-1), url);
    assert.equal(ytDlpArgs({ vodId: 'v123', start: 0, end: 30, outTemplate: 'o' }).at(-1), 'https://www.twitch.tv/videos/123');
  });

  test('the file is named after the clip, and nothing else passes as an id', () => {
    assert.equal(sourceId(`kick-${ID('F')}`), `kick-${ID('F')}`);
    assert.equal(sourceId('v2941376205'), '2941376205');
    assert.throws(() => sourceId('kick-../../x'), /not a Twitch VOD id/);
    assert.match(clipBasename({ vodId: `kick-${ID('F')}`, offsetSeconds: 175, broadcaster: 'GMHikaru', now: NOW }), /^gmhikaru-kick-clip_[A-Za-z0-9]+-t000255-/);
  });
});

describe('the feed with Kick turned on', () => {
  test('Kick’s clips arrive as moments beside Twitch’s, and a failed read keeps the last list', async () => {
    const { config } = await import('./config.js');
    const { Feed } = await import('./feed.js');
    const was = config.kick;
    config.kick = true;
    const lines = [];
    const feed = new Feed({ log: (line) => lines.push(line), chat: null, store: null, findArchive: null });
    feed.twitch = {
      configured: true,
      resolveGame: async (name) => ({ id: '1', name }),
      liveStreams: async () => [],
      recentClips: async () => ({ clips: [], truncated: false }),
      clipsByIds: async () => [],
      archiveVideo: async () => null,
    };
    let fail = false;
    feed.fetchKick = async () => {
      if (fail) throw new Error("Kick's clip list answered 403");
      return [kick({ created_at: new Date(Date.now() - 3600_000).toISOString() })];
    };
    try {
      await feed.start();
      const found = feed.moments.find((m) => m.platform === 'kick');
      assert.ok(found, 'the Kick clip should be a moment in the feed');
      assert.equal(found.broadcaster, 'GMHikaru');
      assert.equal(found.game, 'Chess');
      assert.match(found.cutUrl, /^https:\/\/kick\.com\/gmhikaru\/clips\//);

      fail = true;
      assert.equal(await feed.pollKick(), 1, 'the last good list is kept');
      await feed.pollKick();
      assert.equal(lines.filter((l) => /could not read/.test(l)).length, 1, 'said once, not every poll');
    } finally {
      feed.stop?.();
      config.kick = was;
    }
  });
});

describe('credit and link name the right site', () => {
  const [m] = moments([kick()]);
  const parts = postPartsFor({ ...m }, { caption: 'x', start: 0 });

  test('on the video, in the post, and in the tags', () => {
    assert.equal(creditFor(m), '@GMHikaru on Kick');
    assert.equal(parts.credit, 'Credit: GMHikaru on Kick');
    assert.match(parts.platforms.youtube, /\nCredit: GMHikaru on Kick\nOriginal clip: https:\/\/kick\.com\/gmhikaru\/clips\//);
    assert.match(parts.platforms.youtube, /#kick/);
    assert.match(parts.platforms.tiktok, /\(credit: gmhikaru on kick\)/);
    for (const text of Object.values(parts.platforms)) assert.doesNotMatch(text, /twitch/i, text);
  });

  test('a short rebuilt at post time, with only its saved link to go on, is still Kick’s', () => {
    // The uploader rebuilds the copy from the sidecar; the platform is not in
    // it, but the link worked out when the short was cut is.
    const rebuilt = postPartsFor({ id: 'x', broadcaster: 'GMHikaru', game: 'Chess', source: 'clips', title: m.title }, { caption: 'x', link: parts.link });
    assert.equal(rebuilt.credit, 'Credit: GMHikaru on Kick');
    assert.equal(rebuilt.link, parts.link);
  });

  test('and a Twitch short still says Twitch', () => {
    const twitch = postPartsFor({ id: 't', broadcaster: 'lirik', game: 'Chess', vodId: '123' }, { caption: 'x', start: 60 });
    assert.equal(siteOf({ vodId: '123' }).key, 'twitch');
    assert.equal(twitch.credit, 'Credit: lirik on Twitch');
    assert.match(twitch.platforms.youtube, /Full stream: https:\/\/www\.twitch\.tv\/videos\/123/);
    assert.match(twitch.platforms.youtube, /#twitch/);
  });
});
