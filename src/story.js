// How long a short should be: as long as the idea, and no longer.
//
// Every cut used to be thirty seconds — twenty-five before the reaction, five
// after. That is a fair guess at where a moment sits and a bad guess at where
// it starts. A joke with a forty-second setup lost the setup; a five-second
// accident arrived behind twenty seconds of nothing.
//
// What the most-watched stream Shorts say about length, from the 65 surveyed
// on 2 December 2026 (streamer moments with 200,000 views or more):
//
//   length         clips   median views
//   15s or less      6       1.1M
//   16-30s          13       1.4M
//   31-45s          13       1.55M
//   46-60s           7       251k
//   61-180s         26       656k
//
// Two things, and they pull in different directions. The best-performing band
// is 16-45 seconds. But 26 of the 65 run over a minute, and the top twelve
// alone range from 9 seconds to 168: there is no length that makes a clip
// work. The length follows the idea. So nothing here aims at a number; it aims
// at the whole of the thing, and only then keeps it from running long.
//
// Where "the whole of the thing" comes from. Nothing in this program watches a
// stream, so it cannot find where a story begins. But somebody did: every
// viewer who clipped the moment chose a start and an end, and the clip that
// other people then watched most is the framing an audience accepted. That
// clip's own start and end are used as the story. Then the transcript moves
// each edge to the nearest sentence boundary, so the short does not open
// half-way through a sentence or stop before one ends.
//
// What this cannot do: tell that a clipper started late. If the most-watched
// clip of a moment misses the setup, so does the short.

import { config } from './config.js';
import { sentencesFrom } from './shortform.js';

const num = (value) => (value === null || value === undefined || value === '' ? NaN : Number(value));

/**
 * The story of a cluster of clips: the start and end, in seconds into the
 * recording, of the one people watched most. Ties go to the longer clip, since
 * it is the one that can only have left less out. Null when no clip says where
 * in the recording it sits.
 */
export function storyOf(clips) {
  const placed = (clips || [])
    .map((clip) => ({ start: num(clip?.vod_offset), length: Number(clip?.duration) > 0 ? Number(clip.duration) : NaN, views: Number(clip?.view_count) || 0 }))
    .filter((clip) => Number.isFinite(clip.start) && clip.start >= 0 && Number.isFinite(clip.length));
  if (!placed.length) return null;
  const best = placed.sort((a, b) => b.views - a.views || b.length - a.length)[0];
  return { start: Math.round(best.start), end: Math.round(best.start + best.length) };
}

/**
 * The window to cut for a moment that has a story, in the terms the cutter
 * takes: seconds before and after the anchor (where people reacted).
 *
 * A margin is cut on each side — `lead` before, `tail` after — so that there
 * is room to move each edge to a sentence boundary afterwards; the margins are
 * trimmed off again in review. A story longer than `max` keeps its END, since
 * the payoff is what the clip was made for. One shorter than `min` is given
 * more lead-in, because a five-second short has not had time to mean anything.
 *
 * Returns null for a moment with no story (one only chat found), which is cut
 * on the old fixed window.
 */
export function storyWindow(moment, anchor, { min = config.storyMin, max = config.storyMax, lead = config.storyLead, tail = config.storyTail } = {}) {
  const from = num(moment?.storyStartSeconds);
  const to = num(moment?.storyEndSeconds);
  if (!Number.isFinite(from) || !Number.isFinite(to) || !Number.isFinite(anchor) || !(to > from)) return null;
  let start = from;
  const end = Math.max(to, anchor);
  if (end - start > max) start = end - max;
  if (end - start < min) start = Math.max(0, end - min);
  // A Kick clip is the whole of what exists: nothing comes after its last
  // second, and nothing before its first. The only margin it can give is at
  // the front of one that was too long to keep whole.
  const kick = moment?.platform === 'kick';
  const margin = kick ? { lead: Math.min(lead, Math.max(0, start - from)), tail: 0 } : { lead, tail };
  return {
    pre: Math.max(0, Math.round(anchor - start + margin.lead)),
    post: Math.max(0, Math.round(end - anchor + margin.tail)),
    source: 'story',
    story: { start, end, cutShort: to - from > max },
  };
}

/**
 * Move the edges of a story to whole sentences.
 *
 * `from` and `to` are where the story sits inside the file that was cut,
 * `duration` is the file's length, and `words` its transcript. A sentence
 * already under way at `from` is taken from its first word — unless it began
 * before the file did, in which case there is nothing to go back to. A
 * sentence still under way at `to` is let finish. The edges only ever move
 * outwards, into the margins: this never cuts into the story to tidy it.
 *
 * With no transcript the margins are simply dropped.
 */
export function storyTrim(words, { from, to, duration }) {
  const total = Number(duration);
  let start = Math.max(0, Number(from) || 0);
  let end = Math.min(Number.isFinite(total) ? total : Infinity, Number(to));
  if (!Number.isFinite(end) || !(end > start)) return null;
  let snapped = false;
  // Judged against where the story sits, not against an edge already moved.
  const first = start;
  const last = end;
  for (const sentence of sentencesFrom(words || [])) {
    // Under way at the start: begin with it, if its beginning is on the file.
    if (sentence.start < first && sentence.end > first + 0.3 && sentence.start > 0.2) {
      start = Math.min(start, Math.max(0, sentence.start - 0.15));
      snapped = true;
    }
    // Under way at the end: let it finish, if it does so on the file.
    if (sentence.start < last - 0.3 && sentence.end > last && (!Number.isFinite(total) || sentence.end <= total)) {
      end = Math.min(Number.isFinite(total) ? total : sentence.end + 0.25, sentence.end + 0.25);
      snapped = true;
    }
  }
  const round = (value) => Math.round(value * 10) / 10;
  return { start: round(start), duration: round(end - start), snapped };
}
