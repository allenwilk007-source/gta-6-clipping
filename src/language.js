// English only (or whichever languages the channel is for).
//
// With every category watched and Kick's list read, most of what turns up is
// not in English: of the ten best candidates on 2 December 2026, four were
// Turkish or Portuguese. A clip in another language is not a worse clip. It is
// just not for this channel — and its title, put through a caption font that
// draws Latin letters, arrives as scraps.
//
// Three readings, in the order of how much each can be trusted:
//
//   1. What Twitch says. Every Twitch clip and stream carries the language
//      the broadcaster set. When that is known, it decides, before anything
//      is cut.
//   2. What the title looks like, for a source that says nothing (Kick has no
//      language on a clip). Only obvious cases: another script, or words that
//      are not English words. "McGregor sait" gets past this, and is meant
//      to — guessing harder would start refusing English.
//   3. What was actually said, after cutting. The speech model here is
//      English-only and does not refuse other languages; it invents English.
//      But it is unsure when it does: measured on live streams, its mean word
//      confidence was 0.70-0.82 on five English streamers, 0.50 on Spanish and
//      0.45 on German (see MIN_SPEECH_CONFIDENCE). So a cut whose speech comes
//      back "too unclear" from a source of unknown language is held back.
//
//      So is one in which fewer than ten words were said: silence, or a line
//      of the game's dialogue, proves nothing about the streamer.
//
// The third reading is not held against a clip Twitch already said was in a
// wanted language: an English streamer shouting over gunfire is unclear too,
// and that is not a reason to lose the clip.

import { config } from './config.js';

const base = (tag) => String(tag || '').toLowerCase().split(/[-_]/)[0];

/** The languages a channel is for, as a set of base tags; empty means any. */
export function wantedLanguages(list = config.languages) {
  return new Set((list || []).map(base).filter((tag) => tag && tag !== '*' && tag !== 'all' && tag !== 'any'));
}

/** The language most of a moment's clips were broadcast in, or null. */
export function languageOf(clips) {
  const count = new Map();
  for (const clip of clips || []) {
    const tag = base(clip?.language);
    if (tag) count.set(tag, (count.get(tag) || 0) + 1);
  }
  return [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
}

// Words that are common in another language and are not English words. Kept
// to ones with no English meaning, so "la" and "de" (names, places) and "no"
// are deliberately absent.
const NOT_ENGLISH_WORDS = new RegExp(
  '(?<![\\p{L}\\p{N}])(?:' +
    'que|não|nao|pra|você|voce|isso|aqui|muito|obrigado|kkk+|' + // Portuguese
    'pero|muy|porque|qué|esto|está|jaja+|jsjs+|' + // Spanish
    'und|nicht|ist|ich|auf|' + // German
    'avec|c\'est|très|merci|' + // French
    'bir|çok|değil|için|' + // Turkish
    'się|dla|nie' + // Polish
    ')(?![\\p{L}\\p{N}])',
  'iu',
);
const ACCENTS = /[ãõçğışöüñáéíóúâêôàèìòùäëï¿¡ß]/i;

/** True when a title is plainly not in English. Not a language detector. */
export function looksForeign(text) {
  const title = String(text || '');
  const letters = title.match(/\p{L}/gu) || [];
  if (letters.length < 3) return false;
  const latin = letters.filter((c) => /\p{Script=Latin}/u.test(c)).length;
  if (latin < letters.length * 0.7) return true;
  return ACCENTS.test(title) || NOT_ENGLISH_WORDS.test(title);
}

/**
 * Whether a moment may be cut, on language. `{ ok: true }` or `{ ok: false,
 * why }`. A moment whose language is known is judged on that alone.
 */
export function languageVerdict(moment, wanted = wantedLanguages()) {
  if (!wanted.size) return { ok: true, why: null };
  const known = base(moment?.language);
  if (known) return wanted.has(known) ? { ok: true, why: null } : { ok: false, why: `broadcast in "${known}"` };
  // Only English can be told from a title here; for a channel in another
  // language there is nothing to check a title against.
  if (wanted.has('en') && wanted.size === 1 && looksForeign(moment?.title)) return { ok: false, why: 'title is not in English' };
  return { ok: true, why: null };
}

/**
 * After the cut: whether what was said can be taken as being in a wanted
 * language. `unclear` is the speech model saying it could not follow.
 */
export function spokenLanguageVerdict({ unclear = false, language = null, words = null, confidence = null, realLife = false, failed = false } = {}, wanted = wantedLanguages()) {
  if (!wanted.size || !wanted.has('en')) return { ok: true, why: null };
  // Twitch vouched for it: unclear English is still English.
  if (wanted.has(base(language))) return { ok: true, why: null };
  // The transcript was asked for and could not be made. Nothing was checked,
  // and "nothing was checked" is not "nothing was wrong".
  if (failed) return { ok: false, why: 'no transcript could be made, so the language was not checked' };
  // Out of doors, English is unclear as well: a street, a crowd, three people
  // talking at once. The bar is lower there, and it is a narrow one — see
  // REAL_LIFE_MIN_CONFIDENCE.
  if (unclear && realLife && Number.isFinite(confidence) && confidence > REAL_LIFE_MIN_CONFIDENCE) return { ok: true, why: null };
  if (unclear) return { ok: false, why: 'the speech could not be followed as English' };
  // Followed, but hardly anything was said: there is nothing to tell the
  // language by. Found on real cuts — a Portuguese streamer's clip in which
  // the only speech was eight words of the game's own English dialogue, and
  // another with no speech at all, both passed. `words` is null when no
  // transcript was made, which says nothing either way.
  if (Array.isArray(words) && words.length < MIN_WORDS_TO_TELL) {
    return { ok: false, why: `too little speech to tell the language (${words.length} word${words.length === 1 ? '' : 's'})` };
  }
  return { ok: true, why: null };
}

/**
 * The bar for a real-life cut of unknown language, in place of the 0.6 that
 * everything else is held to. Chosen by the owner knowing how little room there
 * is: the two English real-life cuts measured came back at 0.56 and 0.51, and
 * Spanish streams at 0.50 and 0.45. A cut has to be above this, not at it. Some
 * Spanish will get through, and some English will not.
 *
 * And the number is not steady. On speech the model cannot follow, the same
 * file gave 0.22, 0.32 and 0.49 on three runs (Spanish), and 0.51 then 0.45
 * (the second English one). Near this bar, which side a cut lands on is partly
 * luck.
 */
export const REAL_LIFE_MIN_CONFIDENCE = 0.5;

/** Fewer transcribed words than this, and the language cannot be told. */
export const MIN_WORDS_TO_TELL = 10;
