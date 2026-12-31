importScripts('model.js','materials/candle.js');
onmessage=e=>{
  try{
    // 浅い場合は10万以上で近距離を補う段階走査を使う
    const threshold=e.data.farDepth<=300?100000:150000;
    importScripts(e.data.budget<threshold?'optimizer-low.js':'optimizer.js');
    postMessage(optimize(e.data,candle));
  }
  catch(error){postMessage({error:error.message})}
};
