// node --test src/everything.test.js    (or: npm test)
//
// Three things that arrived together, because one asked for the next:
//
//   * every category on Twitch instead of a chosen few — which turned "a game
//     this tool has no entry for" from a reason to skip into the normal case;
//   * what kind of moment a viewer's title says it was;
//   * a title shaped like the most-watched stream Shorts: who, what, where,
//     and no tags or quotation marks in it.

import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';

import { autoclipConfig, selectForAutoclip } from './autoclip.js';
import { EVERY_GAME, everyGame } from './config.js';
import { titlePoints, postRank } from './evidence.js';
import { Feed } from './feed.js';
import { eventAbout, postPartsFor, writtenTitle, youtubeTitle } from './shortform.js';
import { themeEmoji, themesOf } from './themes.js';

const GTA = 'Grand Theft Auto VI';

// --- every category -----------------------------------------------------------

describe('"every game" is one entry in the list of games', () => {
  test('it is spelled a few ways and means the same', () => {
    for (const name of ['*', 'all', 'ALL', ' everything ']) assert.equal(everyGame([name]), true, name);
    assert.equal(everyGame([GTA, EVERY_GAME]), true);
  });

  test('a list of real games is not it, and neither is a game with "all" in its name', () => {
    assert.equal(everyGame([GTA, 'Fortnite']), false);
    assert.equal(everyGame(['Fall Guys', 'Call of Duty', 'All Stars Racing']), false);
    assert.equal(everyGame([]), false);
  });
});

describe('the collector with every game on', () => {
  const NOW = Date.parse('2026-12-02T12:00:00Z');
  const cfg = { ...autoclipConfig({}), perHour: 10, perChannelPerHour: 10, maxPerPoll: 10, pre: 25, post: 5 };
  const moment = (over) => ({
    broadcaster: 'x',
    vodId: 'v1',
    offsetSeconds: 1000,
    reactionOffsetSeconds: 1030,
    state: 'fresh',
    opportunity: 5,
    viewers: 50_000,
    source: 'clips',
    firstClipAt: new Date(NOW - 120_000).toISOString(),
    ...over,
  });
  const three = [
    moment({ id: 'a', broadcaster: 'a', vodId: 'v1', game: 'Just Chatting' }),
    moment({ id: 'b', broadcaster: 'b', vodId: 'v2', game: 'Elden Ring' }),
    moment({ id: 'c', broadcaster: 'c', vodId: 'v3', game: null }),
  ];

  test('a named list still refuses other games and unreadable ones', () => {
    const { picks, skipped } = selectForAutoclip(three, { now: NOW, cfg: { ...cfg, games: [GTA] } });
    assert.deepEqual(picks, []);
    assert.equal(skipped['other-game'], 2);
    assert.equal(skipped['unknown-game'], 1);
  });

  test('every game cuts all three, including the one whose game cannot be told', () => {
    const { picks } = selectForAutoclip(three, { now: NOW, cfg: { ...cfg, games: [EVERY_GAME] } });
    assert.deepEqual(picks.map((m) => m.id).sort(), ['a', 'b', 'c']);
  });
});

describe('the feed with every game on', () => {
  let open = null;
  afterEach(() => {
    open?.stop?.();
    open = null;
  });

  test('it asks by channel, not by category, and names each moment’s game', async () => {
    const asked = { streams: [], logins: [], clips: [], games: [] };
    const clip = (id, gameId, broadcaster) => ({
      id,
      game_id: gameId,
      broadcaster_id: broadcaster,
      broadcaster_name: broadcaster,
      creator_name: `${id}-maker`,
      video_id: `vod-${broadcaster}`,
      vod_offset: 900,
      duration: 30,
      view_count: 1,
      created_at: new Date(Date.now() - 60_000).toISOString(),
      title: `${broadcaster} does a thing`,
    });
    const twitch = {
      configured: true,
      resolveGame: async () => {
        throw new Error('no category should be resolved when every one is watched');
      },
      liveStreams: async (gameId) => {
        asked.streams.push(gameId);
        return [
          { user_id: 'big', user_login: 'big', user_name: 'Big', viewer_count: 90_000, game_id: '509658', game_name: 'Just Chatting' },
          { user_id: 'mid', user_login: 'mid', user_name: 'Mid', viewer_count: 40_000, game_id: '77', game_name: 'Elden Ring' },
        ];
      },
      streamsByLogin: async (logins) => {
        asked.logins.push(...logins);
        // A listed channel far too small to be among the biggest on the site.
        return [{ user_id: 'small', user_login: 'small', user_name: 'Small', viewer_count: 12, game_id: '77', game_name: 'Elden Ring' }];
      },
      recentClips: async ({ gameId, broadcasterId }) => {
        asked.clips.push({ gameId, broadcasterId });
        // Clipped while they were still in a category nobody is live in now.
        return { clips: [clip(`c-${broadcasterId}`, broadcasterId === 'small' ? '4242' : '77', broadcasterId)], truncated: false };
      },
      gamesByIds: async (ids) => {
        asked.games.push(...ids);
        return ids.includes('4242') ? [{ id: '4242', name: 'Peak' }] : [];
      },
      clipsByIds: async () => [],
      archiveVideo: async () => null,
    };
    const feed = new Feed({ log: () => {}, chat: null, store: null, findArchive: null, watchChannels: ['small'] });
    feed.gameNames = [EVERY_GAME];
    feed.twitch = twitch;
    open = feed;

    await feed.start();

    assert.equal(feed.game.name, 'every category');
    assert.deepEqual(asked.streams, [null], 'the whole site, not a category');
    assert.deepEqual(asked.logins, ['small']);
    // By channel, the listed one first whatever its size, and never by game.
    assert.deepEqual(asked.clips.map((c) => c.broadcasterId), ['small', 'big', 'mid']);
    assert.ok(asked.clips.every((c) => c.gameId === undefined));
    // The one category no live stream named was looked up, once.
    assert.deepEqual(asked.games, ['4242']);
    const byChannel = Object.fromEntries(feed.moments.map((m) => [m.broadcaster, m.game]));
    assert.deepEqual(byChannel, { small: 'Peak', big: 'Elden Ring', mid: 'Elden Ring' });
  });
});

