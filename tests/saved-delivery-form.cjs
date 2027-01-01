// Actual customer page script in a local DOM. No hosted requests or messages.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {JSDOM}=require('jsdom');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const saved={phone:'9000000001',address:'Fixture shipping street 12',city:'Fixture City',pin:'272175'};
const token='aaaaaaaa-aaaa-4aaa-8aaa-000000000001.1900000000000.'+'a'.repeat(64);
async function fixture({suggestion=saved,billing=false,failure=false,deferred=false}={}){
  const dom=new JSDOM(read('whatsapp-delivery.html'),{url:'https://waquarahmad622-lgtm.github.io/kgn-fashion-zone/whatsapp-delivery.html#'+token,runScripts:'outside-only'});
  const w=dom.window,calls=[];let finish;
  w.fetch=async(url,options)=>{
    const body=JSON.parse(options.body);calls.push(body);
    if(body.check)return {status:200,json:async()=>({message:'Fixture ready',delivery_required:true,billing_required:billing,saved_delivery:suggestion})};
    if(deferred)await new Promise(resolve=>{finish=resolve;});
    return {status:failure?400:200,ok:!failure,json:async()=>({message:failure?'Fixture validation error':'Fixture saved'})};
  };
  w.eval(read('whatsapp-delivery.js'));await tick();
  const node=id=>w.document.getElementById(id),form=node('deliveryForm');
  return {w,dom,calls,node,form,finish:()=>finish?.(),submit:async()=>{form.dispatchEvent(new w.Event('submit',{cancelable:true}));await tick();},close:()=>w.close()};
}
(async()=>{
  let count=0;
  async function check(name,fn){await fn();count++;console.log('PASS '+name);}
  await check('shows saved address with a one-click confirmation and does not submit on load',async()=>{
    const f=await fixture();try{
      assert.equal(f.node('savedDelivery').hidden,false);assert.match(f.node('savedDeliveryAddress').textContent,/Fixture shipping street 12/);
      assert.equal(f.node('deliveryFields').hidden,true);assert.equal(f.node('deliveryFields').disabled,false);
      assert.equal(f.form.querySelector('button[type=submit]').textContent,'इसी पते पर भेजें');assert.equal(f.form.checkValidity(),true);
      assert.equal(f.calls.length,1);await f.submit();
      assert.deepEqual(f.calls[1],{token,address:{mobile:saved.phone,address:saved.address,city:saved.city,pin:saved.pin},billing:null});
      assert.equal(f.form.hidden,true);
    }finally{f.close();}
  });
  await check('change address opens prefilled editable fields and posts edited values',async()=>{
    const f=await fixture();try{
      f.node('editDelivery').click();assert.equal(f.node('savedDelivery').hidden,true);assert.equal(f.node('deliveryFields').hidden,false);
      assert.equal(f.form.elements.address.value,saved.address);f.form.elements.address.value='Edited shipping street 24';
      await f.submit();assert.equal(f.calls[1].address.address,'Edited shipping street 24');assert.equal(f.calls[1].billing,null);
    }finally{f.close();}
  });
  await check('first order without a suggestion keeps normal address entry',async()=>{
    const f=await fixture({suggestion:null});try{assert.equal(f.node('savedDelivery').hidden,true);assert.equal(f.node('deliveryFields').hidden,false);assert.equal(f.form.elements.address.value,'');}finally{f.close();}
  });
  await check('saved text is displayed as text, never interpreted as HTML',async()=>{
    const f=await fixture({suggestion:{...saved,address:'<img src=x onerror=alert(1)> shipping street'}});try{assert.equal(f.node('savedDeliveryAddress').querySelector('img'),null);assert.match(f.node('savedDeliveryAddress').textContent,/<img/);}finally{f.close();}
  });
  await check('malformed suggestion falls back to normal entry',async()=>{
    const f=await fixture({suggestion:{...saved,pin:'000000'}});try{assert.equal(f.node('savedDelivery').hidden,true);assert.equal(f.form.elements.address.value,'');}finally{f.close();}
  });
  await check('billing still requires customer information when profile is missing',async()=>{
    const f=await fixture({billing:true});try{assert.equal(f.node('billingFields').disabled,false);assert.equal(f.form.checkValidity(),false);assert.equal(f.form.querySelector('button[type=submit]').textContent,'पता और बिलिंग जानकारी सेव करें');}finally{f.close();}
  });
  await check('duplicate clicks are blocked and validation failure preserves address',async()=>{
    const f=await fixture({failure:true,deferred:true});try{
      await f.submit();await f.submit();assert.equal(f.calls.length,2);f.finish();await tick();
      assert.equal(f.form.hidden,false);assert.equal(f.form.elements.address.value,saved.address);assert.equal(f.form.querySelector('button[type=submit]').disabled,false);
    }finally{f.close();}
  });
  console.log(`${count} saved-delivery page scenarios passed`);
})().catch(e=>{console.error(e);process.exitCode=1;});
