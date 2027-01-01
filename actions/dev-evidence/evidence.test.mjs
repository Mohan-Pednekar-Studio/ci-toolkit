import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exactDevGreenWithContract, devEvidenceReader, devReceiptPresent, observeDevBaseline } from './evidence.mjs';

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
    ['runs',repo,101,'main',hash],['runs',repo,102,'main',hash],['jobs',repo,202,1],['run',repo,202],
    ['runs',repo,102,'main',hash]]);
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
test('newly created queued run during jobs or run read never becomes green proof',async()=>{
  for(const timing of ['jobs','run']){
    const f=fixture(),r=f.lists.get(101)[0],previous=f.api[timing];
    f.api[timing]=async(...args)=>{
      const result=await previous(...args);
      f.lists.get(101).push({...r,id:205,created_at:'2026-01-01T13:00:00Z',status:'queued',conclusion:null});
      return result;
    };
    assert.equal(await f.check(),false);
    assert.deepEqual(f.calls.map(call=>call[0]),['runs','jobs','run','runs']);
  }
});
test('final exact run list rejects changed attempt, newer green ID, ambiguous or incomplete read',async()=>{
  for(const mode of ['attempt','green-new','duplicate','incomplete']){
    const f=fixture(),r=f.lists.get(101)[0],old=f.api.runs;
    let calls=0;
    f.api.runs=async(...args)=>{
      const data=await old(...args);
      if(++calls!==2)return data;
      if(mode==='attempt')return {total_count:1,workflow_runs:[{...r,run_attempt:2}]};
      if(mode==='green-new')return {total_count:2,workflow_runs:[r,{...r,id:205,created_at:'2026-01-01T13:00:00Z'}]};
      if(mode==='duplicate')return {total_count:2,workflow_runs:[r,r]};
      return {total_count:2,workflow_runs:[r]};
    };
    assert.equal(await f.check(),false,mode);
  }
});
const rows=(count, offset=0)=>Array.from({length:count},(_,i)=>({id:offset+i+1}));
test('reader paginates exact read paths and aggregates >100 workflow runs and jobs',async()=>{
  const paths=[];
  const read=devEvidenceReader(async path=>{
    paths.push(path);
    if(!path.includes('page='))return {id:201};
    const key=path.includes('/jobs?')?'jobs':'workflow_runs';
    const total=key==='jobs'?203:101;
    const page=Number(path.match(/&page=(\d+)$/)[1]),offset=(page-1)*100;
    return {total_count:total,[key]:rows(Math.min(100,total-offset),offset)};
  });
  const runList=await read.runs(repo,{event:'test & proof'},'feature/item',hash);
  const jobList=await read.jobs(repo,201,1);
  assert.equal(runList.workflow_runs.length,101);assert.equal(runList.workflow_runs.at(-1).id,101);
  assert.equal(jobList.jobs.length,203);assert.equal(jobList.jobs.at(-1).id,203);
  assert.deepEqual(await read.run(repo,201),{id:201});
  const runPath='/repos/example/repo/actions/runs?branch=feature%2Fitem&head_sha='+hash+'&event=test%20%26%20proof&per_page=100&page=';
  const jobPath='/repos/example/repo/actions/runs/201/jobs?filter=latest&per_page=100&page=';
  assert.deepEqual(paths,[runPath+'1',runPath+'2',jobPath+'1',jobPath+'2',jobPath+'3','/repos/example/repo/actions/runs/201']);
});
test('reader fails closed on inconsistent page count, duplication, truncation, malformed data and overflow',async()=>{
  for(const key of ['workflow_runs','jobs']){
    for (const mode of ['count-shift','repeat-id','within-duplicate','short','extra','bad-count','missing-array',
      'invalid-id','null-row','sparse','truncated','incomplete','unbounded']){
      const read=devEvidenceReader(async path=>{
        const page=Number(path.match(/&page=(\d+)$/)[1]);
        const data={total_count:101,[key]:page===1?rows(100):rows(1,100)};
        if(mode==='unbounded')return {...data,total_count:1001};
        if(mode==='bad-count')return {...data,total_count:'101'};
        if(mode==='missing-array')return {total_count:101};
        if(mode==='truncated')return {...data,truncated:true};
        if(mode==='incomplete')return {...data,incomplete_results:true};
        if(page===2 && mode==='count-shift')return {...data,total_count:102};
        if(page===2 && mode==='repeat-id')return {...data,[key]:rows(1)};
        if(page===1 && mode==='within-duplicate')data[key][99]=data[key][0];
        if(page===1 && mode==='short')data[key].pop();
        if(page===2 && mode==='extra')data[key].push({id:102});
        if(page===1 && mode==='invalid-id')data[key][0]={id:'1'};
        if(page===1 && mode==='null-row')data[key][0]=null;
        if(page===1 && mode==='sparse')delete data[key][0];
        return data;
      });
      const call=key==='jobs'?()=>read.jobs(repo,201):()=>read.runs(repo,{event:'push'},'main',hash);
      await assert.rejects(call(),/pagination/,key+': '+mode);
    }
  }
});
test('reader handles empty result and exact 1,000-row cap without extra requests',async()=>{
  let count=0;
  const empty=devEvidenceReader(async()=>{count++;return {total_count:0,jobs:[]};});
  assert.deepEqual(await empty.jobs(repo,201),{total_count:0,jobs:[]});assert.equal(count,1);
  count=0;
  const capped=devEvidenceReader(async()=>({total_count:1000,jobs:rows(100,count++*100)}));
  const result=await capped.jobs(repo,201);
  assert.equal(result.jobs.length,1000);assert.equal(count,10);
});

