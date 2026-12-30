import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const template=JSON.parse(readFileSync(new URL('./main-ruleset-template.json',import.meta.url),'utf8'));
export function materialize(requiredContexts){
  if(!Array.isArray(requiredContexts)||requiredContexts.length===0||requiredContexts.some(c=>typeof c!=='string'||c.trim()!==c||!/^[A-Za-z0-9][A-Za-z0-9 _()./-]{0,99}$/.test(c))||new Set(requiredContexts).size!==requiredContexts.length||requiredContexts.some(c=>/macOS|TestFlight|archive|publish|deploy|release/i.test(c)))throw Error('Supply distinct, actual always-run cheap GitHub Actions contexts; no build/publish checks');
  const ruleset=structuredClone(template);
  ruleset.rules.push({type:'required_status_checks',parameters:{strict_required_status_checks_policy:true,do_not_enforce_on_create:true,required_status_checks:requiredContexts.map(context=>({context,integration_id:15368}))}});
  return ruleset;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)console.log(JSON.stringify(materialize(process.argv.slice(2)),null,2));
