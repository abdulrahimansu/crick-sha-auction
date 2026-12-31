import { canvasBlob } from './poster.js';

const $ = id => document.getElementById(id);
const fields = ['name', 'zone', 'sector', 'unit', 'phone'];
const councilEvent = {
  date: 'Friday, 15 January 2027',
  time: '1:00 PM',
  venue: 'Crowne Plaza'
};
let posterUrl;

async function request(url, options) {
  const response = await fetch(url, { cache: 'no-store', ...options });
  const result = await response.json().catch(()=>({}));
  if (!response.ok) { const error=new Error(result.error || 'The request could not be completed.');error.status=response.status;throw error; }
  return result;
}

function setupFaceCrop(status) {
  const input = $('delegate-photo');
  const fieldset = $('face-crop');
  const preview = $('crop-preview');
  const zoom = $('crop-zoom');
  let image;
  let center = { x: 0.5, y: 0.42 };
  let pointer;
  let selection = 0;

  function draw(canvas) {
    const width = image.naturalWidth;
    const height = image.naturalHeight;
    const side = Math.min(width, height) / Number(zoom.value);
    const left = Math.max(0, Math.min(width - side, center.x * width - side / 2));
    const top = Math.max(0, Math.min(height - side, center.y * height - side / 2));
    center = { x: (left + side / 2) / width, y: (top + side / 2) / height };
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, left, top, side, side, 0, 0, canvas.width, canvas.height);
  }

  input.addEventListener('change', async () => {
    const version = ++selection;
    const file = input.files[0];
    image = undefined;
    fieldset.hidden = true;
    status.textContent = '';
    if (!file) return;
    if (!file.size || file.size > 10 * 1024 * 1024) {
      status.textContent = 'Choose a photo smaller than 10 MB.';
      return;
    }
    const url = URL.createObjectURL(file);
    const selected = new Image();
    selected.src = url;
    try {
      await selected.decode();
      if (version !== selection) return;
      image = selected;
      center = { x: 0.5, y: 0.42 };
      zoom.value = '1';
      fieldset.hidden = false;
      draw(preview);
    } catch {
      if (version === selection) status.textContent = 'Choose a JPG or PNG photo your browser can open.';
    } finally {
      URL.revokeObjectURL(url);
    }
  });

  function pan(dx, dy) {
    if (!image) return;
    const bounds = preview.getBoundingClientRect();
    const side = Math.min(image.naturalWidth, image.naturalHeight) / Number(zoom.value);
    center.x -= dx * side / (bounds.width * image.naturalWidth);
    center.y -= dy * side / (bounds.height * image.naturalHeight);
    draw(preview);
  }

  zoom.addEventListener('input', () => { if (image) draw(preview); });
  preview.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0) return;
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
    preview.setPointerCapture(event.pointerId);
  });
  preview.addEventListener('pointermove', event => {
    if (pointer?.id !== event.pointerId) return;
    pan(event.clientX - pointer.x, event.clientY - pointer.y);
    pointer.x = event.clientX;
    pointer.y = event.clientY;
  });
  preview.addEventListener('lostpointercapture', () => { pointer = undefined; });
  preview.addEventListener('keydown', event => {
    const move = { ArrowLeft: [-9, 0], ArrowRight: [9, 0], ArrowUp: [0, -9], ArrowDown: [0, 9] }[event.key];
    if (!move || !image) return;
    event.preventDefault();
    pan(...move);
  });

  return () => {
    if (!image) throw new Error('Choose a photo and check the face crop first.');
    const canvas = document.createElement('canvas');
    for (const size of [760, 580, 420]) {
      canvas.width = canvas.height = size;
      draw(canvas);
      for (const quality of [0.87, 0.72, 0.55]) {
        const encoded = canvas.toDataURL('image/jpeg', quality);
        if (encoded.length <= 360000) return encoded;
      }
    }
    throw new Error('This photo could not be made small enough. Choose a different photo.');
  };
}

