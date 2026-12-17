import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
import pino from 'pino'; import QRCode from 'qrcode';
import makeWASocket,{useMultiFileAuthState,DisconnectReason,fetchLatestBaileysVersion,downloadMediaMessage} from '@whiskeysockets/baileys';
import {query} from './db.js';
const root=path.resolve(process.env.DATA_DIR||'./data');fs.mkdirSync(path.join(root,'sessions'),{recursive:true});
import EventEmitter from 'node:events';
export const gatewayEvents = new EventEmitter();
gatewayEvents.setMaxListeners(100);
export const sessions=new Map();
export const lidToPn = new Map(); // lid -> phone@s.whatsapp.net
export const pnToLid = new Map(); // phone@s.whatsapp.net -> lid
const dir=id=>path.join(process.env.WA_SESSION_DIR||path.join(root,'sessions'),id);
const getText = (m) => {
  const msg = m?.message || m;
  if (!msg) return '';
  // Unwrap ephemeral / viewOnce wrappers
  const inner =
    msg.ephemeralMessage?.message ||
    msg.viewOnceMessage?.message ||
    msg.viewOnceMessageV2?.message ||
    msg;
  return (
    inner?.conversation ||
    inner?.extendedTextMessage?.text ||
    inner?.imageMessage?.caption ||
    inner?.videoMessage?.caption ||
    inner?.documentMessage?.caption ||
    inner?.documentMessage?.fileName ||
    inner?.buttonsResponseMessage?.selectedDisplayText ||
    inner?.templateButtonReplyMessage?.selectedDisplayText ||
    ''
  );
};

function getMessageType(m) {
  const msg = m?.message || {};
  const inner =
    msg.ephemeralMessage?.message ||
    msg.viewOnceMessage?.message ||
    msg.viewOnceMessageV2?.message ||
    msg;
  const key = Object.keys(inner).find(
    (k) => k.endsWith('Message') && !['senderKeyDistributionMessage', 'messageContextInfo'].includes(k)
  );
  if (!key) return 'text';
  const base = key.replace(/Message$/, '').toLowerCase();
  if (base === 'extendedtext' || base === 'conversation') return 'text';
  return base;
}

function rememberLidPair(lid, pn) {
  if (!lid || !pn) return;
  const normLid = String(lid).includes('@') ? String(lid) : `${lid}@lid`;
  const normPn = String(pn).includes('@') ? String(pn) : `${String(pn).replace(/\D/g, '')}@s.whatsapp.net`;
  if (normLid.endsWith('@lid') && normPn.endsWith('@s.whatsapp.net')) {
    lidToPn.set(normLid, normPn);
    pnToLid.set(normPn, normLid);
  }
}

export function getRelatedJids(jid) {
  const s = String(jid || '');
  const out = new Set([s]);
  if (s.endsWith('@s.whatsapp.net') && pnToLid.has(s)) out.add(pnToLid.get(s));
  if (s.endsWith('@lid') && lidToPn.has(s)) out.add(lidToPn.get(s));
  return Array.from(out);
}

export async function getRelatedJidsAsync(accountId, jid) {
  const s = String(jid || '');
  const out = new Set(getRelatedJids(s));
  const sock = sessions.get(accountId)?.sock;
  if (sock?.signalRepository?.lidMapping) {
    try {
      if (s.endsWith('@s.whatsapp.net')) {
        const lid = await sock.signalRepository.lidMapping.getLIDForPN(s);
        if (lid) { rememberLidPair(lid, s); out.add(lid.includes('@') ? lid : `${lid}@lid`); }
      } else if (s.endsWith('@lid')) {
        const pn = await sock.signalRepository.lidMapping.getPNForLID(s);
        if (pn) { rememberLidPair(s, pn); out.add(pn.includes('@') ? pn : `${pn}@s.whatsapp.net`); }
      }
    } catch {}
  }
  if (s.endsWith('@s.whatsapp.net')) {
    try {
      const rows = await query(
        "SELECT DISTINCT chat_jid FROM wa_messages WHERE account_id=? AND chat_jid LIKE '%@lid' AND JSON_UNQUOTE(JSON_EXTRACT(raw_json, '$.key.senderPn')) = ?",
        [accountId, s]
      );
      for (const r of rows) {
        rememberLidPair(r.chat_jid, s);
        out.add(r.chat_jid);
      }
    } catch {}
  }
  return Array.from(out);
}

