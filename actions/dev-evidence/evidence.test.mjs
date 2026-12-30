import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exactDevGreenWithContract, devEvidenceReader, devReceiptPresent } from './evidence.mjs';

const repo='example/repo', hash='a'.repeat(40);
const contract=Object.freeze({repositoryId:100,devGates:Object.freeze([
  Object.freeze({id:101,path:'.github/workflows/check.yml',event:'push',jobs:Object.freeze(['compile','test'])}),
  Object.freeze({id:102,path:'dynamic/code-scan',event:'dynamic',jobs:Object.freeze(['security'])})
])});
function fixture() {
  const lists=new Map(), jobLists=new Map(), calls=[];
  for (const g of contract.devGates) {
    const metadata={full_name:repo,id:contract.repositoryId};
    const r={workflow_id:g.id,id:g.id+100,path:g.path,event:g.event,
      head_sha:hash,head_branch:'main',repository:{...metadata},head_repository:{...metadata},
      created_at:'2026-01-01T12:00:00Z',run_attempt:1,status:'completed',conclusion:'success'};
    lists.set(g.id,[r]);
    jobLists.set(r.id,g.jobs.map(name=>({name,run_id:r.id,head_sha:hash,head_branch:'main',
      run_attempt:1,status:'completed',conclusion:'success',labels:['ubuntu-latest']})));
  }
  const api={
    runs:async(r,g,b,s)=>{calls.push(['runs',r,g.id,b,s]);const arr=lists.get(g.id);return {total_count:arr.length,workflow_runs:arr};},
    jobs:async(r,id,attempt)=>{calls.push(['jobs',r,id,attempt]);const arr=jobLists.get(id);return {total_count:arr.length,jobs:arr};},
    run:async(r,id)=>{calls.push(['run',r,id]);return [...lists.values()].flat().find(row=>row.id===id);}
  };
  return {lists,jobLists,calls,api,check:()=>exactDevGreenWithContract(repo,'main',hash,api,contract)};
}
test('exact both contracts, all required jobs and final re-read pass in order',async()=>{
  const f=fixture();
  assert.equal(await f.check(),true);
  assert.deepEqual(f.calls,[['runs',repo,101,'main',hash],['jobs',repo,201,1],['run',repo,201],
    ['runs',repo,102,'main',hash],['jobs',repo,202,1],['run',repo,202]]);
  f.lists.get(101)[0].run_attempt=2;
  assert.equal(await f.check(),true,'required jobs from earlier same-SHA attempt count');
});
test('no trusted contract, empty gates, invalid ID, wrong branch or SHA fail before reads',async()=>{
  const f=fixture();
  for(const c of [undefined,{repositoryId:100,devGates:[]},{repositoryId:0,devGates:contract.devGates},
    {repositoryId:100,devGates:[{...contract.devGates[0],jobs:[]}]},
    {repositoryId:100,devGates:[{...contract.devGates[0],jobs:['test','test']}]},
    {repositoryId:100,devGates:[{...contract.devGates[0],id:'101'}]}])
    assert.equal(await exactDevGreenWithContract(repo,'main',hash,f.api,c),false);
  assert.equal(await exactDevGreenWithContract(repo,'feature',hash,f.api,contract),false);
  assert.equal(await exactDevGreenWithContract(repo,'main','abcd',f.api,contract),false);
  assert.deepEqual(f.calls,[]);
});
test('foreign repository metadata or missing actual gate cannot provide proof',async()=>{
  for(const mutate of [
    r=>r.repository.id++,r=>r.head_repository.id++,r=>r.repository.full_name='other/repo',
    r=>r.head_repository.full_name='other/repo',r=>r.head_sha='b'.repeat(40),
    r=>r.path='unreviewed.yml',r=>r.head_branch='other',r=>r.workflow_id++,r=>r.event='pull_request'
  ]){
    const f=fixture();mutate(f.lists.get(101)[0]);assert.equal(await f.check(),false);
  }
});
test('newer queued run blocks and an invalid current attempt cannot be replaced by old success',async()=>{
  const f=fixture(),r=f.lists.get(101)[0];
  f.lists.get(101).push({...r,id:205,created_at:'2026-01-01T13:00:00Z',status:'queued',conclusion:null});
  assert.equal(await f.check(),false); f.lists.get(101).pop();
  f.api.run=async()=>({...r,run_attempt:2,status:'in_progress'});
  assert.equal(await f.check(),false);
});
test('missing, duplicate, skipped, wrong runner, future attempt or foreign source job fail closed',async()=>{
  for (const mutate of [
    j=>j.pop(),j=>j.push({...j[0]}),j=>j[0].conclusion='skipped',j=>j[0].labels=['macos-latest'],
    j=>j[0].run_attempt=2,j=>j[0].head_sha='b'.repeat(40),j=>j[0].run_id++,j=>j[0].head_branch='other'
  ]){
    const f=fixture();mutate(f.jobLists.get(201));assert.equal(await f.check(),false);
  }
});
test('incomplete list and unavailable reads cannot supply proof',async()=>{
  const f=fixture();
  f.api.jobs=async()=>({total_count:2,jobs:[]});assert.equal(await f.check(),false);
  f.api.runs=async()=>({total_count:1,workflow_runs:[]});assert.equal(await f.check(),false);
  f.api.runs=async()=>{throw Error('read unavailable')};await assert.rejects(f.check(),/unavailable/);
});
test('receipt metadata only: complete, live, unique, exact branch, run and SHA',()=>{
  const now=Date.UTC(2026,0,1);
  const a={name:'dev-receipt',expired:false,expires_at:new Date(now+60000).toISOString(),
    workflow_run:{id:10,head_branch:'main',head_sha:hash}};
  const data=artifacts=>({artifacts,total_count:artifacts.length});
  assert.equal(devReceiptPresent(data([a]),'10',hash,now),true);
  assert.equal(devReceiptPresent(data([]),10,hash,now),false);
  assert.equal(devReceiptPresent(data([{...a,expired:true}]),10,hash,now),false);
  assert.equal(devReceiptPresent(data([a]),10,hash,now+60000),false);
  assert.throws(()=>devReceiptPresent(data([a,a]),10,hash,now),/Ambiguous/);
  assert.throws(()=>devReceiptPresent(data([a]),11,hash,now),/Mismatched/);
  assert.throws(()=>devReceiptPresent(data([a]),10,'b'.repeat(40),now),/Mismatched/);
  assert.throws(()=>devReceiptPresent(data([{...a,workflow_run:{...a.workflow_run,head_branch:'other'}}]),10,hash,now),/Mismatched/);
  assert.throws(()=>devReceiptPresent(data([{...a,expires_at:'invalid'}]),10,hash,now),/Mismatched/);
  assert.throws(()=>devReceiptPresent({total_count:2,artifacts:[a]},10,hash,now),/complete/);
});
test('reader only calls injected exact read paths with branch and event encoded',async()=>{
  const paths=[],read=devEvidenceReader(async path=>{paths.push(path); return path;});
  await read.runs(repo,{event:'test & proof'},'feature/item',hash);
  await read.jobs(repo,201,1);
  await read.run(repo,201);
  assert.deepEqual(paths,['/repos/example/repo/actions/runs?branch=feature%2Fitem&head_sha='+hash+'&event=test%20%26%20proof&per_page=100',
    '/repos/example/repo/actions/runs/201/jobs?filter=latest&per_page=100','/repos/example/repo/actions/runs/201']);
});
