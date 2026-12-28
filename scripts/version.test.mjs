import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { findSection, nextVersion, setBadges, setVersion } from './version.mjs';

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

  const dotnet = (version) => `<LangVersion>6.0.0</LangVersion>\n<Version>${version}</Version>\n<X Version="6.0.0" />`;
  assert.equal(setVersion(dotnet('6.0.0'), '6.0.0', '6.0.1'), dotnet('6.0.1'));

  const pom = (version, plugin) =>
    `<artifactId>x</artifactId>\n<version>${version}</version>\n<version>${plugin}</version>`;
  assert.equal(setVersion(pom('6.0.0', '6.0.0'), '6.0.0', '6.0.1'), pom('6.0.1', '6.0.0'));
});

test('the Java client has the version of the emulator, also in its documentation and the example', () => {
  const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  const { version } = JSON.parse(read('package.json'));
  for (const file of ['java-client/pom.xml', 'java-client/README.md', 'examples/java/pom.xml']) {
    const [, found] = read(file).match(/<artifactId>zpl-printer-client<\/artifactId>\s*<version>([^<]+)</);
    assert.equal(found, version, file);
    assert.notEqual(setVersion(read(file), version, '99.0.0'), read(file));
  }
});

test('the badges in the README get the new version', () => {
  const badges = (version) =>
    ['release', 'npm', 'PyPI', 'VS%20Code']
      .map((name) => `<img src="https://img.shields.io/badge/${name}-v${version}-blue" alt="${name}">`)
      .join('\n');
  assert.equal(setBadges(badges('6.2.0'), '6.10.1'), badges('6.10.1'));
  assert.throws(() => setBadges(badges('6.2.0').replace('/npm-', '/other-'), '6.10.1'), /no npm badge/);
});
