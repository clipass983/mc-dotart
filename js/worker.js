importScripts('model.js','pairs.js','materials/candle.js');
onmessage=e=>{
  try{
    // 全角度は対称変換で下向き計算に落とす。
    const pitch=((e.data.pitch%360)+360)%360;
    let mode='none',eff=pitch;
    if(pitch>90&&pitch<=180){mode='mirrorX';eff=180-pitch}
    else if(pitch>180&&pitch<=270){mode='rot180';eff=pitch-180}
    else if(pitch>270){mode='flipY';eff=360-pitch}
    if(eff<30)eff=30;
    if(eff>90)eff=90;
    if(mode!=='none'){
      const src=e.data.pixels,out=new Uint8ClampedArray(src.length);
      for(let y=0;y<256;y++)for(let x=0;x<256;x++){
        const sx=mode==='mirrorX'||mode==='rot180'?255-x:x,sy=mode==='flipY'||mode==='rot180'?255-y:y;
        out.set(src.subarray((sy*256+sx)*4,(sy*256+sx)*4+4),(y*256+x)*4);
      }
      e.data.pixels=out;
    }
    e.data.pitch=eff;
    // 浅い角度は同じ被覆に配置が多く要るため、標準モードだけ上限を増やす。
    if(!e.data.quality&&e.data.autoBudget){
      const mult=Math.max(1,Math.min(4,(Math.sin(85*Math.PI/180)/Math.sin(eff*Math.PI/180))**2*(Math.tan(e.data.fov*Math.PI/360)/Math.tan(22*Math.PI/180))**2));
      e.data.budget=Math.round(e.data.budget*mult);
    }
    // 浅い場合は10万以上で近距離を補う段階走査を使う
    const threshold=e.data.farDepth<=300?100000:150000;
    importScripts(!e.data.calcMode&&e.data.budget<threshold?'optimizer-low.js':'optimizer.js');
    const allowed=e.data.colorsAllowed;
    const model=allowed&&allowed.length<17
      ?{...candle,palette:allowed.map(i=>candle.palette[i])}:candle;
    const out=optimize(e.data,model);
    if(model!==candle)for(let i=0;i<out.colors.length;i++)out.colors[i]=allowed[out.colors[i]];
    if(mode==='mirrorX'||mode==='rot180'){
      for(let i=0;i<out.points.length;i++){
        const p=out.points[i],x=pointX(p);
        out.points[i]=(p&~1023)|((-x+512)&1023);
      }
    }
    if(mode==='flipY'||mode==='rot180'){
      for(let i=0;i<out.points.length;i++)out.points[i]|=0x80000000;
    }
    const {points,sizes,colors,preview,box,boxHits,coverage,ms}=out;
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
