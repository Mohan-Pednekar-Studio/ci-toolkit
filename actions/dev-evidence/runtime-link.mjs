// Pure evidence format and receipt linkage. No provider reads/writes, secrets,
// deployment, signing, admission, queue authority or skip decision.
import {createHash} from 'node:crypto';
import {types} from 'node:util';
import {normalizeReviewedRuntime} from './runtime-manifest.mjs';
import {readBoundedEvidenceZip} from './receipt-archive.mjs';
const sha=v=>typeof v==='string'&&/^[a-f0-9]{40}$/.test(v);
const digest=v=>typeof v==='string'&&/^sha256:[a-f0-9]{64}$/.test(v);
const id=v=>Number.isSafeInteger(v)&&v>0;
const hash=b=>'sha256:'+createHash('sha256').update(b).digest('hex');
const plain=o=>o!==null&&typeof o==='object'&&!types.isProxy(o)&&!Array.isArray(o)&&[Object.prototype,null].includes(Object.getPrototypeOf(o));
const hasData=(o,keys)=>plain(o)&&keys.every(k=>{
  const p=Object.getOwnPropertyDescriptor(o,k);
  return p?.enumerable===true&&Object.hasOwn(p,'value');
});
const shape=(o,keys)=>hasData(o,keys)&&Reflect.ownKeys(o).length===keys.length;
const timestamp=v=>{
  if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(v))return NaN;
  const t=Date.parse(v);if(!id(t))return NaN;
  const canonical=v.replace(/Z$/,'.000Z').replace(/\.(\d{1,3})\.000Z$/,(_,d)=>'.'+d.padEnd(3,'0')+'Z');
  return new Date(t).toISOString()===canonical?t:NaN;
};
const freezeDeep=o=>{if(o&&typeof o==='object'){for(const v of Object.values(o))freezeDeep(v);Object.freeze(o);}return o;};
const recordFields=['kind','repository','repositoryId','sourceSha','runId','attempt','archiveJobId','observedAt','runtime'];
const baselineFields=['kind','repository','repositoryId','sha','runId','attempt','archiveJobId','distributionJobId','artifactId','digest','advisoryOnly'];
const receiptFields=['kind','repository','repositoryId','sha','runId','attempt','artifactId','digest','version','build','advisoryOnly'];
const maxBody=32768;
const artifactName=(attempt,job)=>'dev-archive-runtime-'+attempt+'-'+job;

// Archive-side construction. Inputs must be independently measured in the
// successful archive job with owner-reviewed recipe/dependency/feature keys.
// The record deliberately has neither receipt fields nor its own ZIP digest.
export function encodeArchiveRuntimeRecord(record,contract) {
  try {
    if(!shape(record,recordFields)||record.kind!=='archive-runtime-record-v1'||
      !sha(record.sourceSha)||![record.repositoryId,record.runId,record.attempt,record.archiveJobId,record.observedAt].every(id))return null;
    const runtime=normalizeReviewedRuntime(record.runtime,contract);
    if(!runtime||record.repository!==contract.repository||record.repositoryId!==contract.repositoryId)return null;
    const {kind,repository,repositoryId,sourceSha,runId,attempt,archiveJobId,observedAt}=record;
    const bytes=Buffer.from(JSON.stringify({kind,repository,repositoryId,sourceSha,runId,attempt,archiveJobId,observedAt,runtime},null,2)+'\n');
    return bytes.length<=maxBody?bytes:null;
  } catch {return null;}
}

