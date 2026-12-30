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
    const list=await runs(repo,gate,branch,sha);
    if (!completeList(list,'workflow_runs')) return false;
    const matching=list.workflow_runs.filter(r=>r.workflow_id===gate.id && r.event===gate.event);
    if (!matching.length || matching.some(r=>!exactRun(r,repo,branch,sha,gate,repositoryId) ||
        !Number.isFinite(Date.parse(r.created_at)))) return false;
    const latest=matching.sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at)||b.id-a.id)[0];
    if (!greenRun(latest)) return false;
    const result=await jobs(repo,latest.id,latest.run_attempt);
    if (!completeList(result,'jobs') || result.jobs.some(j=>j.run_id!==latest.id ||
        j.head_sha!==sha || j.head_branch!==branch || !Number.isSafeInteger(j.run_attempt) ||
        j.run_attempt<1 || j.run_attempt>latest.run_attempt)) return false;
    if (!gate.jobs.every(name=>{
      const required=result.jobs.filter(j=>j.name===name);
      return required.length===1 && greenRun(required[0]) &&
        required[0].labels?.some(label=>/^ubuntu(?:-|$)/i.test(label));
    })) return false;
    // A rerun may have begun during the job read. Never use a prior attempt's
    // success as evidence for the new attempt.
    const current=await run(repo,latest.id);
    if (!exactRun(current,repo,branch,sha,gate,repositoryId) || current.id!==latest.id ||
        current.run_attempt!==latest.run_attempt || !greenRun(current)) return false;
  }
  return true;
}
// The controller and the caller's last Linux job use the same provider proof.
export const devEvidenceReader = request => ({
  runs:(repo,gate,branch,sha)=>request('/repos/'+repo+'/actions/runs?branch='+encodeURIComponent(branch)+
    '&head_sha='+sha+'&event='+encodeURIComponent(gate.event)+'&per_page=100'),
  jobs:(repo,id)=>request('/repos/'+repo+'/actions/runs/'+id+'/jobs?filter=latest&per_page=100'),
  run:(repo,id)=>request('/repos/'+repo+'/actions/runs/'+id),
});