// --- what kind of moment ------------------------------------------------------

describe('what a viewer said the moment was', () => {
  test('the kinds found among the most-watched Shorts are read off real titles', () => {
    assert.deepEqual(themesOf('NickEh30 got the Breakup + Failed Penthouse Ending'), ['ending', 'fail']);
    assert.deepEqual(themesOf('nick kills flamingo'), ['violence']);
    assert.deepEqual(themesOf('xqc gets swatted live'), ['reallife']);
    assert.deepEqual(themesOf('jynxzi reacts to nick'), ['reaction']);
    assert.deepEqual(themesOf('insane GTA VI bug'), ['fail']);
  });

  test('the wording is not about one game', () => {
    assert.deepEqual(themesOf('1v5 clutch'), ['win']);
    assert.deepEqual(themesOf('finally beats the final boss'), ['ending']);
    assert.deepEqual(themesOf('world record speedrun'), ['ending']);
  });

  test('most titles name no kind, and that is not held against them', () => {
    for (const title of ['life alert', 'they did nothing wrong', 'hsdffds', '', null]) assert.deepEqual(themesOf(title), []);
  });

  test('a word inside another word is not a kind', () => {
    // "skill" is not a kill, "shotgun" is not a shot, "based" is not an ace.
    assert.deepEqual(themesOf('pure skill with the shotgun'), []);
    assert.deepEqual(themesOf('placement matches'), []);
  });

  test('sexual content is deliberately not a kind this looks for', () => {
    assert.deepEqual(themesOf('lap dance in the strip club'), []);
  });

  test('a title is worth a little, a kind a little more, and nothing typed is worth nothing', () => {
    const m = (title, source = 'clips') => ({ title, source, broadcaster: 'NickEh30' });
    assert.equal(titlePoints(m('life alert moment here')), 8);
    assert.equal(titlePoints(m('kills the sheep')), 16);
    assert.equal(titlePoints(m('hsdffds')), 0);
    // Chat found it: the "title" is the stream's, whatever words are in it.
    assert.equal(titlePoints(m('he kills everyone in the ending', 'chat')), 0);
  });

  test('it stays small beside what the crowd did', () => {
    const named = postRank({ score: 60, views: 0, moment: { title: 'kills the sheep', source: 'clips', broadcaster: 'x' } });
    const watched = postRank({ score: 60, views: 10 });
    assert.ok(watched > named, 'ten clip views should outrank the best title nobody watched');
  });

  test('the emoji follows the kind, and a title with no kind gets none', () => {
    assert.equal(themeEmoji(['violence']), '💀');
    assert.equal(themeEmoji(['ending']), '😭');
    assert.equal(themeEmoji([]), '');
  });
});

// --- the title ----------------------------------------------------------------

