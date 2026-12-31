const P=65536;
function optimize({pixels,budget,k=4,fov,sample,pitch=85,mixed=true,farDepth,eyeOffset=0,maxDrop=farDepth<400?farDepth:511,minDrop=1},model){
  if(!Number.isFinite(pitch)||pitch<30||pitch>90)throw RangeError('pitch: 30–90');
  const sin=Math.sin(pitch*Math.PI/180), cos=Math.cos(pitch*Math.PI/180);
  // 浅い配置では最後に光軸距離30まで使う。10万帯は主走査も手前に寄せる。
  const shallow=farDepth<=300,closest=shallow?30:40;
  const near=shallow&&budget>=100000&&budget<150000?48:
    budget<=50000?40:budget<=100000?60:64;
  const far=Math.min(400,Math.max(80,farDepth||400));
  const res=15;
  const start=performance.now(), {shape}=model.projection(mixed?4:k);
  const fg=new Uint8Array(P);
  let area=0;
  for(let i=0;i<P;i++){
    let sum=0;
    for(let c=0;c<3;c++) sum+=pixels[4*i+c];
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

  const sub=res,n=sub*256,grid=new Uint8Array(n*n);
  for(let p=0;p<P;p++)if(fg[p])for(let y=0;y<sub;y++){
    const a=((p>>8)*sub+y)*n+(p&255)*sub;
    grid.fill(1,a,a+sub);
  }
  // d は目からブロック底までの鉛直差。光軸方向の距離で候補を分ける。
  const layers=[];
  {
    for(let d=Math.max(1,minDrop);d<=Math.min(511,maxDrop);d++)for(let z=-511;z<512;z++){
      // ブロック座標は整数のまま、投影だけ立ち目線に補正する。
      const a=d+eyeOffset,D=a*sin+z*cos, v=a*cos-z*sin;
      if(D<closest||D>=far+1||Math.abs(v)>D*128/focal+1)continue;
      (layers[Math.floor(D)]??=[]).push([d,z,D]);
    }
  }
  // 天面の両端を投影し、各走査線の中心で水平倍率を求める。
  // 次の prepare 呼び出しまで有効。候補ごとの配列生成を避ける。
  const rowSet=[[],[],[],[],[]];
  function prepare(d,z,only){

    for(let count=mixed?1:k;count<=(mixed?4:k);count++){
      if(only&&count!==only)continue;
      const lines=rowSet[count];lines.length=0;
      const F=focal*sub, mid=n/2-.5;
      for(const [tx,tz,h] of model.shapes[count-1]){
        const a=d+eyeOffset-h/16,b=z+tz/16-.5,r=model.halfWidth/16;
        const row=u=>Math.ceil(mid+F*(a*cos-u*sin)/(a*sin+u*cos));
        for(let y=Math.max(0,row(b+r)),end=Math.min(n,row(b-r));y<end;y++){
          const scale=(F*sin+(y-mid)*cos)/a;
          lines.push(y*n,mid-(tx/16-.5+r)*scale,mid-(tx/16-.5-r)*scale,scale);
        }
      }
    }
    return rowSet;
  }
  const points=[],sizes=[];
  // 8×8 標本ごとに未被覆数を管理。ゼロになったタイルは即座に除外。
  const tiles=new Uint8Array(480*480);
  for(let y=0;y<n;y++)for(let x=0;x<n;x++)tiles[(y>>3)*480+(x>>3)]+=grid[y*n+x];
  function empty(cx,cy,r){
    const x0=Math.max(0,(cx-r)>>3),x1=Math.min(479,(cx+r)>>3);
    for(let y=Math.max(0,(cy-r)>>3);y<=Math.min(479,(cy+r)>>3);y++)
      for(let x=x0;x<=x1;x++)if(tiles[y*480+x])return false;
    return true;
  }

  const counts=new Uint16Array(grid.length);
  const used=new Set();
  // [探索する最遠層, 新しく覆う標本数の下限]。最後だけ近距離を解禁する。
  const phases=[[90,130],[115,75],[145,38],[170,16],[210,5],[far,1],[near-1,1]].filter(([d])=>d>=40);
  for(const [phase,[limitD,threshold]] of phases.entries()){
    const first=limitD<near?closest:near;
    for(let depth=first;depth<=limitD && points.length<budget*1.6;depth++){
      if((depth-first)%32===0){

        report('配置を計算中',.4*(phase+(depth-first)/(limitD-first+1))/phases.length);
      }
      // 予算に余裕がある場合、穴埋めには投影の小さい遠い束を先に試す。
      const plane=shallow&&budget>=150000&&limitD<near?limitD+first-depth:depth;
      for(const [d,z,D] of layers[plane]||[]){
        let lines;
        const scale=sub*focal/D,cy=n/2+scale*((d+eyeOffset)*cos-z*sin);
        // ろうそく端の中心からのずれは水平0.1875、鉛直0.375以下。
        const radius=1+sub*focal*(.43+.43*(128/focal+1/D))/(D-.43);
        const limit=Math.ceil(D*128/focal+1);
        for(let x=-limit;x<=limit && points.length<budget*1.6;x++){
          if(empty(n/2-scale*x,cy,radius))continue;
          const code=(d<<20)+((z+512)<<10)+x+512;
          if(used.has(code))continue;
          lines??=prepare(d,z);
          let best=threshold-1,choice=0;
          for(let count=mixed?4:k;count>=(mixed?1:k);count--){
            const a=lines[count];
            let gain=0;
            for(let q=0;q<a.length;q+=4){
              const base=a[q],u=x*a[q+3],end=base+Math.min(n,Math.ceil(a[q+2]-u));
              for(let j=base+Math.max(0,Math.ceil(a[q+1]-u));j<end;j++)gain+=grid[j];
            }
            if(gain>best){best=gain;choice=count}
          }
          if(!choice)continue;
          points.push(code);used.add(code);
          sizes.push(choice);
          const a=lines[choice];
          for(let q=0;q<a.length;q+=4){
            const base=a[q],u=x*a[q+3],end=base+Math.min(n,Math.ceil(a[q+2]-u));
            for(let j=base+Math.max(0,Math.ceil(a[q+1]-u));j<end;j++){
              counts[j]++;
              if(grid[j]){
                tiles[((base/n)>>3)*480+((j-base)>>3)]--;
                grid[j]=0;
              }
            }
          }
        }
      }
    }
  }
  function visit(i,fn){
    const code=points[i],x=pointX(code),a=prepare(depthOf(code),pointZ(code),sizes[i])[sizes[i]];
    for(let q=0;q<a.length;q+=4){
      const base=a[q],u=x*a[q+3],end=base+Math.min(n,Math.ceil(a[q+2]-u));
      for(let j=base+Math.max(0,Math.ceil(a[q+1]-u));j<end;j++)fn(j);
    }
  }
  // 近い束から、取り除いても前景の被覆が変わらないものを間引く。
  const order=Uint32Array.from(points,(_,i)=>i).sort((a,b)=>depthOf(points[a])-depthOf(points[b]));
  for(const i of order){
    let unique=false;
    visit(i,j=>{if(counts[j]===1&&fg[Math.floor(j/n/15)*256+Math.floor(j%n/15)])unique=true});
    if(!unique){
      visit(i,j=>counts[j]--);
      sizes[i]=0;
    }
  }
  let excess=sizes.reduce((n,k)=>n+Number(k>0),0)-budget;
  // 枠を超えた場合は単独で覆う標本が少ない束から再判定して外す。
  for(let loss=1;excess>0;loss*=2){
    for(const i of order){
      if(!sizes[i])continue;
      let unique=0;
      visit(i,j=>{if(counts[j]===1&&fg[Math.floor(j/n/15)*256+Math.floor(j%n/15)])unique++});
      if(unique>loss)continue;
      visit(i,j=>counts[j]--);
      sizes[i]=0;
      if(!--excess)break;
    }
  }
  let kept=0;
  for(let i=0;i<points.length;i++)if(sizes[i]){
    points[kept]=points[i];sizes[kept++]=sizes[i];
  }
  points.length=sizes.length=kept;
  report('配色を計算中',.4);
  const result={points:Uint32Array.from(points),sizes:Uint8Array.from(sizes),timings:{placement:performance.now()-start}};
  // 天面は近い順に最初の色だけを記録。配置時の領域を再利用する。
  const front=grid.fill(0);
  const sorted=Uint32Array.from(points,(_,i)=>i).sort((a,b)=>depthOf(points[b])-depthOf(points[a]));
  renderBoxes(result,{pixels,fov,pitch,sample,eyeOffset,report},model,counts.buffer);
  const preview=result.preview=new Uint8ClampedArray(P*4);
  for(let t=sorted.length-1;t>=0;t--){
    const i=sorted[t],id=result.colors[i]+1;
    visit(i,j=>{if(!front[j])front[j]=id});
  }
  let covered=0;
  for(let p=0;p<P;p++)if(fg[p]){
    let hits=0,r=0,g=0,b=0;
    for(let y=0;y<sub;y++){
      const a=((p>>8)*sub+y)*n+(p&255)*sub;
      for(let j=a;j<a+sub;j++)if(front[j]){
        const rgb=model.palette[front[j]-1];
        hits++;r+=rgb[0];g+=rgb[1];b+=rgb[2];
      }
    }
    covered+=hits;
    if(hits)preview.set([r/hits,g/hits,b/hits,255*hits/225],4*p);
  }
  result.coverage=covered/225/area;
  result.ms=performance.now()-start;
  result.timings.preview=result.ms-result.timings.placement-result.boxMs;
  return result;
}

// 各列は1束。画素番号と、その画素での可視面積の割合を交互に格納する
function fit(cols,target,pal,passes,rounds,report,background,totals,timings,buffer){
  const start=performance.now(),m=cols.length;
  const residual=new Float32Array(P*3);
  for(let p=0;p<P;p++)if(totals[p]){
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
  for(let i=0;i<m;i++){
    if(!(i&8191))report('配色を計算中',.45+.05*i/m);
    const a=cols[i];
    let r=0,g=0,b=0,mass=0;
    for(let j=0;j<a.length;j+=2){
      const p=a[j],w=a[j+1]; mass+=w;
      r+=w*target[p*3];g+=w*target[p*3+1];b+=w*target[p*3+2];
    }
    if(!mass)continue;
    const rgb=pal[colors[i]=best(r/mass,g/mass,b/mass)];
    for(let j=0;j<a.length;j+=2)for(let c=0;c<3;c++)residual[a[j]*3+c]+=a[j+1]*rgb[c];
  }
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
  const local=performance.now();
  timings.fit=local-start;
  refine(cols,colors,target,pal,totals,passes,report,background,buffer);
  timings.refine=performance.now()-local;
  return colors;
}

// D65光源でsRGB（0〜255）をLabに変換する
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

// 色替えや2束の交換で変わる画素だけを比較する
function refine(cols,colors,target,pal,totals,passes,report,background,buffer){
  const sums=background, goals=[], cost=new Float64Array(P)
  const previous=new Int32Array(P).fill(-1), partner=new Int32Array(cols.length).fill(-1)
  for(let i=0;i<cols.length;i++){
    const a=cols[i]
    let largest=0
    for(let j=0;j<a.length;j+=2){
      const p=a[j]
      const n=a[j+1]=Math.round(a[j+1]*totals[p])
      if(n>largest && previous[p]>=0){partner[i]=previous[p];largest=n}
      previous[p]=i
      for(let c=0;c<3;c++)sums[3*p+c]+=n*pal[colors[i]][c]
    }
  }
  const rounded=new Uint8ClampedArray(3)
  // 同一の目標色と丸め後の RGB に対する ΔE00 を再利用する。
  // ラスタライズ済みの領域を使用。衝突時は両方の色を照合する。
  const size=1<<20,keys=new Uint32Array(buffer,0,size).fill(0)
  const inputs=new Uint32Array(buffer,4*size,size),values=new Float64Array(buffer,8*size,size)
  const targets=new Uint32Array(P)
  function error(p,r,g,b,limit=Infinity){
    rounded[0]=r/totals[p];rounded[1]=g/totals[p];rounded[2]=b/totals[p]
    const key=1+(rounded[0]<<16)+(rounded[1]<<8)+rounded[2],src=targets[p]
    const slot=(Math.imul(key,0x9e3779b1)^Math.imul(src,0x85ebca6b))>>>12
    if(keys[slot]===key&&inputs[slot]===src)return values[slot]
    const value=lab(rounded[0],rounded[1],rounded[2])
    // ΔE00 の明度項だけでも残りの許容量を超えれば棄却
    const L=goals[p][0],t=((L+value[0])/2-50)**2
    if(Math.abs(L-value[0])>(limit+1e-8)*(1+.015*t/Math.sqrt(20+t)))return Infinity
    keys[slot]=key;inputs[slot]=src
    return values[slot]=de00(goals[p],value)
  }
  for(let p=0;p<P;p++)if(totals[p]){
    const j=3*p
    targets[p]=(target[j]<<16)+(target[j+1]<<8)+target[j+2]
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

// 箱の前面を深度比較し、可視部分だけで配色する。face の下位3ビットは陰影×5。
function renderBoxes(out,{pixels,fov,pitch,sample,eyeOffset,report},candle,buffer){
 const start=performance.now(),{points,sizes}=out;
 const N=3840,F=1920/Math.tan(fov*Math.PI/360),s=Math.sin(pitch*Math.PI/180),c=Math.cos(pitch*Math.PI/180)
 // 16画素行ずつ処理。深度と面番号を配置時の counts 領域に重ねる。
 const H=240,len=N*H,depth=new Float64Array(buffer,0,len),face=new Int32Array(buffer,len*8,len);
 const sky=[135,206,235],target=new Float32Array(P*3),areas=new Uint32Array(points.length*3);
 const background=new Int32Array(P*3),totals=new Uint16Array(P);
 const cols=Array.from({length:points.length},()=>[]);
 let radius=0,min=Infinity,max=0,range=0
 const row=(a,b)=>Math.ceil(1919.5+F*(a*c-b*s)/(a*s+b*c))
 for(let y0=0;y0<N;y0+=H){
   depth.fill(Infinity);face.fill(0);
   for(let i=0;i<points.length;i++){
     const p=points[i],x=pointX(p),z=pointZ(p),d=depthOf(p)+eyeOffset
     if(!y0){
       radius=Math.max(radius,Math.hypot(x,z));min=Math.min(min,d);max=Math.max(max,d)
       range=Math.max(range,Math.hypot(x,z,d))
     }
     // 全ての芯を含むブロックの上下界
     if(Math.min(row(d-1,z+.5),row(d,z+.5))>=y0+H||
        Math.max(row(d-1,z-.5),row(d,z-.5))<=y0)continue;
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
           const dx=(1919.5-j)/F,u=Math.sign(dx)*r,t=Math.max(enter,(X-u)/dx),k=(y-y0)*N+j
           if(t<=Math.min(exit,(X+u)/dx)&&t<depth[k]){
             depth[k]=t;face[k]=(i+2)*8+(t===top?5:t===enter?4:3)
           }
         }
       }
     }
   }

   const first=y0/15*256;
   for(let p=first;p<first+H/15*256;p++){
     const [r,g,b,a]=pixels.subarray(4*p,4*p+4);
     target.set([r,g,b],3*p);
     let total=0;
     if(a>=128&&(!sample||r+g+b>60)){
       const weights=new Map();
       for(let y=0;y<15;y++){
         const j=(((p>>8)*15-y0)+y)*N+(p&255)*15;
         for(let k=j;k<j+15;k++){
           const id=face[k];
           if(!id)continue;
           const i=(id>>3)-2,w=id&7;
           areas[i*3+5-w]++;
           weights.set(i,(weights.get(i)||0)+w);total++;
         }
       }
       for(const [i,w] of weights)cols[i].push(p,w/1125);
     }
     totals[p]=total?1125:0;
     for(let j=0;j<3;j++)background[3*p+j]=5*(225-total)*sky[j];
   }
   report('配色を計算中',.4+.05*(y0+H)/N);
 }
 out.faceAreas=areas;
 const fitStart=performance.now();
 out.timings.raster=fitStart-start;
 out.colors=fit(cols,target,candle.palette,4,6,report,background,totals,out.timings,buffer);
 const drawStart=performance.now();
 // refine が background に最終色の加重和を残す。空も含め分母は 225×5。
 out.box=Float32Array.from(background,v=>v/1125);
 out.timings.draw=performance.now()-drawStart;
 Object.assign(out,{radius,min,max,range,boxMs:performance.now()-start});
 return out;
}
