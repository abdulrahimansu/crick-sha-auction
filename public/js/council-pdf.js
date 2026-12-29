// Council-only print PDFs; artwork is rendered at print resolution and embedded
// locally. No photographs are requested for the aggregate delegate reports.
const encoder = new TextEncoder();
const jpeg = canvas => new Promise((resolve,reject)=>canvas.toBlob(async blob=>{
  try { if(!blob)throw new Error('Unable to create the PDF page.');resolve(new Uint8Array(await blob.arrayBuffer())); }
  catch(error){reject(error);}
},'image/jpeg',.96));
function pdfFromImages(pages,ptW,ptH) {
  if(!pages.length)throw new Error('No pages to export.');
  const chunks=[],offsets=[];let length=0;
  const push=value=>{const chunk=typeof value==='string'?encoder.encode(value):value;chunks.push(chunk);length+=chunk.length;};
  const obj=(id,body)=>{offsets[id]=length;push(id+' 0 obj\n');push(body);push('\nendobj\n');};
  push('%PDF-1.4\n');obj(1,'<< /Type /Catalog /Pages 2 0 R >>');
  obj(2,'<< /Type /Pages /Kids ['+pages.map((_,i)=>(3+i*3)+' 0 R').join(' ')+'] /Count '+pages.length+' >>');
  pages.forEach((page,i)=>{
    const id=3+i*3;
    obj(id,'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 '+ptW+' '+ptH+'] /Resources << /XObject << /Im'+i+' '+(id+2)+' 0 R >> >> /Contents '+(id+1)+' 0 R >>');
    const stream='q '+ptW+' 0 0 '+ptH+' 0 0 cm /Im'+i+' Do Q';
    obj(id+1,'<< /Length '+encoder.encode(stream).length+' >>\nstream\n'+stream+'\nendstream');
    offsets[id+2]=length;push((id+2)+' 0 obj\n<< /Type /XObject /Subtype /Image /Width '+page.width+' /Height '+page.height+' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '+page.bytes.length+' >>\nstream\n');push(page.bytes);push('\nendstream\nendobj\n');
  });
  const count=3+pages.length*3,xref=length;
  push('xref\n0 '+count+'\n0000000000 65535 f \n');
  for(let id=1;id<count;id++)push(String(offsets[id]).padStart(10,'0')+' 00000 n \n');
  push('trailer\n<< /Size '+count+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n');
  return new Blob(chunks,{type:'application/pdf'});
}
export async function pdfFromCanvases(pages,landscape=false) {
  const images=await Promise.all(pages.map(async canvas=>({width:canvas.width,height:canvas.height,bytes:await jpeg(canvas)})));
  return pdfFromImages(images,landscape?841.89:595.28,landscape?595.28:841.89);
}
// 90 x 135 mm trim size at ~300 dpi, one delegate per page. A narrow
// white safety margin keeps all existing artwork and the QR clear of trimming.
const BADGE_W=1063,BADGE_H=1594,BADGE_SAFE=24;
async function badgeImage(poster){
  let image,url;
  try{
    if(typeof createImageBitmap==='function')image=await createImageBitmap(poster);
    else{url=URL.createObjectURL(poster);image=new Image();image.src=url;await image.decode();}
    const w=image.naturalWidth||image.width,h=image.naturalHeight||image.height;
    const canvas=document.createElement('canvas');canvas.width=BADGE_W;canvas.height=BADGE_H;
    const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,BADGE_W,BADGE_H);
    const scale=Math.min((BADGE_W-2*BADGE_SAFE)/w,(BADGE_H-2*BADGE_SAFE)/h);
    ctx.drawImage(image,(BADGE_W-w*scale)/2,(BADGE_H-h*scale)/2,w*scale,h*scale);
    const bytes=await jpeg(canvas);canvas.width=canvas.height=1;
    return {width:BADGE_W,height:BADGE_H,bytes};
  }finally{image?.close?.();if(url)URL.revokeObjectURL(url);}
}
export async function badgeBatchPdf(count,makePoster,onProgress=()=>{}){
  if(!Number.isInteger(count)||count<1)throw new Error('No delegates to print.');
  const pages=[];
  for(let i=0;i<count;i++){
    onProgress(i+1,count);
    // Keep only encoded pages in memory, not all original poster canvases.
    pages.push(await badgeImage(await makePoster(i)));
  }
  return pdfFromImages(pages,90*72/25.4,135*72/25.4);
}
export async function posterPdf(poster) {
  const url=URL.createObjectURL(poster);
  try{
    const image=new Image();image.src=url;await image.decode();
    const canvas=document.createElement('canvas');canvas.width=1240;canvas.height=1754;
    const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
    const scale=Math.min((canvas.width-72)/image.naturalWidth,(canvas.height-72)/image.naturalHeight);
    const w=image.naturalWidth*scale,h=image.naturalHeight*scale;ctx.drawImage(image,(canvas.width-w)/2,(canvas.height-h)/2,w,h);
    return await pdfFromCanvases([canvas]);
  }finally{URL.revokeObjectURL(url);}
}
const dateFormat=new Intl.DateTimeFormat('en-GB',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Muscat'});
const date=value=>value&&Number.isFinite(+new Date(value))?dateFormat.format(new Date(value)):'—';
export async function delegateReportPdf(rows,emblem,participatedOnly) {
  await emblem.decode();
  const pages=[],width=1684,height=1191,margin=45,rowHeight=42,pageSize=21;
  const cols=[['No.',48],['Name',285],['Zone',138],['Sector',190],['Unit',160],['Phone',180],['Attendance',180],['Registered (Oman)',206],['Check-in (Oman)',207]];
  const title=participatedOnly?'Participated delegates':'Registered delegates';
  const totalPages=Math.max(1,Math.ceil(rows.length/pageSize));
  for(let page=0;page<totalPages;page++){
    const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;const ctx=canvas.getContext('2d');pages.push(canvas);
    ctx.fillStyle='#fff';ctx.fillRect(0,0,width,height);
    ctx.drawImage(emblem,margin,30,120,120);
    ctx.textAlign='left';ctx.textBaseline='middle';
    ctx.fillStyle='#123c36';ctx.font='700 31px system-ui';ctx.fillText('KCF OMAN NATIONAL COMMITTEE',185,53);
    ctx.font='600 40px Georgia';ctx.fillText('Annual Council · '+title,185,96,width-260);
    ctx.fillStyle='#527269';ctx.font='500 20px system-ui';ctx.fillText('15 January 2027 · Crowne Plaza  |  Total: '+rows.length,185,135);
    ctx.fillStyle='#16574b';ctx.fillRect(margin,166,width-margin*2,43);
    ctx.font='700 17px system-ui';ctx.fillStyle='#fff';let x=margin;
    for(const [label,w] of cols){ctx.fillText(label,x+7,187,w-14);x+=w;}
    const slice=rows.slice(page*pageSize,(page+1)*pageSize);
    if(!slice.length){ctx.font='500 22px system-ui';ctx.fillStyle='#527269';ctx.fillText('No delegates found.',margin+8,238);}
    slice.forEach((d,i)=>{
      const y=209+i*rowHeight;
      if(i%2===0){ctx.fillStyle='#f1f6f1';ctx.fillRect(margin,y,width-margin*2,rowHeight);}
      ctx.strokeStyle='#dce6df';ctx.beginPath();ctx.moveTo(margin,y+rowHeight);ctx.lineTo(width-margin,y+rowHeight);ctx.stroke();
      const values=[page*pageSize+i+1,d.name,d.zone,d.sector,d.unit,d.phone,d.checkedInAt?'Participated':'Yet to arrive',date(d.registeredAt),date(d.checkedInAt)];
      x=margin;ctx.font='500 18px system-ui';
      values.forEach((value,j)=>{ctx.fillStyle=j===6&&d.checkedInAt?'#14673d':'#17382f';ctx.fillText(String(value??'—'),x+7,y+rowHeight/2,cols[j][1]-14);x+=cols[j][1];});
    });
    ctx.fillStyle='#527269';ctx.font='500 18px system-ui';ctx.fillText('Generated '+date(new Date())+' Oman time',margin,height-45);
    ctx.textAlign='right';ctx.fillText('Page '+(page+1)+' / '+totalPages,width-margin,height-45);
  }
  return pdfFromCanvases(pages,true);
}
