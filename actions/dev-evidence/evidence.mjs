// Generic read-only evidence; no provider connection, grants or repository registry.
// Artifact existence is scheduling evidence only. The consumer downloads
// and validates the receipt contents before any Mac or promotion.
export function devReceiptPresent(data,runId,sha,now=Date.now()) {
  if (!Array.isArray(data?.artifacts) || data.total_count!==data.artifacts.length)
    throw new Error('Cannot verify complete Dev receipt metadata');
  const live=data.artifacts.filter(a=>a.name==='dev-receipt' && a.expired===false);
  if (live.length>1) throw new Error('Ambiguous Dev receipt metadata');
  if (!live.length) return false;
  const a=live[0];
  if (String(a.workflow_run?.id)!==String(runId) || a.workflow_run?.head_sha!==sha ||
      a.workflow_run?.head_branch!=='main' || !Number.isFinite(Date.parse(a.expires_at)))
    throw new Error('Mismatched Dev receipt metadata');
  return Date.parse(a.expires_at)>now;
}
const completeList = (data,key)=>Array.isArray(data?.[key]) && data.total_count===data[key].length;
const exactRun = (r,repo,branch,sha,gate,repositoryId)=>r?.workflow_id===gate.id && r.path===gate.path &&
  r.event===gate.event && r.head_sha===sha && r.head_branch===branch &&
  r.repository?.full_name===repo && r.head_repository?.full_name===repo &&
  r.repository?.id===repositoryId && r.head_repository?.id===repositoryId &&
  Number.isSafeInteger(r.id) && r.id>0 && Number.isSafeInteger(r.run_attempt) && r.run_attempt>0;
const greenRun = r=>r.status==='completed' && r.conclusion==='success';
// Positive unique provider IDs are required across the complete run list.
function latestExactRun(data,repo,branch,sha,gate,repositoryId) {
  if (!completeList(data,'workflow_runs') || !uniqueIDs(data.workflow_runs)) return undefined;
  const matching=data.workflow_runs.filter(r=>r.workflow_id===gate.id && r.event===gate.event);
  if (!matching.length || matching.some(r=>!exactRun(r,repo,branch,sha,gate,repositoryId) ||
      !Number.isFinite(Date.parse(r.created_at)))) return undefined;
  return matching.sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at)||b.id-a.id)[0];
}
const validId = value=>Number.isSafeInteger(value) && value>0;
function uniqueIDs(rows) {
  const seen=new Set();
  for(const row of rows) {
    if (!row || typeof row!=='object' || Array.isArray(row) || !validId(row.id) || seen.has(row.id)) return false;
    seen.add(row.id);
  }
  return true;
}

