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
const depthOf=p=>(p>>>31?-1:1)*((p>>>20)&2047);

// 天面の合計投影面積を画面中央で見積もる。遠い候補や重なりの分も含め
// 前景の3倍に届かないときだけ主走査を手前へ移す。過度な拡大を避けるため
// 1ブロックの幅は32画素まで（15倍標本でも全形状の走査線が1ページに収まる）。
function projectionNear(near,focal,sin,area,budget,shape,halfWidth){
  const topArea=shape.length*(halfWidth/8)**2;
  const distance=focal*Math.sqrt(topArea*sin*budget/(3*area));
  return Math.min(near,Math.ceil(Math.max(focal/32,distance)));
}

// 1ブロックの投影幅（画素）。これを超えるときは、同じ色で塗る範囲を1本に絞る。
// 近傍の前景RGBの標準偏差が大きいほど、奥まで制限する。中心が画面外に出る
// 束にも対応するため、1画素の縁を持たせる。背景だけの領域では制限しない。
function bundleScaleLimits(pixels,fg,plain,edge,contrast){
  const limits=new Float32Array(258*258).fill(Infinity);
  for(let y=-1;y<=256;y++)for(let x=-1;x<=256;x++){
    let r=0,g=0,b=0,s=0,n=0;
    for(let v=Math.max(0,y-1);v<=Math.min(255,y+1);v++){
      for(let u=Math.max(0,x-1);u<=Math.min(255,x+1);u++){
        const p=v*256+u;
        if(!fg[p])continue;
        const R=pixels[4*p],G=pixels[4*p+1],B=pixels[4*p+2];
        r+=R;g+=G;b+=B;s+=R*R+G*G+B*B;n++;
      }
    }
    if(!n)continue;
    const sigma=Math.sqrt(Math.max(0,s/n-(r*r+g*g+b*b)/(n*n)));
    limits[(y+1)*258+x+1]=plain-(plain-edge)*Math.min(1,sigma/contrast);
  }
  return (x,y,scale)=>{
    if(scale<=edge||x< -1||x>=257||y< -1||y>=257)return 4;
    return scale>limits[(Math.floor(y)+1)*258+Math.floor(x)+1]?1:4;
  };
}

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
