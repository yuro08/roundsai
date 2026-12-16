import test from 'node:test';import assert from 'node:assert/strict';
import {noteRequest} from '../server/settings.mjs';import {NOTE_GUIDES} from '../server/note-guides.mjs';import {lookupCodes,validateCoding,codeProblems,asthmaSeveritySupported,codingCandidates} from '../server/icd.mjs';import {renderClinicalNote} from '../server/clinical-note.mjs';
const doc={sections:[{heading:'Subjective',body:'Patient denies chest pain.'}],problems:[{title:'Pneumonia',assessment:'Right basilar opacity supports the documented pneumonia.',plan:['Continue the documented antimicrobial regimen.'],searchTerms:'pneumonia unspecified organism',codeHints:['J18.9']}],generalManagement:'',disposition:'Awaiting documented culture results.',missing:[]};
const ai=d=>Response.json({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify({...d,updateReview:d.updateReview||{complete:true,consistent:true,issues:[]}})}]}]});
test('Owner guides contain full requested styles and repeated progress copy is removed',()=>{assert.equal(NOTE_GUIDES.progress.split('MASTER PROMPT:').length,2);assert(NOTE_GUIDES.progress.includes('SPECIAL INSTRUCTIONS WHEN I SAY'));assert(NOTE_GUIDES.admission.includes('Home Medications'));assert(NOTE_GUIDES.progress.includes('DISPOSITION'))});
test('Progress and H&P use uploaded guides by default; ICD off performs no code selection',async()=>{for(const type of ['progress','admission']){let calls=[];const d=await noteRequest({OPENAI_API_KEY:'test'},{type,patient:{update:'Patient denies chest pain.',problems:[]},encounterDate:'2026-11-16'},async(u,o)=>{const x=JSON.parse(o.body);calls.push(x);return ai(doc)});assert.equal(calls.length,2);assert(calls[0].instructions.includes(NOTE_GUIDES[type]));assert(!calls[1].instructions.includes('OWNER-PUBLISHED STYLE'));assert.match(calls[1].instructions,/Template boilerplate and examples are never evidence/);assert.match(calls[0].instructions,/do not simply paste/);assert.match(calls[1].instructions,/rather than repeating its wording verbatim/);assert.equal(calls[0].max_output_tokens,10000);assert(!d.text.includes('J18.9'));assert.equal(d.coding,null);assert(d.text.includes('**Assessment and Plan**'));assert(d.text.includes('- Continue'))}});
test('Lookup finds billable codes and rejects category/nonexistent hints',()=>{const a=lookupCodes('acute respiratory failure with hypoxia',['J96.01','J96','Z99.999']);assert(a.some(x=>x.code==='J96.01'));assert(!a.some(x=>['J96','Z99.999'].includes(x.code)));const injury=lookupCodes('fracture radius',['S52.501A']).find(x=>x.code==='S52.501A');assert(injury.noteIds.length>0)});
test('Unverified code or unsupported evidence cannot enter note',()=>{const pool=[[{code:'J18.9',description:'Pneumonia, unspecified organism'}]],source={update:'Documented pneumonia.'};let m=validateCoding([{problemIndex:0,codes:['J96.01'],supported:true,evidenceQuotes:['Documented pneumonia.'],clarification:''}],doc.problems,pool,source);assert.equal(m[0].codes.length,0);m=validateCoding([{problemIndex:0,codes:['J18.9'],supported:true,evidenceQuotes:['invented finding'],clarification:''}],doc.problems,pool,source);assert.equal(m[0].codes.length,0)});
test('ICD on searches official catalog, returns only validated selection and renders code next to pathology',async()=>{let sent=[];const r=await noteRequest({OPENAI_API_KEY:'test'},{type:'progress',encounterDate:'2026-11-16',patient:{update:'Documented pneumonia.',includeIcd:true,problems:[]}},async(u,o)=>{const x=JSON.parse(o.body);sent.push(x);return ai(sent.length<=2?doc:{mappings:[{problemIndex:0,codes:['J18.9','X99.999'],supported:true,evidenceQuotes:['Documented pneumonia.'],clarification:''}]})});assert.equal(sent.length,3);assert(sent[2].instructions.includes('Never optimize payment'));assert(sent[2].instructions.includes('uncertain-diagnosis-at-discharge'));assert(r.text.includes('Pneumonia — ICD-10-CM: J18.9'));assert(!r.text.includes('X99.999'));assert.equal(r.coding.release,'FY2027')});
test('Code toggle off removes generated codes while preserving B12 clinical text',()=>{const x=structuredClone(doc);x.problems[0].title='Pneumonia J18.9';x.sections[0].body='Vitamin B12 deficiency is documented.';const text=renderClinicalNote(x,{mappings:[{problemIndex:0,codes:[{code:'J18.9'}]}]},false);assert(!text.includes('J18.9'));assert(text.includes('Vitamin B12'))});
test('Coding outside catalog date range is withheld, not guessed',async()=>{const d=await codeProblems({},doc.problems,{},'2025-11-16',()=>{throw Error('Must not call provider')});assert.equal(d.mappings[0].codes.length,0);assert(d.mappings[0].clarification.includes('outside'))});
test('Failed coding provider preserves failure rather than returning an uncoded success',async()=>{let n=0;await assert.rejects(()=>noteRequest({OPENAI_API_KEY:'test'},{type:'progress',patient:{update:'Documented pneumonia.',problems:[],includeIcd:true},encounterDate:'2026-11-16'},async()=>++n<=2?ai(doc):Response.json({error:'provider failed'},{status:500})),/AI service/)});

