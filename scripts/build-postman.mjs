import fs from 'node:fs';
const base='{{baseUrl}}';
const jwt='Bearer {{adminToken}}';
const api='{{apiKey}}';
const req=(name,method,path,{auth='api',body,query,tests,description}={})=>({name,request:{method,header:[...(auth==='jwt'?[{key:'Authorization',value:jwt}]:auth==='api'?[{key:'x-api-key',value:api}]:[]),...(body!==undefined?[{key:'Content-Type',value:'application/json'}]:[])],url:{raw:base+path,host:['{{baseUrl}}'],path:path.replace(/^\//,'').split('/').map(x=>x.replace(/:([A-Za-z]+)/g,'{{$1}}')), ...(query?{query:Object.entries(query).map(([key,value])=>({key,value:String(value)}))}:{})},...(body!==undefined?{body:{mode:'raw',raw:JSON.stringify(body,null,2),options:{raw:{language:'json'}}}}:{}),description},...(tests?{event:[{listen:'test',script:{type:'text/javascript',exec:tests}}]}:{})});
const folder=(name,item)=>({name,item});
const saveToken=["const j=pm.response.json(); if(j.success && j.data?.token) pm.collectionVariables.set('adminToken',j.data.token);"];
const saveAccount=["const j=pm.response.json(); if(j.success && j.data?.id) pm.collectionVariables.set('accountId',j.data.id);"];
const saveKey=["const j=pm.response.json(); if(j.success && j.data?.api_key) pm.collectionVariables.set('apiKey',j.data.api_key);"];
const items=[
 folder('00 - Health & Authentication',[
  req('Health check','GET','/health',{auth:'none'}),
  req('Admin login (auto-save JWT)','POST','/api/v1/auth/login',{auth:'none',body:{email:'{{adminEmail}}',password:'{{adminPassword}}'},tests:saveToken}),
  req('Current user','GET','/api/v1/auth/me',{auth:'jwt'})
 ]),
 folder('01 - Users, Accounts & API Keys (JWT)',[
  req('Create user (admin)','POST','/api/v1/manage/users',{auth:'jwt',body:{name:'CRM User',email:'crm-user@example.com',password:'ChangeThisPassword123!',role:'user'}}),
  req('List users (admin)','GET','/api/v1/manage/users',{auth:'jwt'}),
  req('Create WhatsApp account (auto-save accountId)','POST','/api/v1/manage/accounts',{auth:'jwt',body:{name:'Sales WhatsApp'},tests:saveAccount}),
  req('List WhatsApp accounts','GET','/api/v1/manage/accounts',{auth:'jwt'}),
  req('Get WhatsApp account','GET','/api/v1/manage/accounts/{{accountId}}',{auth:'jwt'}),
  req('Get QR code','GET','/api/v1/manage/accounts/{{accountId}}/qr',{auth:'jwt'}),
  req('Get connection status','GET','/api/v1/manage/accounts/{{accountId}}/status',{auth:'jwt'}),
  req('Configure webhook','PUT','/api/v1/manage/accounts/{{accountId}}/webhook',{auth:'jwt',body:{url:'https://webhook.site/YOUR-UNIQUE-ID'}}),
  req('Logout account','POST','/api/v1/manage/accounts/{{accountId}}/logout',{auth:'jwt',body:{}}),
  req('Delete account','DELETE','/api/v1/manage/accounts/{{accountId}}',{auth:'jwt'}),
  req('Create API key (auto-save secret)','POST','/api/v1/manage/api-keys',{auth:'jwt',body:{name:'CRM Production',account_id:'{{accountId}}',permissions:['messages:send']},tests:saveKey}),
  req('List API keys','GET','/api/v1/manage/api-keys',{auth:'jwt'}),
  req('Revoke API key','POST','/api/v1/manage/api-keys/{{apiKeyId}}/revoke',{auth:'jwt',body:{}})
 ]),
 folder('02 - Messaging (API Key)',[
  req('Send text','POST','/api/v1/public/messages/text',{body:{account_id:'{{accountId}}',to:'919876543210',text:'Hello from our WhatsApp Gateway.'}}),
  req('Send image with caption','POST','/api/v1/public/messages/image',{body:{account_id:'{{accountId}}',to:'919876543210',image:{url:'https://example.com/product.jpg'},caption:'Product image'}}),
  req('Send video with caption','POST','/api/v1/public/messages/video',{body:{account_id:'{{accountId}}',to:'919876543210',video:{url:'https://example.com/demo.mp4'},caption:'Product demo'}}),
  req('Send document / PDF','POST','/api/v1/public/messages/document',{body:{account_id:'{{accountId}}',to:'919876543210',document:{url:'https://example.com/invoice.pdf',fileName:'INV-1001.pdf',mimetype:'application/pdf'},caption:'Please find your invoice.'}}),
  req('Send audio','POST','/api/v1/public/messages/audio',{body:{account_id:'{{accountId}}',to:'919876543210',audio:{url:'https://example.com/audio.mp3',mimetype:'audio/mpeg'}}}),
  req('Send voice note (PTT)','POST','/api/v1/public/messages/voice-note',{body:{account_id:'{{accountId}}',to:'919876543210',audio:{url:'https://example.com/voice.ogg',mimetype:'audio/ogg; codecs=opus'},ptt:true}}),
  req('Send sticker','POST','/api/v1/public/messages/sticker',{body:{account_id:'{{accountId}}',to:'919876543210',sticker:{url:'https://example.com/sticker.webp'}}}),
  req('Send location','POST','/api/v1/public/messages/location',{body:{account_id:'{{accountId}}',to:'919876543210',latitude:18.5204,longitude:73.8567,name:'Pune',address:'Pune, Maharashtra'}}),
  req('Send contact card','POST','/api/v1/public/messages/contact',{body:{account_id:'{{accountId}}',to:'919876543210',contact:{fullName:'Sample Contact',phone:'919876543210',organization:'Example'}}}),
  req('Send custom template','POST','/api/v1/public/messages/template',{body:{account_id:'{{accountId}}',to:'919876543210',template_name:'transport_brochure',variables:{name:'Rahul',demo_url:'https://example.com/demo'}}}),
  req('Reply / quote stored message','POST','/api/v1/public/messages/reply',{body:{account_id:'{{accountId}}',message_id:'{{messageId}}',text:'Thanks, we will check.'}}),
  req('React to stored message','POST','/api/v1/public/messages/react',{body:{account_id:'{{accountId}}',message_id:'{{messageId}}',reaction:'👍'}}),
  req('Forward stored message','POST','/api/v1/public/messages/forward',{body:{account_id:'{{accountId}}',message_id:'{{messageId}}',to:'919876543211'}}),
  req('Edit own stored message','PATCH','/api/v1/public/messages/{{messageId}}',{body:{account_id:'{{accountId}}',text:'Corrected message'}}),
  req('Delete own stored message','DELETE','/api/v1/public/messages/{{messageId}}?account_id={{accountId}}'),
  req('Mark stored message read','POST','/api/v1/public/messages/read',{body:{account_id:'{{accountId}}',message_id:'{{messageId}}'}}),
  req('Send presence update','POST','/api/v1/public/presence',{body:{account_id:'{{accountId}}',to:'919876543210',presence:'composing'}})
 ]),
 folder('03 - Chats, Contacts & Groups (API Key)',[
  req('Connection status','GET','/api/v1/public/status?account_id={{accountId}}'),
  req('Latest stored messages','GET','/api/v1/public/messages?account_id={{accountId}}'),
  req('List chats inferred from stored messages','GET','/api/v1/public/chats?account_id={{accountId}}'),
  req('Get stored chat history','GET','/api/v1/public/chats/{{chatJid}}/messages?account_id={{accountId}}&limit=50'),
  req('Check if phone is on WhatsApp','GET','/api/v1/public/contacts/check?account_id={{accountId}}&phone=919876543210'),
  req('Create group','POST','/api/v1/public/groups',{body:{account_id:'{{accountId}}',subject:'Project Team',participants:['919876543210','919876543211']}}),
  req('Get group metadata','GET','/api/v1/public/groups/{{groupJid}}?account_id={{accountId}}'),
  req('Manage group participants','POST','/api/v1/public/groups/{{groupJid}}/participants',{body:{account_id:'{{accountId}}',participants:['919876543210'],action:'add'}}),
  req('Leave group','POST','/api/v1/public/groups/{{groupJid}}/leave',{body:{account_id:'{{accountId}}'}})
 ]),
 folder('04 - Custom Template Management (JWT)',[
  req('Create custom template','POST','/api/v1/manage/templates',{auth:'jwt',body:{name:'transport_brochure',type:'document',content:'Hello {{name}}. Our brochure is attached. Schedule demo: {{demo_url}}',media:{url:'https://example.com/brochure.pdf',filename:'Transport-Brochure.pdf',mimetype:'application/pdf'}}}),
  req('List custom templates','GET','/api/v1/manage/templates',{auth:'jwt'}),
  req('Get custom template','GET','/api/v1/manage/templates/{{templateId}}',{auth:'jwt'}),
  req('Update custom template','PUT','/api/v1/manage/templates/{{templateId}}',{auth:'jwt',body:{name:'transport_brochure',type:'document',content:'Updated: Hello {{name}}. Demo: {{demo_url}}',media:{url:'https://example.com/brochure.pdf',filename:'Transport-Brochure.pdf',mimetype:'application/pdf'},active:true}}),
  req('Delete custom template','DELETE','/api/v1/manage/templates/{{templateId}}',{auth:'jwt'})
 ])
];
const collection={info:{name:'WhatsApp Gateway — Baileys Implemented APIs (v5 audited)',description:'Requests map to routes implemented in this source package. Baileys only; no Meta Graph API. A 202 send response means accepted by the local socket, not delivered. Read docs/BAILEYS_FEATURE_MATRIX.md for limitations.',schema:'https://schema.getpostman.com/json/collection/v2.1.0/collection.json'},item:items,variable:[['baseUrl','http://localhost:3000'],['adminEmail','admin@example.com'],['adminPassword','ChangeThisPassword123!'],['adminToken',''],['apiKey',''],['accountId',''],['apiKeyId','1'],['messageId','replace-with-message-id-from-stored-history'],['chatJid','919876543210@s.whatsapp.net'],['groupJid','120363000000000000@g.us'],['templateId','1']].map(([key,value])=>({key,value,type:'string'}))};
fs.writeFileSync('postman/WhatsApp-Gateway-v5-Implemented.postman_collection.json',JSON.stringify(collection,null,2));
