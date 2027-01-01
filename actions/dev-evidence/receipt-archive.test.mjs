import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {deflateRawSync} from 'node:zlib';
import {observeLegacyDevReceipt} from './receipt-archive.mjs';
function crc32(bytes){let n=0xffffffff;for(const x of bytes){n^=x;for(let i=0;i<8;i++)n=(n>>>1)^((n&1)?0xedb88320:0)}return(n^0xffffffff)>>>0;}
function zip(body,{method=8,descriptor=false,name='dev-receipt.json',extra=Buffer.alloc(0),tail=Buffer.alloc(0)}={}) {
 const n=Buffer.from(name), raw=method===0?body:deflateRawSync(body), compressed=Buffer.concat([raw,tail]),crc=crc32(body);
 const local=Buffer.alloc(30);local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);
 local.writeUInt16LE(descriptor?8:0,6);local.writeUInt16LE(method,8);
 if(!descriptor) {local.writeUInt32LE(crc,14);local.writeUInt32LE(compressed.length,18);local.writeUInt32LE(body.length,22);}
 local.writeUInt16LE(n.length,26);local.writeUInt16LE(extra.length,28);
 const d=descriptor?Buffer.alloc(16):Buffer.alloc(0);
 if(descriptor){d.writeUInt32LE(0x08074b50,0);d.writeUInt32LE(crc,4);d.writeUInt32LE(compressed.length,8);d.writeUInt32LE(body.length,12);}
 const l=Buffer.concat([local,n,extra,compressed,d]);
 const central=Buffer.alloc(46);central.writeUInt32LE(0x02014b50,0);central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);
 central.writeUInt16LE(descriptor?8:0,8);central.writeUInt16LE(method,10);central.writeUInt32LE(crc,16);
 central.writeUInt32LE(compressed.length,20);central.writeUInt32LE(body.length,24);central.writeUInt16LE(n.length,28);
 central.writeUInt16LE(extra.length,30);
 const c=Buffer.concat([central,n,extra]), e=Buffer.alloc(22);
 e.writeUInt32LE(0x06054b50,0);e.writeUInt16LE(1,8);e.writeUInt16LE(1,10);e.writeUInt32LE(c.length,12);e.writeUInt32LE(l.length,16);
 return Buffer.concat([l,c,e]);
}

const now=1_800_000_000_000;
const record={repo:'example/game',sha:'a'.repeat(40),version:'1.2.3',build:'123',run_id:'100'};
const body=Buffer.from(JSON.stringify(record,null,2)+'\n');
function check(bytes,change=()=>{}) {
 const digest='sha256:'+createHash('sha256').update(bytes).digest('hex');
 const baseline={kind:'dev-baseline-metadata-v1',advisoryOnly:true,repository:record.repo,repositoryId:42,runId:100,attempt:1,sha:record.sha,artifactId:7,digest};
 const artifact={id:7,name:'dev-receipt',expired:false,digest,size_in_bytes:bytes.length,expires_at:new Date(now+1000).toISOString(),workflow_run:{id:100,head_sha:record.sha,head_branch:'main',repository_id:42,head_repository_id:42}};
 const args={baseline,bytes,artifact,now};change(args);return observeLegacyDevReceipt(args);
}
test('advisory identity and exact jq body through supported ZIP variants',()=>{
 for(const method of [0,8]) for(const descriptor of [false,true]) {
  const result=check(zip(body,{method,descriptor}));
  assert.equal(result?.build,'123');assert.equal(result?.version,'1.2.3');assert.equal(result?.advisoryOnly,true);
 }
});
test('reject wrong identity, expired receipt, mismatched metadata or archive digest',()=>{
 for(const change of [
  x=>x.baseline.sha='b'.repeat(40),x=>x.baseline.runId=101,x=>x.baseline.repository='example/other',
  x=>x.artifact.expired=true,x=>x.artifact.expires_at=new Date(now).toISOString(),
  x=>x.artifact.workflow_run.repository_id=43,x=>x.artifact.workflow_run.head_repository_id=43,
  x=>x.artifact.workflow_run.head_branch='dev',x=>x.artifact.size_in_bytes++,
  x=>x.baseline.digest='sha256:'+'0'.repeat(64),x=>x.artifact.digest='sha256:'+'0'.repeat(64),
  x=>x.bytes=Buffer.concat([x.bytes,Buffer.from([0])]),x=>x.baseline.advisoryOnly=false
 ]) assert.equal(check(zip(body),change),null);
});
test('reject duplicate JSON keys, extra fields, coercion, unreviewed formatting and archive tricks',()=>{
 const malformed=[body.toString().replace('"build": "123"','"build": "123", "build": "123"'),
  JSON.stringify({...record,extra:true},null,2)+'\n',JSON.stringify({...record,run_id:100},null,2)+'\n',
  JSON.stringify(record),JSON.stringify({...record,build:'01'},null,2)+'\n'].map(s=>zip(Buffer.from(s)));
 const good=zip(body),badCRC=Buffer.from(good);badCRC[14]^=1;
 const duplicate=Buffer.from(good);duplicate.writeUInt16LE(2,duplicate.length-22+10);
 for(const bytes of [...malformed,zip(body,{name:'../dev-receipt.json'}),Buffer.concat([good,good]),duplicate,badCRC,
  zip(body,{extra:Buffer.from([1,0,0,0])}),zip(Buffer.alloc(4097)),zip(body,{tail:Buffer.from('hidden')}),Buffer.alloc(65537)])
  assert.equal(check(bytes),null);
});
