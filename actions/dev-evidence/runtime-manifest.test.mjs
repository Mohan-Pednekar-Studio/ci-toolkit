import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {observeReviewedSourceDelta} from './source-delta.mjs';
import {observeLegacyDevReceipt} from './receipt-archive.mjs';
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


test('dense, unique, descriptor-checked arrays reject holes, getters and unreviewed array properties',()=>{
 const selectors=[f=>[f.contract,'recipeKeys'],f=>[f.contract,'dependencyKeys'],f=>[f.contract,'featureKeys'],f=>[f.source,'changedPaths']];
 for(const select of selectors){
  const f=fixture(),[parent,k]=select(f);parent[k]=new Array(1);
  assert.equal(compare(f),null,k+' sparse');
  for(const mutate of [
   a=>{a.extra='unreviewed';},
   a=>{Object.defineProperty(a,'extra',{value:'hidden'});},
   a=>{a[Symbol('unknown')]='hidden';},
   a=>{Object.defineProperty(a,'0',{enumerable:false});},
   a=>{a.push(a[0]);},
   a=>{Object.setPrototypeOf(a,Object.create(Array.prototype));},
  ]){
   const f=fixture(),[parent,k]=select(f);mutate(parent[k]);assert.equal(compare(f),null,k);
  }
  {
   const f=fixture(),[parent,k]=select(f),a=parent[k],v=a[0];let reads=0;
   Object.defineProperty(a,'0',{enumerable:true,get(){reads++;throw Error('accessor');}});
   assert.equal(compare(f),null,k);assert.equal(reads,0);
   Object.defineProperty(parent,k,{value:new Proxy([v],{get(){reads++;throw Error('proxy');}}),enumerable:true});
   assert.equal(compare(f),null,k);assert.equal(reads,0);
  }
 }
 // The old sparse-array hole allowed arbitrary non-SHA runtime field data
 // to hash as an apparent reviewed recipe equality, even with a getter.
 const f=fixture();f.contract.recipeKeys=new Array(1);
 f.archive.runtime.recipes={arbitrary:'not-a-sha'};f.prospective.runtime.recipes={arbitrary:'not-a-sha'};
 assert.equal(compare(f),null);
 let reads=0;Object.defineProperty(f.archive.runtime.recipes,'arbitrary',{enumerable:true,get(){reads++;return 'not-a-sha';}});
 assert.equal(compare(f),null);assert.equal(reads,0);
 for(const changedPaths of [['../escape'],['.git/config'],['a//b'],['a\\b']]){
  const f=fixture();f.source.changedPaths=changedPaths;assert.equal(compare(f),null);
 }
 const sameTree=fixture();sameTree.source.afterTree=sameTree.source.beforeTree;assert.equal(compare(sameTree),null);
});

test('top-level wrapper rejects invalid inputs, unknown fields and accessors without running getters',()=>{
 for(const x of [null,undefined,1,[],{},Object.create({})])assert.equal(compare(x),null);
 for(const key of ['archive','prospective','source','receipt','contract','now']){
  const f=fixture();let reads=0;
  Object.defineProperty(f,key,{enumerable:true,get(){reads++;throw Error('top getter');}});
  assert.equal(compare(f),null,key);assert.equal(reads,0);
 }
 for(const extra of [o=>{o.extra=1;},o=>{Object.defineProperty(o,'extra',{value:1});},o=>{o[Symbol('extra')]=1;}]){
  const f=fixture();extra(f);assert.equal(compare(f),null);
 }
 let reads=0;const proxy=new Proxy(fixture(),{getPrototypeOf(){reads++;throw Error('trap');},get(){reads++;throw Error('trap');}});
 assert.equal(compare(proxy),null);assert.equal(reads,0);
 const f=fixture(),timestamp=Date.now();delete f.now;f.archive.observedAt=timestamp-1000;f.prospective.observedAt=timestamp;
 assert.equal(compare(f)?.kind,'archive-runtime-fields-equal-v1');
});

test('actual source-delta and receipt-archive producer outputs compose with frozen reordered JSON records',()=>{
 const f=fixture();
 const gitHash=(type,bytes)=>createHash('sha1').update(type+' '+bytes.length+'\0').update(bytes).digest('hex');
 const blob=text=>gitHash('blob',Buffer.from(text));
 const anchor={path:'archive.yml',mode:'100644',sha:blob('exact reviewed recipe')};
 const tree=(sha,doc)=>{
  const rows=[{...anchor,type:'blob'},{path:'notes.md',mode:'100644',type:'blob',sha:blob(doc)}];
  const root=gitHash('tree',Buffer.concat(rows.flatMap(e=>[Buffer.from(e.mode+' '+e.path+'\0'),Buffer.from(e.sha,'hex')])));
  return {commit:{sha,tree:{sha:root}},response:{sha:root,truncated:false,tree:rows}};
 };
 f.source=observeReviewedSourceDelta({repository:repo,repositoryId:4,metadata:{id:4,full_name:repo,private:false},base,head,
  before:tree(base,'old'),after:tree(head,'new'),contract:{repository:repo,repositoryId:4,anchors:[anchor],reviewedNonNativePaths:[{path:'notes.md',mode:'100644'}]},
  comparison:{status:'ahead',base_commit:{sha:base},merge_base_commit:{sha:base},behind_by:0,ahead_by:1,total_commits:1,commits:[{sha:head}],files:[{filename:'notes.md',status:'modified'}]}});
 assert.deepEqual(f.source?.changedPaths,['notes.md']);
 // Test-only stored single-entry ZIP of the exact existing five-field jq receipt.
 const bytes=Buffer.from('UEsDBBQAAAAAAAAAIV5s9X+miwAAAIsAAAAQAAAAZGV2LXJlY2VpcHQuanNvbnsKICAicmVwbyI6ICJleGFtcGxlL2dhbWUiLAogICJzaGEiOiAiYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYSIsCiAgInZlcnNpb24iOiAiMS4yLjMiLAogICJidWlsZCI6ICI0MiIsCiAgInJ1bl9pZCI6ICIxMCIKfQpQSwECFAMUAAAAAAAAACFebPV/posAAACLAAAAEAAAAAAAAAAAAAAAgAEAAAAAZGV2LXJlY2VpcHQuanNvblBLBQYAAAAAAQABAD4AAAC5AAAAAAA=','base64');
 const digest='sha256:'+createHash('sha256').update(bytes).digest('hex');
 const baseline={kind:'dev-baseline-metadata-v1',advisoryOnly:true,repository:repo,repositoryId:4,runId:10,attempt:1,sha:base,artifactId:7,digest};
 const artifact={id:7,name:'dev-receipt',expired:false,digest,size_in_bytes:bytes.length,expires_at:new Date(now+1000).toISOString(),workflow_run:{id:10,head_sha:base,head_branch:'main',repository_id:4,head_repository_id:4}};
 f.receipt=observeLegacyDevReceipt({baseline,bytes,artifact,now});
 assert.equal(f.receipt?.digest,digest);assert.ok(Object.isFrozen(f.receipt));
 f.archive.binding.digest=digest;
 const expected=compare(f);assert.equal(expected?.kind,'archive-runtime-fields-equal-v1');
 const freezeReverse=x=>x&&typeof x==='object'?
  Object.freeze(Array.isArray(x)?x.slice().reverse().map(freezeReverse):
   Object.fromEntries(Object.entries(x).reverse().map(([k,v])=>[k,freezeReverse(v)]))):x;
 assert.deepEqual(compare(freezeReverse(f)),expected);
});
