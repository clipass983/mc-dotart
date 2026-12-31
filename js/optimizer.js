const P=65536;
function optimize({pixels,budget,k,fov,sample},model){
  const near=budget<=50000?40:60,passes=2,rounds=10,loss=0,far=400;
  const res=15,smoothWeight=2;
  const start=performance.now(), {shape,maxHeight}=model.projection(k), pal=model.palette;
  const fg=new Uint8Array(P), target=new Float32Array(P*3);
  let area=0;
  for(let i=0;i<P;i++){
    let sum=0;
    for(let c=0;c<3;c++) sum+=target[i*3+c]=pixels[4*i+c];
    if(pixels[4*i+3]>=128 && (!sample || sum>60)) { fg[i]=1; area++; }
  }
  if(!area) throw Error('不透明な部分がありません');
  let shown=-1;
  const report=(label,frac)=>{
    const pct=Math.min(99,Math.floor(frac*100));
    if(pct!==shown){shown=pct;postMessage({phase:label+' '+pct+'%'})}
  };
  report('配置を計算中',0);
  const focal=128/Math.tan(fov*Math.PI/360);

  let sub,n,grid;
  // 投影した区間を軸ごとに覚えておく。同じ深さで使い回す
  const stride=4*shape.length, spans=new Int16Array(401*1024*stride);
  function reset(s,placing=false){
    sub=s; n=s*256; grid=placing ? new Uint8Array(n*n) : new Int32Array(n*n);
    for(let d=near;d<=far;d++){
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
  // X、Z（512を足す）と深さを10ビットずつ詰める
  function score(code){
    const base=(code>>>20)*1024*stride;
    let x=base+(code&1023)*stride,z=base+((code>>>10)&1023)*stride+2,gain=0;
    for(let j=0;j<shape.length;j++,x+=4,z+=4){
      const left=spans[x],right=spans[x+1],end=spans[z+1];
      for(let y=spans[z];y<end;y++)
        for(let a=y*n+left,b=y*n+right;a<b;a++)gain+=values[bands[a]];
    }
    return gain;
  }
  function visit(code,fn){
    const base=(code>>>20)*1024*stride;
    let x=base+(code&1023)*stride,z=base+((code>>>10)&1023)*stride+2;
    for(let j=0;j<shape.length;j++,x+=4,z+=4)
      for(let y=spans[z];y<spans[z+1];y++)
        for(let a=y*n+spans[x],b=y*n+spans[x+1];a<b;a++)fn(a);
  }
  function raster(code,paint){
    const base=(code>>>20)*1024*stride;
    let x=base+(code&1023)*stride,z=base+((code>>>10)&1023)*stride+2;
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
  // 配色が15×15ならプレビューでも同じ格子を使う
  reset(15,true);
  const bands=grid, weight=10, remaining=new Float64Array(20);
  const values=Uint8Array.from({length:20},(_,id)=>
    id===0 ? 0 : id===1 ? 2 : id<4 ? weight : id<12 ? 6 : 4);
  const density=shape.length*(model.halfWidth*focal/(8*near))**2*budget/area;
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
  const bins=[];
  function add(g,p){if(g)(bins[g]??=[]).push(p)}
  let seed=42;
  // その利得に届く深さだけ列挙する
  let depth=near;
  const bound=d=>weight*shape.length*Math.ceil(2*sub*focal*model.halfWidth/(16*d-maxHeight))**2;
  const points=[];
  const top=bound(near);
  for(let g=top;g && points.length<budget;g--){
    report('配置を計算中',.4*Math.max(points.length/budget,(top-g)/top));
    while(depth<=far && bound(depth)>=g){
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
      const j=Math.floor(seed/4294967296*q.length), p=q[j];
      q[j]=q[q.length-1]; q.pop();
      const a=score(p);
      if(a===g){raster(p,0); points.push(p)}
      else add(a,p);
    }
    bins[g]=null;
  }
  report('配色を計算中',.4);
  const order=Uint32Array.from(points,(_,i)=>i).sort((a,b)=>(points[b]>>>20)-(points[a]>>>20));
  function draw(s){
    reset(s);
    for(const i of order)raster(points[i],i+2);
  }
  draw(res);
  const colors=fit(grid,points.length,target,pal,res,smoothWeight,passes,rounds,report);
  if(res!==15)draw(15);
  // 遠方から再描画。元々の最前面だけ調べれば、背後の採否は既に確定している。
  const front=grid, keep=[];
  grid=new Int32Array(n*n);
  
  for(const i of order){
    let size=0,seen=0,holes=0,different=false;
    visit(points[i],a=>{
      if(front[a]<2)return;
      size++;
      if(front[a]!==i+2)return;
      seen++;
      if(!grid[a])holes++;
      else if(colors[grid[a]-2]!==colors[i])different=true;
    });
    if(!different && holes<=loss)continue;
    visit(points[i],a=>{if(front[a]>=2)grid[a]=i+2});
    keep.push(i);
  }
  keep.sort((a,b)=>a-b);
  report('仕上げ中',.95);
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
  return {points:Uint32Array.from(keep,i=>points[i]),colors:Uint8Array.from(keep,i=>colors[i]),preview,coverage:covered/225/area,ms:performance.now()-start};
}

// [A; W HA]の疎な列。Hは被覆した近傍で割ってある
function fit(grid,m,target,pal,s,W,passes,rounds,report){
  const totals=new Uint16Array(P);
  const cols=Array.from({length:m},()=>[]), valid=new Uint8Array(P);
  for(let p=0;p<P;p++){
    if(!(p&4095))report('配色を計算中',.4+.05*p/P);
    const counts=new Map();
    let total=0;
    for(let y=0;y<s;y++){
      const a=((p>>8)*s+y)*256*s+(p%256)*s;
      for(let j=a;j<a+s;j++){
        const i=grid[j]-2;
        if(i<0)continue;
        counts.set(i,(counts.get(i)||0)+1); total++;
      }
    }
    totals[p]=total;
    if(total)valid[p]=1;
    for(const [i,c] of counts)cols[i].push(p,c/total);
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
    for(let c=0;c<3;c++)residual[p*3+c]=-target[p*3+c];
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
  for(let i=0;i<m;i++){
    if(!(i&8191))report('配色を計算中',.45+.05*i/m);
    const a=cols[i], smooth=new Map();
    let r=0,g=0,b=0,mass=0;
    for(let j=0;j<a.length;j+=2){
      const p=a[j],w=a[j+1]; mass+=w;
      r+=w*target[p*3];g+=w*target[p*3+1];b+=w*target[p*3+2];
      neighbours(p,(q,t)=>smooth.set(q,(smooth.get(q)||0)+W*w*t/den[q]));
    }
    if(!mass)continue;
    const rgb=pal[colors[i]=best(r/mass,g/mass,b/mass)];
    for(let j=0;j<a.length;j+=2)for(let c=0;c<3;c++)residual[a[j]*3+c]+=a[j+1]*rgb[c];
    for(const [q,w] of smooth)a.push(P+q,w);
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
  if(passes)refine(cols,colors,target,pal,totals,passes,report);
  return colors;
}

// D65 sRGB (0..255) → Lab
const linearTable=Float64Array.from({length:256},(_,i)=>{
  const v=i/255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4
})
function lab(r,g,b){
  function linear(v){return linearTable[v]??(v<=10.31475?v/3294.6:((v/255+.055)/1.055)**2.4)}
  function f(v){return v>216/24389?Math.cbrt(v):841*v/108+4/29}
  r=linear(r);g=linear(g);b=linear(b);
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

// Compare only pixels touched by a recolour or a two-bundle swap.
function refine(cols,colors,target,pal,totals,passes,report){
  const sums=new Int32Array(P*3), goals=[], cost=new Float64Array(P)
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
    // Signed counts combine both contributions before rounding.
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
