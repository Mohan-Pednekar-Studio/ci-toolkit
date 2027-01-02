// Neutral, pure parser of caller-injected Apple CLI observations. No commands,
// files, network, queue authority, signing, or binary-format implementation.
const IDENTITY = ['sourceSha', 'scheme', 'configuration', 'destination',
  'sdkName', 'selectedSDK', 'bundleId', 'binaryPath'];
const SDK_PLATFORMS = Object.freeze({
  macosx: ['MACOS', 'MACCATALYST'],
  iphoneos: ['IOS'], iphonesimulator: ['IOSSIMULATOR'],
  appletvos: ['TVOS'], appletvsimulator: ['TVOSSIMULATOR'],
  xros: ['VISIONOS'], xrsimulator: ['VISIONOSSIMULATOR'],
  watchos: ['WATCHOS'], watchsimulator: ['WATCHOSSIMULATOR'],
});
const ARCH = /^(?:arm64|arm64e|arm64_32|x86_64|x86_64h)$/;
const require = (ok, reason) => { if (!ok) throw new Error('Compile evidence rejected: ' + reason); };
const scalar = (v, limit) => typeof v === 'string' && v.length > 0 && v.length <= limit &&
  /^[\x20-\x7e]+$/.test(v) && v.trim() === v;

function data(value, fields) {
  require(value && typeof value === 'object' && !Array.isArray(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value)), 'data object');
  const keys = Reflect.ownKeys(value);
  require(keys.length === fields.length && fields.every(k => keys.includes(k)), 'exact fields');
  const result = Object.create(null);
  for (const key of fields) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    require(descriptor?.enumerable && Object.hasOwn(descriptor, 'value'), 'own data field');
    result[key] = descriptor.value;
  }
  return result;
}
function array(value, max) {
  require(Array.isArray(value) && value.length > 0 && value.length <= max &&
    Reflect.ownKeys(value).length === value.length + 1, 'bounded array');
  return Array.from({ length: value.length }, (_, i) => {
    const d = Object.getOwnPropertyDescriptor(value, String(i));
    require(d?.enumerable && Object.hasOwn(d, 'value'), 'dense data array');
    return d.value;
  });
}
function version(value) {
  require(typeof value === 'string' &&
    /^(?:0|[1-9][0-9]{0,4})\.(?:0|[1-9][0-9]{0,4})(?:\.(?:0|[1-9][0-9]{0,4}))?$/.test(value), 'version');
  const parts = value.split('.').map(Number);
  return parts.length === 2 ? parts.concat(0).join('.') : parts.join('.');
}
function lines(text, max) {
  require(typeof text === 'string' && text.length <= max &&
    !/[^\x09\x0a\x20-\x7e]/.test(text), 'bounded ASCII command output');
  return (text.endsWith('\n') ? text.slice(0, -1) : text).split('\n');
}
function command(value) {
  const result = data(value, ['exitCode', 'stdout', 'stderr']);
  require(result.exitCode === 0 && result.stderr === '', 'command failed or diagnostic');
  return result.stdout;
}
function architectures(output, expected) {
  const rows = lines(output, 160);
  require(rows.length === 1, 'one lipo line');
  const names = rows[0].trim().split(/[ \t]+/);
  require(names.every(n => ARCH.test(n)) && new Set(names).size === names.length &&
    names.length === expected.length && expected.every(n => names.includes(n)), 'exact lipo architecture set');
  return names.sort();
}
function buildVersion(output, path, expected) {
  const rows = lines(output, 8192);
  require(rows[0] === path + ' (architecture ' + expected.arch + '):', 'exact vtool path/arch header');
  const field = (index, regex) => {
    const match = rows[index]?.match(regex);
    require(match, 'exact vtool row');
    return match[1];
  };
  field(1, /^Load command (0|[1-9][0-9]{0,5})$/);
  field(2, /^[ \t]+cmd (LC_BUILD_VERSION)$/);
  // Apple vtool itself emits "Incorrect size" for a malformed load command.
  // Don't reproduce its binary size calculation: reject any diagnostic.
  field(3, /^[ \t]+cmdsize ([1-9][0-9]{0,7})$/);
  const platform = field(4, /^[ \t]+platform ([A-Z]+)$/);
  const minos = version(field(5, /^[ \t]+minos (\S+)$/));
  const sdk = version(field(6, /^[ \t]+sdk (\S+)$/));
  const tools = Number(field(7, /^[ \t]+ntools (0|[1-9][0-9]?)$/));
  require(tools <= 16 && rows.length === 8 + tools * 2, 'exact terminal tool records');
  const seen = new Set();
  for (let i = 0; i < tools; i++) {
    const tool = field(8 + i * 2, /^[ \t]+tool (CLANG|SWIFT|LD)$/);
    require(!seen.has(tool), 'duplicate build tool');
    seen.add(tool);
    version(field(9 + i * 2, /^[ \t]+version (\S+)$/));
  }
  require(platform === expected.platform && minos === expected.minos && sdk === expected.sdk,
    'wrong slice platform, deployment minimum or embedded SDK');
  return Object.freeze({ arch: expected.arch, platform, minos, sdk });
}
function identity(raw) {
  const i = data(raw, IDENTITY);
  require(typeof i.sourceSha === 'string' && /^[a-f0-9]{40}$/.test(i.sourceSha) &&
    scalar(i.scheme, 128) && scalar(i.configuration, 64) && scalar(i.destination, 256) &&
    typeof i.sdkName === 'string' && Object.hasOwn(SDK_PLATFORMS, i.sdkName) &&
    typeof i.bundleId === 'string' && i.bundleId.length <= 255 &&
    /^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(i.bundleId) &&
    typeof i.binaryPath === 'string' && i.binaryPath.length <= 512 && !i.binaryPath.startsWith('-') &&
    i.binaryPath.split('/').every(p => /^[A-Za-z0-9_.-]+$/.test(p) && p !== '.' && p !== '..'),
  'exact reviewed identity and safe relative executable');
  i.selectedSDK = version(i.selectedSDK);
  return i;
}
function validTime(v) { return Number.isSafeInteger(v) && v > 0; }