// Run and required-job checks are strictly exact, complete and latest. A
// newer pending/rerun or unknown provider is never replaced by old success.
export async function exactDevGreenWithContract(repo,branch,sha,{runs,jobs,run},contract) {
  // Contract is trusted caller-owned configuration, never provider metadata.
  const repositoryId=contract?.repositoryId, gates=contract?.devGates;
  if (!Number.isSafeInteger(repositoryId) || repositoryId<=0 ||
      !Array.isArray(gates) || !gates.length || branch!=='main' || !/^[a-f0-9]{40}$/.test(sha)) return false;
  if (gates.some(g=>!Number.isSafeInteger(g?.id) || g.id<=0 ||
      typeof g.path!=='string' || !g.path || typeof g.event!=='string' || !g.event ||
      !Array.isArray(g.jobs) || !g.jobs.length ||
      g.jobs.some(name=>typeof name!=='string' || !name) ||
      new Set(g.jobs).size!==g.jobs.length)) return false;
  for (const gate of gates) {
    const latest=latestExactRun(await runs(repo,gate,branch,sha),repo,branch,sha,gate,repositoryId);
    if (!latest || !greenRun(latest)) return false;
    // Capture scalar observations before asynchronous reads, not mutable rows.
    const runId=latest.id, attempt=latest.run_attempt;
    const result=await jobs(repo,runId,attempt);
    if (!completeList(result,'jobs') || result.jobs.some(j=>j.run_id!==runId ||
        j.head_sha!==sha || j.head_branch!==branch || !Number.isSafeInteger(j.run_attempt) ||
        j.run_attempt<1 || j.run_attempt>attempt)) return false;
    if (!gate.jobs.every(name=>{
      const required=result.jobs.filter(j=>j.name===name);
      return required.length===1 && greenRun(required[0]) &&
        required[0].labels?.some(label=>/^ubuntu(?:-|$)/i.test(label));
    })) return false;
    // A rerun may have begun during the job read. Never use a prior attempt's
    // success as evidence for the new attempt.
    const current=await run(repo,runId);
    if (!exactRun(current,repo,branch,sha,gate,repositoryId) || current.id!==runId ||
        current.run_attempt!==attempt || !greenRun(current)) return false;
    // A new run ID can appear during the jobs or single-run read. Re-read
    // the complete gate list and require the same green latest observation.
    const final=latestExactRun(await runs(repo,gate,branch,sha),repo,branch,sha,gate,repositoryId);
    if (!final || final.id!==runId || final.run_attempt!==attempt || !greenRun(final)) return false;
  }
  return true;
}
// The provider APIs expose total_count and numbered pages. Bound the proof
// to 10 pages / 1,000 rows, never trust a partial or shifting snapshot.
// Any inconsistency is an unavailable read, not an empty or successful list.
const PAGE_SIZE=100, MAX_ROWS=1000;
async function readAll(request,path,key) {
  const rows=[], seen=new Set();
  let total;
  for(let page=1;page<=MAX_ROWS/PAGE_SIZE;page++) {
    const response=await request(path+'&per_page='+PAGE_SIZE+'&page='+page);
    const count=response?.total_count, items=response?.[key];
    if (!Number.isSafeInteger(count) || count<0 || count>MAX_ROWS ||
        (total!==undefined && count!==total) || !Array.isArray(items) ||
        (Object.hasOwn(response,'truncated') && response.truncated!==false) ||
        (Object.hasOwn(response,'incomplete_results') && response.incomplete_results!==false))
      throw new Error('Unverified complete '+key+' pagination');
    total=count;
    if (items.length!==Math.min(PAGE_SIZE,total-rows.length) || !uniqueIDs(items))
      throw new Error('Unverified complete '+key+' pagination');
    for(const row of items) {
      if(seen.has(row.id)) throw new Error('Repeated '+key+' ID during pagination');
      seen.add(row.id); rows.push(row);
    }
    if(rows.length===total) return {total_count:total,[key]:rows};
  }
  throw new Error('Unbounded '+key+' pagination');
}
// No network or credentials: the read function is injected by the consumer.
export const devEvidenceReader = request => ({
  runs:(repo,gate,branch,sha)=>readAll(request,'/repos/'+repo+'/actions/runs?branch='+encodeURIComponent(branch)+
    '&head_sha='+sha+'&event='+encodeURIComponent(gate.event),'workflow_runs'),
  jobs:(repo,id)=>readAll(request,'/repos/'+repo+'/actions/runs/'+id+'/jobs?filter=latest','jobs'),
  run:(repo,id)=>request('/repos/'+repo+'/actions/runs/'+id),
});


