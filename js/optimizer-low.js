const P=65536;
function optimize({pixels,budget,k=4,fov,sample,pitch=85,mixed=true,shade=true,farDepth,eyeOffset=0,maxDrop=farDepth<400?farDepth:511,minDrop=1,quality=false},model){
  pixels=colorTargets(pixels,sample);
  if(!Number.isFinite(pitch)||pitch<30||pitch>90)throw RangeError('pitch: 30–90');
  const tilted=mixed||pitch!==90, sin=Math.sin(pitch*Math.PI/180), cos=Math.cos(pitch*Math.PI/180);
  // 混在時は平坦部の被覆を補うため、従来の開始距離60から5層手前も候補に入れる。
  const baseNear=budget<=50000?40:(mixed?55:60);
  const passes=2,rounds=10,loss=0,far=Math.min(400,Math.max(80,farDepth||400));
  const res=15,smoothWeight=2;
  const start=performance.now(), {shape,maxHeight}=model.projection(mixed?4:k), pal=model.palette;
  const fg=new Uint8Array(P), target=new Float32Array(P*3);
  let area=0;
  for(let i=0;i<P;i++){
    let sum=0;
    for(let c=0;c<3;c++) sum+=target[i*3+c]=pixels[4*i+c];
    if(pixels[4*i+3]>=128 && (!sample || sum>60)) { fg[i]=1; area++; }
  }
  if(!area) throw Error('縮小後に不透明度が50%以上の画素がありません。透明度を下げるか、絵を大きくしてください。');
  let shown=-1;
  const report=(label,frac)=>{
    const pct=Math.min(99,Math.floor(frac*100));
    if(pct!==shown){shown=pct;postMessage({phase:label+' '+pct+'%'})}
  };
  report('配置を計算中',0);
  const focal=128/Math.tan(fov*Math.PI/360);
  const near=mixed?projectionNear(baseNear,focal,sin,area,budget,shape,model.halfWidth):baseNear;

  let sub,n,grid;
  // 投影した区間を軸ごとに覚えておく。同じ深さで使い回す
  const stride=4*shape.length, spans=new Int16Array(tilted?0:401*1024*stride);
  function reset(s,Grid){
    sub=s; n=s*256; grid=new Grid(n*n);
    if(!tilted)for(let d=near;d<=far;d++){
      const h=Math.floor(d*128/focal);
      for(let j=0;j<shape.length;j++){
        const t=shape[j],scale=focal*s/(16*d-t[2]),r=scale*model.halfWidth;
        for(let a=-h;a<=h;a++){
          const q=((d*1024+a+512)*stride)+4*j;
          for(let axis=0;axis<2;axis++){
            const u=n*.5-.5-(16*a+t[axis]-8)*scale;
            spans[q+axis*2]=Math.max(0,Math.ceil(u-r));
            spans[q+axis*2+1]=Math.min(n,Math.ceil(u+r));
          }
        }
      }
    }
    for(let y=0;y<n;y++)for(let x=0;x<n;x++)grid[y*n+x]=fg[Math.floor(y/s)*256+Math.floor(x/s)];
  }
  // d は目からブロック底までの鉛直差。光軸方向の距離で候補を分ける。
  // ランダムな再評価でも同じ走査線を使う。深さとZで先頭を引き、1行分の全形状を同じページに置く。
  const layers=[],rows=[],rowKeys=new Uint32Array(512*1024);
  let cursor=0;
  if(tilted){
    for(let d=Math.max(1,minDrop);d<=Math.min(511,maxDrop);d++)for(let z=-511;z<512;z++){
      // ブロック座標は整数のまま、投影だけ立ち目線に補正する。
      const a=d+eyeOffset,D=a*sin+z*cos, v=a*cos-z*sin;
      if(D<near||D>=far+1||Math.abs(v)>D*128/focal+1)continue;
      (layers[Math.floor(D)]??=[]).push([d,z,D]);
    }
  }
  // 天面の両端を投影し、各走査線の中心で水平倍率を求める。
  function prepare(d,z){
    const key=d*1024+z+512;
    if(rowKeys[key])return rowKeys[key]-1;
    if((cursor&65535)>65536-4096)cursor=Math.ceil(cursor/65536)*65536;
    const start=cursor,lines=rows[start>>>16]??=new Float64Array(65536);
    rowKeys[key]=start+1;
    let pos=(start&65535)+5;
    for(let count=mixed?1:k;count<=(mixed?4:k);count++){
      lines[(start&65535)+count-1]=pos;
      const F=focal*sub, mid=n/2-.5;
      for(const [tx,tz,h] of model.shapes[count-1]){
        const a=d+eyeOffset-h/16,b=z+tz/16-.5,r=model.halfWidth/16;
        const row=u=>Math.ceil(mid+F*(a*cos-u*sin)/(a*sin+u*cos));
        for(let y=Math.max(0,row(b+r)),end=Math.min(n,row(b-r));y<end;y++){
          const scale=(F*sin+(y-mid)*cos)/a;
          lines[pos++]=y*n;
          lines[pos++]=mid-(tx/16-.5+r)*scale;
          lines[pos++]=mid-(tx/16-.5-r)*scale;
          lines[pos++]=scale;
        }
      }
    }
    lines[(start&65535)+(mixed?4:k)]=pos;
    cursor+=(pos-(start&65535));
    return start;
  }
  function scan(code,paint,fn,count=k){
    let gain=0;
    const x=pointX(code);
    const start=prepare(depthOf(code),pointZ(code)),lines=rows[start>>>16],index=(start&65535)+count;
    for(let q=lines[index-1],stop=lines[index];q<stop;q+=4){
      const base=lines[q], u=x*lines[q+3];
      const end=base+Math.min(n,Math.ceil(lines[q+2]-u));
      for(let a=base+Math.max(0,Math.ceil(lines[q+1]-u));a<end;a++){
        if(fn){fn(a);continue}
        const id=grid[a];
        if(paint===-1){gain+=values[id];continue}
        if(!id)continue;
        if(!paint && id>1 && --remaining[id]<=0)values[id]=1;
        grid[a]=paint;
      }
    }
    return gain;
  }
  // X、Z（512を足す）と深さを10ビットずつ詰める
  // 同じ座標は一度だけキューに入れ、取り出す度に全形状を再評価する。
  let choice=k;
  function score(code){
    if(mixed){
      const start=prepare(depthOf(code),pointZ(code)),a=rows[start>>>16],x=pointX(code);
      let best=0;
      // 1束の本数上限は座標ごとに固定し、キュー内で利得が増えないようにする。
      const d=depthOf(code)+eyeOffset,z=pointZ(code),scale=focal/(d*sin+z*cos);
      const limit=limitSize(128-x*scale,128+scale*(d*cos-z*sin),scale);
      for(let count=limit;count;count--){
        const index=(start&65535)+count;
        let gain=0;
        for(let q=a[index-1],stop=a[index];q<stop;q+=4){
          const base=a[q],u=x*a[q+3],end=base+Math.min(n,Math.ceil(a[q+2]-u));
          for(let j=base+Math.max(0,Math.ceil(a[q+1]-u));j<end;j++)gain+=values[bands[j]];
        }
        if(gain>best){best=gain;choice=count}
      }
      return best;
    }
    if(tilted)return scan(code,-1);
    const base=depthOf(code)*1024*stride;
    let x=base+(pointX(code)+512)*stride,z=base+(pointZ(code)+512)*stride+2,gain=0;
    for(let j=0;j<shape.length;j++,x+=4,z+=4){
      const left=spans[x],right=spans[x+1],end=spans[z+1];
      for(let y=spans[z];y<end;y++)
        for(let a=y*n+left,b=y*n+right;a<b;a++)gain+=values[bands[a]];
    }
    return gain;
  }
  function visit(code,fn,count){
    if(tilted)return scan(code,0,fn,count);
    const base=depthOf(code)*1024*stride;
    let x=base+(pointX(code)+512)*stride,z=base+(pointZ(code)+512)*stride+2;
    for(let j=0;j<shape.length;j++,x+=4,z+=4)
      for(let y=spans[z];y<spans[z+1];y++)
        for(let a=y*n+spans[x],b=y*n+spans[x+1];a<b;a++)fn(a);
  }
  function raster(code,paint,count){
    if(tilted)return scan(code,paint,null,count);
    const base=depthOf(code)*1024*stride;
    let x=base+(pointX(code)+512)*stride,z=base+(pointZ(code)+512)*stride+2;
    for(let j=0;j<shape.length;j++,x+=4,z+=4){
      const left=spans[x],right=spans[x+1],end=spans[z+1];
      for(let y=spans[z];y<end;y++)
        for(let a=y*n+left,b=y*n+right;a<b;a++){
          const id=grid[a];
          if(!id)continue;
          if(!paint && id>1 && --remaining[id]<=0)values[id]=1;
          grid[a]=paint;
        }
    }
  }
  // 配置の判定はプレビューと同じ15×15で行う。0は背景か被覆済み。
  reset(res,Uint8Array);
  const bands=grid, weight=10, remaining=new Float64Array(20);
  const values=Uint8Array.from({length:20},(_,id)=>
    id===0 ? 0 : id===1 ? 2 : id<4 ? weight : id<12 ? 6 : 4);
  const density=shape.length*(model.halfWidth*focal/(8*near))**2*budget/area;
  // 被覆の余裕が少ない場合は、輪郭でも大きい束を許す。
  const plain=Math.max(5.8,focal/near);
  const limitSize=mixed&&bundleScaleLimits(pixels,fg,plain,plain*(1-.25*Math.min(1,density/4)),65);
  const goal=Math.min(.95,.42+.20*density);
  for(let i=0;i<P;i++){
    if(!fg[i])continue;
    const x=Math.abs((i&255)-127.5),y=Math.abs((i>>8)-127.5);
    const a=Math.min(x,y),b=Math.max(x,y);
    const d=(b-a)/Math.SQRT2,t=Math.abs(2*a-b)/Math.sqrt(5);
    // 交差する所は軸、対角、1:2の順で1つに決める
    const id=a<8 ? 2+Math.floor(a) : d<8 ? 10+Math.floor(d) : t<2 ? 18+Math.floor(t) : 1;
    if(id===1)continue;
    remaining[id]+=goal*sub*sub;
    for(let j=0;j<sub;j++){
      const p=((i>>8)*sub+j)*n+(i&255)*sub;
      grid.fill(id,p,p+sub);
    }
  }
  // 背景だけの矩形は投影を調べない。前景の積分画像は配置中に変化しない。
  const prefix=new Int32Array(257*257);
  for(let y=0;y<256;y++)for(let x=0;x<256;x++){
    const i=y*257+x;
    prefix[i+258]=fg[y*256+x]+prefix[i+257]+prefix[i+1]-prefix[i];
  }
  const bins=[];
  // 利得ごとの候補を固定長のページに詰める。配列拡張時の全件コピーを避ける。
  function add(g,p){
    if(!g)return;
    const q=bins[g]??={pages:[],length:0},i=q.length++;
    const page=q.pages[i>>>10]??=new Uint32Array(1024);
    page[i&1023]=p;
  }
  let seed=42;
  // その利得に届く深さだけ列挙する
  let depth=near;
  // 傾斜時の縦方向の倍率は (sin + v*cos) 倍 (v は正規化画面座標)
  const bound=d=>{
    const size=2*sub*focal*model.halfWidth/(16*d-maxHeight-8);
    return tilted ? weight*shape.length*Math.ceil(size)*Math.ceil(size*(sin+128/focal*cos)) :
    weight*shape.length*Math.ceil(2*sub*focal*model.halfWidth/(16*d-maxHeight))**2;
  };
  const points=[],sizes=[];
  const top=bound(near);
  for(let g=top;g && points.length<budget;g--){
    report('配置を計算中',.4*Math.max(points.length/budget,(top-g)/top));
    while(depth<=far && bound(depth)>=g){
      if(tilted){
        for(const [d,z,D] of layers[depth]||[]){
          const limit=Math.ceil(D*128/focal+1);
          const scale=focal/D,cy=128+scale*((d+eyeOffset)*cos-z*sin);
          // 各天面の端までの距離はブロック中心から0.5未満。透視除算の変化も含めて広めに取る。
          const radius=1+focal*(.5+.5*(128/focal+1/D))/(D-.5);
          const y0=Math.max(0,Math.floor(cy-radius))*257,y1=Math.min(256,Math.ceil(cy+radius))*257;
          if(y0>=y1)continue;
          for(let x=-limit;x<=limit;x++){
            if(area<P){
              const cx=128-scale*x,x0=Math.max(0,Math.floor(cx-radius)),x1=Math.min(256,Math.ceil(cx+radius));
              if(x0>=x1||prefix[y1+x1]-prefix[y1+x0]===prefix[y0+x1]-prefix[y0+x0])continue;
            }
            const p=(d<<20)+((z+512)<<10)+x+512;
            add(score(p),p);
          }
        }
        depth++;
        continue;
      }
      const h=Math.floor(depth*128/focal);
      for(let z=-h;z<=h;z++)for(let x=-h;x<=h;x++){
        const p=(depth<<20)+((z+512)<<10)+x+512;
        add(score(p),p);
      }
      depth++;
    }
    const q=bins[g];
    if(!q)continue;
    while(q.length && points.length<budget){
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      const j=Math.floor(seed/4294967296*q.length),page=q.pages[j>>>10],p=page[j&1023];
      const last=--q.length;
      page[j&1023]=q.pages[last>>>10][last&1023];
      if(!(last&1023))q.pages.pop();
      const a=score(p);
      if(a===g){raster(p,0,choice); points.push(p);sizes.push(choice)}
      else add(a,p);
    }
    bins[g]=null;
  }
  bins.length=layers.length=0;
  report('配色を計算中',.4);
  const order=Uint32Array.from(points,(_,i)=>i).sort((a,b)=>depthOf(points[b])-depthOf(points[a]));
  // 大きな前景で候補が尽きた場合も、天面だけの仮配色を省く。
  // 箱の面番号に再利用しない天面バッファは、束番号+2が収まれば16ビットでよい。
  const direct=shade&&((far>300&&area>P*.4&&points.length<=area*2.5)||
    (near<baseNear&&points.length===budget&&budget<=area*2.5));
  reset(res,direct&&points.length<65535?Uint16Array:Int32Array);
  for(const i of order)raster(points[i],i+2,sizes[i]);
  // 最前面に一標本もない束だけ除き、箱の配色後に天面のRGBと被覆を同時に集計する。
  if(direct){
    rows.length=0;
    const index=new Uint32Array(points.length+2);
    for(let j=0;j<grid.length;j++)index[grid[j]]=1;
    let m=0;
    for(let i=0;i<points.length;i++)if(index[i+2]){
      index[i+2]=m+2;
      points[m]=points[i];sizes[m++]=sizes[i];
    }
    index[0]=index[1]=0;
    for(let j=0;j<grid.length;j++)grid[j]=index[grid[j]];
    points.length=sizes.length=m;
    const out={points:Uint32Array.from(points),sizes:Uint8Array.from(sizes),topGrid:grid,
      preview:new Uint8ClampedArray(P*4),ms:performance.now()-start};
    renderBoxes(out,{pixels,fov,pitch,sample,eyeOffset,plan:{area,budget,farDepth,quality},report},model,true,new Int32Array(n*n));
    return out;
  }
  const colors=fit(grid,points.length,target,pal,res,smoothWeight,passes,rounds,
    (label,f)=>report(label,.4+(f-.4)*.3));
  // 遠方から再描画。元々の最前面だけ調べれば、背後の採否は既に確定している。
  const front=grid, keep=[];
  grid=new Int32Array(n*n);
  
  for(const i of order){
    let holes=0,different=false;
    visit(points[i],a=>{
      if(front[a]!==i+2)return;
      if(!grid[a])holes++;
      else if(colors[grid[a]-2]!==colors[i])different=true;
    },sizes[i]);
    if(!different && holes<=loss)continue;
    visit(points[i],a=>{if(front[a]>=2)grid[a]=i+2},sizes[i]);
    keep.push(i);
  }
  rows.length=0;
  keep.sort((a,b)=>a-b);
  report('天面を描画中',.57);
  const preview=new Uint8ClampedArray(P*4);
  let covered=0;
  for(let i=0;i<P;i++){
    let count=0,r=0,g=0,b=0;
    for(let y=0;y<15;y++){
      let a=((i>>8)*15+y)*n+(i%256)*15;
      for(let j=a;j<a+15;j++)if(grid[j]>1){
        const rgb=pal[colors[grid[j]-2]];
        count++; r+=rgb[0]; g+=rgb[1]; b+=rgb[2];
      }
    }
    covered+=count;
    // アルファに被覆率を入れる。隙間は画面側で背景色と重ねる
    if(count)preview.set([r/count,g/count,b/count,255*count/225],4*i);
  }
  const result={sizes:Uint8Array.from(keep,i=>sizes[i]),points:Uint32Array.from(keep,i=>points[i]),colors:Uint8Array.from(keep,i=>colors[i]),preview,coverage:covered/225/area,ms:performance.now()-start};
  if(shade){
    const index=new Uint32Array(points.length+2);
    keep.forEach((id,i)=>index[id+2]=i+2);
    for(let j=0;j<grid.length;j++)grid[j]=index[grid[j]];
    result.topGrid=grid;
  }
  if(shade)renderBoxes(result,{pixels,fov,pitch,sample,eyeOffset,plan:{area,budget,farDepth,quality},report:(label,f)=>report(label,.6+(f-.4)*.65)},model,true,front);
  return result;
}