/** Pure advisory check. The caller independently authenticates source, build,
 * plist, fresh output and timestamps. This function cannot prove those facts
 * from text, run a native command, or grant scheduling/distribution. */
export function validateCompileObservation(contract, observation, timeWindow) {
  const expected = data(contract, ['identity', 'slices']);
  const seen = data(observation, ['identity', 'build', 'lipo', 'vtool']);
  const clock = data(timeWindow, ['notBeforeMs', 'notAfterMs', 'nowMs', 'maxAgeMs']);
  const i = identity(expected.identity), measured = identity(seen.identity);
  require(IDENTITY.every(k => i[k] === measured[k]), 'identity mismatch');
  const slices = array(expected.slices, 5).map(raw => {
    const s = data(raw, ['arch', 'platform', 'minos', 'sdk']);
    require(typeof s.arch === 'string' && ARCH.test(s.arch) &&
      SDK_PLATFORMS[i.sdkName].includes(s.platform), 'reviewed slice labels');
    return { arch: s.arch, platform: s.platform, minos: version(s.minos), sdk: version(s.sdk) };
  });
  const archs = slices.map(s => s.arch);
  require(new Set(archs).size === archs.length &&
    slices.every(s => s.platform === slices[0].platform && s.minos === slices[0].minos &&
      s.sdk === slices[0].sdk), 'conflicting reviewed slices');
  const build = data(seen.build, ['exitCode', 'freshOutput', 'sourceUnchanged',
    'signingAllowed', 'signingRequired', 'startedAtMs', 'finishedAtMs', 'observedAtMs']);
  require(build.exitCode === 0 && build.freshOutput === true && build.sourceUnchanged === true &&
    build.signingAllowed === false && build.signingRequired === false, 'caller compile assertions');
  const { startedAtMs, finishedAtMs, observedAtMs } = build;
  const { notBeforeMs, notAfterMs, nowMs, maxAgeMs } = clock;
  require([startedAtMs, finishedAtMs, observedAtMs, notBeforeMs, notAfterMs, nowMs, maxAgeMs].every(validTime) &&
    maxAgeMs <= 86400000 && notBeforeMs <= startedAtMs && startedAtMs <= finishedAtMs &&
    finishedAtMs <= observedAtMs && observedAtMs <= notAfterMs && notAfterMs <= nowMs &&
    nowMs - finishedAtMs <= maxAgeMs, 'stale or inconsistent caller timestamps');
  const actualArchs = architectures(command(seen.lipo), archs);
  const records = array(seen.vtool, 5).map(r => data(r, ['arch', 'result']));
  require(records.length === actualArchs.length &&
    records.every(r => actualArchs.includes(r.arch)) &&
    new Set(records.map(r => r.arch)).size === records.length, 'one observation per exact slice');
  const actualSlices = actualArchs.map(arch => buildVersion(
    command(records.find(r => r.arch === arch).result), i.binaryPath, slices.find(s => s.arch === arch)));
  return Object.freeze({ kind: 'apple-compile-observation-v1',
    ...i, slices: Object.freeze(actualSlices), startedAtMs, finishedAtMs, observedAtMs,
    signingAllowed: false, signingRequired: false, callerAssertionsAuthenticated: false,
    toolEvidenceVerified: true, compileOnly: true, deliveryVerified: false });
}
