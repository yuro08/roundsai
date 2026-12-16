let cloudSession=null;try{cloudSession=JSON.parse(localStorage.getItem('roundsai-session')||sessionStorage.getItem('roundsai-session')||'null')}catch{}
let cloudConfig=null,cloudAfterSignIn=null,cloudLoading=!!cloudSession,cloudReady=false,cloudAuthMode='signin';
let dischargedPatients=[],workspaceRevision=0,workspaceDirty=false,workspaceConflict=false,workspaceSaving=false,workspaceTimer=null,workspaceGeneration=0,workspaceError='';
let sessionRefresh=null,workspaceCheckedAt='',workspaceSavedAt='',workspaceRecoveryNotice='',workspaceRefreshRunning=false;
function cloudHeaders(){return cloudSession?.access_token?{Authorization:'Bearer '+cloudSession.access_token}:{}}
function accountKey(){return 'roundsai-account-'+cloudSession?.user?.id}
function workspaceData(){return {patients,discharged:dischargedPatients}}
function workspaceSaveLabel(){return !cloudSession?'Demo · saved on this device':workspaceConflict?'Sync conflict · action needed':workspaceError?'Not synced · retry saving':!cloudReady?'Loading saved census…':workspaceSaving?'Saving to your account…':workspaceDirty?'Changes waiting to sync':'Saved to your account'}
function updateSyncLabel(){document.querySelectorAll('[data-sync-status],#saved').forEach(e=>e.textContent=workspaceSaveLabel());document.querySelectorAll('[data-sync-account]').forEach(e=>e.textContent=cloudSession?.user?.email||'Demo on this device')}
function cacheWorkspace(){if(!cloudSession)return;localStorage.setItem(accountKey(),JSON.stringify({data:workspaceData(),revision:workspaceRevision,dirty:workspaceDirty}))}
function saveAccountWorkspace(){try{if(!cloudSession){localStorage.setItem(KEY,JSON.stringify(patients));return true}if(!cloudReady){toast('Your saved census is still loading. Please retry.');return false}workspaceDirty=true;workspaceGeneration++;cacheWorkspace();clearTimeout(workspaceTimer);workspaceTimer=setTimeout(flushWorkspace,650);updateSyncLabel();return true}catch{toast('Could not preserve your local draft. Export your workspace.');return false}}
async function getCloudConfig(){if(!cloudConfig){const r=await fetch('/api/config');if(!r.ok)throw Error('Could not load account configuration.');cloudConfig=await r.json()}return cloudConfig}
function cleanAccountName(value){return typeof value==='string'?value.replace(/[\u0000-\u001f\u007f]/g,'').trim().replace(/\s+/g,' ').slice(0,60):''}
function userFirstName(user){return cleanAccountName(user?.user_metadata?.first_name)||cleanAccountName(user?.user_metadata?.full_name).split(' ')[0]||''}
function accountGreetingName(){return cloudSession?cleanAccountName(cloudSession.user.firstName)||'Resident':'Demo Resident'}
function setAccountFirstName(name){if(!cloudSession)return;cloudSession.user.firstName=cleanAccountName(name);const greeting=document.querySelector('[data-account-name]');if(greeting)greeting.textContent=accountGreetingName();localStorage.setItem('roundsai-session',JSON.stringify(cloudSession))}
function storeCloudSession(result){const previous=cloudSession?.user?.id;if(previous!==result.user.id){if(previous&&workspaceDirty)cacheWorkspace();clearTimeout(workspaceTimer);patients=[];dischargedPatients=[];workspaceRevision=0;workspaceDirty=false;workspaceConflict=false;workspaceSaving=false;workspaceGeneration++;workspaceError='';workspaceRecoveryNotice='';workspaceCheckedAt='';workspaceSavedAt='';cloudReady=false;}cloudSession={access_token:result.access_token,refresh_token:result.refresh_token,expires_at:result.expires_at||Math.floor(Date.now()/1000)+(result.expires_in||3600),user:{id:result.user.id,email:result.user.email,firstName:userFirstName(result.user),betaPasswordChangeRequired:!!result.user.app_metadata?.beta_password_change_required}};localStorage.setItem('roundsai-session',JSON.stringify(cloudSession));sessionStorage.removeItem('roundsai-session')}
async function ensureCloudSession(){if(!cloudSession)return;if(cloudSession.expires_at>Date.now()/1000+90)return;if(sessionRefresh)return sessionRefresh;sessionRefresh=(async()=>{const c=await getCloudConfig();if(!cloudSession.refresh_token)throw Error('Please sign in again. Your census stays saved.');const r=await fetch(c.supabaseUrl+'/auth/v1/token?grant_type=refresh_token',{method:'POST',headers:{apikey:c.supabaseKey,'Content-Type':'application/json'},body:JSON.stringify({refresh_token:cloudSession.refresh_token})});const d=await r.json();if(!r.ok||!d.access_token)throw Error('Please sign in again. Your census stays saved.');storeCloudSession(d)})();try{await sessionRefresh}finally{sessionRefresh=null}}
async function workspaceAPI(method='GET',body){await ensureCloudSession();const r=await fetch('/api/workspace',{method,cache:'no-store',signal:AbortSignal.timeout(20000),headers:{'Content-Type':'application/json',...cloudHeaders()},...(body?{body:JSON.stringify(body)}:{})});const d=await r.json();if(d.owner?.id&&d.owner.id!==cloudSession?.user?.id){const e=Error('Your account changed. Sign in again to load the correct census.');e.status=401;throw e}if(r.ok&&d.owner?.id===cloudSession?.user?.id&&typeof d.owner.firstName==='string')setAccountFirstName(d.owner.firstName);if(!r.ok){const e=Error(d.error||'Could not sync your census.');e.status=r.status;e.code=d.code;throw e}return d}
async function flushWorkspace(){clearTimeout(workspaceTimer);if(!cloudSession||!cloudReady||!workspaceDirty||workspaceSaving||workspaceConflict)return;const owner=cloudSession.user.id,generation=workspaceGeneration,data=clone(workspaceData());workspaceSaving=true;workspaceError='';updateSyncLabel();try{const d=await workspaceAPI('PUT',{data,revision:workspaceRevision});if(cloudSession?.user.id!==owner)return;workspaceRevision=d.revision;workspaceSavedAt=d.updated_at||workspaceSavedAt;workspaceCheckedAt=new Date().toISOString();if(workspaceGeneration===generation)workspaceDirty=false;cacheWorkspace()}catch(e){workspaceError=e.message;if(e.status===409){workspaceConflict=true;toast('Census changed on another device. Open Account to resolve.')}else toast(e.message)}finally{workspaceSaving=false;updateSyncLabel();if(workspaceDirty&&!workspaceConflict&&!workspaceError)workspaceTimer=setTimeout(flushWorkspace,300)}}
function applyWorkspace(data){patients=(data?.patients||[]).map(migrate);dischargedPatients=(data?.discharged||[]).map(migrate);selected=patients.some(p=>p.id===selected)?selected:patients[0]?.id;if(route==='patient'&&!current())route='census'}
function recoveryKey(){return 'roundsai-recovery-'+cloudSession?.user?.id}
function readRecoveries(){try{return JSON.parse(localStorage.getItem(recoveryKey())||'[]')}catch{return []}}
function preserveDeviceDraft(snapshot,reason){const versions=readRecoveries();if(versions.some(x=>x.revision===snapshot.revision&&RoundsSync.equal(x.data,snapshot.data)))return;versions.unshift({id:crypto.randomUUID(),at:new Date().toISOString(),reason,revision:snapshot.revision,data:clone(snapshot.data)});localStorage.setItem(recoveryKey(),JSON.stringify(versions))}
function readAccountCache(){try{return JSON.parse(localStorage.getItem(accountKey())||'null')}catch{return null}}
async function loadAccountWorkspace(){
 if(cloudSession?.user?.betaPasswordChangeRequired){patients=[];dischargedPatients=[];workspaceDirty=false;workspaceRevision=0;cloudReady=false;cloudLoading=false;render();betaPasswordScreen();return}
 if(!cloudSession)return;
 const owner=cloudSession.user.id;workspaceError='';workspaceConflict=false;let cached=readAccountCache();
 try{
  const remote=await workspaceAPI();if(cloudSession?.user.id!==owner)return;if(cloudReady&&remote.revision<workspaceRevision)return;
  cached=readAccountCache();const result=RoundsSync.resolve(remote,cached);
  if(result.recovery){preserveDeviceDraft(result.recovery,'Unsynced changes from an older cloud revision');workspaceRecoveryNotice='Latest cloud census loaded. An unsynced device draft is preserved in Account → Review device drafts.'}
  if(result.mode==='blocked'){applyWorkspace(result.data);workspaceRevision=result.revision;workspaceDirty=true;workspaceConflict=true;cloudReady=true;throw Error('The cloud copy could not be matched to this device draft. Export the draft before recovering it.')}
  if(result.mode==='new'){applyWorkspace({patients:clone(seed),discharged:[]});workspaceRevision=0;workspaceDirty=true}else{applyWorkspace(result.data);workspaceRevision=result.revision;workspaceDirty=result.dirty}
  cloudReady=true;if(typeof recoverDetachedNotes==='function')recoverDetachedNotes();workspaceSavedAt=remote.updated_at||'';workspaceCheckedAt=new Date().toISOString();cacheWorkspace();if(workspaceDirty&&!workspaceConflict)await flushWorkspace();
 }catch(e){if(cloudSession?.user.id!==owner)return;if(cached){applyWorkspace(cached.data);workspaceRevision=cached.revision;workspaceDirty=!!cached.dirty;cloudReady=true}else{applyWorkspace({patients:[],discharged:[]})}workspaceError=e.message;if(e.code==='PASSWORD_CHANGE_REQUIRED'){cloudSession.user.betaPasswordChangeRequired=true;cloudLoading=false;render();betaPasswordScreen();return}throw e}
 finally{if(cloudSession?.user.id===owner){cloudLoading=false;render();updateSyncLabel();if(workspaceRecoveryNotice)toast(workspaceRecoveryNotice)}}
}
function syncStatusLine(){return '<p class="footnote"><span data-sync-account>'+esc(cloudSession?.user?.email||'Demo on this device')+'</span> · <span data-sync-status>'+esc(workspaceSaveLabel())+'</span> '+(cloudSession?' · revision '+workspaceRevision+' · '+patients.length+' active ':'')+(cloudSession?'<button class="text-button" id="retryWorkspace">Sync now</button>':'')+'</p>'+(workspaceError||workspaceConflict||workspaceRecoveryNotice?'<div class="callout">'+esc(workspaceError||workspaceRecoveryNotice||'Unsynced changes need review.')+' <button class="text-button" id="profile">Open Account</button></div>':'')}
async function refreshCloudWorkspace(){
 if(!cloudSession||!cloudReady||workspaceSaving||workspaceRefreshRunning||(typeof noteBuilds!=='undefined'&&noteBuilds.size>0)||document.visibilityState==='hidden'||document.querySelector('dialog[open],[data-presentation-loading]')||document.activeElement?.matches?.('input,textarea,select,[contenteditable="true"]'))return;
 workspaceRefreshRunning=true;const owner=cloudSession.user.id,generation=workspaceGeneration;
 try{if(workspaceConflict){await loadAccountWorkspace();return}if(workspaceDirty){await flushWorkspace();return}const d=await workspaceAPI();if(cloudSession?.user.id!==owner||workspaceDirty||workspaceGeneration!==generation)return;workspaceCheckedAt=new Date().toISOString();workspaceError='';if(d.data&&d.revision!==workspaceRevision){applyWorkspace(d.data);workspaceRevision=d.revision;workspaceSavedAt=d.updated_at||'';cacheWorkspace();render()}updateSyncLabel()}catch(e){workspaceError=e.message;updateSyncLabel()}finally{workspaceRefreshRunning=false}
}
async function cloudSignIn(afterLogin,mode='signin'){cloudAfterSignIn=afterLogin||null;cloudAuthMode=mode;try{const c=await getCloudConfig();if(!c.supabaseUrl||!c.supabaseKey)throw Error('Account access is not configured yet.');modal(mode==='signup'?'Your own workspace.':'Welcome back.',`<div class="login-badge">${icon('spark')} ROUNDSAI</div><p class="login-welcome">${mode==='signup'?'Create your account to keep your census across devices.':'Sign in to your saved rounding workspace.'}</p><form id="cloudLogin">${mode==='signup'?'<label for="cloudFirstName">First name</label><input id="cloudFirstName" type="text" autocomplete="given-name" maxlength="60" required>':''}<label for="cloudEmail">Email</label><input id="cloudEmail" type="email" autocomplete="username" required><label for="cloudPassword">Password</label><input id="cloudPassword" type="password" autocomplete="${mode==='signup'?'new-password':'current-password'}" ${mode==='signup'?'minlength="8"':''} required><p id="cloudError" class="form-error" role="alert"></p><button class="primary full">${mode==='signup'?'Create account':'Sign in'} ${icon('arrow')}</button></form><button id="switchAuthMode" class="text-button full">${mode==='signup'?'Already have an account? Sign in':'New here? Create an account'}</button><p class="login-footnote">Beta · Fictional cases only.</p>`,false)}catch(e){toast(e.message)}}
document.addEventListener('submit',async e=>{if(e.target.id!=='cloudLogin')return;e.preventDefault();const email=$('#cloudEmail').value.trim(),password=$('#cloudPassword').value,b=e.target.querySelector('button');b.disabled=true;try{const c=await getCloudConfig(),signup=cloudAuthMode==='signup';const firstName=signup?cleanAccountName($('#cloudFirstName').value):'';if(signup&&!firstName)throw Error('Enter your first name.');const r=await fetch(c.supabaseUrl+'/auth/v1/'+(signup?'signup':'token?grant_type=password'),{method:'POST',headers:{apikey:c.supabaseKey,'Content-Type':'application/json'},body:JSON.stringify({email,password,...(signup?{data:{first_name:firstName}}:{})})});const result=await r.json();if(!r.ok)throw Error(result.msg||result.error_description||result.message||'Account access failed. Please try again.');if(!result.access_token){modal('Check your email',`<p>Open the confirmation email to verify your account, then return here to sign in.</p><p class="muted">If it does not arrive, check spam or contact the beta organizer.</p><button id="cloudLoginOpen" class="primary full">Back to sign in</button>`,false);return}resetLearning();storeCloudSession(result);if(cloudSession.user.betaPasswordChangeRequired){patients=[];dischargedPatients=[];workspaceDirty=false;workspaceRevision=0;cloudReady=false;close();cloudLoading=false;render();betaPasswordScreen();return}close();cloudLoading=true;render();await loadAccountWorkspace();if(cloudAfterSignIn){const callback=cloudAfterSignIn;cloudAfterSignIn=null;await callback()}else{close();render()}toast('Your saved workspace is ready.')}catch(err){if($('#cloudError')){$('#cloudError').textContent=err.message;b.disabled=false}else{cloudLoading=false;render();toast(err.message);accountScreen()}}});
function accountScreen(){modal('Your account',`<div class="account-card"><span class="avatar">DR</span><div><strong>${cloudSession?'Signed in':'Not signed in'}</strong><small>${esc(cloudSession?.user?.email||'Create an account for your own census.')}</small></div></div>${cloudSession?`<form id="accountNameForm"><label for="accountFirstName">First name</label><input id="accountFirstName" type="text" autocomplete="given-name" maxlength="60" value="${esc(cloudSession.user.firstName||'')}" required><p id="accountNameError" class="form-error" role="alert"></p><button class="full">Save name</button></form>`:''}<p data-sync-status>${esc(workspaceSaveLabel())}</p><small>${patients.length} active patients · Cloud revision ${workspaceRevision}${workspaceCheckedAt?' · Last checked '+esc(new Date(workspaceCheckedAt).toLocaleTimeString()):''}</small>${readRecoveries().length?'<button id="reviewDeviceDrafts" class="full">Review device drafts</button>':''}${workspaceRecoveryNotice?'<p class="callout">'+esc(workspaceRecoveryNotice)+'</p>':''}${workspaceError?`<p class="form-error">${esc(workspaceError)}</p>`:''}${workspaceConflict?'<p>Your draft is preserved on this device. Export it before loading the newer census.</p><button id="exportWorkspaceDraft" class="full">Export this device’s draft</button><button id="loadLatestWorkspace" class="full">Load latest saved census</button>':'<button id="retryWorkspace" class="full">Sync census now</button>'}${typeof pendingGeneratedNotes==='function'&&pendingGeneratedNotes().length?'<button id="exportCompletedNotes" class="full">Export preserved completed notes</button>':''}<p class="muted">Beta testing uses fictional cases only.</p><button id="cloudLoginOpen" class="text-button full">Sign in again</button>${cloudSession?'<button id="cloudLogout" class="full">Sign out on this device</button>':'<button id="cloudLoginOpen" class="primary full">Sign in</button>'}<button id="exportWorkspaceDraft" class="text-button full">Export workspace</button>${localStorage.getItem(KEY)&&cloudSession?'<button id="importLegacy" class="text-button full">Recover patients from this browser</button>':''}`,false)}
function resetLearning(){if(typeof learningState!=='undefined'){learningState={loaded:false,loading:false,error:'',questions:[],isReviewer:false};adminState={loaded:false,loading:false,error:'',questions:[]};quizState=null;featureErrors.clear()}}
document.addEventListener('click',async e=>{const b=e.target.closest('button');if(!b)return;if(b.id==='switchAuthMode')cloudSignIn(cloudAfterSignIn,cloudAuthMode==='signin'?'signup':'signin');if(b.id==='cloudLoginOpen')cloudSignIn(async()=>{close();render()});if(b.id==='exportCompletedNotes')download(JSON.stringify(pendingGeneratedNotes(),null,2),'RoundsAI-completed-drafts.json');if(b.id==='exportWorkspaceDraft')download(JSON.stringify(workspaceData(),null,2),'RoundsAI-workspace.json');if(b.id==='retryWorkspace'){try{if(!cloudReady||workspaceConflict)await loadAccountWorkspace();else if(workspaceDirty)await flushWorkspace();else await loadAccountWorkspace();accountScreen()}catch(e){toast(e.message)}}if(b.id==='loadLatestWorkspace')modal('Load saved census?',`<p>This replaces the draft on this device with the latest account copy. Export the draft first if you need to keep its changes.</p><button id="confirmLoadLatest" class="primary full">Load saved census</button><button id="close" class="text-button full">Keep draft</button>`,false);if(b.id==='confirmLoadLatest'){try{const remote=await workspaceAPI();if(workspaceDirty)preserveDeviceDraft({data:workspaceData(),revision:workspaceRevision},'Before explicitly loading the cloud census');applyWorkspace(remote.data);workspaceRevision=remote.revision;workspaceDirty=false;workspaceConflict=false;workspaceError='';cacheWorkspace();close();render()}catch(e){toast(e.message)}}if(b.id==='importLegacy'){let old=[];try{old=JSON.parse(localStorage.getItem(KEY)||'[]')}catch{}modal('Recover this browser’s patients',`<p>These records belong to this browser’s earlier demo, not a verified account. Only import fictional patients you created.</p><div>${old.map((p,i)=>`<label class="task"><input type="checkbox" data-legacy="${i}"><span>${esc(p.name)}</span></label>`).join('')}</div><button id="confirmLegacyImport" class="primary full">Import selected fictional patients</button>`,false)}if(b.id==='confirmLegacyImport'){const old=JSON.parse(localStorage.getItem(KEY)||'[]');document.querySelectorAll('[data-legacy]:checked').forEach(el=>{const p=migrate(old[+el.dataset.legacy]);p.id=crypto.randomUUID();patients.push(p)});save();close();go('census')}
 if(b.id==='cloudLogout'){if(typeof flushOrganizer==='function'){await flushOrganizer();if(organizerHasPending()){modal('Organizer changes still on this device','<p>Your tasks have not reached your account. Open Organize to retry syncing or export the draft before signing out.</p><button id="orgGoSync" class="primary full">Open Organize</button>',false);return}}await flushWorkspace();if(workspaceDirty){modal('Changes still on this device',`<p>Your latest changes have not reached your account. Retry syncing before signing out, or export your draft.</p><button id="retryWorkspace" class="primary full">Retry sync</button><button id="exportWorkspaceDraft" class="full">Export draft</button>`,false);return}try{await ensureCloudSession();const c=await getCloudConfig();await fetch(c.supabaseUrl+'/auth/v1/logout?scope=local',{method:'POST',headers:{apikey:c.supabaseKey,...cloudHeaders()}})}catch{}clearTimeout(workspaceTimer);cloudSession=null;cloudReady=false;localStorage.removeItem('roundsai-session');sessionStorage.removeItem('roundsai-session');patients=clone(seed).map(migrate);dischargedPatients=[];workspaceRevision=0;workspaceDirty=false;workspaceConflict=false;workspaceError='';workspaceRecoveryNotice='';workspaceCheckedAt='';resetLearning();welcomePreview=false;close();render();toast('Signed out. Your census stays in your account.')}
 if(b.id==='dischargePatient'){const p=current();modal('Discharge from census?',`<p>Move <strong>${esc(p.name)}</strong> out of your active census. Their chart and notes will stay in Discharged patients.</p><button id="confirmDischarge" class="primary full">${icon('check')} Discharge patient</button><button id="close" class="text-button full">Keep on census</button>`,false)}if(b.id==='confirmDischarge'){const p=current();if(!p)return;p.dischargedAt=new Date().toISOString();dischargedPatients.push(p);patients=patients.filter(x=>x.id!==p.id);save();close();go('census');toast('Discharged. Chart preserved.')}
 if(b.id==='showDischarged')modal('Discharged patients',dischargedPatients.length?dischargedPatients.map(p=>`<div class="plain-card"><strong>${esc(p.name)}</strong><p>${esc(p.reason)}</p><small>Discharged ${esc(new Date(p.dischargedAt).toLocaleDateString())}</small><button class="text-button full" data-restore-patient="${esc(p.id)}">Restore to census</button></div>`).join(''):'<p class="muted">No discharged patients yet.</p>',false);
 if(b.dataset.restorePatient){const p=dischargedPatients.find(x=>x.id===b.dataset.restorePatient);if(!p)return;delete p.dischargedAt;patients.push(p);dischargedPatients=dischargedPatients.filter(x=>x.id!==p.id);save();close();go('census');toast('Restored to census.')}
});
window.addEventListener('online',()=>{if(workspaceDirty)flushWorkspace()});
window.addEventListener('beforeunload',e=>{if(workspaceDirty){e.preventDefault();e.returnValue=''}});
window.addEventListener('focus',refreshCloudWorkspace);
window.addEventListener('pageshow',refreshCloudWorkspace);
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')refreshCloudWorkspace()});
setInterval(refreshCloudWorkspace,30000);
setInterval(()=>{if(cloudSession)ensureCloudSession().catch(()=>{})},60000);
if(cloudSession)setTimeout(async()=>{try{await loadAccountWorkspace()}catch(e){toast(e.message);accountScreen()}},0);

