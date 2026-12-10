// Ejecutor local de Appium. No cambia Firebase ni Supabase ni el codigo cliente.
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root=dirname(fileURLToPath(import.meta.url));
const version=process.argv[process.argv.indexOf('--android')+1];
if(!['15','17'].includes(version))throw new Error('Selecciona --android 15 o --android 17.');
const allowedCases=['EVA3-01','EVA3-02','EVA3-03','EVA3-04','EVA3-05','EVA3-06','EVA3-CAM','EVA3-GPS'];
const selected=process.argv.includes('--cases')?process.argv[process.argv.indexOf('--cases')+1].split(','):undefined;
if(selected?.some(id=>!allowedCases.includes(id))||selected&&new Set(selected).size!==selected.length)throw new Error('Casos invalidos.');
if(process.argv.includes('--password-stdin')){
 let input='';for await(const chunk of process.stdin)input+=chunk;
 const data=JSON.parse(input);process.env.EVA3_TEST_PASSWORD=data.password;input='';data.password='';
}
const from=process.argv.includes('--from')?process.argv[process.argv.indexOf('--from')+1]:'EVA3-CAM';
if(!['EVA3-03','EVA3-04','EVA3-05','EVA3-06','EVA3-CAM','EVA3-GPS'].includes(from))throw new Error('Caso no permitido.');
const demonstration=process.argv.includes('--demo');
if(demonstration && selected?.join(',')!=='EVA3-CAM,EVA3-GPS')throw new Error('Demo only permits camera and GPS.');
process.env.EVA3_DEMO_MODE=demonstration?'1':'0';
const serial=process.env.EVA3_ANDROID_UDID||'emulator-5554';
const sdk=process.env.ANDROID_HOME||join(process.env.LOCALAPPDATA,'Android','Sdk');
const app='cl.ipss.tareafacil', run=randomUUID();
const reportDir=resolve(root,'../evidencias-appium/android-'+version+'/ejecuciones/'+run);
const privateDir=join(root,'.private');
const adb=(args,input)=>execFileSync(join(sdk,'platform-tools','adb.exe'),args,{input,timeout:20000,stdio:['pipe','pipe','pipe']}).toString('utf8').trim();
const shell=(...args)=>adb(['-s',serial,'shell',...args]);
const hash=x=>createHash('sha256').update(x).digest('hex');
const decode=s=>s.replace(/&(?:quot|apos|lt|gt|amp|#\d+|#x[\da-fA-F]+);/g,e=>({'&quot;':'"','&apos;':"'",'&lt;':'<','&gt;':'>','&amp;':'&'})[e]??String.fromCodePoint(e.startsWith('&#x')?parseInt(e.slice(3,-1),16):Number(e.slice(2,-1))));
function readPrefs(){
 const xml=shell('run-as',app,'cat','shared_prefs/CapacitorStorage.xml');
 const get=k=>decode(xml.match(new RegExp('<string name="'+k+'">([\\s\\S]*?)</string>'))?.[1]||'');
 return {users:JSON.parse(get('tareafacil_users')||'[]'),tasks:JSON.parse(get('tareafacil_tasks')||'[]'),current:get('tareafacil_current_user_id')};
}
const delay=ms=>new Promise(r=>setTimeout(r,ms));
let server, worker, radio, owner, beforeOthers;
let stage='device';
const report={run,android:version,mode:demonstration?'live-demo':'simple-owner-isolated',demonstration,selectedFrom:from,startedAt:new Date().toISOString(),deletedExistingTasks:0};
try{
 const target=version==='15'?{avd:'Pixel_7',api:'35'}:{avd:'Medium_Phone_API_37.0',api:'37'};
 if(shell('getprop','ro.boot.qemu.avd_name')!==target.avd||shell('getprop','ro.build.version.sdk')!==target.api)throw new Error('Device mismatch');
 const proof=JSON.parse(readFileSync(join(privateDir,'cuenta-appium.json'),'utf8'));
 const prefs=readPrefs();
 owner=prefs.users.find(u=>hash(u.remoteUserId||'')===proof.uidHash&&hash((u.email||'').toLowerCase())===proof.emailHash);
 const identityFile=join(privateDir,'identidad-ejecucion-appium.json');
 if(owner){
  const identity={uid:owner.remoteUserId,email:owner.email};
  if(!existsSync(identityFile))writeFileSync(identityFile,JSON.stringify(identity),{flag:'wx',mode:0o600});
 }else{
  if(!existsSync(identityFile))throw new Error('Missing isolated identity');
  const identity=JSON.parse(readFileSync(identityFile,'utf8'));
  if(hash(identity.uid)!==proof.uidHash||hash(identity.email.toLowerCase())!==proof.emailHash)throw new Error('Identity mismatch');
  owner={remoteUserId:identity.uid,email:identity.email,id:null};
 }
 if(proof.projectId!=='tareafacil-u3'||proof.roleAuthenticated!==true)throw new Error('Proof mismatch');
 stage='session';
 const existing=owner.id&&prefs.current===owner.id;
 report.selectedCases=selected??allowedCases.slice(allowedCases.indexOf(from));
 if(!existing&&!process.env.EVA3_TEST_PASSWORD){report.passwordInputRequired=true;throw new Error('Hidden password input required');}
 const own=prefs.tasks.filter(t=>t.userId===owner.id);
 if(own.some(t=>t.syncStatus!=='synced')){report.pendingOwnTasks=own.filter(t=>t.syncStatus!=='synced').length;throw new Error('Pending own tasks');}
 beforeOthers=hash(JSON.stringify(prefs.tasks.filter(t=>t.userId!==owner.id)));
 writeFileSync(join(privateDir,'respaldo-tareas-'+run+'.json'),JSON.stringify({uidHash:proof.uidHash,createdAt:new Date().toISOString(),tasks:own,otherAccountsCount:prefs.tasks.length-own.length,otherAccountsHash:beforeOthers},null,2),{flag:'wx',mode:0o600});
 report.ownerVerified=true;report.initialOwnedTasks=own.length;report.otherAccountsCount=prefs.tasks.length-own.length;
 for(const permission of ['android.permission.ACCESS_COARSE_LOCATION','android.permission.ACCESS_FINE_LOCATION'])shell('pm','grant',app,permission);
 report.gpsPermissionsPreGranted=true;
 radio={airplane:shell('cmd','connectivity','airplane-mode'),wifi:shell('settings','get','global','wifi_on'),data:shell('settings','get','global','mobile_data')};
 shell('cmd','connectivity','airplane-mode','disable');shell('svc','wifi','enable');shell('svc','data','enable');
 for(let i=0;i<35;i++){if(!/Active default network:\s*none/.test(shell('dumpsys','connectivity')))break;await delay(500);}
 process.env.ANDROID_HOME=sdk;process.env.Path=join(sdk,'platform-tools')+';'+process.env.Path;
 process.env.APPIUM_HOME=process.env.APPIUM_HOME||join(process.env.TEMP,'TareaFacil-EVA3','drivers');
 process.env.EVA3_ANDROID_VERSION=version;process.env.EVA3_ANDROID_UDID=serial;
 process.env.EVA3_APK_PATH=process.env.EVA3_APK_PATH||join(process.env.USERPROFILE,'Desktop','app-debug.apk');
 process.env.EVA3_REPORT_RUN=run;process.env.EVA3_CASE_SCOPE=selected?.includes('EVA3-01')?'all':'remaining';process.env.EVA3_REMAINING_FROM=from;
 if(selected)process.env.EVA3_CASE_IDS=selected.join(',');else delete process.env.EVA3_CASE_IDS;
 process.env.EVA3_SIMPLE_ISOLATION='1';process.env.EVA3_ACCOUNT_ISOLATED='verified';process.env.EVA3_WRITE_APPROVAL='approved';
 process.env.EVA3_TEST_EMAIL=owner.email;process.env.EVA3_TEST_UID=owner.remoteUserId;
 if(existing)process.env.EVA3_EXISTING_SESSION='1';else delete process.env.EVA3_EXISTING_SESSION;
 delete process.env.EVA3_REMOTE_BASELINE_PATH;delete process.env.EVA3_PRIOR_INVENTORY_PATH;delete process.env.EVA3_RESUME_RUN;
 const env={...process.env};delete env.GOOGLE_APPLICATION_CREDENTIALS;
 const serverEnv={...env};for(const k of Object.keys(serverEnv))if(k.startsWith('EVA3_'))delete serverEnv[k];
 stage='server';
 try{await fetch('http://127.0.0.1:4723/status',{signal:AbortSignal.timeout(1000)});throw new Error('Existing Appium server');}catch(e){if(e.message==='Existing Appium server')throw e;}
 server=spawn(process.execPath,[join(root,'node_modules/appium/index.js'),'--address','127.0.0.1','--port','4723','--allow-insecure','uiautomator2:chromedriver_autodownload','--log-level','error'],{cwd:root,env:serverEnv,windowsHide:true,stdio:'ignore'});
 let ready=false;
 for(let i=0;i<40;i++){try{ready=(await(await fetch('http://127.0.0.1:4723/status',{signal:AbortSignal.timeout(1000)})).json()).value.ready;if(ready)break;}catch{}await delay(500);}
 if(!ready)throw new Error('Server not ready');
 stage='cases';
 worker=spawn(process.execPath,[join(root,'node_modules/@wdio/cli/bin/wdio.js'),'run','wdio.conf.ts'],{cwd:root,env,windowsHide:true,stdio:'ignore'});
 const exit=await new Promise(resolve=>{const timer=setTimeout(()=>{worker.kill();resolve(124);},12*60*1000);worker.on('exit',c=>{clearTimeout(timer);resolve(c??1);});worker.on('error',()=>{clearTimeout(timer);resolve(1);});});
 report.exitCode=exit;
 const resultsFile=join(reportDir,'results.json');
 if(existsSync(resultsFile)){const result=JSON.parse(readFileSync(resultsFile,'utf8'));report.results=result.results.map(t=>({id:t.id,passed:t.passed,errorCode:t.errorCode}));}
 else report.results=[];
 const expected=selected??allowedCases.slice(allowedCases.indexOf(from));
 if(report.results.length!==expected.length||report.results.some((r,i)=>r.id!==expected[i]||!r.passed))report.exitCode=1;
 stage=report.exitCode===0?'completed':'cases-failed';
}catch{
 report.exitCode=1;report.stoppedAt=stage;
}finally{
 if(worker&&worker.exitCode===null)worker.kill();
 if(server&&server.exitCode===null)server.kill();
 if(radio){
  try{shell('am','force-stop',app);if(radio.airplane==='enabled')shell('cmd','connectivity','airplane-mode','enable');
   shell('svc','wifi',radio.wifi==='1'?'enable':'disable');shell('svc','data',radio.data==='1'?'enable':'disable');}catch{report.radioRestoreRequiresReview=true;}
 }
 if(beforeOthers&&owner){
  try{const after=readPrefs();const newUser=after.users.find(u=>u.remoteUserId===owner.remoteUserId);
   report.otherAccountsUnchanged=hash(JSON.stringify(after.tasks.filter(t=>t.userId!==newUser?.id)))===beforeOthers;
  }catch{report.otherAccountsUnchanged=null;}
 }
 if(report.otherAccountsUnchanged===false)report.exitCode=1;
 report.stage=stage;report.finishedAt=new Date().toISOString();
 mkdirSync(reportDir,{recursive:true});
 writeFileSync(join(reportDir,'ejecutor-simple.json'),JSON.stringify(report,null,2),{flag:'wx'});
 console.log(JSON.stringify(report,null,2));
}
process.exitCode=report.exitCode||0;
