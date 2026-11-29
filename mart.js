'use strict';
const martMoney=n=>Math.round((n+Number.EPSILON)*100)/100;
const martCode=()=> 'M'+crypto.randomUUID().replaceAll('-','').slice(0,12).toUpperCase();
const martItems=()=>get('Mart item').sort((a,b)=>a.name.localeCompare(b.name));
const martNetSale=r=>r.sale-(r.refund||0);
function martDelta(r,l){return r.type==='Mart count'?l.after-l.before:r.movement==='sale'?-l.qty:l.qty}
function martStock(all,day){
  const stock=new Map();
  for(const r of all){
    if(!['Mart','Mart count'].includes(r.type)||!r.lines||r.date>day)continue;
    for(const l of r.lines)stock.set(l.item,(stock.get(l.item)||0)+martDelta(r,l));
  }
  return stock;
}
function validateMart(all){
  const products=all.filter(r=>r.type==='Mart item'),codes=new Set(),ids=new Set(products.map(p=>p.id)),onHand=new Map();
  for(const p of products){
    if(!/^[!-~]{1,64}$/.test(p.code)||codes.has(p.code))throw Error('Use a unique printable barcode of 1–64 characters.');
    if(p.reorder!==undefined&&(!Number.isSafeInteger(p.reorder)||p.reorder<0))throw Error('Invalid reorder level.');
    codes.add(p.code);
  }
  const sales=new Map(all.filter(r=>r.type==='Mart'&&r.movement==='sale').map(r=>[r.id,r]));
  const returned=new Map();
  for(const refund of all.filter(r=>r.type==='Mart'&&r.movement==='refund')){
    const original=sales.get(refund.saleId);
    if(!original||refund.date<original.date)throw Error('Keep the original sale and date each refund on or after the sale.');
    if(!returned.has(original.id))returned.set(original.id,new Map());
    const quantities=returned.get(original.id);
    for(const l of refund.lines){
      const source=original.lines.find(x=>x.item===l.item);
      const qty=(quantities.get(l.item)||0)+l.qty;
      if(!source||l.price!==source.price||qty>source.qty)throw Error('Refunds must match the original price and quantity still available to return.');
      quantities.set(l.item,qty);
    }
  }
  const moves=all.filter(r=>r.type==='Mart count'||r.type==='Mart'&&r.lines!==undefined).sort((a,b)=>a.date.localeCompare(b.date)||Number(martDelta(a,a.lines?.[0]||{})<0)-Number(martDelta(b,b.lines?.[0]||{})<0));
  for(const r of moves){
    if(r.type==='Mart count'){
      const l=r.lines?.[0];
      if(!l||r.lines.length!==1||!ids.has(l.item)||![l.before,l.after].every(v=>Number.isSafeInteger(v)&&v>=0)||l.before===l.after||!['Shelf count','Damage','Expiry','Loss'].includes(r.reason)||r.reason!=='Shelf count'&&l.after>l.before)throw Error('Check the stock adjustment and its reason.');
      const qty=(onHand.get(l.item)||0)+martDelta(r,l);
      if(qty<0)throw Error('This adjustment would leave negative stock.');
      onHand.set(l.item,qty);continue;
    }
    if(r.tendered!==undefined&&(!Number.isFinite(r.tendered)||r.tendered<r.sale))throw Error('Cash received must cover the sale.');
    if(!['sale','receipt','opening','refund'].includes(r.movement)||!Array.isArray(r.lines)||!r.lines.length)throw Error('Invalid mart stock transaction.');
    let total=0;
    for(const l of r.lines){
      if(!ids.has(l.item)||!Number.isSafeInteger(l.qty)||l.qty<=0||!Number.isFinite(l.price)||l.price<0)throw Error('Check the item, quantity and price.');
      total+=martMoney(l.qty*l.price);
      const qty=(onHand.get(l.item)||0)+martDelta(r,l);
      if(qty<0)throw Error('Insufficient stock for '+l.name+' on '+r.date+'.');
      onHand.set(l.item,qty);
    }
    if(martMoney(total)!==r[r.movement==='refund'?'refund':r.movement==='sale'?'sale':r.movement==='receipt'?'buy':'opening'])throw Error('The mart total does not match its items.');
  }
}
function martMove(movement,name,lines,paid=0){
  const total=martMoney(sum(lines,l=>martMoney(l.price*l.qty)));
  return {id:crypto.randomUUID(),type:'Mart',date:date(),name,movement,lines,sale:movement==='sale'?total:0,buy:movement==='receipt'?total:0,opening:movement==='opening'?total:0,paid,cash:0};
}
let martPane='inventory';
function martHistory(){
  const types=isMartStaff()?[['sale','Sale']]:[['sale','Sale'],['refund','Customer refund'],['receipt','Stock received'],['opening','Opening inventory'],['count','Stock adjustment'],['ledger','Ledger entry']];
  const filters='<div class="actions mart-tools"><label>From<input type="date" data-history="from"></label><label>Through<input type="date" data-history="to"></label><label>Activity<select data-history="type"><option value="">All activities</option>'+types.map(([k,v])=>'<option value="'+k+'">'+v+'</option>').join('')+'</select></label><label>Search history<input type="search" data-history="query" placeholder="Product, receipt or name"></label></div>';
  return panel(isMartStaff()?'Sales history':'Mart history',filters+'<div id="martHistoryResults"></div>');
}
function drawMartHistory(){
  const output=$('martHistoryResults');if(!output)return;
  const field=key=>document.querySelector('[data-history="'+key+'"]').value;
  const from=field('from'),to=field('to'),type=field('type'),q=field('query').trim().toLowerCase();
  if(from&&to&&from>to){output.textContent='Choose an end date on or after the start date.';return}
  const labels={sale:'Sale',refund:'Customer refund',receipt:'Stock received',opening:'Opening inventory',count:'Stock adjustment',ledger:'Ledger entry'};
  const results=[];
  const entries=rows.filter(r=>r.type==='Mart'||r.type==='Mart count').reverse().sort((a,b)=>b.date.localeCompare(a.date));
  for(const r of entries){
    const kind=r.type==='Mart count'?'count':r.movement||'ledger';
    if((isMartStaff()&&kind!=='sale')||(type&&type!==kind)||(from&&r.date<from)||(to&&r.date>to))continue;
    const ref=kind==='sale'?receiptNumber(r):kind==='refund'?receiptNumber(get('Mart').find(s=>s.id===r.saleId)):'',who=r.cashier||r.actor||(kind==='receipt'||kind==='ledger'?r.name:'');
    const items=(r.lines||[]).map(l=>l.name+' × '+fmt(kind==='count'?l.after-l.before:l.qty));
    if(q&&![r.date,labels[kind],ref,who,r.reason,...items].join(' ').toLowerCase().includes(q))continue;
    const amount=kind==='count'?'—':kind==='ledger'?'Sale '+fmt(r.sale)+' / purchase '+fmt(r.buy)+' / paid '+fmt(r.paid):fmt(r.movement==='refund'?-r.refund:r.sale||r.buy||r.opening||0);
    results.push([E(r.date),E(labels[kind])+(r.reason?' · '+E(r.reason):''),E(who||'—'),items.length?items.map(E).join('<br>'):'—',amount,r.lines&&kind!=='count'?'<button data-receipt="'+E(r.id)+'">'+E(ref||'View details')+'</button>':kind==='count'?'<button data-receipt="'+E(r.id)+'">View adjustment</button>':edit(r)]);
  }
  output.innerHTML=table(['Business date','Activity','Cashier / supplier / staff','Products × units','Amount · PKR','Receipt / details'],results,'No entries match these dates and filters.');
}
document.addEventListener('input',e=>{if(e.target.dataset.history==='query')drawMartHistory()});
document.addEventListener('change',e=>{if(e.target.dataset.history&&e.target.dataset.history!=='query')drawMartHistory()});
function openMartTab(name){if(martPane===name)return;martPane=name;render()}
function martTabs(){
  const buttons=[['sale','New sale'],['inventory',isMartStaff()?'Receipts':'Inventory & receipts'],['history',isMartStaff()?'Sales history':'Mart history']];
  return '<div class="actions" aria-label="Mart sections">'+buttons.map(([key,label])=>'<button class="btn '+(martPane===key?'primary':'')+'" data-mart-tab="'+key+'" aria-pressed="'+(martPane===key)+'">'+label+'</button>').join(' ')+'</div>';
}
function receiptNumber(r){
  if(r.receiptNo)return 'M-'+String(r.receiptNo).padStart(5,'0');
  const ids=get('Mart').filter(x=>x.movement==='sale'&&!x.receiptNo&&x.id!==r.id).map(x=>x.id.replaceAll('-',''));
  const key=r.id.replaceAll('-','');let len=8;
  while(len<key.length&&ids.some(id=>id.startsWith(key.slice(0,len))))len++;
  return 'L-'+key.slice(0,len).toUpperCase();
}
function martReceipts(){
  return panel('Sales receipts · '+E(date()),table(['Receipt','Cashier','Total PKR',''],get('Mart').filter(r=>r.movement==='sale'&&r.date===date()).reverse().map(r=>[E(receiptNumber(r)),E(r.cashier||''),fmt(r.sale),'<button data-receipt="'+E(r.id)+'">View receipt</button>']),'No sales recorded for this date.'));
}
function martView(d,p){
  const products=martItems(),stock=martStock(rows,date()),entries=get('Mart').filter(r=>r.date===date());
  const lastSupply=new Map(),lastSale=new Map();
  for(const r of get('Mart')){
    if(!r.lines||r.date>date()||!['receipt','sale'].includes(r.movement))continue;
    const latest=r.movement==='receipt'?lastSupply:lastSale;
    for(const l of r.lines)if(!latest.has(l.item)||latest.get(l.item)<r.date)latest.set(l.item,r.date);
  }
  return '<div class="cards">'+card('Sales · PKR',fmt(d.mart))+card('Units on hand',fmt(sum(products,r=>stock.get(r.id)||0)))+card('Products',fmt(products.length))+card('Mart cash · PKR',fmt(p.martcash))+'</div>'+
    panel('Inventory as of '+E(date()),'<div class="actions mart-tools"><button class="btn" data-mart="product">Add product</button><button class="btn" data-mart="receipt">Receive stock</button><label>Find product<input id="martSearch" type="search" placeholder="Name or barcode"></label></div>'+table(['Product','Barcode / QR value','On hand','Unit cost · PKR','Sale price · PKR','Stock status','Last supply','Last sale',''],products.map(r=>[E(r.name),E(r.code),fmt(stock.get(r.id)||0),fmt(r.cost),fmt(r.price),(stock.get(r.id)||0)===0?'Out of stock':(stock.get(r.id)||0)<=r.reorder?'Low · reorder':'In stock',E(lastSupply.get(r.id)||'—'),E(lastSale.get(r.id)||'—'),'<button data-count="'+E(r.id)+'">Adjust stock</button> <button data-product="'+E(r.id)+'">Edit</button> <button data-label="'+E(r.id)+'">Print labels</button>']),'Add a product to begin.'))+
    panel('Transactions · '+E(date()),table(['Description','Items','Sales · PKR','Purchases · PKR','Paid · PKR',''],entries.map(r=>[E(r.name)+(r.movement==='sale'?' · '+E(receiptNumber(r)):''),r.lines?fmt(sum(r.lines,l=>l.qty)):'—',fmt(martNetSale(r)),fmt(r.buy),fmt(r.paid),r.lines?'<button data-receipt="'+E(r.id)+'">View details</button>':edit(r)]),'No transactions on this date.')+'<button class="btn" data-mart="legacy">Add ledger adjustment</button>')+
    panel('Stock adjustments · '+E(date()),table(['Product','Reason','Before','After','Change','Recorded by'],get('Mart count').filter(r=>r.date===date()).map(r=>{const l=r.lines[0];return [E(l.name),E(r.reason),fmt(l.before),fmt(l.after),fmt(martDelta(r,l)),E(r.actor)]}),'No stock adjustments on this date.'))+
    panel('Supplier balances',table(['Supplier','Remaining PKR'],groups(get('Mart').filter(r=>r.date<=date()&&(r.buy||r.paid)),r=>r.buy-r.paid),'No balances recorded.'));
}
function martProduct(p){
  const code=p?.code||martCode();
  const num=(label,key,value)=>input(label,key,'number','min="0" step=".01" value="'+value+'"');
  const html=input('Product name','name','text','maxlength="120" value="'+E(p?.name||'')+'"')+
    input('Barcode / QR value','code','text','maxlength="64" value="'+E(code)+'"')+'<button type="button" class="btn" data-generate>Generate new code</button>'+
    input('Low-stock level (units)','reorder','number','min="0" step="1" value="'+(p?.reorder??0)+'"')+num('Unit cost (PKR)','cost',p?.cost||0)+num('Sale price (PKR)','price',p?.price||0)+(p?'':input('Opening quantity','qty','number','min="0" step="1" value="0"'));
  const f=dialog(p?'Edit mart product':'Add mart product',html,'Save product',async b=>{
    const item={id:p?.id||crypto.randomUUID(),type:'Mart item',name:b.name.trim(),code:b.code.trim(),cost:+b.cost,price:+b.price,reorder:+b.reorder};
    const next=[...rows.filter(r=>r.id!==item.id),item];
    if(+b.qty>0)next.push(martMove('opening','Opening inventory',[{item:item.id,name:item.name,qty:+b.qty,price:item.cost}]));
    await save(next);
  });
  f.querySelector('[data-generate]').onclick=()=>f.querySelector('[name=code]').value=martCode();
}
function martCount(p){
  const day=date(),before=martStock(rows,day).get(p.id)||0,revision=version;
  const html='<p class="wide">Recorded on hand: '+fmt(before)+' units · '+E(day)+'</p>'+choices('Reason','reason',['Shelf count','Damage','Expiry','Loss'].map(s=>[s,s]))+input('Physical units remaining','after','number','min="0" step="1" value="'+before+'"');
  dialog('Adjust stock · '+E(p.name),html,'Save adjustment',async b=>{
    if(version!==revision||day!==date())throw Error('Reopen this adjustment to review current stock.');
    const after=Number(b.after);
    if(after===before)throw Error('The quantities match. No adjustment is needed.');
    await save([...rows,{type:'Mart count',id:crypto.randomUUID(),date:day,reason:b.reason,actor:staffUser.name,lines:[{item:p.id,name:p.name,before,after}]}]);
  });
}
function martLabels(p){
  const d=document.createElement('dialog');
  d.innerHTML='<h2>Product labels</h2><div data-sticker style="text-align:center;padding:10px"><strong>'+E(p.name)+'</strong><div><svg data-bars style="max-width:100%;height:54px"></svg></div><span data-qr></span><div>'+E(p.code)+' · PKR '+fmt(p.price)+'</div></div><label>Copies<input type="number" value="1" min="1" max="100" step="1"></label><div class="actions"><button class="btn" data-dismiss>Close</button><button class="btn primary" data-print>Print labels</button></div>';
  document.body.append(d);d.onclose=()=>d.remove();d.showModal();
  JsBarcode(d.querySelector('[data-bars]'),p.code,{format:'CODE128',displayValue:false,height:40,margin:10});
  const qr=qrcode(0,'M');qr.addData(p.code);qr.make();d.querySelector('[data-qr]').innerHTML=qr.createSvgTag(3,12);
  d.querySelector('[data-dismiss]').onclick=()=>d.close();
  d.querySelector('[data-print]').onclick=()=>{
    const input=d.querySelector('input');if(!input.reportValidity()||!input.value)return;
    document.getElementById('martLabelFrame')?.remove();const frame=document.createElement('iframe');frame.id='martLabelFrame';frame.style.cssText='position:fixed;left:-200vw;width:800px';d.append(frame);
    const doc=frame.contentDocument;doc.title=p.name+' · Product labels';const style=doc.createElement('style');style.textContent='body{font:12px Arial;display:flex;align-content:start;flex-wrap:wrap;gap:4mm}body>div{width:58mm;break-inside:avoid;border:1px dashed #aaa;overflow-wrap:anywhere}';doc.head.append(style);
    for(let i=0;i<+input.value;i++)doc.body.append(doc.importNode(d.querySelector('[data-sticker]'),true));frame.contentWindow.print();
  };
}