function betaPasswordScreen(){modal('Make this account yours.',`<p>Choose your own password before opening your beta workspace. Use at least 8 characters.</p><form id="betaPasswordForm"><label for="betaNewPassword">New password</label><input id="betaNewPassword" type="password" autocomplete="new-password" minlength="8" maxlength="128" required><label for="betaConfirmPassword">Confirm password</label><input id="betaConfirmPassword" type="password" autocomplete="new-password" minlength="8" maxlength="128" required><p id="betaPasswordError" class="form-error" role="alert"></p><button class="primary full">Save password</button></form>`,false)}
document.addEventListener('submit',async e=>{if(e.target.id!=='betaPasswordForm')return;e.preventDefault();const b=e.target.querySelector('button'),err=$('#betaPasswordError');b.disabled=true;try{const password=$('#betaNewPassword').value;if(password!==$('#betaConfirmPassword').value)throw Error('Passwords do not match.');await ensureCloudSession();const r=await fetch('/api/password',{method:'POST',headers:{'Content-Type':'application/json',...cloudHeaders()},body:JSON.stringify({password})}),d=await r.json();if(!r.ok)throw Error(d.error||'Could not change password.');$('#betaNewPassword').value='';$('#betaConfirmPassword').value='';cloudSession=null;cloudReady=false;localStorage.removeItem('roundsai-session');sessionStorage.removeItem('roundsai-session');close();render();await cloudSignIn(cloudAfterSignIn);toast('Password saved. Sign in with your new password.')}catch(e){err.textContent=e.message;b.disabled=false}});

