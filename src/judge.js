import { VERBS, NOUN_IN_NAMES, GENERIC, WEAK, STOP, ENGLISH } from './words.js';

export const NAME_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const MAX_NAME = 64;

const VERB_FORMS = new Map();
const put = (form, base) => VERB_FORMS.has(form) || VERB_FORMS.set(form, base);
for (const v of VERBS) put(v, v);
for (const v of VERBS) {
  const e = v.endsWith('e');
  const y = /[^aeiou]y$/.test(v);
  const doubled = /^[^aeiou]*[aeiou][bdgmnprt]$/.test(v) ? v + v.at(-1) : v;
  const root = e ? v.slice(0, -1) : doubled;
  put(y ? v.slice(0, -1) + 'ies' : /(s|sh|ch|x|z)$/.test(v) ? v + 'es' : v + 's', v);
  put(root + 'ing', v);
  put((y ? v.slice(0, -1) + 'i' : root) + 'ed', v);
  for (const end of ['er', 'or']) put((y ? v.slice(0, -1) + 'i' : root) + end, v);
}
put('writing', 'write');
put('built', 'build');

const words = (s) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
// "notes" and "note" count as one word, as do "review", "reviewing" and "reviewer".
const norm = (w) => VERB_FORMS.get(w) ?? w.replace(/ies$/, 'y').replace(/([^s])s$/, '$1');

export function splitName(name) {
  return words(name.replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1 $2'));
}

const nameVerb = (w) => {
  const v = VERB_FORMS.get(w);
  return v && !NOUN_IN_NAMES.has(v) ? v : undefined;
};

export function isEnglish(text) {
  const w = words(text);
  // "Deploy applications." has no common words, but it opens with an English action.
  if (VERB_FORMS.has(w[0]) && !(/er$/.test(w[0]) && !VERBS.includes(w[0]))) return true;
  return w.filter((x) => ENGLISH.has(x)).length / w.length >= 0.08;
}

const fluff = (t) => GENERIC.has(norm(t)) || STOP.has(t);

// level: clear | unclear | vague | unknown
export function judge(name, description) {
  const tokens = splitName(name);
  const verb = tokens.find(nameVerb);
  const nouns = tokens.filter((t) => t !== verb && !fluff(t) && (verb || !WEAK.has(norm(t))));
  if (!nouns.length && !verb) return { level: 'vague', reason: 'every word in the name would fit any skill' };
  if (!description) return { level: 'unknown', reason: 'no description to compare the name with' };
  if (!nouns.length) return { level: 'vague', reason: `says "${verb}" but not what it works on` };
  if (!isEnglish(description)) {
    return verb
      ? { level: 'clear', reason: 'names an action and a subject (description does not look like English, so not compared)' }
      : { level: 'unknown', reason: 'description does not look like English, so it cannot be compared with the name' };
  }
  const described = new Set(words(description).map(norm));
  const joined = words(description).join('');
  const shared = nouns.some((n) => described.has(norm(n)) || (n.length > 4 && joined.includes(n)));
  if (verb) {
    return shared || described.has(verb)
      ? { level: 'clear', reason: 'names an action and a subject' }
      : { level: 'unclear', reason: 'none of its words appear in the description' };
  }
  if (!shared) return { level: 'vague', reason: 'none of its words appear in the description' };
  return { level: 'unclear', reason: `names a topic ("${nouns.join(' ')}") but not what the skill does with it` };
}

const LEAD = /^(use (this|the|it)( skill)?|this skill( should be used)?|use|a skill|an? \w+ that|helps?( you| users?)?|guide for|guidance for|tools? for|toolkit for|how to)\b[\s:,]*/i;
const SKIP = new Set(['a', 'an', 'the', 'your', 'any', 'all', 'and', 'or', 'new', 'existing', 'this', 'one', 'high',
  'quality', 'high-quality', 'effective', 'production', 'ready', 'professional', 'comprehensive', 'own', 'custom', 'clear', 'more', 'multiple']);

// A verb counts only where a sentence puts an action: "to draft", not "a substantive draft".
const BEFORE_VERB = new Set(['to', 'when', 'for', 'by', 'that', 'which', 'involve', 'involves', 'involving', 'requires']);
const LIST = new Set([',', 'and', 'or', '&']);

// Finds the first "verb + object" in the first sentence: { first, last, object }.
// first and last differ for lists such as "stage, commit, and open a pull request".
function findAction(description) {
  let sentence = description.split(/[.!?:;\n](?:\s|$)/)[0];
  for (let i = 0; i < 3; i++) sentence = sentence.trim().replace(LEAD, '');
  const parts = (sentence.match(/[\p{L}\p{N}]+(?:[.'’][\p{L}\p{N}]+)*|[^\s\p{L}\p{N}-]/gu) ?? []).map((w) => w.toLowerCase());
  // "-er" words in a sentence are people or things ("user", "browser"), not actions.
  const verbAt = (i) => (/(er|or)$/.test(parts[i]) && !VERBS.includes(parts[i]) ? undefined : VERB_FORMS.get(parts[i]));
  for (let i = 0; i < parts.length; i++) {
    const first = verbAt(i);
    if (!first || (i > 0 && !BEFORE_VERB.has(parts[i - 1]))) continue;
    let last = first;
    let j = i + 1;
    for (; j < parts.length; j++) {
      if (LIST.has(parts[j])) continue;
      if (!LIST.has(parts[j - 1]) || !verbAt(j)) break;
      if (parts[j - 1] === 'and') last = verbAt(j);
    }
    while (SKIP.has(parts[j]) || /['’]s$/.test(parts[j])) j++;
    const object = [];
    for (; j < parts.length && object.length < 3; j++) {
      if (!/^[a-z0-9]+$/.test(parts[j]) || STOP.has(parts[j])) break;
      object.push(parts[j]);
    }
    if (object.length) return { first, last, object };
  }
  return null;
}

// Builds a clearer name only from words already in the name or description. Null when it cannot.
export function suggest(name, description) {
  if (!description || !isEnglish(description)) return null;
  const action = findAction(description);
  if (!action) return null;
  const described = new Set(words(description).map(norm));
  const tokens = splitName(name);
  const strong = tokens.filter((t) => !fluff(t) && !WEAK.has(norm(t)));
  const topic = strong.length ? tokens.filter((t) => !fluff(t)) : [];
  // A name that already has the right topic keeps it and gains the action: "pdf" becomes "create-pdf".
  const keep = !tokens.some(nameVerb) && topic.length && topic.every((t) => described.has(norm(t)))
    && !(topic.length === 1 && VERB_FORMS.has(topic[0]));
  const object = action.object.map(norm);
  // "release" + "Write release notes" gives write-release-notes, not write-release.
  const words3 = !keep || topic.every((t) => object.includes(norm(t))) ? action.object : topic;
  const candidate = [keep ? action.first : action.last, ...words3].join('-');
  const ok = candidate !== name && candidate.length <= MAX_NAME && NAME_RE.test(candidate)
    && judge(candidate, description).level === 'clear';
  return ok ? candidate : null;
}
