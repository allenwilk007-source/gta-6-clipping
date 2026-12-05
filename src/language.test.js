// node --test src/language.test.js    (or: npm test)
//
// English only — without refusing English. The cases are the real ones from
// the day this was written: four of the ten best candidates were Turkish or
// Portuguese, and the tool had no way to tell.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { autoclipConfig, selectForAutoclip } from './autoclip.js';
import { languageOf, languageVerdict, looksForeign, spokenLanguageVerdict, wantedLanguages } from './language.js';
import { clusterClips } from './moments.js';

const EN = wantedLanguages(['en']);

describe('which languages are wanted', () => {
  test('English unless told otherwise, and * means any', () => {
    assert.deepEqual([...wantedLanguages(['en'])], ['en']);
    assert.deepEqual([...wantedLanguages(['en-GB', 'ES'])], ['en', 'es']);
    assert.equal(wantedLanguages(['*']).size, 0);
    assert.equal(autoclipConfig({}).languages.join(), 'en');
    assert.equal(autoclipConfig({ LANGUAGES: '*' }).languages.join(), '*');
  });
});

describe('what Twitch says decides, when it says', () => {
  test('a moment takes the language most of its clips were broadcast in', () => {
    assert.equal(languageOf([{ language: 'pt-br' }, { language: 'pt' }, { language: 'en' }]), 'pt');
    assert.equal(languageOf([{ language: '' }, {}]), null);
    const [m] = clusterClips([{ id: 'a', broadcaster_id: '1', broadcaster_name: 'alanzoka', video_id: '9', vod_offset: 10, duration: 30, created_at: '2026-12-02T12:00:00Z', language: 'pt', title: 'ELE MATERIALIZOU' }]);
    assert.equal(m.language, 'pt');
  });

  test('a Portuguese stream is refused whatever its title looks like', () => {
    assert.deepEqual(languageVerdict({ language: 'pt', title: 'ELE MATERIALIZOU' }, EN), { ok: false, why: 'broadcast in "pt"' });
    assert.equal(languageVerdict({ language: 'tr', title: 'McGregor sait' }, EN).ok, false);
  });

  test('an English stream is kept whatever its title looks like', () => {
    // A viewer of an English stream can type a title in any language.
    assert.equal(languageVerdict({ language: 'en', title: 'que pasa aqui jajaja' }, EN).ok, true);
    assert.equal(languageVerdict({ language: 'en-gb', title: 'wrong elevator' }, EN).ok, true);
  });

  test('with any language wanted, nothing is refused', () => {
    assert.equal(languageVerdict({ language: 'pt', title: 'não' }, wantedLanguages(['*'])).ok, true);
  });
});

describe('a title, when nothing else says (Kick)', () => {
  test('another script, or words that are not English words', () => {
    for (const title of ['ОБНОВЛЕННАЯ ГТА 6 ПАТЧ 2.0', 'هههههههههههههه', 'Forzando caída de la silla', 'A praia da galeta que isso', 'papaya brasileña', 'TRIPLEX DA TRAGO EXTRAÑO A WARENCITA', 'das ist nicht gut', 'çok güzel bir oyun']) {
      assert.equal(looksForeign(title), true, title);
    }
  });

  test('English is not refused for containing a name, a place or a short word', () => {
    for (const title of ['Gave himself 10 secs, messed up', 'The Last Brick Boy Standing', 'De La Soul on the radio', 'no no no he fell', 'Uma Thurman cameo', 'he said it in jest', 'wrong elevator', 'El Rubio robs the bank', 'kills the sheep', '']) {
      assert.equal(looksForeign(title), false, title);
    }
  });

  test('a title that gives nothing away is let through, on purpose', () => {
    // Turkish, and it does not look it. The transcript catches this one.
    assert.equal(languageVerdict({ title: 'McGregor sait' }, EN).ok, true);
    assert.equal(languageVerdict({ title: 'Forzando caída de la silla' }, EN).why, 'title is not in English');
  });
});

