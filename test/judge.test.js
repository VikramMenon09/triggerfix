import test from 'node:test';
import assert from 'node:assert/strict';
import { judge, suggest } from '../src/judge.js';

const level = (n, d) => judge(n, d).level;

test('clear names pass', () => {
  assert.equal(level('write-release-notes', 'Write release notes from merged pull requests.'), 'clear');
  assert.equal(level('gh-fix-ci', 'Use when a user asks to debug or fix failing GitHub PR checks.'), 'clear');
  assert.equal(level('webapp-testing', 'Toolkit for interacting with and testing local web applications.'), 'clear');
  assert.equal(level('skill-creator', 'Guide for creating effective skills. Use this when users want to create a skill.'), 'clear');
});

test('vague and unclear names are flagged with a reason', () => {
  const vague = judge('yeet', 'Use when the user explicitly asks to commit, push, and open a GitHub pull request.');
  assert.deepEqual([vague.level, vague.reason], ['vague', 'none of its words appear in the description']);
  assert.equal(level('my-helper-tool', 'Convert CSV files to JSON for the import job.'), 'vague');
  assert.equal(level('review', 'Review the pull requests for bugs.'), 'vague');
  assert.equal(level('release', 'Write release notes from merged pull requests.'), 'unclear');
  assert.equal(level('pdf', 'Use when tasks involve reading, creating, or reviewing PDF files.'), 'unclear');
});

test("suggests the rename OpenAI's docs give as their example", () => {
  assert.equal(suggest('release', 'Write release notes from merged pull requests.'), 'write-release-notes');
});

test('suggestions use only words from the name or description, and pass the same check', () => {
  for (const [name, text, want] of [
    ['falcon', 'Deploy the payments service to staging and run its smoke tests.', 'deploy-payments-service'],
    ['yeet', 'Use only when the user explicitly asks to stage, commit, push, and open a GitHub pull request.', 'open-github-pull-request'],
    ['brand-guidelines', "Applies Anthropic's official brand colors to any artifact, following the guidelines.", 'apply-brand-guidelines'],
    ['pdf', 'Use when tasks involve reading, creating, or reviewing PDF files where layout matters.', 'read-pdf-files'],
  ]) {
    assert.equal(suggest(name, text), want);
    assert.equal(level(want, text), 'clear');
  }
});

test('no guess when the description gives no action', () => {
  assert.equal(suggest('nudge', 'After you give a substantive answer or draft that the user may act on.'), null);
  assert.equal(suggest('aspnet', 'Build ASP.NET Core web applications using the current guidance for it.'), null);
});

test('descriptions in other languages are not guessed at', () => {
  for (const text of ['プルリクエストからリリースノートを書く。', 'Schreibt Versionshinweise aus zusammengeführten Pull Requests.', 'Redacta notas de versión a partir de cambios fusionados.', 'يكتب ملاحظات الإصدار']) {
    assert.equal(level('falcon', text), 'unknown');
    assert.equal(suggest('falcon', text), null);
    assert.equal(level('write-notes', text), 'clear');
  }
  assert.equal(level('my-helper', 'Schreibt Versionshinweise.'), 'vague');
});

test('missing description', () => assert.equal(level('falcon', null), 'unknown'));
