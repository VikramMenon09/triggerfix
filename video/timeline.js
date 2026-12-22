// Shared by the picture (scene.js) and the sound (audio.mjs). 100 beats a minute: a beat is 0.6 s, a bar 2.4 s.
(globalThis.window ?? globalThis).TL = {
  end: 38.4,
  drops: [0.3, 0.6, 0.9, 1.2, 1.5],   // keys land on their hooks
  question: 4.8,
  list: 9.6,
  wipe: 12.0,                          // descriptions leave the list
  term: 14.4,
  typed: [14.7, 15.9],
  lines: 16.2, lineGap: 0.24,
  relabel: 21.6,
  flips: [22.8, 23.4, 24.0, 24.6],     // tags turn over
  approve: 25.8,
  undo: 28.8, undoTyped: [29.1, 30.3], undoLines: 30.6,
  logo: 33.6,
};