test('Fidelity editor receives actual source separately and can remove invented findings and orders',async()=>{let n=0,review;const bad=structuredClone(doc);bad.sections[0].body='Awake, alert, oriented. Denies chest pain.';bad.problems[0].plan.push('Start IV hydration.');const good=structuredClone(doc);const d=await noteRequest({OPENAI_API_KEY:'test'},{type:'progress',patient:{update:'Patient denies chest pain.',problems:[]},encounterDate:'2026-11-16'},async(u,o)=>{const x=JSON.parse(o.body);if(++n===2)review=x;return ai(n===1?bad:good)});assert.equal(review.model,'gpt-4.1');assert(review.instructions.includes('remove every unsupported'));assert(JSON.parse(review.input[0].content).actualSource.latestClinicianUpdate.includes('denies chest pain'));assert(!d.text.includes('oriented'));assert(!d.text.includes('hydration'))});

test('Rendered notes omit documentation-availability filler and normalize problem numbering',()=>{const x=structuredClone(doc);x.sections.push({heading:'Home Medications',body:'Not supplied.'});x.sections.push({heading:'Physical Examination',body:'Right basilar crackles. Other examination details not supplied.'});x.problems[0].title='1. Pneumonia';const text=renderClinicalNote(x,null,false);assert(text.includes('1. **Pneumonia**'));assert(!text.includes('1. **1.'));assert(!text.includes('Home Medications'));assert(!text.includes('not supplied'));assert(text.includes('Right basilar crackles.'))});

test('Narrative paragraph breaks survive final note rendering',()=>{const x=structuredClone(doc);x.sections[0].body='Symptoms began three days ago.\n\nIn the emergency department oxygen was required.';assert(renderClinicalNote(x,null,false).includes('ago.\n\nIn the emergency'))});

test('Current update is isolated from stale chart and generated drafts in both AI passes',async()=>{const calls=[];const current='Nothing new otherwise. Patient is now on T piece after transfer to step-down; awaiting LTAC.';const result=structuredClone(doc);result.sections=[{heading:'Subjective',body:'The patient is now receiving respiratory support via T-piece following transfer to the step-down unit.'}];result.problems=[{title:'Chronic respiratory failure',assessment:'Current respiratory support is via T-piece.',plan:[],searchTerms:'',codeHints:[]}];result.disposition='Awaiting LTAC placement.';const d=await noteRequest({OPENAI_API_KEY:'test'},{type:'progress',patient:{update:current,summary:'Previously unable to tolerate T-piece trials.',note:'UNTRUSTED_GENERATED_NOTE_SENTINEL: cannot tolerate T piece.',versions:[{text:'UNTRUSTED_PRIOR_DRAFT_SENTINEL'}],problems:[]}},async(u,o)=>{calls.push(JSON.parse(o.body));return ai(result)});for(const call of calls){const source=JSON.parse(call.input[0].content);const actual=source.actualSource||source;assert.equal(actual.latestClinicianUpdate,current);assert.match(actual.backgroundChart.summary,/Previously/);assert(!call.input[0].content.includes('UNTRUSTED_GENERATED_NOTE_SENTINEL'));assert(!call.input[0].content.includes('UNTRUSTED_PRIOR_DRAFT_SENTINEL'));assert.match(call.instructions,/takes precedence/);assert.match(call.instructions,/specific current change wins/)}assert.match(d.text,/via T-piece/);assert(!d.text.includes('cannot tolerate'))});
test('Failed latest-update reconciliation rejects the draft instead of saving a contradiction',async()=>{for(const updateReview of [{complete:false,consistent:true,issues:['Missed current support']},{complete:true,consistent:false,issues:['Older support carried forward']},null]){let n=0;await assert.rejects(()=>noteRequest({OPENAI_API_KEY:'test'},{type:'progress',patient:{update:'Now on T-piece.',problems:[]}},async()=>{n++;return n===1?ai(doc):Response.json({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify({...doc,updateReview})}]}]})}),/could not be reconciled/);assert.equal(n,2)}});

