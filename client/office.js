import {taskSummary,officeTaskTitle,workBrief} from './brief.js'
export {taskSummary};
// Floor coordinates are in logical pixels. Every desk opens onto a horizontal aisle.
const W=384, ink='#252940', cream='#fff2d2', mint='#69f3c3', gold='#ffca66'
const colors=['#26b9a4','#ed815e','#8584e8','#509edf','#df6695','#c79946']
export const seat=i=>[64+i%3*128,146+Math.floor(i/3)*100]
export const aisle=([x,y],[u,v])=>y===v?[[u,v]]:[[128,y],[128,v],[u,v]]
export function movements(chat,old,tasks,previous,root){
  const out=[]
  for(const m of chat){
    if(old.has(m.id)||!m.id||m.status==='undelivered'||m.catchup)continue
    const targets=m.deliveredTo||m.targets||[m.to]
    if(['user','chat'].includes(m.kind)){
      if(m.status!=='delivered'&&!(m.deliveredTo?.length&&['partial','deferred'].includes(m.status)))continue
      if(!targets.length||m.to==='all'&&!m.deliveredTo)continue
      if(targets.length>1){
        for(const id of new Set([m.sid,...targets]))out.push([id,'meeting','讨论'])
      }else if(m.sid!==targets[0])out.push([m.sid,targets[0],'传话'])
      else if(m.kind==='user')out.push(['door',m.to,'新消息'])
    }else if(m.kind==='claim'&&m.sid!==root)out.push([root,m.sid,'派工'])
  }
  for(const t of tasks){
    if(previous.get(t.id)===t.state)continue
    if(/待复|待审|待验/.test(t.state))out.push([t.ownerId,root,t.state])
    if(/退回|返工/.test(t.state)||t.state==='执行中'&&/待验收|已验收|已交付/.test(previous.get(t.id)))out.push([root,t.ownerId,'返工'])
    if(/已验收|已交付/.test(t.state))out.push([t.ownerId,'archive',t.state])
  }
  return out
}
export function boardTasks(team,crew,root){
 if(crew?.blind||crew?.root&&crew.root!==root)return []
 const tasks=(crew?.tasks||[]).filter(t=>(!t.root||t.root===root)&&(!t.groupId||t.groupId===root))
 const step=m=>m?.live&&officeTaskTitle(m.steps?.list?.find(v=>v.status==='in_progress')?.label)
 const titles=tasks.filter(t=>t.state==='执行中').map(t=>step(team.find(m=>m.sid===t.ownerId))||officeTaskTitle(t.title))
 if(!titles.length&&!tasks.length){
   const active=team.find(m=>m.sid===root&&m.live)||team.find(m=>m.live)
   if(active)titles.push(step(active)||officeTaskTitle(crew?.goal))
 }
 return [...new Set(titles.filter(Boolean))].slice(0,3)
}
export function fixture(x,y,H){
 if(y>=47&&y<=94&&x>=12&&x<=112)return '会议室'
 if(y>=6&&y<=79&&x>=116&&x<=268)return 'board'
 if(y>=37&&y<=90&&x>=269&&x<=371)return '成果'
 if(y>=H-70&&y<H-10&&x>=13&&x<=98)return 'review'
 if(y>=H-45&&x>150&&x<234)return 'hire'
 return ''
}
export function paint(c,H,actors,slots,t,selected,tasks,studio){
  const night=new Date().getHours()<7||new Date().getHours()>=19
  const r=(x,y,w,h,color)=>{c.fillStyle=color;c.fillRect(Math.round(x),Math.round(y),w,h)}
  const box=(x,y,w,h,color,b=ink)=>{r(x,y,w,h,b);r(x+1,y+1,w-2,h-2,color)}
  const text=(s,x,y,color=cream,size=11,max=110)=>{c.font=`bold ${size}px system-ui,sans-serif`;c.textAlign='center';c.fillStyle=color;c.fillText(s,x,y,max)}
  function plant(x,y){
    r(x-9,y,19,3,'#0002');box(x-6,y-8,13,10,'#dc8561');r(x-7,y-8,15,3,cream)
    for(let i=-1;i<=1;i++){box(x+i*5-4,y-21+Math.abs(i)*5,9,11,'#378673');r(x+i*5-3,y-20+Math.abs(i)*5,5,5,'#85d886')}
  }
  function table(x,y,w,h){box(x+3,y+6,w-6,h,'#976259');box(x,y,w,h,'#edaa70');r(x+2,y+1,w-4,3,'#ffda96');r(x+2,y+h-3,w-4,2,'#ce815e')}
  if(studio){
    // Same half-resolution pixel grid and palette as the original office.
    const {seatIds,period,guests,desks}=studio
    const dark=period==='night'||period==='late'
    const sign=(s,x,y,w,b=ink,fg=cream)=>{box(x-w/2,y,w,14,b);text(s,x,y+10,fg,9,w-4)}
    const windowAt=x=>{
      box(x,8,56,31,dark?'#24385d':period==='dusk'?'#ed9a70':'#8bd6ed');r(x+40,12,6,6,'#ffedaf')
      for(let i=0;i<6;i++){const y=28-i*7%9;r(x+1+i*9,y,9,38-y,dark?'#394579':'#68a2bc');r(x+4+i*9,y+3,2,2,dark?gold:'#baeaef')}
      r(x+27,8,2,30,ink);r(x,37,56,3,cream);r(x-2,6,60,4,'#a96d54')
    }
    r(0,0,360,360,ink);r(3,3,354,40,dark?'#445275':'#5d8995')
    r(3,43,354,314,'#c69272')
    for(let y=43;y<357;y+=12)for(let x=-((y-43)%24?0:32);x<360;x+=64){
      r(x,y,63,11,['#e6b68b','#eab17f','#edbf96'][Math.abs(x/32+(y-43)/12)%3]);r(x+9,y+3,19,1,'#fff3')
    }
    function rug(x,y,w,h,base,trim){
      r(x+1,y+2,w,h,'#432b3833');box(x,y,w,h,base,trim);box(x+3,y+3,w-6,h-6,base,'#ffffff26')
      for(const u of [x+2,x+w-5])for(const v of [y+2,y+h-5])r(u,v,3,3,trim)
    }
    r(0,0,3,360,ink);r(357,0,3,360,ink);r(0,357,360,3,ink)
    windowAt(10);windowAt(76)
    box(150,3,200,40,'#99583d');box(152,5,196,36,cream)
    const lines=tasks.length?tasks.slice(0,3):['暂无进行中的任务']
    r(154,7,28,32,'#245653');text('当前任务',168,20,cream,8,27);text(String(tasks.length)+' 项',168,33,mint,9,26)
    lines.forEach((line,i)=>{
      const chars=Array.from(String(line).replace(/\s+/g,' ').trim())
      const label=chars.length>17?chars.slice(0,9).join('')+'…'+chars.slice(-6).join(''):chars.join('')
      r(186,21+(2*i-lines.length+1)*6,3,3,i?'#bf8543':'#148267')
      text(label,267,26+(2*i-lines.length+1)*6,ink,10,153)
    })
    box(153,47,195,47,'#476d7d');for(const x of [174,212,250,288,326])for(const y of [45,80])box(x-7,y,15,15,'#67b1ad')
    table(162,55,177,24);for(const x of [174,212,288,326]){box(x-6,61,13,10,cream);r(x-4,64,8,1,'#69828b');r(x-4,67,5,1,'#69828b')}
    sign('会议室',250,60,46);plant(154,95);plant(346,95)
    box(139,3,4,95,'#83cabc')
    for(const x of [9,176]){r(x,108,97,2,'#996451');r(x,110,97,1,cream)}
    sign('协作区',141,102,52,'#315963');sign('成果柜',317,122,62,'#315963')
    box(286,139,63,103,'#925f50')
    for(let j=0;j<3;j++){
      const base=169+j*33
      box(289,base-28,57,29,'#543f47');r(289,base+1,57,2,'#e4a673')
      for(let i=0;i<7;i++){
        const h=13+(i*3+j)%5*2,x=292+i*7+(i>3?3:0)
        box(x,base-h,7,h,['#69b7ac','#e38c6e','#e8c282','#8897bc'][(i+j)%4]);r(x+2,base-5,3,1,cream)
      }
    }
    const run=studio.experiment
    if(run){
      box(286,139,63,103,'#142e3c')
      const status={running:'运行',failed:'失败',done:'完成',stale:'停更'}[run.state]
      text(`${status} ${run.step}/${run.total}`,317,150,run.state==='running'?mint:gold,9,57)
      r(290,154,54,2,'#395365');r(290,154,Math.round(54*run.step/run.total),2,mint)
      ;[run.phase?.includes('RMSE')?'RMSE':'Loss','R²'].forEach((name,k)=>{
        const a=run.series.map(row=>row[k]),v=a.at(-1),old=a.at(-2),y=167+k*31
        const delta=Number.isFinite(v)&&Number.isFinite(old)?v===old?'→':v>old?'↑':'↓':''
        const color=k?gold:mint
        text(name+' '+(Number.isFinite(v)?Number(v.toPrecision(4)):'—')+delta,317,y,color,9,56)
        const nums=a.filter(Number.isFinite),lo=Math.min(...nums),hi=Math.max(...nums)
        a.forEach((n,i)=>{if(Number.isFinite(n))r(291+52*i/Math.max(1,a.length-1),y+16-(hi===lo?6:12*(n-lo)/(hi-lo)),2,2,color)})
      })
      text(Array.from(run.phase||'实验').slice(0,6).join(''),317,228,cream,9,56)
      text('剩余 '+(run.total-run.step),317,238,gold,9,56)
    }
    table(284,246,67,16);text('复审收件盘',317,257,ink,9)
    rug(7,121,268,66,'#537479','#31545f');rug(7,202,268,66,'#537479','#31545f')
    for(const [i,x,y] of desks){
      const occupied=seatIds.has(i)
      if(!i){rug(6,44,128,56,'#345d62','#91cfb4');plant(119,80)}
      box(x-10,y-22,20,19,'#33445a');r(x-8,y-20,16,4,'#496077')
      const half=i?35:45
      r(x-half+2,y+5,2*half-4,5,'#1b283555');table(x-half,y-13,2*half,16)
      box(x-12,y-6,24,6,'#d2dce3');r(x-10,y-4,20,1,'#78899b')
      if(i===2||i===4)plant(x+23,y-7)
      else if(i===3||i===6){
        box(x+16,y-12,14,9,'#be7554');box(x+15,y-16,14,10,cream);r(x+17,y-14,8,1,'#668499');r(x+17,y-11,5,1,'#668499')
      }else{box(x+19,y-15,8,10,cream);r(x+27,y-13,2,4,ink);r(x+20,y-14,6,2,'#743f38')}
      box(x-33,y-26,22,17,'#33445a');r(x-24,y-9,4,3,ink);r(x-29,y-7,14,2,ink)
      if(!occupied){
        r(x-31,y-24,18,12,'#496779');r(x-29,y-22,8,1,'#83a8ad');r(x-16,y-11,2,1,mint)
        r(x-7,y-19,14,4,'#59828b');text('空工位',x,y+20,cream,8)
      }
    }
    rug(7,282,138,70,'#407775','#31545f');sign('茶水间',76,276,54,'#315963');plant(131,343)
    for(const j of [0,1,2]){box(15+j*24,318,25,24,'#528982');r(17+j*24,320,21,7,'#81c8ac');r(17+j*24,330,21,6,'#6db4a0')}
    for(const x of [12,83])box(x,326,7,16,'#70b4a3')
    box(98,307,14,34,'#cfdbdc');box(99,296,12,14,'#63a6ce');r(102,316,6,9,ink)
    box(37,309,16,10,'#ffb149');for(const x of [37,49])r(x,306,4,4,ink);for(const x of [41,48])r(x,312,2,2,ink)
    rug(154,282,199,70,'#526881','#33435a');sign('临时席',253,276,54,'#315963')
    for(let i=0;i<4;i++){
      const x=184+i*46
      box(x-10,305,20,20,'#365264');r(x-8,307,16,4,'#70a6a8')
      table(x-18,318,36,9)
      if(!guests.has(i)){box(x-9,315,18,10,'#879db1');r(x-11,325,22,2,cream)}
    }
    return
  }
  r(0,0,W,H,ink);r(4,4,376,66,night?'#445275':'#5d8995');r(4,65,376,5,'#35465a')
  for(let y=70;y<H-5;y+=8)for(let x=-((y+2)%16?0:24);x<W;x+=48){r(x,y,48,8,'#bc805d');r(x,y,47,7,['#e2a873','#eab17f','#efb984'][(x+24+y)%3]);r(x+7,y+2,14,1,'#ffffff25')}
  r(0,65,5,H,ink);r(379,65,5,H,ink);r(0,H-6,W,6,ink)
  for(const x of [14,274]){
    box(x,11,96,44,night?'#24385d':'#8bd6ed');r(x+2,13,92,8,night?'#282f54':'#72bedf');r(x+70,17,9,9,'#ffedaf')
    for(let j=0;j<9;j++){const y=44-j*17%15;r(x+2+j*10,y,10,53-y,night?'#394579':'#68a2bc');r(x+5+j*10,y+3,3,3,night?gold:'#baeaef')}
    r(x+46,11,3,42,ink);r(x,51,96,4,cream);r(x-2,8,100,5,'#a96d54')
  }
  box(116,6,152,69,'#99583d');box(119,9,146,62,'#fff3d6','#673e38')
  r(122,12,140,15,'#245653');text('当前任务'+(tasks.length?'  '+tasks.length:''),192,23,cream,11)
  const lines=tasks.length?tasks.slice(0,3):['暂无进行中的任务']
  lines.forEach((line,i)=>text(line,192,lines.length===1?50:39+13*i,ink,11,134))
  r(137,68,23,3,'#308277');r(164,68,14,3,'#d96753');r(226,65,19,6,'#525477')

  box(14,59,97,37,'#476d7d');for(const x of [28,55,82]){box(x,51,14,14,'#67b1ad');box(x,78,14,12,'#67b1ad')}
  table(21,58,83,20);box(40,61,46,15,ink);text('会议室',63,72)
  table(269,57,101,20);for(let j=0;j<8;j++)box(274+j*11,39+j%3*3,10,26-j%3*3,colors[j%6]);box(294,60,52,16,ink);text('成果柜',320,72)
  plant(119,90);plant(264,90)
  // Frosted partitions leave both aisles open.
  box(7,99,114,80,'#22485b','#193448');box(9,101,110,76,'#35706f','#9ae4cb')
  for(const x of [7,119]){r(x,101,3,74,'#bbefdd');r(x,121,3,4,ink);r(x,151,3,4,ink)}
  box(140,87,65,14,'#386064');text('协作区',172,98,cream,10)
  for(let i=0;i<slots;i++){
    const [x,y]=seat(i),a=actors.find(v=>v.index===i&&!v.out),active=a?.member.live,sel=a&&a.id===selected
    box(x-53,y-42,106,68,i===0?'#255359':sel?'#447f7d':a?'#557988':'#c6936b',sel?mint:'#875e54');r(x-49,y-39,98,1,'#ffffff55');r(x-49,y+22,98,1,'#ffffff55')
    if(!i){box(x+14,y-39,36,14,ink);text('主控',x+32,y-28,gold,10)}
    if(a?.member.parentId&&i&&a.member.parentId!==actors.find(v=>v.index===0)?.id){box(x+14,y-39,36,14,ink);text('助理',x+32,y-28,mint,10)}
    box(x-11,y-28,22,24,'#39425d');table(x-44,y-14,88,22)
    box(x-37,y-32,26,20,'#364560');r(x-35,y-30,22,15,active?'#193448':'#526179');r(x-27,y-13,6,5,ink);r(x-32,y-9,16,2,ink)
    if(active)for(let k=0;k<4;k++)r(x-33,y-28+k*3,4+(k*7+Math.floor(t/250))%14,1,k%2?mint:gold)
    box(x-14,y-5,28,8,'#d2dce3');r(x-11,y-3,22,2,'#78899b');box(x+22,y-15,9,11,cream);r(x+30,y-13,3,5,ink);r(x+23,y-14,7,2,'#743f38')
    if(!a){box(x-12,y-30,24,22,'#386865');text('+',x,y-13,mint,19);text('空工位',x,y+25,ink,11)}
    else {box(x-48,y+11,96,18,sel?'#163335':ink);text(a.member.label.slice(0,8).replace(/·$/,''),x+4,y+24,cream,12,74);r(x-43,y+18,5,5,a.member.issue?'#ff6578':active?mint:'#9da6bd')}
  }
  const foot=H-38
  table(15,foot-7,80,19);box(24,foot-27,23,24,'#475777');r(27,foot-22,16,3,gold);box(31,foot-14,10,9,cream);box(52,foot-23,33,21,cream);r(56,foot-19,20,2,'#69828b');r(56,foot-14,13,2,'#69828b');text('复审',70,foot+6,ink);plant(357,foot+12);plant(110,foot+13)
  box(156,foot,72,38,'#445476');box(161,foot+4,62,32,'#29364b');text('＋ 邀人',192,foot+22,mint,12)
  box(241,foot-29,106,52,'#407775','#ffe5bb');box(255,foot-36,76,16,ink);text('茶水间',293,foot-24,cream,10)
  for(const j of [0,1,2]){box(260+j*25,foot-7,26,22,'#528982');r(262+j*25,foot-5,22,6,'#81c8ac')}
  const cat=actors.some(a=>a.tag==='逗猫'&&a.until>t)?292:277+Math.round(29*Math.sin(t/3800));r(cat,foot-16,15,10,ink);r(cat+1,foot-15,13,8,'#ffb149');r(cat,foot-19,4,4,ink);r(cat+11,foot-19,4,4,ink);r(cat+3,foot-12,2,2,ink);r(cat+10,foot-12,2,2,ink);r(cat+14,foot-12,5,3,ink);r(cat+17,foot-16,2,6,ink)
  for(const a of actors){
    const {member:m,index:i}=a,[x,y]=a.pos,bob=Math.floor(t/160)%2,walking=a.path.length>0,dy=walking?bob*2:0
    c.save();c.translate(Math.round(x),Math.round(y)-dy);const hair=['#413750','#7a473b','#3f456a','#583842','#824d2c'][i%5],shirt=colors[i%6]

    if(walking){r(-11,0,22,3,'#0003');r(-7,-8,6,9-bob*3,ink);r(2,-8,6,6+bob*3,ink)}
    box(-10,-18,20,walking?13:14,shirt);r(-2,-18,4,6,cream);r(-9,-25,18,10,ink);box(-11,-37,22,21,'#ffc69a');r(-12,-35,24,7,hair);r(-8,-39,16,5,hair);r(-11,-29,3,7,hair);r(7,-31,4,5,hair);r(-6,-26,2,4,ink);r(4,-26,2,4,ink);r(-2,-20,4,1,'#ab5f5d');r(-8,-22,3,2,'#ef9074');r(6,-22,3,2,'#ef9074')
    if(i%3===0){r(-12,-31,24,3,gold);r(-3,-36,6,6,gold)}else if(i%3===1){r(-13,-29,4,10,shirt);r(9,-29,4,10,shirt)}else r(7,-40,6,9,shirt)
    if(i%4===1){r(-8,-41,16,4,hair);r(-5,-44,10,4,hair);r(-8,-39,16,2,shirt)}
    if(i%4===2){r(-13,-33,4,18,hair);r(9,-33,4,18,hair);r(-10,-29,20,2,ink);r(-8,-27,6,3,'#aff1fa');r(2,-27,6,3,'#aff1fa')}
    if(i%4===3){r(-12,-40,22,8,shirt);r(-13,-34,28,3,ink);r(-5,-39,6,4,cream)}
    if(!i){r(-2,-16,4,10,gold);r(-4,-10,8,3,gold)}
    for(const k of [-1,1])box(k*8-3,-10+(m.live&&!walking?bob*k*2:0),7,6,'#ffcc9b')
    if(!walking&&!m.live){const cup=Math.floor(t/1200+i)%3===0?-18:-10;box(5,cup,8,8,cream);r(6,cup+1,6,2,'#92553e');r(8,cup-4-bob,2,3,'#fff9')}
    if(a.until>t&&a.tag){const stamp=/交付|验收|返工/.test(a.tag);box(-29,-60,58,18,stamp?'#a43144':cream);text(stamp?a.tag:a.tag==='逗猫'?'喵～ ♥':'讨论'===a.tag?'开会啦':'请查收',0,-47,stamp?cream:ink);r(-2,-42,5,3,cream)}
    else if(walking&&a.tag){box(-10,-15,20,12,cream);r(-8,-13,16,2,'#c47b5c');box(-27,-56,54,16,ink);text(a.tag,0,-44,mint)}
    if(m.issue){box(11,-44,14,16,'#ce4059');text('!',18,-32)}
    if(a.celebrate>t&&t)for(let j=0;j<15;j++)r(j*31%67-34,-56+(j*21+Math.floor(t/35))%52,3,4,colors[j%6])
    c.restore()
  }
}
export function createOffice(R){
 const h=R.createElement
 return function Office({root,team,crew,send,view,inspectMember,review,external}){
  const canvas=R.useRef(),frame=R.useRef(),dialog=R.useRef(),drag=R.useRef(),world=R.useRef({actors:[],seen:null,tasks:new Map()}).current
  const [zoom,Z]=R.useState(1),[large,L]=R.useState(false),[selected,S]=R.useState(root),[mode,M]=R.useState(''),[,refresh]=R.useState(0),[route,F]=R.useState(''),[note,N]=R.useState(''),[pending,P]=R.useState(false),[follow,B]=R.useState(false)
   const [extra,E]=R.useState([]),[role,J]=R.useState(''),drafts=R.useRef(new Map()).current
   const draftKey=JSON.stringify([mode,selected,...extra,role,route]),draft=drafts.get(draftKey)||''
  const tasks=boardTasks(team,crew,root)
   function D(value){if(value)drafts.set(draftKey,value);else drafts.delete(draftKey);refresh(n=>n+1)}
  const chosen=team.find(m=>m.sid===selected),choices=crew?.ready||[],group=team.filter(m=>m.reachable)
  const slots=Math.max(6,3*Math.ceil((team.length+1)/3)),H=100*Math.ceil(slots/3)+192
  const door=[192,H-38],home=a=>seat(a.index),dock=a=>[home(a)[0],home(a)[1]+40]
  R.useLayoutEffect(()=>{
   const actors=world.actors,first=!world.seen
   for(const a of actors){
    if(!a.out&&!team.some(m=>m.sid===a.id)){a.out=true;a.tag='';a.path=[dock(a),...aisle(dock(a),[192,H-52]),door]}
   }
   for(const member of team){
    let a=actors.find(x=>x.id===member.sid)
    if(!a){
     let index=0;while(actors.some(x=>!x.out&&x.index===index))index++
     a={index,id:member.sid,path:[],pos:door};actors.push(a)
     if(first)a.pos=home(a);else a.path=[[192,H-52],...aisle([192,H-52],dock(a)),home(a)]
    }
    if(a.out||a.index>=slots){a.out=false;let n=0;while(actors.some(x=>x!==a&&!x.out&&x.index===n))n++;a.index=n;a.path=[];a.pos=home(a)}
    a.member=member
   }
   if(crew){
    const chat=crew.chat||[],tasks=crew.tasks||[]
    if(!first)for(const [from,to,tag] of movements(chat,world.seen,tasks,world.tasks,root)){
     const a=actors.find(x=>x.id===from&&!x.out),b=actors.find(x=>x.id===to&&!x.out)
     if(!a){if(from==='door'&&b)b.celebrate=performance.now()+1100;continue}
     const start=dock(a),end=to==='meeting'?[34+a.index%4*20,100+Math.floor(a.index/4)*8]:to==='archive'?[317,98]:b?[dock(b)[0]+(b.index%3===2?-24:24),dock(b)[1]]:null
     if(!end||a.path.length>32)continue
     a.path.push([start[0],start[1],null,tag],...aisle(start,end),[end[0],end[1],tag],...aisle(end,start),home(a))
    }
    world.seen=new Set(chat.filter(m=>m.status!=='queued').map(m=>m.id));world.tasks=new Map(tasks.map(t=>[t.id,t.state]))
   }
   world.tasksNow=boardTasks(team,crew,root);world.focus=selected;world.follow=follow;world.H=H;world.slots=slots
  })
  R.useEffect(()=>{
   const el=canvas.current,c=el.getContext('2d'),reduce=window.matchMedia('(prefers-reduced-motion: reduce)'),pane=frame.current
   let raf,last=0
   function tick(t){
    raf=requestAnimationFrame(tick);if(t-last<(reduce.matches?250:65)||document.hidden||!el.clientWidth)return
    const step=reduce.matches?Infinity:Math.min(22,(t-last)*.19);last=t
    for(const a of world.actors){
     if(a.path.length&&!(a.until>t)){
      const [x,y,tag,nextTag]=a.path[0],dx=x-a.pos[0],dy=y-a.pos[1],d=Math.hypot(dx,dy)
      if(nextTag)a.tag=nextTag
      if(d<=step){a.pos=[x,y];a.path.shift();if(tag){a.tag=tag;a.until=t+(tag==='逗猫'?2300:950);if(/已交付|已验收/.test(tag))a.celebrate=t+1600}}
      else a.pos=[x-dx*(1-step/d),y-dy*(1-step/d)]
     }
     if(world.follow&&a.id===world.focus){const scale=el.clientWidth/W;pane.scrollLeft=a.pos[0]*scale-pane.clientWidth/2;pane.scrollTop=a.pos[1]*scale-pane.clientHeight/2}
    }
    world.actors=world.actors.filter(a=>!a.out||a.path.length)
    c.setTransform(3,0,0,3,0,0);paint(c,world.H,world.actors,world.slots,reduce.matches?0:t,world.focus,world.tasksNow)
   }
   raf=requestAnimationFrame(tick);return()=>cancelAnimationFrame(raf)
  },[])
  function select(id,mode='info'){S(id);M(mode);E([]);B(false);N('')}
  function hit(e){
   if(pending)return
   const twice=performance.now()-(world.click||-1000)<360&&Math.hypot(e.clientX-world.x,e.clientY-world.y)<10;world.click=performance.now();world.x=e.clientX;world.y=e.clientY
   const b=canvas.current.getBoundingClientRect(),x=(e.clientX-b.left)*W/b.width,y=(e.clientY-b.top)*H/b.height
   const actor=world.actors.find(a=>!a.out&&Math.abs(a.pos[0]-x)<16&&Math.abs(a.pos[1]-20-y)<22)
   if(actor){select(actor.id);if(twice){Z(2);B(true);M('')}return}
   if(x<0||x>W||y<0||y>H)return
   if(y>H-76&&x>235&&x<352){
    const idle=world.actors.find(a=>!a.out&&!a.member.live&&!a.path.length)
    if(idle){const start=dock(idle),end=[277,H-52];idle.path.push([start[0],start[1],null,'喝咖啡'],...aisle(start,end),[...end,'逗猫'],...aisle(end,start),home(idle))}
    return
   }
   const target=fixture(x,y,H)
   if(target==='会议室'||target==='成果')return view(target)
   if(target)return select(root,target)
   for(let i=0;i<slots;i++){
    const [u,v]=seat(i);if(Math.abs(u-x)>55||y<v-43||y>v+30)continue
    const a=world.actors.find(m=>m.index===i&&!m.out);select(a?.id||root,a?'info':'hire');if(a&&twice){Z(2);B(true);M('')}return
   }
   M('')
  }
  const button=(label,action,on=false,disabled=false)=>h('button',{type:'button',onClick:action,disabled:pending||disabled,style:{border:'1px solid #ffffff20',boxShadow:'2px 2px 0 #101421',borderRadius:0,padding:'5px 9px',fontSize:12,color:on?ink:cream,background:on?mint:'#303e55',cursor:'pointer',opacity:disabled?.45:1}},label)
  const row=(...kids)=>h('div',{style:{display:'flex',alignItems:'center',gap:5,flexWrap:'wrap'}},...kids)
  const field={width:'100%',boxSizing:'border-box',padding:8,borderRadius:7,color:cream,background:'#101d2d',border:'1px solid #53617a',fontSize:13}
  const hire=mode==='hire',targets=hire?[root]:[selected,...extra]
   const prefix=hire?`请按本群调度规则拉入一名成员（${role||'自动选岗'}，${route||'自动匹配可用模型'}），任务：`:mode==='task'?'请接手任务：':''
   const limit=300-prefix.length
  const valid=draft.length<=limit&&crew&&!crew.paused&&targets.length&&targets.length<=8&&targets.every(id=>group.some(m=>m.sid===id))&&(targets.length===1||crew.inboxVersion)&&(!hire||!route||choices.includes(route))
  async function submit(){
   if(!valid||pending||!draft.trim())return
   P(true);N('正在提交…')
   try{
    const text=prefix+draft.trim()
    const res=await send({groupId:root,to:targets[0],targets:targets.length>1?targets:undefined,text,clientId:crypto.randomUUID()})
    if(!res.ok)return N(res.error)
     const receipt=res.receipt
     if(receipt?.status==='partial')return N('仅投递给 '+receipt.deliveredTo.map(title).join('、')+'，草稿已保留，请勿重复发送')
     if(receipt?.status==='undelivered')return N('未投递，草稿已保留')
     D('');N(receipt?.status==='delivered'?(hire?'已投递主控，等待成员入场':'已投递 '+targets.length+' 人，尚未确认已读'):'已登记，等待投递回执')
   }catch{N('请核对群记录，草稿已保留')}finally{P(false)}
  }
  const recent=(crew?.chat||[]).filter(m=>m.sid===selected||m.to===selected||m.targets?.includes(selected)).slice(-5).reverse()
   const title=id=>team.find(m=>m.sid===id)?.label||(id==='all'?'全员':'已离开')
   const activity=recent.map(m=>h('small',{key:m.id,style:{borderLeft:'3px solid #70c9ad',paddingLeft:7}},(m.kind==='user'?'我':title(m.sid))+' → '+(m.deliveredTo?.length?m.deliveredTo:m.targets||[m.to]).map(title).join('、')+' · '+({delivered:'已投递',queued:'排队中',partial:'部分投递',undelivered:'未投递',deferred:'待补读'}[m.status]||'动态'),h('br'),String(m.text).slice(0,90)))
  const info=chosen?h(R.Fragment,null,row(h('strong',null,chosen.label),h('span',{style:{color:chosen.issue?'#ff938c':mint}},chosen.state)),h('small',null,[chosen.route,chosen.issue||chosen.focus||chosen.summary].filter(Boolean).join(' · ')),row(button('详情',()=>inspectMember(selected)),button('发消息',()=>M('msg'),false,!chosen.reachable),button('派活',()=>M('task'),true,!chosen.reachable),button(follow?'停止跟随':'跟随',()=>{B(!follow);Z(follow?1:2);M('')})),...activity):'成员已离开'
  const form=h(R.Fragment,null,row(h('b',null,hire?'邀请入群 · 由主控调度':(mode==='task'?'派活给 ':'发给 ')+(chosen?.label||'已离开')),!hire&&button('返回',()=>select(selected))),
       !hire&&crew?.inboxVersion&&group.length>1?row(...group.filter(m=>m.sid!==selected).map(m=>h('label',{key:m.sid},h('input',{type:'checkbox',checked:extra.includes(m.sid),disabled:pending||extra.length>=7&&!extra.includes(m.sid),onChange:e=>{E(e.target.checked?[...extra,m.sid].sort():extra.filter(id=>id!==m.sid));N('')}}),'同时发给 '+m.label))):null,
    hire&&h('select',{style:field,value:role,disabled:pending,'aria-label':'岗位',onChange:e=>J(e.target.value)},h('option',{value:''},'自动选岗'),...(crew?.plan?.roster||[]).map(r=>h('option',{key:r.key,value:r.name},r.name+' · '+r.base))),
    hire&&group.length>1&&row(h('small',null,'直接派给已有成员'),...group.filter(m=>m.sid!==root).map(m=>button(m.label,()=>select(m.sid,'task')))),
    hire&&h('select',{style:field,value:route,disabled:pending,'aria-label':'候选模型',onChange:e=>F(e.target.value)},h('option',{value:''},'主控自动匹配'),...choices.map(s=>h('option',{key:s,value:s},s))),
   hire&&external&&h('details',null,h('summary',null,'外部成员与可用范围'),external),

   h('textarea',{style:field,rows:3,maxLength:limit,disabled:pending,value:draft,onChange:e=>D(e.target.value),placeholder:hire?'岗位和任务，例如：前端工程师，检查页面布局':'输入内容'}),
   row(button(hire?'提交拉人请求':'发送',submit,true,!valid||!draft.trim()),h('small',null,!crew?'只读':crew.paused?'群已暂停':draft.length+'/'+limit+' · '+targets.length+' 人')))
  function expand(){if(large)dialog.current.close();else{dialog.current.removeAttribute('open');dialog.current.showModal();L(true)}}
  const layout={display:'flex',gap:9,flexDirection:'column',minHeight:0,padding:10,overflow:'auto',fontSize:13,color:cream,background:'#182439',boxSizing:'border-box'}
  const board=h(R.Fragment,null,h('strong',null,'当前任务'),tasks.length?tasks.map((task,i)=>h('div',{key:i},'▸ '+task)):h('span',null,'暂无进行中的任务'),row(button('查看流程',()=>view('流程'))))
  const overlay=mode&&h('section',{role:'region','aria-label':'工位操作',style:{...layout,position:'absolute',bottom:6,left:'50%',transform:'translateX(-50%)',width:'min(96%,430px)',maxHeight:'85%',border:'3px solid #6accad',boxShadow:'4px 4px 0 #161729',overflowWrap:'anywhere'}},
    h('div',{style:{alignSelf:'end'}},button('关闭 ×',()=>M(''))),
    h('div',{style:{display:'grid',gridTemplateColumns:'minmax(0,1fr)',gap:9}},mode==='board'?board:mode==='review'?review:mode==='info'?info:form,note&&h('small',{role:'status'},note)))
  const controls=!mode&&h('details',{style:{position:'absolute',top:8,right:10,zIndex:1,color:cream}},
   h('summary',{'aria-label':'地图缩放与全屏',title:'地图缩放与全屏',style:{cursor:'pointer',listStyle:'none',marginLeft:'auto',width:25,height:25,textAlign:'center',lineHeight:'23px',background:ink,border:'2px solid #87cfb6',boxShadow:'2px 2px #111'}},'⛶'),
   h('div',{style:{display:'flex',gap:3,position:'absolute',right:0,top:32,whiteSpace:'nowrap'}},button('−',()=>Z(Math.max(1,zoom-.25))),button(Math.round(zoom*100)+'%',()=>{B(false);Z(1);frame.current.scrollTo(0,0)}),button('+',()=>Z(Math.min(3,zoom+.25))),button(large?'收起':'全屏',expand)))
  return h('div',{style:{minHeight:0,flex:1,overflow:'hidden'}},h('dialog',{ref:dialog,open:true,onClose:e=>{e.currentTarget.open=true;L(false)},onKeyDown:e=>{if(e.key==='Escape'&&mode){e.preventDefault();if(!pending)M('')}},style:{position:large?'fixed':'relative',margin:large?'auto':0,border:'none',padding:0,width:large?'94vw':'100%',height:large?'92vh':'100%',maxWidth:'none',maxHeight:'none',background:'repeating-linear-gradient(45deg,#162339 0 14px,#192940 14px 28px)'}},


     h('div',{ref:frame,style:{overflow:'auto',scrollbarGutter:'stable',height:'100%',display:'grid',gridTemplateColumns:'100%',alignItems:'center'},onWheel:()=>{if(follow)B(false)},onPointerDown:e=>{drag.current=[e.clientX,e.clientY,e.currentTarget.scrollLeft,e.currentTarget.scrollTop];e.currentTarget.setPointerCapture(e.pointerId)},onPointerMove:e=>{if(!drag.current)return;const [x,y,l,t]=drag.current;if(Math.hypot(e.clientX-x,e.clientY-y)>4){drag.current[4]=true;B(false);e.currentTarget.scrollLeft=l+x-e.clientX;e.currentTarget.scrollTop=t+y-e.clientY}},onPointerCancel:()=>drag.current=null,onPointerUp:e=>{if(drag.current&&!drag.current[4])hit(e);drag.current=null}},
      h('div',{style:{position:'relative',margin:'auto',width:zoom*100+'%',maxWidth:large?`${zoom*97*W/H}vh`:'none',minWidth:0}},
       h('canvas',{ref:canvas,width:W*3,height:H*3,'aria-label':'工位地图',style:{display:'block',width:'100%',touchAction:'none',cursor:'pointer'}}),
       ...[['会议桌 · 会议室',()=>view('会议室')],['当前任务',()=>select(root,'board')],['成果柜',()=>view('成果')],['复审',()=>select(root,'review')],['邀请入群',()=>select(root,'hire')],...team.map(m=>[m.label,()=>select(m.sid)])].map(([label,act],i)=>h('button',{key:i,type:'button',onClick:act,style:{position:'absolute',top:0,left:0,opacity:0,pointerEvents:'none'},onFocus:e=>{e.currentTarget.style.opacity=1;e.currentTarget.style.zIndex=1},onBlur:e=>{e.currentTarget.style.opacity=0;e.currentTarget.style.zIndex=0}},label)))),
      controls,overlay))



 }
}
