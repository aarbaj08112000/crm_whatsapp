import fs from 'node:fs';
const server=fs.readFileSync(new URL('../src/server.js',import.meta.url),'utf8');
const collection=JSON.parse(fs.readFileSync(new URL('../postman/WhatsApp-Gateway-v5-Implemented.postman_collection.json',import.meta.url)));
const entries=[]; const walk=items=>{for(const item of items||[]){if(item.item)walk(item.item);else entries.push(item)}}; walk(collection.item);
const missing=[];
for(const item of entries){const raw=item.request.url.raw.replace('{{baseUrl}}','');const path=raw.split('?')[0].replace(/\{\{[^}]+\}\}/g,':param');const method=item.request.method.toLowerCase();
 // Static check is intentionally conservative: dynamic route params map to Express :params.
 const candidates=server.split('\n').filter(line=>line.includes(`app.${method}(`));
 const found=candidates.some(line=>{const m=line.match(/app\.[a-z]+\(['"]([^'"]+)/);if(!m)return false;const route=m[1];const norm=x=>x.split('/').map(s=>s.startsWith(':')?'*':s).join('/');return norm(route)===norm(path)}) || (method==='post' && /messages\/(image|video|document|audio|voice-note|sticker)$/.test(path) && server.includes(`mediaRoute('${path.split('/').at(-1)}'`));
 if(!found)missing.push(`${method.toUpperCase()} ${path}`);
}
if(missing.length){console.error('Postman requests without matching Express route:',missing);process.exit(1)}
console.log(`Route inventory check passed: ${entries.length} Postman requests have matching Express route declarations.`);