test('integrated paginated proof finds final-page required jobs and rejects new run during final-page read',async()=>{
  for(const race of [false,true]){
    const g=contract.devGates[0],f=fixture(),base=f.lists.get(g.id)[0];
    const historical=Array.from({length:100},(_,i)=>({...base,id:1000+i,created_at:'2026-01-01T11:00:00Z'}));
    let runs=[...historical,base];
    const required=f.jobLists.get(base.id).map((j,i)=>({...j,id:5000+i}));
    const jobs=[...Array.from({length:100},(_,i)=>({...required[0],id:4000+i,name:'additional-'+i})),...required];
    const read=devEvidenceReader(async path=>{
      const match=path.match(/&page=(\d+)$/);
      if(!match){
        assert.equal(path,'/repos/example/repo/actions/runs/201');
        return base;
      }
      const page=Number(match[1]),offset=(page-1)*100;
      if(path.includes('/jobs?')){
        if(race && page===2)runs=[...runs,{...base,id:300,created_at:'2026-01-01T13:00:00Z',status:'queued',conclusion:null}];
        return {total_count:jobs.length,jobs:jobs.slice(offset,offset+100)};
      }
      return {total_count:runs.length,workflow_runs:runs.slice(offset,offset+100)};
    });
    assert.equal(await exactDevGreenWithContract(repo,'main',hash,read,
      {repositoryId:contract.repositoryId,devGates:[g]}),!race);
  }
});