let qrPromise;
function loadQr() {
  if(window.qrcode&&window.jsQR)return Promise.resolve();
  if(!qrPromise)qrPromise=new Promise((resolve,reject)=>{
    const script=document.createElement('script');
    script.src='/js/council-qr.js?v=entry-1';
    script.onload=()=>{if(window.qrcode&&window.jsQR)resolve();else reject(new Error('QR tools failed to load. Refresh to retry.'));};
    script.onerror=()=>reject(new Error('QR tools failed to load. Refresh to retry.'));
    document.head.append(script);
  }).catch(error=>{qrPromise=undefined;throw error;});
  return qrPromise;
}
function drawEntryQr(ctx,token,x,y,size) {
  if(!token)throw new Error('Entry QR unavailable. Please retry or ask the organizer to download your poster.');
  const qr=window.qrcode(0,'M');
  qr.addData('KCF-ENTRY:'+token);qr.make();
  const count=qr.getModuleCount(),cell=Math.floor(size/(count+8)),side=cell*(count+8),pad=Math.floor((size-side)/2);
  ctx.fillStyle='#ffffff';ctx.fillRect(x,y,size,size);
  ctx.fillStyle='#101a14';
  for(let row=0;row<count;row++)for(let col=0;col<count;col++)if(qr.isDark(row,col))ctx.fillRect(x+pad+(col+4)*cell,y+pad+(row+4)*cell,cell,cell);
}
// Keep the approved typography consistent on phones, desktops and print-shop PCs.
let badgeFontPromise;
function loadBadgeFonts(){
  if(!badgeFontPromise){
    badgeFontPromise=typeof FontFace==='function'&&document.fonts
      ? Promise.allSettled([
          ['Council Sans','sans-regular.woff','400'],
          ['Council Sans','sans-bold.woff','700'],
          ['Council Serif','serif-bold.woff','700'],
          ['Council Condensed','condensed-bold.woff','700']
        ].map(async([family,file,weight])=>{
          const face=await new FontFace(family,`url(/fonts/council/${file})`,{weight}).load();
          document.fonts.add(face);
        }))
      : Promise.resolve();
  }
  return badgeFontPromise;
}
function badgeFont(size,weight=700,family='Council Sans'){
  const fallback=family==='Council Serif'?'Georgia, serif':family==='Council Condensed'?'"Arial Narrow", Arial, sans-serif':'system-ui, sans-serif';
  return `${weight} ${size}px "${family}", ${fallback}`;
}
function badgeText(ctx,value,x,y,size,weight=700,color='#173151',family='Council Sans',align='center',maxWidth=980){
  ctx.font=badgeFont(size,weight,family);ctx.fillStyle=color;ctx.textAlign=align;ctx.textBaseline='alphabetic';
  ctx.fillText(String(value??''),x,y,maxWidth);
}
function badgeTrack(ctx,value,x,y,size,spacing,color){
  ctx.font=badgeFont(size);ctx.fillStyle=color;ctx.textAlign='left';ctx.textBaseline='alphabetic';
  const chars=Array.from(value),width=chars.reduce((sum,c)=>sum+ctx.measureText(c).width,0)+Math.max(0,chars.length-1)*spacing;
  let pos=x-width/2;for(const c of chars){ctx.fillText(c,pos,y);pos+=ctx.measureText(c).width+spacing;}
}
function badgeLine(ctx,x1,y1,x2,y2,color,width=2){
  ctx.beginPath();ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);ctx.strokeStyle=color;ctx.lineWidth=width;ctx.stroke();
}
function badgeRoundPath(ctx,x,y,w,h,r){
  ctx.beginPath();
  if(typeof ctx.roundRect==='function'){ctx.roundRect(x,y,w,h,r);return;}
  ctx.moveTo(x+r,y);ctx.lineTo(x+w-r,y);ctx.quadraticCurveTo(x+w,y,x+w,y+r);
  ctx.lineTo(x+w,y+h-r);ctx.quadraticCurveTo(x+w,y+h,x+w-r,y+h);
  ctx.lineTo(x+r,y+h);ctx.quadraticCurveTo(x,y+h,x,y+h-r);
  ctx.lineTo(x,y+r);ctx.quadraticCurveTo(x,y,x+r,y);ctx.closePath();
}
function badgeBox(ctx,x,y,w,h,r,fill,stroke=null,width=1){
  badgeRoundPath(ctx,x,y,w,h,r);
  if(fill){ctx.fillStyle=fill;ctx.fill();}
  if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=width;ctx.stroke();}
}
function drawBadgeName(ctx,name){
  const value=String(name??'').trim()||'Delegate', maxWidth=950;
  let size=65;ctx.font=badgeFont(size);
  while(size>48&&ctx.measureText(value).width>maxWidth){size--;ctx.font=badgeFont(size);}
  if(ctx.measureText(value).width<=maxWidth){
    badgeText(ctx,value,540,865,size,700,'#173151','Council Sans','center',maxWidth);return;
  }
  // Allow exceptionally long names two balanced lines instead of squeezing one
  // long line into an unreadably small width. Keep the registered spelling.
  const words=value.split(/\s+/);let lines;
  if(words.length>1){
    let best=Infinity;ctx.font=badgeFont(44);
    for(let split=1;split<words.length;split++){
      const a=words.slice(0,split).join(' '),b=words.slice(split).join(' ');
      const cost=Math.max(ctx.measureText(a).width,ctx.measureText(b).width);
      if(cost<best){best=cost;lines=[a,b];}
    }
  }else{
    const chars=Array.from(value),middle=Math.ceil(chars.length/2);
    lines=[chars.slice(0,middle).join(''),chars.slice(middle).join('')];
  }
  size=44;ctx.font=badgeFont(size);
  while(size>30&&lines.some(line=>ctx.measureText(line).width>maxWidth)){size--;ctx.font=badgeFont(size);}
  badgeText(ctx,lines[0],540,827,size,700,'#173151','Council Sans','center',maxWidth);
  badgeText(ctx,lines[1],540,876,size,700,'#173151','Council Sans','center',maxWidth);
}

async function delegatePoster(delegate, source, includePhone = false) {
  const image = new Image();
  image.src = source;
  try { await image.decode(); } catch { throw new Error('The photo could not be loaded for the poster.'); }

  const canvas = document.createElement('canvas');
  const W=1080,H=1620;canvas.width=W;canvas.height=H;
  const wordmark=$('kcf-wordmark'),emblem=$('kcf-emblem');
  try { await Promise.all([wordmark.decode(),emblem.decode()]); } catch { throw new Error('The KCF branding could not be loaded for the poster.'); }
  await loadBadgeFonts();
  const ctx=canvas.getContext('2d');
  const navy='#112941',deep='#0b2035',gold='#ffe3a1',ink='#173151',muted='#526d8c',line='#d7e3ee',mist='#eff5fa';
  // Ten-percent KCF royal blue (#264ca4) blended with white for a subtle
  // print-friendly identity background; the actual QR quiet zone stays white.
  ctx.fillStyle='#e9edf6';ctx.fillRect(0,0,W,H);

  // Approved conference-badge composition: navy event header, pale blue identity
  // area and a large role label. The 2:3 artwork matches the 90 x 135 mm badge.
  const gradient=ctx.createLinearGradient(0,0,W,500);
  gradient.addColorStop(0,deep);gradient.addColorStop(.68,navy);gradient.addColorStop(1,'#193e63');
  ctx.fillStyle=gradient;ctx.beginPath();ctx.moveTo(0,0);ctx.lineTo(W,0);ctx.lineTo(W,464);
  ctx.quadraticCurveTo(W/2,502,0,464);ctx.closePath();ctx.fill();
  ctx.save();ctx.clip();ctx.globalAlpha=.14;ctx.strokeStyle='#81b5ed';ctx.lineWidth=2;
  for(let i=0;i<5;i++){
    ctx.beginPath();ctx.arc(25,16,125+i*38,0,2*Math.PI);ctx.stroke();
    ctx.beginPath();ctx.arc(1055,18,125+i*38,0,2*Math.PI);ctx.stroke();
  }
  ctx.restore();

  const ew=114,ww=242,wh=ww*wordmark.naturalHeight/wordmark.naturalWidth,gap=23,left=(W-ew-gap-ww)/2,top=44;
  ctx.save();badgeRoundPath(ctx,left,top,ew,ew,17);ctx.clip();
  ctx.drawImage(emblem,left,top,ew,ew);ctx.restore();
  ctx.drawImage(wordmark,left+ew+gap,top+(ew-wh)/2,ww,wh);
  badgeTrack(ctx,'OMAN NATIONAL COMMITTEE',540,195,24,3,'#d9e8f7');
  badgeText(ctx,'Annual Council',540,287,81,700,'#fff','Council Serif','center',950);
  badgeLine(ctx,438,313,642,313,gold,4);
  const date=String(councilEvent.date||'To be confirmed').replace(/^[^,]+,\s*/,'');
  badgeText(ctx,`${date.toUpperCase()}  •  ${councilEvent.time||'To be confirmed'}`,540,360,28,700,'#fff');
  badgeText(ctx,councilEvent.venue||'To be confirmed',540,400,27,400,'#cfdfef');

  // Preserve the uploaded, cropped delegate photo, without sample placeholders.
  const cx=540,cy=605,radius=175;
  ctx.save();ctx.shadowBlur=24;ctx.shadowColor='#0c22372a';ctx.shadowOffsetY=5;
  ctx.beginPath();ctx.arc(cx,cy,radius+10,0,2*Math.PI);ctx.fillStyle='#fff';ctx.fill();ctx.restore();
  ctx.beginPath();ctx.arc(cx,cy,radius+3,0,2*Math.PI);ctx.strokeStyle='#9db9d3';ctx.lineWidth=2;ctx.stroke();
  ctx.save();ctx.beginPath();ctx.arc(cx,cy,radius-8,0,2*Math.PI);ctx.clip();
  const side=Math.min(image.naturalWidth,image.naturalHeight),sx=(image.naturalWidth-side)/2,sy=(image.naturalHeight-side)*.32;
  const r=radius-8;ctx.drawImage(image,sx,sy,side,side,cx-r,cy-r,2*r,2*r);ctx.restore();

  drawBadgeName(ctx,delegate.name);
  badgeLine(ctx,82,902,998,902,line);
  const facts=[['ZONE',delegate.zone],['SECTOR',delegate.sector],['UNIT',delegate.unit]];
  facts.forEach(([label,value],i)=>{
    const x=225+i*315;badgeTrack(ctx,label,x,947,23,1.8,muted);
    badgeText(ctx,value,x,998,37,700,ink,'Council Sans','center',280);
  });
  badgeLine(ctx,382,925,382,1005,line);badgeLine(ctx,697,925,697,1005,line);
  if(includePhone)badgeText(ctx,`PHONE  •  ${delegate.phone||'—'}`,540,1034,26,700,muted,'Council Sans','center',880);

  // Real entry pass uses the original persistent token, encoded at integer
  // module size with a white quiet zone and high-contrast dark modules.
  const panelY=includePhone?1056:1028,panelH=includePhone?275:291,qrSize=includePhone?228:240,qrY=panelY+12;
  badgeBox(ctx,365,panelY,350,panelH,18,mist,'#d6e5f0',2);
  await loadQr();
  drawEntryQr(ctx,delegate.entryToken,(W-qrSize)/2,qrY,qrSize);
  badgeTrack(ctx,'SCAN AT RECEPTION',540,panelY+panelH-18,17,.8,ink);

  ctx.fillStyle=mist;ctx.beginPath();ctx.moveTo(0,1360);ctx.quadraticCurveTo(540,1327,W,1360);ctx.lineTo(W,H);ctx.lineTo(0,H);ctx.closePath();ctx.fill();
  badgeLine(ctx,71,1395,1009,1395,'#9ab5d1');
  badgeText(ctx,'DELEGATE',540,1513,128,700,navy,'Council Condensed','center',920);
  badgeLine(ctx,419,1540,661,1540,'#b09254',3);
  // Keep the original rounded KCF footer wordmark, as requested.
  const footerText='OMAN NATIONAL COMMITTEE',smallW=82,smallH=smallW*wordmark.naturalHeight/wordmark.naturalWidth;
  ctx.font=badgeFont(17);const footerWidth=ctx.measureText(footerText).width,footerLeft=(W-94-14-footerWidth)/2;
  badgeBox(ctx,footerLeft,1561,94,36,5,navy);
  ctx.drawImage(wordmark,footerLeft+6,1561+(36-smallH)/2,smallW,smallH);
  badgeText(ctx,footerText,footerLeft+108,1584,17,700,muted,'Council Sans','left',680);

  const result=await canvasBlob(canvas);
  if(!result)throw new Error('The browser could not create the poster.');
  return result;
}

