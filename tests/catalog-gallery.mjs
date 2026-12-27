import assert from 'node:assert/strict';
import {buildGalleryResponse,galleryMenuActions} from '../supabase/functions/kgn-chat-checkout/catalog-gallery.mjs';
const row=(n)=>({id:`00000000-0000-0000-0000-${String(n).padStart(12,"0")}`,sku:"TEST-1",name_hi:"Test ₹999",unit:"piece",size_options:["16-18","20-24"],size_rates:{"16-18":135,"20-24":200},public_image_paths:[`products/cover-${n}.jpg`],image_paths:["products/private.jpg"]});
const img=p=>"https://test.supabase.co/storage/v1/object/public/public-catalogue/"+p;
const guest=buildGalleryResponse([1,2,3,4].map(row),false,img);
assert.equal(guest.fields.card_count,4);
assert.ok(!JSON.stringify(guest).includes("135")&&!JSON.stringify(guest).includes("₹999"));
assert.ok(guest.fields.registration_url.endsWith("?retailer=register"));
assert.ok(guest.fields.photo_4.endsWith("cover-4.jpg"));
const approved=buildGalleryResponse([row(1)],true,img);
assert.ok(approved.fields.cards[0].caption.includes("₹135.00")&&approved.fields.cards[0].caption.includes("₹200.00"));
assert.equal(approved.fields.registration_url,"");
assert.equal(approved.fields.registration_button,"");
assert.ok(!JSON.stringify(buildGalleryResponse([row(1)],"true",img)).includes("135"));
assert.equal(buildGalleryResponse([{...row(1),public_image_paths:["../private.jpg"]}],false,img).fields.card_count,0);
assert.equal(buildGalleryResponse([row(1)],false,()=> "https://bad.test/private.jpg").fields.card_count,0);
assert.equal(buildGalleryResponse([1,2,3,4,5].map(row),false,img).fields.next_cursor,"page:"+row(4).id);
assert.equal(buildGalleryResponse([],false,img).fields.photo_1,"");
assert.ok(buildGalleryResponse([{...row(1),size_rates:{"16-18":"135","20-24":NaN}}],true,img).fields.cards[0].caption.includes("टीम"));
assert.equal(approved.fields.button_label_1,"यह डिज़ाइन खरीदें");
assert.equal(new URL(approved.fields.button_url_1).searchParams.get("product"),row(1).id);
assert.doesNotMatch(approved.fields.button_body_1,/https?:\/\//);
assert.equal(approved.fields.button_url_2,"");
assert.equal(approved.fields.button_label_2,"");
assert.equal(approved.fields.button_body_2,"");
for(let i=1;i<=4;i++){
  assert.equal(guest.fields["button_label_"+i],"दुकान रजिस्टर करें");
  assert.equal(guest.fields["button_url_"+i],guest.fields.registration_url);
  assert.doesNotMatch(guest.fields["button_body_"+i],/https?:\/\/|₹/);
}
console.log("Gallery privacy, pagination, registration, rate, photo and URL button guards passed");

// The existing registration gate controls the two nested catalogue actions.
assert.equal(approved.fields.rate_pack_button,"थोक रेट और पैक");
assert.equal(approved.fields.order_button,"WhatsApp पर ऑर्डर");
assert.equal(guest.fields.rate_pack_button,"");
assert.equal(guest.fields.order_button,"");
for (const value of [false,"true",null,undefined]) assert.deepEqual(galleryMenuActions(value),{rate_pack_button:"",order_button:""});
console.log("Nested catalogue buttons: approval guards passed");
