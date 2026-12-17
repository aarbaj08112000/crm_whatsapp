import 'dotenv/config';
import express from 'express'; import cors from 'cors'; import bcrypt from 'bcryptjs'; import crypto from 'node:crypto';
import {query,pool} from './db.js'; import {createToken,requireUser,requireApiKey,generateApiKey,requirePermission} from './security.js';
import {startAccount,stopAccount,reconnectAccount,accountStatus,sendText,sendMedia,sendLocation,sendContact,replyToMessage,reactToMessage,editStoredMessage,deleteStoredMessage,forwardStoredMessage,markStoredMessageRead,setChatPresence,checkWhatsAppNumber,getGroupInfo,getProfilePictureUrl,listParticipatingGroups,createWhatsAppGroup,updateWhatsAppGroupParticipants,updateGroupPicture,updateGroupDescription,leaveWhatsAppGroup,downloadStoredMedia,gatewayEvents,getRelatedJidsAsync} from './whatsapp.js';
const app=express();app.use(cors());app.use(express.json({limit:'2mb'}));app.use(express.static(new URL('../public', import.meta.url).pathname));
const ok=(res,data,status=200)=>res.status(status).json({success:true,data});
const fail=(res,status,code,message)=>res.status(status).json({success:false,error:{code,message}});
const uuid=()=>crypto.randomUUID();
const isAdmin=(req,res,next)=>req.user?.role==='admin'?next():fail(res,403,'FORBIDDEN','Administrator access required');
const ownsAccount=async(req,res,next)=>{const id=req.params.id||req.body.account_id||req.accountId;const rows=await query('SELECT * FROM wa_accounts WHERE id=?',[id]);if(!rows.length)return fail(res,404,'ACCOUNT_NOT_FOUND','WhatsApp account not found');if(req.user.role!=='admin'&&String(rows[0].user_id)!==String(req.user.sub))return fail(res,403,'FORBIDDEN','Account does not belong to this user');req.account=rows[0];next();};
async function bootstrap(){await pool.query('SELECT 1');if(process.env.ADMIN_EMAIL&&process.env.ADMIN_PASSWORD){const found=await query('SELECT id FROM wa_users WHERE email=?',[process.env.ADMIN_EMAIL]);if(!found.length){const hash=await bcrypt.hash(process.env.ADMIN_PASSWORD,12);await query('INSERT INTO wa_users(name,email,password_hash,role) VALUES(?,?,?,?)',[process.env.ADMIN_NAME||'Admin',process.env.ADMIN_EMAIL,hash,'admin']);console.log('Initial admin user created:',process.env.ADMIN_EMAIL);}}const accounts=await query('SELECT * FROM wa_accounts');for(const a of accounts)startAccount(a).catch(console.error);}
app.get('/health',(_req,res)=>ok(res,{service:'whatsapp-gateway',time:new Date().toISOString()}));
app.post('/api/v1/auth/login',async(req,res)=>{const {email,password}=req.body||{};if(!email||!password)return fail(res,422,'VALIDATION_ERROR','email and password are required');const rows=await query('SELECT * FROM wa_users WHERE email=? AND status="active"',[email]);if(!rows.length||!(await bcrypt.compare(password,rows[0].password_hash)))return fail(res,401,'INVALID_CREDENTIALS','Email or password is incorrect');const u=rows[0];ok(res,{token:createToken(u),token_type:'Bearer',expires_in:43200,user:{id:u.id,name:u.name,email:u.email,role:u.role}})});
app.get('/api/v1/auth/me',requireUser,async(req,res)=>{const rows=await query('SELECT id,name,email,role,status FROM wa_users WHERE id=? AND status="active"',[req.user.sub]);if(!rows.length)return fail(res,401,'UNAUTHORIZED','User is inactive or no longer exists');ok(res,rows[0])});
app.use('/api/v1/manage',requireUser);
app.post('/api/v1/manage/users',isAdmin,async(req,res)=>{const {name,email,password,role='user'}=req.body||{};if(!name||!email||!password)return fail(res,422,'VALIDATION_ERROR','name, email and password are required');if(!['admin','user'].includes(role))return fail(res,422,'VALIDATION_ERROR','Invalid role');const hash=await bcrypt.hash(password,12);try{const r=await query('INSERT INTO wa_users(name,email,password_hash,role) VALUES(?,?,?,?)',[name,email,hash,role]);ok(res,{id:r.insertId,name,email,role},201)}catch(e){if(e.code==='ER_DUP_ENTRY')return fail(res,409,'EMAIL_EXISTS','Email already exists');throw e;}});
app.get('/api/v1/manage/users',isAdmin,async(_req,res)=>ok(res,await query('SELECT id,name,email,role,status,created_at FROM wa_users ORDER BY id DESC')));
app.post('/api/v1/manage/accounts',async(req,res)=>{const {name}=req.body||{};if(!name)return fail(res,422,'VALIDATION_ERROR','name is required');const id=uuid();await query('INSERT INTO wa_accounts(id,user_id,name) VALUES(?,?,?)',[id,req.user.sub,name]);const a=(await query('SELECT * FROM wa_accounts WHERE id=?',[id]))[0];startAccount(a).catch(console.error);ok(res,{id,name,status:'connecting'},201)});
app.get('/api/v1/manage/accounts',async(req,res)=>{const rows=req.user.role==='admin'?await query('SELECT * FROM wa_accounts ORDER BY created_at DESC'):await query('SELECT * FROM wa_accounts WHERE user_id=? ORDER BY created_at DESC',[req.user.sub]);ok(res,rows.map(a=>({...a,...accountStatus(a.id),webhook_url:a.webhook_url}))) });
app.get('/api/v1/manage/accounts/:id',ownsAccount,(req,res)=>ok(res,{...req.account,...accountStatus(req.account.id)}));
app.get('/api/v1/manage/accounts/:id/qr',ownsAccount,(req,res)=>{const s=accountStatus(req.account.id);if(!s.qr)return fail(res,404,'QR_NOT_READY','QR code is not currently available');ok(res,{qr_data_url:s.qr,status:s.status})});
app.get('/api/v1/manage/accounts/:id/status',ownsAccount,(req,res)=>ok(res,{account_id:req.account.id,...accountStatus(req.account.id)}));
app.put('/api/v1/manage/accounts/:id/webhook',ownsAccount,async(req,res)=>{const {url}=req.body||{};if(url&&!/^https:\/\//i.test(url))return fail(res,422,'INVALID_WEBHOOK','Webhook URL must use HTTPS');await query('UPDATE wa_accounts SET webhook_url=? WHERE id=?',[url||null,req.account.id]);ok(res,{account_id:req.account.id,webhook_url:url||null})});
app.post('/api/v1/manage/accounts/:id/logout',ownsAccount,async(req,res)=>{await stopAccount(req.account.id);await query('UPDATE wa_accounts SET status="disconnected" WHERE id=?',[req.account.id]);ok(res,{account_id:req.account.id,status:'disconnected'})});
app.post('/api/v1/manage/accounts/:id/restart',ownsAccount,async(req,res)=>{const reset=Boolean(req.body?.reset);await reconnectAccount(req.account,reset);ok(res,{account_id:req.account.id,...accountStatus(req.account.id)})});
app.delete('/api/v1/manage/accounts/:id',ownsAccount,async(req,res)=>{await stopAccount(req.account.id,true);await query('DELETE FROM wa_accounts WHERE id=?',[req.account.id]);ok(res,{deleted:true})});
app.post('/api/v1/manage/api-keys',async(req,res)=>{const {name,account_id=null,permissions=['messages:send'],expires_at=null}=req.body||{};if(!name)return fail(res,422,'VALIDATION_ERROR','name is required');if(account_id){const a=await query('SELECT id,user_id FROM wa_accounts WHERE id=?',[account_id]);if(!a.length|| (req.user.role!=='admin'&&String(a[0].user_id)!==String(req.user.sub)))return fail(res,404,'ACCOUNT_NOT_FOUND','Account not found');}const k=generateApiKey();const r=await query('INSERT INTO wa_api_keys(user_id,account_id,name,key_prefix,key_hash,permissions,expires_at) VALUES(?,?,?,?,?,?,?)',[req.user.sub,account_id,name,k.prefix,k.hash,JSON.stringify(permissions),expires_at||null]);ok(res,{id:r.insertId,name,account_id,api_key:k.raw,key_prefix:k.prefix,permissions,warning:'Copy this key now. It will not be displayed again.'},201)});
app.get('/api/v1/manage/api-keys',async(req,res)=>{const rows=req.user.role==='admin'?await query('SELECT id,user_id,account_id,name,key_prefix,permissions,expires_at,last_used_at,revoked_at,created_at FROM wa_api_keys ORDER BY id DESC'):await query('SELECT id,user_id,account_id,name,key_prefix,permissions,expires_at,last_used_at,revoked_at,created_at FROM wa_api_keys WHERE user_id=? ORDER BY id DESC',[req.user.sub]);ok(res,rows)});
app.post('/api/v1/manage/api-keys/:id/revoke',async(req,res)=>{const rows=await query('SELECT * FROM wa_api_keys WHERE id=?',[req.params.id]);if(!rows.length|| (req.user.role!=='admin'&&String(rows[0].user_id)!==String(req.user.sub)))return fail(res,404,'KEY_NOT_FOUND','API key not found');await query('UPDATE wa_api_keys SET revoked_at=UTC_TIMESTAMP() WHERE id=?',[req.params.id]);ok(res,{revoked:true})});
// Auto-provision a dedicated gateway user + WhatsApp account + API key for a CRM client
app.post('/api/v1/public/provision',async(req,res)=>{
  const secret=process.env.WA_PROVISION_SECRET||'';
  if(secret){
    const provided=req.get('x-provision-secret')||req.body?.provision_secret||'';
    if(provided!==secret)return fail(res,401,'UNAUTHORIZED','Invalid provision secret');
  }
  const {name='CRM WhatsApp',email,crm_code}=req.body||{};
  const cleanCode=crm_code?String(crm_code).trim().toLowerCase().replace(/[^a-z0-9_-]/g,''):'';
  const safeEmail=email||(cleanCode?`crm_${cleanCode}@crm.local`:`crm_${Date.now()}_${crypto.randomBytes(3).toString('hex')}@crm.local`);
  let userId;
  const existingUser=await query('SELECT id FROM wa_users WHERE email=? LIMIT 1',[safeEmail]);
  if(existingUser.length){
    userId=existingUser[0].id;
  }else{
    const randomPass=crypto.randomBytes(16).toString('hex');
    const hash=await bcrypt.hash(randomPass,10);
    const uRes=await query('INSERT INTO wa_users(name,email,password_hash,role) VALUES(?,?,?,?)',[String(name).slice(0,120),safeEmail,hash,'user']);
    userId=uRes.insertId;
  }
  let accountId;
  const existingAcct=await query('SELECT id FROM wa_accounts WHERE user_id=? ORDER BY created_at ASC LIMIT 1',[userId]);
  if(existingAcct.length){
    accountId=existingAcct[0].id;
  }else{
    accountId=uuid();
    await query('INSERT INTO wa_accounts(id,user_id,name) VALUES(?,?,?)',[accountId,userId,String(name).slice(0,100)]);
  }
  const k=generateApiKey();
  const permissions=['*'];
  await query('INSERT INTO wa_api_keys(user_id,account_id,name,key_prefix,key_hash,permissions) VALUES(?,?,?,?,?,?)',[userId,accountId,`${String(name).slice(0,80)} Key`,k.prefix,k.hash,JSON.stringify(permissions)]);
  const account=(await query('SELECT * FROM wa_accounts WHERE id=?',[accountId]))[0];
  await startAccount(account).catch(console.error);
  ok(res,{user_id:userId,account_id:accountId,api_key:k.raw,...accountStatus(accountId)},201);
});
// Public APIs: API key may be bound to one account, or caller must pass account_id.
app.use('/api/v1/public',requireApiKey);
app.post('/api/v1/public/messages/text',requirePermission('messages:send'),async(req,res)=>{const id=await resolvePublicAccount(req,res);if(!id)return;const {to,text}=req.body||{};if(!to||!text)return fail(res,422,'VALIDATION_ERROR','to and text are required');try{const result=await sendText(id,to,text);ok(res,{...result,account_id:id},202)}catch(e){fail(res,e.status||500,'SEND_FAILED',e.message)}});
async function resolvePublicAccount(req,res,allowAutoCreate=false){
  let id=req.accountId||req.body?.account_id||req.query.account_id;
  if(req.accountId&&id&&String(req.accountId)!==String(id)){fail(res,403,'ACCOUNT_KEY_MISMATCH','This API key is bound to a different WhatsApp account');return null;}
  if(!id){
    const existing=await query('SELECT id,user_id FROM wa_accounts WHERE user_id=? ORDER BY created_at ASC LIMIT 1',[req.apiKey.user_id]);
    if(existing.length){
      id=existing[0].id;
    }else if(allowAutoCreate){
      id=uuid();
      const acctName=req.body?.name||'CRM WhatsApp';
      await query('INSERT INTO wa_accounts(id,user_id,name) VALUES(?,?,?)',[id,req.apiKey.user_id,acctName]);
    }else{
      fail(res,404,'ACCOUNT_NOT_FOUND','No WhatsApp account found for this user. Call /api/v1/public/account/connect first.');
      return null;
    }
  }else{
    const rows=await query('SELECT id,user_id FROM wa_accounts WHERE id=?',[id]);
    if(!rows.length||String(rows[0].user_id)!==String(req.apiKey.user_id)){fail(res,404,'ACCOUNT_NOT_FOUND','Account not found or not accessible');return null;}
  }
  return id;
}
const mediaRoute=(route,kind,field,permission='messages:send')=>app.post(`/api/v1/public/messages/${route}`,requirePermission(permission),async(req,res)=>{const id=await resolvePublicAccount(req,res);if(!id)return;const {to,caption=''}=req.body||{};if(!to)return fail(res,422,'VALIDATION_ERROR','to is required');try{const result=await sendMedia(id,to,kind,req.body?.[field],caption,{ptt:req.body?.ptt});ok(res,{...result,account_id:id},202);}catch(e){fail(res,e.status||500,'SEND_FAILED',e.message);}});
mediaRoute('image','image','image');
mediaRoute('video','video','video');
mediaRoute('document','document','document');
mediaRoute('audio','audio','audio');
mediaRoute('voice-note','audio','audio');
mediaRoute('sticker','sticker','sticker');
app.post('/api/v1/public/messages/location',requirePermission('messages:send'),async(req,res)=>{const id=await resolvePublicAccount(req,res);if(!id)return;const {to,latitude,longitude,name='',address=''}=req.body||{};if(!to||latitude===undefined||longitude===undefined)return fail(res,422,'VALIDATION_ERROR','to, latitude and longitude are required');try{const result=await sendLocation(id,to,latitude,longitude,name,address);ok(res,{...result,account_id:id},202);}catch(e){fail(res,e.status||500,'SEND_FAILED',e.message);}});
app.post('/api/v1/public/messages/contact',requirePermission('messages:send'),async(req,res)=>{const id=await resolvePublicAccount(req,res);if(!id)return;const {to,contact}=req.body||{};if(!to||!contact)return fail(res,422,'VALIDATION_ERROR','to and contact are required');try{const result=await sendContact(id,to,contact);ok(res,{...result,account_id:id},202);}catch(e){fail(res,e.status||500,'SEND_FAILED',e.message);}});
app.get('/api/v1/public/events',async(req,res)=>{
  const id=await resolvePublicAccount(req,res,false);if(!id)return;
  res.setHeader('Content-Type','text/event-stream');
  res.setHeader('Cache-Control','no-cache, no-transform');
  res.setHeader('Connection','keep-alive');
  res.flushHeaders?.();
  res.write(`data: ${JSON.stringify({type:'connected',account_id:id})}\n\n`);
  const onEvent=(ev)=>{if(ev?.account_id===id){res.write(`data: ${JSON.stringify(ev)}\n\n`);}};
  const ping=setInterval(()=>{res.write(': ping\n\n');},20000);
  gatewayEvents.on('event',onEvent);
  req.on('close',()=>{clearInterval(ping);gatewayEvents.off('event',onEvent);});
});
app.get('/api/v1/public/status',async(req,res)=>{const id=await resolvePublicAccount(req,res,false);if(!id)return;ok(res,{account_id:id,user_id:req.apiKey.user_id,...accountStatus(id)})});
app.post('/api/v1/public/account/connect',async(req,res)=>{
  const id=await resolvePublicAccount(req,res,true);if(!id)return;
  const rows=await query('SELECT * FROM wa_accounts WHERE id=?',[id]);
  const account=rows[0];
  const reset=Boolean(req.body?.reset);
  const current=accountStatus(id);
  if(reset){
    await reconnectAccount(account,true);
  }else if(current.status==='disconnected'||!current.status){
    await startAccount(account);
  }
  ok(res,{account_id:id,user_id:req.apiKey.user_id,...accountStatus(id)});
});
app.post('/api/v1/public/account/logout',async(req,res)=>{
  const id=await resolvePublicAccount(req,res,false);if(!id)return;
  const reset=req.body?.reset!==false;
  await stopAccount(id,reset);
  await query('UPDATE wa_accounts SET status="disconnected" WHERE id=?',[id]);
  ok(res,{account_id:id,status:'disconnected'});
});
app.get('/api/v1/public/templates',async(req,res)=>{
  const rows=await query('SELECT id,user_id,name,message_type AS type,content,media_json,active,created_at,updated_at FROM wa_templates WHERE user_id=? AND active=1 ORDER BY id DESC',[req.apiKey.user_id]);
  ok(res,rows.map(x=>({...x,media:typeof x.media_json==='string'?JSON.parse(x.media_json||'null'):x.media_json,media_json:undefined})));
});
app.post('/api/v1/public/templates',async(req,res)=>{
  const {name,type='text',content,media=null}=req.body||{};
  if(!name||!content)return fail(res,422,'VALIDATION_ERROR','name and content are required');
  if(!['text','image','video','document'].includes(type))return fail(res,422,'VALIDATION_ERROR','type must be text, image, video or document');
  try{
    const r=await query('INSERT INTO wa_templates(user_id,name,message_type,content,media_json) VALUES(?,?,?,?,?)',[req.apiKey.user_id,name,type,content,media?JSON.stringify(media):null]);
    ok(res,{id:r.insertId,user_id:req.apiKey.user_id,name,type,content,media},201);
  }catch(e){
    if(e.code==='ER_DUP_ENTRY')return fail(res,409,'TEMPLATE_EXISTS','A template with this name already exists');
    throw e;
  }
});
app.put('/api/v1/public/templates/:id',async(req,res)=>{
  const {name,type='text',content,media=null,active=true}=req.body||{};
  if(!name||!content)return fail(res,422,'VALIDATION_ERROR','name and content are required');
  if(!['text','image','video','document'].includes(type))return fail(res,422,'VALIDATION_ERROR','Invalid template type');
  const r=await query('UPDATE wa_templates SET name=?,message_type=?,content=?,media_json=?,active=? WHERE id=? AND user_id=?',[name,type,content,media?JSON.stringify(media):null,active?1:0,req.params.id,req.apiKey.user_id]);
  if(!r.affectedRows)return fail(res,404,'TEMPLATE_NOT_FOUND','Template not found');
  ok(res,{id:Number(req.params.id),user_id:req.apiKey.user_id,name,type,content,media,active:Boolean(active)});
});
app.delete('/api/v1/public/templates/:id',async(req,res)=>{
  const r=await query('DELETE FROM wa_templates WHERE id=? AND user_id=?',[req.params.id,req.apiKey.user_id]);
  if(!r.affectedRows)return fail(res,404,'TEMPLATE_NOT_FOUND','Template not found');
  ok(res,{deleted:true});
});
app.get('/api/v1/public/messages',async(req,res)=>{const id=req.accountId||req.query.account_id;if(!id)return fail(res,422,'ACCOUNT_REQUIRED','account_id is required');const a=await query('SELECT id,user_id FROM wa_accounts WHERE id=?',[id]);if(!a.length||String(a[0].user_id)!==String(req.apiKey.user_id))return fail(res,404,'ACCOUNT_NOT_FOUND','Account not found');const rows=await query('SELECT id,message_id,chat_jid,direction,message_type,message_text,status,message_timestamp,created_at FROM wa_messages WHERE account_id=? ORDER BY id DESC LIMIT 100',[id]);ok(res,rows)});
// Custom reusable templates (gateway-side templates; not Meta-approved templates).
app.post('/api/v1/manage/templates',requireUser,async(req,res)=>{const {name,type='text',content,media=null}=req.body||{};if(!name||!content)return fail(res,422,'VALIDATION_ERROR','name and content are required');if(!['text','image','video','document'].includes(type))return fail(res,422,'VALIDATION_ERROR','type must be text, image, video or document');if(type!=='text'&&(!media?.url||!/^https:\/\//i.test(media.url)))return fail(res,422,'VALIDATION_ERROR','Media templates require an HTTPS media.url');try{const r=await query('INSERT INTO wa_templates(user_id,name,message_type,content,media_json) VALUES(?,?,?,?,?)',[req.user.sub,name,type,content,media?JSON.stringify(media):null]);ok(res,{id:r.insertId,name,type,content,media},201)}catch(e){if(e.code==='ER_DUP_ENTRY')return fail(res,409,'TEMPLATE_EXISTS','A template with this name already exists');throw e;}});
app.get('/api/v1/manage/templates',requireUser,async(req,res)=>{
  const filterUserId=req.user.role==='admin'&&req.query.user_id?req.query.user_id:null;
  const rows=req.user.role==='admin'
    ?(filterUserId
      ?await query('SELECT t.id,t.user_id,u.name AS user_name,u.email AS user_email,t.name,t.message_type AS type,t.content,t.media_json,t.active,t.created_at,t.updated_at FROM wa_templates t LEFT JOIN wa_users u ON u.id=t.user_id WHERE t.user_id=? ORDER BY t.id DESC',[filterUserId])
      :await query('SELECT t.id,t.user_id,u.name AS user_name,u.email AS user_email,t.name,t.message_type AS type,t.content,t.media_json,t.active,t.created_at,t.updated_at FROM wa_templates t LEFT JOIN wa_users u ON u.id=t.user_id ORDER BY t.id DESC'))
    :await query('SELECT id,user_id,name,message_type AS type,content,media_json,active,created_at,updated_at FROM wa_templates WHERE user_id=? ORDER BY id DESC',[req.user.sub]);
  ok(res,rows.map(x=>({...x,media:typeof x.media_json==='string'?JSON.parse(x.media_json||'null'):x.media_json,media_json:undefined})));
});
app.get('/api/v1/manage/templates/:id',requireUser,async(req,res)=>{const rows=await query('SELECT id,name,message_type AS type,content,media_json,active,created_at,updated_at FROM wa_templates WHERE id=? AND user_id=?',[req.params.id,req.user.sub]);if(!rows.length)return fail(res,404,'TEMPLATE_NOT_FOUND','Template not found');const x=rows[0];ok(res,{...x,media:typeof x.media_json==='string'?JSON.parse(x.media_json||'null'):x.media_json,media_json:undefined})});
app.put('/api/v1/manage/templates/:id',requireUser,async(req,res)=>{const {name,type='text',content,media=null,active=true}=req.body||{};if(!name||!content)return fail(res,422,'VALIDATION_ERROR','name and content are required');if(!['text','image','video','document'].includes(type))return fail(res,422,'VALIDATION_ERROR','Invalid template type');if(type!=='text'&&(!media?.url||!/^https:\/\//i.test(media.url)))return fail(res,422,'VALIDATION_ERROR','Media templates require an HTTPS media.url');const r=await query('UPDATE wa_templates SET name=?,message_type=?,content=?,media_json=?,active=? WHERE id=? AND user_id=?',[name,type,content,media?JSON.stringify(media):null,active?1:0,req.params.id,req.user.sub]);if(!r.affectedRows)return fail(res,404,'TEMPLATE_NOT_FOUND','Template not found');ok(res,{id:Number(req.params.id),name,type,content,media,active:Boolean(active)})});
app.delete('/api/v1/manage/templates/:id',requireUser,async(req,res)=>{const r=await query('DELETE FROM wa_templates WHERE id=? AND user_id=?',[req.params.id,req.user.sub]);if(!r.affectedRows)return fail(res,404,'TEMPLATE_NOT_FOUND','Template not found');ok(res,{deleted:true})});
async function renderAndSendTemplate(req,res){const accountId=await resolvePublicAccount(req,res);if(!accountId)return;const {template_id,template_name,variables={}}=req.body||{};if(!template_id&&!template_name)return fail(res,422,'VALIDATION_ERROR','template_id or template_name is required');const where=template_id?'id=?':'name=?';const rows=await query(`SELECT * FROM wa_templates WHERE ${where} AND user_id=? AND active=1 LIMIT 1`,[template_id||template_name,req.apiKey.user_id]);if(!rows.length)return fail(res,404,'TEMPLATE_NOT_FOUND','Active template not found');const t=rows[0];let content=t.content.replace(/\{\{([a-zA-Z0-9_]+)\}\}/g,(_,key)=>String(variables[key]??`{{${key}}}`));let media=typeof t.media_json==='string'?JSON.parse(t.media_json||'null'):t.media_json;const {to}=req.body||{};if(!to)return fail(res,422,'VALIDATION_ERROR','to is required');try{let result;if(t.message_type==='text')result=await sendText(accountId,to,content);else{const mediaPayload={...media};result=await sendMedia(accountId,to,t.message_type,mediaPayload,content);}ok(res,{...result,account_id:accountId,template_id:t.id,template_name:t.name},202)}catch(e){fail(res,e.status||500,'TEMPLATE_SEND_FAILED',e.message)}}
app.post('/api/v1/public/messages/template',requirePermission('messages:send'),renderAndSendTemplate);
app.post('/api/v1/public/messages/reply',requirePermission('messages:send'),async(req,res)=>{const id=await resolvePublicAccount(req,res);if(!id)return;const {message_id,text}=req.body||{};if(!message_id||!text)return fail(res,422,'VALIDATION_ERROR','message_id and text are required');try{ok(res,{...(await replyToMessage(id,message_id,text)),account_id:id},202)}catch(e){fail(res,e.status||500,'REPLY_FAILED',e.message)}});
app.post('/api/v1/public/messages/react',requirePermission('messages:send'),async(req,res)=>{const id=await resolvePublicAccount(req,res);if(!id)return;const {message_id,reaction}=req.body||{};if(!message_id||reaction===undefined)return fail(res,422,'VALIDATION_ERROR','message_id and reaction are required');try{ok(res,{...(await reactToMessage(id,message_id,reaction)),account_id:id},202)}catch(e){fail(res,e.status||500,'REACTION_FAILED',e.message)}});
app.post('/api/v1/public/messages/forward',requirePermission('messages:send'),async(req,res)=>{const id=await resolvePublicAccount(req,res);if(!id)return;const {message_id,to}=req.body||{};if(!message_id||!to)return fail(res,422,'VALIDATION_ERROR','message_id and to are required');try{ok(res,{...(await forwardStoredMessage(id,message_id,to)),account_id:id},202)}catch(e){fail(res,e.status||500,'FORWARD_FAILED',e.message)}});
app.patch('/api/v1/public/messages/:messageId',requirePermission('messages:send'),async(req,res)=>{const id=await resolvePublicAccount(req,res);if(!id)return;const {text}=req.body||{};if(!text)return fail(res,422,'VALIDATION_ERROR','text is required');try{ok(res,{...(await editStoredMessage(id,req.params.messageId,text)),account_id:id},202)}catch(e){fail(res,e.status||500,'EDIT_FAILED',e.message)}});
app.delete('/api/v1/public/messages/:messageId',requirePermission('messages:send'),async(req,res)=>{const id=await resolvePublicAccount(req,res);if(!id)return;try{ok(res,{...(await deleteStoredMessage(id,req.params.messageId,req.query.everyone!=='false')),account_id:id},202)}catch(e){fail(res,e.status||500,'DELETE_FAILED',e.message)}});
app.get('/api/v1/public/messages/:messageId/media',async(req,res)=>{
  const id=await resolvePublicAccount(req,res);if(!id)return;
  try{
    const {buffer,mimetype,filename}=await downloadStoredMedia(id,req.params.messageId);
    res.setHeader('Content-Type',mimetype);
    res.setHeader('Content-Disposition',`inline; filename="${String(filename).replace(/"/g,'')}"`);
    res.send(buffer);
  }catch(e){
    fail(res,e.status||500,'MEDIA_DOWNLOAD_FAILED',e.message);
  }
});
app.post('/api/v1/public/messages/read',requirePermission('messages:send'),async(req,res)=>{const id=await resolvePublicAccount(req,res);if(!id)return;const {message_id}=req.body||{};if(!message_id)return fail(res,422,'VALIDATION_ERROR','message_id is required');try{ok(res,{...(await markStoredMessageRead(id,message_id)),account_id:id},202)}catch(e){fail(res,e.status||500,'READ_FAILED',e.message)}});
app.post('/api/v1/public/presence',requirePermission('messages:send'),async(req,res)=>{const id=await resolvePublicAccount(req,res);if(!id)return;const {to,presence}=req.body||{};if(!to||!presence)return fail(res,422,'VALIDATION_ERROR','to and presence are required');try{ok(res,{...(await setChatPresence(id,to,presence)),account_id:id},202)}catch(e){fail(res,e.status||500,'PRESENCE_FAILED',e.message)}});
app.get('/api/v1/public/contacts/check',async(req,res)=>{const id=await resolvePublicAccount(req,res);if(!id)return;const phone=req.query.phone;if(!phone)return fail(res,422,'VALIDATION_ERROR','phone query parameter is required');try{ok(res,{account_id:id,...(await checkWhatsAppNumber(id,phone))})}catch(e){fail(res,e.status||500,'CONTACT_CHECK_FAILED',e.message)}});
app.get('/api/v1/public/chats',async(req,res)=>{
  const id=await resolvePublicAccount(req,res);if(!id)return;
  const rows=await query(`
    SELECT c.chat_jid, c.last_message_at, c.last_row_id, c.message_count, c.unread_count,
           m.message_text AS last_message_text, m.message_type AS last_message_type, m.direction AS last_direction
    FROM (
      SELECT chat_jid,
             MAX(message_timestamp) AS last_message_at,
             MAX(id) AS last_row_id,
             COUNT(*) AS message_count,
             SUM(CASE WHEN direction='in' AND status='received' THEN 1 ELSE 0 END) AS unread_count
      FROM wa_messages
      WHERE account_id=?
      GROUP BY chat_jid
    ) c
    LEFT JOIN wa_messages m ON m.id = c.last_row_id
    ORDER BY c.last_row_id DESC
    LIMIT 200
  `,[id]);
  const groups = await listParticipatingGroups(id);
  const groupMap = new Map(groups.map((g) => [g.jid, g]));
  const seenJids = new Set();
  const enriched = await Promise.all(rows.map(async (r, idx) => {
    seenJids.add(r.chat_jid);
    const g = groupMap.get(r.chat_jid);
    if (g) {
      return { ...r, chat_name: g.subject, participants_count: g.participantsCount, avatar_url: g.avatarUrl || null };
    }
    if (r.chat_jid.endsWith('@g.us')) {
      let subject = null;
      try {
        const meta = await getGroupInfo(id, r.chat_jid);
        subject = meta?.subject || null;
      } catch {}
      const avatar_url = idx < 25 ? await getProfilePictureUrl(id, r.chat_jid) : null;
      return { ...r, chat_name: subject, avatar_url };
    }
    const avatar_url = idx < 25 ? await getProfilePictureUrl(id, r.chat_jid) : null;
    return { ...r, avatar_url };
  }));
  for (const g of groups) {
    if (!seenJids.has(g.jid)) {
      enriched.push({
        chat_jid: g.jid,
        chat_name: g.subject,
        participants_count: g.participantsCount,
        avatar_url: g.avatarUrl || null,
        last_message_at: null,
        last_row_id: 0,
        message_count: 0,
        unread_count: 0,
        last_message_text: null,
        last_message_type: null,
        last_direction: null,
      });
    }
  }
  ok(res,enriched);
});
app.post('/api/v1/public/chats/:jid/read',async(req,res)=>{
  const id=await resolvePublicAccount(req,res);if(!id)return;
  const unread=await query('SELECT message_id FROM wa_messages WHERE account_id=? AND chat_jid=? AND direction="in" AND status="received" ORDER BY id DESC LIMIT 25',[id,req.params.jid]);
  await query('UPDATE wa_messages SET status="read" WHERE account_id=? AND chat_jid=? AND direction="in" AND status="received"',[id,req.params.jid]);
  if(unread.length>0){
    await Promise.all(unread.map(r=>markStoredMessageRead(id,r.message_id).catch(()=>{})));
  }
  ok(res,{chat_jid:req.params.jid,read:true});
});
app.get('/api/v1/public/chats/:jid/messages',async(req,res)=>{
  const id=await resolvePublicAccount(req,res);if(!id)return;
  const limit=Math.min(Math.max(Number(req.query.limit)||50,1),100);
  const beforeId=Number(req.query.before_id)||0;
  const jids=await getRelatedJidsAsync(id,req.params.jid);
  const placeholders=jids.map(()=>'?').join(',');
  const rows=beforeId>0
    ?await query(`SELECT id,message_id,chat_jid,direction,message_type,message_text,status,raw_json,message_timestamp,created_at FROM wa_messages WHERE account_id=? AND chat_jid IN (${placeholders}) AND id<? ORDER BY id DESC LIMIT ?`,[id,...jids,beforeId,limit])
    :await query(`SELECT id,message_id,chat_jid,direction,message_type,message_text,status,raw_json,message_timestamp,created_at FROM wa_messages WHERE account_id=? AND chat_jid IN (${placeholders}) ORDER BY id DESC LIMIT ?`,[id,...jids,limit]);
  ok(res,rows.reverse());
});
app.post('/api/v1/public/groups',requirePermission('messages:send'),async(req,res)=>{const id=await resolvePublicAccount(req,res);if(!id)return;const {subject,participants}=req.body||{};try{ok(res,{...(await createWhatsAppGroup(id,subject,participants)),account_id:id},201)}catch(e){fail(res,e.status||500,'GROUP_CREATE_FAILED',e.message)}});
app.get('/api/v1/public/groups/:jid',async(req,res)=>{const id=await resolvePublicAccount(req,res);if(!id)return;try{ok(res,{...(await getGroupInfo(id,req.params.jid)),account_id:id})}catch(e){fail(res,e.status||500,'GROUP_LOOKUP_FAILED',e.message)}});
app.post('/api/v1/public/groups/:jid/participants',requirePermission('messages:send'),async(req,res)=>{const id=await resolvePublicAccount(req,res);if(!id)return;const {participants,action='add'}=req.body||{};if(!Array.isArray(participants)||!participants.length)return fail(res,422,'VALIDATION_ERROR','participants array is required');try{ok(res,{results:await updateWhatsAppGroupParticipants(id,req.params.jid,participants,action),account_id:id},202)}catch(e){fail(res,e.status||500,'GROUP_PARTICIPANT_FAILED',e.message)}});
app.post('/api/v1/public/groups/:jid/leave',requirePermission('messages:send'),async(req,res)=>{const id=await resolvePublicAccount(req,res);if(!id)return;try{await leaveWhatsAppGroup(id,req.params.jid);ok(res,{group_jid:req.params.jid,left:true,account_id:id})}catch(e){fail(res,e.status||500,'GROUP_LEAVE_FAILED',e.message)}});
app.post('/api/v1/public/groups/:jid/picture',requirePermission('messages:send'),async(req,res)=>{const id=await resolvePublicAccount(req,res);if(!id)return;const {image}=req.body||{};try{ok(res,{...(await updateGroupPicture(id,req.params.jid,image)),account_id:id})}catch(e){fail(res,e.status||500,'GROUP_PICTURE_FAILED',e.message)}});
app.post('/api/v1/public/groups/:jid/description',requirePermission('messages:send'),async(req,res)=>{const id=await resolvePublicAccount(req,res);if(!id)return;const {description}=req.body||{};try{ok(res,{...(await updateGroupDescription(id,req.params.jid,description)),account_id:id})}catch(e){fail(res,e.status||500,'GROUP_DESCRIPTION_FAILED',e.message)}});
app.post('/api/v1/public/profile-pictures',async(req,res)=>{const id=await resolvePublicAccount(req,res);if(!id)return;const phones=Array.isArray(req.body?.phones)?req.body.phones.slice(0,30):[];const entries=await Promise.all(phones.map(async(p)=>{const clean=String(p||'').replace(/\D/g,'');if(!clean)return[p,null];const jid=clean.includes('@')?clean:`${clean}@s.whatsapp.net`;return[p,await getProfilePictureUrl(id,jid)];}));ok(res,Object.fromEntries(entries));});

app.use((err,_req,res,_next)=>{console.error(err);fail(res,500,'INTERNAL_ERROR',process.env.NODE_ENV==='production'?'Internal server error':err.message)});
const port=Number(process.env.PORT||3000);bootstrap().then(()=>app.listen(port,()=>console.log(`WhatsApp Gateway listening on :${port}`))).catch(e=>{console.error('Startup failed',e);process.exit(1)});