function download(blob, delegate, extension='png') {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  const safeName = delegate.name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
  link.download = `annual-council-${safeName || 'delegate'}.${extension}`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function downloadPosterPdf(blob,delegate){
  const {posterPdf}=await import('./council-pdf.js?v=4');
  download(await posterPdf(blob),delegate,'pdf');
}
async function allOrganizerDelegates(){
  const all=[];let cursor;const seen=new Set();
  do{
    const query=cursor?'?after='+encodeURIComponent(cursor):'';
    const result=await request('/api/admin/council'+query);
    all.push(...result.items);
    cursor=result.next;
    if(cursor&&seen.has(cursor))throw new Error('Unable to finish loading the delegate list.');
    if(cursor)seen.add(cursor);
  }while(cursor);
  return all.sort((a,b)=>['zone','sector','unit','name'].map(k=>String(a[k]||'').localeCompare(String(b[k]||''))).find(n=>n!==0)||0);
}
async function exportDelegatePdf(participatedOnly,button,status){
  button.disabled=true;status.textContent='Preparing PDF report…';
  try{
    const rows=(await allOrganizerDelegates()).filter(row=>!participatedOnly||row.checkedInAt);
    const {delegateReportPdf}=await import('./council-pdf.js?v=1');
    const pdf=await delegateReportPdf(rows,$('kcf-emblem'),participatedOnly);
    download(pdf,{name:participatedOnly?'participants':'registered-delegates'},'pdf');status.textContent='';
  }catch(error){status.textContent=error.message||'Unable to export PDF.';}finally{button.disabled=false;}
}
async function exportAllBadges(button,status){
  if(button.disabled)return;
  button.disabled=true;status.textContent='Loading all delegate registrations…';
  try{
    const rows=await allOrganizerDelegates();
    if(!rows.length){status.textContent='No delegates have registered yet.';return;}
    const {badgeBatchPdf}=await import('./council-pdf.js?v=4');
    const pdf=await badgeBatchPdf(rows.length,async(index)=>{
      const delegate=rows[index];
      try{return await prepareOrganizerPoster(delegate,'/api/admin/council/'+encodeURIComponent(delegate._id)+'/photo');}
      catch(error){throw new Error('Badge '+(index+1)+' of '+rows.length+' ('+delegate.name+') could not be generated: '+error.message+'. No incomplete print file was downloaded.');}
    },(done,total)=>{status.textContent='Preparing badge '+done+' of '+total+'… Keep this page open.';});
    download(pdf,{name:'all-delegate-badges-90x135mm'},'pdf');
    status.textContent=rows.length+' badges prepared. Send the PDF to the print shop and print at Actual size (100%).';
  }catch(error){status.textContent=error.message||'Unable to prepare badge PDF.';}
  finally{button.disabled=false;}
}
function setupRegistration() {
  document.body.classList.add('registration-view');
  $('registration').hidden = false;
  const form = $('delegate-form');
  const submit = form.querySelector('button');
  const status = $('form-status');
  const cropPhoto = setupFaceCrop(status);
  const posterStatus = $('poster-status');
  const phoneOption = $('poster-phone');
  let submissionId;
  let delegate;
  let photo;
  let previewVersion = 0;
  // Load QR tools in the background to reduce poster generation time.
  void loadQr().catch(()=>{});

  async function showPreview() {
    const version = ++previewVersion;
    try {
      const poster = await delegatePoster(delegate, photo, phoneOption.checked);
      if (version !== previewVersion) return;
      if (posterUrl) URL.revokeObjectURL(posterUrl);
      posterUrl = URL.createObjectURL(poster);
      const preview = $('poster-preview');
      preview.src = posterUrl;
      preview.hidden = false;
      posterStatus.textContent = '';
    } catch (error) {
      if (version === previewVersion) posterStatus.textContent = error.message;
    }
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    status.textContent = 'Saving registration…';
    try {
      const data = new FormData(form);
      photo = cropPhoto();
      delegate = Object.fromEntries(fields.map(field => [field, data.get(field).trim()]));
      submissionId ||= crypto.randomUUID();
      const saved=await request('/api/council', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...delegate, photo, id: submissionId })
      });
      delegate.entryToken=saved.entryToken;
      $('registration').hidden = true;
      $('confirmation').hidden = false;
      $('confirmed-name').textContent = delegate.name;
      $('confirmed-title').focus();
      await showPreview();
    } catch (error) {
      status.textContent = error.message || 'Registration could not be saved.';
    } finally {
      submit.disabled = false;
    }
  });

  phoneOption.addEventListener('change', showPreview);
  const downloadPoster = $('download-poster');
  downloadPoster.addEventListener('click', async () => {
    downloadPoster.disabled = true;
    try {
      download(await delegatePoster(delegate, photo, phoneOption.checked), delegate);
      posterStatus.textContent = '';
    } catch (error) {
      posterStatus.textContent = error.message;
    } finally {
      downloadPoster.disabled = false;
    }
  });
  const pdfButton=$('download-poster-pdf');
  pdfButton.addEventListener('click',async()=>{
    pdfButton.disabled=true;
    try{await downloadPosterPdf(await delegatePoster(delegate,photo,phoneOption.checked),delegate);posterStatus.textContent='';}
    catch(error){posterStatus.textContent=error.message||'Unable to create PDF.';}
    finally{pdfButton.disabled=false;}
  });
}

