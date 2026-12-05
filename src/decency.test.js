// node --test src/decency.test.js    (or: npm test)
//
// What is kept out, and — as important — what is not. A filter that blocks
// "he died" would block half of every game ever streamed.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { clipVerdict, flaggedText, spokenVerdict } from './decency.js';
import { sortKickClips } from './kick.js';

const clip = (over = {}) => ({
  id: 'clip_01M8SSBADKEF6Z27TGJW7X7CKF',
  title: 'Gave himself 10 secs, messed up',
  privacy: 'public',
  view_count: 20_000,
  duration: 60,
  is_mature: false,
  category: { id: 1, name: 'Chess' },
  channel: { id: 7, username: 'GMHikaru', slug: 'gmhikaru' },
  ...over,
});

describe('before a Kick clip is cut', () => {
  test('a clean clip in an ordinary category is let through', () => {
    assert.deepEqual(clipVerdict(clip()), { ok: true, why: null });
  });

  test('Kick’s own mature mark is enough, unless the operator asks otherwise', () => {
    assert.equal(clipVerdict(clip({ is_mature: true })).why, 'marked mature by Kick');
    assert.equal(clipVerdict(clip({ is_mature: true }), { allowMature: true }).ok, true);
  });

  test('categories that are about the thing itself are left out', () => {
    for (const name of ['Slots & Casino', 'ASMR', 'Pools, Hot Tubs & Bikinis', 'Poker']) {
      assert.equal(clipVerdict(clip({ category: { id: 2, name } })).ok, false, name);
    }
    // A game with the word in its name is still a game.
    for (const name of ['Deadpool', '8 Ball Pool', 'Dating Simulator']) {
      assert.equal(clipVerdict(clip({ category: { id: 2, name } })).ok, true, name);
    }
  });

  test('the title a viewer typed is read', () => {
    assert.match(clipVerdict(clip({ title: 'she starts twerking on stream' })).why, /title: sexual/);
    assert.match(clipVerdict(clip({ title: 'boobies trap' })).why, /title: sexual/);
    assert.match(clipVerdict(clip({ title: 'he says the n1gga word' })).why, /title: a slur/);
    assert.match(clipVerdict(clip({ title: 'talks about his suicide attempt' })).why, /title: serious harm/);
  });

  test('the real titles this was written about are held back, even unmarked', () => {
    const chatting = { id: 15, name: 'Just Chatting' };
    assert.equal(clipVerdict(clip({ category: chatting, title: 'Blade confirms below knee amputation' })).ok, false);
    assert.equal(clipVerdict(clip({ category: chatting, title: 'Blade leg update' })).ok, false);
    assert.match(clipVerdict(clip({ title: '16', channel: { id: 1, username: 'PredatorPoachers', slug: 'predatorpoachers' } })).why, /channel name/);
  });

  test('"died" is a game in a game, and a person in Just Chatting', () => {
    assert.equal(clipVerdict(clip({ category: { id: 3, name: 'Elden Ring' }, title: 'he died to the first boss again' })).ok, true);
    assert.equal(clipVerdict(clip({ category: { id: 3, name: 'Grand Theft Auto V (GTA)' }, title: 'gets shot and crashed the car' })).ok, true);
    assert.match(clipVerdict(clip({ category: { id: 15, name: 'Just Chatting' }, title: 'his dad died' })).why, /harm to a real person/);
    assert.match(clipVerdict(clip({ category: { id: 16, name: 'IRL' }, title: 'gets arrested outside the club' })).why, /harm to a real person/);
  });

  test('ordinary words that only look like trouble are not trouble', () => {
    for (const title of ['what an assist', 'classic moment', 'cocktail party', 'scunthorpe united', 'grape juice', 'analysis of the game', 'he pushes the button']) {
      assert.equal(flaggedText(title), null, title);
    }
  });

  test('the tally says what the filter did, by reason', () => {
    const { usable, dropped } = sortKickClips([
      clip(),
      clip({ id: 'clip_01M8SSBADKEF6Z27TGJW7X7CKA', is_mature: true }),
      clip({ id: 'clip_01M8SSBADKEF6Z27TGJW7X7CKB', category: { id: 2, name: 'Slots & Casino' } }),
      clip({ id: 'clip_01M8SSBADKEF6Z27TGJW7X7CKC', view_count: 50 }),
    ]);
    assert.equal(usable.length, 1);
    assert.deepEqual(dropped, { 'marked mature by Kick': 1, category: 1, 'under 2000 views': 1 });
  });
});

describe('after it is cut: what was said', () => {
  const said = (text) => text.split(/\s+/).map((word, i) => ({ word, start: i * 0.4, end: i * 0.4 + 0.3 }));

  test('one swear is how streamers talk, and is not a reason to hold a clip', () => {
    const verdict = spokenVerdict(said('oh what the fuck was that I had him'), { seconds: 30 });
    assert.equal(verdict.ok, true);
    assert.equal(verdict.swears, 1);
  });

  test('swearing all the way through is', () => {
    const verdict = spokenVerdict(said('fuck this shit fuck you bitch what the fuck shit fucking shit'), { seconds: 30 });
    assert.equal(verdict.ok, false);
    assert.match(verdict.why, /swearing throughout/);
  });

  test('one slur is enough', () => {
    assert.match(spokenVerdict(said('he is such a retard honestly')).why, /said aloud: a slur/);
  });

  test('sexual talk is held back', () => {
    assert.match(spokenVerdict(said('she showed her boobs on stream')).why, /said aloud: sexual/);
  });

  test('"he died" and "hospital" said aloud are a game, not a reason', () => {
    assert.equal(spokenVerdict(said('no no no I died he shot me send me to the hospital')).ok, true);
  });

  test('with no transcript it passes, and says it heard nothing', () => {
    // Silence is not a verdict. The panel is told the words were not checked.
    assert.deepEqual(spokenVerdict(null), { ok: true, why: null, heard: false, swears: 0 });
    assert.equal(spokenVerdict([]).heard, false);
  });
});
