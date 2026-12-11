const tabs = ['Overview', 'Draw Setup', 'Teams & Squads', 'League Fixtures', 'Match Results', 'Points Table', 'Knockout Bracket', 'Tournament Champion'];
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]);
const overs = balls => `${Math.floor(balls / 6)}.${balls % 6}`;
const action = (name, text, value = '', disabled = false) =>
  `<button type="button" class="btn ${name === 'reset' ? 'rose' : 'subtle'}" data-tournament="${name}" data-value="${esc(value)}" ${disabled ? 'disabled' : ''}>${text}</button>`;

export function openTournament(dialog, roomId, request) {
  let model, tab = tabs[0], selected = Array(7).fill(''), busy = false, editing = '';
  const api = `/api/tournaments/${roomId}`;
  const team = id => model.teams.find(item => item.id === id);
  const name = id => team(id)?.name ?? 'Awaiting Opponent';
  const badge = id => {
    const t = team(id);
    if (!t) return '';
    const initials = t.name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase();
    if (/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$|^https:\/\//.test(t.logo))
      return `<img class="tm-logo" src="${esc(t.logo)}" alt="">`;
    return `<span class="team-logo" style="--team:${/^#[0-9a-f]{6}$/i.test(t.color) ? t.color : '#7962a9'}">${esc(initials)}</span>`;
  };
  const options = (ids, value, blank = 'Choose team') => `<option value="">${blank}</option>` +
    ids.filter(Boolean).map(id => `<option value="${esc(id)}" ${id === value ? 'selected' : ''}>${esc(name(id))}</option>`).join('');
  function shell(body) {
    dialog.innerHTML = `<header class="panel-head"><h2>Tournament Management · ${esc(model?.name || '')}</h2>
      ${action('close', 'Close')}</header><div class="dialog-content tm-content">
      <nav class="actions" aria-label="Tournament sections">${model ? tabs.map(item => action('tab', esc(item), item, item === tab)).join('') : ''}</nav>
      <p role="status" class="small muted" data-tm-status></p>${body}</div>`;
  }
  const status = text => { const el = dialog.querySelector('[data-tm-status]'); if (el) el.textContent = text; };
  const reload = async () => { model = await request(api); render(); };
  async function save(body) {
    if (busy) return;
    busy = true;
    dialog.querySelectorAll('button,input,select,textarea').forEach(el => { el.disabled = true; });
    status('Saving…');
    try { model = await request(api, { method: 'POST', body }); editing = ''; render(); status('Saved.'); }
    catch (error) {
      dialog.querySelectorAll('button,input,select,textarea').forEach(el => {
        if (el.getAttribute('data-tournament') !== 'tab' || el.dataset.value !== tab) el.disabled = false;
      });
      status(error.message);
    } finally { busy = false; }
  }
  const matchStatus = m => m.confirmed?.status || (m.live?.status === 'Finished' ? 'Awaiting confirmation' : m.live?.status ?? 'Upcoming');
  const link = m => {
    const url = new URL('/score', location.origin);
    url.searchParams.set('room', roomId);
    url.searchParams.set('match', m.matchId);
    if (m.scorerKey && !m.confirmed) url.hash = 'scorer=' + m.scorerKey;
    return esc(url.href);
  };
  const scoreLine = (m,i) => {
    const innings = m.confirmed?.innings?.[i];
    if (innings) return `${innings.runs}/${innings.wickets} (${overs(innings.balls)} ov)`;
    const live = m.live?.scores.find(score => score.team === name(m.teamIds[i]) && !score.superOver);
    return live ? `${live.runs}/${live.wickets} (${live.overs} ov)` : '';
  };
  const card = m => `<article class="panel tm-match"><strong class="match-number">${m.code}</strong> <strong>${esc(m.stage)}</strong>
    <p>${m.teamIds.map((id,i) => `<span>${badge(id)} ${esc(id ? name(id) : m.placeholders?.[i])} ${esc(scoreLine(m,i))}</span>`).join(' <b>VS</b> ')}</p>
    <p class="small muted">${m.confirmed?.tossWinner ? 'Toss · ' + esc(name(m.confirmed.tossWinner)) + ' · ' : ''}${m.confirmed?.battingFirst ? 'Batting first · ' + esc(name(m.confirmed.battingFirst)) : ''}</p>
    <p class="small muted">${esc(matchStatus(m))}${m.schedule ? ` · ${esc(m.schedule.date.replace('T',' '))} · ${esc(m.schedule.venue)} · ${m.schedule.overs} overs` : ''}</p>
    ${m.confirmed?.winner ? `<p>Winner · ${esc(name(m.confirmed.winner))}${m.confirmed.tieBreak ? ' (Super Over)' : ''}</p>` : ''}
    ${m.confirmed?.potm ? `<p>Player of the Match · ${esc(team(m.confirmed.winner)?.players.find(p => p.id === m.confirmed.potm)?.name)}</p>` : ''}
    <div class="actions">
      ${m.live && m.live.status !== 'Pending' ? `<a class="btn primary" target="_blank" rel="noopener" href="${link(m)}">${m.confirmed || !m.scorerKey || m.live.status === 'Finished' ? 'Open scorecard' : m.live.status === 'Live' ? 'Continue scoring' : 'Start match'}</a>` : ''}
      ${model.admin && !m.confirmed && ['Upcoming','Pending'].includes(m.live?.status) ? action('schedule', 'Schedule', m.code) : ''}
      ${model.admin && m.teamIds.every(Boolean) && m.live?.status !== 'Live' ? action('result', m.confirmed ? 'Correct result' : 'Enter result', m.code) : ''}
      ${model.admin && !m.confirmed && m.live?.status === 'Finished' ? action('scored', 'Confirm scored result', m.code) : ''}
    </div></article>`;
  const numbers = () => {
    const completed = model.matches.filter(m => m.confirmed).length;
    return `<div class="stat-grid">${[['Total teams',7],['Total matches',12],['League matches',7],['Knockout matches',5],
      ['Completed matches',completed],['Upcoming matches',model.matches.filter(m=>['Upcoming','Pending'].includes(m.live?.status)).length],
      ['Qualified teams',model.ranking.length ? 5 : 0],['Eliminated teams', model.ranking.length ? model.champion ? 5 :
        2 + model.matches.filter(m => ['M08','M09','M11'].includes(m.code) && m.confirmed?.winner).length : 0]]
      .map(([title,value]) => `<div class="stat"><div><strong>${value}</strong><span class="small muted">${title}</span></div></div>`).join('')}</div>`;
  };
  function draw() {
    if (model.draw.length) return `<ol>${model.draw.map(id=>`<li>${badge(id)} ${esc(name(id))}</li>`).join('')}</ol>`;
    if (!model.admin) return '<p>The draw is awaiting confirmation.</p>';
    return `<form data-tm-form="draw" class="form-grid">
      ${selected.map((id,i)=>`<details class="tm-chit"><summary>Chit ${i+1} · ${badge(id)} ${esc(id ? name(id) : 'Select team')}</summary>
        <div class="tm-chit-options">${action('chit', 'Clear choice', i + ':')}
          ${model.teams.filter(t=>t.id===id||!selected.includes(t.id)).map(t=>action('chit', `${badge(t.id)} ${esc(t.name)}`, i + ':' + t.id)).join('')}</div>
      </details>`).join('')}
      <label class="control">Ranking<select name="ranking"><option value="points" ${rankingMode==='points'?'selected':''}>Points followed by NRR</option><option value="nrr" ${rankingMode==='nrr'?'selected':''}>NRR only</option></select></label>
      <label class="control">Shortened matches in NRR<select name="shortenedRule">
        <option value="revised-allocation" ${shortenedRule==='revised-allocation'?'selected':''}>Use revised allocated overs</option>
        <option value="exclude" ${shortenedRule==='exclude'?'selected':''}>Exclude shortened matches</option>
      </select></label>
      <p class="wide">${selected.filter(Boolean).length} / 7 assigned</p><div class="actions wide">${action('resetDraw','Reset Selection')}
      <button class="btn primary" ${selected.filter(Boolean).length !== 7 ? 'disabled' : ''}>Confirm Draw &amp; Generate Fixtures</button></div></form>`;
  }
  function table() {
    const qualification = ['Semi-Final 1','Semi-Final 1','Qualifier','Quarter-Final','Quarter-Final','Eliminated','Eliminated'];
    const rows = model.ranking.length ? model.ranking.map(id => model.standings.find(row => row.teamId === id)) : model.standings;
    const final = model.matches.filter(m => m.stage === 'League' && m.confirmed).length === 7;
    return `<div class="table-wrap"><table><thead><tr><th>Rank</th><th>Team</th><th>P</th><th>W</th><th>L</th><th>Tie/NR</th><th>NRR</th><th>Points</th><th>Status</th></tr></thead>
      <tbody>${rows.map((row,i) => `<tr><td>${i+1}</td><td>${badge(row.teamId)} ${esc(name(row.teamId))}</td><td>${row.played}</td><td>${row.won}</td><td>${row.lost}</td><td>${row.tie}/${row.noResult}</td><td>${row.nrr.toFixed(3)}</td><td>${row.points}</td><td>${final ? qualification[i] : 'League in progress'}</td></tr>`).join('')}</tbody></table></div>
      ${final && !model.ranking.length && model.admin ? `<form data-tm-form="rank" class="form-grid">
        <p class="wide">Adjust the final order only to resolve an exact tie.</p>
        ${rows.map((row,i)=>`<label class="control">Rank ${i+1}<select name="rank${i}">${options(rows.map(r=>r.teamId),row.teamId)}</select></label>`).join('')}
        <label class="control wide">Tie decision or notes<input name="reason" maxlength="250"></label>
        <button class="btn primary wide">Confirm Rankings &amp; Start Knockout</button></form>` : ''}`;
  }
  function editor() {
    if (!editing) return '';
    const [kind,code] = editing.split(':');
    const m = model.matches.find(item => item.code === code);
    if (!m) return '';
    if (kind === 'schedule') return `<form data-tm-form="schedule" data-code="${code}" class="form-grid">
      <h3 class="wide">Schedule ${code}</h3>
      <label class="control">Date and time<input type="datetime-local" name="date" value="${esc(m.schedule?.date)}"></label>
      <label class="control">Venue<input name="venue" maxlength="100" value="${esc(m.schedule?.venue)}"></label>
      <label class="control">Allocated overs<input type="number" min="1" max="50" name="overs" value="${m.schedule?.overs ?? 10}" required></label>
      <button class="btn primary">Save schedule</button></form>`;
    const r = m.draft || m.confirmed || {};
    return `<form data-tm-form="result" data-code="${code}" class="form-grid"><h3 class="wide">${m.confirmed ? 'Correct' : 'Enter'} result · ${code}</h3>
      <label class="control">Result status<select name="status">${['Completed','Cancelled','No Result'].map(v=>`<option ${r.status===v?'selected':''}>${v}</option>`).join('')}</select></label>
      <label class="control">Toss winner<select name="tossWinner">${options(m.teamIds,r.tossWinner,'Not recorded')}</select></label>
      <label class="control">Batting first<select name="battingFirst">${options(m.teamIds,r.battingFirst,'Not recorded')}</select></label>
      <label class="control">Winner<select name="winner">${options(m.teamIds,r.winner,'Calculate from runs / tied')}</select></label>
      <label class="control">Player of the Match<select name="potm"><option value="">Select later</option>${m.teamIds.flatMap(id=>team(id)?.players || []).map(p=>`<option value="${esc(p.id)}" ${p.id===r.potm?'selected':''}>${esc(p.name)}</option>`).join('')}</select></label>
      <label><input type="checkbox" name="shortened" ${r.shortened?'checked':''}> Shortened match</label>
      <label><input type="checkbox" name="tieBreak" ${r.tieBreak?'checked':''}> Super Over decided the tie</label>
      ${m.teamIds.map((id,i)=>`<fieldset class="wide tm-innings"><legend>${esc(name(id))}</legend>
        ${[['runs','Runs',r.innings?.[i]?.runs],['wickets','Wickets lost',r.innings?.[i]?.wickets],['balls','Legal balls',r.innings?.[i]?.balls],
          ['overs','Allocated overs',r.innings?.[i]?.overs ?? (r.innings?.[i]?.allocatedBalls ? r.innings[i].allocatedBalls/6 : m.schedule?.overs ?? m.live?.overs ?? 10)]]
          .map(([key,label,value])=>`<label class="control">${label}<input type="number" min="${key==='overs'?1:0}" name="${key}${i}" value="${esc(value ?? 0)}"></label>`).join('')}</fieldset>`).join('')}
      ${m.confirmed ? '<label class="control wide">Correction reason<input name="reason" required maxlength="250"></label>' : '<button name="save" value="draft" class="btn subtle">Save draft</button>'}
      <button name="save" value="${m.confirmed?'correct':'confirm'}" class="btn primary">Confirm ${m.confirmed?'correction':'result'}</button></form>`;
  }
  const champion = () => model.champion ? `<section class="panel tm-match"><h2>🏆 ${badge(model.champion)} ${esc(name(model.champion))}</h2>
    <p>Runner-up · ${badge(model.runnerUp)} ${esc(name(model.runnerUp))}</p></section>` : '<p>The champion will appear after the Grand Final is confirmed.</p>';
  function bracketRows() {
    const matches = model.matches.filter(m=>m.stage!=='League');
    return matches.length ? matches : [
      ['M08','Quarter-Final','Rank 4','Rank 5'],['M09','Qualifier','Rank 3','Quarter-Final Winner'],
      ['M10','Semi-Final 1','Rank 1','Rank 2'],['M11','Semi-Final 2','Qualifier Winner','Semi-Final 1 Loser'],
      ['M12','Grand Final','Semi-Final 1 Winner','Semi-Final 2 Winner']
    ].map(([code,stage,a,b])=>({code,stage,teamIds:[null,null],placeholders:[a,b]}));
  }
  const bracket = () => {
    const bracketMatches = bracketRows();
    return `<div class="tm-bracket">${bracketMatches.map(m=>`<section class="tm-bracket-${m.code}">${card(m)}</section>`).join('')}
      <section class="tm-bracket-champion">${champion()}</section></div>${action('download','Download Bracket as Image')}`;
  };
  function download() {
    const canvas = document.createElement('canvas');
    canvas.width = 1200; canvas.height = 790;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#111226'; ctx.fillRect(0,0,1200,790);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 36px sans-serif'; ctx.fillText(model.name,40,60,1100);
    const stages = bracketRows();
    const coords = [[40,140],[340,140],[340,410],[630,140],[920,275]];
    ctx.strokeStyle='#9a8de2';ctx.lineWidth=3;
    for (const [a,b] of [[0,1],[1,3],[2,3],[2,4],[3,4]]) {
      const [x,y]=coords[a],[u,v]=coords[b];ctx.beginPath();ctx.moveTo(x+235,y+70);ctx.lineTo((x+235+u)/2,y+70);ctx.lineTo((x+235+u)/2,v+70);ctx.lineTo(u,v+70);ctx.stroke();
    }
    stages.forEach((m,i)=>{
      const [x,y]=coords[i];ctx.fillStyle=['#45347b','#225478','#11615b','#653460','#824e1d'][i];ctx.fillRect(x,y,235,138);
      ctx.fillStyle='#fff';ctx.font='bold 17px sans-serif';ctx.fillText(`${m.code} · ${m.stage}`,x+12,y+29,212);
      ctx.font='16px sans-serif';m.teamIds.forEach((id,j)=>ctx.fillText(`${id?name(id):m.placeholders[j]} ${scoreLine(m,j)}`,x+12,y+67+j*35,212));
    });
    ctx.fillStyle='#ffe39f';ctx.font='bold 28px sans-serif';ctx.fillText(model.champion?`Champion · ${name(model.champion)}`:'Champion · Awaiting Grand Final',40,690,1100);
    if(model.runnerUp)ctx.fillText(`Runner-up · ${name(model.runnerUp)}`,40,738,1100);
    canvas.toBlob(blob=>{if(!blob)return;const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='tournament-bracket.png';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);});
  }
  function render() {
    const matches = model.matches.filter(m => m.stage === 'League');
    let html;
    switch (tab) {
      case 'Draw Setup': html=draw();break;
      case 'Teams & Squads': html=model.teams.map(t=>`<section class="panel tm-match"><h3>${badge(t.id)} ${esc(t.name)}</h3><p>${t.players.map(p=>esc(p.name)+(p.id===t.captain?' (C)':'')).join(' · ')}</p></section>`).join('');break;
      case 'League Fixtures': html=matches.map(card).join('') + (model.admin && model.status === 'League' && matches.length && matches.every(m=>['Upcoming','Pending'].includes(m.live?.status)) ?
        `<form data-tm-form="reorder"><label class="control">Match order by chit pair (one pair per line)<textarea name="order" rows="7">${matches.map(m=>m.positions.join('-')).join('\n')}</textarea></label><button class="btn primary">Save order</button></form>`:'');break;
      case 'Match Results': html=model.matches.map(card).join('');break;
      case 'Points Table': html=table();break;
      case 'Knockout Bracket': html=bracket();break;
      case 'Tournament Champion': html=champion();break;
      default: html=numbers()+`<p>Tournament status · ${esc(model.status)}</p>${action('refresh','Refresh scores')}`+
        (model.admin && model.draw.length ? action('reset','Reset Tournament') : '')+
        (model.audit?.length ? `<details><summary>Audit history</summary><ul>${model.audit.slice().reverse().map(a=>`<li>${esc(a.at)} · ${esc(a.actor)} · ${esc(a.action)} ${esc(a.code)} ${esc(a.reason)}</li>`).join('')}</ul></details>` : '');
    }
    shell(editor()+ (html || '<p>Confirm the draw to generate the fixtures.</p>'));
  }
  let rankingMode='points', shortenedRule='revised-allocation';
  function onChange(event) {
    if (event.target.name==='ranking') rankingMode=event.target.value;
    if (event.target.name==='shortenedRule') shortenedRule=event.target.value;

  }
  async function onClick(event) {
    const btn=event.target.closest('[data-tournament]');if(!btn||busy)return;
    const {tournament:act,value}=btn.dataset;
    if(act==='close')dialog.close();
    if(act==='tab'){tab=value;editing='';render();}
    if(act==='refresh')await reload().catch(error=>status(error.message));
    if(act==='chit'){const [i,id]=value.split(':');selected[Number(i)]=id;render();dialog.querySelector('[name="ranking"]').value=rankingMode;}
    if(act==='resetDraw'){selected=Array(7).fill('');render();dialog.querySelector('[name="ranking"]').value=rankingMode;}
    if(act==='schedule'||act==='result'){editing=act+':'+value;render();dialog.querySelector('form').scrollIntoView({block:'nearest'});}
    if(act==='scored'&&confirm(`Confirm result for ${value}?`))await save({action:'confirm',code:value,fromScore:true});
    if(act==='download')download();
    if(act==='reset'){const confirm=window.prompt('This removes tournament fixtures and results while keeping the auction and squads. Type RESET TOURNAMENT to continue.');if(confirm==='RESET TOURNAMENT')await save({action:'reset',confirm});}
  }
  async function onSubmit(event) {
    const form=event.target.closest('[data-tm-form]');if(!form)return;event.preventDefault();
    const f=new FormData(form), code=form.dataset.code;
    switch(form.dataset.tmForm){
      case 'draw': await save({action:'draw',draw:selected,rankingMode:f.get('ranking'),shortenedRule:f.get('shortenedRule')});break;
      case 'rank': await save({action:'rank',order:Array.from({length:7},(_,i)=>f.get('rank'+i)),reason:f.get('reason')});break;
      case 'reorder': await save({action:'reorder',order:f.get('order').trim().split(/\r?\n/).map(line=>line.split('-').map(Number))});break;
      case 'schedule': await save({action:'schedule',code,date:f.get('date'),venue:f.get('venue'),overs:Number(f.get('overs'))});break;
      case 'result': {
        const result=Object.fromEntries(f);result.tieBreak=f.has('tieBreak');result.shortened=f.has('shortened');result.innings=[0,1].map(i=>Object.fromEntries(['runs','wickets','balls','overs'].map(key=>[key,Number(f.get(key+i))])));
        const action=event.submitter?.value || 'draft';
        if(action!=='draft'&&!confirm(`Confirm the result for ${code}?`))return;
        await save({action,code,result,reason:f.get('reason')});break;
      }
    }
  }
  dialog.classList.add('tournament-dialog');
  dialog.addEventListener('click',onClick);dialog.addEventListener('change',onChange);dialog.addEventListener('submit',onSubmit);
  const refresh = setInterval(async()=>{
    if(busy||editing||!model||!['Overview','League Fixtures','Knockout Bracket','Match Results','Points Table','Tournament Champion'].includes(tab))return;
    if(dialog.querySelector('form')?.contains(document.activeElement))return;
    try {const next=await request(api);if(JSON.stringify(model)!==JSON.stringify(next)){model=next;render();}}catch { /* next refresh retries */ }
  },5000);
  dialog.addEventListener('close',()=>{
    clearInterval(refresh);dialog.classList.remove('tournament-dialog');
    dialog.removeEventListener('click',onClick);dialog.removeEventListener('change',onChange);dialog.removeEventListener('submit',onSubmit);
  },{once:true});
  shell('<p>Loading tournament…</p>');dialog.showModal();
  reload().catch(error=>status(error.message));
}