async function prepareOrganizerPoster(delegate,source){
  if(!delegate.entryToken)Object.assign(delegate,await request('/api/admin/council/'+encodeURIComponent(delegate._id)+'/entry-pass',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}));
  return delegatePoster(delegate,source);
}

let organizerPreviewVersion=0,organizerPreviewUrl,organizerPreviewBlob,organizerPreviewDelegate;
function clearOrganizerPreview(){
  organizerPreviewVersion++;
  if(organizerPreviewUrl)URL.revokeObjectURL(organizerPreviewUrl);
  organizerPreviewUrl=organizerPreviewBlob=organizerPreviewDelegate=undefined;
  const image=$('poster-dialog-image');image.hidden=true;image.removeAttribute('src');
  $('poster-dialog-download').disabled=true;
  $('poster-dialog-pdf').disabled=true;
}
function setupPosterDialog(){
  const dialog=$('poster-dialog');
  $('poster-dialog-close').addEventListener('click',()=>dialog.close());
  dialog.addEventListener('close',clearOrganizerPreview);
  $('poster-dialog-download').addEventListener('click',()=>{
    if(organizerPreviewBlob&&organizerPreviewDelegate)download(organizerPreviewBlob,organizerPreviewDelegate);
  });
  const pdfButton=$('poster-dialog-pdf');
  pdfButton.addEventListener('click',async()=>{
    if(!organizerPreviewBlob||!organizerPreviewDelegate)return;
    const version=organizerPreviewVersion,blob=organizerPreviewBlob,delegate=organizerPreviewDelegate;
    pdfButton.disabled=true;
    try{await downloadPosterPdf(blob,delegate);}
    catch(error){if(version===organizerPreviewVersion)$('poster-dialog-status').textContent=error.message;}
    finally{if(version===organizerPreviewVersion)pdfButton.disabled=false;}
  });
}
async function viewOrganizerPoster(delegate,source){
  const dialog=$('poster-dialog'),image=$('poster-dialog-image'),status=$('poster-dialog-status');
  clearOrganizerPreview();const version=organizerPreviewVersion;
  $('poster-dialog-title').textContent='Poster · '+delegate.name;
  status.textContent='Preparing poster…';
  if(!dialog.open)dialog.showModal();
  try{
    const blob=await prepareOrganizerPoster(delegate,source);
    if(version!==organizerPreviewVersion||!dialog.open)return;
    organizerPreviewBlob=blob;organizerPreviewDelegate=delegate;organizerPreviewUrl=URL.createObjectURL(blob);
    image.alt='Delegate poster for '+delegate.name;image.src=organizerPreviewUrl;image.hidden=false;
    $('poster-dialog-download').disabled=false;$('poster-dialog-pdf').disabled=false;status.textContent='';
  }catch(error){if(version===organizerPreviewVersion&&dialog.open)status.textContent=error.message||'Unable to prepare the poster.';}
}