// [A; W HA]の疎な列。Hは被覆した近傍で割ってある
// 各列は1束。画素番号と、その画素での可視面積の割合を交互に格納する
function fit(grid,m,target,pal,s,W,passes,rounds,report,sky=null,plan,mask){
  const background=new Int32Array(P*3);
  const totals=new Uint16Array(P);
  const cols=Array.from({length:m},()=>[]), valid=new Uint8Array(P);
  for(let p=0;p<P;p++){
    if(!(p&4095))report('配色を計算中',.4+.05*p/P);
    if(mask&&!mask[p])continue;
    const counts=new Map();
    let total=0;
    for(let y=0;y<s;y++){
      const a=((p>>8)*s+y)*256*s+(p%256)*s;
      for(let j=a;j<a+s;j++){
        const id=grid[j],i=(sky?id>>5:id)-2;
        if(i<0)continue;
        counts.set(i,(counts.get(i)||0)+(sky?id&31:1)); total++;
      }
    }
    // 面の係数を整数化し、空の寄与は固定する。
    totals[p]=sky&&total?20*s*s:total;
    if(sky)for(let c=0;c<3;c++)background[p*3+c]=20*(s*s-total)*sky[c];
    if(total)valid[p]=1;
    for(const [i,c] of counts)cols[i].push(p,c/totals[p]);
  }
  const residual=new Float32Array(P*6), den=new Uint8Array(P);
  function neighbours(p,visit){
    for(let y=-1;y<=1;y++)for(let x=-1;x<=1;x++){
      const q=p+y*256+x;
      if((p&255)+x>=0 && (p&255)+x<256 && valid[q])visit(q,(x?1:2)*(y?1:2));
    }
  }
  for(let p=0;p<P;p++)if(valid[p]){
    neighbours(p,(_,w)=>den[p]+=w);
    for(let c=0;c<3;c++)residual[p*3+c]=background[p*3+c]/totals[p]-target[p*3+c];
  }
  const colors=new Uint8Array(m);
  function best(r,g,b){
    let min=Infinity,id=0;
    for(let i=0;i<pal.length;i++){
      const t=pal[i],cost=(r-t[0])**2+(g-t[1])**2+(b-t[2])**2;
      if(cost<min){min=cost;id=i}
    }
    return id;
  }
  // 平滑化の近傍は束をまたいで領域を再利用する。係数はすべて正なので
  // 0 を未登録とみなせる。加算順も初出順も保つ。
  const smooth=new Float64Array(P),touched=[];
  for(let i=0;i<m;i++){
    if(!(i&8191))report('配色を計算中',.45+.05*i/m);
    const a=cols[i];
    let r=0,g=0,b=0,mass=0;
    for(let j=0;j<a.length;j+=2){
      const p=a[j],w=a[j+1]; mass+=w;
      r+=w*target[p*3];g+=w*target[p*3+1];b+=w*target[p*3+2];
      neighbours(p,(q,t)=>{
        if(!smooth[q])touched.push(q);
        smooth[q]+=W*w*t/den[q];
      });
    }
    if(!mass)continue;
    const rgb=pal[colors[i]=best(r/mass,g/mass,b/mass)];
    for(let j=0;j<a.length;j+=2)for(let c=0;c<3;c++)residual[a[j]*3+c]+=a[j+1]*rgb[c];
    for(const q of touched){a.push(P+q,smooth[q]);smooth[q]=0}
    touched.length=0;
  }
  for(let p=0;p<P;p++)if(valid[p])neighbours(p,(q,w)=>{
    for(let c=0;c<3;c++)residual[(P+p)*3+c]+=W*w*residual[q*3+c]/den[p];
  });
  for(let pass=0;pass<rounds;pass++){
    report('配色を計算中',.5+.15*pass/rounds);
    for(let i=0;i<m;i++){
    const a=cols[i],old=pal[colors[i]];
    if(!a.length)continue;
    let r=0,g=0,b=0,norm=0;
    for(let j=0;j<a.length;j+=2){
      const t=a[j]*3,w=a[j+1]; norm+=w*w;
      r+=w*residual[t];g+=w*residual[t+1];b+=w*residual[t+2];
    }
    const next=pal[colors[i]=best(old[0]-r/norm,old[1]-g/norm,old[2]-b/norm)];
    if(next!==old)for(let j=0;j<a.length;j+=2)for(let c=0;c<3;c++)
      residual[a[j]*3+c]+=a[j+1]*(next[c]-old[c]);
  }
  }
  if(passes)refine(cols,colors,target,pal,totals,passes,report,background,sky,plan);
  return colors;
}

