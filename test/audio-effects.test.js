const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
const names = [
  'clampRange', 'migrateLegacyEqGains', 'configuredAudioEffects',
  'readAudioEffectsSettings', 'saveAudioEffectsSettings', 'reconnectAudioEffectsGraph',
  'commitAudioEffectsChange', 'togglePlaybackAudioEffects', 'setAudioPreset',
  'resetSmartDjTransition', 'smartDjProgressTick', 'toggleSpatialAudio'
];
const functions = names.map(name => {
  const match = html.match(new RegExp(`^function ${name}\\((?:[^\\n]*\\}$|.*?\\n\\})`, 'ms'));
  assert.ok(match, `Missing ${name}`);
  return match[0];
}).join('\n');
const definitions = html.slice(html.indexOf('var EQ_BANDS ='), html.indexOf('function migrateLegacyEqGains'));

function setup(storedSettings) {
  let stored = storedSettings;
  let nextTrackCallback;
  const context = vm.createContext({
    AUDIO_EFFECTS_STORE_KEY: 'audioEffects',
    localStorage: { getItem: () => stored },
    setPersistentLocalStorageItem: (_, value) => { stored = value; },
    audioEffectsRoute: [],
    audio: { duration: 120, currentTime: 0 },
    audioCtx: { currentTime: 0 },
    playMode: 'list',
    smartDjIncomingFade: false,
    smartDjNextTrackTimer: null,
    clamp01: value => Math.min(1, Math.max(0, value)),
    setTimeout: callback => { nextTrackCallback = callback; return 1; },
    clearTimeout: () => { nextTrackCallback = undefined; },
    applyAudioEffects() {},
    applyStemSeparation() {},
    applySoundFieldEffects() {},
    updateAudioEffectsControls() {},
    showToast() {}
  });
  const nodeNames = [
    'audioEffectsInputNode', 'eqInputNode', 'preampGainNode', 'stemInputNode',
    'stemOutputNode', 'soundFieldInputNode', 'reverbOutputNode', 'spatialPannerNode',
    'orbitStereoPannerNode', 'spatialToneNode', 'masterCompressorNode',
    'masterOutputNode', 'smartDjGainNode', 'gainNode'
  ];
  const edges = new Map();
  for (const name of nodeNames) {
    const param = { cancelScheduledValues() {}, setTargetAtTime() {}, setValueAtTime() {} };
    context[name] = {
      gain: param,
      frequency: param,
      connect(target) {
        assert.ok(!edges.has(name), `${name} already connected`);
        edges.set(name, target);
      },
      disconnect(target) {
        assert.equal(edges.get(name), target, `${name} disconnected wrong destination`);
        edges.delete(name);
      }
    };
  }
  vm.runInContext(`${definitions}\n${functions}\nvar audioEffects = readAudioEffectsSettings();`, context);
  return {
    context,
    direct: () => assert.deepEqual([...edges], [['audioEffectsInputNode', context.gainNode]]),
    connections: name => edges.get(name),
    nextTrackCallback: () => nextTrackCallback
  };
}

test('fresh and unreadable settings default to original audio', () => {
  for (const stored of [undefined, '{']) {
    const { context, direct } = setup(stored);
    assert.equal(context.audioEffects.masterEnabled, false);
    assert.equal(context.audioEffects.outputEnabled, false);
    context.reconnectAudioEffectsGraph();
    direct();
  }
});

test('original audio bypasses every stage and preserves settings on reload', () => {
  const { context, direct, connections } = setup(JSON.stringify({
    enabled: true, preset: 'bass', vocalLevel: 0, environment: 'hall',
    spatialEnabled: true, masterEnabled: true, smartDj: true
  }));
  context.reconnectAudioEffectsGraph();
  assert.equal(connections('audioEffectsInputNode'), context.eqInputNode);
  assert.equal(connections('preampGainNode'), context.stemInputNode);
  assert.equal(connections('stemOutputNode'), context.soundFieldInputNode);
  assert.equal(connections('reverbOutputNode'), context.spatialPannerNode);
  assert.equal(connections('spatialToneNode'), context.masterCompressorNode);
  assert.equal(connections('masterOutputNode'), context.smartDjGainNode);
  context.toggleSpatialAudio();
  assert.equal(connections('reverbOutputNode'), context.masterCompressorNode);
  assert.equal(connections('orbitStereoPannerNode'), undefined);

  context.setAudioPreset('flat');
  direct();
  context.audioEffects = context.readAudioEffectsSettings();
  assert.equal(context.audioEffects.outputEnabled, false);
  assert.equal(context.audioEffects.preset, 'bass');
  assert.equal(context.audioEffects.masterEnabled, true);
  context.togglePlaybackAudioEffects();
  assert.equal(connections('reverbOutputNode'), context.masterCompressorNode);
});

test('smart DJ inserts its filter only during transitions and bypass cancels advance', () => {
  const { context, direct, connections, nextTrackCallback } = setup('{"smartDj":true}');
  context.reconnectAudioEffectsGraph();
  assert.equal(connections('audioEffectsInputNode'), context.smartDjGainNode);
  context.audio.currentTime = 119.7;
  context.smartDjProgressTick();
  assert.equal(connections('audioEffectsInputNode'), context.spatialToneNode);
  assert.equal(typeof nextTrackCallback(), 'function');
  context.togglePlaybackAudioEffects();
  direct();
  assert.equal(nextTrackCallback(), undefined);
  context.togglePlaybackAudioEffects();
  assert.equal(connections('audioEffectsInputNode'), context.smartDjGainNode);
});
