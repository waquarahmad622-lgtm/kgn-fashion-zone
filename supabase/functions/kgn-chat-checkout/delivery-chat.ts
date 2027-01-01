// The existing authenticated Botbiz checkout owns this entry. Never infer the
// target order again on submission: bind it and the displayed address to a MAC.
const utf8 = new TextEncoder();
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const domain = 'kgn-wa-saved-delivery-v1\n';
const lifetime = 30 * 60 * 1000;
type Delivery = {phone:string; address:string; city:string; pin:string};
type Context = {order:string; owner:string; sender:string; expires:number; saved:Delivery};
const hex = (bytes:Uint8Array) => Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
function validDelivery(d:any): d is Delivery {
  return d && typeof d.address==='string' && d.address.trim().length>=10 && d.address.length<=450 &&
    typeof d.city==='string' && d.city.trim().length>=2 && d.city.length<=100 &&
    typeof d.phone==='string' && /^([+]91)?[6-9][0-9]{9}$/.test(d.phone) &&
    typeof d.pin==='string' && /^[1-9][0-9]{5}$/.test(d.pin);
}
export async function issueDeliveryChoice(key:CryptoKey, order:string, owner:string, sender:string, saved:unknown, now=Date.now()) {
  if (!uuid.test(order)||!uuid.test(owner)||!/^[6-9][0-9]{9}$/.test(sender)||!validDelivery(saved)) return null;
  const c:Context={order,owner,sender,expires:now+lifetime,saved:{phone:saved.phone,address:saved.address,city:saved.city,pin:saved.pin}};
  const payload=btoa(String.fromCharCode(...utf8.encode(JSON.stringify(c)))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
  return payload+'.'+hex(new Uint8Array(await crypto.subtle.sign('HMAC',key,utf8.encode(domain+payload))));
}
export async function readDeliveryChoice(key:CryptoKey, token:unknown, owner:string, sender:string, now=Date.now()):Promise<Context|null> {
  if (typeof token!=='string') return null;
  const parts=/^([A-Za-z0-9_-]{1,3600})\.([a-f0-9]{64})$/.exec(token);
  if (!parts) return null;
  if (!await crypto.subtle.verify('HMAC',key,Uint8Array.from(parts[2].match(/../g)!,p=>parseInt(p,16)),utf8.encode(domain+parts[1]))) return null;
  try {
    const c=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(parts[1].replaceAll('-','+').replaceAll('_','/')),v=>v.charCodeAt(0))));
    return uuid.test(c.order)&&c.owner===owner&&c.sender===sender&&Number.isSafeInteger(c.expires)&&c.expires>now&&c.expires<=now+lifetime&&validDelivery(c.saved)?c:null;
  } catch {return null;}
}
export function savedDeliveryMessage(order:number, name:string, saved:Delivery) {
  return 'ऑर्डर #'+order+' का पिछला सेव डिलीवरी पता:\n'+name+'\n'+saved.address+'\n'+saved.city+' · '+saved.pin+'\nमोबाइल: '+saved.phone+'\n\nपता सही हो तो «इसी पते पर भेजें», बदलाव के लिए «पता बदलें» दबाएँ।';
}
export async function saveChatDelivery(db:any,key:CryptoKey,owner:string,sender:string,body:any,parse:(v:unknown)=>any,now=Date.now()) {
  const c=await readDeliveryChoice(key,body.delivery_token,owner,sender,now);
  const retry={state:'delivery_retry',message:'पते की पुष्टि की अवधि खत्म हो गई। WhatsApp पर «डिलीवरी पता» फिर भेजें।'};
  if (!c) return retry;
  const {data:order,error}=await db.from('kgn_orders').select('id').eq('id',c.order).eq('retailer_user_id',owner).eq('phone',sender)
    .in('status',['confirmed','packed']).eq('payment_status','paid').maybeSingle();
  if(error||!order)return retry;
  const delivery=body.confirm_saved===true?c.saved:parse(body.details);
  if(!validDelivery(delivery)||('suffix' in delivery&&delivery.suffix))return {state:'delivery_retry',message:'सही जानकारी भेजें: मोबाइल | पूरा पता | शहर | 6 अंकों का पिन। «डिलीवरी पता» भेजकर फिर कोशिश करें।'};
  // The locked shared RPC rechecks approval/payment and preserves immutable
  // issued bills. Its existing issuance path feeds the canonical PDF scheduler.
  const result=await db.rpc('kgn_whatsapp_bill_form',{p_order:c.order,p_delivery:delivery});
  if(result.error)return {state:'delivery_retry',message:'पता अभी सेव नहीं हुआ। WhatsApp पर «डिलीवरी पता» भेजकर फिर कोशिश करें।'};
  const data=result.data;
  if(data?.state==='saved')return {state:'delivery_saved',message:'ऑर्डर #'+data.order+' का डिलीवरी पता सेव हो गया।'+(data.bill_issued?' तारीख, मुहर और हस्ताक्षर वाला बिल अपने आप इसी WhatsApp पर आएगा।':' बिल तैयार होने पर इसी WhatsApp पर आएगा।')};
  if(data?.state==='already_saved')return {state:'delivery_saved',message:'इस ऑर्डर का पता पहले ही सेव है। वही बिल दोबारा जारी नहीं किया गया।'};
  if(data?.state==='invalid_billing')return {state:'delivery_billing_required',message:'बिलिंग जानकारी की पुष्टि जरूरी है। «डिलीवरी पता» फिर भेजकर सुरक्षित बिलिंग विकल्प खोलें।'};
  return retry;
}
