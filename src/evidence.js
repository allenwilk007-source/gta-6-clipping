// Crowd evidence: what viewers already did with a moment.
//
// Nothing in this program watches a stream. The feed infers a moment from chat
// moving, and the meter infers a good cut from loudness, speech and motion.
// Both are guesses about an audience. This is the one reading that is not a
// guess: somebody clipped the moment, and other people chose to watch that
// clip. It was already being collected — every poll stores each clip's view
// count — and then it was thrown away before either choice it should have
// informed: which moment to cut, and which finished short to post.
//
// What it is worth, measured on 74,326 clipped moments whose views were read
// again a day later (launch day, 18-19 November 2026, every channel in the
// category). Each ranking takes its top 5% and is scored on views that arrived
// AFTER the reading, so early views cannot predict themselves:
//
//   ranking                      winners caught      views collected
//   opportunity (the feed's)     0.4x chance          8 a moment
//   clip views, 10 minutes in    5.7x chance        369 a moment
//   everything, no ranking       1.0x                36 a moment
//
// It survives the two ways that could be an artifact. Within a single channel
// (144 channels, 31,988 moments), so that channel size cannot do the work, the
// top fifth by clip views collects 4.1x what a random fifth does. And fitted
// on nothing — there are no weights here to overfit — it holds on the later
// half of the data alone (4.1x chance).
//
// The same data says `opportunity` runs backwards for this purpose, and that
// is by design rather than by mistake: it divides by how many people already
// clipped a moment, because it ranks what nobody else has yet. That is the
// right question for being first and the wrong one for being good. Within a
// channel its top fifth collects 0.2x a random pick.
//
// Two things this cannot tell you, so it does not pretend to:
//
//   * A moment only chat found has no clips, so it has no evidence — which is
//     not evidence against it. It scores zero here and is ranked on the meter
//     alone, exactly as before.
//   * The outcome it was measured against is views of Twitch clips, not views
//     of a short. Nothing better exists yet: see payoff.js for why.

import { writtenTitle } from './shortform.js';
import { themesOf } from './themes.js';

// One step of the log is worth this many points. Set so the scale spends its
// range where the outcomes actually differ: of moments with 1-2 clip views ten
// minutes in, 3% went on to be in the top twentieth; 3-9 views, 12%; 10-49,
// 38%; 50 or more, 52%. Those land at about 10-16, 21-35, 36-59 and 59 up.
const POINTS_PER_LOG = 15;

/**
 * Points for a moment's clip views. Logarithmic because views are: the gap
 * between 2 and 20 says far more than the gap between 2,000 and 2,018.
 */
export function crowdPoints(views) {
  const seen = Number(views);
  if (!Number.isFinite(seen) || seen <= 0) return 0;
  // No ceiling. A first draft capped this at 60, to leave the meter a say at
  // the top. But 60 is reached at 54 views, so past that every moment scored
  // alike and the meter — the weaker signal — chose among exactly the moments
  // where the crowd had the most to say. The log is already the restraint: a
  // clip with 100,000 views is worth 173 points, not 100,000.
  return Math.round(POINTS_PER_LOG * Math.log1p(seen) * 10) / 10;
}

/**
 * Enough evidence to let a short past the meter's keep line.
 *
 * The meter's line at 50 sits on the median: half of everything cut falls
 * under it. That is a fair bar when the meter is all there is to go on. It is
 * the wrong bar for a moment several people clipped and others watched,
 * because the meter and the outcome are close to unrelated (rank correlation
 * -0.05 over the 235 cut moments that have one) — so the line was discarding
 * half of the best-evidenced moments on the say-so of the weaker signal.
 * Ten views is where the odds of a moment mattering pass one in three.
 */
export const STRONG_CROWD_POINTS = crowdPoints(10);

/**
 * Points for what a viewer said the moment was.
 *
 * Two separate things, with very different evidence behind them:
 *
 *   * Somebody WROTE a title. Twitch fills in the stream's title when a
 *     clipper does not bother, so a written one means a person thought the
 *     moment worth a sentence. Over 74,326 clipped moments, 1.23% of those
 *     with a written title went on to the top hundredth, against 0.32% of
 *     those left as the stream title — nearly four times. That is solid.
 *   * The title names a KIND that turns up among the most-watched Shorts
 *     (themes.js). That comes from a list of 65 hits with no misses to
 *     compare against, so it is a hint and is priced like one.
 *
 * Both are small next to the crowd reading, on purpose: ten clip views are
 * worth 36 points, and a title is words one person typed.
 */
export const WRITTEN_TITLE_POINTS = 8;
export const THEME_POINTS = 8;

export function titlePoints(moment) {
  const written = writtenTitle(moment);
  if (!written) return 0;
  return WRITTEN_TITLE_POINTS + (themesOf(written).length ? THEME_POINTS : 0);
}

/** What a finished short is ranked on: the meter, what the crowd did, and what a viewer called it. */
export function postRank({ score, views, moment = null }) {
  return (Number.isFinite(score) ? score : 0) + crowdPoints(views) + (moment ? titlePoints(moment) : 0);
}