// D65光源でsRGB（0〜255）をLabに変換する
const linearTable=Float64Array.from({length:256},(_,i)=>{
  const v=i/255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4
})
function lab(r,g,b){
  function linear(v){return linearTable[v]??(v<=10.31475?v/3294.6:((v/255+.055)/1.055)**2.4)}
  return linearLab(linear(r),linear(g),linear(b))
}
function linearLab(r,g,b){
  function f(v){return v>216/24389?Math.cbrt(v):841*v/108+4/29}
  const x=f((.4124564*r+.3575761*g+.1804375*b)/.95047)
  const y=f(.2126729*r+.7151522*g+.072175*b)
  const z=f((.0193339*r+.119192*g+.9503041*b)/1.08883)
  return [116*y-16,500*(x-y),200*(y-z)]
}
function de00([l,a,b],[L,A,B]){
  const rad=Math.PI/180
  const ratio=c=>{const t=c*c*c,u=t*t*c;return Math.sqrt(u/(u+6103515625))}
  const factor=1.5-.5*ratio((Math.sqrt(a*a+b*b)+Math.sqrt(A*A+B*B))/2)
  a*=factor;A*=factor
  const c=Math.sqrt(a*a+b*b),C=Math.sqrt(A*A+B*B),m=(c+C)/2
  const h=(Math.atan2(b,a)/rad+360)%360,H=(Math.atan2(B,A)/rad+360)%360
  const dh=!c||!C?0:H-h>180?H-h-360:H-h< -180?H-h+360:H-h
  const u=!c||!C?h+H:(h+H+(Math.abs(H-h)<=180?0:h+H<360?360:-360))/2
  const cos=t=>Math.cos(t*rad)
  const T=1-.17*cos(u-30)+.24*cos(2*u)+.32*cos(3*u+6)-.20*cos(4*u-63)
  const t=((l+L)/2-50)**2
  const dl=(L-l)/(1+.015*t/Math.sqrt(20+t)),dc=(C-c)/(1+.045*m)
  const dH=2*Math.sqrt(c*C)*Math.sin(dh*rad/2)/(1+.015*m*T)
  return Math.sqrt(dl*dl+dc*dc+dH*dH-2*ratio(m)*Math.sin(60*rad*Math.exp(-(((u-275)/25)**2)))*dc*dH)
}

