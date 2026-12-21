const $=id=>document.getElementById(id),esc=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),t=(k,v)=>I18n.t(k,v),money=n=>'BND '+(n/100).toFixed(2);
let data,staff;
let inventoryPage=0;
function show(message){$('toast').textContent=message;$('toast').hidden=false;clearTimeout(window.toastTimer);window.toastTimer=setTimeout(()=>$('toast').hidden=true,6500)}
function errorText(message){if(message.startsWith('Unknown SKU: '))return t('errUnknownSku',{sku:message.slice(13)});if(message.includes('UNIQUE constraint failed: users.name'))return t('errExistingUser');return I18n.error(message)}
async function api(path,d){let r;try{r=await fetch('/api/'+path,d?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(d)}:{})}catch{throw Error('network')}let j=await r.json();if(!r.ok)throw Error(j.error);return j}
const actionKeys={'setup':'auditSetup','stock adjustment':'auditAdjustment','completed sale':'auditSale','stock import row':'auditImport','worker created':'auditWorker','admin setup':'auditAdmin','promotion created':'auditPromotion','promotion disabled':'auditDisable'};
function contactNumber(value){const raw=String(value||'').trim();let phone=raw.replace(/[\s()-]/g,'');if(/^\d{7}$/.test(phone))return '673'+phone;if(phone.startsWith('00'))phone='+'+phone.slice(2);return /^\+[1-9]\d{7,14}$/.test(phone)?phone.slice(1):null}
function contactLinks(order){const number=contactNumber(order.phone);if(!number)return esc(t('checkContactNumber'));const message=t('orderWhatsappDraft',{name:order.customer||'',id:order.sale,shop:data.companies[0].name,total:money(order.total||0)});return `<a class="text-link" href="tel:+${number}">${esc(t('callCustomer'))}</a><br><a class="text-link" href="https://wa.me/${number}?text=${encodeURIComponent(message)}" target="_blank" rel="noopener noreferrer">${esc(t('whatsappCustomer'))}</a>`}
function table(rows,cols){if(!rows.length)return `<div class="empty-state">${esc(t('noRecords'))}</div>`;return '<table><thead><tr>'+cols.map(c=>'<th>'+esc(t('col'+c[0].toUpperCase()+c.slice(1)))+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+cols.map(c=>{let v=r[c];if(c==='contact')return '<td>'+contactLinks(r)+'</td>';if(['total','delivery','price'].includes(c))v=money(v);if(c==='company')v=data.companies.find(x=>x.id===v)?.name??v;if(c==='action')v=t(actionKeys[v]||v);if(c==='map_url'){return '<td>'+(v?'<a href="'+esc(v)+'" target="_blank" rel="noopener noreferrer">'+esc(t('openMap'))+'</a>':'—')+'</td>'}if(c==='created')v=new Date(v.replace(' ','T')+'Z').toLocaleString(I18n.language==='ms'?'ms-BN':'en-GB',{timeZone:'Asia/Brunei'});return '<td>'+esc(v)+'</td>'}).join('')+'</tr>').join('')+'</tbody></table>'}
const cats=[['Power tools','catPower'],['Hand tools','catHand'],['Building materials','catBuilding'],['Electrical','catElectrical'],['Plumbing','catPlumbing'],['Paint','catPaint'],['AC & Refrigeration','catAC'],['Fasteners','catFasteners'],['Safety Equipment','catSafety'],['Machinery','catMachinery']];
function renderCustomerOrders() {
  const sales = new Map(staff.sales.map(sale => [sale.id, sale]));
  const products = new Map(data.products.map(product => [product.id, product.name]));
  const groups = {open: [], completed: []};
  for (const order of staff.orders) {
    if (order.channel !== 'online') continue;
    const sale = sales.get(order.sale) || {};
    const id = Number(order.sale);
    if (!Number.isSafeInteger(id) || id < 1) continue;
    let items = [];
    try { items = JSON.parse(sale.items || '[]'); } catch {}
    const summary = items.map(item => '<li>'+esc(products.get(item.product) || item.sku)+' × '+esc(item.qty)+'</li>').join('');
    const completed = order.status === 'completed';
    const paid = order.payment_status === 'paid';
    const select = ['pending','processing','ready','delivered','completed'].map(status =>
      '<option value="'+status+'" '+(status === order.status ? 'selected' : '')+'>'+esc(t('orderStage_'+status))+'</option>'
    ).join('');
    const status = completed ? '' : '<form data-order-action="order_status" data-sale="'+id+'"><label>'+esc(t('orderActionStatus'))+' <select aria-label="'+esc(t('orderActionStatus'))+'" name="status">'+select+'</select></label><button class="button navy">'+esc(t('saveStatus'))+'</button></form>';
    const cash = order.payment_method === 'cod' && !paid && !order.delivery_pending
      ? '<form data-order-action="payment_received" data-sale="'+id+'"><button class="button navy">'+esc(t('markCashCollected'))+'</button></form>' : '';
    const fee = order.delivery_pending
      ? '<form data-order-action="delivery_quote" data-sale="'+id+'"><label>'+esc(t('finalDeliveryFee'))+' <input aria-label="'+esc(t('finalDeliveryFee'))+'" name="fee" type="number" min="0" max="10000" step="0.01" required></label><label class="checkbox"><input type="checkbox" name="customer_confirmed" required> '+esc(t('customerAgreedFee'))+'</label><button class="button navy">'+esc(t('confirmDeliveryCharge'))+'</button></form>' : '';
    const destination = order.zone === 'pickup' ? t('pickup') : [order.zone,order.address].filter(Boolean).join(' · ');
    const map = typeof order.map_url === 'string' && /^https:\/\//i.test(order.map_url) ? '<a class="text-link" href="'+esc(order.map_url)+'" target="_blank" rel="noopener noreferrer">'+esc(t('openMap'))+'</a>' : '';
    groups[completed ? 'completed' : 'open'].push(
      '<article class="customer-order"><h4>'+esc(t('orderId'))+' '+id+' · '+esc(sale.customer || '')+'</h4>'+
      '<p><strong>'+money(sale.total || 0)+'</strong> · '+esc(t('orderStage_'+order.status))+' · '+esc(paid ? t('orderCashPaid') : t('orderCashPending'))+'</p>'+
      '<ul>'+summary+'</ul><p>'+esc(destination)+'</p>'+
      (order.delivery_notes ? '<p>'+esc(order.delivery_notes)+'</p>' : '')+map+
      '<div class="customer-order-contact">'+contactLinks({...order,customer:sale.customer,total:sale.total})+'</div>'+
      '<div class="customer-order-actions">'+fee+cash+status+'</div></article>');
  }
  $('orders').innerHTML = [['open','orderOpenGroup'],['completed','orderCompletedGroup']].map(([key,label]) =>
    '<section class="customer-order-group"><h4>'+esc(t(label))+' ('+groups[key].length+')</h4>'+
    (groups[key].join('') || '<p>'+esc(t('noRecords'))+'</p>')+'</section>').join('');
}
$('orders')?.addEventListener?.('submit', async event => {
  const form = event.target.closest('form[data-order-action]');
  if (!form) return;
  event.preventDefault();
  const kind = form.dataset.orderAction;
  const payload = {sale:Number(form.dataset.sale)};
  if (kind === 'payment_received' && !confirm(t('orderConfirmCash',{id:payload.sale}))) return;
  if (kind === 'order_status') {
    payload.status = form.elements.status.value;
    if (payload.status === 'completed' && !confirm(t('orderConfirmComplete',{id:payload.sale}))) return;
  }
  if (kind === 'delivery_quote') {
    payload.fee_cents = Math.round(Number(form.elements.fee.value)*100);
    payload.customer_confirmed = form.elements.customer_confirmed.checked;
  }
  const button = form.querySelector('button');
  button.disabled = true;
  try {
    await api(kind,payload);
    show(t('orderChangeSaved',{id:payload.sale}));
    await load();
  } catch (error) { show(errorText(error.message)); }
  finally { button.disabled = false; }
});

