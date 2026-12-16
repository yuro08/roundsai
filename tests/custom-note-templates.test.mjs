import test from 'node:test';
import assert from 'node:assert/strict';
import {createCloudAPI} from '../server/cloud-api.mjs';
import workspace from '../server/admin-workspace.mjs';
import {adminStorage} from '../server/admin-storage.mjs';
import {handle as adminBridge} from '../supabase/functions/roundsai-admin-bridge/index.mjs';

test('Custom templates use the signed-in account guide without exposing it through the catalog', async () => {
 const templateId='custom-'+ 'a'.repeat(32);
 const received=[];
 const config={name:'Night coverage',baseType:'progress',instructions:'Keep the documented interval events in chronological order.'};
 const draft={sections:[{heading:'Subjective',body:'The patient reports fatigue.'}],problems:[],generalManagement:'',disposition:'',missing:[],updateReview:{complete:true,consistent:true,issues:[]}};
 const api=createCloudAPI(()=>({SUPABASE_URL:'https://auth.example',SUPABASE_ANON_KEY:'fake',OPENAI_API_KEY:'fake'}),async (url,options)=>{
  if(url==='https://auth.example/auth/v1/user'){
   const token=options.headers.Authorization;
   return Response.json({id:token,email_confirmed_at:'yes',user_metadata:{['note_guide_'+templateId]:token==='Bearer one'?'Use short paragraphs.':'Use short bullets.'}});
  }
  if(url.includes('/roundsai_live_settings?'))return Response.json([{workflow:templateId,config,release_id:'release'}]);
  if(url.endsWith('/roundsai_activity'))return Response.json({});
  assert.equal(url,'https://api.openai.com/v1/responses');
  received.push(JSON.parse(options.body));
  return Response.json({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify(draft)}]}]});
 });
 const catalog=await api.fetch(new Request('https://rounds.example/api/note',{headers:{authorization:'Bearer one'}}));
 assert.deepEqual(await catalog.json(),{templates:[{id:templateId,name:config.name,baseType:'progress'}]});
 for(const token of ['one','two']){
  const response=await api.fetch(new Request('https://rounds.example/api/note',{method:'POST',headers:{origin:'https://rounds.example',authorization:'Bearer '+token},body:JSON.stringify({type:templateId,patient:{update:'Reports fatigue.'},personalNoteGuide:'Spoofed guide',userId:'one'})}));
  const note=await response.json();
  assert.equal(response.status,200,note.error);
  assert.equal(note.templateName,config.name);
 }
 assert.match(received[0].instructions,/chronological order/);
 assert.deepEqual(received.map(x=>JSON.parse(x.input[0].content).personalNoteGuide),['Use short paragraphs.','Use short paragraphs.','Use short bullets.','Use short bullets.']);
});

test('Admin can create and list a draft template through authenticated document storage', async () => {
 const env={SUPABASE_URL:'https://db.example',SUPABASE_ANON_KEY:'anon',SUPABASE_SERVICE_ROLE_KEY:'service'};
 const account={id:'fixture',email:'admin@example.invalid',email_confirmed_at:'yes',app_metadata:{roundsai_admin:true}};
 const documents=new Map();
 const db=async (url,options)=>{
  if(url.endsWith('/auth/v1/user'))return Response.json(account);
  if(url.includes('id=like.profile:custom-'))return Response.json([...documents.values()].filter(row=>row.id.startsWith('profile:custom-')));
  if(url.includes('id=eq.'))return Response.json([]);
  assert.equal(options.method,'POST');
  assert.ok(url.endsWith('/rpc/roundsai_admin_document_write'));
  const {p_id:id,p_payload:payload,p_revision:revision}=JSON.parse(options.body);
  documents.set(id,{id,payload,revision:revision+1});
  return Response.json(true);
 };
 const storage=adminStorage(env,'Bearer fixture',(url,options)=>adminBridge(new Request(url,options),env,db),account.email);
 const headers={'oai-authenticated-user-email':account.email,origin:'https://rounds.example','content-type':'application/json'};
 const request=(path,body)=>workspace.fetch(new Request('https://rounds.example/api/'+path,{headers,...(body?{method:'POST',body:JSON.stringify(body)}:{})}),{DB:storage});
 const result=await request('profile',{action:'create',name:'Night coverage',baseType:'progress'});
 assert.equal(result.status,201);
 const {profile}=await result.json();
 assert.equal(profile.baseType,'progress');
 assert.equal(profile.activeVersion,null);
 assert.equal(profile.revision,1);
 const listing=await request('profiles');
 assert.equal(listing.status,200);
 assert.deepEqual((await listing.json()).profiles.find(item=>item.type===profile.type),profile);
});