// 色替えや2束の交換で変わる画素だけを比較する
function refine(cols,colors,target,pal,totals,passes,report,background,sky,plan){
  const sums=background, goals=[], cost=new Float64Array(P)
  const previous=new Int32Array(P).fill(-1), partner=new Int32Array(cols.length).fill(-1)
  for(let i=0;i<cols.length;i++){
    const a=cols[i]
    let largest=0
    for(let j=0;j<a.length;j+=2){
      const p=a[j]
      if(p>=P){a.length=j;break}
      const n=a[j+1]=Math.round(a[j+1]*totals[p])
      if(n>largest && previous[p]>=0){partner[i]=previous[p];largest=n}
      previous[p]=i
      for(let c=0;c<3;c++)sums[3*p+c]+=n*pal[colors[i]][c]
    }
  }
  // 箱では最初から丸め前の値で探索。天面の間引き用の配色は従来通り。
  if(sky){
    for(let p=0;p<P;p++)if(totals[p]){
      const j=p*3
      goals[p]=lab(target[j],target[j+1],target[j+2])
    }
    searchPairs(cols,colors,pal,sums,goals,report,target,partner,plan)
    return
  }
  const rounded=new Uint8ClampedArray(3)
  function error(p,r,g,b,limit=Infinity){
    rounded[0]=r/totals[p];rounded[1]=g/totals[p];rounded[2]=b/totals[p]
    const value=lab(rounded[0],rounded[1],rounded[2])
    // ΔE00 の明度項だけでも残りの許容量を超えれば棄却
    const L=goals[p][0],t=((L+value[0])/2-50)**2
    if(Math.abs(L-value[0])>(limit+1e-8)*(1+.015*t/Math.sqrt(20+t)))return Infinity
    return de00(goals[p],value)
  }
  for(let p=0;p<P;p++)if(totals[p]){
    const j=3*p
    goals[p]=lab(target[j],target[j+1],target[j+2])
    cost[p]=error(p,sums[j],sums[j+1],sums[j+2])
  }
  const stamp=new Uint32Array(P),checked=new Uint32Array(cols.length)
  let tick=1
  function change(a,from,to,commit,limit=Infinity){
    const r=to[0]-from[0],g=to[1]-from[1],b=to[2]-from[2]
    let diff=0,remaining=limit
    for(let j=0;j<a.length;j+=2){
      const p=a[j],k=3*p,n=a[j+1]
      const R=sums[k]+r*n,G=sums[k+1]+g*n,B=sums[k+2]+b*n
      const next=error(p,R,G,B,remaining)
      diff+=next-cost[p]
      remaining-=next
      if(remaining< -1e-8)return Infinity
      if(commit){stamp[p]=++tick;sums[k]=R;sums[k+1]=G;sums[k+2]=B;cost[p]=next}
    }
    return diff
  }
  for(let pass=0;pass<passes;pass++)for(let i=0;i<cols.length;i++){
    if(!(i&8191))report('配色を計算中',.65+.3*(pass+i/cols.length)/passes);
    const a=cols[i]
    if(!a.length)continue
    const old=colors[i]
    let best=old,min=-1e-10,total=0
    let dirty=false
    for(let j=0;j<a.length;j+=2){
      total+=cost[a[j]]
      if(stamp[a[j]]>=checked[i])dirty=true
    }
    checked[i]=tick+1
    // 前回以降に対象画素が不変なら単色の最適解は同じ。交換は相手も変わり得る。
    if(dirty){
      for(let c=0;c<pal.length;c++)if(c!==old){
        const diff=change(a,pal[old],pal[c],false,total+min)
        if(diff<min){min=diff;best=c}
      }
    }
    if(best!==old){
      change(a,pal[old],pal[best],true)
      colors[i]=best
    }
    const k=partner[i]
    if(k<0||colors[k]===best)continue
    // 交換する2束が同じ画素に重なる場合は、丸める前に寄与の差を取る
    const net=a.slice()
    for(let j=0;j<cols[k].length;j+=2){
      const p=cols[k][j],n=cols[k][j+1]
      let t=0
      while(t<net.length&&net[t]!==p)t+=2
      if(t===net.length)net.push(p,-n)
      else net[t+1]-=n
    }
    if(change(net,pal[best],pal[colors[k]],false)<-1e-10){
      change(net,pal[best],pal[colors[k]],true)
      colors[i]=colors[k];colors[k]=best
    }
  }
}

