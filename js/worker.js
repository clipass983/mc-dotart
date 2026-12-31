importScripts('model.js','pairs.js','materials/candle.js');
onmessage=e=>{
  try{
    // 浅い場合は10万以上で近距離を補う段階走査を使う
    const threshold=e.data.farDepth<=300?100000:150000;
    importScripts(e.data.budget<threshold?'optimizer-low.js':'optimizer.js');
    // 診断用の配列はワーカー内に残し、表示と保存に必要な配列だけ所有権を渡す。
    const {points,sizes,colors,preview,box,boxHits,coverage,ms}=optimize(e.data,candle);
    if(!points.length)throw Error('配置できません。絵を大きくするか、高さや画角を変えてください。');
    postMessage({points,sizes,colors,preview,box,boxHits,coverage,ms},
      [points,sizes,colors,preview,box,boxHits].filter(Boolean).map(a=>a.buffer));
  }
  catch(error){
    const message=error instanceof RangeError&&/buffer|array length|memory/i.test(error.message)
      ?'計算に必要な領域を確保できません。配置上限や深さを小さくしてください。'
      :error.message;
    postMessage({error:message});
  }
};
