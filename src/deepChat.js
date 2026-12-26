'use strict';
function escRe(s){return String(s).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');}
function analyze(messages,products=[]) {
  const incoming=(Array.isArray(messages)?messages:[]).filter(m=>!Number(m.from_me)).map(m=>String(m.text||m.transcription||''));
  const text=incoming.join('\n').toLowerCase();
  const catalog=(Array.isArray(products)?products:[]).flatMap(p=>[p.name,p.name_en,p.model,p.hs_code]).map(x=>String(x||'').trim()).filter(x=>x.length>=3);
  const domain=['lock','locks','door handle','handle','hinge','cabinet','knob','pull handle','glass clamp','shower hinge','mixer','faucet','valve','fabric','yarn','textile','garment','glove','bag','shoe','zipper','fastener','motor','pump','screw','bolt','lighting','lamp','chandelier','aluminum profile','window system'];
  const terms=[...new Set([...catalog,...domain])];
  const product=terms.some(t=>new RegExp('(^|[^\\p{L}\\p{N}])'+escRe(t.toLowerCase())+'([^\\p{L}\\p{N}]|$)','iu').test(text))
    || /\b(?:model|sku|item|style|series)\s*[:#-]?\s*[a-z0-9][a-z0-9._/-]{1,}\b/i.test(text);
  const productQuestion=product&&/\b(?:do you have|can you supply|could you send|which model|what model|tell me about|interested in|looking for|need|want|please quote|send me|more info|details of)\b|有没有|有.{0,8}款吗|具体型号|发.{0,8}(?:资料|目录|图片)|想了解|需要|要.{0,8}(?:产品|门锁|把手|铰链)|哪款|哪个型号/i.test(text);
  const positioning=/\b(?:premium|high[- ]?end|luxury|top[- ]tier|mid[- ]?range|mid[- ]?market|mass[- ]market|economy|budget[- ]friendly|entry[- ]level|standard quality)\b|高端|大众|中端|经济型|入门级|普通档|品质档/i.test(text);
  const quantity=/\b\d[\d,.]*\s*(?:pcs?|pieces?|sets?|units?|cartons?|ctns?|containers?|orders?|boxes?|pairs?|tons?|kg|mt|quantity|qty)\b|\b(?:quantity|qty|order|buy|need|require|take)\s*(?:is|of|:)?\s*\d[\d,.]*\b|(?:采购|订单|数量|需要|要)\s*\d[\d,.]*/i.test(text);
  const budget=/[$€£¥]\s*\d|\b(?:usd|eur|rmb)\s*\d|\d[\d,.]*\s*(?:usd|eur|rmb|dollars?)\b|\b(?:budget|target price|price range|unit price|cost per|per piece|per unit)\b.{0,30}\d[\d,.]*|\d[\d,.]*.{0,30}\b(?:budget|target price|price range|unit price)\b|(?:预算|目标价|单价|每件).{0,12}\d[\d,.]*|\d[\d,.]*.{0,12}(?:预算|目标价|单价|每件)/i.test(text);
  const delivery=/\b(?:delivery|lead time|ship(?:ping)? time|production time|ready in|within)\b.{0,35}\b\d+\s*(?:days?|weeks?|months?)\b|\b\d+\s*(?:days?|weeks?|months?)\b.{0,35}\b(?:delivery|lead|ready|production|ship)\b|交期|生产周期|几天|几周|几个月|什么时候发/i.test(text);
  const destination=/\b(?:ship(?:ping)? to|deliver(?:y)? to|destination|warehouse|freight forwarder|forwarder|port of|our warehouse)\b|\b(?:usa|united states|canada|mexico|brazil|chile|peru|colombia|uk|united kingdom|france|germany|spain|italy|uae|saudi arabia|oman|yemen|qatar|kuwait|egypt|morocco|nigeria|kenya|south africa|india|pakistan|bangladesh|indonesia|malaysia|singapore|thailand|vietnam|australia|new zealand)\b|目的地|目的港|货代|仓库|发到|送到/i.test(text);
  const count=[product,quantity,budget,delivery,destination].filter(Boolean).length;
  const started=positioning||quantity||budget||delivery||productQuestion;
  const complete=product&&count>=3;
  return {started,complete,count,items:{product,quantity,budget,delivery,destination},stage:complete?'深聊完成待报价':started?'深聊中 '+count+'/5':'初步接洽'};
}
module.exports={analyze};
