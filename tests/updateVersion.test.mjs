import assert from 'node:assert/strict';
import test from 'node:test';
import { compareBuilds, compareVersions } from '../src/updateVersion.ts';

test('compares semantic versions in the expected order', () => {
  assert.equal(compareVersions('1.0.31', '1.0.29'), 1);
  assert.equal(compareVersions('1.0.9', '1.0.31'), -1);
  assert.equal(compareVersions('1.0.31', '1.0.31'), 0);
});

test('uses the Lab build number for equal semantic versions', () => {
  assert.ok(
    compareBuilds(
      { version: '1.0.31', buildId: 39 },
      { version: '1.0.31', buildId: 38 },
    ) > 0,
  );
});

test('sorts the newest Lab release first', () => {
  const releases = [
    { version: '1.0.29', buildId: 37 },
    { version: '1.0.31', buildId: 38 },
    { version: '1.0.31', buildId: 39 },
  ];
  releases.sort((left, right) => compareBuilds(right, left));
  assert.deepEqual(releases[0], { version: '1.0.31', buildId: 39 });
});
