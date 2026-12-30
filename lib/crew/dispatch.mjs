export const defaults={mode:'调度审查',parallel:8,depth:3,rework:2,unique:true,peers:true};
export function settings(p={}) {
  if (!p || !['调度审查','协同执行','亲自执行'].includes(p.mode) || ['unique','peers'].some(k=>typeof p[k]!=='boolean') || ['parallel','depth','rework'].some(k=>!Number.isInteger(p[k])||p[k]<(k==='rework'?0:1)||p[k]>defaults[k])) throw Error('派遣设置无效');
  return Object.fromEntries(Object.keys(defaults).map(k=>[k,p[k]]));
}
export function source({provider:p,model:m}) {
  if (/^openai-codex\d*$/.test(p)) return 'GPT';
  if (p==='workbuddy-inter') return 'WB 国际';
  if (p==='workbuddy-codearts') return 'CodeArts';
  if (/^workbuddy(?:-|$)/.test(p)) return 'WB 国内';
  if (['ofm-gateway','omniroute','freellmapi'].includes(p)) {
    if (!m?.includes('/') || p==='freellmapi') return '聚合未定';
    return source({provider:m.split('/')[0],model:m.slice(m.indexOf('/')+1)});
  }
  return p;
}
