import test from 'node:test';
import assert from 'node:assert/strict';
import {compareAdvisoryArchiveRuntime as compare} from './runtime-manifest.mjs';
const now=1800000000000,repo='example/game',base='a'.repeat(40),head='b'.repeat(40),dig='sha256:'+'c'.repeat(64);
function fixture(){
 const contract={repository:repo,repositoryId:4,profile:'internal',recipeKeys:['caller','archive'],dependencyKeys:['swift-lock'],featureKeys:['ads','sync'],maxCandidateAgeMs:60000};
 const source={kind:'reviewed-source-delta-v1',advisoryOnly:true,repository:repo,repositoryId:4,base,head,beforeTree:'c'.repeat(40),afterTree:'d'.repeat(40),changedPaths:['docs/readme.md']};
 const receipt={kind:'legacy-dev-receipt-content-v1',advisoryOnly:true,repository:repo,repositoryId:4,sha:base,runId:10,attempt:1,artifactId:7,digest:dig,version:'1.2.3',build:'42'};
 const runtime={profile:'internal',configRevision:'12345678-1234-1234-1234-123456789abc',signingRevision:'87654321-1234-1234-1234-123456789abc',
 toolchain:{runnerLabel:'xcode-27',imageRevision:'image-2027-01-01',osVersion:'27.1',xcodeBuild:'27A9275',sdkBuild:'27A123'},
 recipes:{caller:'d'.repeat(40),archive:'e'.repeat(40)},dependencies:{'swift-lock':'sha256:'+'f'.repeat(64)},features:{ads:false,sync:false}};
 const archive={kind:'archive-runtime-observation-v1',role:'archived',repository:repo,repositoryId:4,sourceSha:base,observedAt:now-100000,runtime,binding:{runId:10,attempt:1,artifactId:7,digest:dig}};
 const prospective={...archive,role:'prospective',sourceSha:head,observedAt:now-1000,runtime:structuredClone(runtime),binding:null};
 return {archive,prospective,source,receipt,contract,now};
}
test('equal independently supplied public runtime fields bind to exact reviewed source and receipt',()=>{
 const f=fixture(),r=compare(f);
 assert.equal(r?.kind,'archive-runtime-fields-equal-v1');assert.equal(r?.advisoryOnly,true);assert.equal(r?.receiptArtifactId,7);
 f.prospective.runtime.recipes={archive:'e'.repeat(40),caller:'d'.repeat(40)};
 assert.deepEqual(compare(f),r);
});
test('missing, unrecognized or drifted runtime inputs never produce equality',()=>{
 for(const mutate of [
  f=>delete f.prospective.runtime.toolchain.imageRevision,
  f=>{f.archive.runtime.toolchain.imageRevision='latest';f.prospective.runtime.toolchain.imageRevision='latest';},
  f=>f.prospective.runtime.toolchain.xcodeBuild='27A9999',
  f=>f.prospective.runtime.toolchain.sdkBuild='27A9999',
  f=>f.prospective.runtime.configRevision='22345678-1234-1234-1234-123456789abc',
  f=>f.prospective.runtime.signingRevision='97654321-1234-1234-1234-123456789abc',
  f=>f.prospective.runtime.features.ads=true,
  f=>f.prospective.runtime.recipes.archive='a'.repeat(40),
  f=>f.prospective.runtime.dependencies['swift-lock']='sha256:'+'a'.repeat(64),
  f=>f.prospective.runtime.extra='unreviewed',
  f=>f.prospective.runtime.configRevision='raw-secret-not-a-revision',
  f=>delete f.archive.runtime.features.sync,
  f=>f.contract.featureKeys.push('unknown')
 ]){const f=fixture();mutate(f);assert.equal(compare(f),null);}
});
test('stale, cross-repo, wrong source, wrong receipt and missing bindings fail closed',()=>{
 for(const mutate of [
  f=>f.prospective.observedAt=now-60001,f=>f.prospective.observedAt=now+1,
  f=>f.prospective.repository='other/game',f=>f.archive.repositoryId=5,
  f=>f.archive.sourceSha=head,f=>f.prospective.sourceSha=base,
  f=>f.archive.binding.attempt=2,f=>f.archive.binding.digest='sha256:'+'d'.repeat(64),
  f=>f.receipt.sha=head,f=>f.receipt.advisoryOnly=false,
  f=>f.source.advisoryOnly=false,f=>delete f.source.changedPaths,f=>f.prospective.binding={runId:10},
  f=>delete f.archive.binding
 ]){const f=fixture();mutate(f);assert.equal(compare(f),null);}
 assert.equal(compare({}),null);assert.equal(compare({prospective:{runtime:{toolchain:{runnerLabel:'xcode-27'}}}}),null);
});

test('identical malformed values are not a valid runtime or receipt observation',()=>{
  for(const [field,value] of [
    ['runnerLabel',['xcode-27']],['osVersion',[27.1]],['osVersion',27.1],
    ['xcodeBuild',['27A9275']],['sdkBuild',['27A123']],['imageRevision',['image-2027-01-01']]
  ]){
    const f=fixture();
    f.archive.runtime.toolchain[field]=value;
    f.prospective.runtime.toolchain[field]=structuredClone(value);
    assert.equal(compare(f),null,field+':'+JSON.stringify(value));
  }
  for(const [field,value] of [['version',['1.2.3']],['build',42],['build',['42']]]){
    const f=fixture();f.receipt[field]=value;
    assert.equal(compare(f),null,field+':'+JSON.stringify(value));
  }
});
test('producer proof schemas reject unknown own fields and accessor substitutions',()=>{
  for(const proof of ['source','receipt']){
    for(const extra of [
      o=>{o.extra='unknown';},
      o=>{Object.defineProperty(o,'extra',{value:'hidden'});},
      o=>{o[Symbol('unknown')]='hidden';}
    ]){
      const f=fixture();extra(f[proof]);
      assert.equal(compare(f),null,proof);
    }
  }
  for(const [proof,field] of [['source','kind'],['receipt','version']]){
    const f=fixture();let reads=0;const v=f[proof][field];
    Object.defineProperty(f[proof],field,{enumerable:true,get(){reads++;return v;}});
    assert.equal(compare(f),null,proof);assert.equal(reads,0,'must not invoke accessor');
  }
  // Real producer output may be frozen. Field order does not alter equality.
  const f=fixture();const expected=compare(f);
  f.source=Object.freeze(Object.fromEntries(Object.entries(f.source).reverse()));
  f.receipt=Object.freeze(Object.fromEntries(Object.entries(f.receipt).reverse()));
  assert.deepEqual(compare(f),expected);
});
