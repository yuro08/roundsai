import test from 'node:test';
import assert from 'node:assert/strict';
import {noteRequest} from '../server/settings.mjs';

const custom='custom-'+'a'.repeat(32);
const env={OPENAI_API_KEY:'test',ROUNDSAI_SETTINGS:{[custom]:{config:{name:'Custom',baseType:'progress',instructions:'Use short sentences.'}}}};
for(const type of ['progress','admission','consult','icu',custom]){
 for(const mode of ['repair','missing','ignored','ok']){
  test(type+' personal requirements '+mode,async()=>{
   const heading=type==='progress'?'Physical Examination':'Interval Respiratory Findings';
   const guide='Use concise sentences. Include a separate '+heading+' section.';
   const exam=mode==='missing'?'':'Today on exam, bilateral wheezing.';
   const calls=[];
   const result=await noteRequest(env,{type,patient:{exam,update:'Reports cough.',problems:[]}},async(url,options)=>{
    const call=JSON.parse(options.body),name=call.text.format.name;
    calls.push(name);
    const data=JSON.parse(call.input[0].content);
    assert.equal(data.personalNoteGuide,guide);
    assert.equal(data.actualSource?.personalNoteGuide,undefined);
    assert.equal((data.actualSource||data).backgroundChart.exam,exam);
    assert.ok(call.text.format.schema.required.includes('guideChecks'));
    const doc={sections:[{heading:'History',body:'Reports cough.'}],problems:[],disposition:'',generalManagement:'',missing:[],
      guideChecks:[{instruction:'Concise sentences',heading:'',status:'applied',reason:''},
      {instruction:'Include requested section',heading,status:exam?'applied':'needs_input',reason:exam?'':'Confirm current findings.'}]};
    if(mode==='ok'||mode==='repair'&&name!=='clinical_note_fidelity_review')doc.sections.push({heading,body:'Bilateral wheezing.'});
    if(name!=='clinical_note')doc.updateReview={complete:true,consistent:true,issues:[]};
    return Response.json({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify(doc)}]}]});
   },{note_guide:'Wrong fallback',note_guide_icu:'Unrelated', ['note_guide_'+type]:guide});
   assert.equal(result.text.includes('**'+heading+'**\nBilateral wheezing.'),['repair','ok'].includes(mode));
   assert.equal(result.missing.length,['missing','ignored'].includes(mode)?1:0);
   assert.equal(calls.length,['repair','ignored'].includes(mode)?3:2);
   assert.ok(!result.text.includes('Confirm current')&&!result.structure.guideChecks);
  });
 }
}