function delegateRow(delegate, status, mutate) {
  const row = document.createElement('tr');
  const source = `/api/admin/council/${encodeURIComponent(delegate._id)}/photo`;
  for(const key of fields){
    const cell=document.createElement(key==='name'?'th':'td');
    if(key==='name'){
      cell.scope='row';
      const identity=document.createElement('div');identity.className='grid-identity';
      const portrait=document.createElement('span');portrait.className='grid-portrait';
      const initials=document.createElement('span');initials.textContent=String(delegate.name||'').trim().split(/\s+/).slice(0,2).map(part=>part[0]||'').join('').toUpperCase()||'—';initials.setAttribute('aria-hidden','true');
      const picture=document.createElement('img');picture.src=source;picture.alt='';picture.loading='lazy';picture.decoding='async';picture.width=54;picture.height=60;picture.addEventListener('error',()=>{picture.hidden=true;});
      portrait.append(initials,picture);
      const name=document.createElement('span');name.textContent=delegate.name||'—';
      identity.append(portrait,name);cell.append(identity);
    }else cell.textContent=delegate[key]||'—';
    row.append(cell);
  }
  const attendance=document.createElement('td'),badge=document.createElement('span');
  badge.className='attendance-badge '+(delegate.checkedInAt?'present':'pending');
  badge.textContent=delegate.checkedInAt?'Participated':'Yet to arrive';attendance.append(badge);
  if(delegate.checkedInAt){const time=document.createElement('small');time.textContent=omanTime(delegate.checkedInAt)+' Oman';attendance.append(time);}
  const action=document.createElement('td'),button=document.createElement('button');button.type='button';button.textContent='Download poster';button.setAttribute('aria-label',`Download poster for ${delegate.name}`);
  button.addEventListener('click',async()=>{
    button.disabled=true;
    try{
      download(await prepareOrganizerPoster(delegate,source),delegate);status.textContent='';
    }catch(error){status.textContent=error.message;}finally{button.disabled=false;}
  });
  const viewButton=document.createElement('button');viewButton.type='button';viewButton.className='secondary-btn';viewButton.textContent='View poster';viewButton.setAttribute('aria-label',`View poster for ${delegate.name}`);
  viewButton.addEventListener('click',()=>void viewOrganizerPoster(delegate,source));
  const actions=document.createElement('div');actions.className='grid-poster-actions';actions.append(viewButton,button);
  action.append(actions);
  const manage=document.createElement('td'),controls=document.createElement('div');
  controls.className='grid-manage-actions';
  const attendanceSelect=document.createElement('select');
  attendanceSelect.className='grid-attendance-select';
  attendanceSelect.setAttribute('aria-label',`Change attendance status for ${delegate.name}`);
  for(const [value,label] of [['registered','Yet to arrive'],['participated','Participated']]){
    const option=document.createElement('option');option.value=value;option.textContent=label;attendanceSelect.append(option);
  }
  let savedStatus=delegate.checkedInAt?'participated':'registered';
  attendanceSelect.value=savedStatus;
  const removeButton=document.createElement('button');removeButton.type='button';removeButton.className='grid-delete-btn';removeButton.textContent='Delete delegate';
  removeButton.setAttribute('aria-label',`Delete delegate ${delegate.name}`);
  const endpoint=`/api/admin/council/${encodeURIComponent(delegate._id)}`;
  function disableControls(disabled){attendanceSelect.disabled=removeButton.disabled=disabled;}
  attendanceSelect.addEventListener('change',async()=>{
    const chosen=attendanceSelect.value;
    const label=chosen==='participated'?'Participated':'Yet to arrive';
    if(chosen===savedStatus)return;
    if(!window.confirm(`Change ${delegate.name}'s attendance to ${label}?`)){attendanceSelect.value=savedStatus;return;}
    disableControls(true);
    try{
      await mutate(endpoint+'/attendance',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({status:chosen})},`Attendance updated: ${delegate.name} — ${label}.`);
      savedStatus=chosen;
    }catch(error){attendanceSelect.value=savedStatus;status.textContent=error.message;}
    finally{disableControls(false);}
  });
  removeButton.addEventListener('click',async()=>{
    if(!window.confirm(`Permanently delete ${delegate.name}'s registration and attendance? Their entry QR will no longer work. This cannot be undone.`))return;
    disableControls(true);
    try{await mutate(endpoint,{method:'DELETE'},`Deleted delegate: ${delegate.name}.`);}
    catch(error){status.textContent=error.message;}
    finally{disableControls(false);}
  });
  controls.append(attendanceSelect,removeButton);manage.append(controls);
  row.append(attendance,action,manage);return row;
}

async function setupOrganizer() {
  document.body.classList.add('organizer-view');
  $('subtitle').textContent = 'Organizer view';
  $('organizer').hidden = false;
  setupPosterDialog();
  const status = $('list-status');
  const list = $('delegate-list');
  const previous = $('previous-page');
  const next = $('next-page');
  const history = [''];
  let nextCursor;
  let lastList;
  let loading=false,mutationPending=false,pollTask;

  async function load(cursor) {
    const query = new URLSearchParams();
    if (cursor) query.set('after', cursor);
    const { items, next: after } = await request(`/api/admin/council?${query}`);
    const signature=JSON.stringify(items);
    if(signature!==lastList){list.replaceChildren(...items.map(delegate => delegateRow(delegate, status, mutate)));lastList=signature;}
    nextCursor = after;
    status.textContent = items.length ? '' : 'No delegates registered yet.';
  }

  async function mutate(url,options,message){
    if(mutationPending||(loading&&!pollTask))throw new Error('Please wait for the delegate list to finish loading.');
    mutationPending=true;
    previous.disabled=next.disabled=true;
    try{
      if(pollTask)await pollTask;
      loading=true;
      status.textContent='Saving delegate changes…';
      await request(url,options);
      try{
        await load(history.at(-1));
        // If deletion emptied the final page, return to the preceding page.
        while(!list.children.length&&history.length>1){
          history.pop();await load(history.at(-1));
        }
        status.textContent=message;
      }catch(error){lastList=undefined;status.textContent='Change saved. The list will refresh shortly.';}
    }finally{
      loading=false;mutationPending=false;
      previous.disabled=history.length<2;next.disabled=!nextCursor;
    }
  }

  async function changePage(direction) {
    if(loading||mutationPending)return;loading=true;
    previous.disabled = next.disabled = true;
    try {
      const cursor = direction === 'next' ? nextCursor : history.at(-2);
      await load(cursor);
      if (direction === 'next') history.push(cursor);
      else history.pop();
    } catch (error) {
      status.textContent = error.message;
    } finally {
      loading=false;
      previous.disabled = history.length < 2;
      next.disabled = !nextCursor;
    }
  }

  status.textContent = 'Loading registrations…';
  try {
    await load('');
    $('qr-panel').hidden = false;
    $('delegate-grid').hidden = false;
    $('delegate-export').hidden = false;
    $('bulk-print-panel').hidden=false;
    const badgeButton=$('download-all-badges');badgeButton.addEventListener('click',()=>void exportAllBadges(badgeButton,$('badge-export-status')));
    for(const [id,participants] of [['export-registered-pdf',false],['export-participants-pdf',true]]){
      const button=$(id);button.addEventListener('click',()=>void exportDelegatePdf(participants,button,status));
    }
    $('pagination').hidden = false;
    previous.disabled = true;
    next.disabled = !nextCursor;
    previous.addEventListener('click', () => changePage('previous'));
    next.addEventListener('click', () => changePage('next'));
    void setupReceptionAccess();
    void setupPresentationAccess();
    setInterval(()=>{
      if(document.hidden||loading||mutationPending)return;
      loading=true;
      pollTask=(async()=>{try{await load(history.at(-1));if(!mutationPending)next.disabled=!nextCursor;}catch(error){status.textContent=error.message;}finally{loading=false;pollTask=undefined;}})();
    },5000);
  } catch (error) {
    status.textContent = error.message;
  }
}

const view=new URLSearchParams(location.search).get('view');
if(view==='delegates')setupOrganizer();
else if(view==='reception')setupReceptionPage();
else if(view==='dashboard')setupAttendanceScreen();
else setupRegistration();


