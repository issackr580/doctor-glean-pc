import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync,readFileSync,mkdirSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {PcTerms,TERMS_REVISION} from '../src/pc-terms.js';

function fixture(t){
 const dir=mkdtempSync(join(tmpdir(),'pc-consent-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 return join(dir,'pc-terms-v1.json');
}
test('only explicit acceptance of this revision persists, independently per edition',t=>{
 const file=fixture(t),terms=new PcTerms(file);
 assert.equal(terms.accepted,false);
 for(const bad of [undefined,null,true,'','previous'])assert.equal(terms.accept(bad),false);
 assert.equal(existsSync(file),false);
 assert.ok(terms.accept(TERMS_REVISION));
 const before=readFileSync(file,'utf8'),next=new PcTerms(file);
 assert.ok(next.snapshot().accepted);
 assert.ok(next.accept(TERMS_REVISION));
 assert.equal(readFileSync(file,'utf8'),before);
 assert.equal(new PcTerms(fixture(t)).accepted,false);
});
test('outdated or damaged consent cannot start tasks and a failed write never grants consent',t=>{
 const file=fixture(t);
 for(const row of ['{',JSON.stringify({revision:'old',accepted:true,acceptedAt:1}),JSON.stringify({revision:TERMS_REVISION,accepted:'true',acceptedAt:1})]){
  writeFileSync(file,row);
  assert.equal(new PcTerms(file).accepted,false);
 }
 rmSync(file);mkdirSync(file);
 const terms=new PcTerms(file);
 assert.equal(terms.accept(TERMS_REVISION),false);
 assert.equal(terms.accepted,false);
});
