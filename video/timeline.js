// Shared by the picture (scene.js) and the sound (audio.mjs). 100 beats a minute: a beat is 0.6 s, a bar 2.4 s.
(globalThis.window ?? globalThis).TL = {
  end: 38.4,
  list: 0,
  wipe: 4.8,                            // descriptions leave the list
  term: 9.6, typed: [9.9, 10.9], lines: 11.2, lineGap: 0.12,
  names: 16.8, rows: [18.0, 18.6, 19.2, 19.8],   // suggested names appear
  apply: 21.6, applyTyped: [21.9, 23.3], applyLines: 23.6, answer: 26.4,
  undo: 28.8, undoTyped: [29.1, 30.1], undoLines: 30.4,
  logo: 33.6,
};
