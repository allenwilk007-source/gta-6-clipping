// What kind of moment a viewer said this was.
//
// The only description of a moment this tool ever gets is the title a viewer
// typed when they clipped it. This reads that title for the kinds of moment
// that turn up among the most-watched stream clips on YouTube.
//
// Where the kinds come from, and how far to trust them. On 2 December 2026 the
// 65 streamer-moment Shorts with 200,000 views or more, out of 247 verified
// GTA 6 Shorts found by view-sorted search, sorted by what happens in them:
//
//   kind                                clips   median views
//   ending, or beating the game           7       1.4M
//   bug, glitch or cheat                  3       1.4M
//   a named act of violence              10       980k
//   reacting to another streamer          5       880k
//   real-life event (swatted, a leak)     4       1.9M
//
// That is a list of hits, with no count of the clips of each kind that went
// nowhere — so it says what winners look like, not how likely a kind is to
// win. It earns a small, flat nudge in the ranking and nothing more (see
// titlePoints in evidence.js). The wording below is deliberately about what
// happens rather than about one game: "ending", "final boss" and "clutch" mean
// the same in any category.
//
// `win` is not from that table. GTA has no clutches or aces, so the hits could
// not show one; it is here because with every category watched most games do,
// and it is the same kind of thing as an ending — a result. It is a guess, and
// is weighted like the others only because nothing says to weight it less.
//
// One kind that also appeared among the hits is left out on purpose: sexual
// content. Ranking it up is a way to get a channel restricted, and the tool
// should not go looking for it.

const KINDS = {
  ending: /\b(ending|endings|credits|final (?:boss|mission|level|round)|beat (?:the )?(?:game|boss)|beats (?:the )?(?:game|boss)|finished|finishes|completed?|100%|world record|\bwr\b|speedrun|platinum)\b/i,
  win: /\b(clutch\w*|1v[2-9]|ace\b|victory royale|wins?\b|won\b|champion\w*|first try|no hit|flawless|comeback)\b/i,
  violence: /\b(kill\w*|murder\w*|shoots?|shooting|shot\b|snip\w*|headshot\w*|stab\w*|explo\w*|blows? up|blew up|runs? over|ran over|throws?|threw|punch\w*|knock\w* out|massacre\w*|psycho|evil+|villa?in)\b/i,
  fail: /\b(fail\w*|bug\w*|glitch\w*|cheat\w*|hack\w*|crash\w*|dies\b|died\b|death\w*|rage\w*|ragequit|humbled|chok\w+|thr[eo]w(?:s|n)? (?:the|it)|lost\b|loses\b|scam\w*|trolled|baited)\b/i,
  reallife: /\b(swat\w*|banned?|ban\b|raid\w*|leak\w*|fire alarm|earthquake|police|cops? (?:show|came|at)|mom\b|dad\b|girlfriend|proposal|proposes|cry\w*|cries|tears|donat\w*|gift\w*|breaks? (?:his|her|the)|broke (?:his|her|the))\b/i,
  reaction: /\b(reacts?|reacting|reaction|responds?|calls? out|roasts?|vs\.?|beef|drama|diss\w*)\b/i,
};

/**
 * The kinds a title names, as a list — empty for a title that names none,
 * which is most of them and is not a mark against the moment.
 */
export function themesOf(text) {
  const title = String(text || '');
  if (!title.trim()) return [];
  return Object.entries(KINDS)
    .filter(([, pattern]) => pattern.test(title))
    .map(([kind]) => kind);
}

/**
 * One emoji for a title of this kind, or none.
 *
 * The two that dominate the hits are the crying face and the skull: 27 of the
 * 65 use one or the other. They are used here for the kinds they were used
 * for there, not sprinkled on everything.
 */
export function themeEmoji(kinds = []) {
  if (kinds.includes('violence') || kinds.includes('fail')) return '💀';
  if (kinds.includes('ending') || kinds.includes('reallife')) return '😭';
  if (kinds.includes('win')) return '🔥';
  return '';
}
