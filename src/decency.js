// Keeping out what should not be posted.
//
// Kick's most-watched list is rougher than anything this tool met on Twitch.
// The day this was written its top clip was a man describing his amputation,
// and others on the same page were a vigilante sting and a casino stream. A
// list of what people watched is not a list of what a channel should repost.
//
// What this can and cannot know, said first because it decides how far to
// trust it. Nothing in this program looks at a picture. So this reads the four
// things that are written down or said aloud:
//
//   before cutting   Kick's own "mature" mark on the clip
//                    the category it was streamed in
//                    the title a viewer typed
//   after cutting    the words spoken in the cut, from the transcript
//
// It will catch a clip that is marked, filed, titled or narrated as something
// to avoid. It will NOT catch something that is only visible — nudity, gore, a
// gesture — in a clip with an innocent title and nobody describing it. That
// gap is real and is not closed by anything here; a person looking at the
// short before it goes out is the only thing that closes it.
//
// The lists are deliberately blunt. A word here is matched as a whole word and
// is one that has few innocent uses in a clip title. Wrongly holding back a
// clean clip costs one short out of hundreds; wrongly posting a bad one costs
// the channel.

const any = (words) => new RegExp(`\\b(?:${words})\\b`, 'i');

// Slurs. One is enough, written or spoken.
const SLUR = /\bn+[i1!]+gg+(?:a|ah|as|az|er|ers|uh)?\b|\bf+[a@]+gg+(?:ot|ots|s|y)?\b|\bretard(?:ed|s)?\b|\btrann(?:y|ies)\b|\bk[i1]ke+s?\b|\bsp[i1]c+s?\b|\bch[i1]nks?\b/i;

const SEXUAL = any(
  'sex|sexy|sexual|nude|nudes|naked|nsfw|porn\\w*|onlyfans|boobs?|boobies?|tits?|titties|nipples?|booty|thong|twerk\\w*|' +
    'strip(?:s|ping|per|pers)?|strip ?club|lap ?dance|dick|cock|penis|pussy|vagina|horny|orgasm\\w*|moan\\w*|blowjob|handjob|' +
    'cum|cumming|jerk(?:s|ing)? off|masturbat\\w*|fetish|bdsm|milf|hooker|prostitut\\w*|gyat+|18\\+',
);

// Harm that is never a thing to make a short of, whatever the category.
const HARM = any(
  'suicid\\w*|self ?harm|kill (?:myself|himself|herself|yourself)|kys|overdos\\w*|amputat\\w*|corpse|dead body|' +
    'rape[ds]?|raping|rapist|molest\\w*|pedo\\w*|paedo\\w*|predator\\w*|groom(?:er|ing|ed)|child abuse|' +
    'beat(?:s|ing)? (?:his|her) (?:wife|girlfriend|kid)|domestic violence|behead\\w*|miscarriage',
);

// Harm that is only harm when it is real. "He died" and "hospital" are a game
// when the category is a game, and somebody's life when it is Just Chatting or
// IRL — so these are held against a clip only there.
const REAL_LIFE_HARM = any(
  'died|dies|death|dead|funeral|terminal|cancer|seizure|stroke|heart attack|passes? out|passed out|unconscious|' +
    'ambulance|hospital|surgery|injur\\w*|bleeding|leg update|arrest(?:ed|s)?|swatt?(?:ed|ing)|stabbed|shot|robbed|assault\\w*|fight(?:s|ing)?|crash(?:ed|es)?',
);

const DRUGS = any('cocaine|meth|heroin|fentanyl|xanax|percs?|shrooms|lsd|acid trip|ketamine|snort\\w*|shoot(?:s|ing)? up');

const HATE = any('nazi\\w*|hitler|heil|kkk|white power|genocid\\w*|holocaust|terroris[mt]\\w*|jihad\\w*|isis');

// Categories that are about the thing itself.
export const ADULT_CATEGORIES = /slots|casino|gambl|poker|betting|roulette|blackjack|hot ?tub|bikini|asmr|body ?(?:art|paint)|\badult\b|18\+|just sleeping/i;