function deviceDraftsScreen(){const versions=readRecoveries();modal('Preserved device drafts',`<p>These unsynced snapshots are kept on this device. The current cloud census stays unchanged until you explicitly recover selected patients.</p>${versions.map(v=>`<div class="plain-card"><strong>${esc(new Date(v.at).toLocaleString())}</strong><p>${(v.data.patients||[]).length} active · ${(v.data.discharged||[]).length} discharged · revision ${v.revision}</p><button class="full" data-review-draft="${esc(v.id)}">Review patients</button><button class="text-button full" data-export-draft="${esc(v.id)}">Export draft</button></div>`).join('')||'<p>No preserved device drafts.</p>'}`,false)}
function reviewDeviceDraft(id){const v=readRecoveries().find(v=>v.id===id);if(!v)return;const entries=[...(v.data.patients||[]).map(p=>({p,discharged:false})),...(v.data.discharged||[]).map(p=>({p,discharged:true}))];modal('Choose patients to recover',`<p>Select only the versions you want to recover. Selected records replace the current version on this device and will sync to your account. A snapshot of your current census is preserved first.</p><form id="recoverDraftForm" data-draft="${esc(v.id)}">${entries.map((x,i)=>`<label class="task"><input type="checkbox" data-recover-patient="${i}"><span>${esc(x.p.name)} · ${x.discharged?'Discharged':'Active'}${[...patients,...dischargedPatients].some(p=>p.id===x.p.id)?' · replaces current version':' · adds this patient'}</span></label>`).join('')}<p class="form-error" id="recoveryError"></p><button class="primary full">Recover selected patients</button></form>`,false)}
document.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;if(b.id==='reviewDeviceDrafts')deviceDraftsScreen();if(b.dataset.reviewDraft)reviewDeviceDraft(b.dataset.reviewDraft);if(b.dataset.exportDraft){const v=readRecoveries().find(x=>x.id===b.dataset.exportDraft);if(v)download(JSON.stringify(v.data,null,2),'RoundsAI-device-draft.json')}});
document.addEventListener('submit',e=>{if(e.target.id!=='recoverDraftForm')return;e.preventDefault();try{const v=readRecoveries().find(x=>x.id===e.target.dataset.draft);if(!v||!cloudReady||workspaceConflict)throw Error('Sync your cloud census before recovering selected patients.');const indices=[...e.target.querySelectorAll('[data-recover-patient]:checked')].map(x=>Number(x.dataset.recoverPatient));if(!indices.length)throw Error('Select at least one patient.');preserveDeviceDraft({data:workspaceData(),revision:workspaceRevision},'Before recovering selected device-draft patients');const entries=[...(v.data.patients||[]).map(p=>({p,discharged:false})),...(v.data.discharged||[]).map(p=>({p,discharged:true}))];for(const i of indices){const x=entries[i];if(!x)continue;const old=[...patients,...dischargedPatients].find(p=>p.id===x.p.id),p=migrate(clone(x.p));p.rev=Math.max(p.rev||0,old?.rev||0)+1;p.reviewed=false;patients=patients.filter(a=>a.id!==p.id);dischargedPatients=dischargedPatients.filter(a=>a.id!==p.id);(x.discharged?dischargedPatients:patients).push(p)}if(!save())throw Error('The recovered changes could not sync yet. Export your draft before leaving.');close();render();toast('Selected patients recovered. Syncing to your account.')}catch(err){$('#recoveryError').textContent=err.message}});

