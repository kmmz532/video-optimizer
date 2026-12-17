// Smooth estimated throughput only; measured progress is never fabricated.
export function progressSample(previous,value,now) {
  if (!Number.isFinite(value) || !Number.isFinite(now)) return previous;
  const next=Math.min(1,Math.max(0,value));
  if(!previous) return {value:next,started:now,advanced:now,rate:0};
  if(next<=previous.value || now<=previous.advanced) return previous;
  const dt=(now-previous.advanced)/1000;
  const instantaneous=(next-previous.value)/dt;
  const weight=1-Math.exp(-dt/2);
  const rate=previous.rate>0 ? previous.rate+(instantaneous-previous.rate)*weight : instantaneous;
  return {...previous,value:next,advanced:now,rate};
}
export function remainingSeconds(sample,now) {
  if (!sample || sample.value<.05 || sample.value>=.99 || sample.rate<=0 ||
      now-sample.started<2000 || now-sample.advanced>5000) return null;
  return Math.ceil((1-sample.value)/sample.rate);
}
