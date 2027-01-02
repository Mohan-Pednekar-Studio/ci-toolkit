// Neutral, offline advisory evidence. No queue, admission, provider call, or release authority.
// This validates the existing five-field jq receipt only; it cannot prove effective
// archive inputs, Apple signing scope, or actual native validation of another SHA.
import {createHash} from 'node:crypto';
import {inflateRawSync} from 'node:zlib';
const bound=65536, bodyBound=4096;
const assert=(v,message)=>{if(!v)throw new Error(message)};
const id=n=>Number.isSafeInteger(n)&&n>0;
const sha=s=>typeof s==='string'&&/^[0-9a-f]{40}$/.test(s);
const digest=b=>'sha256:'+createHash('sha256').update(b).digest('hex');
function crc32(bytes) {
  let n=0xffffffff;
  for(const x of bytes) {n^=x;for(let i=0;i<8;i++) n=(n>>>1)^((n&1)?0xedb88320:0);}
  return (n^0xffffffff)>>>0;
}
// Strict bounded single regular file ZIP. No ZIP64, encryption, directories,
// path aliases, multiple entries, unsupported compression, trailing archives,
// unbounded extraction or filesystem operations. Fail closed if a provider
// changes its format; actual provider bytes must be tested before activation.
// Shared strict parser; only explicit reviewed filenames and bounded bodies.
export function readBoundedEvidenceZip(bytes, filename, maxBody=bodyBound) {
  assert(['dev-receipt.json','archive-runtime.json'].includes(filename)&&Number.isSafeInteger(maxBody)&&maxBody>0&&maxBody<=32768,'Unreviewed evidence archive contract');
  assert(Buffer.isBuffer(bytes)&&bytes.length>=98&&bytes.length<=bound,'Invalid receipt archive bound');
  const read16=p=>{assert(p>=0&&p+2<=bytes.length,'Truncated ZIP');return bytes.readUInt16LE(p);};
  const read32=p=>{assert(p>=0&&p+4<=bytes.length,'Truncated ZIP');return bytes.readUInt32LE(p);};
  const e=bytes.length-22;
  assert(read32(e)===0x06054b50&&read16(e+4)===0&&read16(e+6)===0&&read16(e+8)===1&&
    read16(e+10)===1&&read16(e+20)===0,'Not a single-disk single-entry ZIP');
  const c=read32(e+16), centralSize=read32(e+12);
  assert(c>=30&&c+46<=e&&c+centralSize===e&&read32(c)===0x02014b50,'Invalid ZIP directory');
  const flags=read16(c+8),method=read16(c+10),crc=read32(c+16),compressed=read32(c+20),size=read32(c+24);
  const n=read16(c+28),extra=read16(c+30),comment=read16(c+32),external=read32(c+38);
  assert((flags&~0x808)===0&&[0,8].includes(method)&&size>0&&size<=maxBody&&compressed>0&&compressed<=bound&&
    read16(c+34)===0&&read32(c+42)===0&&c+46+n+extra+comment===e&&comment===0&&
    (external&0x10)===0&&((external>>>28)===0||(external>>>28)===8),'Unsupported ZIP entry');
  const name=Buffer.from(filename,'ascii');
  assert(n===name.length&&bytes.subarray(c+46,c+46+n).equals(name),'Wrong ZIP filename');
  function extras(start,len,central) {
    let p=start,end=start+len,seenTimestamp=false;
    while(p<end) {
      assert(p+4<=end,'Malformed ZIP extra');
      const tag=read16(p),length=read16(p+2);p+=4;
      // Only the bounded Extended Timestamp extra (0x5455) is supported.
      // Reject alternate Unicode path/name extras, ZIP64 and duplicate extras;
      // no alternate names or unrecognized container metadata are accepted.
      assert(tag===0x5455&&!seenTimestamp&&length>=1&&p+length<=end,'Unsupported or malformed ZIP extra');
      const flags=bytes[p],times=(flags&1?1:0)+(flags&2?1:0)+(flags&4?1:0);
      assert((flags&~7)===0&&(length===1+times*4||(central&&length===1+(flags&1?4:0))),
        'Malformed ZIP timestamp extra');
      seenTimestamp=true;p+=length;
    }
    assert(p===end,'Malformed ZIP extras');
  }
  extras(c+46+n,extra,true);
  assert(read32(0)===0x04034b50&&read16(6)===flags&&read16(8)===method&&read16(26)===n&&
    bytes.subarray(30,30+n).equals(name),'ZIP local entry mismatch');
  const localExtra=read16(28),dataStart=30+n+localExtra,endData=dataStart+compressed;
  assert(endData<=c,'Truncated compressed receipt');extras(30+n,localExtra,false);
  if(flags&8) {
    assert([0,crc].includes(read32(14))&&[0,compressed].includes(read32(18))&&[0,size].includes(read32(22)),
      'ZIP descriptor header mismatch');
    let d=endData;
    if(c-d===16) {assert(read32(d)===0x08074b50,'Wrong ZIP descriptor');d+=4;}
    assert(c-d===12&&read32(d)===crc&&read32(d+4)===compressed&&read32(d+8)===size,'ZIP descriptor mismatch');
  } else {
    assert(endData===c&&read32(14)===crc&&read32(18)===compressed&&read32(22)===size,'ZIP local receipt mismatch');
  }
  const payload=bytes.subarray(dataStart,endData);
  let result=payload;
  if(method===8) {
    const inflated=inflateRawSync(payload,{maxOutputLength:maxBody,info:true});
    assert(inflated.engine.bytesWritten===payload.length,'Trailing compressed bytes');
    result=inflated.buffer;
  }
  assert(result.length===size&&crc32(result)===crc,'ZIP receipt integrity mismatch');return result;
}

