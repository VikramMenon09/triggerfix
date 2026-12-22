// Word lists behind the name check. English only: see judge.js for what happens with other languages.

export const VERBS = `add address align analyze annotate answer apply architect archive assess assign attach audit author automate
backup benchmark book brainstorm break browse build bootstrap bump calculate capture catalog change check clean click clone
collect comment commit compare compile compose compress configure connect consolidate convert copy coordinate
correct cover crawl create curate customize debug define delegate delete deploy describe design detect develop diagnose
diff discover document download draft draw edit embed enable encrypt enforce estimate evaluate examine execute expand
explain explore export extract fetch file fill filter find finish fix forecast format generate get grade group guide
handle harden host identify implement import improve index init initialize inspect install integrate interview
investigate launch learn lint list load localize log maintain make manage manipulate map measure merge migrate mock model
moderate modernize monitor move navigate normalize open optimize orchestrate organize outline package parse patch plan
polish post predict prepare present prevent preview prioritize process produce profile proofread provision
prototype prune publish pull push query rank read rebase recommend reconcile record redact redesign refactor refine
remove rename render repair replace reply report reproduce research resize resolve restore review revise rewrite
rotate run sanitize scaffold scan schedule scrape search secure send set setup shape share ship simplify simulate
sketch solve sort split stage store stream style submit suggest summarize summarise sync synthesize tag test track
train transcribe transform translate transcode triage trim troubleshoot tune turn uninstall unpack update upgrade upload
validate verify version visualize watch write`.split(/\s+/);

// Verbs in a description, but usually nouns in a name: "release-notes" names a topic, not an action.
export const NOUN_IN_NAMES = new Set(['release', 'document', 'file', 'index', 'log', 'model', 'package', 'patch',
  'profile', 'record', 'report', 'stage', 'store', 'style', 'version', 'post', 'book', 'map', 'set', 'group', 'list',
  'query', 'stream', 'tag', 'comment', 'commit', 'process', 'diff', 'schedule', 'host', 'present', 'author']);

// Words that fit any skill, so they carry no information.
export const GENERIC = new Set(`ai assist assistant auto automation basic best better bot buddy common custom default
do easy expert general good great guru helper help hub kit lib magic main master mega mini misc mode my ninja plus
pro quick simple smart starter stuff suite super thing tool toolkit tooling ultimate ultra util utility v1 v2 v3
wizard x`.split(/\s+/));

// Weak on their own ("codex-app"), but a real subject next to an action ("skill-creator").
export const WEAK = new Set(`agent app base claude code codex core flow new power sample skill system task template unit
work workflow`.split(/\s+/));

export const STOP = new Set(`a an the this that these those and or but nor so yet if then than when whenever while
where which who what how why to of in on at by for from with without into onto over under about across after before
between through during against as is are be been being was were it its your you user users their they them our we i me
my his her any all each every some more most other such only own same not no can could should would will may might must
do does did has have had use uses used using via per etc e g ie eg also just very well new existing one two three
multiple various several high quality effective production ready professional comprehensive based up out`.split(/\s+/));

// How English is recognised. Words that other languages also use ("a", "an", "in", "is", "for") are left out.
export const ENGLISH = new Set(`the to and with when use this that are from by your into before after which how`.split(/\s+/));