document.addEventListener('submit',async e=>{
 if(e.target.id!=='accountNameForm')return;
 e.preventDefault();const button=e.target.querySelector('button'),error=$('#accountNameError'),owner=cloudSession?.user?.id;button.disabled=true;
 try{
  const firstName=cleanAccountName($('#accountFirstName').value);if(!firstName)throw Error('Enter your first name.');
  await ensureCloudSession();if(!owner||cloudSession?.user?.id!==owner)throw Error('Your account changed. Please reopen Account.');
  const c=await getCloudConfig(),r=await fetch(c.supabaseUrl+'/auth/v1/user',{method:'PUT',headers:{apikey:c.supabaseKey,...cloudHeaders(),'Content-Type':'application/json'},body:JSON.stringify({data:{first_name:firstName}}),signal:AbortSignal.timeout(15000)}),d=await r.json();
  if(!r.ok)throw Error(d.msg||d.message||'Could not save your name. Please retry.');
  if(cloudSession?.user?.id!==owner)return;
  if(d.id!==owner)throw Error('Could not verify your account. Please sign in again.');
  setAccountFirstName(userFirstName(d));close();render();toast('Name saved.');
 }catch(err){error.textContent=err.message;button.disabled=false}
});

// Refresh display metadata separately from census sync, including older cached sessions.
let accountProfileRefresh=null;
async function refreshAccountProfile(){
 const owner=cloudSession?.user?.id;if(!owner)return;
 if(accountProfileRefresh?.owner===owner)return accountProfileRefresh.promise;
 const task={owner};accountProfileRefresh=task;
 task.promise=(async()=>{
  try{
   await ensureCloudSession();if(cloudSession?.user?.id!==owner)return;
   const c=await getCloudConfig();if(cloudSession?.user?.id!==owner)return;
   const r=await fetch(c.supabaseUrl+'/auth/v1/user',{cache:'no-store',headers:{apikey:c.supabaseKey,...cloudHeaders()},signal:AbortSignal.timeout(15000)});
   if(!r.ok)return;const user=await r.json();
   if(user.id!==owner||cloudSession?.user?.id!==owner)return;
   setAccountFirstName(userFirstName(user));
  }catch{}finally{if(accountProfileRefresh===task)accountProfileRefresh=null}
 })();return task.promise;
}
window.addEventListener('focus',refreshAccountProfile);
window.addEventListener('pageshow',refreshAccountProfile);
window.addEventListener('online',refreshAccountProfile);
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')refreshAccountProfile()});
if(cloudSession)setTimeout(refreshAccountProfile,0);

