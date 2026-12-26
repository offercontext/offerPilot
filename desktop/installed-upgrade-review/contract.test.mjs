import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { pin, verifyBuildMetadata, verifyBytes, frozenArchive, verifySameArchive } from './contract.mjs';

function metadata() {
  const { candidate: c, old: o } = pin;
  return [
    { repository: { full_name: pin.repository }, id: c.runId, run_attempt: c.attempt, head_branch: c.branch,
      head_sha: c.source, path: '.github/workflows/desktop-windows.yml', event: 'push', status: 'completed', conclusion: 'success' },
    { id: c.artifactId, name: c.artifactName, size_in_bytes: c.artifactSize, digest: 'sha256:' + c.zipSha256,
      expired: false, expires_at: '2027-01-08T14:57:03Z',
      workflow_run: { id: c.runId, head_sha: c.source, head_branch: c.branch } },
    { tag_name: o.tag, draft: false, assets: [{ name: o.filename, digest: 'sha256:' + o.sha256,
      browser_download_url: 'https://github.com/' + pin.repository + '/releases/download/' + o.tag + '/' + o.filename }] },
    o.source, Date.parse('2026-12-26T06:00:00Z'),
  ];
}
test('exact metadata accepted (fixture only)', () => verifyBuildMetadata(...metadata()));
for (const [name, change] of [
  ['different attempt', x => { x[0].run_attempt = 2; }],
  ['failed gate', x => { x[0].conclusion = 'failure'; }],
  ['different head', x => { x[1].workflow_run.head_sha = 'other'; }],
  ['wrong artifact ID', x => { x[1].id++; }],
  ['wrong ZIP digest', x => { x[1].digest = 'sha256:other'; }],
  ['expired flag', x => { x[1].expired = true; }],
  ['expired timestamp', x => { x[4] = Date.parse('2027-01-09'); }],
  ['wrong old tag source', x => { x[3] = 'other'; }],
  ['duplicate old asset', x => { x[2].assets.push(x[2].assets[0]); }],
  ['wrong old URL', x => { x[2].assets[0].browser_download_url = 'https://example.test'; }],
]) {
  test(name + ' rejected', () => { const data = metadata(); change(data); assert.throws(() => verifyBuildMetadata(...data)); });
}
test('hash changed bytes rejected, correct bytes accepted', () => {
  const bytes = Buffer.from('synthetic');
  const sha = createHash('sha256').update(bytes).digest('hex');
  verifyBytes(bytes, sha);
  assert.throws(() => verifyBytes(Buffer.from('modified'), sha));
});
const fixture = { resumeTitle: 'Upgrade QA Synthetic', jd: '合成 JD 只读 20261226', skill: '合成技能标记 20261226' };
const row = () => ({
  id: 21, application_id: 3, resume_id: 7, resume_title: fixture.resumeTitle,
  jd_version_id: 5, jd_version_number: 1, material_kit_id: null,
  resume_snapshot: { skills: [fixture.skill] }, jd_snapshot: fixture.jd, material_snapshot: null,
  note: '', source_kind: 'ui', submitted_at: '2026-12-26T05:00:00Z', created_at: '2026-12-26T05:01:00Z',
  source_states: { resume: 'current', jd: 'current', material: 'missing' },
});
const capture = rows => frozenArchive(rows, 3, 21, fixture);
test('archive compares frozen fields, excluding derived state and client annotation', () => {
  verifySameArchive(capture([row()]), capture([{ ...row(), workspaceScope: 'test-scope', source_states: { resume: 'changed' } }]));
});
test('missing, duplicate and wrong-record archives rejected', () => {
  for (const rows of [[], [row(), row()], [{ ...row(), id: 22 }], [{ ...row(), application_id: 4 }]]) {
    assert.throws(() => capture(rows));
  }
});
test('JD and résumé evidence cannot silently change', () => {
  assert.throws(() => capture([{ ...row(), jd_snapshot: 'modified' }]));
  assert.throws(() => capture([{ ...row(), resume_snapshot: { skills: [] } }]));
  assert.throws(() => verifySameArchive(capture([row()]), capture([{ ...row(), resume_snapshot: { skills: [fixture.skill, 'unexpected'] } }])));
});
test('identity and timestamp changes rejected even with matching original text', () => {
  assert.throws(() => verifySameArchive(capture([row()]), capture([{ ...row(), resume_id: 8 }])));
  assert.throws(() => verifySameArchive(capture([row()]), capture([{ ...row(), submitted_at: '2026-12-26T05:02:00Z' }])));
});
