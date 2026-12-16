import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
import {resultSettingsHtml,resultChannels} from '../rewards-dashboard/public/views/resultNotificationSettings.js';
import {translate} from '../rewards-dashboard/public/locales/zh-CN.js';
const {ResultNotifications,PROVIDERS,validateHook,requestFor,summary}=createRequire(import.meta.url)('../rewards-dashboard/lib/resultNotifications.js');
const wecom='https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=test-only-123456';
const ding='https://oapi.dingtalk.com/robot/send?access_token=test-only-123456';
const credentials={wecom:{webhook:wecom},dingtalk:{webhook:ding,secret:'SECtestonly123456',keyword:'Rewards'},telegram:{botToken:'123456:test-only-123456',chatId:'-100123456'},serverchan:{sendKey:'SCTtest-only-123456'}};
Object.assign(credentials,{
 feishu:{webhook:'https://open.feishu.cn/open-apis/bot/v2/hook/test-only-123456',secret:'test-only-sign-secret',keyword:'Rewards'},
 pushplus:{token:'test-only-123456',topic:'group-code'},bark:{deviceKey:'test-only-device'},
 gotify:{serverUrl:'http://gotify.test:8080/base',token:'test-only-app-token',priority:'0'},
 discord:{webhook:'https://discord.com/api/webhooks/123456/test-only-webhook-token'},
 ntfy:{topic:'test-results',token:'test-only-access-token',priority:'4'},
 genericWebhook:{webhookUrl:'https://hooks.example.invalid/rewards?token=test-only-webhook-token'},
});
const success=u=>u.includes('telegram')?{ok:true}:u.includes('ftqq')||u.includes('feishu')?{code:0}:u.includes('pushplus')||u.includes('api.day.app')?{code:200}:u.includes('gotify')?{id:123}:u.includes('discord')?{id:'123456'}:u.includes('ntfy')?{id:'notification-id',event:'message'}:{errcode:0};
function fixture(t,fetchImpl=async u=>({ok:true,status:200,json:async()=>success(u)})){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'rewards-notify-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 let now=100000;const n=new ResultNotifications({dir,fetchImpl,now:()=>now});
 return{n,dir,tick:value=>{now=value;},run:{id:1,status:'done',outcome:'partial',startTs:new Date(100000).toISOString(),endTs:new Date(101000).toISOString(),totalAccounts:2,accountsProcessed:2,totalGained:null}};
}
const patch=(ids=Object.keys(credentials),language='zh-CN')=>({language,channels:Object.fromEntries(ids.map(id=>[id,{enabled:true,fields:credentials[id]}]))});
test('四个通知渠道使用官方接口，钉钉签名、Telegram目标和Server酱表单正确',()=>{
 const text='Microsoft Rewards | Run results\nStatus: Partial';
 const w=requestFor('wecom',credentials.wecom,text);assert.equal(w.url,wecom);assert.equal(JSON.parse(w.options.body).text.content,text);
 const d=requestFor('dingtalk',credentials.dingtalk,text,1700000000000);const u=new URL(d.url);
 assert.equal(u.searchParams.get('timestamp'),'1700000000000');
 assert.equal(u.searchParams.get('sign'),crypto.createHmac('sha256','SECtestonly123456').update('1700000000000\nSECtestonly123456').digest('base64'));
 assert.equal(JSON.parse(d.options.body).text.content,'Rewards\n'+text);
 const tg=requestFor('telegram',credentials.telegram,text);assert.equal(tg.url,'https://api.telegram.org/bot123456:test-only-123456/sendMessage');assert.equal(JSON.parse(tg.options.body).chat_id,'-100123456');
 const s=requestFor('serverchan',credentials.serverchan,text);assert.equal(s.url,'https://sctapi.ftqq.com/SCTtest-only-123456.send');assert.equal(new URLSearchParams(s.options.body).get('desp'),text);assert.ok(Array.from(new URLSearchParams(s.options.body).get('title')).length<=32);
 for(const r of [w,d,tg,s])assert.equal(r.options.redirect,'error');
});
test('拒绝非官方Webhook、重复参数、无效令牌，批量保存失败不留下半套配置',t=>{
 for(const bad of [wecom.replace('https:','http:'),wecom.replace('qyapi.weixin.qq.com','localhost'),wecom+'&url=x',wecom+'&key=12345678',ding+'&sign=x'])assert.throws(()=>validateHook(bad,bad.includes('dingtalk')?'dingtalk':'wecom'));
 const {n}=fixture(t);assert.throws(()=>n.configure({...patch(),channels:{...patch().channels,telegram:{enabled:true,fields:{botToken:'bad',chatId:'x'}}}}));assert.equal(n.publicConfig().channels.wecom.enabled,false);
 assert.throws(()=>n.configure({language:'en',channels:{serverchan:{enabled:true,fields:{sendKey:'sctp-unavailable'}}}}));
 assert.throws(()=>n.configure({language:'en',channels:{unknown:{enabled:true}}}));
});
test('保存后隐藏所有凭据，空字段保留，按渠道清除不影响其他渠道',t=>{
 const {n,dir}=fixture(t);n.configure(patch());const json=JSON.stringify(n.publicConfig());assert.ok(!json.includes('test-only'));assert.ok(!json.includes('-100123456'));
 n.configure({language:'en',channels:{telegram:{enabled:true,fields:{botToken:'',chatId:''}}}});assert.equal(n.state.channels.telegram.fields.botToken,credentials.telegram.botToken);
 const restored=new ResultNotifications({dir});assert.equal(restored.state.language,'en');assert.equal(restored.publicConfig().channels.telegram.configured,true);
 n.configure({language:'en',channels:{telegram:{enabled:true,clear:true}}});assert.equal(n.state.channels.telegram.enabled,false);assert.deepEqual(n.state.channels.telegram.fields,{});assert.equal(n.state.channels.wecom.enabled,true);
});
test('旧企微配置仅迁移一次，保留启用状态、去重记录，不修改原文件',t=>{
 const {dir}=fixture(t);const old={enabled:true,webhook:wecom,enabledSince:90000,claimed:[12],lastDelivery:{ok:false,error:'旧的中文错误',at:'test'}};
 fs.writeFileSync(path.join(dir,'wecom.json'),JSON.stringify(old));const n=new ResultNotifications({dir,now:()=>100000});
 assert.equal(n.state.channels.wecom.fields.webhook,wecom);assert.deepEqual(n.state.channels.wecom.claimed,[12]);assert.equal(n.publicConfig().channels.wecom.enabled,true);
 assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'wecom.json'),'utf8')).lastDelivery.error,'旧的中文错误');
 assert.ok(!/[\u4e00-\u9fff]/.test(n.publicConfig().channels.wecom.lastDelivery.error));
 n.configure({language:'en',channels:{wecom:{enabled:false,clear:true}}});assert.equal(new ResultNotifications({dir}).state.channels.wecom.enabled,false);
});
test('每轮每渠道仅发一条，一个渠道失败不妨碍其他渠道，不自动重发',async t=>{
 const sent=[];const {n,tick,run}=fixture(t,async(u,o)=>{sent.push({u,body:o.body});return{ok:true,status:200,json:async()=>u.includes('dingtalk')?{errcode:310000}:success(u)};});
 n.configure(patch());tick(110000);await n.scan([run],[]);await n.scan([run],[]);assert.equal(sent.length,Object.keys(credentials).length);
 for(const id of Object.keys(credentials).filter(id=>id!=='dingtalk'))assert.equal(n.publicConfig().channels[id].lastDelivery.ok,true,id);
 assert.equal(n.publicConfig().channels.dingtalk.lastDelivery.ok,false);assert.ok(!JSON.stringify(n.publicConfig()).includes('test-only'));
});
test('长任务明细分条发送，所有渠道保留末尾任务，重复扫描不重发',async t=>{
 const sent=[];const {n,tick,run}=fixture(t,async(u,o)=>{sent.push({u,body:o.body});return{ok:true,status:200,json:async()=>success(u)};});
 n.configure(patch());tick(110000);
 const details=[{email:'sample@example.invalid',startedAt:run.startTs,endedAt:run.endTs,account:{status:'completed',collected:0,currentBalance:100,durationSeconds:1,completion:{completed:Array.from({length:160},(_,i)=>({activity:'daily-set',offerId:String(i),title:`任务${i}`,pointsGained:0,pointsKnown:true}))}}}];
 await n.scan([run],[],()=>details);const count=sent.length;await n.scan([run],[],()=>details);assert.equal(sent.length,count);
 for(const id of Object.keys(credentials).filter(id=>id!=='genericWebhook')){const d=n.publicConfig().channels[id].lastDelivery;assert.ok(d.partsTotal>1,id);assert.equal(d.partsSent,d.partsTotal,id);assert.equal(d.ok,true);}
 const generic=n.publicConfig().channels.genericWebhook.lastDelivery;assert.equal(generic.partsSent,generic.partsTotal);assert.equal(generic.ok,true);
 const wecomBodies=sent.filter(r=>r.u.includes('qyapi.weixin')).map(r=>JSON.parse(r.body).text.content);
 assert.ok(wecomBodies.join('\n').includes('任务159'));for(const text of wecomBodies)assert.ok(Buffer.byteLength(text)<=2048);
});
test('自定义Webhook允许11850字节以内的通知不分段发送',async t=>{
 const sent=[];const {n,tick,run}=fixture(t,async(u,o)=>{sent.push({u,body:o.body});return{ok:true,status:200,json:async()=>success(u)};});
 n.configure(patch(['genericWebhook']));tick(110000);
 const details=[{email:'sample@example.invalid',startedAt:run.startTs,endedAt:run.endTs,account:{status:'completed',collected:0,currentBalance:100,durationSeconds:1,completion:{completed:Array.from({length:40},(_,i)=>({activity:'daily-set',offerId:String(i),title:`任务${i}`,pointsGained:0,pointsKnown:true}))}}}];
 await n.scan([run],[],()=>details);
 assert.equal(sent.length,1);const content=JSON.parse(sent[0].body).content;
 assert.ok(Buffer.byteLength(content)>1850);assert.ok(Buffer.byteLength(content)<=11850);assert.ok(content.includes('任务39'));
 const delivery=n.publicConfig().channels.genericWebhook.lastDelivery;assert.equal(delivery.partsSent,1);assert.equal(delivery.partsTotal,1);assert.equal(delivery.ok,true);
});
test('分条中途被拒绝记录已接收条数，后续不自动重发',async t=>{
 let calls=0;const {n,tick,run}=fixture(t,async()=>({ok:true,status:200,json:async()=>({errcode:++calls===2?400:0})}));
 n.configure(patch(['wecom']));tick(110000);
 const details=[{email:'sample@example.invalid',startedAt:run.startTs,endedAt:run.endTs,account:{completion:{incomplete:Array.from({length:100},(_,i)=>({activity:'search',title:`任务${i}`,reason:'quota-unavailable'}))}}}];
 await n.scan([run],[],()=>details);const d=n.publicConfig().channels.wecom.lastDelivery;assert.equal(d.ok,false);assert.equal(d.partsSent,1);assert.ok(d.partsTotal>1);await n.scan([run],[],()=>details);assert.equal(calls,2);
});
test('跳过历史、仍在运行和启用前记录，重启不补发，关掉的渠道不发送',async t=>{
 let sent=0;const {n,dir,tick,run}=fixture(t,async()=>{sent++;return{ok:true,status:200,json:async()=>({errcode:0})};});
 n.configure(patch(['wecom']));tick(110000);await n.scan([{...run,id:3,endTs:new Date(99000).toISOString()},{...run,id:4,status:'running'},run],[]);assert.equal(sent,1);
 const restart=new ResultNotifications({dir,now:()=>200000,fetchImpl:async()=>{sent++;throw Error('must not call');}});await restart.scan([run,{...run,id:6}],[]);assert.equal(sent,1);
 n.configure({language:'en',channels:{wecom:{enabled:false}}});tick(200000);n.configure({language:'en',channels:{wecom:{enabled:true}}});await n.scan([{...run,id:7}],[]);assert.equal(sent,1);
});
test('HTTP成功但服务商拒绝或缺少成功码时不能记为成功，错误不泄露凭据',async t=>{
 for(const id of Object.keys(credentials).filter(id=>id!=='genericWebhook')){
  const {n}=fixture(t,async()=>({ok:true,status:200,json:async()=>({ok:false,errcode:400,code:400,error_code:400,errmsg:wecom})}));n.configure(patch([id]));await assert.rejects(()=>n.test(id),/Notification rejected/);
 }
 const {n}=fixture(t,async()=>{throw Error(wecom);});n.configure(patch(['wecom']));await assert.rejects(()=>n.test('wecom'),e=>!e.message.includes('test-only'));
 await assert.rejects(()=>n.test('unknown'),/Unknown result/);
});
test('中英文汇总和测试消息都按通知语言生成，不包含原始错误或凭据',async t=>{
 const bodies=[];const {n,run}=fixture(t,async(u,o)=>{bodies.push(JSON.parse(o.body).text.content);return{ok:true,status:200,json:async()=>({errcode:0})};});
 n.configure(patch(['wecom'],'en'));await n.test('wecom');assert.match(bodies[0],/not a task execution result/);assert.ok(!/[\u4e00-\u9fff]/.test(bodies[0]));
 const accounts=Array.from({length:100},()=>({email:'demo@example.invalid',lastEndAt:run.endTs,lastOutcome:'failed',lastError:'private-token'}));
 for(const lang of ['en','zh-CN']){const body=summary(run,accounts,'Microsoft Rewards',lang);assert.ok(Buffer.byteLength(body)<2000);assert.ok(!body.includes('private-token'));if(lang==='en'){assert.ok(!/[\u4e00-\u9fff]/.test(body));assert.match(body,/Partially completed/);}else assert.match(body,/部分完成/);}
});
test('结果通知表单采用英文原文，全部已知渠道与帮助文字都有中文翻译',()=>{
 const config={language:'en',channels:Object.fromEntries(resultChannels.map(c=>[c.id,{enabled:true,configured:false,savedFields:{}}]))};
 const html=resultSettingsHtml(config);assert.ok(html.includes('Execution result notifications'));assert.ok(!/[\u4e00-\u9fff]/.test(html));
 for(const c of resultChannels){assert.ok(html.includes(`data-result-test="${c.id}"`));for(const f of c.fields){assert.notEqual(translate(f.label),f.label);assert.notEqual(translate(f.hint),f.hint);}}
 const textNodes=html.matchAll(/>([^<>]+)</g);
 for(const [,raw] of textNodes){const text=raw.trim();if(!text||['Telegram','English','Bark','Gotify','Discord','ntfy'].includes(text)||/https?:/.test(text))continue;assert.notEqual(translate(text),text,`missing Chinese: ${text}`);}
 assert.notEqual(translate('Notification rejected (HTTP 200, code 400).'),'Notification rejected (HTTP 200, code 400).');
});
test('前后端及协议测试覆盖相同的十一个渠道',()=>{
 assert.equal(resultChannels.length,11);assert.deepEqual(resultChannels.map(c=>c.id).sort(),Object.keys(PROVIDERS).sort());
 assert.deepEqual(Object.keys(credentials).sort(),Object.keys(PROVIDERS).sort());
});
test('飞书签名使用秒级时间戳和空消息HMAC，关键词和Lark地址兼容',()=>{
 const r=requestFor('feishu',credentials.feishu,'test result',1700000000000),body=JSON.parse(r.options.body);
 assert.equal(body.timestamp,'1700000000');assert.equal(body.sign,crypto.createHmac('sha256','1700000000\ntest-only-sign-secret').update('').digest('base64'));
 assert.equal(body.content.text,'Rewards\ntest result');assert.equal(body.msg_type,'text');
 assert.equal(validateHook(credentials.feishu.webhook.replace('open.feishu.cn','open.larksuite.com'),'feishu').includes('open.larksuite.com'),true);
});
test('PushPlus、Bark、Gotify、Discord、ntfy请求体与认证位置分别正确',()=>{
 const text='result\naccount@example.invalid';
 const p=requestFor('pushplus',credentials.pushplus,text);assert.equal(p.url,'https://www.pushplus.plus/send');assert.deepEqual(JSON.parse(p.options.body),{token:credentials.pushplus.token,title:'result',content:text,template:'txt',topic:'group-code'});
 const b=requestFor('bark',credentials.bark,text);assert.equal(b.url,'https://api.day.app/push');assert.equal(JSON.parse(b.options.body).device_key,'test-only-device');
 const g=requestFor('gotify',credentials.gotify,text);assert.equal(g.url,'http://gotify.test:8080/base/message');assert.equal(g.options.headers['X-Gotify-Key'],'test-only-app-token');assert.equal(JSON.parse(g.options.body).priority,0);assert.ok(!g.url.includes('token'));
 const d=requestFor('discord',credentials.discord,text);assert.equal(new URL(d.url).searchParams.get('wait'),'true');assert.deepEqual(JSON.parse(d.options.body).allowed_mentions,{parse:[]});
 const n=requestFor('ntfy',credentials.ntfy,text);assert.equal(n.url,'https://ntfy.sh/');assert.equal(n.options.headers.Authorization,'Bearer test-only-access-token');assert.deepEqual(JSON.parse(n.options.body),{topic:'test-results',title:'result',message:text,priority:4});
 for(const r of [p,b,g,d,n])assert.equal(r.options.redirect,'error');
});
test('标准 Webhook 使用 HTTP/HTTPS JSON POST，接受所有 2xx 响应且不读取响应体',async t=>{
 const text='Microsoft Rewards | Run results\nStatus: Partial';
 const request=requestFor('genericWebhook',credentials.genericWebhook,text);
 assert.equal(request.url,credentials.genericWebhook.webhookUrl);
 assert.equal(request.options.method,'POST');assert.equal(request.options.redirect,'error');
 assert.equal(request.options.headers['Content-Type'],'application/json');
 assert.deepEqual(JSON.parse(request.options.body),{title:'Microsoft Rewards | Run results',content:text});
 const httpUrl='http://hooks.example.invalid/rewards';
 assert.equal(requestFor('genericWebhook',{webhookUrl:httpUrl},text).url,httpUrl);
 assert.equal(requestFor('genericWebhook',{webhookUrl:httpUrl+'#ignored'},text).url,httpUrl);
 for(const url of ['ftp://hooks.example.invalid/rewards','https://user:pass@hooks.example.invalid/rewards'])assert.throws(()=>requestFor('genericWebhook',{webhookUrl:url},text));
 for(const status of [200,201,204,299]){
  const {n}=fixture(t,async()=>({ok:true,status,json:async()=>{throw Error('success response body must not be read');}}));
  n.configure({language:'zh-CN',channels:{genericWebhook:{enabled:true,fields:{webhookUrl:httpUrl}}}});
  await n.test('genericWebhook');
 }
 for(const status of [199,300,400,503]){
  const {n}=fixture(t,async()=>({ok:status>=200&&status<300,status,json:async()=>{throw Error('failure response body must not be read');}}));
  n.configure(patch(['genericWebhook']));
  await assert.rejects(()=>n.test('genericWebhook'),new RegExp(`HTTP ${status}`));
 }
});
