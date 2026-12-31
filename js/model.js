// 束ごとの天面の位置。単位は1/16ブロック
function defineMaterial(spec){
  const variants=spec.shapes.map((_,i)=>i+1);
  function projection(k){
    const shape=spec.shapes[k-1];
    if(!shape)throw Error('未対応の形状です');
    return {shape, maxHeight:Math.max(...shape.map(top=>top[2]))};
  }
  return {...spec,variants,projection};
}

// 下位から順に、512を足したX、512を足したZ、視点からの深さを格納する
const pointX=p=>(p&1023)-512;
const pointZ=p=>((p>>>10)&1023)-512;
const depthOf=p=>p>>>20;

// 透明な背景は配置から外す。半透明の前景は箱描画と同じ空色に合成し、入力は書き換えない。
const boxSky=[135,206,235];
function colorTargets(pixels,sample){
  if(!pixels||pixels.length!==256*256*4)throw Error('画像を256×256のRGBAデータに変換できませんでした。');
  let out=pixels;
  if(!sample)for(let j=0;j<pixels.length;j+=4){
    const a=pixels[j+3];
    if(a<128||a===255)continue;
    if(out===pixels)out=new Uint8ClampedArray(pixels);
    for(let c=0;c<3;c++)out[j+c]=(a*pixels[j+c]+(255-a)*boxSky[c])/255;
  }
  return out;
}

// 長辺を256に合わせ、極端に細い絵も最低1画素の幅で画素境界に揃える。
function imageRect(width,height){
  if(!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<=0)
    throw Error('画像の幅または高さを取得できません。');
  const scale=256/Math.max(width,height);
  const w=Math.max(1,Math.round(width*scale)),h=Math.max(1,Math.round(height*scale));
  return [Math.floor((256-w)/2),Math.floor((256-h)/2),w,h];
}