function omanTime(value){return new Intl.DateTimeFormat('en-GB',{hour:'2-digit',minute:'2-digit',second:'2-digit',timeZone:'Asia/Muscat'}).format(new Date(value));}
async function setupReceptionAccess() {
  const panel=$('access-panel'),status=$('access-status'),generate=$('generate-access'),revoke=$('revoke-access');
  let configured=false;
  function update(value){configured=value;generate.textContent=value?'Reset access code':'Generate access code';revoke.hidden=!value;}
  async function copy(value){try{await navigator.clipboard.writeText(value);status.textContent='Access code copied.';}catch{status.textContent='Copy the displayed code manually.';}}
  try{
    update((await request('/api/admin/council/reception-access')).configured);panel.hidden=false;
    generate.onclick=async()=>{
      if(configured&&!confirm('Reset the reception access code and sign out existing reception devices?'))return;
      generate.disabled=true;revoke.disabled=true;
      try{
        const result=await request('/api/admin/council/reception-access',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
        $('access-code').textContent=result.code;$('access-code-panel').hidden=false;update(true);status.textContent='Access code generated.';
      }catch(error){status.textContent=error.message;}finally{generate.disabled=false;revoke.disabled=false;}
    };
    revoke.onclick=async()=>{
      if(!confirm('Revoke reception access and sign out all reception devices?'))return;generate.disabled=true;revoke.disabled=true;
      try{await request('/api/admin/council/reception-access',{method:'DELETE'});$('access-code').textContent='';$('access-code-panel').hidden=true;update(false);status.textContent='Reception access revoked.';}catch(error){status.textContent=error.message;}finally{generate.disabled=false;revoke.disabled=false;}
    };
    $('copy-access-code').onclick=()=>copy($('access-code').textContent);
  }catch(error){status.textContent=error.message;}
}

async function setupPresentationAccess(){
  const endpoint='/api/admin/council/presentation-access';
  const panel=$('presentation-access-panel'),status=$('presentation-access-status'),generate=$('generate-presentation'),revoke=$('revoke-presentation'),link=$('presentation-link'),linkPanel=$('presentation-link-panel');
  let configured=false;
  function update(value){configured=value;generate.textContent=value?'Reset screen link':'Generate screen link';revoke.hidden=!value;}
  function clear(){link.value='';$('open-presentation').removeAttribute('href');linkPanel.hidden=true;}
  try{
    update((await request(endpoint)).configured);panel.hidden=false;
    generate.onclick=async()=>{
      if(configured&&!confirm('Reset the private presentation link? Existing shared links will stop showing delegate names.'))return;
      generate.disabled=revoke.disabled=true;
      try{
        const {key}=await request(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
        const url=new URL('/annual-council?view=dashboard',location.origin);url.hash='screen='+key;
        link.value=url.href;$('open-presentation').href=url.href;linkPanel.hidden=false;update(true);status.textContent='Screen link created. Share it privately with the event display team.';
      }catch(error){status.textContent=error.message;}finally{generate.disabled=revoke.disabled=false;}
    };
    revoke.onclick=async()=>{
      if(!confirm('Revoke the shared presentation link and stop names on non-owner screens?'))return;
      generate.disabled=revoke.disabled=true;
      try{await request(endpoint,{method:'DELETE'});clear();update(false);status.textContent='Shared screen link revoked.';}
      catch(error){status.textContent=error.message;}finally{generate.disabled=revoke.disabled=false;}
    };
    $('copy-presentation').onclick=async()=>{
      try{await navigator.clipboard.writeText(link.value);status.textContent='Screen link copied.';}
      catch{link.select();status.textContent='Copy the selected link manually.';}
    };
  }catch(error){status.textContent=error.message;panel.hidden=false;}
}

async function setupReceptionPage(){
  document.body.classList.add('reception-view');$('subtitle').textContent='Reception scanner';$('reception').hidden=false;
  const login=$('reception-login'),scanner=$('scanner'),loading=$('reception-loading'),video=$('reception-video'),camera=$('reception-camera'),status=$('reception-status');
  const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d',{willReadFrequently:true});
  let stream,frame,busy=false,starting=false,imageProcessing=false,detector,previousFrame=0,scanGeneration=0;
  const upload=$('reception-upload');
  const updateControls=()=>{camera.disabled=starting||busy||imageProcessing;upload.disabled=starting||busy||imageProcessing;};
  const api='/api/council/reception';
  function show(kind,title,name='',info=''){
    $('scan-result').className='scan-result '+kind;$('scan-icon').textContent=({approved:'✓',already_in:'!',denied:'×',checking:'…',error:'!',ready:'QR'})[kind]||'QR';
    $('scan-title').textContent=title;$('scan-name').textContent=name;$('scan-info').textContent=info;
  }
  function stop(){
    scanGeneration++;cancelAnimationFrame(frame);stream?.getTracks().forEach(t=>t.stop());stream=undefined;video.srcObject=null;$('camera-wrap').hidden=true;camera.textContent='Start camera';
  }
  async function decode(source,width,height,limit=850){
    if(!width||!height)return '';
    if(detector){try{const found=await detector.detect(source);return found[0]?.rawValue||'';}catch{detector=undefined;}}
    const scale=Math.min(1,limit/Math.max(width,height));canvas.width=Math.max(1,Math.round(width*scale));canvas.height=Math.max(1,Math.round(height*scale));
    ctx.drawImage(source,0,0,canvas.width,canvas.height);const pixels=ctx.getImageData(0,0,canvas.width,canvas.height);
    return window.jsQR(pixels.data,pixels.width,pixels.height,{inversionAttempts:'dontInvert'})?.data||'';
  }
  function showLogin(message){
    stop();scanner.hidden=true;login.hidden=false;loading.hidden=true;
    $('reception-login-status').textContent=message||'';
  }
  async function activate(session){
    if(!session.signedIn){showLogin();return;}
    login.hidden=true;loading.hidden=false;loading.textContent='Loading QR scanner…';
    try{await loadQr();try{if('BarcodeDetector'in window&&(!BarcodeDetector.getSupportedFormats||(await BarcodeDetector.getSupportedFormats()).includes('qr_code')))detector=new BarcodeDetector({formats:['qr_code']});}catch{}
      loading.hidden=true;scanner.hidden=false;$('reception-logout').hidden=!!session.owner;
      show('ready','READY TO SCAN','Point the camera at the QR on the printed delegate poster.');
    }catch(error){loading.textContent=error.message;}
  }
  async function checkToken(value){
    if(busy)return;
    busy=true;
    // Release the physical camera immediately and preserve the result until
    // reception explicitly starts another scan. Never scan continuously.
    stop();updateControls();status.textContent='Camera closed. Verifying QR…';
    show('checking','CHECKING QR','Verifying registration…');
    try{
      // No separate verification/check-in click. A successful response is already recorded in MongoDB.
      const data=await request(api+'/check-in',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:value})});
      if(data.status==='approved'||data.status==='already_in'){
        const location=[data.zone&&'Zone: '+data.zone,data.sector&&'Sector: '+data.sector,data.unit&&'Unit: '+data.unit].filter(Boolean).join(' · ');
        const detail=(data.checkedInAt?'Checked in at '+omanTime(data.checkedInAt)+' Oman time. ':'')+location;
        show(data.status,data.status==='approved'?'APPROVED · CHECKED IN':'ALREADY IN',data.name,detail);
      }else show('denied','ACCESS DENIED',data.message||'Invalid entry QR.','No participation has been recorded.');
    }catch(error){
      if(error.status===401){showLogin('Reception session expired. Enter your access code to continue.');}
      else show('error','UNABLE TO VERIFY','Network or server error. Present the QR again.','Do not allow entry until the registration is confirmed.');
    }finally{
      busy=false;camera.textContent='Scan next delegate';updateControls();
      status.textContent='Camera closed. Tap Scan next delegate when ready.';
    }
  }
  async function loop(now,generation){
    if(!stream||generation!==scanGeneration)return;
    if(!busy&&video.readyState>=2&&now-previousFrame>=140){
      previousFrame=now;
      try{
        const value=await decode(video,video.videoWidth,video.videoHeight);
        if(!stream||generation!==scanGeneration)return;
        if(value){await checkToken(value);return;}
      }catch{status.textContent='Camera image could not be decoded. Try repositioning the QR code.';}
    }
    if(stream&&generation===scanGeneration)frame=requestAnimationFrame(n=>void loop(n,generation));
  }
  camera.onclick=async()=>{
    if(busy||starting||imageProcessing)return;
    if(stream){stop();status.textContent='Camera closed. Tap Start camera when ready.';return;}
    if(!navigator.mediaDevices?.getUserMedia){status.textContent='Camera unavailable. Use Scan QR image instead.';return;}
    starting=true;updateControls();const generation=++scanGeneration;
    try{
      const opened=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:720}},audio:false});
      if(generation!==scanGeneration){opened.getTracks().forEach(t=>t.stop());return;}
      stream=opened;video.srcObject=stream;$('camera-wrap').hidden=false;await video.play();
      if(generation!==scanGeneration)return;
      previousFrame=0;camera.textContent='Stop camera';
      show('ready','READY TO SCAN','Point the camera at the QR on the printed delegate poster.');
      status.textContent='Camera will close automatically as soon as the QR is detected.';
      frame=requestAnimationFrame(n=>void loop(n,generation));
    }catch{stop();status.textContent='Camera access unavailable. Allow camera permissions or use Scan QR image.';}finally{starting=false;updateControls();}
  };
  upload.onclick=()=>{if(!busy&&!starting&&!imageProcessing)$('reception-image').click();};
  $('reception-image').onchange=async event=>{
    const file=event.target.files[0];event.target.value='';if(!file||busy||starting||imageProcessing)return;
    imageProcessing=true;stop();updateControls();const url=URL.createObjectURL(file);
    try{const image=new Image();image.src=url;await image.decode();const token=await decode(image,image.naturalWidth,image.naturalHeight,1400);
      if(token)await checkToken(token);else show('denied','QR NOT READABLE','Use a clear photo of the QR code.','No participation has been recorded.');
    }catch{show('error','IMAGE UNAVAILABLE','Choose a clear JPEG or PNG image.');}finally{URL.revokeObjectURL(url);imageProcessing=false;camera.textContent='Scan next delegate';updateControls();status.textContent='Camera closed. Tap Scan next delegate when ready.';}
  };
  login.onsubmit=async event=>{
    event.preventDefault();$('reception-signin').disabled=true;$('reception-login-status').textContent='Signing in…';
    try{const session=await request(api+'/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code:$('reception-code').value})});login.reset();await activate(session);}catch(error){$('reception-login-status').textContent=error.message;}finally{$('reception-signin').disabled=false;}
  };
  $('reception-logout').onclick=async()=>{try{await request(api+'/logout',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});showLogin('Signed out.');}catch(error){status.textContent=error.message;}};
  window.addEventListener('pagehide',stop);
  try{await activate(await request(api+'/me'));}catch(error){loading.textContent=error.message+' — refresh to try again.';}
}

