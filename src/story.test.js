// node --test src/story.test.js    (or: npm test)
//
// A short is as long as the idea in it. These are about the three places that
// could go wrong: which clip's framing is taken as the story, how that becomes
// a window to cut, and where the edges land once there is a transcript.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { windowFor, cutOffset } from './autoclip.js';
import { clipWindow } from './clip.js';
import { asClips, finishKickMoment } from './kick.js';
import { clusterClips, scoreMoments } from './moments.js';
import { storyOf, storyTrim, storyWindow } from './story.js';

const clip = (over = {}) => ({
  id: 'c1',
  broadcaster_id: '44',
  broadcaster_name: 'NickEh30',
  creator_name: 'ann',
  video_id: '900',
  vod_offset: 1000,
  duration: 30,
  view_count: 5,
  created_at: '2026-12-02T12:00:00Z',
  title: 'kills sheep',
  ...over,
});

describe('whose framing is the story', () => {
  test('the clip people watched most', () => {
    const story = storyOf([
      clip({ id: 'a', vod_offset: 1010, duration: 20, view_count: 3 }),
      clip({ id: 'b', vod_offset: 980, duration: 55, view_count: 400 }),
      clip({ id: 'c', vod_offset: 1005, duration: 30, view_count: 12 }),
    ]);
    assert.deepEqual(story, { start: 980, end: 1035 });
  });

  test('between clips watched the same, the longer one — it can only have left less out', () => {
    assert.deepEqual(storyOf([clip({ vod_offset: 1010, duration: 15, view_count: 1 }), clip({ vod_offset: 1000, duration: 45, view_count: 1 })]), { start: 1000, end: 1045 });
  });

  test('a clip that does not say where it sits tells no story', () => {
    assert.equal(storyOf([clip({ vod_offset: null })]), null);
    assert.equal(storyOf([clip({ vod_offset: '' })]), null, 'an empty offset is not second zero of the stream');
    assert.equal(storyOf([]), null);
  });

  test('a clustered moment carries it', () => {
    const [m] = clusterClips([clip({ id: 'a', vod_offset: 1000, duration: 48, view_count: 90 }), clip({ id: 'b', vod_offset: 1012, duration: 20, view_count: 2, creator_name: 'bob' })]);
    assert.equal(m.storyStartSeconds, 1000);
    assert.equal(m.storyEndSeconds, 1048);
  });
});