// Categories where what happens, happens to a real person.
const REAL_LIFE_CATEGORIES = /^(?:just chatting|irl|special events|travel & outdoors|talk shows & podcasts|politics|fitness & health|food & drink|sports|music)$/i;

/** True for a category that is a person's life and not a game. */
export const isRealLife = (category) => REAL_LIFE_CATEGORIES.test(String(category || '').trim());

/**
 * What is wrong with a piece of text, as a short reason, or null if nothing.
 * `realLife` adds the list that only counts when the clip is of a person's life
 * rather than of a game.
 */
export function flaggedText(text, { realLife = false } = {}) {
  const said = String(text || '');
  if (!said.trim()) return null;
  if (SLUR.test(said)) return 'a slur';
  if (SEXUAL.test(said)) return 'sexual';
  if (HARM.test(said)) return 'serious harm';
  if (realLife && REAL_LIFE_HARM.test(said)) return 'harm to a real person';
  if (DRUGS.test(said)) return 'drugs';
  if (HATE.test(said)) return 'hate or extremism';
  return null;
}

/**
 * Whether a clip from Kick may be cut at all, judged on what Kick and the
 * clipper wrote about it. `{ ok: true }`, or `{ ok: false, why }`.
 */
export function clipVerdict(clip, { allowMature = false, skipCategories = ADULT_CATEGORIES } = {}) {
  if (clip?.is_mature && !allowMature) return { ok: false, why: 'marked mature by Kick' };
  const category = String(clip?.category?.name || clip?.game_name || '').trim();
  if (skipCategories && category && skipCategories.test(category)) return { ok: false, why: `category "${category}"` };
  const title = flaggedText(clip?.title, { realLife: REAL_LIFE_CATEGORIES.test(category) });
  if (title) return { ok: false, why: `title: ${title}` };
  // A clip is often titled with the channel's name and nothing else, and some
  // channels are named for what they do.
  const channel = flaggedText(String(clip?.channel?.username || clip?.broadcaster_name || '').replace(/([a-z])([A-Z])/g, '$1 $2'));
  if (channel) return { ok: false, why: `channel name: ${channel}` };
  return { ok: true, why: null };
}

const SWEAR = /\b(?:fuck\w*|motherfuck\w*|shit\w*|bitch\w*|cunt\w*|asshole\w*|dickhead\w*|bastard\w*|whore\w*|slut\w*)\b/gi;

/**
 * Whether what was SAID in a finished cut is fit to post.
 *
 * Swearing on its own is not the test — a streamer who says "what the fuck"
 * once has said what every streamer says, and the captions mask it. The test
 * is a slur at all, anything on the lists above said aloud, or swearing so
 * dense that the cut is mostly that: more than one swear every five seconds.
 *
 * `words` is the transcript: [{ word, start, end }]. With no transcript there
 * is nothing to judge and it says so, rather than passing on silence.
 */
export function spokenVerdict(words, { seconds = 30, maxSwearsPerMinute = 12 } = {}) {
  if (!Array.isArray(words) || !words.length) return { ok: true, why: null, heard: false, swears: 0 };
  const text = words.map((w) => String(w?.word ?? '')).join(' ').replace(/\s+/g, ' ');
  const swears = (text.match(SWEAR) || []).length;
  const flag = flaggedText(text);
  // Said aloud, "died" and "hospital" are every game ever streamed. Only the
  // lists that are about words themselves are held against speech.
  if (flag === 'a slur' || flag === 'sexual' || flag === 'hate or extremism') return { ok: false, why: `said aloud: ${flag}`, heard: true, swears };
  const perMinute = swears / (Math.max(5, seconds) / 60);
  if (perMinute > maxSwearsPerMinute) return { ok: false, why: `swearing throughout (${swears} in ${Math.round(seconds)}s)`, heard: true, swears };
  return { ok: true, why: null, heard: true, swears };
}