function renderZoneChart(zones,format){
  const chart=$('zone-chart'),fragment=document.createDocumentFragment();
  for(const zone of zones){
    if(zone.zone==='Other / unassigned')continue;
    const rate=zone.registered?Math.min(100,Math.round(zone.participated*100/zone.registered)):0;
    const node=document.createElement('article');node.className='zone-node';
    node.setAttribute('aria-label',zone.zone+': '+format.format(zone.participated)+' participated out of '+format.format(zone.registered)+' registered');
    const head=document.createElement('div');head.className='zone-node-head';
    const name=document.createElement('h3');name.className='zone-name';name.textContent=zone.zone;
    const percentage=document.createElement('span');percentage.className='zone-rate';percentage.textContent=rate+'%';head.append(name,percentage);
    const line=document.createElement('div');line.className='zone-line';
    const track=document.createElement('div');track.className='zone-track';track.setAttribute('role','progressbar');
    track.setAttribute('aria-label',zone.zone+' attendance percentage');track.setAttribute('aria-valuemin','0');track.setAttribute('aria-valuemax','100');track.setAttribute('aria-valuenow',String(rate));
    const bar=document.createElement('div');bar.className='zone-bar';bar.style.width=rate+'%';track.append(bar);
    const count=document.createElement('div');count.className='zone-count';
    const participated=document.createElement('strong');participated.textContent=format.format(zone.participated);
    const registered=document.createElement('span');registered.textContent='/ '+format.format(zone.registered);
    count.append(participated,registered);line.append(track,count);node.append(head,line);fragment.append(node);
  }
  chart.replaceChildren(fragment);
}
// The public view continues to expose only aggregate totals. The roster is
// fetched only with owner authentication or the independent screen credential.
function setupNameSlideshow(){
  const graph=[$('graph-heading'),$('graph-metrics'),$('graph-zones')],slide=$('name-slide'),grid=$('name-slide-grid');
  const controls=$('slideshow-controls'),pause=$('slideshow-pause'),next=$('slideshow-next');
  const key=new URLSearchParams(location.hash.slice(1)).get('screen')||'';
  const graphDuration=15000,nameDuration=8000,refreshInterval=10000;
  let latest=[],cycle=[],cursor=0,shownFrom=0,mode='graph',paused=false,timer,authorized=false,rosterTask,startingCycle=false,stopped=false;
  const pageSize=()=>window.innerWidth>1000?(window.innerHeight<650?9:12):window.innerWidth>600?8:4;
  const clearTimer=()=>{if(timer!==undefined)clearTimeout(timer);timer=undefined;};
  function schedule(delay){clearTimer();if(authorized&&latest.length&&!paused&&!document.hidden)timer=setTimeout(()=>void advance(),delay);}
  function showGraph(){
    mode='graph';cycle=[];cursor=0;shownFrom=0;
    for(const item of graph)item.hidden=false;slide.hidden=true;grid.replaceChildren();
    schedule(graphDuration);
  }
  function showNames(start=cursor){
    if(!cycle.length||start>=cycle.length){showGraph();return;}
    mode='names';shownFrom=start;const end=Math.min(start+pageSize(),cycle.length);
    const fragment=document.createDocumentFragment();
    for(const row of cycle.slice(start,end)){
      const card=document.createElement('article');card.className='name-card';
      const name=document.createElement('strong');name.className='name-card-name'+(row.name.length>70?' very-long-name':row.name.length>42?' long-name':'');name.textContent=row.name;
      const zone=document.createElement('span');zone.className='name-card-zone';zone.textContent=row.zone;
      card.append(name,zone);fragment.append(card);
    }
    grid.replaceChildren(fragment);
    $('name-slide-count').textContent=`${cycle.length} checked in`;
    $('name-slide-page').textContent=`Delegates ${start+1}–${end} of ${cycle.length}`;
    for(const item of graph)item.hidden=true;slide.hidden=false;
    cursor=end;schedule(nameDuration);
  }
  async function advance(manual=false){
    if(!authorized||!latest.length){showGraph();return;}
    if(mode==='graph'){
      if(startingCycle)return;
      startingCycle=true;clearTimer();
      try{
        // Refresh just before the first name slide, so a scan during the
        // graph interval is included in the next arrival-ordered cycle.
        await refreshRoster();
        if(!authorized||!latest.length||document.hidden){showGraph();return;}
        if(paused&&!manual)return;
        cycle=latest.slice();cursor=0;showNames();
      }finally{startingCycle=false;}
    }else if(cursor>=cycle.length)showGraph();else showNames();
  }
  function disable(){
    authorized=false;latest=[];cycle=[];paused=false;pause.textContent='Pause slides';pause.setAttribute('aria-pressed','false');
    controls.hidden=true;showGraph();
  }
  function removed(before,after){
    const counts=new Map();
    for(const row of after){const k=JSON.stringify([row.name,row.zone]);counts.set(k,(counts.get(k)||0)+1);}
    for(const row of before){const k=JSON.stringify([row.name,row.zone]);const n=counts.get(k)||0;if(!n)return true;counts.set(k,n-1);}
    return false;
  }
  function refreshRoster(){
    if(stopped)return Promise.resolve();
    if(rosterTask)return rosterTask;
    rosterTask=(async()=>{
      const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),7000);
      try{
        const body=await request('/api/council/presentation',{headers:key?{'X-Council-Screen-Key':key}:{},signal:controller.signal});
        if(!Array.isArray(body.items)||body.items.some(d=>typeof d.name!=='string'||typeof d.zone!=='string'))throw new Error('Invalid roster');
        const previouslyAuthorized=authorized,wasEmpty=!latest.length;
        const hasRemoved=removed(cycle,body.items);
        latest=body.items;authorized=true;controls.hidden=!latest.length;
        if(!latest.length){showGraph();return;}
        if(!previouslyAuthorized||wasEmpty||hasRemoved)showGraph();
        // New arrivals are included in the next complete cycle;
        // don't restart for every check-in, or later names may never be shown.
        // Reset or deleted check-ins are discarded immediately when refreshed.
      }catch(error){disable();if(error.status===401)stopped=true;}
      finally{clearTimeout(timeout);rosterTask=undefined;}
    })();
    return rosterTask;
  }
  pause.onclick=()=>{
    paused=!paused;pause.textContent=paused?'Resume slides':'Pause slides';pause.setAttribute('aria-pressed',String(paused));
    if(paused)clearTimer();else schedule(mode==='graph'?graphDuration:nameDuration);
  };
  next.onclick=()=>void advance(true);
  window.addEventListener('resize',()=>{if(mode==='names')showNames(shownFrom);});
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden){clearTimer();return;}
    // Revalidate access before showing the names again after the tab resumes.
    if(authorized)showGraph();void refreshRoster();
  });
  void refreshRoster();setInterval(()=>{if(!document.hidden)void refreshRoster();},refreshInterval);
}
function setupAttendanceScreen(){
  document.body.classList.add('dashboard-view');$('attendance-screen').hidden=false;
  document.title='Annual Council · Live Attendance';const display=$('attendance-screen');
  setupNameSlideshow();
  const format=new Intl.NumberFormat('en-GB');let loading=false,zoneSignature='';
  async function refresh(){
    if(loading)return;loading=true;
    try{
      const totals=await request('/api/council/totals');
      if(!Number.isInteger(totals.registered)||!Number.isInteger(totals.participated))throw new Error('Invalid totals');
      if(!Array.isArray(totals.zones)||totals.zones.some(z=>typeof z.zone!=='string'||!Number.isInteger(z.registered)||!Number.isInteger(z.participated)))throw new Error('Invalid zone data');
      const nextSignature=JSON.stringify(totals.zones);
      if(nextSignature!==zoneSignature){renderZoneChart(totals.zones,format);zoneSignature=nextSignature;}
      const r=totals.registered,p=totals.participated,percent=r?Math.min(100,Math.round(100*p/r)):0;
      $('screen-registered').textContent=format.format(r);$('screen-participated').textContent=format.format(p);
      $('screen-remaining').textContent=format.format(Math.max(0,r-p));$('screen-percent').textContent=percent+'%';
      $('screen-bar').style.setProperty('--attendance',percent+'%');$('screen-track').setAttribute('aria-valuenow',String(percent));
      $('live-label').textContent='LIVE';display.classList.remove('stale');$('screen-updated').textContent='Updated '+omanTime(totals.updatedAt)+' Oman time';
    }catch{$('live-label').textContent='RECONNECTING';display.classList.add('stale');$('screen-updated').textContent='Connection interrupted · showing last available counts';}finally{loading=false;}
  }
  $('fullscreen').onclick=async()=>{try{
    if(document.fullscreenElement){await document.exitFullscreen();}else if(document.documentElement.requestFullscreen){await document.documentElement.requestFullscreen();}
    else $('fullscreen').textContent='Use browser full screen';
  }catch{$('fullscreen').textContent='Use browser full screen';}};
  document.addEventListener('fullscreenchange',()=>{$('fullscreen').textContent=document.fullscreenElement?'Exit full screen':'Full screen';});
  void refresh();setInterval(refresh,3000);document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refresh();});
}