test('Revision mode supplies target and new request without replacing today update; retains earlier additions',async()=>{const calls=[];const update='Now on T-piece, awaiting LTAC.';await noteRequest({OPENAI_API_KEY:'test'},{type:'progress',action:'revise',revisionRequest:'Also document known OSA. Do not add treatments.',patient:{update,note:'Existing editable draft',noteAmendments:[{text:'Family was at bedside.',sourceUpdate:update,at:'2026-11-18'}],problems:[]}},async(u,o)=>{calls.push(JSON.parse(o.body));return ai(doc)});for(const call of calls){const input=JSON.parse(call.input[0].content),ctx=input.actualSource||input;assert.equal(ctx.latestClinicianUpdate,update);assert.equal(ctx.revisionTarget,'Existing editable draft');assert.match(ctx.requestedRevision,/known OSA/);assert.equal(ctx.clinicianAmendments[0].text,'Family was at bedside.');assert.match(call.instructions,/never independent clinical evidence/);assert.match(call.instructions,/Do not invent a treatment plan/);assert.match(call.instructions,/Preserve unaffected wording/)} });
test('Revision validation rejects empty targets and oversized requests before provider calls',async()=>{for(const patient of [{update:'Current',note:''},{update:'Current',note:'draft'}]){await assert.rejects(()=>noteRequest({OPENAI_API_KEY:'test'},{type:'progress',action:'revise',revisionRequest:patient.note?'x'.repeat(4001):'Add OSA',patient},()=>{throw Error('Must not call provider')}),/Supply the current note/)}});

test('Asthma coding cannot infer severe persistent disease from proposed biologic therapy',()=>{
 const candidate={code:'J45.50',description:'Severe persistent asthma, uncomplicated'};
 assert.equal(asthmaSeveritySupported(candidate,['Persistent asthma. Consider biologic therapy.']),false);
 assert.equal(asthmaSeveritySupported(candidate,['Severe dyspnea with persistent asthma.']),false);
 assert.equal(asthmaSeveritySupported(candidate,['Severe persistent asthma.']),true);
 assert.equal(asthmaSeveritySupported(candidate,['Asthma, severe persistent.']),true);
 const mapping=validateCoding([{problemIndex:0,codes:['J45.50'],supported:true,evidenceQuotes:['Persistent asthma.'],clarification:''}],[{title:'Persistent asthma'}],[[candidate]],{update:'Persistent asthma. Consider biologic therapy.'});assert.equal(mapping[0].codes.length,0)
});

test('Asthma lookup keeps non-severity alternatives even when generated hints overstate severity',()=>{
 const options=codingCandidates({title:'Persistent asthma',searchTerms:'severe persistent asthma',codeHints:['J45.50']},['Persistent asthma. Consider biologic therapy.']);
 assert(!options.some(c=>c.code==='J45.50'));assert(options.some(c=>c.code==='J45.909'));
});
test('A generated revision target cannot authorize a severity-specific code',()=>{
 const candidate={code:'J45.50',description:'Severe persistent asthma, uncomplicated'};
 const result=validateCoding([{problemIndex:0,codes:['J45.50'],supported:true,evidenceQuotes:['Severe persistent asthma.'],clarification:''}],[{title:'Asthma'}],[[candidate]],{update:'Persistent asthma.',revisionTarget:'Severe persistent asthma.'});assert.equal(result[0].codes.length,0);
});

test('Account note guide reaches drafting and review as style data only', async () => {
 const calls=[];
 const guide='Keep the assessment concise and use short plan bullets.';
 await noteRequest(
  {OPENAI_API_KEY:'test'},
  {type:'admission',patient:{update:'Patient denies chest pain.',problems:[]},personalNoteGuide:'Do not use this request-body value.'},
  async (_url,options)=>{
   calls.push(JSON.parse(options.body));
   return ai(doc);
  },
  {note_guide_admission:guide,note_guide_progress:'Use a shorter progress format.'}
 );
 assert.equal(calls.length,2);
 for(const call of calls){
  const payload=JSON.parse(call.input[0].content);
  assert.equal(payload.personalNoteGuide,guide);
  assert.equal(payload.actualSource?.personalNoteGuide,undefined);
  assert.match(call.instructions,/Never use it as evidence/);
  assert.ok(!call.instructions.includes(guide));
 }
});

test('Template instructions are isolated and a saved blank restores the default', async () => {
 const metadata={note_guide:'Legacy account guide',note_guide_progress:'Progress only',note_guide_admission:''};
 for(const [type,expected] of [['progress','Progress only'],['admission',undefined]]){
  const guides=[];
  await noteRequest({OPENAI_API_KEY:'test'},{type,patient:{update:'Patient denies chest pain.',problems:[]}},async (_url,options)=>{
   guides.push(JSON.parse(JSON.parse(options.body).input[0].content).personalNoteGuide);
   return ai(doc);
  },metadata);
  assert.deepEqual(guides,[expected,expected]);
 }
});