describe('what was said, after the cut', () => {
  test('speech the model could not follow, from a source nothing vouched for, is held back', () => {
    assert.deepEqual(spokenLanguageVerdict({ unclear: true, language: null }, EN), { ok: false, why: 'the speech could not be followed as English' });
  });

  test('the same from a stream Twitch says is English is kept: shouting over gunfire is still English', () => {
    assert.equal(spokenLanguageVerdict({ unclear: true, language: 'en' }, EN).ok, true);
  });

  test('hardly any speech, from a source nothing vouched for, is held back too', () => {
    const said = (n) => Array.from({ length: n }, () => ({ word: 'who', probability: 0.9 }));
    // Real: a Portuguese streamer, and all that was said was the game's line
    // "Who the hell do you think you are?" Another had no speech at all.
    assert.deepEqual(spokenLanguageVerdict({ words: said(8), language: null }, EN), { ok: false, why: 'too little speech to tell the language (8 words)' });
    assert.equal(spokenLanguageVerdict({ words: [], language: null }, EN).ok, false);
    assert.equal(spokenLanguageVerdict({ words: said(20), language: null }, EN).ok, true);
  });

  test('but not when Twitch vouched for it, or when no transcript was made at all', () => {
    assert.equal(spokenLanguageVerdict({ words: [], language: 'en' }, EN).ok, true);
    assert.equal(spokenLanguageVerdict({ words: null, language: null }, EN).ok, true);
    assert.equal(spokenLanguageVerdict({ words: [], language: null }, wantedLanguages(['*'])).ok, true);
  });

  test('a transcript that could not be made is not a pass', () => {
    assert.deepEqual(spokenLanguageVerdict({ failed: true, language: null }, EN), { ok: false, why: 'no transcript could be made, so the language was not checked' });
    assert.equal(spokenLanguageVerdict({ failed: true, language: null, realLife: true }, EN).ok, false);
    // Still fine where Twitch vouched, and where any language is wanted.
    assert.equal(spokenLanguageVerdict({ failed: true, language: 'en' }, EN).ok, true);
    assert.equal(spokenLanguageVerdict({ failed: true, language: null }, wantedLanguages(['*'])).ok, true);
  });

  test('a real-life cut is held to a lower bar, and only just', () => {
    // Real: two English street clips on Kick at 0.56 and 0.51; Spanish at 0.50.
    assert.equal(spokenLanguageVerdict({ unclear: true, confidence: 0.56, realLife: true }, EN).ok, true);
    assert.equal(spokenLanguageVerdict({ unclear: true, confidence: 0.51, realLife: true }, EN).ok, true);
    assert.equal(spokenLanguageVerdict({ unclear: true, confidence: 0.5, realLife: true }, EN).ok, false);
    assert.equal(spokenLanguageVerdict({ unclear: true, confidence: 0.2, realLife: true }, EN).ok, false);
    // A game is still held to the full bar, and so is a cut with no number.
    assert.equal(spokenLanguageVerdict({ unclear: true, confidence: 0.56, realLife: false }, EN).ok, false);
    assert.equal(spokenLanguageVerdict({ unclear: true, realLife: true }, EN).ok, false);
  });

  test('speech it followed is fine, and so is any speech when any language is wanted', () => {
    assert.equal(spokenLanguageVerdict({ unclear: false, language: null }, EN).ok, true);
    assert.equal(spokenLanguageVerdict({ unclear: true, language: null }, wantedLanguages(['*'])).ok, true);
  });
});

describe('the collector', () => {
  const NOW = Date.parse('2026-12-02T12:00:00Z');
  const cfg = { ...autoclipConfig({}), games: ['*'], channels: [], perHour: 50, perChannelPerHour: 50, maxPerPoll: 50, pre: 25, post: 5 };
  const moment = (over) => ({ broadcaster: 'x', vodId: 'v1', offsetSeconds: 1000, reactionOffsetSeconds: 1030, state: 'fresh', opportunity: 5, viewers: 50_000, source: 'clips', firstClipAt: new Date(NOW - 120_000).toISOString(), ...over });

  test('cuts the English ones and counts the rest', () => {
    const { picks, skipped } = selectForAutoclip(
      [
        moment({ id: 'en', broadcaster: 'a', vodId: 'v1', language: 'en', title: 'wrong elevator' }),
        moment({ id: 'pt', broadcaster: 'b', vodId: 'v2', language: 'pt', title: 'ELE MATERIALIZOU' }),
        moment({ id: 'es', broadcaster: 'c', vodId: 'v3', language: null, title: 'Forzando caída de la silla' }),
        moment({ id: 'unknown', broadcaster: 'd', vodId: 'v4', language: null, title: 'The Last Brick Boy Standing' }),
      ],
      { now: NOW, cfg },
    );
    assert.deepEqual(picks.map((m) => m.id).sort(), ['en', 'unknown']);
    assert.equal(skipped.language, 2);
  });

  test('a channel on the list is not exempt: this is about who the shorts are for', () => {
    const { skipped } = selectForAutoclip([moment({ id: 'pt', broadcaster: 'alanzoka', language: 'pt' })], { now: NOW, cfg: { ...cfg, channels: ['alanzoka'] } });
    assert.equal(skipped.language, 1);
  });

  test('LANGUAGES=* turns it off', () => {
    const { picks } = selectForAutoclip([moment({ id: 'pt', language: 'pt' })], { now: NOW, cfg: { ...cfg, languages: ['*'] } });
    assert.equal(picks.length, 1);
  });
});