function loadLidMappingsFromDisk(accountId) {
  try {
    const sessionDir = dir(accountId);
    if (!fs.existsSync(sessionDir)) return;
    for (const file of fs.readdirSync(sessionDir)) {
      if (file.startsWith('lid-mapping-') && file.endsWith('_reverse.json')) {
        const lidPart = file.slice('lid-mapping-'.length, -'_reverse.json'.length);
        const pnVal = JSON.parse(fs.readFileSync(path.join(sessionDir, file), 'utf8'));
        if (lidPart && pnVal) rememberLidPair(lidPart, pnVal);
      }
    }
  } catch {}
}

async function resolveChatJid(sock, m) {
  const rawJid = m?.key?.remoteJid || '';
  if (!rawJid) return '';
  if (rawJid.endsWith('@lid')) {
    const altPn = m?.key?.senderPn || m?.key?.remoteJidAlt || m?.key?.participantPn;
    if (altPn && String(altPn).endsWith('@s.whatsapp.net')) {
      rememberLidPair(rawJid, altPn);
      return altPn;
    }
    if (lidToPn.has(rawJid)) return lidToPn.get(rawJid);
    try {
      const pn = await sock?.signalRepository?.lidMapping?.getPNForLID?.(rawJid);
      if (pn) {
        rememberLidPair(rawJid, pn);
        return lidToPn.get(rawJid) || pn;
      }
    } catch {}
  }
  return rawJid;
}

async function upsertWaMessage(accountId, sock, m) {
  const jid = await resolveChatJid(sock, m);
  if (!jid || jid === 'status@broadcast') return null;
  const mid = m.key?.id || crypto.randomUUID();
  const existing = await query('SELECT id FROM wa_messages WHERE account_id=? AND message_id=? LIMIT 1', [accountId, mid]);
  if (existing.length) return null;

  // Handle reactionMessage inside upsert
  const rxMsg = m?.message?.reactionMessage;
  if (rxMsg?.key?.id) {
    await applyReactionToStored(accountId, rxMsg.key.id, rxMsg.text || '', m.key?.fromMe ? 'me' : jid);
    return null;
  }

  const text = getText(m);
  const direction = m.key?.fromMe ? 'out' : 'in';
  const messageType = getMessageType(m);
  if (!text && messageType === 'text') return null; // skip empty protocol/senderKeyDistribution packets
  const ts = Number(m.messageTimestamp) || Math.floor(Date.now() / 1000);

  await query(
    'INSERT INTO wa_messages(account_id,message_id,chat_jid,direction,message_type,message_text,status,raw_json,message_timestamp) VALUES(?,?,?,?,?,?,?,?,FROM_UNIXTIME(?))',
    [accountId, mid, jid, direction, messageType, text, direction === 'in' ? 'received' : 'sent', JSON.stringify(m), ts]
  );
  return { mid, jid, direction, messageType, text, ts, raw: m };
}

