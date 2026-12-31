importScripts('model.js','materials/candle.js');
onmessage=e=>{
  try{
    // 少ない上限では段階走査の中央が落ちるので、旧方式を使う
    importScripts(e.data.budget<150000?'optimizer-low.js':'optimizer.js');
    postMessage(optimize(e.data,candle));
  }
  catch(error){postMessage({error:error.message})}
};
