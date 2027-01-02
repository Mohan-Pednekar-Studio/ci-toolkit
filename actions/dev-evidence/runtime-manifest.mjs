// Pure advisory comparison of independently authenticated archive/runtime records.
// No provider reads, credentials, queue authority, archive admission, or skip.
// The caller must verify the archive-produced attestation and prospective
// provider observation separately; this helper proves only complete shape,
// exact source/receipt binding and equality of the reviewed public fields.
import {createHash} from 'node:crypto';
import {types} from 'node:util';
const sha=v=>typeof v==='string'&&/^[a-f0-9]{40}$/.test(v);
const digest=v=>typeof v==='string'&&/^sha256:[a-f0-9]{64}$/.test(v);
const id=v=>Number.isSafeInteger(v)&&v>0;
const epoch=v=>typeof v==='string'&&v!=='00000000-0000-0000-0000-000000000000'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v);
const label=v=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(v);
const key=v=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,127}$/.test(v);
const plain=x=>x!==null&&typeof x==='object'&&!types.isProxy(x)&&!Array.isArray(x)&&[Object.prototype,null].includes(Object.getPrototypeOf(x));
// Producer observations are plain JSON-shaped data: reject excess own keys,
// including symbols/nonenumerable fields, and do not invoke accessor values.
const shape=(o,keys)=>plain(o)&&Reflect.ownKeys(o).length===keys.length&&keys.every(k=>{
  const prop=Object.getOwnPropertyDescriptor(o,k);
  return prop?.enumerable===true&&Object.hasOwn(prop,'value');
});
// Arrays must be dense JSON data as well. Array.every omits holes and
// Set iteration can invoke getters; neither is a shape check by itself.
const denseUnique=(a,max,valid)=>{
  if(types.isProxy(a)||!Array.isArray(a)||Object.getPrototypeOf(a)!==Array.prototype||
     a.length<1||a.length>max||Reflect.ownKeys(a).length!==a.length+1)return false;
  const seen=new Set();
  for(let i=0;i<a.length;i++){
    const prop=Object.getOwnPropertyDescriptor(a,String(i));
    if(prop?.enumerable!==true||!Object.hasOwn(prop,'value')||!valid(prop.value)||seen.has(prop.value))return false;
    seen.add(prop.value);
  }
  return true;
};
const keysValid=keys=>denseUnique(keys,200,key);
// Same path syntax as the reviewed source-delta producer.
const path=v=>typeof v==='string'&&v.length>0&&Buffer.from(v,'utf8').toString('utf8')===v&&
  !/[\x00-\x1f\x7f\\]/.test(v)&&v.split('/').every(p=>p&&p!=='.'&&p!=='..'&&p.toLowerCase()!=='.git');
const map=(o,keys,valid)=>shape(o,keys)&&keys.every(k=>valid(o[k]));
const sortedMap=o=>Object.fromEntries(Object.keys(o).sort().map(k=>[k,o[k]]));
const hash=o=>'sha256:'+createHash('sha256').update(JSON.stringify(o)).digest('hex');
const runtimeKeys=['profile','configRevision','signingRevision','toolchain','recipes','dependencies','features'];
const toolchainKeys=['runnerLabel','imageRevision','osVersion','xcodeBuild','sdkBuild'];
const bindingKeys=['runId','attempt','artifactId','digest'];
const validToolchain=o=>shape(o,toolchainKeys)&&toolchainKeys.every(k=>typeof o[k]==='string')&&
  /^(?:xcode-\d+(?:\.\d+)*|macos(?:-[A-Za-z0-9.-]+)?)$/.test(o.runnerLabel)&&
  label(o.imageRevision)&&!/^(?:unknown|latest|default|none|unavailable)$/i.test(o.imageRevision)&&/\d/.test(o.imageRevision)&&
  /^\d+(?:\.\d+){1,3}$/.test(o.osVersion)&&/^\d+[A-Z]\d+[a-z]?$/.test(o.xcodeBuild)&&/^\d+[A-Z]\d+[a-z]?$/.test(o.sdkBuild);
const fields=['kind','role','repository','repositoryId','sourceSha','observedAt','runtime','binding'];
// Exact outputs of source-delta.mjs and receipt-archive.mjs respectively.
// A new producer schema requires an explicit reviewed version, not silent extras.
const sourceFields=['kind','repository','repositoryId','base','head','beforeTree','afterTree','changedPaths','advisoryOnly'];
const receiptFields=['kind','repository','repositoryId','sha','runId','attempt','artifactId','digest','version','build','advisoryOnly'];
const inputFields=['archive','prospective','source','receipt','contract'];

