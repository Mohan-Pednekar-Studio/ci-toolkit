import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { verifyCompleteTree, observeReviewedSourceDelta } from './source-delta.mjs';

const h = (kind, bytes) => createHash('sha1').update(kind+' '+bytes.length+'\0').update(bytes).digest('hex');
const blob = s => h('blob',Buffer.from(s));
const base='a'.repeat(40), head='b'.repeat(40);
const anchor = {path:'archive.yml',mode:'100644',sha:blob('immutable build recipe')};
const ignored = [{path:'docs/old.md',mode:'100644'},{path:'docs/new.md',mode:'100644'},{path:'notes.sh',mode:'100755'}];
const contract = {repository:'example/game',repositoryId:42,anchors:[anchor],reviewedNonNativePaths:ignored};
const file = (path, contents, mode='100644')=>({path,mode,type:'blob',sha:blob(contents)});
function tree(sha, files) {
  const dirs=new Map([['',[]]]);
  for(const f of files) {
    const parts=f.path.split('/');
    for(let i=1;i<parts.length;i++) if(!dirs.has(parts.slice(0,i).join('/'))) dirs.set(parts.slice(0,i).join('/'),[]);
    dirs.get(parts.slice(0,-1).join('/')).push(f);
  }
  const rows=[...files];
  const hashes=new Map();
  for(const [path,entries] of [...dirs].sort((a,b)=>b[0].split('/').length-a[0].split('/').length || b[0].length-a[0].length)) {
    const parts=path.split('/');
    const n=e=>e.path.split('/').at(-1);
    const order=entries.slice().sort((a,b)=>Buffer.compare(Buffer.from(n(a)+(a.type==='tree'?'/':'')),Buffer.from(n(b)+(b.type==='tree'?'/':''))));
    const bytes=Buffer.concat(order.flatMap(e=>[Buffer.from((e.type==='tree'?'40000':e.mode)+' '+n(e)+'\0'),Buffer.from(e.sha,'hex')]));
    const value=h('tree',bytes); hashes.set(path,value);
    if(path) {
      const e={path,type:'tree',mode:'040000',sha:value};
      rows.push(e); dirs.get(parts.slice(0,-1).join('/')).push(e);
    }
  }
  const root=hashes.get('');
  return {commit:{sha,tree:{sha:root}},response:{sha:root,truncated:false,tree:rows}};
}
function scenario(oldFiles=[file('docs/old.md','old')], newer=[file('docs/old.md','new')], diff=[{filename:'docs/old.md',status:'modified'}]) {
  return {repository:'example/game',repositoryId:42,metadata:{id:42,full_name:'example/game',private:false},base,head,contract:structuredClone(contract),
    before:tree(base,[{...anchor,type:'blob'},...oldFiles]),after:tree(head,[{...anchor,type:'blob'},...newer]),
    comparison:{status:'ahead',base_commit:{sha:base},merge_base_commit:{sha:base},behind_by:0,ahead_by:1,total_commits:1,commits:[{sha:head}],files:diff}};
}
test('reconstructs nested real Git tree identities; returns explicitly advisory complete delta',()=>{
  const f=scenario();
  assert.equal(verifyCompleteTree(f.before.commit.tree.sha,f.before.response).length,2);
  const result=observeReviewedSourceDelta(f);
  assert.equal(result.advisoryOnly,true);
  assert.deepEqual(result.changedPaths,['docs/old.md']);
  assert.equal(result.beforeTree,f.before.commit.tree.sha);
  assert.equal(result.afterTree,f.after.commit.tree.sha);
});
test('rename needs both endpoints, rejects unknown destination',()=>{
  const f=scenario([file('docs/old.md','same')],[file('docs/new.md','same')],[{filename:'docs/new.md',previous_filename:'docs/old.md',status:'renamed'}]);
  assert.deepEqual(observeReviewedSourceDelta(f).changedPaths,['docs/new.md','docs/old.md']);
  f.contract.reviewedNonNativePaths=f.contract.reviewedNonNativePaths.filter(p=>p.path!=='docs/old.md');
  assert.equal(observeReviewedSourceDelta(f),null);
});
test('mode contract recognizes explicitly reviewed executable, never mode drift',()=>{
  const f=scenario([file('notes.sh','old','100755')],[file('notes.sh','new','100755')],[{filename:'notes.sh',status:'modified'}]);
  assert.deepEqual(observeReviewedSourceDelta(f).changedPaths,['notes.sh']);
  f.after=tree(head,[{...anchor,type:'blob'},file('notes.sh','new','100644')]);
  assert.equal(observeReviewedSourceDelta(f),null);
});
test('unknown path, altered anchor, wrong identity, changed contract and stale exact SHA fail closed',()=>{
  for (const mutate of [
    f=>f.after=tree(head,[{...anchor,type:'blob'},file('docs/old.md','new'),file('ios/app.swift','input')]),
    f=>f.after=tree(head,[file('archive.yml','different recipe'),file('docs/old.md','new')]),
    f=>f.metadata.id=43,f=>f.metadata.full_name='another/game',f=>f.metadata.private=true,
    f=>f.contract.repositoryId=43,f=>f.contract.anchors=[],f=>f.contract.anchors[0].sha=blob('wrong'),
    f=>f.after.commit.sha=base,f=>f.contract.reviewedNonNativePaths.push({...f.contract.reviewedNonNativePaths[0]}),
    f=>f.contract.anchors.push({path:'docs/old.md',mode:'100644',sha:blob('old')})
  ]) {const f=scenario();mutate(f);assert.equal(observeReviewedSourceDelta(f),null);}
});
test('partial, missing, fake, duplicated, malformed and unusual tree modes fail closed',()=>{
  for(const mutate of [
    f=>f.after.response.truncated=true,f=>f.after.response.tree.pop(),
    f=>f.after.response.tree.push(f.after.response.tree[0]),f=>f.after.response.tree[0].sha=blob('wrong'),
    f=>f.after.response.tree[0].mode='120000',f=>f.after.response.tree[0].path='../escape',
    f=>f.after.response.sha=f.before.response.sha
  ]) {const f=scenario();mutate(f);assert.equal(observeReviewedSourceDelta(f),null);}
});
test('missing, inaccurate, divergent, truncated and oversized compare fails closed',()=>{
  for(const mutate of [
    f=>f.comparison.files=[],f=>f.comparison.files.push(f.comparison.files[0]),
    f=>f.comparison.files[0].status='added',f=>f.comparison.files[0].previous_filename='docs/new.md',
    f=>f.comparison.commits[0].sha=base,f=>f.comparison.behind_by=1,f=>f.comparison.merge_base_commit.sha=head,
    f=>f.comparison.ahead_by=250,f=>f.comparison.files=Array.from({length:300},(_,i)=>({filename:'docs/'+i+'.md',status:'modified'}))
  ]) {const f=scenario();mutate(f);assert.equal(observeReviewedSourceDelta(f),null);}
});
test('empty delta and add/remove path mismatch never qualify; valid add and remove do',()=>{
  let f=scenario([], [file('docs/new.md','new')], [{filename:'docs/new.md',status:'added'}]);
  assert.deepEqual(observeReviewedSourceDelta(f).changedPaths,['docs/new.md']);
  f=scenario([file('docs/old.md','old')],[],[{filename:'docs/old.md',status:'removed'}]);
  assert.deepEqual(observeReviewedSourceDelta(f).changedPaths,['docs/old.md']);
  f=scenario([file('docs/old.md','same')],[file('docs/old.md','same')]);
  assert.equal(observeReviewedSourceDelta(f),null);
});