function render(){if(!data)return;$('setupnote').textContent=t(data.setup?'setupNote':'signInNote');$('setupTokenLabel').hidden=!(data.setup&&data.setupProtected);$('setupToken').required=!!(data.setup&&data.setupProtected);$('loginTitle').textContent=t(data.setup?'firstAdmin':'login');$('loginSubmit').textContent=t(data.setup?'firstAdmin':'login');const inventoryQuery=($('inventorySearch')?.value||'').toLowerCase().trim();const matches=StaffInventory.filter(data.products,inventoryQuery,$('inventoryCategory').value);inventoryPage=Math.min(inventoryPage,Math.max(0,Math.ceil(matches.length/100)-1));StaffInventory.controls(matches,inventoryPage);const stockMap=new Map(data.stock.map(r=>[r.id,r.qty]));const sourceMap=new Map((staff?.inventory_source||[]).map(r=>[r.product,r]));let company=$('company').value;$('company').innerHTML=data.companies.map(c=>`<option value="${c.id}">${esc(c.name)}</option>`).join('');$('company').value=company||'1';document.querySelectorAll('.productSelect').forEach(s=>{let selected=s.value;s.innerHTML=matches.map(p=>`<option value="${p.id}">${esc(p.name)}</option>`).join('');if(matches.some(p=>String(p.id)===selected))s.value=selected});window.renderPhotoPicker?.();window.renderSellingPricePicker?.();window.renderProductDetailsPicker?.();window.renderPromotionPicker?.();let cat=$('promotionCategory').value;$('promotionCategory').innerHTML=cats.map(([c,k])=>`<option value="${esc(c)}">${esc(t(k))}</option>`).join('');if(cat)$('promotionCategory').value=cat;const productCategory=$('productCategory').value;$('productCategory').innerHTML=cats.map(([c,k])=>`<option value="${esc(c)}">${esc(t(k))}</option>`).join('');if(productCategory)$('productCategory').value=productCategory;$('signInPanel').hidden=!!staff;$('workspace').hidden=!staff;if(staff){if(window.renderShopSettings)window.renderShopSettings(staff,data);if(window.renderWorkerAccounts)window.renderWorkerAccounts(staff,data);$('inventory').innerHTML=table(matches.slice(inventoryPage*100,inventoryPage*100+100).map(p=>({...p,qty:stockMap.get(p.id)||0,sourceQuantity:sourceMap.get(p.id)?.source_quantity??'',unit:sourceMap.get(p.id)?.unit??''})),['id','sku','name','category','price','qty','sourceQuantity','unit']);$('bulkRequests').innerHTML=table(staff.enquiries||[],['id','name','email','phone','details','status','created']);renderCustomerOrders();$('report').textContent=t('reportSummary',{count:staff.report.sales,total:money(staff.report.total),pending:staff.report.pending_orders,pendingTotal:money(staff.report.pending_total)});$('signInPanel').hidden=true;$('workspace').hidden=false;$('who').textContent=staff.user.name+' · '+t(staff.user.role);$('company').disabled=true;if(staff.user.role==='worker')$('company').value=staff.user.company;$('admin').hidden=staff.user.role!=='admin';$('sales').innerHTML=table(staff.sales.filter(sale=>{const detail=staff.orders.find(order=>order.sale===sale.id);return !detail||detail.status==='completed'}),['id','company','customer','total','delivery','created']);$('audit').innerHTML=table(staff.audit,['actor','action','detail','created']);$('promotionList').innerHTML=staff.promotions.length?'<table><tr><th>'+esc(t('promotionType'))+'</th><th>'+esc(t('colCompany'))+'</th><th>'+esc(t('title'+(I18n.language==='ms'?'Ms':'En')))+'</th><th>'+esc(t('ends'))+'</th><th></th></tr>'+staff.promotions.map(p=>`<tr><td>${esc(t({discount:'typeDiscount',offer:'typeOffer',category:'typeCategory',banner:'typeBanner'}[p.kind]))}</td><td>${esc(data.companies.find(c=>c.id===p.company)?.name||'')}</td><td>${esc(p['title_'+I18n.language])}</td><td>${esc(new Date(p.end).toLocaleString(I18n.language==='ms'?'ms-BN':'en-GB'))}</td><td>${p.active?`<button class="button navy" data-disable="${p.id}">${esc(t('disable'))}</button>`:esc(t('inactive'))}</td></tr>`).join('')+'</table>':`<p>${esc(t('noRecords'))}</p>`}}
async function load(){data=await api('catalog?staff=1');try{staff=await api('staff')}catch(e){staff=null;if(e.message!=='Sign in required')throw e}render();window.dispatchEvent(new Event('staff-workspace-rendered'))}
document.addEventListener('languagechange',render);
async function start(){await siteReady;$('inventorySearch').oninput=()=>{inventoryPage=0;render()};$('inventoryCategory').onchange=()=>{inventoryPage=0;render()};$('inventoryPages').onclick=e=>{const button=e.target.closest('[data-inventory-page]');if(!button)return;inventoryPage=Number(button.dataset.inventoryPage);render();$('inventory').scrollIntoView({block:'start',behavior:'smooth'})};try{await load()}catch{show(t('networkError'))}$('login').onsubmit=async e=>{e.preventDefault();try{await api(data.setup?'setup':'login',Object.fromEntries(new FormData(e.target)));await load();e.target.reset();show(t('signedIn'))}catch(e){show(e.message==='network'?t('networkError'):errorText(e.message))}};for(let kind of ['sale','adjust','import','user','promotion','product','delete_product','manage_user','bulk-status'])$(kind).onsubmit=async e=>{e.preventDefault();if(kind==='delete_product'&&!confirm(t('confirmArchiveStaffProduct')))return;if(kind==='manage_user'&&e.target.elements.action.value==='delete'&&!confirm(t('confirmAccountDelete')))return;let d=Object.fromEntries(new FormData(e.target));d.company=Number($('company').value);if(kind==='product')d.price=StaffInventory.cents(d.price);if(kind==='sale')d.items=[{product:d.product,qty:d.qty}];if(kind==='promotion'){d.price=Math.round(Number(d.price)*100);d.start=new Date(d.start).toISOString();d.end=new Date(d.end).toISOString()}let b=e.target.querySelector('button');b.disabled=true;try{let r=await api(kind,d);await load();if(['user','manage_user'].includes(kind)){const result=$(kind==='user'?'workerCreateResult':'workerAccountResult');result.hidden=false;result.textContent=t(kind==='user'?'workerCreatedDetails':d.action==='delete'?'workerRemovedDetails':'workerResetDetails',{name:r.name,shop:data.companies[0].name});e.target.elements.password.value='';e.target.elements.password.type='password';const toggle=e.target.querySelector('[data-show-password]');if(toggle){toggle.setAttribute('aria-pressed','false');toggle.textContent=t('showPassword');}}show(kind==='sale'?t('saleSaved',{id:r.sale,total:money(r.total)}):t('saved'))}catch(e){show(e.message==='network'?t('networkError'):errorText(e.message))}finally{b.disabled=false}};$('logout').onclick=async()=>{try{await api('logout',{});location.reload()}catch{show(t('networkError'))}};$('csvfile').onchange=async e=>{if(e.target.files[0])document.querySelector('#import textarea').value=await e.target.files[0].text()};$('promotionKind').onchange=e=>{let discount=e.target.value==='discount';$('promoProduct').hidden=!discount;$('promoPrice').hidden=!discount;document.querySelector('#promoPrice input').required=discount;$('promoCategory').hidden=e.target.value!=='category'};document.addEventListener('click',async e=>{const b=e.target.closest('[data-disable]');if(!b)return;try{await api('promotion',{id:Number(b.dataset.disable),company:Number($('company').value)});await load();show(t('saved'))}catch(e){show(errorText(e.message))}})}
start();
