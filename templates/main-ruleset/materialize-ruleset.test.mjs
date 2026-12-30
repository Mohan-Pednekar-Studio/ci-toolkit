import test from 'node:test';
import assert from 'node:assert/strict';
import { materialize } from './materialize-ruleset.mjs';
test('neutral default branch template admits only explicit cheap GitHub Actions contexts',()=>{
 const r=materialize(['scaffold','engine-practice']);
 assert.equal(r.enforcement,'active');assert.deepEqual(r.bypass_actors,[]);assert.deepEqual(r.conditions.ref_name,{include:['~DEFAULT_BRANCH'],exclude:[]});
 const p=r.rules.find(r=>r.type==='pull_request').parameters;
 assert.equal(p.required_approving_review_count,0);assert.equal(p.required_review_thread_resolution,true);assert.equal(p.dismiss_stale_reviews_on_push,true);assert.deepEqual(p.allowed_merge_methods,['squash']);
 for(const name of ['deletion','non_fast_forward','required_linear_history'])assert.ok(r.rules.some(r=>r.type===name));
 const c=r.rules.find(r=>r.type==='required_status_checks').parameters;
 assert.equal(c.strict_required_status_checks_policy,true);assert.deepEqual(c.required_status_checks,[{context:'scaffold',integration_id:15368},{context:'engine-practice',integration_id:15368}]);
 for(const bad of [[],['x','x'],['TestFlight'],['macOS build'],['release'],[' x'],['foo\nbar']])assert.throws(()=>materialize(bad));
 assert.deepEqual(materialize(['test']).rules.at(-1).parameters.required_status_checks,[{context:'test',integration_id:15368}]);
});