let customNoteTemplates={owner:null,items:[],loaded:false,loading:null};
function accountCustomNoteTemplates(){
 return customNoteTemplates.owner===cloudSession?.user?.id?customNoteTemplates.items:[];
}
async function loadNoteTemplates(refresh=false){
 const owner=cloudSession?.user?.id;
 if(!owner)return [];
 if(customNoteTemplates.owner!==owner)customNoteTemplates={owner,items:[],loaded:false,loading:null};
 const state=customNoteTemplates;
 if(state.loading)return state.loading;
 if(state.loaded&&!refresh)return state.items;
 state.loading=(async()=>{
  await ensureCloudSession();
  if(cloudSession?.user?.id!==owner)return [];
  const response=await fetch('/api/note',{cache:'no-store',headers:cloudHeaders(),signal:AbortSignal.timeout(12000)});
  if(!response.ok)throw Error('Could not load additional note templates.');
  const data=await response.json();
  if(cloudSession?.user?.id!==owner)return [];
  state.items=data.templates;
  state.loaded=true;
  return state.items;
 })().finally(()=>{state.loading=null});
 return state.loading;
}
async function refreshNoteTemplateSelect(){
 const select=$('#template');
 if(!select||!cloudSession||customNoteTemplates.loaded&&customNoteTemplates.owner===cloudSession.user.id)return;
 try{
  await loadNoteTemplates();
  if(!select.isConnected)return;
  const p=current();
  if(!p)return;
  select.innerHTML=Object.entries(noteTemplateLabels()).map(([id,name])=>`<option value="${esc(id)}">${esc(name)}</option>`).join('');
  if(!Array.from(select.options).some(option=>option.value===p.template))select.add(new Option('Custom note',p.template));
  select.value=p.template;
  const baseType=baseNoteTemplate(p.template);
  if(baseType!==p.template&&['admission','consult'].includes(baseType)&&!$('#hpi'))render();
 }catch{/* Built-in templates remain usable. */}
}
async function editPersonalNoteGuide(initialType='progress'){
 const owner=cloudSession?.user?.id;
 if(!owner){await cloudSignIn(()=>editPersonalNoteGuide(initialType));return}
 try{await loadNoteTemplates(true)}catch{/* Use any previously loaded templates. */}
 if(cloudSession?.user?.id!==owner)return;
 const labels=noteTemplateLabels();
 modal('Train your AI',`<p class="intro small">Tell RoundsAI how you want each note template written. Your instructions apply to future drafts.</p>
 <form id="personalNoteGuideForm">
 <label for="noteGuideTemplate">Note template</label>
 <select id="noteGuideTemplate">${Object.entries(labels).map(([type,label])=>`<option value="${type}" ${type===initialType?'selected':''}>${esc(type==='admission'?'Admission H&P / HPI':label)}</option>`).join('')}</select>
 <label for="personalNoteGuide">Writing instructions</label>
 <textarea id="personalNoteGuide" rows="7" maxlength="2000" placeholder="Example: Write the HPI chronologically and use short bullets for each plan."></textarea>
 <p class="footnote">Use general writing preferences. Leave blank and save to restore this template’s default style.</p>
 <p id="personalNoteGuideStatus" class="form-error" role="status" aria-live="polite"></p>
 <button type="submit" class="primary full">Save template instructions</button>
 </form>`,false);
 const form=$('#personalNoteGuideForm'),select=$('#noteGuideTemplate'),field=$('#personalNoteGuide');
 const button=form.querySelector('button'),status=$('#personalNoteGuideStatus');
 const drafts=new Map();
 select.disabled=field.disabled=button.disabled=true;

 try{
  const user=await noteGuideAccountRequest(owner);
  if(!form.isConnected)return;
  const metadata=user.user_metadata||{};
  for(const type of Object.keys(labels)){
   const guide=metadata['note_guide_'+type]??metadata.note_guide;
   drafts.set(type,typeof guide==='string'?guide.slice(0,2000):'');
  }
  field.value=drafts.get(select.value);
  select.disabled=field.disabled=button.disabled=false;
 }catch(err){
  if(form.isConnected)status.textContent=err.message;
  return;
 }

 field.addEventListener('input',()=>{drafts.set(select.value,field.value);status.textContent='';});
 select.addEventListener('change',()=>{field.value=drafts.get(select.value);status.textContent='';});
 form.addEventListener('submit',async e=>{
  e.preventDefault();
  if(button.disabled)return;
  const type=select.value,guide=field.value.trim().slice(0,2000);
  select.disabled=field.disabled=button.disabled=true;
  status.textContent='';
  try{
   await noteGuideAccountRequest(owner,{['note_guide_'+type]:guide});
   if(form.isConnected){
    drafts.set(type,guide);
    field.value=guide;
    status.textContent=labels[type]+' instructions saved.';
   }
  }catch(err){
   if(form.isConnected)status.textContent=err.message;
  }finally{
   if(form.isConnected)select.disabled=field.disabled=button.disabled=false;
  }
 });
}
async function noteGuideAccountRequest(owner,updates){
 const config=await getCloudConfig();
 await ensureCloudSession();
 if(!owner||cloudSession?.user.id!==owner)throw Error('Your account changed. Reopen Train your AI.');
 const reading=updates===undefined;
 const r=await fetch(config.supabaseUrl+'/auth/v1/user',{
  method:reading?'GET':'PUT',cache:'no-store',
  headers:{apikey:config.supabaseKey,...cloudHeaders(),'Content-Type':'application/json'},
  ...(reading?{}:{body:JSON.stringify({data:updates})}),
  signal:AbortSignal.timeout(15000)
 });
 const user=await r.json();
 if(!r.ok||user.id!==owner)throw Error(reading?'Could not load your instructions. Reopen the guide to retry.':'Could not save your instructions. Please retry.');
 if(cloudSession?.user.id!==owner)throw Error('Your account changed. Reopen Train your AI.');
 return user;
}
