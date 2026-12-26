// Offline-only acceptance contract. No network, installation or profile access.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

export const pin = Object.freeze({
  repository: 'offercontext/offerPilot',
  old: Object.freeze({
    tag: 'v0.1.0-desktop.2', version: '0.1.0-desktop.2',
    source: 'bcf357282a6d21dd67348aef40ec8682ffb6589a',
    filename: 'OfferPilot-Desktop-0.1.0-desktop.2-win-x64-setup.exe',
    sha256: '2795513e6794914778655c743ee6e5c1a912c1c2b49b8cb58749afd9a5cafa9d',
  }),
  candidate: Object.freeze({
    version: '0.1.0-desktop.3', source: '98843a4d84ed279d2432016bdc7f49ed57298834',
    branch: 'feat/20261005-windows-desktop-validation', runId: 51800790788, attempt: 1,
    artifactId: 17854983203, artifactSize: 234591535,
    artifactName: 'offerpilot-windows-experimental-validation-98843a4d84ed279d2432016bdc7f49ed57298834-1',
    zipSha256: '052d5fa953514031a68a02330b59948618aa3985724316cf5f1bdbaa5c68a938',
    filename: 'OfferPilot-Desktop-0.1.0-desktop.3-win-x64-setup.exe',
    sha256: 'a3b18d4f5a9b1bacb94286276ad11b6ff5d66c0e9e7efd47be3d8f1b2b5c7958',
  }),
});

export function verifyBuildMetadata(run, artifact, release, tagCommit, now = Date.now()) {
  const { candidate: c, old: o } = pin;
  assert.equal(run.repository?.full_name, pin.repository);
  assert.equal(run.id, c.runId);
  assert.equal(run.run_attempt, c.attempt);
  assert.equal(run.head_branch, c.branch);
  assert.equal(run.head_sha, c.source);
  assert.equal(run.path, '.github/workflows/desktop-windows.yml');
  assert.equal(run.event, 'push');
  assert.equal(run.status, 'completed');
  assert.equal(run.conclusion, 'success');
  assert.equal(artifact.id, c.artifactId);
  assert.equal(artifact.name, c.artifactName);
  assert.equal(artifact.size_in_bytes, c.artifactSize);
  assert.equal(artifact.digest, 'sha256:' + c.zipSha256);
  assert.equal(artifact.workflow_run?.id, c.runId);
  assert.equal(artifact.workflow_run?.head_sha, c.source);
  assert.equal(artifact.workflow_run?.head_branch, c.branch);
  assert.equal(artifact.expired, false);
  assert.ok(Date.parse(artifact.expires_at) > now, 'candidate expired');
  assert.equal(release.tag_name, o.tag);
  assert.equal(release.draft, false);
  assert.equal(tagCommit, o.source);
  const oldAssets = release.assets.filter(x => x.name === o.filename);
  assert.equal(oldAssets.length, 1);
  assert.equal(oldAssets[0].digest, 'sha256:' + o.sha256);
  assert.equal(oldAssets[0].browser_download_url,
    'https://github.com/' + pin.repository + '/releases/download/' + o.tag + '/' + o.filename);
}

export function verifyBytes(bytes, expectedSha256) {
  assert.match(expectedSha256, /^[0-9a-f]{64}$/);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), expectedSha256, 'artifact bytes differ');
}

// Compare frozen fields, not the derived source_states or client workspace scope.
const keys = ['id', 'application_id', 'resume_id', 'resume_title', 'jd_version_id',
  'jd_version_number', 'material_kit_id', 'resume_snapshot', 'jd_snapshot',
  'material_snapshot', 'note', 'source_kind', 'submitted_at', 'created_at'];
export function frozenArchive(rows, applicationId, archiveId, fixture) {
  assert.ok(Array.isArray(rows));
  assert.equal(rows.length, 1, 'expected exactly one synthetic archive; duplicates fail');
  const row = rows[0];
  assert.equal(row.application_id, applicationId);
  assert.equal(row.id, archiveId);
  for (const key of keys) assert.ok(Object.hasOwn(row, key), 'missing archive field: ' + key);
  for (const key of ['id', 'application_id', 'resume_id', 'jd_version_id', 'jd_version_number']) {
    assert.ok(Number.isSafeInteger(row[key]) && row[key] > 0);
  }
  assert.equal(row.resume_title, fixture.resumeTitle);
  assert.equal(row.jd_snapshot, fixture.jd);
  assert.ok(Array.isArray(row.resume_snapshot?.skills) && row.resume_snapshot.skills.includes(fixture.skill),
    'frozen original resume evidence missing');
  assert.equal(row.source_kind, 'ui');
  assert.equal(row.material_kit_id, null);
  assert.equal(row.material_snapshot, null);
  return Object.fromEntries(keys.map(k => [k, row[k]]));
}

export function verifySameArchive(before, after) {
  assert.deepEqual(after, before, 'frozen archive changed');
}