export function observeLegacyDevReceipt({baseline,bytes,artifact,now=Date.now()}={}) {
  try {
    if(baseline?.kind!=='dev-baseline-metadata-v1'||baseline.advisoryOnly!==true||
      typeof baseline.repository!=='string'||!/^[-A-Za-z0-9_.]+\/[-A-Za-z0-9_.]+$/.test(baseline.repository)||
      !id(baseline.repositoryId)||!id(baseline.runId)||!id(baseline.attempt)||
      !id(baseline.artifactId)||!sha(baseline.sha)||!Number.isFinite(now)||
      !Buffer.isBuffer(bytes)||bytes.length>bound||artifact?.id!==baseline.artifactId||
      artifact.name!=='dev-receipt'||artifact.expired!==false||!Number.isFinite(Date.parse(artifact.expires_at))||
      Date.parse(artifact.expires_at)<=now||bytes.length!==artifact.size_in_bytes||
      artifact.digest!==baseline.digest||digest(bytes)!==baseline.digest||
      artifact.workflow_run?.id!==baseline.runId||artifact.workflow_run?.head_sha!==baseline.sha||
      artifact.workflow_run?.head_branch!=='main'||artifact.workflow_run?.repository_id!==baseline.repositoryId||
      artifact.workflow_run?.head_repository_id!==baseline.repositoryId) return null;
    const payload=readBoundedEvidenceZip(bytes,'dev-receipt.json');
    const body=new TextDecoder('utf-8',{fatal:true}).decode(payload);
    const record=JSON.parse(body);
    if(!record||record.repo!==baseline.repository||record.sha!==baseline.sha||
      record.run_id!==String(baseline.runId)||typeof record.version!=='string'||
      !/^\d{1,9}\.\d{1,9}\.\d{1,9}$/.test(record.version)||
      typeof record.build!=='string'||!/^[1-9]\d{0,14}$/.test(record.build)) return null;
    // All current producers use jq -n with this ordered five-field object.
    // Exact re-encoding rejects duplicate/unknown fields, noncanonical whitespace
    // and coercion. A changed producer is an unavailable observation, not a skip.
    const ordered={repo:record.repo,sha:record.sha,version:record.version,build:record.build,run_id:record.run_id};
    if(body!==JSON.stringify(ordered,null,2)+'\n') return null;
    return Object.freeze({kind:'legacy-dev-receipt-content-v1',repository:baseline.repository,
      repositoryId:baseline.repositoryId,sha:baseline.sha,runId:baseline.runId,attempt:baseline.attempt,
      artifactId:baseline.artifactId,digest:baseline.digest,version:record.version,build:record.build,advisoryOnly:true});
  } catch { return null; }
}