async function applyReactionToStored(accountId, targetMsgId, emoji, sender) {
  const rows = await query('SELECT id, chat_jid, raw_json FROM wa_messages WHERE account_id=? AND message_id=? LIMIT 1', [accountId, targetMsgId]);
  if (!rows.length) return;
  let raw = rows[0].raw_json;
  if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch { raw = {}; } }
  raw = raw || {};
  const list = Array.isArray(raw._reactions) ? raw._reactions.filter(r => r.sender !== sender) : [];
  if (emoji) list.push({ emoji, sender });
  raw._reactions = list;
  await query('UPDATE wa_messages SET raw_json=? WHERE id=?', [JSON.stringify(raw), rows[0].id]);
  gatewayEvents.emit('event', { account_id: accountId, type: 'message.reaction', data: { message_id: targetMsgId, chat_jid: rows[0].chat_jid, reactions: list } });
}
async function emitWebhook(account,event,data){const rows=await query('SELECT webhook_url FROM wa_accounts WHERE id=?',[account]);const url=rows[0]?.webhook_url;if(!url)return;const eventId=crypto.randomUUID();const payload={event,event_id:eventId,account_id:account,occurred_at:new Date().toISOString(),data};let status=null,body='',ok=0;try{const r=await fetch(url,{method:'POST',headers:{'content-type':'application/json','x-wa-event-id':eventId},body:JSON.stringify(payload),signal:AbortSignal.timeout(Number(process.env.WEBHOOK_TIMEOUT_MS||10000))});status=r.status;body=(await r.text()).slice(0,4000);ok=r.ok?1:0;}catch(e){body=String(e.message)}await query('INSERT INTO wa_webhook_logs(account_id,event_name,event_id,target_url,http_status,response_body,success) VALUES(?,?,?,?,?,?,?)',[account,event,eventId,url,status,body,ok]);}
export async function startAccount(account){const id=account.id;if(sessions.get(id)?.sock)return;const rt={status:'connecting',qr:null,phone:account.phone_number||null,sock:null};sessions.set(id,rt);const {state,saveCreds}=await useMultiFileAuthState(dir(id));const {version}=await Promise.race([fetchLatestBaileysVersion().catch(()=>({})),new Promise(r=>setTimeout(()=>r({}),5000))]);const sock=makeWASocket({version,auth:state,logger:pino({level:'silent'}),browser:['WA Gateway','Chrome','1.0'],syncFullHistory:true,keepAliveIntervalMs:25000,connectTimeoutMs:60000,defaultQueryTimeoutMs:60000,markOnlineOnConnect:false});rt.sock=sock;sock.ev.on('creds.update',saveCreds);sock.ev.on('connection.update',async u=>{if(rt.sock!==sock)return;if(u.qr){rt.qr=await QRCode.toDataURL(u.qr);rt.status='qr';await query('UPDATE wa_accounts SET status=? WHERE id=?',['qr',id]);gatewayEvents.emit('event',{account_id:id,type:'connection.update',data:{status:'qr',qr:rt.qr}});await emitWebhook(id,'connection.qr',{status:'qr'});}if(u.connection==='open'){rt.status='connected';rt.qr=null;rt.phone=sock.user?.id?.split(':')[0]?.split('@')[0]||null;loadLidMappingsFromDisk(id);await query('UPDATE wa_accounts SET status=?,phone_number=? WHERE id=?',['connected',rt.phone,id]);gatewayEvents.emit('event',{account_id:id,type:'connection.update',data:{status:'connected',phone:rt.phone}});await emitWebhook(id,'connection.open',{status:'connected',phone_number:rt.phone});}if(u.connection==='close'){rt.status='disconnected';await query('UPDATE wa_accounts SET status=? WHERE id=?',['disconnected',id]);gatewayEvents.emit('event',{account_id:id,type:'connection.update',data:{status:'disconnected'}});await emitWebhook(id,'connection.close',{status:'disconnected',reason:String(u.lastDisconnect?.error||'connection closed')});const code=u.lastDisconnect?.error?.output?.statusCode;if(code!==DisconnectReason.loggedOut){rt.sock=null;setTimeout(()=>startAccount(account).catch(console.error),4000);}else{rt.sock=null;}}});
sock.ev.on('contacts.upsert',contacts=>{for(const c of contacts||[]){if(c.lid&&c.id)rememberLidPair(c.lid,c.id);if(c.id?.endsWith('@lid')&&c.phoneNumber)rememberLidPair(c.id,c.phoneNumber);}});
sock.ev.on('contacts.update',contacts=>{for(const c of contacts||[]){if(c.lid&&c.id)rememberLidPair(c.lid,c.id);if(c.id?.endsWith('@lid')&&c.phoneNumber)rememberLidPair(c.id,c.phoneNumber);}});
sock.ev.on('lid-mapping.update',mappings=>{for(const m of mappings||[]){if(m.lid&&m.pn)rememberLidPair(m.lid,m.pn);}});
sock.ev.on('messages.reaction',async reactions=>{for(const item of reactions||[]){const targetId=item.key?.id;const emoji=item.reaction?.text||'';const sender=item.reaction?.key?.fromMe?'me':(item.reaction?.key?.participant||item.key?.remoteJid||'contact');if(targetId)await applyReactionToStored(id,targetId,emoji,sender).catch(console.error);}});
sock.ev.on('message-receipt.update',async updates=>{for(const item of updates||[]){const messageId=item.key?.id;if(!messageId)continue;const receipt=item.receipt||{};const status=receipt.readTimestamp?'read':receipt.receiptTimestamp?'delivered':receipt.playedTimestamp?'played':'receipt_updated';await query('UPDATE wa_messages SET status=? WHERE account_id=? AND message_id=?',[status,id,messageId]);gatewayEvents.emit('event',{account_id:id,type:'message.receipt',data:{message_id:messageId,chat_jid:item.key?.remoteJid||null,status}});await emitWebhook(id,'message.receipt',{message_id:messageId,chat_jid:item.key?.remoteJid||null,status,receipt});}});
sock.ev.on('groups.update',async updates=>{for(const group of updates||[])await emitWebhook(id,'group.updated',group)});sock.ev.on('group-participants.update',async event=>{await emitWebhook(id,'group.participants.updated',event)});sock.ev.on('messaging-history.set',async({messages,contacts})=>{for(const c of contacts||[]){if(c.lid&&c.id)rememberLidPair(c.lid,c.id);}for(const m of messages||[]){try{await upsertWaMessage(id,sock,m);}catch(e){console.error('history upsert error:',e.message);}}});
sock.ev.on('messages.upsert',async({messages,type})=>{for(const m of messages){const saved=await upsertWaMessage(id,sock,m).catch(e=>{console.error('upsert error:',e.message);return null;});if(saved){gatewayEvents.emit('event',{account_id:id,type:'message.new',data:saved});if(!m.key.fromMe&&type==='notify')await emitWebhook(id,'message.received',{message_id:saved.mid,from:saved.jid.replace(/@.*/,''),chat_jid:saved.jid,push_name:m.pushName||null,type:saved.messageType,text:saved.text,timestamp:saved.ts});}}});
sock.ev.on('messages.update',async(updates)=>{for(const u of updates){const st=u?.update?.status;const mid=u?.key?.id;if(st&&mid){const status=st>=4?'read':st>=3?'delivered':'sent';await query('UPDATE wa_messages SET status = ? WHERE account_id = ? AND message_id = ?',[status,id,mid]).catch(()=>{});}}});
sock.ev.on('message-receipt.update',async(receipts)=>{for(const r of receipts){const mid=r?.key?.id;const rec=r?.receipt;if(mid&&rec){const status=rec.readTimestamp||rec.playedTimestamp?'read':rec.receiptTimestamp?'delivered':null;if(status)await query('UPDATE wa_messages SET status = ? WHERE account_id = ? AND message_id = ?',[status,id,mid]).catch(()=>{});}}});
return rt;}
export async function stopAccount(id,remove=false){const rt=sessions.get(id);if(rt?.sock){try{await rt.sock.logout();}catch{}try{rt.sock.end?.();}catch{}rt.sock=null;}sessions.delete(id);if(remove)fs.rmSync(dir(id),{recursive:true,force:true});}
export async function reconnectAccount(account, reset = false) {
  await stopAccount(account.id, reset);
  await query('UPDATE wa_accounts SET status=? WHERE id=?', ['connecting', account.id]);
  return startAccount(account);
}
export function accountStatus(id){const s=sessions.get(id);return {status:s?.status||'disconnected',qr:s?.qr||null,phone:s?.phone||null};}
function toJid(to){return String(to).includes('@')?String(to):`${String(to).replace(/\D/g,'')}@s.whatsapp.net`;}
async function connectedSocket(id){const rt=sessions.get(id);if(!rt?.sock||rt.status!=='connected')throw Object.assign(new Error('WhatsApp account is not connected'),{status:409});return rt;}
async function saveOutgoing(id,jid,sent,type,text=null){await query('INSERT INTO wa_messages(account_id,message_id,chat_jid,direction,message_type,message_text,status,raw_json) VALUES(?,?,?,?,?,?,?,?)',[id,sent.key?.id||crypto.randomUUID(),jid,'out',type,text,'sent',JSON.stringify(sent)]);return {message_id:sent.key?.id||null,to:jid,status:'sent',type};}
export async function sendMedia(id,to,kind,media,caption='',options={}){
  const rt=await connectedSocket(id);const jid=toJid(to);let content;let text=caption||null;
  let source=null;
  if(media?.base64){
    const rawB64=String(media.base64).replace(/^data:[^;]+;base64,/i,'');
    source=Buffer.from(rawB64,'base64');
  }else if(media?.url){
    if(!/^https?:\/\//i.test(media.url))throw Object.assign(new Error('Media URL must use HTTP/HTTPS'),{status:422});
    let r;
    try{r=await fetch(media.url,{signal:AbortSignal.timeout(20000)});}
    catch(err){throw Object.assign(new Error(`Failed to fetch ${media.url}: ${err.message}`),{status:422});}
    if(!r.ok)throw Object.assign(new Error(`Failed to fetch media URL (${r.status})`),{status:422});
    const ct=(r.headers.get('content-type')||'').toLowerCase();
    if(ct.includes('text/html'))throw Object.assign(new Error('Media URL returned HTML instead of a file (check auth/path)'),{status:422});
    source=Buffer.from(await r.arrayBuffer());
  }else{
    throw Object.assign(new Error(`${kind}.url or ${kind}.base64 is required`),{status:422});
  }
  if(kind==='image'){content={image:source,...(caption?{caption}: {})};}
  else if(kind==='video'){content={video:source,...(caption?{caption}: {})};}
  else if(kind==='document'){content={document:source,mimetype:media.mimetype||'application/pdf',fileName:media.fileName||media.filename||'document',...(caption?{caption}: {})}; if(!text) text=media.fileName||media.filename||'Document';}
  else if(kind==='audio'){content={audio:source,mimetype:media.mimetype||'audio/mpeg',ptt:Boolean(options.ptt)};}
  else if(kind==='sticker'){content={sticker:source};}
  else throw Object.assign(new Error('Unsupported media type'),{status:422});
  const sent=await rt.sock.sendMessage(jid,content);return saveOutgoing(id,jid,sent,kind,text);
}
export async function sendLocation(id,to,latitude,longitude,name='',address=''){
  const rt=await connectedSocket(id);const jid=toJid(to);const sent=await rt.sock.sendMessage(jid,{location:{degreesLatitude:Number(latitude),degreesLongitude:Number(longitude),name,address}});return saveOutgoing(id,jid,sent,'location',`${latitude},${longitude}`);
}
export async function sendContact(id,to,contact){
  const rt=await connectedSocket(id);const jid=toJid(to);const phone=String(contact.phone||'').replace(/\D/g,'');if(!phone||!contact.fullName)throw Object.assign(new Error('contact.fullName and contact.phone are required'),{status:422});
  const safeName=String(contact.fullName).replace(/[;\n]/g,' ');const org=String(contact.organization||'').replace(/[;\n]/g,' ');
  const vcard=[ 'BEGIN:VCARD','VERSION:3.0',`FN:${safeName}`,`ORG:${org}`,`TEL;type=CELL;type=VOICE;waid=${phone}:+${phone}`,'END:VCARD' ].join('\n');
  const sent=await rt.sock.sendMessage(jid,{contacts:{displayName:safeName,contacts:[{vcard}]}});return saveOutgoing(id,jid,sent,'contact',safeName);
}
export async function sendText(id,to,text){const rt=await connectedSocket(id);const jid=toJid(to);const sent=await rt.sock.sendMessage(jid,{text:String(text)});await query('INSERT INTO wa_messages(account_id,message_id,chat_jid,direction,message_type,message_text,status,raw_json) VALUES(?,?,?,?,?,?,?,?)',[id,sent.key.id,jid,'out','text',String(text),'sent',JSON.stringify(sent)]);return {message_id:sent.key.id,to:jid,status:'sent'};}


// Advanced operations use the persisted raw WAMessage as the source of message keys.
async function storedMessage(accountId, messageId) {
  const rows = await query('SELECT * FROM wa_messages WHERE account_id=? AND message_id=? ORDER BY id DESC LIMIT 1', [accountId, messageId]);
  if (!rows.length) throw Object.assign(new Error('Message not found in gateway history'), { status: 404 });
  let raw = rows[0].raw_json;
  if (typeof raw === 'string') raw = JSON.parse(raw);
  if (!raw?.key) throw Object.assign(new Error('Stored message does not contain a usable WhatsApp message key'), { status: 422 });
  return { row: rows[0], raw };
}
export async function replyToMessage(accountId, messageId, text) {
  const { row, raw } = await storedMessage(accountId, messageId);
  const rt = await connectedSocket(accountId);
  const cleanQuoted = { key: raw.key, message: raw.message };
  const sent = await rt.sock.sendMessage(row.chat_jid, { text: String(text) }, { quoted: cleanQuoted });
  const res = await saveOutgoing(accountId, row.chat_jid, sent, 'text', String(text));
  gatewayEvents.emit('event', { account_id: accountId, type: 'message.new', data: { mid: res.message_id, jid: row.chat_jid, direction: 'out', messageType: 'text', text: String(text), ts: Math.floor(Date.now() / 1000) } });
  return res;
}
export async function reactToMessage(accountId, messageId, reaction) {
  const { row, raw } = await storedMessage(accountId, messageId);
  const rt = await connectedSocket(accountId);
  let targetJid = raw.key?.remoteJid || row.chat_jid;
  if (targetJid.endsWith('@s.whatsapp.net')) {
    const related = await getRelatedJidsAsync(accountId, targetJid);
    const lid = related.find((j) => j.endsWith('@lid'));
    if (lid) targetJid = lid;
  }
  const reactKey = {
    remoteJid: targetJid,
    fromMe: Boolean(raw.key?.fromMe),
    id: raw.key?.id || messageId,
    ...(raw.key?.participant ? { participant: raw.key.participant } : {}),
  };
  await rt.sock.sendMessage(targetJid, { react: { text: String(reaction), key: reactKey } });
  await applyReactionToStored(accountId, messageId, String(reaction), 'me');
  return { message_id: messageId, to: targetJid, status: 'sent', type: 'reaction', reaction: String(reaction) };
}
export async function editStoredMessage(accountId, messageId, text) {
  const { row, raw } = await storedMessage(accountId, messageId);
  if (!raw.key.fromMe) throw Object.assign(new Error('Only messages sent by this WhatsApp account can be edited'), { status: 403 });
  const rt = await connectedSocket(accountId);
  const sent = await rt.sock.sendMessage(row.chat_jid, { text: String(text), edit: raw.key });
  return saveOutgoing(accountId, row.chat_jid, sent, 'edit', String(text));
}
export async function deleteStoredMessage(accountId, messageId, everyone = true) {
  const { row, raw } = await storedMessage(accountId, messageId);
  if (everyone && !raw.key.fromMe) throw Object.assign(new Error('Only your own messages can be deleted for everyone'), { status: 403 });
  let sent = null;
  if (everyone) {
    const rt = await connectedSocket(accountId);
    sent = await rt.sock.sendMessage(row.chat_jid, { delete: raw.key });
  }
  await query('UPDATE wa_messages SET status=?, message_text=? WHERE account_id=? AND message_id=?', ['revoked', '🚫 Message deleted', accountId, messageId]);
  gatewayEvents.emit('event', { account_id: accountId, type: 'message.deleted', data: { message_id: messageId, chat_jid: row.chat_jid } });
  return { message_id: sent?.key?.id || messageId, target_message_id: messageId, status: 'delete_requested' };
}
export async function forwardStoredMessage(accountId, messageId, to) {
  const { raw } = await storedMessage(accountId, messageId);
  const rt = await connectedSocket(accountId);
  const jid = toJid(to);
  const sent = await rt.sock.sendMessage(jid, { forward: raw });
  return saveOutgoing(accountId, jid, sent, 'forward', null);
}
export async function markStoredMessageRead(accountId, messageId) {
  const { raw } = await storedMessage(accountId, messageId);
  const rt = await connectedSocket(accountId);
  await rt.sock.readMessages([raw.key]);
  await query('UPDATE wa_messages SET status=? WHERE account_id=? AND message_id=?', ['read', accountId, messageId]);
  return { message_id: messageId, status: 'read_requested' };
}
export async function setChatPresence(accountId, to, presence) {
  const allowed = ['available', 'unavailable', 'composing', 'recording', 'paused'];
  if (!allowed.includes(presence)) throw Object.assign(new Error(`presence must be one of: ${allowed.join(', ')}`), { status: 422 });
  const rt = await connectedSocket(accountId);
  const jid = toJid(to);
  await rt.sock.sendPresenceUpdate(presence, jid);
  return { chat_jid: jid, presence };
}
export async function checkWhatsAppNumber(accountId, phone) {
  const rt = await connectedSocket(accountId);
  const jid = toJid(phone);
  const [result] = await rt.sock.onWhatsApp(jid);
  return result || { jid, exists: false };
}
export async function getGroupInfo(accountId, groupJid) {
  const rt = await connectedSocket(accountId);
  return rt.sock.groupMetadata(groupJid);
}
export async function getProfilePictureUrl(accountId, jid) {
  try {
    const rt = await connectedSocket(accountId);
    return await rt.sock.profilePictureUrl(jid, 'image');
  } catch {
    return null;
  }
}
export async function listParticipatingGroups(accountId) {
  try {
    const rt = await connectedSocket(accountId);
    const groups = await rt.sock.groupFetchAllParticipating();
    const list = Object.values(groups || {});
    return await Promise.all(
      list.map(async (g) => {
        let avatarUrl = null;
        try {
          avatarUrl = await rt.sock.profilePictureUrl(g.id, 'image');
        } catch {}
        return {
          jid: g.id,
          subject: g.subject || g.id,
          participantsCount: Array.isArray(g.participants) ? g.participants.length : 0,
          avatarUrl,
        };
      })
    );
  } catch {
    return [];
  }
}
export async function createWhatsAppGroup(accountId, subject, participants) {
  const rt = await connectedSocket(accountId);
  const jids = (participants || []).map(toJid);
  if (!subject || !jids.length) throw Object.assign(new Error('subject and at least one participant are required'), { status: 422 });
  return rt.sock.groupCreate(String(subject), jids);
}
export async function updateWhatsAppGroupParticipants(accountId, groupJid, participants, action) {
  const allowed = ['add', 'remove', 'promote', 'demote'];
  if (!allowed.includes(action)) throw Object.assign(new Error(`action must be one of: ${allowed.join(', ')}`), { status: 422 });
  const rt = await connectedSocket(accountId);
  return rt.sock.groupParticipantsUpdate(groupJid, (participants || []).map(toJid), action);
}
export async function updateGroupPicture(accountId, groupJid, base64Image) {
  const rt = await connectedSocket(accountId);
  const clean = String(base64Image || '').replace(/^data:image\/\w+;base64,/, '');
  if (!clean) throw Object.assign(new Error('image base64 is required'), { status: 422 });
  await rt.sock.updateProfilePicture(groupJid, Buffer.from(clean, 'base64'));
  return { group_jid: groupJid, updated: true };
}
export async function updateGroupDescription(accountId, groupJid, description) {
  const rt = await connectedSocket(accountId);
  await rt.sock.groupUpdateDescription(groupJid, String(description || ''));
  return { group_jid: groupJid, description: String(description || ''), updated: true };
}
export async function downloadStoredMedia(accountId, messageId) {
  const { raw } = await storedMessage(accountId, messageId);
  const msg = raw?.message || {};
  const inner =
    msg.ephemeralMessage?.message ||
    msg.viewOnceMessage?.message ||
    msg.viewOnceMessageV2?.message ||
    msg;

  const mediaMsg =
    inner.imageMessage ||
    inner.videoMessage ||
    inner.documentMessage ||
    inner.audioMessage ||
    inner.stickerMessage ||
    null;

  if (!mediaMsg) {
    throw Object.assign(new Error('Message does not contain downloadable media'), { status: 404 });
  }

  const rt = sessions.get(accountId);
  const buffer = await downloadMediaMessage(
    raw,
    'buffer',
    {},
    {
      logger: pino({ level: 'silent' }),
      reuploadRequest: rt?.sock?.updateMediaMessage,
    }
  );

  return {
    buffer,
    mimetype: mediaMsg.mimetype || 'application/octet-stream',
    filename: mediaMsg.fileName || mediaMsg.filename || `media-${messageId}`,
  };
}

export async function leaveWhatsAppGroup(accountId, groupJid) {
  const rt = await connectedSocket(accountId);
  return rt.sock.groupLeave(groupJid);
}
