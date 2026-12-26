import assert from 'node:assert/strict';
import test from 'node:test';
import { findSection, nextVersion, setBadge, setVersion } from './version.mjs';

test('the changelog decides the next version', () => {
  assert.equal(nextVersion('6.1.2', '### Fixed\n- A bug.'), '6.1.3');
  assert.equal(nextVersion('6.1.2', '### Fixed\n- A bug.\n\n### Added\n- A feature.'), '6.2.0');
  assert.equal(nextVersion('6.1.2', '### Added\n- A feature.\n\n### Removed\n- A setting.'), '7.0.0');
  assert.equal(nextVersion('6.1.2', '### Changed\n- **Breaking:** Another reply.'), '7.0.0');
  assert.equal(nextVersion('6.1.2', ''), null);
  assert.equal(nextVersion('6.1.2', '### Fixed'), null);
});

test('a section ends at the next version', () => {
  const changelog = '# Changelog\n\n## Unreleased\n\n### Fixed\n- New.\n\n## 6.0.0\n\n- Old.\n';
  assert.equal(findSection(changelog, 'Unreleased'), '### Fixed\n- New.');
  assert.equal(findSection(changelog, '6.0.0'), '- Old.');
  assert.equal(findSection(changelog, '6.0'), '');
});

test('only the version of the package itself changes', () => {
  const lock = '"version": "6.0.0" "version": "6.0.0" "version": "6.0.0"';
  assert.equal(setVersion(lock, '6.0.0', '6.0.1', 2), '"version": "6.0.1" "version": "6.0.1" "version": "6.0.0"');
  assert.throws(() => setVersion(lock, '5.0.0', '6.0.1'));

  const project = (version) => `[project]\nname = "x"\nversion = "${version}"\npython-version = "6.0.0"\n`;
  assert.equal(setVersion(project('6.0.0'), '6.0.0', '6.0.1'), project('6.0.1'));
});

test('the badge in the README gets the new version', () => {
  const badge = (version) => `<img src="https://img.shields.io/badge/release-v${version}-blue" alt="Latest release">`;
  assert.equal(setBadge(badge('6.2.0'), '6.10.1'), badge('6.10.1'));
  assert.throws(() => setBadge('No badge', '6.10.1'));
});
