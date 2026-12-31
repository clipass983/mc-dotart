importScripts('model.js','materials/candle.js','optimizer.js');
onmessage=e=>{
  try{postMessage(optimize(e.data,candle))}
  catch(error){postMessage({error:error.message})}
};
