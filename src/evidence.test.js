// node --test src/evidence.test.js    (or: npm test)
//
// What viewers did with a moment has to reach the two choices it should
// inform. It was collected on every poll and used by neither: the collector
// ranked on a score that divides by it, and the uploader ranked on the meter
// alone. These tests are about the reading arriving, and about it not
// claiming more than it knows.

import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';

import { STRONG_CROWD_POINTS, crowdPoints, postRank } from './evidence.js';
import { HORIZONS, Store } from './store.js';
import { candidates } from './uploader.js';

const dirs = [];
after(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

const T0 = Date.parse('2026-12-02T12:00:00Z');
const GAME = 'Grand Theft Auto VI';

describe('crowd points', () => {
  test('nothing clipped is nothing known, not a mark against', () => {
    assert.equal(crowdPoints(0), 0);
    assert.equal(crowdPoints(null), 0);
    assert.equal(crowdPoints(undefined), 0);
    assert.equal(crowdPoints(-5), 0);
    assert.equal(crowdPoints(NaN), 0);
  });

  test('more views is never worth less, all the way up', () => {
    let last = -1;
    for (const views of [0, 1, 2, 3, 9, 10, 49, 50, 500, 150_000]) {
      const points = crowdPoints(views);
      assert.ok(points > last || views === 0, `${views} views should score over fewer`);
      last = points;
    }
  });

  test('a clip tens of thousands watched is not tied with one fifty did', () => {
    // A ceiling at 60 points is reached at 54 views. Past it everything
    // scored alike, and the meter chose among the best-evidenced moments.
    assert.ok(postRank({ score: 60, views: 88_800 }) > postRank({ score: 77, views: 143 }));
  });

  test('it is the early views that are told apart, because that is where outcomes differ', () => {
    // 2 -> 20 views is the difference between a 3% and a 38% chance of
    // mattering. 2,000 -> 2,018 is no difference at all.
    assert.ok(crowdPoints(20) - crowdPoints(2) > 25);
    assert.ok(crowdPoints(2018) - crowdPoints(2000) < 1);
  });

  test('a strong crowd reading outweighs the whole usual spread of the meter', () => {
    // Nine in ten shorts score between 31 and 67 on the meter. A moment with
    // ten clip views has to be able to beat a nobody-clipped one across that.
    assert.ok(STRONG_CROWD_POINTS >= 67 - 31);
    assert.ok(postRank({ score: 31, views: 10 }) > postRank({ score: 66, views: 0 }));
  });

  test('with no crowd reading the rank is the meter, exactly as before', () => {
    assert.equal(postRank({ score: 71, views: 0 }), 71);
    assert.ok(postRank({ score: 80, views: 0 }) > postRank({ score: 70, views: 0 }));
  });
});

// --- the store ---------------------------------------------------------------

const clip = (id, who, views) => ({ id, creator_name: who, created_at: new Date(T0).toISOString(), view_count: views });

/** A store holding one chat-found moment and the clips viewers made of it later. */
function confirmedLater() {
  const store = new Store(':memory:');
  const clips = [clip('c1', 'ann', 30), clip('c2', 'bob', 12), clip('c3', 'ann', 3)];
  store.recordPoll({
    gameId: 'g',
    at: new Date(T0),
    clipsById: new Map(clips.map((c) => [c.id, c])),
    moments: [
      // Chat found it first: an id of its own, and no clips.
      { id: 'chat:nick:1', broadcaster: 'Nick', vodId: '900', offsetSeconds: 5000, source: 'chat', saturation: 0 },
      // Viewers clipped the same spot afterwards. Filed where the earliest
      // clip STARTS, which is behind where chat reacted.
      { id: '44:vod:4960', broadcaster: 'Nick', vodId: '900', offsetSeconds: 4960, source: 'clips', clipIds: ['c1', 'c2', 'c3'], saturation: 3 },
      // Twenty minutes on in the same recording: a different moment.
      { id: '44:vod:6200', broadcaster: 'Nick', vodId: '900', offsetSeconds: 6200, source: 'clips', clipIds: [], saturation: 1 },
    ],
  });
  return store;
}

describe('what the store knows about the crowd', () => {
  test('a chat find is credited with the clips viewers made of it afterwards', () => {
    const store = confirmedLater();
    // By id alone the chat moment has no clips, and would read as unconfirmed.
    assert.deepEqual(store.crowdFor({ momentId: 'chat:nick:1' }), { clips: 0, clippers: 0, views: 0 });
    assert.deepEqual(store.crowdFor({ momentId: 'chat:nick:1', vodId: '900', offsetSeconds: 5000 }), {
      clips: 3,
      clippers: 2, // ann clipped it twice and is one person
      views: 45,
    });
  });

  test('a moment with clips of its own is read on those, not on its neighbours', () => {
    const store = confirmedLater();
    // Asked about with a place that would also catch the chat moment's
    // window: the answer is still its own three clips, counted once.
    const crowd = store.crowdFor({ momentId: '44:vod:4960', vodId: 'v900', offsetSeconds: 4990 });
    assert.deepEqual(crowd, { clips: 3, clippers: 2, views: 45 });
  });

  test('clips elsewhere in the recording are somebody else’s moment', () => {
    const store = confirmedLater();
    assert.equal(store.crowdFor({ momentId: 'chat:nick:2', vodId: '900', offsetSeconds: 6900 }).views, 0);
    // A different recording at the same second is not the same place either.
    assert.equal(store.crowdFor({ momentId: 'x', vodId: '901', offsetSeconds: 5000 }).views, 0);
  });

  test('a short cut from a live recording has no place in a VOD, and says zero rather than guessing', () => {
    const store = confirmedLater();
    assert.deepEqual(store.crowdFor({ momentId: 'chat:nick:9', vodId: 'live-nick', offsetSeconds: 5000 }), {
      clips: 0,
      clippers: 0,
      views: 0,
    });
  });
});

describe('which moments get looked at again', () => {
  const horizon = HORIZONS.find((h) => h.name === '1h');

  function threeDays() {
    const store = new Store(':memory:');
    for (const [id, hoursAgo] of [['old', 72], ['mid', 30], ['new', 2]]) {
      store.recordPoll({ gameId: 'g', at: new Date(T0 - hoursAgo * 3600_000), moments: [{ id, broadcaster: 'x', saturation: 1 }] });
    }
    return store;
  }

  test('the newest that is old enough goes first, so a backlog cannot bury every day after the first', () => {
    const store = threeDays();
    assert.deepEqual(store.dueForOutcome(horizon, { now: T0, limit: 2 }), ['new', 'mid']);
  });

  test('a moment too young for the horizon still waits', () => {
    const store = threeDays();
    store.recordPoll({ gameId: 'g', at: new Date(T0 - 10 * 60_000), moments: [{ id: 'young', broadcaster: 'x', saturation: 1 }] });
    assert.ok(!store.dueForOutcome(horizon, { now: T0, limit: 10 }).includes('young'));
  });

  test('a moment that was cut is followed up before anything else, whatever its age', () => {
    const store = threeDays();
    store.recordAutoclip({ momentId: 'old', vodId: '1', offsetSeconds: 1, broadcaster: 'x', caption: 'c', at: new Date(T0 - 71 * 3600_000) });
    store.finishAutoclip('old', { status: 'done', path: 'ready/old.mp4', review: { score: 60, weak: false }, at: new Date(T0 - 71 * 3600_000) });
    assert.deepEqual(store.dueForOutcome(horizon, { now: T0, limit: 2 }), ['old', 'new']);
    // And once it has been read at this horizon it is not asked for again.
    store.recordOutcome({ momentId: 'old', horizon, clips: [], at: new Date(T0) });
    assert.deepEqual(store.dueForOutcome(horizon, { now: T0, limit: 2 }), ['new', 'mid']);
  });
});

// --- the uploader's choice ------------------------------------------------------

/** Finished shorts in a ready folder, each from a moment with some clip views. */
async function ready(shorts) {
  const dir = await mkdtemp(join(tmpdir(), 'evidence-'));
  dirs.push(dir);
  const store = new Store(':memory:');
  for (const [i, s] of shorts.entries()) {
    const id = `44:vod:${1000 * (i + 1)}`;
    const file = `${s.name}-900-t00${i}-x.mp4`;
    const clips = s.views ? [clip(`clip${i}`, 'ann', s.views)] : [];
    store.recordPoll({
      gameId: 'g',
      at: new Date(T0),
      clipsById: new Map(clips.map((c) => [c.id, c])),
      moments: [
        { id, broadcaster: 'Nick', vodId: '900', offsetSeconds: 1000 * (i + 1), source: s.views ? 'clips' : 'chat', clipIds: clips.map((c) => c.id), saturation: clips.length },
      ],
    });
    store.recordAutoclip({ momentId: id, vodId: '900', offsetSeconds: 1000 * (i + 1) + 30, broadcaster: 'Nick', caption: 'x', at: new Date(T0 + i) });
    store.finishAutoclip(id, { status: 'done', path: join(dir, file), review: { score: s.score, weak: Boolean(s.weak) }, at: new Date(T0 + i) });
    await writeFile(join(dir, file), 'VIDEO');
    await writeFile(join(dir, file.replace('.mp4', '.json')), JSON.stringify({ caption: 'x', game: GAME, broadcaster: 'Nick', link: 'https://twitch.tv/videos/900' }));
  }
  return { dir, store };
}

const names = (list) => list.map((c) => c.file.split('-')[0]);

describe('which short is posted', () => {
  test('the one viewers already watched goes before the one the meter liked more', async () => {
    const { dir, store } = await ready([
      { name: 'loud', score: 88, views: 0 },
      { name: 'watched', score: 62, views: 40 },
    ]);
    const list = await candidates({ store, dir, platform: 'youtube', games: [GAME] });
    assert.deepEqual(names(list), ['watched', 'loud']);
    assert.deepEqual(list[0].crowd, { clips: 1, clippers: 1, views: 40 });
    // The meter's own number is still reported as itself.
    assert.equal(list[0].score, 62);
  });

  test('with nothing clipped anywhere, the order is the meter’s, as it always was', async () => {
    const { dir, store } = await ready([
      { name: 'b', score: 61, views: 0 },
      { name: 'a', score: 92, views: 0 },
      { name: 'c', score: 77, views: 0 },
    ]);
    assert.deepEqual(names(await candidates({ store, dir, platform: 'youtube', games: [GAME] })), ['a', 'c', 'b']);
  });

  test('a well-watched moment is let past the keep line, down to the floor', async () => {
    const { dir, store } = await ready([
      { name: 'watched', score: 41, views: 25 }, // under 50, over 30, strong crowd
      { name: 'ignored', score: 41, views: 0 }, // same meter score, nobody clipped it
      { name: 'barely', score: 41, views: 2 }, // clipped, but two views is not a crowd
    ]);
    assert.deepEqual(names(await candidates({ store, dir, platform: 'youtube', games: [GAME] })), ['watched']);
  });

  test('no crowd is big enough to post a short the meter flagged as broken', async () => {
    // Under the floor is a frozen frame or silence. People watching the
    // Twitch clip does not fix the cut.
    const { dir, store } = await ready([
      { name: 'frozen', score: 22, views: 5000 },
      { name: 'flagged', score: 55, views: 5000, weak: true },
    ]);
    assert.deepEqual(await candidates({ store, dir, platform: 'youtube', games: [GAME] }), []);
  });
});
