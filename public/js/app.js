/* Appointly multi-business appointment platform. Firebase compat SDK. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const state = { user:null, profile:null, businesses:[], managedBusiness:null, services:[], date:new Date(), selectedDate:'', selectedTime:'', selectedService:null, filter:'all', bookings:[], bizBookings:[], unsubMine:null, unsubBiz:null, unsubBusinesses:null, month:new Date() };
  let db, auth, functions, toastTimer, businessChart, bizReady=false, prefs={theme:'light',accent:'purple',scale:'100',timeFormat:'12',reminders:true};
  const dateKey = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  const safe = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const money = n => new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:0}).format(Number(n||0));
  const showToast = msg => { $('toast').textContent=msg; $('toast').classList.add('show'); clearTimeout(toastTimer); toastTimer=setTimeout(()=>$('toast').classList.remove('show'),3200); };
  const notify = msg => { $('notice').textContent=msg; $('notice').classList.remove('hidden'); };
  const hideNotice = () => $('notice').classList.add('hidden');
  const modal = html => { $('modalContent').innerHTML=html; $('modal').classList.remove('hidden'); };
  const closeModal = () => $('modal').classList.add('hidden');
  const currentRole = () => state.profile?.role || 'customer';
  const isPlatformAdmin = () => currentRole()==='platformAdmin';
  const isBusinessAdmin = () => ['platformAdmin','businessAdmin'].includes(currentRole());
  // ---- Role-specific experience: customer / businessAdmin / platformAdmin ----
  const isActiveStatus = s => s==='scheduled'||s==='confirmed';
  const roleKey = () => currentRole()==='platformAdmin' ? 'platformAdmin' : currentRole()==='businessAdmin' ? 'businessAdmin' : 'customer';
  const VIEWS = { customer:['home','appointments','settings'], businessAdmin:['home','business','settings'], platformAdmin:['home','platform','settings'] };
  const HOME_PANEL = { customer:'home-customer', businessAdmin:'home-business', platformAdmin:'home-platform' };
  const HOME_TITLE = { customer:'Good to see you', businessAdmin:'Business overview', platformAdmin:'Platform overview' };
  const ROLE_LABEL = { customer:'CUSTOMER WORKSPACE', businessAdmin:'BUSINESS ADMIN', platformAdmin:'PLATFORM ADMIN' };
  function applyRole(){ const r=roleKey(); document.querySelectorAll('.nav-item[data-role]').forEach(b=>b.classList.toggle('hidden',b.dataset.role!==r)); Object.entries(HOME_PANEL).forEach(([k,id])=>$(id).classList.toggle('hidden',k!==r)); $('workspaceLabel').textContent=ROLE_LABEL[r]; }
  function renderRoleHome(){ const r=roleKey(); if(r==='businessAdmin'){renderBusinessHome();renderBusinessOverview();} else if(r==='platformAdmin')renderPlatformHome(); }
  function renderBusinessHome(){ if(roleKey()!=='businessAdmin'||!state.managedBusiness||!bizReady)return; const now=new Date(),today=dateKey(now),all=state.bizBookings,upcoming=all.filter(a=>isActiveStatus(a.status)&&a.startAt?.toDate()>now); $('bhToday').textContent=all.filter(a=>a.date===today&&isActiveStatus(a.status)).length; $('bhUpcoming').textContent=upcoming.filter(a=>a.status==='scheduled').length; $('bhCompleted').textContent=all.filter(a=>a.status==='completed').length; $('bhTotal').textContent=all.length; }
  async function renderPlatformHome(){
    if(roleKey()!=='platformAdmin')return;
    await loadBusinesses();
    const snap=await db.collectionGroup('appointments').limit(1000).get().catch(()=>null),bs=state.businesses,now=new Date();
    $('phBusinesses').textContent=bs.length;$('phActive').textContent=bs.filter(b=>b.active).length;
    let appts=null;
    if(snap){appts=snap.docs.map(d=>d.data());state.platformAppts=snap.docs.map(d=>({id:d.id,businessId:d.ref.parent.parent.id,...d.data()}));state.platformApptsAt=Date.now();$('phBookings').textContent=appts.length;$('phUpcoming').textContent=appts.filter(a=>isActiveStatus(a.status)&&a.startAt?.toDate()>now).length;}
    else{$('phBookings').textContent='—';$('phUpcoming').textContent='—';}
    renderPlatformInfo(bs,appts,now);
  }
  const barRow=(label,n,total)=>`<div class="bar-row"><div class="bar-top"><span>${safe(label)}</span><b>${n}</b></div><div class="meter"><i style="width:${total?Math.round(n/total*100):0}%"></i></div></div>`;
  function renderPlatformInfo(bs,appts,now){
    const planOf=b=>PLAN_CATALOG[b.subscription?.plan]?b.subscription.plan:'free',statOf=b=>SUB_STATUS[b.subscription?.status]?b.subscription.status:'active',total=appts?appts.length:0;
    $('phStatus').innerHTML=appts?(total?['scheduled','confirmed','completed','cancelled'].map(s=>barRow(s[0].toUpperCase()+s.slice(1),appts.filter(a=>a.status===s).length,total)).join('')+(total>=1000?'<p class="muted">Based on the latest 1,000 bookings.</p>':''):'<p class="muted">No bookings yet.</p>'):'<p class="muted">Could not load bookings.</p>';
    $('phPlans').innerHTML=Object.entries(PLAN_CATALOG).map(([k,p])=>barRow(`${p.name} plan`,bs.filter(b=>planOf(b)===k).length,bs.length)).join('')+`<div class="chip-row">${Object.entries(SUB_STATUS).map(([k,v])=>`<span class="status ${SUB_CHIP[k]}">${v}: ${bs.filter(b=>statOf(b)===k).length}</span>`).join('')}</div>`;
    if(appts){const c={};appts.forEach(a=>{c[a.businessId]=(c[a.businessId]||0)+1;});const top=Object.entries(c).sort((a,b)=>b[1]-a[1]).slice(0,5);
      $('phTop').innerHTML=top.length?`<ul class="mini-list">${top.map(([id,n])=>{const b=bs.find(x=>x.id===id);return `<li><span><b>${safe(b?.name||'Removed business')}</b>${b?`<small>${safe([b.category,b.city].filter(Boolean).join(' · '))}</small>`:''}</span><b>${n}</b></li>`;}).join('')}</ul>`:'<p class="muted">No bookings yet.</p>';}
    else $('phTop').innerHTML='<p class="muted">Could not load bookings.</p>';
    const items=[];
    bs.forEach(b=>{
      if(b.blacklisted)items.push([b.name,`Blacklisted${b.blacklistReason?`: ${b.blacklistReason}`:''}`,'cancelled','Action']);else if(!b.active)items.push([b.name,'Inactive','cancelled','Action']);
      const s=statOf(b);if(s==='past_due'||s==='cancelled')items.push([b.name,`Subscription ${SUB_STATUS[s].toLowerCase()}`,'cancelled','Action']);
      const r=b.subscription?.renewsAt?.toDate?.();if(r){const days=Math.ceil((r-now)/86400000);if(days<0)items.push([b.name,'Subscription renewal date has passed','scheduled','Soon']);else if(days<=7)items.push([b.name,`Renews in ${days} day${days===1?'':'s'}`,'scheduled','Soon']);}
    });
    $('phAttention').innerHTML=items.length?`<ul class="mini-list">${items.map(([n,t,c,l])=>`<li><span><b>${safe(n)}</b><small>${safe(t)}</small></span><span class="status ${c}">${l}</span></li>`).join('')}</ul>`:'<p class="muted">All clear. No blacklisted, inactive or overdue businesses.</p>';
  }
  async function renderBusinessOverview(){
    if(roleKey()!=='businessAdmin')return;
    const info=$('bizInfo'),svc=$('bizServices');if(!info||!svc)return;
    const b=state.businesses.find(x=>x.id===state.managedBusiness);
    if(!b){info.innerHTML='<div class="empty-state">No business is assigned to your account yet.</div>';svc.innerHTML='';return;}
    const hours=b.workingHours?`${fmtClock(b.workingHours.start||'09:00')} – ${fmtClock(b.workingHours.end||'17:00')}`:'Not set',sub=b.subscription||{},plan=PLAN_CATALOG[sub.plan]||PLAN_CATALOG.free,sstat=SUB_STATUS[sub.status]?sub.status:'active',renews=sub.renewsAt?.toDate?.();
    const status=b.blacklisted?'<span class="status cancelled">Blacklisted</span>':`<span class="status ${b.active?'confirmed':'cancelled'}">${b.active?'Active':'Inactive'}</span>`;
    info.innerHTML=`<h3 class="info-title">${safe(b.name)}</h3><dl class="kv"><dt>Status</dt><dd>${status}</dd><dt>Category</dt><dd>${safe(b.category||'—')}</dd><dt>City</dt><dd>${safe(b.city||'—')}</dd><dt>Working hours</dt><dd>${safe(hours)}</dd>${b.timezone?`<dt>Time zone</dt><dd>${safe(b.timezone)}</dd>`:''}<dt>Contact email</dt><dd>${safe(b.adminEmail||'—')}</dd><dt>Plan</dt><dd>${safe(plan.name)} <span class="status ${SUB_CHIP[sstat]}">${SUB_STATUS[sstat]}</span></dd><dt>Renews on</dt><dd>${renews?safe(fmtDate(renews)):'Not set'}</dd></dl>`;
    try{if(state.svcFor!==b.id||Date.now()-(state.svcAt||0)>60000){const snap=await db.collection('businesses').doc(b.id).collection('services').get();state.svcList=snap.docs.map(d=>({id:d.id,...d.data()}));state.svcFor=b.id;state.svcAt=Date.now();}}catch(e){console.warn(e);}
    const list=(state.svcFor===b.id?state.svcList||[]:[]).filter(s=>s.active!==false);
    svc.innerHTML=list.length?`<ul class="mini-list">${list.map(s=>`<li><span><b>${safe(s.name)}</b><small>${Number(s.durationMinutes||30)} min</small></span><b>${money(s.price)}</b></li>`).join('')}</ul>`:'<p class="muted">No services added yet.</p>';
  }

  const fmtDate = value => { const d=value?.toDate?value.toDate():new Date(value); return isNaN(d)?'—':d.toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric'}); };
  const fmtTime = value => { const d=value?.toDate?value.toDate():new Date(value); return isNaN(d)?'—':d.toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit',hour12:prefs.timeFormat!=='24'}); };
  function setView(name){ let toBooking=false; if(name==='book'){name='home';toBooking=true;} if(!(VIEWS[roleKey()]||VIEWS.customer).includes(name))name='home'; document.querySelectorAll('.view').forEach(v=>v.classList.add('hidden')); $(`view-${name}`)?.classList.remove('hidden'); document.querySelectorAll('.nav-item[data-view]').forEach(b=>b.classList.toggle('active',b.dataset.view===name)); const titles={home:HOME_TITLE[roleKey()],book:'Book an appointment',appointments:'My appointments',business:'Business console',platform:'Platform administration',settings:'Account settings'}; $('pageTitle').textContent=titles[name]||'Appointly'; $('crumb').textContent=name==='settings'?'YOUR ACCOUNT':(name==='platform'||(name==='home'&&roleKey()==='platformAdmin'))?'PLATFORM CONTROL':(name==='business'||(name==='home'&&roleKey()==='businessAdmin'))?'BUSINESS WORKSPACE':'YOUR WORKSPACE'; $('sidebar').classList.remove('open'); if(name==='home'&&roleKey()==='customer')loadBusinesses(); if(name==='appointments')renderMyAppointments(); if(name==='business')loadManagedBusiness(); if(name==='platform')loadPlatform(); if(name!=='home'){state.unsubSlots?.();state.unsubSlots=null;} if(name==='home')renderRoleHome(); if(name==='settings')renderSettings(); if(name==='business'&&bizBlocked())showBlacklistPopup(); if(toBooking&&roleKey()==='customer')setTimeout(()=>$('bookingSection')?.scrollIntoView({behavior:'smooth',block:'start'}),60); }
  function openAuth(){ modal(`<div class="eyebrow">WELCOME TO APPOINTLY</div><h2 id="authHeading">Sign in to your account</h2><p>Use your email and password to access your appointments and business workspace.</p><form id="authForm"><label>Email address<input id="authEmail" type="email" required autocomplete="email" placeholder="you@example.com"></label><label>Password<input id="authPassword" type="password" required minlength="6" autocomplete="current-password" placeholder="At least 6 characters"></label><button class="btn btn-primary full" type="submit" id="authSubmit">Sign in →</button></form><button class="modal-switch" id="authSwitch">New here? Create an account</button>`); $('authForm').addEventListener('submit',authSubmit); ['authEmail','authPassword'].forEach(id=>$(id).addEventListener('keydown',e=>{if(e.key!=='Enter'||e.isComposing)return;e.preventDefault();if(id==='authEmail'&&!$('authPassword').value){$('authPassword').focus();return;}if($('authSubmit').disabled)return;const f=$('authForm');f.requestSubmit?f.requestSubmit():$('authSubmit').click();}));$('authEmail').focus(); $('authSwitch').onclick=()=>{const signUp=$('authHeading').textContent.startsWith('Sign');$('authHeading').textContent=signUp?'Create your account':'Sign in to your account';$('authSubmit').textContent=signUp?'Create account →':'Sign in →';$('authSwitch').textContent=signUp?'Already registered? Sign in':'New here? Create an account';$('authPassword').autocomplete=signUp?'new-password':'current-password';$('authForm').dataset.mode=signUp?'signup':'login';}; }
  async function authSubmit(e){e.preventDefault();const email=$('authEmail').value.trim(),password=$('authPassword').value,mode=$('authForm').dataset.mode||'login';$('authSubmit').disabled=true;try{let result=mode==='signup'?await auth.createUserWithEmailAndPassword(email,password):await auth.signInWithEmailAndPassword(email,password);if(mode==='signup'){await result.user.sendEmailVerification().catch(()=>{});showToast('Account created. Check your email for verification.');}closeModal();}catch(err){console.error(err);const m={'auth/email-already-in-use':'That email is already registered. Try signing in.','auth/invalid-credential':'Incorrect email or password.','auth/wrong-password':'Incorrect email or password.','auth/user-not-found':'No account found for that email.','auth/weak-password':'Password must be at least 6 characters.','auth/operation-not-allowed':'Email/Password sign-in is not enabled in Firebase Console.','auth/unauthorized-domain':'This domain is not in Firebase Authentication authorized domains.','auth/api-key-not-valid.-please-pass-a-valid-api-key.':'Invalid Firebase API key in firebase-config.js.'};showToast(m[err.code]||err.message||'Authentication failed');}finally{$('authSubmit')&&($('authSubmit').disabled=false);}}
  async function onSignedIn(user){state.user=user;if(!user){state.profile=null;openAuth();paintAvatar($('userAvatar'));$('accountMenu').classList.add('hidden');$('connectionState').classList.remove('ready');$('connectionState').innerHTML='<i></i> Sign in required';return;}try{state.unsubBiz?.();state.unsubBiz=null;state.unsubBizDoc?.();state.unsubBizDoc=null;state.unsubMine?.();state.unsubMine=null;state.managedBusiness=null;state.bizBookings=[];state.bookings=[];bizReady=false;const ref=db.collection('users').doc(user.uid),snap=await ref.get();if(!snap.exists){const profile={uid:user.uid,email:user.email||'',displayName:user.displayName||user.email.split('@')[0],role:'customer',createdAt:firebase.firestore.FieldValue.serverTimestamp()};await ref.set(profile);state.profile=profile;}else state.profile=snap.data();if(state.profile.preferences){prefs={...prefs,...state.profile.preferences};try{localStorage.setItem('appointly_prefs',JSON.stringify(prefs));}catch(e){}applyPrefs();}refreshAccountUI();$('connectionState').classList.add('ready');$('connectionState').innerHTML='<i></i> Cloud connected';applyRole();renderReminder();$('statBusinesses').textContent='…';await loadBusinesses();if(roleKey()==='customer')listenMyAppointments();if(roleKey()==='businessAdmin'){listenBusinessBookings();refreshBlacklistUI(true);}else refreshBlacklistUI(false);setView('home');if(!user.emailVerified)notify('Please verify your email address. Some account actions may be restricted until verification.');else hideNotice();}catch(err){console.error(err);notify('Could not load your profile. Check Firestore rules and configuration.');}}
  async function loadBusinesses(){if(!db)return;try{const snap=await (isPlatformAdmin()?db.collection('businesses').get():db.collection('businesses').where('active','==',true).get());state.businesses=snap.docs.map(d=>({id:d.id,...d.data()}));if(roleKey()==='customer')state.businesses=state.businesses.filter(b=>!b.blacklisted);$('statBusinesses').textContent=state.businesses.length;const select=$('businessSelect');if(select){const old=select.value;const selectable=state.businesses.filter(b=>b.active===true);select.innerHTML='<option value="">Select a business</option>'+selectable.map(b=>`<option value="${safe(b.id)}">${safe(b.name)}</option>`).join('');if(old&&selectable.some(b=>b.id===old))select.value=old;}if(isBusinessAdmin()&&!state.managedBusiness){const own=state.businesses.find(b=>(b.adminUids||[]).includes(state.user.uid));if(own){state.managedBusiness=own.id;$('managedBusinessSelect').innerHTML=`<option value="${safe(own.id)}">${safe(own.name)}</option>`;}}}catch(err){console.error(err);$('statBusinesses').textContent='—';}}
  function calendarRender(){const grid=$('calendarGrid');if(!grid)return;const y=state.month.getFullYear(),m=state.month.getMonth(),first=new Date(y,m,1),last=new Date(y,m+1,0);$('monthLabel').textContent=state.month.toLocaleDateString('en-IN',{month:'long',year:'numeric'});grid.innerHTML=['S','M','T','W','T','F','S'].map(x=>`<span>${x}</span>`).join('');for(let i=0;i<first.getDay();i++)grid.insertAdjacentHTML('beforeend','<span></span>');for(let d=1;d<=last.getDate();d++){const date=new Date(y,m,d),key=dateKey(date),past=new Date(dateKey(new Date())+'T00:00:00')>date;grid.insertAdjacentHTML('beforeend',`<button data-date="${key}" class="${key===state.selectedDate?'selected':''}" ${past?'disabled':''}>${d}</button>`);}grid.querySelectorAll('button[data-date]').forEach(b=>b.onclick=()=>{state.selectedDate=b.dataset.date;state.selectedTime='';calendarRender();updateSummary();loadSlots();});}
  // ---- Live, duration-aware slot availability ----
  const toMin=t=>{const [h,m]=t.split(':').map(Number);return h*60+m;};
  const fromMin=n=>`${String(Math.floor(n/60)).padStart(2,'0')}:${String(n%60).padStart(2,'0')}`;
  // slotDocs: [{time,durationMinutes,appointmentId}] of one day. Returns future start times and whether a `duration`-minute booking fits.
  function openStarts(date,business,duration,slotDocs,ignoreApptId){
    const hours=business?.workingHours||{start:'09:00',end:'17:00'},open=Number((hours.start||'09:00').split(':')[0])*60,close=Number((hours.end||'17:00').split(':')[0])*60;
    const busy=(slotDocs||[]).filter(x=>x.appointmentId!==ignoreApptId).map(x=>[toMin(x.time),toMin(x.time)+(Number(x.durationMinutes)||30)]),out=[];
    for(let m=open;m<close;m+=30){const t=fromMin(m);if(!(new Date(`${date}T${t}:00`)>new Date()))continue;out.push({t,ok:m+duration<=close&&!busy.some(([a,b])=>m<b&&a<m+duration)});}
    return out;
  }
  function loadSlots(){
    state.unsubSlots?.();state.unsubSlots=null;
    const grid=$('slotGrid'),businessId=$('businessSelect').value,date=state.selectedDate;
    if(!date||!businessId){grid.innerHTML='<p class="muted">Select a business and date.</p>';return;}
    grid.innerHTML='<p class="muted">Checking availability…</p>';
    state.unsubSlots=db.collection('businesses').doc(businessId).collection('slots').where('date','==',date).onSnapshot(snap=>{
      state.slotDocs=snap.docs.map(d=>d.data());
      const business=state.businesses.find(b=>b.id===businessId),duration=Number(state.selectedService?.durationMinutes||30),list=openStarts(date,business,duration,state.slotDocs);
      if(state.selectedTime&&!list.some(x=>x.t===state.selectedTime&&x.ok)){state.selectedTime='';updateSummary();showToast('That time is no longer available. Please pick another.');}
      grid.innerHTML=list.length?list.map(x=>`<button data-time="${x.t}" ${x.ok?'':'disabled'} class="${state.selectedTime===x.t?'selected':''}">${fmtClock(x.t)}</button>`).join('')+'<p class="muted slot-live">● Live availability: updates as other customers book.</p>':'<p class="muted">No available slots for this date.</p>';
      grid.querySelectorAll('button:not(:disabled)').forEach(b=>b.onclick=()=>{state.selectedTime=b.dataset.time;grid.querySelectorAll('button').forEach(x=>x.classList.toggle('selected',x===b));updateSummary();});
    },err=>{console.error(err);grid.innerHTML='<p class="muted">Could not load slots. Check your Firestore configuration.</p>';});
  }
  const fmtClock=t=>{const [h,m]=t.split(':').map(Number);if(prefs.timeFormat==='24')return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}`;return `${String(h%12||12).padStart(2,'0')}:${String(m).padStart(2,'0')} ${h>=12?'PM':'AM'}`;};
  async function loadServices(){const id=$('businessSelect').value,select=$('serviceSelect');state.selectedService=null;state.selectedTime='';select.disabled=!id;select.innerHTML='<option value="">Choose a service</option>';if(!id){updateSummary();return;}try{const snap=await db.collection('businesses').doc(id).collection('services').where('active','==',true).get();state.services=snap.docs.map(d=>({id:d.id,...d.data()}));select.innerHTML+=state.services.map(s=>`<option value="${safe(s.id)}">${safe(s.name)} · ${money(s.price)}</option>`).join('');}catch(e){console.error(e);}updateSummary();}
  function updateSummary(){const b=state.businesses.find(x=>x.id===$('businessSelect')?.value),s=state.services.find(x=>x.id===$('serviceSelect')?.value);state.selectedService=s||null;$('summaryBusiness').textContent=b?.name||'Choose a business';$('summaryService').textContent=s?`${s.name} · ${money(s.price)}`:'Your selected service will appear here.';$('summaryDate').textContent=state.selectedDate?fmtDate(new Date(state.selectedDate+'T00:00:00')):'Not selected';$('summaryTime').textContent=state.selectedTime?fmtClock(state.selectedTime):'Not selected';$('summaryDuration').textContent=s?`${s.durationMinutes||30} minutes`:'—';$('confirmBooking').disabled=!(b&&s&&state.selectedDate&&state.selectedTime);}
  async function confirmBooking(){if(!state.user){openAuth();return;}const businessId=$('businessSelect').value,service=state.selectedService,business=state.businesses.find(b=>b.id===businessId);if(!business||!service||!state.selectedDate||!state.selectedTime)return;const startAt=new Date(`${state.selectedDate}T${state.selectedTime}:00`);if(startAt<=new Date()){showToast('Choose a future time slot.');return;}if(!openStarts(state.selectedDate,business,Number(service.durationMinutes||30),state.slotDocs||[]).some(x=>x.t===state.selectedTime&&x.ok)){showToast('That time is no longer available. Please choose another.');return;}const btn=$('confirmBooking');btn.disabled=true;btn.textContent='Securing your slot…';const slotId=`${state.selectedDate}_${state.selectedTime}`,slotRef=db.collection('businesses').doc(businessId).collection('slots').doc(slotId),bookingRef=db.collection('businesses').doc(businessId).collection('appointments').doc();try{await db.runTransaction(async tx=>{const slot=await tx.get(slotRef);if(slot.exists)throw new Error('This time slot was just booked. Please choose another.');tx.set(slotRef,{date:state.selectedDate,time:state.selectedTime,appointmentId:bookingRef.id,durationMinutes:Number(service.durationMinutes||30),createdAt:firebase.firestore.FieldValue.serverTimestamp()});tx.set(bookingRef,{businessId,businessName:business.name,serviceId:service.id,serviceName:service.name,price:Number(service.price||0),durationMinutes:Number(service.durationMinutes||30),customerUid:state.user.uid,customerName:state.profile.displayName||state.user.email,customerEmail:state.user.email||'',date:state.selectedDate,time:state.selectedTime,startAt:firebase.firestore.Timestamp.fromDate(startAt),notes:$('bookingNotes').value.trim(),status:'scheduled',createdAt:firebase.firestore.FieldValue.serverTimestamp(),reminderSentAt:null});});showToast('Appointment scheduled! The business will confirm it shortly.');$('bookingNotes').value='';state.selectedDate='';state.selectedTime='';calendarRender();updateSummary();$('slotGrid').innerHTML='<p class="muted">Select a date to view available times.</p>';setView('appointments');}catch(err){console.error(err);showToast(err.code==='permission-denied'?'This time slot was just taken by someone else. Please choose another.':(err.message||'Booking failed. Please retry.'));}finally{btn.disabled=false;btn.innerHTML='Schedule appointment <span>→</span>';}}
  function listenMyAppointments(){state.unsubMine?.();if(!state.user)return;state.unsubMine=db.collectionGroup('appointments').where('customerUid','==',state.user.uid).onSnapshot(s=>{state.bookings=s.docs.map(d=>({id:d.id,businessId:d.ref.parent.parent.id,...d.data()}));renderMyAppointments();renderHomeStats();renderReminder();},e=>{console.error(e);notify('Could not read appointments. Check your Firestore indexes and rules.');});}
  const remindedKeys=new Set();
  function renderReminder(){const bar=$('reminderBar');if(!bar)return;const now=Date.now(),soon=(roleKey()==='customer'&&prefs.reminders!==false)?state.bookings.filter(b=>isActiveStatus(b.status)&&b.startAt?.toMillis&&b.startAt.toMillis()>now&&b.startAt.toMillis()-now<=2*3600000).sort((x,y)=>x.startAt.toMillis()-y.startAt.toMillis()):[];
if(!soon.length){bar.classList.add('hidden');bar.innerHTML='';return;}
const left=b=>{const m=Math.max(1,Math.round((b.startAt.toMillis()-now)/60000));return m>=60?`${Math.floor(m/60)}h ${m%60}m`:`${m} min`;};
bar.innerHTML=soon.slice(0,3).map(b=>`<div>⏰ <b>Reminder:</b> ${safe(b.serviceName||'Your appointment')} with ${safe(b.businessName||'the business')} starts in <b>${left(b)}</b> (${fmtTime(b.startAt)}).</div>`).join('');
bar.classList.remove('hidden');
soon.forEach(b=>{const k=b.businessId+'/'+b.id;if(!remindedKeys.has(k)){remindedKeys.add(k);showToast(`Reminder: ${b.serviceName||'Your appointment'} starts in ${left(b)}.`);}});
}
  // ================= About Appointly (opens from the sidebar app name) =================
  function openAbout(){
    const role=roleKey(),tips={
      customer:['Browse businesses and book a time that suits you.','Reschedule or cancel from <i>My appointments</i> up to 2 hours before the start.','Get a reminder 2 hours before each appointment, by email and in the app.'],
      businessAdmin:['Confirm scheduled bookings, then mark them completed, or cancel them.','Manage your services and watch booking trends in the Business console.','When a customer reschedules, the booking returns to Scheduled for you to confirm the new time.'],
      platformAdmin:['Create business workspaces and assign their administrators.','See businesses and bookings across the whole platform.','Remove outdated or duplicate businesses from <i>Manage</i> once they have no upcoming appointments.']
    }[role];
    modal(`<div class="about"><div class="about-head"><span class="brand-mark">a.</span><div><h2>Appointly</h2><small>Smart cloud-based appointment management</small></div></div>
<p>Appointly lets businesses publish their services and open times, and lets customers book, reschedule and cancel online. Everything runs in one cloud workspace, so both sides always see the same schedule.</p>
<h4>How a booking works</h4>
<div class="about-flow"><span class="status scheduled">scheduled</span>→<span class="status confirmed">confirmed</span>→<span class="status completed">completed</span></div>
<p class="muted">A customer schedules a time, the business confirms it, and it is marked completed afterwards. A booking can be cancelled before it is completed.</p>
<h4>${state.user?`In your ${safe(ROLE_NAME[role])} workspace`:'What you can do'}</h4>
<ul>${tips.map(t=>`<li>${t}</li>`).join('')}</ul>
<h4>Built with</h4>
<p class="muted">Firebase Authentication, Cloud Firestore, Cloud Functions and Firebase Hosting. Each business's data is kept separate and protected by Firestore security rules.</p>
<button class="btn btn-primary full" id="aboutClose">Got it</button></div>`);
    $('aboutClose').onclick=()=>$('modal').classList.add('hidden');
  }
  // ================= Appointment details, next-appointment widget, dashboard layout =================
  const relTime=ms=>{const m=Math.round(ms/60000);if(m<1)return 'now';if(m<60)return `${m} min`;const h=Math.floor(m/60);if(h<24)return `${h}h ${m%60}m`;const d=Math.floor(h/24);return `${d} day${d>1?'s':''} ${h%24}h`;};
  const findAppt=(bid,id)=>state.bookings.find(x=>x.id===id&&x.businessId===bid)||state.bizBookings.find(x=>x.id===id&&(!bid||x.businessId===bid||bid===state.managedBusiness))||(state.platformAppts||[]).find(x=>x.id===id&&(!bid||x.businessId===bid));
  function bindDetailRows(box,onBack){
    box.querySelectorAll('[data-detail]').forEach(el=>{
      const open=ev=>{if(ev.target.closest('button,a'))return;openAppointmentDetails(el.dataset.business,el.dataset.detail,onBack);};
      el.onclick=open;el.onkeydown=ev=>{if(ev.key==='Enter'||ev.key===' '){ev.preventDefault();open(ev);}};
    });
  }
  function openAppointmentDetails(bid,id,onBack){
    const b=findAppt(bid,id);if(!b)return;
    const role=roleKey(),isBiz=role!=='customer',start=b.startAt?.toDate?.()||new Date(`${b.date}T${b.time}`),mins=b.durationMinutes||30,end=new Date(start.getTime()+mins*60000);
    const ts=v=>v?.toDate?`${fmtDate(v.toDate())}, ${fmtTime(v.toDate())}`:null;
    const prev=b.rescheduledAt&&b.previousDate?`${fmtDate(new Date(`${b.previousDate}T00:00:00`))}, ${fmtClock(b.previousTime)}`:null;
    const rows=[['Business',b.businessName],isBiz?['Customer',b.customerName]:null,isBiz?['Email',b.customerEmail]:null,['Date',fmtDate(start)],['Time',`${fmtTime(start)} – ${fmtTime(end)}`],['Duration',`${mins} minutes`],['Price',b.price!=null?money(b.price):'—'],['Notes',b.notes||'None'],prev?['Rescheduled from',prev]:null,ts(b.createdAt)?['Booked on',ts(b.createdAt)]:null,ts(b.confirmedAt)?['Confirmed on',ts(b.confirmedAt)]:null,ts(b.cancelledAt)?['Cancelled on',ts(b.cancelledAt)]:null,['Reference',String(b.id).slice(0,8).toUpperCase()]].filter(Boolean);
    const steps=['scheduled','confirmed','completed'],idx=steps.indexOf(b.status);
    const track=b.status==='cancelled'?'<span class="status cancelled">cancelled</span>':steps.map((s,i)=>`<span class="status ${s} ${i<=idx?'':'dim'}">${s}</span>`).join('<span>→</span>');
    const countdown=isActiveStatus(b.status)&&start>new Date()?`<p class="detail-count">Starts in <b>${relTime(start-new Date())}</b></p>`:'';
    const manage=isBiz?'':(isActiveStatus(b.status)&&start>new Date()?'Manage in My appointments':'');
    modal(`<div class="details">${onBack?'<button type="button" class="text-btn back-link" id="detailBack">← Back to list</button>':''}<div class="eyebrow">APPOINTMENT DETAILS</div><h2>${safe(b.serviceName||'Appointment')}</h2><div class="detail-steps">${track}</div>${countdown}<dl class="detail-grid">${rows.map(([k,v])=>`<dt>${k}</dt><dd>${safe(v)}</dd>`).join('')}</dl>${manage?`<p class="muted">This is a read-only view. ${isBiz?'Confirm, complete or cancel bookings':'Reschedule or cancel'} from the ${isBiz?'Business console':'My appointments page'}.</p><button class="btn btn-secondary full" id="detailManage">${manage} →</button>`:''}</div>`);
    const bb=$('detailBack');if(bb)bb.onclick=onBack;const mb=$('detailManage');if(mb)mb.onclick=()=>{$('modal').classList.add('hidden');setView('appointments');};
  }
  // ================= Subscription =================
  // Sample plan catalogue: edit prices and limits here. Limits are shown to users (not enforced).
  const PLAN_CATALOG={free:{name:'Free',price:0,services:3,bookings:50},standard:{name:'Standard',price:999,services:10,bookings:300},premium:{name:'Premium',price:2499,services:null,bookings:null}};
  const SUB_STATUS={active:'Active',trial:'Trial',past_due:'Payment due',cancelled:'Cancelled'};
  const SUB_CHIP={active:'confirmed',trial:'scheduled',past_due:'cancelled',cancelled:'cancelled'};
  const limitText=n=>n==null?'Unlimited':String(n);
  function meterHTML(label,used,limit){const over=limit!=null&&used>limit,pct=limit==null?0:Math.min(100,Math.round(used/Math.max(limit,1)*100));return `<div class="meter-row"><div class="meter-top"><span>${label}</span><b>${used} / ${limitText(limit)}</b></div>${limit==null?'':`<div class="meter"><i class="${over?'over':''}" style="width:${pct}%"></i></div>`}${over?'<small class="meter-warn">Over the plan limit. Contact the administrator to upgrade.</small>':''}</div>`;}
  async function renderSubscription(){
    const body=$('subBody');if(!body||!state.user)return;const r=roleKey();
    if(r==='customer'){
      const bs=state.bookings,n=s=>bs.filter(b=>b.status===s).length,upcoming=bs.filter(b=>isActiveStatus(b.status)&&b.startAt?.toDate()>new Date()).length,since=state.profile?.createdAt?.toDate?fmtDate(state.profile.createdAt.toDate()):'—';
      body.innerHTML=`<div class="panel settings-card plan-card"><div class="plan-head"><div><span class="eyebrow">YOUR PLAN</span><h3>Appointly Customer</h3><div class="plan-price">Free · no subscription fee for customers</div></div><span class="status confirmed">Active</span></div>
<dl class="detail-grid"><dt>Member since</dt><dd>${safe(since)}</dd><dt>Account</dt><dd>${safe(state.user.email||'')}</dd></dl>
<h4 class="plan-sub">Included</h4><ul class="plan-list"><li>Book appointments with any active business</li><li>Reschedule or cancel up to 2 hours before the start</li><li>Reminders 2 hours before, by email and in the app</li><li>Track every appointment on your dashboard</li></ul></div>
<div class="panel settings-card plan-card"><h3>Your activity</h3><dl class="detail-grid"><dt>Total bookings</dt><dd>${bs.length}</dd><dt>Upcoming</dt><dd>${upcoming}</dd><dt>Completed</dt><dd>${n('completed')}</dd><dt>Cancelled</dt><dd>${n('cancelled')}</dd></dl></div>`;
      return;
    }
    const biz=state.businesses.find(x=>x.id===state.managedBusiness);
    if(!biz){body.innerHTML='<div class="panel settings-card"><div class="empty-state">No business is assigned to your account yet.</div></div>';return;}
    const sub=biz.subscription||{},key=PLAN_CATALOG[sub.plan]?sub.plan:'free',plan=PLAN_CATALOG[key],status=SUB_STATUS[sub.status]?sub.status:'active',renews=sub.renewsAt?.toDate?.(),started=sub.startedAt?.toDate?.();
    let services='—';try{services=(await db.collection('businesses').doc(biz.id).collection('services').where('active','==',true).get()).size;}catch(e){console.warn(e);}
    const now=new Date(),monthly=state.bizBookings.filter(b=>b.status!=='cancelled'&&b.startAt?.toDate&&b.startAt.toDate().getMonth()===now.getMonth()&&b.startAt.toDate().getFullYear()===now.getFullYear()).length;
    const days=renews?Math.ceil((renews-now)/86400000):null,renewText=renews?`${fmtDate(renews)} (${days>=0?`in ${days} day${days===1?'':'s'}`:'expired'})`:'Not set';
    body.innerHTML=`<div class="panel settings-card plan-card"><div class="plan-head"><div><span class="eyebrow">${safe(biz.name)}</span><h3>${plan.name} plan</h3><div class="plan-price">${plan.price?`${money(plan.price)} / month`:'Free'}</div></div><span class="status ${SUB_CHIP[status]}">${SUB_STATUS[status]}</span></div>
${biz.subscription?'':'<p class="muted">No plan has been assigned yet, so the default Free plan is shown.</p>'}
<dl class="detail-grid"><dt>Status</dt><dd>${SUB_STATUS[status]}</dd><dt>Started</dt><dd>${started?safe(fmtDate(started)):'—'}</dd><dt>Renews on</dt><dd>${safe(renewText)}</dd></dl>
${typeof services==='number'?meterHTML('Active services',services,plan.services):''}${meterHTML('Bookings this month',monthly,plan.bookings)}
<p class="muted">Plans are managed by the platform administrator. Contact them to upgrade, renew or change billing.</p></div>`;
  }
  async function saveSubscription(id){
    const b=state.businesses.find(x=>x.id===id),ts=firebase.firestore.FieldValue.serverTimestamp(),d=$('subRenews').value;
    try{await db.collection('businesses').doc(id).update({subscription:{plan:$('subPlan').value,status:$('subStatus').value,renewsAt:d?firebase.firestore.Timestamp.fromDate(new Date(`${d}T00:00:00`)):null,startedAt:b?.subscription?.startedAt||ts},updatedAt:ts});closeModal();showToast('Subscription saved.');loadPlatform();}
    catch(err){console.error(err);showToast(err.message||'Could not save the subscription.');}
  }
  // ================= Blacklist =================
  const bizBlocked=()=>roleKey()==='businessAdmin'&&!!state.businesses.find(x=>x.id===state.managedBusiness)?.blacklisted;
  function refreshBlacklistUI(popup){const on=bizBlocked();$('blacklistBar').classList.toggle('hidden',!on);if(on&&popup)showBlacklistPopup();}
  function showBlacklistPopup(action){
    const b=state.businesses.find(x=>x.id===state.managedBusiness);
    modal(`<div class="eyebrow danger">ACCESS RESTRICTED</div><h2>${safe(b?.name||'Your business')} has been blacklisted</h2>${action?`<p><b>You can't ${safe(action)} right now.</b></p>`:''}<p>Please contact the administrator for any help. Until the restriction is lifted your workspace is read-only: you can view bookings and reports, but you cannot confirm, complete or cancel bookings or change services. Customers cannot book new appointments with you.</p>${b?.blacklistReason?`<div class="blacklist-reason"><b>Reason</b><br>${safe(b.blacklistReason)}</div>`:''}<button class="btn btn-primary full" id="blClose">Close</button>`);
    $('blClose').onclick=()=>$('modal').classList.add('hidden');
  }
  function guardBlacklist(action){if(!bizBlocked())return false;showBlacklistPopup(action);return true;}
  async function setBlacklist(id,on,reason){
    const b=state.businesses.find(x=>x.id===id);
    if(on&&!confirm(`Blacklist ${b?.name||'this business'}? Its admin becomes read-only and customers can no longer book it.`))return;
    const ts=firebase.firestore.FieldValue.serverTimestamp();
    try{
      await db.collection('businesses').doc(id).update(on?{blacklisted:true,blacklistReason:reason||null,blacklistedAt:ts,blacklistedBy:state.user.uid,updatedAt:ts}:{blacklisted:false,blacklistReason:null,blacklistedAt:null,blacklistedBy:null,updatedAt:ts});
      closeModal();showToast(on?'Business blacklisted.':'Business removed from the blacklist.');loadPlatform();renderPlatformHome();
    }catch(err){console.error(err);showToast(err.message||'Could not update the business.');}
  }
  // ================= Clickable stat cards (read-only detail lists) =================
  async function loadPlatformAppts(){
    if(state.platformApptsAt&&Date.now()-state.platformApptsAt<60000)return;
    const snap=await db.collectionGroup('appointments').limit(1000).get();
    state.platformAppts=snap.docs.map(d=>({id:d.id,businessId:d.ref.parent.parent.id,...d.data()}));state.platformApptsAt=Date.now();
  }
  function statListData(key){
    const now=new Date(),ts=b=>b.startAt?.toMillis?b.startAt.toMillis():0,asc=(a,b)=>ts(a)-ts(b),desc=(a,b)=>ts(b)-ts(a),future=b=>b.startAt?.toDate&&b.startAt.toDate()>now;
    const mine=state.bookings,biz=state.bizBookings,plat=state.platformAppts||[];
    const defs={
      'c-upcoming':{title:'Upcoming appointments',type:'appt',mode:'customer',items:mine.filter(b=>isActiveStatus(b.status)&&future(b)).sort(asc)},
      'c-completed':{title:'Completed appointments',type:'appt',mode:'customer',items:mine.filter(b=>b.status==='completed').sort(desc)},
      'c-businesses':{title:'Available businesses',type:'biz',items:state.businesses},
      'b-today':{title:"Today's schedule",type:'appt',mode:'biz',items:biz.filter(a=>a.date===dateKey(now)&&isActiveStatus(a.status)).sort(asc)},
      'b-awaiting':{title:'Awaiting your confirmation',type:'appt',mode:'biz',items:biz.filter(a=>a.status==='scheduled'&&future(a)).sort(asc)},
      'b-completed':{title:'Completed appointments',type:'appt',mode:'biz',items:biz.filter(a=>a.status==='completed').sort(desc)},
      'b-total':{title:'All appointments',type:'appt',mode:'biz',items:[...biz].sort(desc)},
      'p-businesses':{title:'All businesses',type:'biz',platform:true,items:state.businesses},
      'p-active':{title:'Active businesses',type:'biz',platform:true,items:state.businesses.filter(b=>b.active)},
      'p-bookings':{title:'All bookings',type:'appt',mode:'platform',items:[...plat].sort(desc)},
      'p-upcoming':{title:'Upcoming bookings',type:'appt',mode:'platform',items:plat.filter(b=>isActiveStatus(b.status)&&future(b)).sort(asc)}
    };
    return defs[key];
  }
  function listRowHTML(b,mode){
    const d=b.startAt.toDate(),who=mode==='biz'?b.customerName:mode==='platform'?`${b.customerName||'Customer'} → ${b.businessName||'Business'}`:b.businessName;
    return `<article class="appointment-card clickable" data-detail="${safe(b.id)}" data-business="${safe(b.businessId||'')}" tabindex="0" role="button"><div class="date-tile"><b>${d.getDate()}</b><small>${d.toLocaleDateString('en-IN',{month:'short'}).toUpperCase()}</small></div><div class="appointment-info"><b>${safe(b.serviceName||'Appointment')} · ${safe(who)}</b><small>${fmtDate(d)} at ${fmtTime(d)} · ${money(b.price)}</small></div><span class="status ${safe(b.status)}">${safe(b.status)}</span></article>`;
  }
  function bizRowHTML(b,platform){
    const h=b.workingHours?`${fmtClock(b.workingHours.start||'09:00')}–${fmtClock(b.workingHours.end||'17:00')}`:'',plan=PLAN_CATALOG[b.subscription?.plan]?.name||'Free';
    const chip=b.blacklisted?'<span class="status cancelled">Blacklisted</span>':`<span class="status ${b.active?'confirmed':'cancelled'}">${b.active?'Active':'Inactive'}</span>`;
    return `<div class="biz-row"><div><b>${safe(b.name)}</b><small>${safe([b.category,b.city,h].filter(Boolean).join(' · ')||'No details yet')}</small>${platform?`<small>Admin: ${safe(b.adminEmail||'Not assigned')} · Plan: ${safe(plan)}</small>`:''}</div>${platform?chip:''}</div>`;
  }
  async function openStatList(key){
    try{if(key==='p-bookings'||key==='p-upcoming')await loadPlatformAppts();}catch(err){console.error(err);showToast('Could not load the bookings.');return;}
    const d=statListData(key);if(!d)return;
    const rows=d.items.length?d.items.slice(0,100).map(x=>d.type==='biz'?bizRowHTML(x,d.platform):listRowHTML(x,d.mode)).join(''):'<div class="empty-state">Nothing to show here yet.</div>';
    modal(`<div class="statlist"><div class="eyebrow">DETAILS · READ ONLY</div><h2>${safe(d.title)} <span class="count-pill">${d.items.length}</span></h2>${d.type==='appt'&&d.items.length?'<p class="muted">Click an appointment to see its full details.</p>':''}<div class="stat-items" id="statItems">${rows}</div>${d.items.length>100?`<p class="muted">Showing the first 100 of ${d.items.length}.</p>`:''}<button class="btn btn-secondary full" id="statClose">Close</button></div>`);
    $('statClose').onclick=()=>$('modal').classList.add('hidden');
    bindDetailRows($('statItems'),()=>openStatList(key));
  }
  function initStatCards(){
    const map={statUpcoming:'c-upcoming',statCompleted:'c-completed',statBusinesses:'c-businesses',bhToday:'b-today',bhUpcoming:'b-awaiting',bhCompleted:'b-completed',bhTotal:'b-total',bizTotal:'b-total',bizToday:'b-today',bizRate:'b-completed',phBusinesses:'p-businesses',phActive:'p-active',phBookings:'p-bookings',phUpcoming:'p-upcoming',platformBusinesses:'p-businesses',platformActive:'p-active',platformBookings:'p-bookings'};
    Object.entries(map).forEach(([id,key])=>{const card=$(id)?.closest('.stat-card');if(!card)return;card.classList.add('clickable');card.tabIndex=0;card.setAttribute('role','button');card.title='Click to view the details';card.onclick=()=>openStatList(key);card.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();openStatList(key);}};});
  }
  // ================= Reschedule =================
  function bindCardActions(box){
    bindDetailRows(box);
    box.querySelectorAll('[data-cancel]').forEach(b=>b.onclick=()=>cancelCustomerBooking(b.dataset.business,b.dataset.cancel));
    box.querySelectorAll('[data-resched]').forEach(b=>b.onclick=()=>openReschedule(b.dataset.business,b.dataset.resched));
  }
  function openReschedule(businessId,id){
    const b=state.bookings.find(x=>x.id===id&&x.businessId===businessId);if(!b||!b.startAt)return;
    if(!state.businesses.some(x=>x.id===businessId)){showToast('This business is currently unavailable for rescheduling. You can still cancel the booking.');return;}
    const cur=b.startAt.toDate();let date='',time='',lastDocs=[];
    modal(`<div class="eyebrow">RESCHEDULE</div><h2>${safe(b.serviceName||'Appointment')} · ${safe(b.businessName||'Business')}</h2><p>Currently ${fmtDate(cur)} at ${fmtTime(cur)}. Pick a new date and time. The business will need to confirm the new time.</p><label>New date<input type="date" id="rsDate" min="${dateKey(new Date())}"></label><div class="slot-grid" id="rsSlots"><p class="muted">Select a date to view available times.</p></div><button class="btn btn-primary full" id="rsConfirm" disabled>Reschedule appointment <span>→</span></button>`);
    $('rsDate').onchange=e=>{
      date=e.target.value;time='';lastDocs=[];$('rsConfirm').disabled=true;const grid=$('rsSlots');state.unsubResched?.();state.unsubResched=null;if(!date)return;
      grid.innerHTML='<p class="muted">Checking availability…</p>';
      const biz=state.businesses.find(x=>x.id===businessId),duration=Number(b.durationMinutes||30);
      state.unsubResched=db.collection('businesses').doc(businessId).collection('slots').where('date','==',date).onSnapshot(snap=>{
        if($('modal').classList.contains('hidden')||!$('rsSlots')){state.unsubResched?.();state.unsubResched=null;return;}
        lastDocs=snap.docs.map(d=>d.data());const list=openStarts(date,biz,duration,lastDocs,id);
        if(time&&!list.some(x=>x.t===time&&x.ok)){time='';$('rsConfirm').disabled=true;showToast('That time is no longer available. Please pick another.');}
        grid.innerHTML=list.length?list.map(x=>`<button type="button" data-time="${x.t}" ${x.ok?'':'disabled'} class="${time===x.t?'selected':''}">${fmtClock(x.t)}</button>`).join('')+'<p class="muted slot-live">● Live availability</p>':'<p class="muted">No available slots for this date.</p>';
        grid.querySelectorAll('button:not(:disabled)').forEach(btn=>btn.onclick=()=>{time=btn.dataset.time;grid.querySelectorAll('button').forEach(x=>x.classList.toggle('selected',x===btn));$('rsConfirm').disabled=false;});
      },err=>{console.error(err);grid.innerHTML='<p class="muted">Could not load slots.</p>';});
    };
    $('rsConfirm').onclick=async()=>{
      if(!date||!time)return;const btn=$('rsConfirm');btn.disabled=true;
      const biz=db.collection('businesses').doc(businessId),ref=biz.collection('appointments').doc(id),newRef=biz.collection('slots').doc(`${date}_${time}`),startAt=new Date(`${date}T${time}:00`);
      try{
        if(startAt<=new Date())throw new Error('Choose a future time slot.');
        if(!openStarts(date,state.businesses.find(x=>x.id===businessId),Number(b.durationMinutes||30),lastDocs,id).some(x=>x.t===time&&x.ok))throw new Error('That time is no longer available. Please pick another.');
        await db.runTransaction(async tx=>{
          const fresh=await tx.get(ref),slot=await tx.get(newRef);
          if(!fresh.exists||!isActiveStatus(fresh.data().status))throw new Error('This appointment can no longer be rescheduled.');
          if(slot.exists)throw new Error('That time was just booked. Please choose another.');
          const old=fresh.data(),oldRef=biz.collection('slots').doc(`${old.date}_${old.time}`);
          tx.set(newRef,{date,time,appointmentId:id,durationMinutes:Number(old.durationMinutes||30),createdAt:firebase.firestore.FieldValue.serverTimestamp()});
          tx.delete(oldRef);
          tx.update(ref,{date,time,startAt:firebase.firestore.Timestamp.fromDate(startAt),status:'scheduled',previousDate:old.date,previousTime:old.time,rescheduledAt:firebase.firestore.FieldValue.serverTimestamp(),updatedAt:firebase.firestore.FieldValue.serverTimestamp(),reminderSentAt:null});
        });
        closeModal();showToast('Appointment rescheduled. The business will confirm the new time.');
      }catch(err){console.error(err);btn.disabled=false;showToast(err.code==='permission-denied'?'That time was just taken by someone else. Please pick another.':(err.message||'Could not reschedule.'));}
    };
  }

  // ================= Account menu, settings & preferences =================
  const PREF_KEY='appointly_prefs';
  const PREF_DEFAULTS={theme:'light',accent:'purple',scale:'100',timeFormat:'12',reminders:true};
  const ROLE_NAME={customer:'Customer',businessAdmin:'Business admin',platformAdmin:'Platform admin'};
  function loadLocalPrefs(){try{const p=JSON.parse(localStorage.getItem(PREF_KEY)||'null');if(p)prefs={...PREF_DEFAULTS,...p};else if(localStorage.getItem('theme')==='dark')prefs={...PREF_DEFAULTS,theme:'dark'};}catch(e){}}
  function applyPrefs(){
    const dark=prefs.theme==='dark'||(prefs.theme==='system'&&window.matchMedia?.('(prefers-color-scheme: dark)').matches);
    document.body.classList.toggle('dark',!!dark);
    if(prefs.accent&&prefs.accent!=='purple')document.body.dataset.accent=prefs.accent;else delete document.body.dataset.accent;
    const z=Number(prefs.scale||100)/100;document.body.style.zoom=z===1?'':String(z);
    syncPrefControls();
  }
  function savePrefs(patch){
    prefs={...prefs,...patch};try{localStorage.setItem(PREF_KEY,JSON.stringify(prefs));}catch(e){}
    applyPrefs();
    try{renderMyAppointments();renderHomeStats();renderReminder();renderRoleHome();if(roleKey()==='businessAdmin')renderBusiness();}catch(e){}
    if(state.user&&state.profile){state.profile.preferences={...prefs};db.collection('users').doc(state.user.uid).update({preferences:{...prefs},updatedAt:firebase.firestore.FieldValue.serverTimestamp()}).catch(e=>console.warn('Preferences not synced',e));}
  }
  function syncPrefControls(){
    document.querySelectorAll('[data-pref]').forEach(g=>{const v=String(prefs[g.dataset.pref]);g.querySelectorAll('button').forEach(b=>b.classList.toggle('selected',b.dataset.val===v));});
  }
  function paintAvatar(el){
    if(!el)return;const p=state.profile,name=p?.displayName||state.user?.email||'?';
    if(p?.photoURL&&/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(p.photoURL)){el.style.backgroundImage=`url("${p.photoURL}")`;el.textContent='';el.classList.add('has-photo');}
    else{el.style.backgroundImage='';el.textContent=name.charAt(0).toUpperCase();el.classList.remove('has-photo');}
  }
  function refreshAccountUI(){
    if(!state.profile||!state.user)return;
    ['userAvatar','amAvatar','stAvatar'].forEach(id=>paintAvatar($(id)));
    $('amName').textContent=state.profile.displayName||state.user.email;$('amEmail').textContent=state.user.email||'';$('amRole').textContent=ROLE_NAME[roleKey()];
  }
  function renderSettings(){
    if(!state.user||!state.profile)return;
    refreshAccountUI();$('stName').value=state.profile.displayName||'';$('stPhone').value=state.profile.phone||'';$('stEmail').value=state.user.email||'';
    const hasPw=(auth.currentUser?.providerData||[]).some(p=>p.providerId==='password');
    $('stPwForm').classList.toggle('hidden',!hasPw);$('pwNote').textContent=hasPw?'Use at least 8 characters. You will stay signed in on this device.':'You signed in with an external provider, so your password is managed there.';
    syncPrefControls();
    document.querySelector('#settingsTabs [data-stab="subscription"]').classList.toggle('hidden',roleKey()==='platformAdmin');renderSubscription();
  }
  function resizeImage(file,size){return new Promise((res,rej)=>{const img=new Image(),u=URL.createObjectURL(file);img.onload=()=>{URL.revokeObjectURL(u);const c=document.createElement('canvas');c.width=c.height=size;const s=Math.min(img.width,img.height);c.getContext('2d').drawImage(img,(img.width-s)/2,(img.height-s)/2,s,s,0,0,size,size);res(c.toDataURL('image/jpeg',0.85));};img.onerror=()=>{URL.revokeObjectURL(u);rej(new Error('Unreadable image'));};img.src=u;});}
  async function savePhoto(url){
    await db.collection('users').doc(state.user.uid).update({photoURL:url,updatedAt:firebase.firestore.FieldValue.serverTimestamp()});
    state.profile.photoURL=url;refreshAccountUI();showToast(url?'Profile picture updated.':'Profile picture removed.');
  }
  function initAccountUI(){
    loadLocalPrefs();applyPrefs();initStatCards();
    window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change',()=>{if(prefs.theme==='system')applyPrefs();});
    $('themeToggle').onclick=()=>savePrefs({theme:document.body.classList.contains('dark')?'light':'dark'});
    const menu=$('accountMenu'),av=$('userAvatar'),closeMenu=()=>{menu.classList.add('hidden');av.setAttribute('aria-expanded','false');};
    av.onclick=e=>{e.stopPropagation();if(!state.user){openAuth();return;}const open=menu.classList.contains('hidden');menu.classList.toggle('hidden',!open);av.setAttribute('aria-expanded',String(open));};
    document.addEventListener('click',e=>{if(!menu.contains(e.target)&&e.target!==av)closeMenu();});
    document.addEventListener('keydown',e=>{if(e.key==='Escape')closeMenu();});
    $('brandLink').onclick=e=>{e.preventDefault();$('sidebar').classList.remove('open');openAbout();};
    $('blacklistInfo').onclick=()=>showBlacklistPopup();
    
    $('amManage').onclick=()=>{closeMenu();setView('settings');};
    $('amSignOut').onclick=()=>{closeMenu();auth.signOut();};
    $('settingsTabs').querySelectorAll('button').forEach(b=>b.onclick=()=>{$('settingsTabs').querySelectorAll('button').forEach(x=>x.classList.toggle('selected',x===b));document.querySelectorAll('.settings-pane').forEach(p=>p.classList.toggle('hidden',p.id!=='stab-'+b.dataset.stab));if(b.dataset.stab==='subscription')renderSubscription();});
    $('stProfileForm').onsubmit=async e=>{e.preventDefault();const name=$('stName').value.trim(),phone=$('stPhone').value.trim();if(!name){showToast('Please enter your name.');return;}
      try{await db.collection('users').doc(state.user.uid).update({displayName:name,phone:phone||null,updatedAt:firebase.firestore.FieldValue.serverTimestamp()});Object.assign(state.profile,{displayName:name,phone:phone||null});refreshAccountUI();showToast('Profile saved.');}
      catch(err){console.error(err);showToast('Could not save your profile.');}};
    $('stPhotoInput').onchange=async e=>{const file=e.target.files[0];e.target.value='';if(!file)return;if(!/^image\//.test(file.type)){showToast('Please choose an image file.');return;}
      try{await savePhoto(await resizeImage(file,256));}catch(err){console.error(err);showToast('Could not use that image.');}};
    $('stPhotoRemove').onclick=async()=>{if(!state.profile?.photoURL)return;try{await savePhoto(null);}catch(err){console.error(err);showToast('Could not remove the picture.');}};
    $('stPwForm').onsubmit=async e=>{e.preventDefault();const cur=$('pwCurrent').value,n1=$('pwNew').value,n2=$('pwConfirm').value,user=auth.currentUser;
      if(!user)return;if(n1.length<8){showToast('New password must be at least 8 characters.');return;}if(n1!==n2){showToast('The new passwords do not match.');return;}if(n1===cur){showToast('Choose a password different from your current one.');return;}
      const btn=$('pwSubmit');btn.disabled=true;
      try{await user.reauthenticateWithCredential(firebase.auth.EmailAuthProvider.credential(user.email,cur));await user.updatePassword(n1);e.target.reset();showToast('Password updated.');}
      catch(err){const m={'auth/wrong-password':'Your current password is incorrect.','auth/invalid-credential':'Your current password is incorrect.','auth/invalid-login-credentials':'Your current password is incorrect.','auth/weak-password':'That password is too weak.','auth/too-many-requests':'Too many attempts. Please try again later.','auth/requires-recent-login':'Please sign out and sign in again, then retry.'};showToast(m[err.code]||err.message||'Could not change password.');}
      finally{btn.disabled=false;}};
    $('pwReset').onclick=async()=>{const user=auth.currentUser;if(!user?.email)return;try{await auth.sendPasswordResetEmail(user.email);showToast(`Reset link sent to ${user.email}.`);}catch(err){showToast(err.message||'Could not send the reset email.');}};
    document.querySelectorAll('[data-pref]').forEach(g=>g.querySelectorAll('button').forEach(b=>b.onclick=()=>{const k=g.dataset.pref,v=b.dataset.val;savePrefs({[k]:k==='reminders'?v==='true':v});}));
    $('prefReset').onclick=()=>savePrefs({...PREF_DEFAULTS});
  }
  function renderHomeStats(){const active=state.bookings.filter(b=>isActiveStatus(b.status)&&b.startAt?.toDate()>new Date());$('statUpcoming').textContent=active.length;$('statCompleted').textContent=state.bookings.filter(b=>b.status==='completed').length;}
  function appointmentCard(b,readOnly=false){const d=b.startAt?.toDate?.()||new Date(`${b.date}T${b.time}`);return `<article class="appointment-card clickable" data-detail="${safe(b.id)}" data-business="${safe(b.businessId)}" tabindex="0" role="button"><div class="date-tile"><b>${d.getDate()}</b><small>${d.toLocaleDateString('en-IN',{month:'short'}).toUpperCase()}</small></div><div class="appointment-info"><b>${safe(b.serviceName||'Appointment')} · ${safe(b.businessName||'Business')}</b><small>${fmtDate(d)} at ${fmtTime(d)} · ${money(b.price)}</small></div><span class="status ${safe(b.status)}">${safe(b.status)}</span>${!readOnly&&isActiveStatus(b.status)&&d-new Date()>2*3600000?`<button class="card-action" data-resched="${safe(b.id)}" data-business="${safe(b.businessId)}">Reschedule</button><button class="card-action" data-cancel="${safe(b.id)}" data-business="${safe(b.businessId)}">Cancel</button>`:''}</article>`;}
  function renderMyAppointments(){const box=$('myAppointments');if(!box)return;let items=state.bookings.filter(b=>state.filter==='all'||(state.filter==='upcoming'?isActiveStatus(b.status)&&b.startAt?.toDate()>new Date():b.status===state.filter));items.sort((a,b)=>(b.startAt?.toMillis?.()||0)-(a.startAt?.toMillis?.()||0));box.innerHTML=items.length?items.map(b=>appointmentCard(b)).join(''):'<div class="empty-state">No appointments in this view.</div>';bindCardActions(box);}
  async function cancelCustomerBooking(businessId,id){if(!confirm('Cancel this appointment?'))return;try{const ref=db.collection('businesses').doc(businessId).collection('appointments').doc(id),snap=await ref.get(),d=snap.data();if(!d||d.customerUid!==state.user.uid)throw new Error('Appointment not found.');const slotId=`${d.date}_${d.time}`;await db.runTransaction(async tx=>{tx.update(ref,{status:'cancelled',cancelledAt:firebase.firestore.FieldValue.serverTimestamp()});tx.delete(db.collection('businesses').doc(businessId).collection('slots').doc(slotId));});showToast('Appointment cancelled.');}catch(e){showToast(e.message||'Could not cancel appointment.');}}
  async function loadManagedBusiness(){await loadBusinesses();let own=state.businesses.filter(b=>isPlatformAdmin()||(b.adminUids||[]).includes(state.user.uid));const select=$('managedBusinessSelect');select.innerHTML=own.map(b=>`<option value="${safe(b.id)}">${safe(b.name)}</option>`).join('');if(!state.managedBusiness||!own.some(b=>b.id===state.managedBusiness))state.managedBusiness=own[0]?.id||'';if(state.managedBusiness)select.value=state.managedBusiness;select.onchange=()=>{state.managedBusiness=select.value;listenBusinessBookings();};if(!state.managedBusiness){$('businessBookings').innerHTML='<tr><td colspan="5">No business access assigned.</td></tr>';return;}listenBusinessBookings();}
  function listenBusinessBookings(){state.unsubBiz?.();bizReady=false;if(!state.managedBusiness)return;
    state.unsubBizDoc?.();state.unsubBizDoc=db.collection('businesses').doc(state.managedBusiness).onSnapshot(s=>{if(!s.exists||roleKey()!=='businessAdmin')return;const nb={id:s.id,...s.data()},i=state.businesses.findIndex(x=>x.id===nb.id),was=i>=0&&!!state.businesses[i].blacklisted;if(i>=0)state.businesses[i]=nb;else state.businesses.push(nb);const now=!!nb.blacklisted;refreshBlacklistUI(now&&!was);if(was&&!now)showToast('Your business access has been restored.');try{renderBusiness();renderBusinessHome();renderBusinessOverview();}catch(e){}},e=>console.warn('Business status not live',e));const ref=db.collection('businesses').doc(state.managedBusiness).collection('appointments');state.unsubBiz=ref.orderBy('startAt','desc').limit(250).onSnapshot(s=>{state.bizBookings=s.docs.map(d=>({id:d.id,...d.data()}));bizReady=true;renderBusiness();renderBusinessHome();},e=>{console.error(e);showToast('Unable to load business appointments.');});}
  function renderBusiness(){const rows=$('businessBookings'),filter=$('bizStatusFilter').value,items=state.bizBookings.filter(b=>filter==='all'||b.status===filter);rows.innerHTML=items.length?items.map(b=>`<tr class="row-link" data-detail="${safe(b.id)}" data-business="${safe(b.businessId||state.managedBusiness)}"><td><b>${safe(b.customerName)}</b><br><small>${safe(b.customerEmail)}</small></td><td>${safe(b.serviceName)}</td><td>${fmtDate(b.startAt)}<br>${fmtTime(b.startAt)}${b.rescheduledAt?'<br><small>Rescheduled</small>':''}</td><td><span class="status ${safe(b.status)}">${safe(b.status)}</span></td><td>${b.status==='scheduled'?`<button data-confirm="${safe(b.id)}">Confirm</button> <button data-bcancel="${safe(b.id)}">Cancel</button>`:b.status==='confirmed'?`<button data-complete="${safe(b.id)}">Complete</button> <button data-bcancel="${safe(b.id)}">Cancel</button>`:'—'}</td></tr>`).join(''):'<tr><td colspan="5">No appointments found.</td></tr>';$('bizTotal').textContent=state.bizBookings.length;$('bizToday').textContent=state.bizBookings.filter(b=>b.date===dateKey(new Date())&&isActiveStatus(b.status)).length;const done=state.bizBookings.filter(b=>b.status==='completed').length;$('bizRate').textContent=state.bizBookings.length?Math.round(done/state.bizBookings.length*100)+'%':'0%';bindDetailRows(rows);if(bizBlocked())rows.querySelectorAll('[data-confirm],[data-complete],[data-bcancel]').forEach(x=>x.classList.add('restricted'));rows.querySelectorAll('[data-confirm]').forEach(b=>b.onclick=()=>changeBusinessStatus(b.dataset.confirm,'confirmed'));rows.querySelectorAll('[data-complete]').forEach(b=>b.onclick=()=>changeBusinessStatus(b.dataset.complete,'completed'));rows.querySelectorAll('[data-bcancel]').forEach(b=>b.onclick=()=>cancelBusinessBooking(b.dataset.bcancel));renderServices();renderBusinessChart();}
  function renderBusinessChart(){const canvas=$('businessTrendChart');if(!canvas||!window.Chart)return;const days=Number($('analyticsRange')?.value||7),labels=[],counts=[];for(let i=days-1;i>=0;i--){const d=new Date();d.setDate(d.getDate()-i);const key=dateKey(d);labels.push(d.toLocaleDateString('en-IN',{day:'numeric',month:'short'}));counts.push(state.bizBookings.filter(b=>b.date===key&&b.status!=='cancelled').length);}if(businessChart)businessChart.destroy();businessChart=new Chart(canvas,{type:'bar',data:{labels,datasets:[{label:'Appointments',data:counts,backgroundColor:'#8176e6',borderRadius:6,maxBarThickness:28}]},options:{responsive:true,maintainAspectRatio:false,plugins:{legend:{display:false}},scales:{x:{grid:{display:false},ticks:{color:'#929bad',font:{size:10}}},y:{beginAtZero:true,ticks:{precision:0,color:'#929bad',font:{size:10}},grid:{color:'#eef0f5'}}}}});}
  async function changeBusinessStatus(id,status){if(guardBlacklist(status==='confirmed'?'confirm bookings':'update bookings'))return;try{await db.collection('businesses').doc(state.managedBusiness).collection('appointments').doc(id).update({status,...(status==='confirmed'?{confirmedAt:firebase.firestore.FieldValue.serverTimestamp()}:{}),updatedAt:firebase.firestore.FieldValue.serverTimestamp()});showToast(status==='confirmed'?'Appointment confirmed. The customer will be notified.':'Appointment updated.');}catch(e){showToast(e.message);}}
  async function cancelBusinessBooking(id){if(guardBlacklist('cancel bookings'))return;if(!confirm('Cancel this appointment?'))return;const b=state.bizBookings.find(x=>x.id===id);try{await db.runTransaction(async tx=>{tx.update(db.collection('businesses').doc(state.managedBusiness).collection('appointments').doc(id),{status:'cancelled',cancelledAt:firebase.firestore.FieldValue.serverTimestamp()});tx.delete(db.collection('businesses').doc(state.managedBusiness).collection('slots').doc(`${b.date}_${b.time}`));});showToast('Appointment cancelled.');}catch(e){showToast(e.message);}}
  async function renderServices(){const box=$('serviceManager');if(!box||!state.managedBusiness)return;try{const snap=await db.collection('businesses').doc(state.managedBusiness).collection('services').get();box.innerHTML=snap.empty?'<p class="muted">No services added yet.</p>':snap.docs.map(d=>{const s=d.data();return `<div class="service-item"><button data-delservice="${safe(d.id)}">Remove</button><b>${safe(s.name)}</b><small>${money(s.price)} · ${Number(s.durationMinutes||30)} min</small></div>`;}).join('');box.querySelectorAll('[data-delservice]').forEach(b=>b.onclick=()=>removeService(b.dataset.delservice));}catch(e){console.error(e);}}
  function openAddService(){if(guardBlacklist('add or change services'))return;if(!state.managedBusiness){showToast('Select or create a business first. Platform admin → Add business.');return;}modal(`<div class="eyebrow">BUSINESS SETUP</div><h2>Add a service</h2><form id="serviceForm"><label>Service name<input name="name" required maxlength="80"></label><label>Price (INR)<input name="price" type="number" min="0" required></label><label>Duration in minutes<input name="duration" type="number" min="15" step="15" value="30" required></label><button class="btn btn-primary full">Save service →</button></form>`);$('serviceForm').onsubmit=async e=>{e.preventDefault();const f=new FormData(e.target);try{await db.collection('businesses').doc(state.managedBusiness).collection('services').add({name:f.get('name').trim(),price:Number(f.get('price')),durationMinutes:Number(f.get('duration')),active:true,createdAt:firebase.firestore.FieldValue.serverTimestamp()});closeModal();state.svcAt=0;renderServices();showToast('Service added.');}catch(err){showToast(err.message);}};}
  async function removeService(id){if(guardBlacklist('change services'))return;if(!confirm('Remove this service from booking?'))return;try{await db.collection('businesses').doc(state.managedBusiness).collection('services').doc(id).update({active:false});state.svcAt=0;renderServices();}catch(e){showToast(e.message);}}
  async function loadPlatform(){if(!isPlatformAdmin())return;await loadBusinesses();const snap=await db.collectionGroup('appointments').limit(1000).get().catch(()=>null);$('platformBusinesses').textContent=state.businesses.length;$('platformActive').textContent=state.businesses.filter(b=>b.active).length;$('platformBookings').textContent=snap?.size??'—';const pr=$('platformAppointmentRows');if(pr){if(!snap){pr.innerHTML='<tr><td colspan="5">Unable to load appointments.</td></tr>';}else{const all=snap.docs.map(d=>({id:d.id,...d.data()})).sort((a,b)=>(b.startAt?.toMillis?.()||0)-(a.startAt?.toMillis?.()||0));pr.innerHTML=all.length?all.map(b=>`<tr><td><b>${safe(b.businessName)}</b></td><td><b>${safe(b.customerName)}</b><br><small>${safe(b.customerEmail)}</small></td><td>${safe(b.serviceName)}</td><td>${fmtDate(b.startAt)}<br>${fmtTime(b.startAt)}${b.rescheduledAt?'<br><small>Rescheduled</small>':''}</td><td><span class="status ${safe(b.status)}">${safe(b.status)}</span></td></tr>`).join(''):'<tr><td colspan="5">No appointments found.</td></tr>';}}const rows=$('platformBusinessRows');rows.innerHTML=state.businesses.map(b=>`<tr><td><b>${safe(b.name)}</b><br><small>${safe(b.city||'')}</small></td><td>${safe(b.category||'General')}</td><td>${safe(b.adminEmail||'Not assigned')}</td><td>${b.blacklisted?'<span class="status cancelled">Blacklisted</span>':`<span class="status ${b.active?'confirmed':'cancelled'}">${b.active?'Active':'Inactive'}</span>`}</td><td><button data-editbiz="${safe(b.id)}">Manage</button></td></tr>`).join('')||'<tr><td colspan="5">No businesses yet.</td></tr>';rows.querySelectorAll('[data-editbiz]').forEach(b=>b.onclick=()=>assignBusinessAdmin(b.dataset.editbiz));}
  function openAddBusiness(){modal(`<div class="eyebrow">NEW WORKSPACE</div><h2>Create a business</h2><p>A separate workspace will be created for this business. You can assign its administrator after creation.</p><form id="businessForm"><label>Business name<input name="name" required maxlength="100"></label><label>Category<input name="category" placeholder="Consulting, salon, clinic…" required></label><label>City<input name="city" placeholder="Hyderabad"></label><label>Contact email<input name="email" type="email" required></label><label>Opening time<input name="start" type="time" value="09:00" required></label><label>Closing time<input name="end" type="time" value="18:00" required></label><button class="btn btn-primary full">Create business →</button></form>`);$('businessForm').onsubmit=async e=>{e.preventDefault();const f=new FormData(e.target);try{const fn=functions.httpsCallable('createBusiness');await fn({name:f.get('name').trim(),category:f.get('category').trim(),city:f.get('city').trim(),adminEmail:f.get('email').trim().toLowerCase(),workingHours:{start:f.get('start'),end:f.get('end')}});closeModal();showToast('Business workspace created.');loadPlatform();renderPlatformHome();}catch(err){showToast(err.message||'Could not create business.');}};}
  function confirmRemoveBusiness(id){const b=state.businesses.find(x=>x.id===id);if(!b)return;
modal(`<div class="eyebrow">REMOVE BUSINESS</div><h2>Remove ${safe(b.name)}?</h2><p>This permanently deletes the business with all its services, slots and booking history. This cannot be undone. Businesses with upcoming appointments cannot be removed.</p><form id="removeBizForm"><label>Type the business name to confirm<input id="removeBizName" autocomplete="off" placeholder="${safe(b.name)}"></label><button class="btn btn-danger full" id="removeBizConfirm" disabled>Remove permanently</button></form>`);
$('removeBizName').oninput=e=>{$('removeBizConfirm').disabled=e.target.value.trim().toLowerCase()!==String(b.name||'').trim().toLowerCase();};
$('removeBizForm').onsubmit=async e=>{e.preventDefault();const btn=$('removeBizConfirm');btn.disabled=true;
try{await functions.httpsCallable('deleteBusiness')({businessId:id});
if(state.managedBusiness===id){state.unsubBiz?.();state.unsubBiz=null;state.managedBusiness=null;state.bizBookings=[];}
closeModal();showToast('Business removed.');loadPlatform();renderPlatformHome();
}catch(err){btn.disabled=false;showToast(err.message||'Could not remove the business.');}};
}
  function assignBusinessAdmin(id){const b=state.businesses.find(x=>x.id===id);const blDate=b?.blacklistedAt?.toDate?fmtDate(b.blacklistedAt.toDate()):'';const blZone=b?.blacklisted?`<div class="blacklist-zone is-on"><h3>Blacklisted</h3><p>${blDate?`Since ${safe(blDate)}. `:''}${b.blacklistReason?`Reason: ${safe(b.blacklistReason)}. `:''}The business admin has read-only access and customers cannot book this business.</p><button type="button" class="btn btn-secondary full" id="blacklistBtn">Remove from blacklist</button></div>`:`<div class="blacklist-zone"><h3>Blacklist this business</h3><p>The business admin keeps read-only access, sees a pop-up asking them to contact the administrator, and cannot confirm, complete or cancel bookings or change services. Customers can no longer book it.</p><label>Reason (shown to the business admin, optional)<input id="blReason" maxlength="200" placeholder="e.g. Policy violation"></label><button type="button" class="btn btn-secondary full" id="blacklistBtn">Blacklist business…</button></div>`;const subc=b?.subscription||{},subZone=`<div class="sub-zone"><h3>Subscription</h3><p>Set this business's plan. Its admin sees the plan and usage; billing is handled outside the app.</p><div class="sub-grid"><label>Plan<select id="subPlan">${Object.entries(PLAN_CATALOG).map(([k,p])=>`<option value="${k}" ${(subc.plan||'free')===k?'selected':''}>${p.name} · ${p.price?money(p.price)+'/month':'Free'}</option>`).join('')}</select></label><label>Status<select id="subStatus">${Object.entries(SUB_STATUS).map(([k,v])=>`<option value="${k}" ${(subc.status||'active')===k?'selected':''}>${v}</option>`).join('')}</select></label><label>Renews on<input type="date" id="subRenews" value="${subc.renewsAt?.toDate?dateKey(subc.renewsAt.toDate()):''}"></label></div><button type="button" class="btn btn-secondary full" id="subSave">Save subscription</button></div>`;modal(`<div class="eyebrow">BUSINESS ACCESS</div><h2>${safe(b?.name||'Business')}</h2><p>Assign a business administrator by email. The user must first create an Appointly account.</p><form id="assignForm"><label>Administrator email<input name="email" type="email" required value="${safe(b?.adminEmail||'')}"></label><button class="btn btn-primary full">Assign administrator →</button></form>${subZone}${blZone}<div class="danger-zone"><h3>Remove this business</h3><p>For outdated or duplicate businesses. Its services, slots and booking history are deleted permanently.</p><button type="button" class="btn btn-danger full" id="removeBizBtn">Remove business…</button></div>`);$('removeBizBtn').onclick=()=>confirmRemoveBusiness(id);$('blacklistBtn').onclick=()=>setBlacklist(id,!b?.blacklisted,($('blReason')?.value||'').trim());$('subSave').onclick=()=>saveSubscription(id);$('assignForm').onsubmit=async e=>{e.preventDefault();try{await functions.httpsCallable('assignBusinessAdmin')({businessId:id,email:new FormData(e.target).get('email').trim().toLowerCase()});closeModal();showToast('Business administrator assigned.');loadPlatform();renderPlatformHome();}catch(err){showToast(err.message||'Assignment failed.');}};}
  function init(){ $('year').textContent=new Date().getFullYear();$('menuToggle').onclick=()=>$('sidebar').classList.toggle('open');$('modalClose').onclick=closeModal;$('modal').onclick=e=>{if(e.target===$('modal'))closeModal();};$('navigation').querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>setView(b.dataset.view));document.querySelectorAll('[data-go]').forEach(b=>b.onclick=()=>setView(b.dataset.go));initAccountUI();$('businessSelect').onchange=async()=>{state.unsubSlots?.();state.unsubSlots=null;await loadServices();state.selectedDate='';state.selectedTime='';calendarRender();$('slotGrid').innerHTML='<p class="muted">Select a date to view available times.</p>';updateSummary();};$('serviceSelect').onchange=()=>{updateSummary();if(state.selectedDate)loadSlots();};$('prevMonth').onclick=()=>{state.month.setMonth(state.month.getMonth()-1);calendarRender();};$('nextMonth').onclick=()=>{state.month.setMonth(state.month.getMonth()+1);calendarRender();};$('confirmBooking').onclick=confirmBooking;$('appointmentFilters').querySelectorAll('button').forEach(b=>b.onclick=()=>{state.filter=b.dataset.filter;$('appointmentFilters').querySelectorAll('button').forEach(x=>x.classList.toggle('selected',x===b));renderMyAppointments();});$('managedBusinessSelect').onchange=()=>{state.managedBusiness=$('managedBusinessSelect').value;listenBusinessBookings();};$('bizStatusFilter').onchange=renderBusiness;$('analyticsRange').onchange=renderBusinessChart;$('addServiceBtn').onclick=openAddService;$('addBusinessBtn').onclick=openAddBusiness;setInterval(renderReminder,60000);calendarRender();if(!window.FIREBASE_CONFIG||!window.FIREBASE_CONFIG.apiKey||window.FIREBASE_CONFIG.apiKey.startsWith('PASTE_')||!window.FIREBASE_CONFIG.appId||window.FIREBASE_CONFIG.appId.startsWith('PASTE_')){notify('Firebase is not configured yet. Add your Firebase Web App settings in public/firebase-config.js, then reload.');openAuthPreview();return;}try{firebase.initializeApp(window.FIREBASE_CONFIG);db=firebase.firestore();auth=firebase.auth();functions=firebase.app().functions('asia-south1');auth.onAuthStateChanged(onSignedIn);}catch(e){console.error(e);notify('Firebase initialization failed: '+e.message);}}
  function openAuthPreview(){modal(`<div class="eyebrow">GET STARTED</div><h2>Connect your Firebase project</h2><p>This application is ready for Firebase. Open <b>public/firebase-config.js</b> and replace the placeholder values with the configuration from Firebase Console → Project settings → Your apps → Web app.</p><p>Then enable Email/Password Authentication, create Firestore, deploy the included rules and Cloud Functions, and reload this page.</p><button class="btn btn-primary full" id="previewClose">Got it</button>`);$('previewClose').onclick=closeModal;}
  window.addEventListener('DOMContentLoaded',init);
})();