function martCheckout(receiving=false,mount){
  const products=martItems();if(!products.length){if(mount)mount.insertAdjacentHTML('beforeend',isMartStaff()?'<p>Ask a manager to add products to inventory.</p>':'<button class="btn" data-mart="product">Add first product</button>');else martProduct();return}
  const cart=new Map(),stock=martStock(rows,date()),options=products.map(p=>'<option value="'+E(p.id)+'">'+E(p.name)+' · '+E(p.code)+'</option>').join('');
  const picker=receiving?'<label>Scan barcode or QR<input name="scan" autocomplete="off" placeholder="Scan, or type code and press Enter"></label><label>Choose product<select name="item">'+options+'</select></label><div class="actions"><button type="button" class="btn" data-add-line>Add product</button></div>':'<label>Find an item<input type="search" name="scan" autocomplete="off" placeholder="Product name, barcode or QR value"></label><div data-matches class="actions"></div>';
  const html='<div class="wide">'+picker+'<div class="actions"><button type="button" class="btn" data-camera>Scan with camera</button></div><video hidden playsinline muted style="max-width:100%"></video><p data-scan-status role="status"></p><div data-cart></div><h3 data-total></h3></div>'+
    (receiving?input('Supplier','supplier')+input('Amount paid (PKR)','paid','number','min="0" step=".01" value="0"'):'<label>Cash received (PKR)<input name="tendered" type="number" min="0" step=".01" placeholder="Exact amount"></label><p data-change aria-live="polite"></p>');
  async function complete(b){
    if(!cart.size)throw Error('Add at least one product.');
    const lines=Array.from(cart,([item,line])=>({item,...line}));
    const transaction=martMove(receiving?'receipt':'sale',receiving?b.supplier.trim():'Cash sale',lines,receiving?+b.paid:0);
    if(receiving&&transaction.paid>transaction.buy)throw Error('Payment exceeds this purchase.');
    if(!receiving){
      transaction.tendered=b.tendered===''?transaction.sale:Number(b.tendered);
      transaction.cashier=staffUser.name;
      if(transaction.tendered<transaction.sale)throw Error('Cash received is below the sale total.');
    }
    if(!receiving){
      const receipt=await api('/mart-sale',{revision:version,date:transaction.date,lines,tendered:transaction.tendered});
      await refresh();martDetails(receipt);return;
    }
    const next=rows.map(p=>receiving&&p.type==='Mart item'&&cart.has(p.id)?{...p,cost:cart.get(p.id).price}:p);
    await save([...next,transaction]);
  }
  const d=mount||dialog('Receive mart stock',html,'Save stock receipt',complete);
  if(mount){
    d.insertAdjacentHTML('beforeend','<form><div class="grid">'+html+'</div><p class="err" role="alert"></p><button class="btn primary">Complete cash sale</button></form>');
    d.querySelector('form').onsubmit=async e=>{
      e.preventDefault();const f=e.currentTarget,btn=f.querySelector('.primary');btn.disabled=true;
      try{await complete(Object.fromEntries(new FormData(f)))}catch(err){f.querySelector('.err').textContent=err.message}finally{btn.disabled=false}
    };
  }
  const scan=d.querySelector('[name=scan]'),status=d.querySelector('[data-scan-status]');
  function total(){
    const amount=martMoney(sum([...cart.values()],l=>martMoney(l.qty*l.price)));
    d.querySelector('[data-total]').textContent='Total · PKR '+fmt(amount);
    if(!receiving){
      const v=d.querySelector('[name=tendered]').value,diff=martMoney((v===''?amount:Number(v))-amount);
      d.querySelector('[data-change]').textContent=(diff<0?'Still due':'Change due')+' · PKR '+fmt(Math.abs(diff));
    }
  }
  if(!receiving)d.querySelector('[name=tendered]').oninput=total;
  function draw(){
    d.querySelector('[data-cart]').innerHTML=table(['Product','Qty',receiving?'Unit cost':'Sale price',''],[...cart].map(([id,l])=>[E(l.name),'<input aria-label="Quantity" style="width:5em" data-qty="'+E(id)+'" required type="number" min="1" step="1" value="'+l.qty+'">',receiving?'<input aria-label="Unit cost" style="width:7em" data-price="'+E(id)+'" required type="number" min="0" step=".01" value="'+l.price+'">':fmt(l.price),'<button type="button" data-drop="'+E(id)+'">Remove</button>']),'Scan or choose a product.');total();
  }
  function add(p){
    if(!p){status.textContent='Unknown code. Add the product to inventory first.';return}
    const line=cart.get(p.id)||{name:p.name,qty:0,price:receiving?p.cost:p.price};
    if(!receiving&&line.qty+1>(stock.get(p.id)||0)){status.textContent='Insufficient stock for '+p.name+'.';return}
    line.qty++;cart.set(p.id,line);status.textContent=p.name+' added.';draw();scan.value='';if(matches)matches.replaceChildren();scan.focus();
  }
  const matches=d.querySelector('[data-matches]');
  function hits(){
    const q=scan.value.trim().toLowerCase();
    return q?products.filter(p=>p.code.toLowerCase().includes(q)||p.name.toLowerCase().includes(q)):[];
  }
  if(matches){
    scan.oninput=()=>{const found=hits();matches.innerHTML=found.slice(0,20).map(p=>'<button type="button" class="btn" data-match="'+E(p.id)+'">'+E(p.name)+' · '+E(p.code)+' · PKR '+fmt(p.price)+'</button>').join(' ');status.textContent=scan.value.trim()&&!found.length?'No matching products.':''};
    matches.onclick=e=>{if(e.target.dataset.match)add(products.find(p=>p.id===e.target.dataset.match))};
  }
  scan.onkeydown=e=>{
    if(e.key!=='Enter')return;e.preventDefault();
    const exact=products.find(p=>p.code===scan.value.trim()),found=hits();
    if(!exact&&!receiving&&found.length>1){status.textContent='Choose a matching product.';return}
    add(exact||(!receiving&&found.length===1?found[0]:null));scan.select();
  };
  if(receiving)d.querySelector('[data-add-line]').onclick=()=>add(products.find(p=>p.id===d.querySelector('[name=item]').value));
  d.querySelector('[data-cart]').oninput=e=>{const id=e.target.dataset.qty||e.target.dataset.price;if(id){cart.get(id)[e.target.dataset.qty?'qty':'price']=Number(e.target.value);total()}};
  d.querySelector('[data-cart]').onclick=e=>{if(e.target.dataset.drop){cart.delete(e.target.dataset.drop);draw()}};
  let stream,timer,attempt=0;const video=d.querySelector('video'),camera=d.querySelector('[data-camera]');
  function stop(){attempt++;clearTimeout(timer);stream?.getTracks().forEach(t=>t.stop());stream=null;video.srcObject=null;video.hidden=true;camera.textContent='Scan with camera'}
  d.addEventListener('close',stop);
  if(mount){const observer=new MutationObserver(()=>{if(!d.isConnected){stop();observer.disconnect()}});observer.observe($('view'),{childList:true})}
  camera.onclick=async()=>{
    if(stream){stop();return}
    if(!window.BarcodeDetector||!navigator.mediaDevices?.getUserMedia){status.textContent='Use a USB/Bluetooth scanner, enter the code, or choose the product on this browser.';return}
    const n=++attempt;camera.disabled=true;
    try{
      const detector=new BarcodeDetector();const media=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'}}});
      if(n!==attempt||!d.isConnected){media.getTracks().forEach(t=>t.stop());return}
      stream=media;video.srcObject=stream;video.hidden=false;await video.play();camera.textContent='Stop camera';
      async function detect(){if(n!==attempt||!d.isConnected)return;try{const hits=await detector.detect(video);if(n!==attempt)return;if(hits.length){stop();add(products.find(p=>p.code===hits[0].rawValue));return}timer=setTimeout(detect,200)}catch{stop();status.textContent='Camera scan unavailable. Enter the product code.'}}
      detect();
    }catch{stop();status.textContent='Camera unavailable. Use the scanner field or choose a product.'}finally{camera.disabled=false}
  };
  draw();scan.focus();
}
function martTransactionForm(r,refund=false){
  if(isMartStaff()||isSales())return;
  const count=r.type==='Mart count',sale=r.movement==='sale',receipt=r.movement==='receipt';
  const base=refund?r:get('Mart').find(s=>s.id===r.saleId);
  const constrained=refund||r.movement==='refund';
  const original=constrained?base.lines:r.lines;
  const prior=constrained?get('Mart').filter(t=>t.saleId===base.id&&(refund||t.id!==r.id)):[];
  const allowance=l=>l.qty-sum(prior,t=>sum(t.lines,x=>x.item===l.item?x.qty:0));
  const number=(label,name,value,extra='')=>input(label,name,'number','min="0" step="any" value="'+value+'" '+extra);
  const dateValue=refund?date():r.date;
  let fields=input(refund?'Refund date':'Business date','date','date','value="'+E(dateValue)+'"'+(constrained?' min="'+E(base.date)+'"':''));
  if(count){
    const l=r.lines[0];
    fields+=number('Counted units (previously '+fmt(l.before)+')','after',l.after)+choices('Reason','reason',['Shelf count','Damage','Expiry','Loss'].map(v=>[v,v]));
  }else{
    if(receipt&&!refund)fields+=input('Supplier','supplier','text','value="'+E(r.name)+'"')+number('Amount paid (PKR)','paid',r.paid);
    if(sale&&!refund)fields+=number('Cash received (PKR)','tendered',r.tendered??r.sale);
    for(const [i,l] of original.entries()){
      const qty=refund?0:constrained?(r.lines.find(x=>x.item===l.item)?.qty||0):l.qty;
      fields+='<fieldset><legend>'+E(l.name)+'</legend>'+number(constrained?'Return units (up to '+allowance(l)+')':'Units (0 to remove)','qty'+i,qty,constrained?'max="'+allowance(l)+'"':'')+(constrained?'<p>Unit refund · PKR '+fmt(l.price)+'</p>':number('Unit price (PKR)','price'+i,l.price))+'</fieldset>';
    }
  }
  const d=dialog(refund?'Refund sale '+E(receiptNumber(r)):'Edit transaction',fields,refund?'Record refund':'Save changes',async b=>{
    if(!rows.includes(r))throw Error('Reopen the transaction to load its latest details.');
    let next={...r,date:b.date};
    if(count){next.lines=[{...r.lines[0],after:+b.after}];next.reason=b.reason}
    else{
      const lines=original.map((l,i)=>({...l,qty:+b['qty'+i],price:constrained?l.price:+b['price'+i]})).filter(l=>l.qty>0);
      if(!lines.length)throw Error('Enter a quantity for at least one product.');
      const total=martMoney(sum(lines,l=>martMoney(l.qty*l.price)));
      if(refund)next={type:'Mart',id:crypto.randomUUID(),date:b.date,name:'Customer refund',movement:'refund',saleId:r.id,cashier:staffUser.name,sale:0,buy:0,paid:0,opening:0,cash:0};
      next.lines=lines;
      if(constrained)next.refund=total;
      else if(sale){next.sale=total;next.tendered=+b.tendered}
      else if(receipt){next.name=b.supplier.trim();next.buy=total;next.paid=+b.paid;if(next.paid>total)throw Error('Payment exceeds this purchase.')}
      else next.opening=total;
    }
    await save(refund?[...rows,next]:rows.map(x=>x.id===r.id?next:x));
  });
  if(count)d.querySelector('[name=reason]').value=r.reason;
}
function martDetails(r){
  r=rows.find(row=>row.id===r.id)||r;
  const d=document.createElement('dialog');d.innerHTML='<h2>'+E(r.name)+'</h2><p>'+E(r.date)+'</p>'+(r.movement==='refund'?'<p>Original receipt '+E(receiptNumber(get('Mart').find(x=>x.id===r.saleId)))+'</p>':'')+(r.type==='Mart count'?table(['Product','Before','After','Reason'],r.lines.map(l=>[E(l.name),fmt(l.before),fmt(l.after),E(r.reason)])):table(['Product','Qty','Unit PKR','Total PKR'],r.lines.map(l=>[E(l.name),fmt(l.qty),fmt(l.price),fmt(martMoney(l.qty*l.price))]))+'<p>Total · PKR '+fmt(r.refund||r.sale||r.buy||r.opening)+'</p>')+'<button class="btn">Close</button>';
  document.body.append(d);d.onclose=()=>d.remove();d.querySelector('button').onclick=()=>d.close();
  if(r.movement==='sale'){
    const title=d.querySelector('h2');title.textContent=$('stationBrand').textContent+' · Sales receipt';
    title.insertAdjacentHTML('afterend','<p>Receipt '+E(receiptNumber(r))+'<br>'+E(r.cashier||'')+'</p>');
    if(r.tendered!==undefined)d.querySelector('button').insertAdjacentHTML('beforebegin','<p>Cash received · PKR '+fmt(r.tendered)+'<br>Change · PKR '+fmt(martMoney(r.tendered-r.sale))+'</p>');
    const refunds=get('Mart').filter(x=>x.movement==='refund'&&x.saleId===r.id);
    if(refunds.length)d.querySelector('button').insertAdjacentHTML('beforebegin','<p>Refunded · PKR '+fmt(sum(refunds,x=>x.refund))+'<br>Net sale · PKR '+fmt(martMoney(r.sale-sum(refunds,x=>x.refund)))+'</p>');
    const paper=document.createElement('label');paper.textContent='Printer paper ';
    paper.innerHTML+='<select><option value="72">80 mm roll</option><option value="48">58 mm roll</option><option value="175">Standard sheet</option></select>';
    d.append(paper);
    const print=document.createElement('button');print.className='btn primary';print.textContent='Print receipt';d.append(print);print.onclick=()=>{
      d.querySelector('iframe')?.remove();const frame=document.createElement('iframe');frame.style.cssText='position:fixed;left:-200vw';d.append(frame);
      const doc=frame.contentDocument;doc.title='Mart receipt '+receiptNumber(r);const style=doc.createElement('style');style.textContent='@page{margin:2mm}body{font:11px sans-serif;width:100%;max-width:'+paper.querySelector('select').value+'mm;margin:0 auto}h2{font-size:15px}tr{break-inside:avoid}table{width:100%;border-collapse:collapse}th,td{padding:3px;text-align:left}p,td{overflow-wrap:anywhere}';doc.head.append(style);
      for(const node of d.children)if(!node.matches('button,iframe,label'))doc.body.append(doc.importNode(node,true));
      frame.contentWindow.focus();frame.contentWindow.print();
    };
  }
  if(!isMartStaff()&&!isSales()){
    const editButton=document.createElement('button'),remove=document.createElement('button');
    for(const b of [editButton,remove]){b.className='btn';d.append(b)}
    editButton.dataset.editMart='';editButton.textContent='Edit transaction';editButton.onclick=()=>{d.close();martTransactionForm(r)};
    remove.dataset.deleteMart='';remove.textContent='Delete transaction';remove.onclick=async()=>{
      if(!confirm('Permanently delete this transaction and recalculate stock and cash?'))return;
      try{if(!rows.includes(r))throw Error('Reopen this transaction before deleting it.');await save(rows.filter(x=>x.id!==r.id));d.close()}catch(err){alert(err.message)}
    };
    if(r.movement==='sale'){
      const btn=document.createElement('button');btn.className='btn';btn.dataset.returnMart='';btn.textContent='Refund items';d.append(btn);
      btn.onclick=()=>{d.close();martTransactionForm(r,true)};
    }
  }
  d.showModal();
}
document.addEventListener('click',e=>{
  if(page!==3||!staffUser||isSales())return;
  const el=e.target;
  if(el.dataset.martTab)openMartTab(el.dataset.martTab);
  if(isMartStaff()&&!el.dataset.receipt)return;
  if(el.dataset.mart==='product')martProduct();
  if(el.dataset.mart==='receipt')martCheckout(true);
  if(el.dataset.mart==='legacy')show('Mart');
  if(el.dataset.count)martCount(get('Mart item').find(p=>p.id===el.dataset.count));
  if(el.dataset.product)martProduct(get('Mart item').find(r=>r.id===el.dataset.product));
  if(el.dataset.label)martLabels(get('Mart item').find(r=>r.id===el.dataset.label));
  if(el.dataset.receipt)martDetails(rows.find(r=>r.id===el.dataset.receipt));
});
document.addEventListener('input',e=>{if(e.target.id==='martSearch'){
  const q=e.target.value.toLowerCase();for(const row of e.target.closest('section').querySelectorAll('tbody tr'))row.hidden=!row.textContent.toLowerCase().includes(q);
}});
