// Version metadata shared by packaging, the Harness registry, the adapter
// boundary, and the Accounts policy service. Keep each validated release in
// one place so a package cannot silently ship a Harness that its adapter then
// rejects at runtime.

export const HARNESS_VERSION_CATALOG_REVISION = '2026-12-20.1';

function contract(value) {
  return Object.freeze({ ...value, compatibleVersions: Object.freeze(value.compatibleVersions) });
}

// Publisher targets were checked on 2026-12-20 against npm latest, the AgY
// installer manifests, GitHub release tags and PyPI for the OpenHands server.
// Authenticated tasks on individual platforms need separate verification.
// Keep established old lines, but do not admit unexamined intermediate/future
// lines merely because their version number is higher.
export const HARNESS_VERSION_CONTRACTS = Object.freeze({
  codex: contract({ adapterVersion: '1.3', minimumVersion: '0.150.1', targetVersion: '0.179.0',
    compatibleVersions: ['0.150.x', '0.151.x', '0.152.x', '0.153.x', '0.164.0', '0.167.2', '0.179.0'] }),
  claude: contract({ adapterVersion: '1.3', minimumVersion: '2.1.247', targetVersion: '2.1.353',
    compatibleVersions: ['2.1.x'], maximumVersion: '2.1.353' }),
  // The official AgY installer has no version selector and always ships the
  // latest release on the 1.x line (1.5.20 verified on 2026-12-01 via CLI and
  // `agy acp`). Bound compatibility to `1.x` so upstream minor/patch releases
  // do not break installed users while still refusing unreviewed 2.x major
  // releases, prereleases, and unparseable version output.
  agy: contract({ adapterVersion: '1.2', targetVersion: 'latest', observedVersion: '1.6.1',
    compatibleVersions: ['1.x'] }),
  pi: contract({ adapterVersion: '1.2', minimumVersion: '0.84.3', targetVersion: '1.10.0',
    compatibleVersions: ['0.84.x', '1.4.0', '1.10.0'] }),
  // DeepSeek currently publishes only prereleases. Pin the exact npm latest RC.
  'deepseek-harness': contract({ adapterVersion: '1.2', minimumVersion: '0.1.1-rc.2', targetVersion: '0.3.0-rc.4',
    compatibleVersions: ['0.1.1-rc.2', '0.2.1-rc.2', '0.3.0-rc.4'] }),
  'qwen-code': contract({ adapterVersion: '1.2', minimumVersion: '0.22.2', targetVersion: '0.30.6',
    compatibleVersions: ['0.22.x', '0.26.1', '0.30.6'] }),
  opencode: contract({ adapterVersion: '1.2', minimumVersion: '1.18.23', targetVersion: '2.6.4',
    compatibleVersions: ['1.18.x', '1.19.4', '1.19.6', '2.6.4'] }),
  // Kimi 2.x replaced the old openai_legacy provider discriminator with openai.
  // Upgrade old managed installations before writing the new scoped config.
  'kimi-code': contract({ adapterVersion: '1.2', minimumVersion: '2.3.2', targetVersion: '2.10.1',
    compatibleVersions: ['2.3.2', '2.10.1'] }),
  goose: contract({ adapterVersion: '1.2', minimumVersion: '1.47.0', targetVersion: '1.64.0',
    compatibleVersions: ['1.47.x', '1.56.0', '1.64.0'] }),
  openhands: contract({ adapterVersion: '1.2', minimumVersion: '1.15.0', targetVersion: '1.57.0',
    compatibleVersions: ['1.15.x', '1.33.0', '1.57.0'], serviceRuntimeMinimumVersion: '1.42.0',
    serviceRuntimeVersion: '1.73.1', serviceRuntimeVersions: ['1.42.x', '1.58.2', '1.73.1'] }),
  copilot: contract({ adapterVersion: '1.2', minimumVersion: '1.0.81', targetVersion: '1.0.129',
    compatibleVersions: ['1.0.x'], maximumVersion: '1.0.129' }),
  hermes: contract({ adapterVersion: '1.2', minimumVersion: '0.20.6', targetVersion: '1.0.7',
    compatibleVersions: ['0.20.x', '2026.8.x', '0.22.5', '1.0.7'],
    sourceCommit: '364f6582025d4c9c85690e1030924699f175b02d' }),
  cline: contract({ adapterVersion: '1.2', minimumVersion: '3.0.60', targetVersion: '3.0.77',
    compatibleVersions: ['3.0.x'], maximumVersion: '3.0.77' }),
  kilo: contract({ adapterVersion: '1.2', minimumVersion: '7.5.5', targetVersion: '7.10.0',
    compatibleVersions: ['7.x'], maximumVersion: '7.10.0' }),
});

export const CODEX_HARNESS_VERSION_CONTRACT = HARNESS_VERSION_CONTRACTS.codex;
