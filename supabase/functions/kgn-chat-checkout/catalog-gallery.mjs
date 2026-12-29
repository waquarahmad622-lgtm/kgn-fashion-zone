// Read-only catalogue gallery. Approval is supplied by the authenticated server, never request JSON.
// Botbiz keeps mapped contact fields until overwritten. Return every field even
// on failure, so an earlier approved response cannot leave rates or media behind.
export function emptyGalleryFields() {
  const fields={cards:[],card_count:0,missing_photo_count:0,next_cursor:"",registration_url:"",registration_button:"",rate_pack_button:"",order_button:""};
  for(let i=1;i<=4;i++){
    fields["photo_"+i]="";
    fields["caption_"+i]="";
    fields["product_"+i]="";
    fields["button_body_"+i]="";
    fields["button_label_"+i]="";
    fields["button_url_"+i]="";
    fields["purchase_url_"+i]="";
  }
  return fields;
}

export function galleryMenuActions(approved) {
  return approved===true
    ? {rate_pack_button:"थोक रेट और पैक",order_button:"WhatsApp पर ऑर्डर"}
    : {rate_pack_button:"",order_button:""};
}

const shortPurchaseKey = /^P([1-9][0-9]{3,8})$/;

export function readShortPurchaseCode(productKey) {
  const digits = typeof productKey === "string" ? shortPurchaseKey.exec(productKey)?.[1] : undefined;
  return digits === undefined ? undefined : Number(digits);
}

export function cataloguePurchaseUrl(productKey, shortCode) {
  if (!/^P[A-F0-9]{32}$/.test(productKey)) return "";
  const shortKey = "P" + shortCode;
  const url = new URL("https://wa.me/917388111630");
  url.searchParams.set("text", "KGNSHOP " + (readShortPurchaseCode(shortKey) ? shortKey : productKey));
  return url.href;
}

export function readCataloguePurchase(command) {
  if (typeof command !== "string" || command.length > 96) return null;
  return /^KGNSHOP[ \t]+(P(?:[A-F0-9]{32}|[1-9][0-9]{3,8}))$/i.exec(command.trim())?.[1].toUpperCase() ?? null;
}

export function buildGalleryResponse(rows, approved, imageUrlFor) {
  const max=4;
  const storeUrl="https://waquarahmad622-lgtm.github.io/kgn-fashion-zone/index.html";
  const registrationUrl=storeUrl+"?retailer=register";
  const registrationHint="थोक भाव देखने के लिए दुकान का रजिस्ट्रेशन करें। पहले से रजिस्टर हैं तो मंज़ूरी मिलने के बाद उसी WhatsApp नंबर से लौटें।";
  const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  const pathPattern=/^products\/[a-z0-9_-]+\.(?:jpg|jpeg|png)$/i;
  const cards=[];
  let missing=0;
  for(const row of rows.slice(0,max)){
    if(!row||typeof row.id!=="string"||!uuid.test(row.id)){missing++;continue;}
    const path=Array.isArray(row.public_image_paths)?row.public_image_paths.find(p=>typeof p==="string"&&pathPattern.test(p)):undefined;
    const imageUrl=path?imageUrlFor(path):"";
    if(typeof imageUrl!=="string"||!/^https:\/\/[a-z0-9.-]+\/storage\/v1\/object\/public\/public-catalogue\/products\/[a-z0-9_-]+\.(?:jpg|jpeg|png)$/i.test(imageUrl)){missing++;continue;}
    const productId="P"+row.id.replaceAll("-","").toUpperCase();
    let caption="डिज़ाइन\nथोक भाव के लिए रजिस्ट्रेशन करें।";
    if(approved===true){
      const name=String(row.name_hi||row.name_en||row.sku||"डिज़ाइन").trim().slice(0,100);
      const unit=({piece:"पीस",set:"सेट",dozen:"दर्जन"})[row.unit]||"यूनिट";
      const lines=[name];
      let rates=0;
      for(const size of Array.isArray(row.size_options)?[...new Set(row.size_options)]:[]){
        if(typeof size!=="string"||!/^[A-Z0-9-]{1,20}$/i.test(size))continue;
        const n=row.size_rates?.[size];
        if(typeof n!=="number"||!Number.isFinite(n)||n<=0||n>99999999||Math.abs(n*100-Math.round(n*100))>1e-6)continue;
        const line=size+" · ₹"+n.toFixed(2)+"/"+unit;
        if(lines.join("\n").length+line.length+1>760)break;
        lines.push(line);rates++;
      }
      if(!rates)lines.push("थोक भाव के लिए टीम से बात करें।");
      caption=lines.join("\n");
    }
    const label=approved===true?"यह डिज़ाइन खरीदें":"दुकान रजिस्टर करें";
    const url=approved===true?storeUrl+"?product="+row.id.toLowerCase():registrationUrl;
    // The native button layout uses body, label and URL separately. The image sender
    // still needs a full caption until the provider's button path is configured.
    cards.push({id:productId,image_url:imageUrl,caption:caption+"\n\n"+label+"\n"+url,
      button_body:caption,button_label:label,button_url:url,
      purchase_url:approved===true?cataloguePurchaseUrl(productId,row.wa_purchase_code):""});
  }
  const next=rows.length>max&&uuid.test(rows[max-1]?.id||"")?"page:"+rows[max-1].id:"";
  const fields={...emptyGalleryFields(),...galleryMenuActions(approved),cards,card_count:cards.length,missing_photo_count:missing,next_cursor:next,registration_url:approved===true?"":registrationUrl,registration_button:approved===true?"":"दुकान रजिस्टर करें"};
  for(let i=0;i<max;i++){
    const card=cards[i];
    fields["photo_"+(i+1)]=card?.image_url||"";
    fields["caption_"+(i+1)]=card?.caption||"";
    fields["product_"+(i+1)]=card?.id||"";
    fields["button_body_"+(i+1)]=card?.button_body||"";
    fields["button_label_"+(i+1)]=card?.button_label||"";
    fields["button_url_"+(i+1)]=card?.button_url||"";
    fields["purchase_url_"+(i+1)]=card?.purchase_url||"";
  }
  const message=approved===true?"मंज़ूर दुकानदारों के लिए थोक भाव। ऑर्डर करते समय वर्तमान भाव और स्टॉक दोबारा जाँचे जाएंगे।":registrationHint;
  return {state:approved===true?"gallery_approved":"gallery_registration",message:(cards.length?message:"इस पेज पर अभी भाव-मुक्त फोटो उपलब्ध नहीं हैं। "+message)+(missing?" कुछ फोटो उपलब्ध नहीं हैं।":""),fields};
}