// Advisory receipt metadata + successful archive/distribution job witness.
// The caller must supply an independently reviewed repository/workflow/job
// contract and a trusted completion record from that repository's state.
// The receipt contents, effective runtime inputs and signature remain
// separate evidence; this does not authorize admission, skipping or delivery.
export function observeDevBaseline({repository,branch,metadata,last,run,jobs,artifacts,latest,contract,now=Date.now()}={}) {
  try {
    const repositoryId=contract?.repositoryId, workflowId=contract?.workflowId;
    const path=contract?.workflowPath, archiveName=contract?.archiveJob, distributeName=contract?.distributionJob;
    const archiveLabels=contract?.archiveRunnerLabels, distributionLabels=contract?.distributionRunnerLabels;
    const exactLabels=(labels,pattern)=>Array.isArray(labels)&&labels.length>0&&labels.every(l=>typeof l==='string'&&pattern.test(l))&&new Set(labels).size===labels.length;
    if (branch!=='main'||contract?.repository!==repository||!validId(repositoryId)||!validId(workflowId)||
      typeof path!=='string'||!/^\.github\/workflows\/[A-Za-z0-9_.-]+\.ya?ml$/.test(path)||
      typeof archiveName!=='string'||!archiveName||typeof distributeName!=='string'||!distributeName||
      archiveName===distributeName||!Number.isFinite(now)||
      !exactLabels(archiveLabels,/^(?:macos(?:-[A-Za-z0-9.-]+)?|xcode-[0-9]+(?:\.[0-9]+)*)$/)||
      !exactLabels(distributionLabels,/^ubuntu(?:-[A-Za-z0-9.-]+)?$/)) return null;
    const identity=x=>x?.id===repositoryId&&x.full_name===repository;
    if (!identity(metadata)||metadata.private!==false||last?.repository!==repository||
      last.conclusion!=='success'||last.devReceipt!==true||!validId(last.runId)||
      !/^[a-f0-9]{40}$/.test(last.sha??'')||last.slot!==last.sha||
      last.admittedRepository!==undefined&&last.admittedRepository!==repository) return null;
    const validRun=r=>r?.id===last.runId&&r.workflow_id===workflowId&&r.path===path&&
      r.event==='workflow_dispatch'&&r.head_sha===last.sha&&r.head_branch===branch&&
      identity(r.repository)&&identity(r.head_repository)&&validId(r.run_attempt)&&
      /^macq:[\w-]+$/.test(r.display_title??'')&&greenRun(r);
    if (!validRun(run)||!validId(latest?.total_count)||!Array.isArray(latest.workflow_runs)||
      latest.workflow_runs.length!==1||!validRun(latest.workflow_runs[0])||
      latest.workflow_runs[0].run_attempt!==run.run_attempt) return null;
    if (!completeList(jobs,'jobs')||!uniqueIDs(jobs.jobs)||jobs.jobs.some(j=>
      j.run_id!==run.id||j.head_sha!==last.sha||j.head_branch!==branch||
      !validId(j.run_attempt)||j.run_attempt>run.run_attempt)) return null;
    const a=jobs.jobs.filter(j=>j.name===archiveName), d=jobs.jobs.filter(j=>j.name===distributeName);
    const validJob=j=>greenRun(j)&&j.run_attempt===run.run_attempt&&
      typeof j.runner_name==='string'&&j.runner_name.length>0&&Array.isArray(j.labels);
    if (a.length!==1||d.length!==1||!validJob(a[0])||!validJob(d[0])||
      !a[0].labels.some(l=>archiveLabels.includes(l))||
      !d[0].labels.some(l=>distributionLabels.includes(l))) return null;
    if (!devReceiptPresent(artifacts,run.id,last.sha,now)) return null;
    const artifact=artifacts.artifacts.find(x=>x.name==='dev-receipt'&&x.expired===false);
    if (!validId(artifact?.id)||artifact.workflow_run?.repository_id!==repositoryId||
      artifact.workflow_run?.head_repository_id!==repositoryId||
      !/^sha256:[a-f0-9]{64}$/.test(artifact.digest??'')) return null;
    return {kind:'dev-baseline-metadata-v1',repository,repositoryId,sha:last.sha,runId:run.id,
      attempt:run.run_attempt,archiveJobId:a[0].id,distributionJobId:d[0].id,
      artifactId:artifact.id,digest:artifact.digest,advisoryOnly:true};
  } catch { return null; }
}