// Call only after ordinary group distribution, baseline metadata observation,
// independent verified legacy receipt content, and authenticated provider ZIP
// metadata and exact job reads. Job windows prevent an old/replayed artifact
// from another attempt being paired merely by matching workflow run ID.
export function linkArchiveRuntimeRecord(input) {
  try {
    if(!shape(input,['baseline','receipt','archiveZip','artifacts','archiveJob','distributionJob','contract','now']))return null;
    const {baseline,receipt,archiveZip,artifacts,archiveJob,distributionJob,contract,now}=input;
    if(!id(now)||!shape(baseline,baselineFields)||baseline.kind!=='dev-baseline-metadata-v1'||baseline.advisoryOnly!==true||
      !shape(receipt,receiptFields)||receipt.kind!=='legacy-dev-receipt-content-v1'||receipt.advisoryOnly!==true||
      !sha(baseline.sha)||!digest(baseline.digest)||![baseline.repositoryId,baseline.runId,baseline.attempt,baseline.archiveJobId,baseline.distributionJobId,baseline.artifactId].every(id)||
      baseline.archiveJobId===baseline.distributionJobId||
      !['repository','repositoryId','sha','runId','attempt','artifactId','digest'].every(k=>baseline[k]===receipt[k])||
      typeof receipt.version!=='string'||!/^\d{1,9}\.\d{1,9}\.\d{1,9}$/.test(receipt.version)||
      typeof receipt.build!=='string'||!/^[1-9]\d{0,14}$/.test(receipt.build))return null;
    const validJob=(job,jobId)=>hasData(job,['id','run_id','run_attempt','head_sha','head_branch','status','conclusion','started_at','completed_at'])&&job.id===jobId&&job.run_id===baseline.runId&&job.run_attempt===baseline.attempt&&
      job.head_sha===baseline.sha&&job.head_branch==='main'&&job.status==='completed'&&job.conclusion==='success'&&
      id(timestamp(job.started_at))&&id(timestamp(job.completed_at))&&timestamp(job.started_at)<=timestamp(job.completed_at)&&timestamp(job.completed_at)<=now;
    if(!validJob(archiveJob,baseline.archiveJobId)||!validJob(distributionJob,baseline.distributionJobId)||
      timestamp(archiveJob.completed_at)>timestamp(distributionJob.started_at))return null;
    const begin=timestamp(archiveJob.started_at), end=timestamp(archiveJob.completed_at);
    const distributionStart=timestamp(distributionJob.started_at), distributionEnd=timestamp(distributionJob.completed_at);
    // Exact complete artifact list supplied by the existing read-only provider
    // reader. Refuse pagination/truncation and duplicate IDs; no latest-name fallback.
    if(!hasData(artifacts,['artifacts','total_count'])||types.isProxy(artifacts.artifacts)||!Array.isArray(artifacts.artifacts)||
      Object.getPrototypeOf(artifacts.artifacts)!==Array.prototype||!id(artifacts.total_count)||
      artifacts.total_count!==artifacts.artifacts.length||artifacts.total_count>1000||
      ['truncated','incomplete_results'].some(k=>Object.hasOwn(artifacts,k)&&(!hasData(artifacts,[k])||artifacts[k]!==false))||
      Reflect.ownKeys(artifacts.artifacts).length!==artifacts.total_count+1)return null;
    const rows=[],seen=new Set();
    for(let n=0;n<artifacts.total_count;n++){
      const prop=Object.getOwnPropertyDescriptor(artifacts.artifacts,String(n));
      if(prop?.enumerable!==true||!Object.hasOwn(prop,'value')||!hasData(prop.value,['id','name'])||!id(prop.value.id)||seen.has(prop.value.id))return null;
      seen.add(prop.value.id);rows.push(prop.value);
    }
    const matches=rows.filter(a=>a.name===artifactName(baseline.attempt,baseline.archiveJobId));
    const receipts=rows.filter(a=>a.name==='dev-receipt');
    if(matches.length!==1||receipts.length!==1)return null;
    const [art]=matches,[receiptMetadata]=receipts;
    const identity=a=>hasData(a,['expired','expires_at','created_at','digest','size_in_bytes','workflow_run'])&&
      hasData(a.workflow_run,['id','head_sha','head_branch','repository_id','head_repository_id'])&&a.expired===false&&timestamp(a.expires_at)>now&&
      a.workflow_run?.id===baseline.runId&&a.workflow_run?.head_sha===baseline.sha&&a.workflow_run?.head_branch==='main'&&
      a.workflow_run?.repository_id===baseline.repositoryId&&a.workflow_run?.head_repository_id===baseline.repositoryId;
    if(!identity(art)||!identity(receiptMetadata)||art.id===receipt.artifactId||receiptMetadata.id!==receipt.artifactId||
      receiptMetadata.digest!==receipt.digest||!digest(art.digest)||
      !(timestamp(art.created_at)>=begin&&timestamp(art.created_at)<=end)||
      !(timestamp(receiptMetadata.created_at)>=distributionStart&&timestamp(receiptMetadata.created_at)<=distributionEnd)||
      types.isProxy(archiveZip)||!Buffer.isBuffer(archiveZip)||archiveZip.length!==art.size_in_bytes||hash(archiveZip)!==art.digest)return null;
    const content=readBoundedEvidenceZip(archiveZip,'archive-runtime.json',maxBody);
    const text=new TextDecoder('utf-8',{fatal:true}).decode(content);
    const record=JSON.parse(text);
    const canonical=encodeArchiveRuntimeRecord(record,contract);
    if(!canonical||!content.equals(canonical)||record.repository!==baseline.repository||record.repositoryId!==baseline.repositoryId||
      record.sourceSha!==baseline.sha||record.runId!==baseline.runId||record.attempt!==baseline.attempt||
      record.archiveJobId!==baseline.archiveJobId||record.observedAt<begin||record.observedAt>timestamp(art.created_at))return null;
    // Separate linked record: the archive-side JSON never self-asserts a future
    // receipt or its artifact ID. Preserve both immutable digest receipts.
    const observation={kind:'archive-runtime-observation-v1',role:'archived',repository:record.repository,
      repositoryId:record.repositoryId,sourceSha:record.sourceSha,observedAt:record.observedAt,runtime:record.runtime,
      binding:{runId:receipt.runId,attempt:receipt.attempt,artifactId:receipt.artifactId,digest:receipt.digest}};
    return freezeDeep({kind:'archive-runtime-receipt-link-v1',repository:record.repository,repositoryId:record.repositoryId,
      sourceSha:record.sourceSha,runId:record.runId,attempt:record.attempt,archiveJobId:record.archiveJobId,
      distributionJobId:baseline.distributionJobId,archiveArtifactId:art.id,archiveDigest:art.digest,
      receiptArtifactId:receipt.artifactId,receiptDigest:receipt.digest,observation,advisoryOnly:true});
  } catch {return null;}
}
