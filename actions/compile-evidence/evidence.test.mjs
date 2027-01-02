import test from 'node:test';
import assert from 'node:assert/strict';
import { validateCompileObservation as validate } from './evidence.mjs';

// Synthetic text shaped after Apple's open-source cctools printers; not a
// real Xcode/SDK transcript or a device/build/receipt claim.
const path = 'DerivedData/Build/Products/Release/Example.app/Contents/MacOS/Example';
const identity = { sourceSha: 'a'.repeat(40), scheme: 'Example', configuration: 'Release',
  destination: 'generic/platform=macOS', sdkName: 'macosx', selectedSDK: '27.1',
  bundleId: 'example.neutral.app', binaryPath: path };
const slice = (arch = 'arm64', platform = 'MACOS', minos = '26.0', sdk = '27.1') =>
  ({ arch, platform, minos, sdk });
const cmd = stdout => ({ exitCode: 0, stdout, stderr: '' });
function printed(s, p = path) {
  return [p + ' (architecture ' + s.arch + '):', 'Load command 9',
    '      cmd LC_BUILD_VERSION', '  cmdsize 32', ' platform ' + s.platform,
    '    minos ' + s.minos, '      sdk ' + s.sdk, '   ntools 1',
    '     tool LD', '  version 1230.1', ''].join('\n');
}
const clock = { notBeforeMs: 1000, notAfterMs: 3000, nowMs: 3200, maxAgeMs: 1500 };
const build = { exitCode: 0, freshOutput: true, sourceUnchanged: true,
  signingAllowed: false, signingRequired: false, startedAtMs: 1100,
  finishedAtMs: 2300, observedAtMs: 2400 };
function fixture(slices = [slice()], selectedIdentity = identity) {
  const contract = { identity: { ...selectedIdentity }, slices: slices.map(s => ({ ...s })) };
  const observed = { identity: { ...selectedIdentity }, build: { ...build },
    lipo: cmd(slices.map(s => s.arch).reverse().join(' ') + '\n'),
    vtool: [...slices].reverse().map(s => ({ arch: s.arch, result: cmd(printed(s, selectedIdentity.binaryPath)) })) };
  return [contract, observed, { ...clock }];
}
function rejects(change, regex = /Compile evidence rejected/) {
  const f = fixture();
  change(...f);
  assert.throws(() => validate(...f), regex);
}
function text(change) {
  rejects((_, o) => { o.vtool[0].result.stdout = change(o.vtool[0].result.stdout); });
}

