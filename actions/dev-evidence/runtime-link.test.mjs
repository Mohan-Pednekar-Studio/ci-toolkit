import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {deflateRawSync} from 'node:zlib';
import {encodeArchiveRuntimeRecord,linkArchiveRuntimeRecord as link} from './runtime-link.mjs';
import {compareAdvisoryArchiveRuntime as compare} from './runtime-manifest.mjs';
import {observeLegacyDevReceipt} from './receipt-archive.mjs';
import {observeDevBaseline} from './evidence.mjs';
const now=1800000000000,repo='example/game',sha='a'.repeat(40),head='b'.repeat(40);
const iso=x=>new Date(x).toISOString();
const hash=b=>'sha256:'+createHash('sha256').update(b).digest('hex');
function crc32(bytes){let n=0xffffffff;for(const x of bytes){n^=x;for(let i=0;i<8;i++)n=(n>>>1)^((n&1)?0xedb88320:0)}return(n^0xffffffff)>>>0;}
function zip(body,name='archive-runtime.json') {
  const n=Buffer.from(name),raw=deflateRawSync(body),crc=crc32(body);
  const local=Buffer.alloc(30);local.writeUInt32LE(0x04034b50);local.writeUInt16LE(20,4);local.writeUInt16LE(8,8);
  local.writeUInt32LE(crc,14);local.writeUInt32LE(raw.length,18);local.writeUInt32LE(body.length,22);local.writeUInt16LE(n.length,26);
  const l=Buffer.concat([local,n,raw]),central=Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50);central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);central.writeUInt16LE(8,10);
  central.writeUInt32LE(crc,16);central.writeUInt32LE(raw.length,20);central.writeUInt32LE(body.length,24);central.writeUInt16LE(n.length,28);
  const c=Buffer.concat([central,n]),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(1,8);end.writeUInt16LE(1,10);end.writeUInt32LE(c.length,12);end.writeUInt32LE(l.length,16);
  return Buffer.concat([l,c,end]);
}
function fixture(){
 const contract={repository:repo,repositoryId:4,profile:'internal',recipeKeys:['caller','archive'],dependencyKeys:['swift-lock'],featureKeys:['ads','sync'],maxCandidateAgeMs:60000};
 const runtime={profile:'internal',configRevision:'12345678-1234-1234-1234-123456789abc',signingRevision:'87654321-1234-1234-1234-123456789abc',
 toolchain:{runnerLabel:'xcode-27',imageRevision:'image-2027-01-01',osVersion:'27.1',xcodeBuild:'27A9275',sdkBuild:'27A123'},
 recipes:{caller:'d'.repeat(40),archive:'e'.repeat(40)},dependencies:{'swift-lock':'sha256:'+'f'.repeat(64)},features:{ads:false,sync:false}};
 const record={kind:'archive-runtime-record-v1',repository:repo,repositoryId:4,sourceSha:sha,runId:10,attempt:2,archiveJobId:8,observedAt:now-100000,runtime};
 const archiveZip=zip(encodeArchiveRuntimeRecord(record,contract));
 const receiptZip=zip(Buffer.from(JSON.stringify({repo,sha,version:'1.2.3',build:'42',run_id:'10'},null,2)+'\n'),'dev-receipt.json');
 const baseline={kind:'dev-baseline-metadata-v1',repository:repo,repositoryId:4,sha,runId:10,attempt:2,archiveJobId:8,distributionJobId:9,artifactId:7,digest:hash(receiptZip),advisoryOnly:true};
 const artifact=(id,name,created,bytes)=>({id,name,created_at:iso(created),expired:false,expires_at:iso(now+100000),digest:hash(bytes),size_in_bytes:bytes.length,workflow_run:{id:10,head_sha:sha,head_branch:'main',repository_id:4,head_repository_id:4}});
 const archiveMetadata=artifact(6,'dev-archive-runtime-2-8',now-90000,archiveZip);
 const receiptMetadata=artifact(7,'dev-receipt',now-50000,receiptZip);
 const receipt=observeLegacyDevReceipt({baseline,bytes:receiptZip,artifact:receiptMetadata,now});
 assert.equal(receipt?.build,'42');
 const job=(id,start,end)=>({id,run_id:10,run_attempt:2,head_sha:sha,head_branch:'main',status:'completed',conclusion:'success',started_at:iso(start),completed_at:iso(end)});
 const input={baseline,receipt,archiveZip,artifacts:{total_count:2,artifacts:[archiveMetadata,receiptMetadata]},archiveJob:{...job(8,now-120000,now-80000),name:'Archive',runner_name:'mac',labels:['xcode-27']},distributionJob:{...job(9,now-70000,now-40000),name:'Distribute',runner_name:'linux',labels:['ubuntu-latest']},contract,now};
 const metadata={id:4,full_name:repo,private:false};
 const run={id:10,workflow_id:55,path:'.github/workflows/dev.yml',event:'workflow_dispatch',head_sha:sha,head_branch:'main',repository:metadata,head_repository:metadata,run_attempt:2,display_title:'macq:grant',status:'completed',conclusion:'success'};
 const verified=observeDevBaseline({repository:repo,branch:'main',metadata,last:{repository:repo,conclusion:'success',devReceipt:true,runId:10,sha,slot:sha},run,
   jobs:{total_count:2,jobs:[input.archiveJob,input.distributionJob]},artifacts:input.artifacts,latest:{total_count:1,workflow_runs:[run]},
   contract:{repository:repo,repositoryId:4,workflowId:55,workflowPath:run.path,archiveJob:'Archive',distributionJob:'Distribute',archiveRunnerLabels:['xcode-27'],distributionRunnerLabels:['ubuntu-latest']},now});
 assert.deepEqual(verified,baseline);
 input.baseline=verified;
 return {input,record,runtime};
}
function replaceZip(input,body,name){
 input.archiveZip=zip(Buffer.from(body),name);
 const art=input.artifacts.artifacts[0];art.digest=hash(input.archiveZip);art.size_in_bytes=input.archiveZip.length;
}
test('noncircular archive record + independently validated receipt compose with runtime comparison',()=>{
 const {input,record,runtime}=fixture(), result=link(input);
 assert.equal(result?.kind,'archive-runtime-receipt-link-v1'); assert.equal(result?.advisoryOnly,true);
 assert.equal(result?.archiveDigest,hash(input.archiveZip));assert.equal(result?.receiptArtifactId,7);
 assert.equal(result?.archiveJobId,8);assert.equal(result?.distributionJobId,9);
 assert.notEqual(result.archiveArtifactId,result.receiptArtifactId);
 assert.equal(Object.hasOwn(record,'binding'),false);
 const prospective={...result.observation,role:'prospective',sourceSha:head,observedAt:now-100,runtime,binding:null};
 const source={kind:'reviewed-source-delta-v1',advisoryOnly:true,repository:repo,repositoryId:4,base:sha,head,beforeTree:'c'.repeat(40),afterTree:'d'.repeat(40),changedPaths:['notes.md']};
 assert.equal(compare({archive:result.observation,prospective,source,receipt:input.receipt,contract:input.contract,now})?.kind,'archive-runtime-fields-equal-v1');
});
test('strict producer permits only reviewed public fields; no self-binding, arbitrary metadata or unknown inputs',()=>{
 for(const edit of [r=>r.receiptId=7,r=>r.runtime.secret='no',r=>r.runtime.features.extra=true,r=>r.runtime.recipes.archive='main',
 r=>r.runtime.configRevision='secret',r=>r.runtime.toolchain.imageRevision='latest',r=>delete r.archiveJobId,r=>r.observedAt=0,r=>r.attempt='2']){
  const {input,record}=fixture();edit(record);assert.equal(encodeArchiveRuntimeRecord(record,input.contract),null);
 }
 const {input,record}=fixture(); let getters=0;
 Object.defineProperty(record,'runtime',{enumerable:true,get(){getters++;throw Error();}});
 assert.equal(encodeArchiveRuntimeRecord(record,input.contract),null);assert.equal(getters,0);
});
test('cross repo/run/attempt/digest and duplicate or incomplete artifact list fail closed',()=>{
 for(const edit of [
  x=>x.baseline.attempt=1,x=>x.baseline.distributionJobId=8,x=>x.receipt={...x.receipt,sha:head},x=>x.receipt={...x.receipt,digest:hash('tampered')},
  x=>x.archiveJob.run_attempt=1,x=>x.archiveJob.conclusion='failure',x=>x.distributionJob.run_attempt=3,
  x=>x.artifacts.artifacts[0].workflow_run.repository_id=9,x=>x.artifacts.artifacts[0].workflow_run.head_sha=head,
  x=>x.artifacts.artifacts[0].name='dev-archive-runtime-1-8',x=>x.artifacts.artifacts[0].expired=true,
  x=>x.artifacts.artifacts[0].digest=hash('different'),x=>x.archiveZip=Buffer.concat([x.archiveZip,Buffer.from('x')]),
  x=>x.artifacts.artifacts[1].digest=hash('different receipt'),x=>x.artifacts.total_count++,
  x=>{x.artifacts.artifacts.push({...x.artifacts.artifacts[0],id:100});x.artifacts.total_count++;},
  x=>{x.artifacts.artifacts.push({...x.artifacts.artifacts[1],id:100});x.artifacts.total_count++;},
  x=>x.artifacts.truncated=true,x=>x.artifacts.incomplete_results=true
 ]){const {input}=fixture();edit(input);assert.equal(link(input),null,String(edit));}
});
test('reject old-attempt archive timestamps, overlapping archive/distributor, future or self-asserted receipt links',()=>{
 for(const edit of [
  x=>x.artifacts.artifacts[0].created_at=iso(now-130000),
  x=>x.artifacts.artifacts[0].created_at=iso(now-75000),
  x=>x.artifacts.artifacts[1].created_at=iso(now-130000),
  x=>x.distributionJob.started_at=iso(now-100000),
  x=>x.archiveJob.completed_at=iso(now+10000),
  x=>x.artifacts.artifacts[0].created_at='not-a-date'
 ]){const {input}=fixture();edit(input);assert.equal(link(input),null,String(edit));}
 for(const edit of [
  r=>r.observedAt=now-130000,r=>r.observedAt=now-80000,r=>r.sourceSha=head,r=>r.archiveJobId=9,r=>r.attempt=1
 ]){const {input,record}=fixture();edit(record);replaceZip(input,encodeArchiveRuntimeRecord(record,input.contract));assert.equal(link(input),null);}
 const {input,record}=fixture();const good=encodeArchiveRuntimeRecord(record,input.contract).toString();
 replaceZip(input,good.replace('"runId": 10','"runId": 10, "runId": 10'));assert.equal(link(input),null);
 replaceZip(input,good,'../archive-runtime.json');assert.equal(link(input),null);
 replaceZip(input,good.replace('"runId": 10','"runId": 10, "receiptArtifactId": 7'));assert.equal(link(input),null);
});
test('artifact arrays and provider fields reject getters, proxies, holes and malformed timestamps',()=>{
 for(const edit of [
   x=>delete x.artifacts.artifacts[1],
   x=>{x.artifacts.artifacts.extra=true;},
   x=>{x.artifacts.artifacts[0].created_at=[iso(now-90000)];},
   x=>{x.archiveJob.started_at='2027-02-30T00:00:00Z';}
 ]){const {input}=fixture();edit(input);assert.equal(link(input),null);}
 for(const [pick,key] of [
   [x=>x.artifacts,'artifacts'],[x=>x.artifacts.artifacts,'0'],
   [x=>x.artifacts.artifacts[0],'name'],[x=>x.artifacts.artifacts[0],'workflow_run'],
   [x=>x.artifacts.artifacts[0].workflow_run,'id'],[x=>x.archiveJob,'started_at']
 ]){
   const {input}=fixture(),o=pick(input); let getters=0;
   Object.defineProperty(o,key,{enumerable:true,get(){getters++;throw Error('getter');}});
   assert.equal(link(input),null);assert.equal(getters,0);
 }
 const {input}=fixture(),r=link(input);
 assert.ok(Object.isFrozen(r.observation.runtime.recipes));assert.ok(Object.isFrozen(r.observation.binding));
});