// 同じ配置で箱モデルの配色前後を比較。face の下位3ビットは陰影×5。
function renderBoxes(out,{pixels,fov,pitch,sample,eyeOffset,plan,report},candle,recolor,face){
 const start=performance.now(),{points,sizes,colors,preview}=out;
 const N=3840,F=1920/Math.tan(fov*Math.PI/360),s=Math.sin(pitch*Math.PI/180),c=Math.cos(pitch*Math.PI/180)
 // 天面の最前面を記録した領域を面番号に再利用し、深度だけ帯単位で更新する。
 face.fill(0)
 const H=240,depth=new Float64Array(N*H)
 const row=(a,b)=>Math.ceil(1919.5+F*(a*c-b*s)/(a*s+b*c))
 let radius=0,min=Infinity,max=0,range=0
 for(let y0=0;y0<N;y0+=H){
   depth.fill(Infinity)
   for(let i=0;i<points.length;i++){
     const p=points[i],x=pointX(p),z=pointZ(p),d=depthOf(p)+eyeOffset
     if(!y0){
       radius=Math.max(radius,Math.hypot(x,z));min=Math.min(min,d);max=Math.max(max,d)
       range=Math.max(range,Math.hypot(x,z,d))
     }
     if(Math.min(row(d-1,z+.5),row(d,z+.5))>=y0+H||
        Math.max(row(d-1,z-.5),row(d,z-.5))<=y0)continue
     for(const [tx,tz,h] of candle.shapes[(sizes?.[i]??4)-1]){
       const X=x+tx/16-.5,Z=z+tz/16-.5,A=d-h/16,r=1/16
       const D=A*s+(Z-r)*c,E=d*s+(Z+r)*c
       const left=Math.max(0,Math.floor(1920-F*(X+r)/(X+r>0?D:E)))
       const right=Math.min(N,Math.ceil(1920-F*(X-r)/(X-r>0?E:D)))
       for(let y=Math.max(y0,Math.min(row(A,Z+r),row(d,Z+r))),end=Math.min(y0+H,Math.max(row(A,Z-r),row(d,Z-r)));y<end;y++){
         const v=(y-1919.5)/F,dy=s+v*c,dz=c-v*s
         const top=A/dy,enter=Math.max(top,(Z-Math.sign(dz)*r)/dz),exit=Math.min(d/dy,(Z+Math.sign(dz)*r)/dz)
         if(enter>exit)continue
         for(let j=left;j<right;j++){
           const dx=(1919.5-j)/F,u=Math.sign(dx)*r,t=Math.max(enter,(X-u)/dx),k=y*N+j
           if(t<=Math.min(exit,(X+u)/dx)&&t<depth[k-y0*N]){
             depth[k-y0*N]=t;face[k]=(i+2)*32+(t===top?20:t===enter?18:16)
           }
         }
       }
     }
   }

 }
 const sky=boxSky,target=new Float32Array(P*3);
 const areas=new Uint32Array(points.length*3);
 const hits=out.boxHits=new Uint8Array(P),mask=new Uint8Array(P);
 for(let p=0;p<P;p++){
   const [r,g,b,a]=pixels.subarray(4*p,4*p+4);
   target.set([r,g,b],3*p);
   mask[p]=a>=128&&(!sample||r+g+b>60);
   for(let y=0;y<15;y++){
     const j=((p>>8)*15+y)*N+(p&255)*15;
     for(let k=j;k<j+15;k++){
       const id=face[k];
       if(!id)continue;
       hits[p]++;
       if(mask[p])areas[((id>>5)-2)*3+(20-(id&31))/2]++;
     }
   }
 }
 function draw(palette){
   const rgb=new Float32Array(3*P);
   for(let p=0;p<P;p++){
     let r=0,g=0,b=0;
     for(let y=0;y<15;y++){
       const j=((p>>8)*15+y)*N+(p&255)*15;
       for(let k=j;k<j+15;k++){
         const id=face[k],col=id?candle.palette[palette[(id>>5)-2]]:sky,w=id?id&31:20;
         r+=w*col[0];g+=w*col[1];b+=w*col[2];
       }
     }
     rgb.set([r/4500,g/4500,b/4500],3*p);
   }
   return rgb;
 }
 const before=colors?draw(colors):null;
 out.faceAreas=areas;
 out.box=before;
 if(recolor){
   if(colors){out.topColors=colors;out.topPreview=preview.slice()}
   out.colors=fit(face,points.length,target,candle.palette,15,2,2,10,report,sky,plan,mask);
   out.box=draw(out.colors);
   if(before)out.before=before;
   let covered=0;
   for(let p=0;p<P;p++){
     let hits=0,r=0,g=0,b=0;
     for(let y=0;y<15;y++){
       const j=((p>>8)*15+y)*N+(p&255)*15;
       for(let k=j;k<j+15;k++)if(out.topGrid[k]>1){
         const col=candle.palette[out.colors[out.topGrid[k]-2]];
         hits++;r+=col[0];g+=col[1];b+=col[2];
       }
     }
     covered+=hits;
     if(hits)preview.set([r/hits,g/hits,b/hits,255*hits/225],4*p);
   }
   out.coverage=covered/225/plan.area;
   delete out.topGrid;
 }
 Object.assign(out,{radius,min,max,range,boxMs:performance.now()-start});
 if(recolor)out.ms+=out.boxMs;
 return out;
}