test('thin and universal: exact observed slices, normalized versions, no delivery claim', () => {
  const single = validate(...fixture());
  assert.deepEqual(single.slices, [{ arch: 'arm64', platform: 'MACOS', minos: '26.0.0', sdk: '27.1.0' }]);
  assert.equal(single.callerAssertionsAuthenticated, false);
  assert.equal(single.toolEvidenceVerified, true);
  assert.equal(single.compileOnly, true);
  assert.equal(single.deliveryVerified, false);
  assert.equal(single.signingAllowed, false);
  assert.equal(single.signingRequired, false);
  const f = fixture([slice(), slice('x86_64', 'MACOS', '26.0.0', '27.1.0')]);
  f[1].identity.selectedSDK = '27.1.0';
  const fat = validate(...f);
  assert.deepEqual(fat.slices.map(s => s.arch), ['arm64', 'x86_64']);
  assert.ok(Object.isFrozen(fat) && Object.isFrozen(fat.slices) && Object.isFrozen(fat.slices[0]));
  f[1].vtool[0].result.stdout = 'changed after parse';
  assert.equal(fat.slices[1].sdk, '27.1.0');
});
test('reviewed Apple platform labels and distinct selected/embedded SDK are explicit', () => {
  for (const [sdkName, platform] of [
    ['macosx', 'MACCATALYST'], ['appletvsimulator', 'TVOSSIMULATOR'],
    ['xrsimulator', 'VISIONOSSIMULATOR'], ['watchsimulator', 'WATCHOSSIMULATOR'],
    ['iphonesimulator', 'IOSSIMULATOR'],
  ]) {
    const f = fixture([slice('arm64', platform, '26.0', '27.0')], { ...identity, sdkName });
    assert.equal(validate(...f).slices[0].platform, platform);
    assert.equal(validate(...f).selectedSDK, '27.1.0');
    assert.equal(validate(...f).slices[0].sdk, '27.0.0');
  }
});
test('wrong or ambiguous lipo output and wrong per-slice coverage fail closed', () => {
  for (const raw of ['', 'arm64 arm64\n', 'arm64 x86_64\n', 'arm64e\n', 'arm64\nx86_64\n',
    'Architectures: arm64\n', 'arm64\n\n', 'arm64\0\n'])
    rejects((_, o) => { o.lipo.stdout = raw; });
  rejects((_, o) => { o.lipo.exitCode = 1; });
  rejects((_, o) => { o.lipo.stderr = 'warning'; });
  rejects((_, o) => { o.vtool.push(structuredClone(o.vtool[0])); });
  rejects((_, o) => { o.vtool[0].arch = 'x86_64'; });
  rejects((_, o) => { o.vtool[0].result.exitCode = 1; });
  rejects((_, o) => { o.vtool[0].result.stderr = 'warning'; });
  let f = fixture([slice(), slice('x86_64')]);
  f[1].vtool.pop(); assert.throws(() => validate(...f));
  f = fixture([slice(), slice('x86_64')]);
  f[1].vtool[0].result.stdout = printed(slice('arm64'));
  assert.throws(() => validate(...f));
});
test('vtool path, label, strict record shape and exact min/embedded SDK are mandatory', () => {
  for (const [a,b] of [
    [path, 'Elsewhere/' + path], ['architecture arm64', 'architecture x86_64'],
    [' (architecture arm64)', ''], ['LC_BUILD_VERSION', 'LC_VERSION_MIN_MACOSX'],
    ['cmdsize 32', 'cmdsize 32 Incorrect size'], ['platform MACOS', 'platform 1'],
    ['platform MACOS', 'platform macos'], ['platform MACOS', 'platform MACCATALYST'],
    ['platform MACOS', 'platform MACOS\n platform MACOS'], ['minos 26.0', 'minos 25.0'],
    ['minos 26.0', 'minos 026.0'], ['minos 26.0', 'minos 26.0\n minos 26.0'],
    ['sdk 27.1', 'sdk 27.0'], ['sdk 27.1', 'sdk n/a'],
    ['sdk 27.1', 'sdk 27.1 trailing'], ['sdk 27.1', 'sdk 27.1\n sdk 27.1'],
    ['ntools 1', 'ntools 2'], ['ntools 1', 'ntools 17'], ['ntools 1', 'ntools -1'],
    ['tool LD', 'tool UNKNOWN'], ['version 1230.1', 'version 1230.1 bad'],
    ['    minos 26.0\n', ''],
  ]) text(s => s.replace(a,b));
  text(s => s + 'Load command 10\n      cmd LC_BUILD_VERSION\n');
  text(s => s.replace('ntools 1','ntools 2') + '     tool LD\n  version 1230.1\n');
  text(s => s + '\n');
  text(s => s.slice(0, 12));
  text(s => s + 'x'.repeat(9000));
  const f = fixture();
  f[1].vtool[0].result.stdout = printed(slice()).replace('ntools 1','ntools 0')
    .replace('     tool LD\n  version 1230.1\n','');
  assert.equal(validate(...f).slices[0].arch, 'arm64');
});
test('expected policy is exact data, no architecture/platform/identity guesses', () => {
  rejects(c => { c.slices.push(slice()); });
  rejects(c => { c.slices.push(slice('x86_64','MACCATALYST')); });
  rejects(c => { c.slices.push(slice('x86_64','MACOS','25.0')); });
  rejects(c => { c.slices.push(slice('x86_64','MACOS','26.0','27.0')); });
  rejects(c => { c.slices[0].platform = 'IOS'; });
  rejects(c => { c.slices[0].arch = 'armv7'; });
  rejects(c => { c.slices = []; });
  rejects(c => { c.slices = Array(1); });
  rejects(c => { c.identity.binaryPath = '../App'; });
  rejects(c => { c.identity.binaryPath = '/tmp/App'; });
  for (const unsafe of ['-arch', '-show-build', '-output/Example']) {
    const paired = fixture([slice()], { ...identity, binaryPath: unsafe });
    assert.throws(() => validate(...paired), /safe relative executable/);
    rejects((_, o) => { o.identity.binaryPath = unsafe; o.vtool[0].result.stdout = printed(slice(), unsafe); },
      /safe relative executable/);
  }
  assert.equal(validate(...fixture([slice()], { ...identity, binaryPath: 'output/-Example' })).binaryPath,
    'output/-Example');
  rejects(c => { c.identity.sdkName = 'guess'; });
  rejects(c => { c.identity.sourceSha = 'a'.repeat(39); });
  for (const key of Object.keys(identity))
    rejects((_, o) => { o.identity[key] += 'x'; });
  rejects((_, o) => { o.identity.extra = true; });
  rejects((_, o) => { delete o.identity.bundleId; });
  rejects(c => { Object.defineProperty(c.identity, 'scheme', { enumerable: true, get() { throw Error('getter executed'); } }); });
  rejects(c => { Object.setPrototypeOf(c.identity, { unknown: true }); });
});
test('compile assertions and trusted external freshness window are required; no delivery elevation', () => {
  for (const [key,value] of [['exitCode',1], ['freshOutput',false], ['sourceUnchanged',false],
    ['signingAllowed',true], ['signingRequired',true], ['startedAtMs',900],
    ['finishedAtMs',1099], ['observedAtMs',3100], ['observedAtMs',2299]])
    rejects((_,o) => { o.build[key] = value; });
  rejects((_,o) => { o.build.deliveryVerified = true; });
  rejects((_,o) => { o.deliveryVerified = true; });
  rejects((_,o) => { delete o.build.freshOutput; });
  rejects((_,__,w) => { w.nowMs = 10000; });
  rejects((_,__,w) => { w.nowMs = 2900; });
  rejects((_,__,w) => { w.maxAgeMs = 0; });
  rejects((_,__,w) => { w.maxAgeMs = 86400001; });
});