describe('a viewer’s title, said as who did what where', () => {
  const nick = (title, extra = {}) => ({ id: `m:${title}`, broadcaster: 'NickEh30', game: GTA, source: 'clips', title, vodId: '1', ...extra });
  const first = (moment, options = {}) => postPartsFor(moment, { caption: '"a line he said" 😂', start: 10, ...options }).platforms.youtube.split('\n')[0];

  test('a title that starts with a verb takes the name in front', () => {
    assert.equal(eventAbout('Kills sheep', nick('kills sheep')), 'NickEh30 kills sheep in GTA 6');
    assert.equal(eventAbout('Goes back to kill him', nick('x')), 'NickEh30 goes back to kill him in GTA 6');
  });

  test('a label takes a colon, because "NickEh30 Worst Ending" is not a sentence', () => {
    assert.equal(eventAbout('Worst ending', nick('x')), 'NickEh30: Worst ending in GTA 6');
  });

  test('the half of the name people say is swapped for the whole of it', () => {
    assert.equal(eventAbout('Nick kills flamingo', nick('x')), 'NickEh30 kills flamingo in GTA 6');
    assert.equal(eventAbout('kai reacts to speed', { broadcaster: 'KaiCenat', game: null }), 'KaiCenat reacts to speed');
  });

  test('the name typed as several words is still one name', () => {
    assert.equal(eventAbout('nick eh 30 cow easter egg', nick('x')), 'NickEh30 cow easter egg in GTA 6');
  });

  test('a title that says where in the short form of the game is not told where again', () => {
    assert.equal(eventAbout('Runs from the coast guard in gta', nick('x')), 'NickEh30 runs from the coast guard in gta');
  });

  test('"thats" and "whats" end in s without being something he does', () => {
    assert.equal(eventAbout('Thats tough', nick('x')), 'NickEh30: Thats tough in GTA 6');
  });

  test('a title that already names the streamer and the game is left alone', () => {
    const said = "NickEh30's thoughts on GTA 6 after completing it";
    assert.equal(eventAbout(said, nick('x')), said);
  });

  test('a category that is not a place is not put after "in"', () => {
    assert.equal(eventAbout('gets swatted live', { broadcaster: 'xQc', game: 'Just Chatting' }), 'xQc gets swatted live');
    assert.equal(eventAbout('beats the final boss', { broadcaster: 'caseoh_', game: 'Elden Ring' }), 'caseoh_ beats the final boss in Elden Ring');
  });

  test('the finished title: a sentence, one emoji at most, no tags, no quotation', () => {
    const title = first(nick('kills sheep'));
    assert.equal(title, 'NickEh30 Kills Sheep in GTA 6 💀');
    for (const t of [title, first(nick('worst ending')), first(nick('life alert right now'))]) {
      assert.doesNotMatch(t, /#|"/, t);
      assert.ok((t.match(/\p{Extended_Pictographic}/gu) || []).length <= 1, t);
      assert.ok(t.length <= 100, t);
    }
  });

  test('the tags and the line he said are still in the post, under the title', () => {
    const body = postPartsFor(nick('kills sheep'), { caption: '"Oh no, the sheep" 😂', start: 10 }).platforms.youtube;
    assert.match(body, /\n"Oh no, the sheep"\n/);
    assert.match(body, /#gta6 #gtavi #nickeh30 #twitch #gaming #shorts$/);
    assert.match(body, /Credit: NickEh30 on Twitch/);
  });

  test('with no title from anyone, it asks — it does not quote and does not invent', () => {
    const title = first({ id: 'c1', broadcaster: 'NickEh30', game: GTA, source: 'chat', title: 'FAMILY FRIENDLY GTA 6! (Day 10)', vodId: '1' });
    assert.match(title, /NickEh30/);
    assert.doesNotMatch(title, /family friendly|a line he said|"/i, title);
  });
});

describe('what counts as a title somebody wrote', () => {
  const m = (title) => ({ title, source: 'clips', broadcaster: 'NickEh30' });

  test('two words that carry nothing are not a title', () => {
    for (const title of ['throw it', 'more on', 'what the', 'this one', 'lol bro']) assert.equal(writtenTitle(m(title)), null, title);
  });

  test('two words that say something still are', () => {
    for (const title of ['kills sheep', 'worst ending', 'life alert', '6 stars']) assert.ok(writtenTitle(m(title)), title);
  });

  test('a bot’s numbering is not a description', () => {
    assert.equal(writtenTitle({ title: 'dinicetea - Highlight 91e5e8 Part 02', source: 'clips', broadcaster: 'DinIceTea' }), null);
    assert.equal(writtenTitle({ title: 'Grand Theft Auto VI clip at 4h1m43s', source: 'clips', broadcaster: 'Rubius' }), null);
    // A real word saves it, and so does a number that means something.
    assert.ok(writtenTitle(m('highlight of the bank robbery')));
    assert.ok(writtenTitle(m('128 hours later')));
  });

  test('a title in a script the font cannot draw is no title, not a scrap of one', () => {
    assert.equal(writtenTitle(m('ОБНОВЛЕННАЯ ГТА 6 ЧОЧОЧОЧ ПАТЧ 2.0, ЛЮСИЯ ТЕПЕРЬ МУЖИК?')), null);
    assert.equal(writtenTitle(m('هههههههههههههه ههههه')), null);
    // Accented Latin is drawable and stays.
    assert.ok(writtenTitle(m('Forzando caída de la silla')));
  });

  test('a stream title with a day in words is still a stream title', () => {
    assert.equal(writtenTitle(m('FAMILY FRIENDLY GTA 6! (Final Day)')), null);
    assert.equal(writtenTitle(m('GTA 6 launch day lets go')), null);
  });

  test('youtubeTitle on its own keeps to the limit with an emoji on the end', () => {
    const title = youtubeTitle('Word '.repeat(40), {}, { emoji: '😭' });
    assert.ok(title.length <= 100 && title.endsWith(' 😭'), title);
  });
});