function baselineFixture(){
 const repo='example/game',repositoryId=100,sha='a'.repeat(40),runId=201;
 const identity={id:repositoryId,full_name:repo};
 const contract={repository:repo,repositoryId,workflowId:101,workflowPath:'.github/workflows/testflight.yml',archiveJob:'archive',distributionJob:'distribute',archiveRunnerLabels:['macos-27','xcode-27'],distributionRunnerLabels:['ubuntu-24.04']};
 const run={id:runId,workflow_id:101,path:contract.workflowPath,event:'workflow_dispatch',
  head_sha:sha,head_branch:'main',repository:{...identity},head_repository:{...identity},
  display_title:'macq:abc-123',run_attempt:2,status:'completed',conclusion:'success'};
 const job=(id,name,label)=>({id,name,run_id:runId,head_sha:sha,head_branch:'main',
  run_attempt:2,status:'completed',conclusion:'success',runner_name:'runner',labels:[label]});
 const artifact={id:301,name:'dev-receipt',expired:false,expires_at:'2027-01-02T00:00:00Z',
  digest:'sha256:'+'f'.repeat(64),workflow_run:{id:runId,head_sha:sha,head_branch:'main',repository_id:repositoryId,head_repository_id:repositoryId}};
 return {repository:repo,branch:'main',metadata:{...identity,private:false},contract,
  last:{repository:repo,sha,slot:sha,runId,conclusion:'success',devReceipt:true},
  run,jobs:{total_count:2,jobs:[job(1,'archive','macos-27'),job(2,'distribute','ubuntu-24.04')]},
  artifacts:{total_count:1,artifacts:[artifact]},latest:{total_count:5,workflow_runs:[structuredClone(run)]},
  now:Date.parse('2027-01-01T00:00:00Z')};
}
test('advisory baseline binds repository, exact archive and distribution attempts and receipt digest',()=>{
 const f=baselineFixture(),o=observeDevBaseline(f);
 assert.equal(o.advisoryOnly,true);
 assert.equal(o.sha,f.last.sha);assert.equal(o.runId,f.run.id);assert.equal(o.attempt,2);
 assert.equal(o.artifactId,301);assert.equal(o.archiveJobId,1);assert.equal(o.distributionJobId,2);
 assert.equal(o.digest,f.artifacts.artifacts[0].digest);
 assert.ok(!Object.hasOwn(o,'authorized')&&!Object.hasOwn(o,'receiptVerified'));
 f.jobs.jobs[0].labels=['xcode-27'];assert.equal(observeDevBaseline(f).archiveJobId,1);
 f.jobs.jobs[0].labels=['xcode-26'];assert.equal(observeDevBaseline(f),null);
});
test('baseline rejects mismatched owner, workflow, branch, latest run or uncertain trusted state',()=>{
 for(const mutate of [
  f=>f.metadata.full_name='other/game',f=>f.metadata.id=101,f=>f.metadata.private=true,
  f=>f.last.repository='old/game',f=>f.last.admittedRepository='old/game',f=>f.last.devReceipt=false,
  f=>f.last.slot='b'.repeat(40),f=>f.branch='feature',f=>f.run.head_repository.id=999,
  f=>f.run.workflow_id=102,f=>f.run.event='push',f=>f.run.display_title='manual',
  f=>f.latest.workflow_runs[0].id++,f=>f.latest.workflow_runs[0].run_attempt++,
  f=>f.latest.workflow_runs[0].conclusion='failure',f=>f.latest.workflow_runs.push(f.run),
  f=>delete f.contract.workflowId,f=>delete f.contract.archiveRunnerLabels,f=>f.contract.archiveRunnerLabels=['arbitrary-mac'],f=>f.contract.distributionRunnerLabels=['windows-latest']
 ]) {const f=baselineFixture();mutate(f);assert.equal(observeDevBaseline(f),null);}
});
test('baseline rejects incomplete jobs, previous-attempt archive, duplicate IDs or wrong runner',()=>{
 for(const mutate of [
  f=>f.jobs.total_count++, f=>f.jobs.jobs[1].id=f.jobs.jobs[0].id,
  f=>f.jobs.jobs[0].run_attempt=1,f=>f.jobs.jobs[0].runner_name='',
  f=>f.jobs.jobs[0].labels=['ubuntu-latest'],f=>f.jobs.jobs[1].labels=['macos-27'],
  f=>f.jobs.jobs[1].conclusion='skipped',f=>f.jobs.jobs[0].head_sha='b'.repeat(40),
  f=>{f.jobs.jobs.push({...f.jobs.jobs[0],id:9});f.jobs.total_count++}
 ]) {const f=baselineFixture();mutate(f);assert.equal(observeDevBaseline(f),null);}
});
test('baseline receipt existence alone never suffices; digest, expiry, exact identities mandatory',()=>{
 for(const mutate of [
  f=>f.artifacts.artifacts[0].expired=true,
  f=>f.artifacts.artifacts[0].expires_at='2026-12-31T00:00:00Z',
  f=>f.artifacts.artifacts[0].digest='sha1:abc',
  f=>f.artifacts.artifacts[0].workflow_run.head_repository_id=999,
  f=>f.artifacts.artifacts[0].workflow_run.id=999,
  f=>f.artifacts.total_count++,
  f=>{f.artifacts.artifacts.push({...f.artifacts.artifacts[0],id:302});f.artifacts.total_count++;},
  f=>f.jobs.jobs=[]
 ]) {const f=baselineFixture();mutate(f);assert.equal(observeDevBaseline(f),null);}
});