describe('the window that is cut', () => {
  const m = (start, end, extra = {}) => ({ storyStartSeconds: start, storyEndSeconds: end, ...extra });
  const span = (w, anchor) => ({ from: anchor - w.pre, to: anchor + w.post });

  test('a forty-eight second setup-and-payoff is cut whole, with margins to trim', () => {
    const w = storyWindow(m(1000, 1048), 1030, { min: 10, max: 90, lead: 3, tail: 2 });
    assert.deepEqual(span(w, 1030), { from: 997, to: 1050 });
    assert.deepEqual(w.story, { start: 1000, end: 1048, cutShort: false });
  });

  test('a five-second accident is not padded out to thirty with nothing', () => {
    const w = storyWindow(m(1000, 1012), 1012, { min: 10, max: 90, lead: 3, tail: 2 });
    assert.equal(w.story.end - w.story.start, 12);
  });

  test('but a very short one is given a little run-up', () => {
    const w = storyWindow(m(1000, 1004), 1004, { min: 10, max: 90, lead: 3, tail: 2 });
    assert.deepEqual(w.story, { start: 994, end: 1004, cutShort: false });
  });

  test('one too long keeps its end, because the payoff is what it was clipped for', () => {
    const w = storyWindow(m(1000, 1180), 1175, { min: 10, max: 90, lead: 3, tail: 2 });
    assert.deepEqual(w.story, { start: 1090, end: 1180, cutShort: true });
  });

  test('a moment only chat found has no story and keeps the fixed window', () => {
    assert.equal(storyWindow({ storyStartSeconds: null, storyEndSeconds: null }, 500), null);
    assert.deepEqual(windowFor({ reactionOffsetSeconds: 500 }, { pre: 25, post: 5 }), { pre: 25, post: 5, source: 'chat' });
  });

  test('the collector asks for the story’s window, and the cutter accepts it', () => {
    const [moment] = scoreMoments(clusterClips([clip({ vod_offset: 1000, duration: 48, view_count: 90 })]), { now: Date.parse('2026-12-02T12:05:00Z') });
    const w = windowFor(moment, { pre: 25, post: 5 });
    assert.equal(w.source, 'story');
    const cut = clipWindow({ offsetSeconds: cutOffset(moment), pre: w.pre, post: w.post });
    assert.equal(cut.start, 997);
    assert.equal(cut.end, 1050);
  });

  test('a Kick clip is cut whole, with no margin asked of a clip that has none', () => {
    const raw = { id: 'clip_01M8SSBADKEF6Z27TGJW7X7CKF', title: 'i cant be a hostage', privacy: 'public', view_count: 8115, duration: 68, created_at: '2026-12-02T10:00:00Z', category: { id: 3, name: 'Grand Theft Auto V (GTA)' }, creator: { username: 'fan' }, channel: { id: 9, username: 'tjnv', slug: 'tjnv' } };
    const clips = asClips([raw]);
    const [moment] = scoreMoments(clusterClips(clips), { now: Date.parse('2026-12-02T12:00:00Z') });
    finishKickMoment(moment, new Map(clips.map((c) => [c.id, c])), { post: 5 });
    const w = windowFor(moment, { pre: 25, post: 5 });
    const cut = clipWindow({ offsetSeconds: cutOffset(moment), pre: w.pre, post: w.post });
    assert.deepEqual([cut.start, cut.end], [0, 68], 'all of it, and not a second more than exists');
  });

  test('and a three-minute Kick clip keeps its last ninety seconds', () => {
    const w = storyWindow({ platform: 'kick', storyStartSeconds: 0, storyEndSeconds: 180 }, 175, { min: 10, max: 90, lead: 3, tail: 2 });
    assert.deepEqual(w.story, { start: 90, end: 180, cutShort: true });
    // Three seconds of the clip before that are cut too, so the start can be
    // moved back to the beginning of a sentence instead of landing inside one.
    assert.deepEqual([175 - w.pre, 175 + w.post], [87, 180]);
  });
});

describe('the edges, once there is a transcript', () => {
  // word, start, end — a file cut with 3 seconds of lead before the story.
  const words = (...list) => list.map(([word, start, end]) => ({ word, start, end }));

  test('a sentence under way at the start is taken from its first word', () => {
    const said = words(['Okay', 1.4, 1.7], ['watch', 1.8, 2.1], ['this', 2.2, 2.5], ['guy.', 2.6, 3.6], ['He', 5, 5.2], ['fell!', 5.3, 5.8]);
    const trim = storyTrim(said, { from: 3, to: 20, duration: 25 });
    assert.equal(trim.start, 1.3, 'back to just before "Okay", not into the middle of the sentence');
    assert.equal(trim.snapped, true);
  });

  test('a sentence still going at the end is let finish', () => {
    const said = words(['No', 4, 4.2], ['way', 18.9, 19.3], ['he', 19.4, 19.6], ['did', 19.7, 20.4], ['that!', 20.5, 21.1]);
    const trim = storyTrim(said, { from: 3, to: 20, duration: 25 });
    assert.equal(Math.round((trim.start + trim.duration) * 10) / 10, 21.4);
  });

  test('a sentence that began before the file did cannot be recovered, and is left', () => {
    const said = words(['and', 0, 0.2], ['then', 0.3, 0.6], ['he', 0.7, 0.9], ['left.', 3.2, 3.8]);
    assert.equal(storyTrim(said, { from: 3, to: 20, duration: 25 }).start, 3);
  });

  test('the edges only move outwards: the story itself is never cut into', () => {
    const said = words(['One.', 3.5, 4], ['Two.', 10, 10.5], ['Three.', 18, 19]);
    const trim = storyTrim(said, { from: 3, to: 20, duration: 25 });
    assert.ok(trim.start <= 3 && trim.start + trim.duration >= 20);
  });

  test('with no transcript the margins simply come off', () => {
    assert.deepEqual(storyTrim(null, { from: 3, to: 51, duration: 53 }), { start: 3, duration: 48, snapped: false });
  });

  test('it never reaches past the end of the file', () => {
    const said = words(['still', 19.5, 19.9], ['talking', 20, 26]);
    const trim = storyTrim(said, { from: 3, to: 20, duration: 22 });
    assert.ok(trim.start + trim.duration <= 22);
  });
});
