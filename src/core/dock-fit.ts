export function fitDock(width: number, labels: number[], apps: number) {
  // Each group owns 6px of breathing room at both ends.
  const budget = Math.max(0, Math.floor(width) - (labels.length && apps ? 28 : 12));
  const stages = [[42,4,8],[34,2,8],[34,2,4]];
  for (const [index,[icon,gap,pad]] of stages.entries()) {
    const widths = labels.map(w => Math.ceil(w) + 23 + pad*2);
    const total = widths.reduce((a,b)=>a+b,0) + Math.max(0,widths.length-1)*gap;
    const appWidth = Math.max(0, apps*(icon+gap)-gap);
    if (total+appWidth <= budget) return {widths, apps, icon,gap,pad};
    if (index < stages.length - 1) continue;
    let left = Math.min(total, Math.max(budget-appWidth, Math.ceil(budget*.52)));
    if (apps) left = Math.min(left,budget-32);
    let n = widths.length, used = total;
    while (n && used+(n<widths.length ? 32+gap : 0)>left) {
      used -= widths[--n] + (n ? gap : 0);
    }
    const right = budget-used-(n<widths.length ? 32+(n?gap:0) : 0);
    const visible = right>=appWidth ? apps : Math.max(0,Math.floor((right-32)/(icon+gap)));
    return {widths:widths.slice(0,n),apps:visible,icon,gap,pad};
  }
  throw new Error('Missing dock sizing stages');
}
