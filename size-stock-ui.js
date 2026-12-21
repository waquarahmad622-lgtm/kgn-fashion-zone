/* Shared display/validation for exact saved sizes. No size inference or rounding. */
(function(root){'use strict';
const valid=n=>Number.isSafeInteger(n)&&n>=0&&n<=10000000;
function quantity(row,size){const v=row?.available&&Object.prototype.hasOwnProperty.call(row.available,size)?row.available[size]:null;return valid(v)?v:null;}
function total(row){return valid(row?.total_available)?row.total_available:null;}
function counts(sizes,raw,expected){if(!Array.isArray(sizes)||!sizes.length||new Set(sizes).size!==sizes.length)throw Error('Choose exact saved sizes');const result=Object.create(null);let sum=0;for(const size of sizes){const str=String(raw[size]??'').trim();if(!/^(0|[1-9]\d{0,7})$/.test(str)||!valid(Number(str)))throw Error('Count every size, including zero');result[size]=Number(str);sum+=result[size];}if(!valid(sum)||expected!==null&&expected!==undefined&&sum!==expected)throw Error('Size counts must equal physical stock');return result;}
// Use the existing listing size registry, and retain historical/reserved labels.
function inventorySizes(master,listed,row){return [...new Set([...(master||[]),...(listed||[]),...Object.keys(row?.physical||{}),...Object.keys(row?.reserved||{})])].filter(x=>typeof x==='string'&&/^[A-Z0-9-]{1,20}$/.test(x));}
function allocationCounts(listed,reserved,raw,expected){const required=[...new Set([...(listed||[]),...Object.keys(reserved||{}).filter(k=>reserved[k]>0)])];const included=[...new Set([...required,...Object.keys(raw).filter(k=>String(raw[k]??'').trim()!=='')])];if(included.some(k=>!/^[-A-Z0-9]{1,20}$/.test(k)))throw Error('Resolve invalid historical size before allocation');const result=counts(included,raw,expected);for(const k of required){if(result[k]<(reserved?.[k]||0))throw Error('Count must cover existing reserved stock');}return result;}
function listedTotal(row,listed){if(!row?.managed)return total(row);const known=[...new Set(listed||[])].map(size=>quantity(row,size)).filter(q=>q!==null);if(!known.length)return null;const sum=known.reduce((a,b)=>a+b,0);return valid(sum)?sum:null;}
function validSummary(row){return Boolean(row&&typeof row.managed==='boolean'&&(row.total_available===null||valid(row.total_available))&&row.available&&typeof row.available==='object'&&!Array.isArray(row.available)&&Object.values(row.available).every(q=>q===null||valid(q)));}
function readRows(data,ids){if(!Array.isArray(data))return new Map();const allowed=new Set(ids),seen=new Set(),result=new Map();for(const row of data){if(!row||!allowed.has(row.id))continue;if(seen.has(row.id)){result.delete(row.id);continue;}seen.add(row.id);if(validSummary(row))result.set(row.id,row);}return result;}
// A missing RPC result is not a legacy stock record. Never use it to add stock.
function canAdd(row,size,qty,lines=[],id){
  if(!row||typeof row.managed!=='boolean'||!valid(qty)||qty===0||!Array.isArray(lines))return false;
  const cap=total(row);if(cap===null)return false;
  let used=0,usedSize=0;
  for(const line of lines){if(line.id!==id)continue;const n=line.pieces*line.bundles;if(!valid(n)||n===0)return false;used+=n;if(line.size===size)usedSize+=n;}
  if(!valid(used)||used+qty>cap)return false;
  const q=quantity(row,size);return row.managed?q!==null&&usedSize+qty<=q:q===null||usedSize+qty<=q;
}
function validAdminSummary(row,id){
  const map=v=>Boolean(v&&typeof v==='object'&&!Array.isArray(v));
  if(!validSummary(row)||row.id!==id||typeof row.revision!=='string'||!Number.isFinite(Date.parse(row.revision))||!map(row.physical)||!map(row.reserved)||!Array.isArray(row.listed_sizes)||row.listed_sizes.some(s=>typeof s!=='string'||!s)||new Set(row.listed_sizes).size!==row.listed_sizes.length||!(row.total_physical===null||valid(row.total_physical))||!Number.isSafeInteger(row.total_reserved)||row.total_reserved<0)return false;
  if(Object.values(row.physical).some(q=>q!==null&&!valid(q))||Object.values(row.reserved).some(q=>!Number.isSafeInteger(q)||q<0))return false;
  const keys=new Set([...row.listed_sizes,...Object.keys(row.physical),...Object.keys(row.reserved)]);
  const own=(obj,k)=>Object.prototype.hasOwnProperty.call(obj,k);
  for(const k of keys){if(!own(row.physical,k)||!own(row.available,k))return false;const q=row.physical[k],r=own(row.reserved,k)?row.reserved[k]:0;if(row.available[k]!== (q===null?null:Math.max(0,q-r)))return false;}
  if(Object.keys(row.available).some(k=>!keys.has(k)))return false;
  if(Object.values(row.reserved).reduce((a,b)=>a+b,0)!==row.total_reserved)return false;
  if(row.managed&&Object.values(row.physical).reduce((a,b)=>a+(b??0),0)!==row.total_physical)return false;
  return row.total_available===(row.total_physical===null?null:Math.max(0,row.total_physical-row.total_reserved));
}
function canWriteInventory(custom,row,id){return custom===true||validAdminSummary(row,id);}
function hasUncounted(row,listed){return Boolean(row?.managed&&(listed||[]).some(size=>quantity(row,size)===null));}
function remaining(row,size,lines=[],id){const q=quantity(row,size);if(q===null)return null;return Math.max(0,q-lines.filter(x=>x.id===id&&x.size===size).reduce((a,x)=>a+x.pieces*x.bundles,0));}
const labels={en:{title:'Available stock',unknown:'Not counted',zero:'Out of stock',pieces:'pieces',unavailable:'Stock unavailable',partial:'Uncounted sizes excluded'},hi:{title:'उपलब्ध स्टॉक',unknown:'गिनती बाकी',zero:'स्टॉक खत्म',pieces:'पीस',unavailable:'स्टॉक उपलब्ध नहीं',partial:'बिना गिनती वाले साइज़ शामिल नहीं'},ur:{title:'دستیاب اسٹاک',unknown:'گنتی باقی',zero:'اسٹاک ختم',pieces:'پیس',unavailable:'اسٹاک دستیاب نہیں',partial:'بغیر گنتی والے سائز شامل نہیں'}};
function text(row,size,lang='hi'){const t=labels[lang]||labels.hi,q=size===null?total(row):quantity(row,size);return !row?t.unavailable:q===null?t.unknown:q===0?t.zero:q+' '+t.pieces;}
function totalText(row,listed,lang='hi'){const t=labels[lang]||labels.hi;if(!row)return t.unavailable;const q=listedTotal(row,listed);if(q===null)return t.unknown;if(q===0&&hasUncounted(row,listed))return '0 '+t.pieces;return q===0?t.zero:q+' '+t.pieces;}
const api={quantity,total,counts,inventorySizes,allocationCounts,listedTotal,canAdd,canWriteInventory,hasUncounted,remaining,labels,text,totalText,validSummary,validAdminSummary,readRows};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.KGNSizeStock=api;
})(typeof globalThis!=='undefined'?globalThis:this);