// An explicit reviewed field allowlist, shared by the producer and comparator.
// This does not observe runtime or accept environment dumps.
export function normalizeReviewedRuntime(r,contract) {
  try {
    if(!shape(contract,['repository','repositoryId','profile','recipeKeys','dependencyKeys','featureKeys','maxCandidateAgeMs'])||
      typeof contract.repository!=='string'||!/^[-A-Za-z0-9_.]+\/[-A-Za-z0-9_.]+$/.test(contract.repository)||
      !id(contract.repositoryId)||!label(contract.profile)||!keysValid(contract.recipeKeys)||
      !keysValid(contract.dependencyKeys)||!keysValid(contract.featureKeys)||!id(contract.maxCandidateAgeMs)||
      contract.maxCandidateAgeMs>300000||
      !shape(r,runtimeKeys)||r.profile!==contract.profile||!epoch(r.configRevision)||!epoch(r.signingRevision)||
      !validToolchain(r.toolchain)||!map(r.recipes,contract.recipeKeys,sha)||
      !map(r.dependencies,contract.dependencyKeys,digest)||!map(r.features,contract.featureKeys,v=>typeof v==='boolean'))return null;
    return {profile:r.profile,configRevision:r.configRevision,signingRevision:r.signingRevision,
      toolchain:sortedMap(r.toolchain),recipes:sortedMap(r.recipes),dependencies:sortedMap(r.dependencies),features:sortedMap(r.features)};
  } catch {return null;}
}

export function compareAdvisoryArchiveRuntime(input) {
  try {
    // Validate before destructuring so even throwing accessor inputs fail
    // closed without executing their getter. 'now' is optional.
    if(!plain(input)||!shape(input,Object.hasOwn(input,'now')?[...inputFields,'now']:inputFields))return null;
    const {archive,prospective,source,receipt,contract}=input;
    const now=Object.hasOwn(input,'now')?input.now:Date.now();
    if(!shape(contract,['repository','repositoryId','profile','recipeKeys','dependencyKeys','featureKeys','maxCandidateAgeMs'])||
      typeof contract.repository!=='string'||!/^[-A-Za-z0-9_.]+\/[-A-Za-z0-9_.]+$/.test(contract.repository)||
      !id(contract.repositoryId)||!label(contract.profile)||!keysValid(contract.recipeKeys)||!keysValid(contract.dependencyKeys)||
      !keysValid(contract.featureKeys)||!id(contract.maxCandidateAgeMs)||contract.maxCandidateAgeMs>300000||!id(now))return null;
    const identity=x=>x?.repository===contract.repository&&x.repositoryId===contract.repositoryId;
    if(!shape(source,sourceFields)||source.kind!=='reviewed-source-delta-v1'||source.advisoryOnly!==true||!identity(source)||
      !sha(source.base)||!sha(source.head)||source.base===source.head||!sha(source.beforeTree)||!sha(source.afterTree)||
      source.beforeTree===source.afterTree||!denseUnique(source.changedPaths,599,path)||
      !shape(receipt,receiptFields)||receipt.kind!=='legacy-dev-receipt-content-v1'||receipt.advisoryOnly!==true||!identity(receipt)||
      receipt.sha!==source.base||typeof receipt.version!=='string'||!/^\d{1,9}\.\d{1,9}\.\d{1,9}$/.test(receipt.version)||
      typeof receipt.build!=='string'||!/^[1-9]\d{0,14}$/.test(receipt.build)||!id(receipt.runId)||!id(receipt.attempt)||!id(receipt.artifactId)||!digest(receipt.digest))return null;
    const validRuntime=r=>normalizeReviewedRuntime(r,contract)!==null;
    const valid=(x,role,sourceSha)=>shape(x,fields)&&x.kind==='archive-runtime-observation-v1'&&x.role===role&&
       identity(x)&&x.sourceSha===sourceSha&&id(x.observedAt)&&x.observedAt<=now&&validRuntime(x.runtime);
    if(!valid(archive,'archived',source.base)||!valid(prospective,'prospective',source.head)||
      !shape(archive.binding,bindingKeys)||!bindingKeys.every(k=>archive.binding[k]===receipt[k])||
      prospective.binding!==null||now-prospective.observedAt>contract.maxCandidateAgeMs||
      prospective.observedAt<archive.observedAt)return null;
    const before=hash(normalizeReviewedRuntime(archive.runtime,contract)),after=hash(normalizeReviewedRuntime(prospective.runtime,contract));
    if(before!==after)return null;
    return Object.freeze({kind:'archive-runtime-fields-equal-v1',repository:contract.repository,
      repositoryId:contract.repositoryId,base:source.base,head:source.head,receiptArtifactId:receipt.artifactId,
      receiptDigest:receipt.digest,runtimeFieldDigest:before,observedAt:prospective.observedAt,advisoryOnly:true});
  } catch {return null;}
}
