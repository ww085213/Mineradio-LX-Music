const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

// Exercise the inline player functions without starting Electron or loading audio.
const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
const player = vm.createContext({ audio: null });
const functions = new Set([
  'cloneLyricLine', 'isNoLyricText', 'normalizeLyricRowText', 'lyricTagTimeToSeconds',
  'finalizeLyricLineDurations', 'parseWordTimedLrcLine', 'parseLyricText',
  'parseCustomLyricText', 'parseLocalLyricText', 'getLyricLineProgress',
]);
for (const match of html.matchAll(/^function (\w+)\([^\n]*\) \{\r?\n[\s\S]*?^\}/gm)) {
  if (functions.has(match[1])) vm.runInContext(match[0], player);
}

for (const row of [
  '[00:01.00]甲[00:01.50]乙[00:03.00]',
  '[00:01.00]<00:01.00>甲<00:01.50>乙<00:03.00>',
]) {
  test('keeps one row with timed words: ' + row, () => {
    const lines = player.parseLocalLyricText(row + '\n[00:01.00]A B\n[00:04.00]下一行');
    assert.equal(lines.length, 2);
    const line = lines[0];
    assert.equal(line.text, '甲乙');
    assert.equal(line.translation, 'A B');
    assert.equal(line.duration, 2);
    assert.deepEqual(Array.from(line.words, w => [w.text, w.t, w.d, w.c0, w.c1]), [
      ['甲', 1, 0.5, 0, 1],
      ['乙', 1.5, 1.5, 1, 2],
    ]);
    assert.equal(player.getLyricLineProgress(line, lines[1], 1.47), 0.5);
  });
}

test('preserves repeated timestamps and ordinary lines', () => {
  const lines = player.parseLocalLyricText('[00:01][00:03]repeat\n[00:02]plain');
  assert.deepEqual(Array.from(lines, l => [l.t, l.text]), [[1, 'repeat'], [2, 'plain'], [3, 'repeat']]);
  assert.ok(lines.every(l => !l.words));
});

test('keeps the line start separate from a single delayed word', () => {
  const lines = player.parseLocalLyricText('[00:01]<00:01.5>word\n[00:02]next');
  assert.equal(lines.length, 2);
  assert.equal(lines[0].t, 1);
  assert.equal(lines[0].words[0].t, 1.5);
  assert.equal(lines[0].words[0].d, 0.5);
});

test('does not apply word offsets from the translation to the main text', () => {
  const [line] = player.parseLocalLyricText('[00:01]ABC\n[00:01]甲[00:02]乙[00:03]');
  assert.equal(line.text, 'ABC');
  assert.equal(line.translation, '甲乙');
  assert.equal(line.words, undefined);
});

test('keeps offsets aligned with normalized text and uses the next row for a missing end', () => {
  const [line] = player.parseCustomLyricText('[00:02]<00:02.250>  A  <00:03>B!\n[00:04]C');
  assert.equal(line.text, 'A B!');
  assert.equal(line.t, 2);
  assert.equal(line.words[0].t, 2.25);
  assert.equal(line.words[1].d, 1);
  for (const word of line.words) assert.equal(line.text.slice(word.c0, word.c1), word.text);
});
