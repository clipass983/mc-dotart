const P=65536;
function optimize({pixels,budget,k=4,fov,sample,pitch=85,mixed=true,farDepth,eyeOffset=0,maxDrop=farDepth<400?farDepth:511,minDrop=1,quality=false,candleCap=0,calcMode=''},model){
  pixels=colorTargets(pixels,sample);
  if(!Number.isFinite(pitch)||pitch<10||pitch>90)throw RangeError('pitch: 10–90');
  const sin=Math.sin(pitch*Math.PI/180), cos=Math.cos(pitch*Math.PI/180);
  // 浅い配置では最後に光軸距離30まで使う。10万帯は主走査も手前に寄せる。
  const shallow=farDepth<=300;
  // 品質優先では手前の大きい束を置かず、奥の細かい束で色を混ぜる。
  // 角度が浅いほど手前から置く。70度以上は今まで通り。
  const angleT=Math.max(0,Math.min(1,(70-pitch)/40));
  const baseNear=quality&&!shallow?Math.round(100-60*angleT):
    Math.min(shallow&&budget>=100000&&budget<150000?48:
      budget<=50000?40:budget<=100000?60:64,Math.round(64-24*angleT));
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
  if(!area) throw Error('縮小後に不透明度が50%以上の画素がありません。透明度を下げるか、絵を大きくしてください。');
  let shown=-1;
  const report=(label,frac)=>{
    const pct=Math.min(99,Math.floor(frac*100));
    if(pct!==shown){shown=pct;postMessage({phase:label+' '+pct+'%'})}
  };
  report('配置を計算中',0);
  const focal=128/Math.tan(fov*Math.PI/360);
  const near=mixed?projectionNear(baseNear,focal,sin,area,budget,shape,model.halfWidth):baseNear;
  const closest=Math.min(near,shallow?30:40);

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
  function empty(cx,cy,rx,ry){
    const x0=Math.max(0,(cx-rx)>>3),x1=Math.min(479,(cx+rx)>>3);
    for(let y=Math.max(0,(cy-ry)>>3);y<=Math.min(479,(cy+ry)>>3);y++)
      for(let x=x0;x<=x1;x++)if(tiles[y*480+x])return false;
    return true;
  }

  // 間引きで何度も使う天面の区間を保存。開始位置は24ビット、長さは8ビット。
  const spans=[],offsets=[0];
  let spanCount=0;
  const counts=new Uint16Array(grid.length);
  const used=new Set(),words=new DataView(grid.buffer);
  // 1画素に4束を割り当てられる場合、主走査の最大投影幅を平坦部で4%、
  // 輪郭で20%まで絞る。束が少ないときは制限を二次的に弱める。
  const room=Math.min(1,budget/(4*area))**2;
  const plain=Math.max(4.8,focal/near*(1-.04*room));
  const edge=Math.max(4,focal/near*(1-.2*room));
  const limitSize=mixed&&bundleScaleLimits(pixels,fg,plain,edge,52);
  const frontEnd=Math.max(near-1,Math.ceil(focal/edge)-1);
  // [開始層, 終了層, 新しく覆う標本数の下限, 逆順で全形状を解禁]。
  // まず輪郭で大きい束を避ける。穴がまとまって残った所だけ先に制限を外し、
  // 最後にまだ空いている座標を奥から再訪する。
  // 大面積を埋める段階は奥の小さい投影を優先し、同点なら少ない本数を選ぶ。
  // 終盤は孤立した1標本を拾う前に、複数の穴をまとめて埋める。
  // 品質優先は奥から置き、新しく覆う標本がある束だけ残す。
  // 浅い角度では奥から置くと手前に届く前に予算を使い切るため、標準の走査を使う。
  const phases=calcMode==='speed'?[[near,145,38],[near,far,3],[near,far,1]]:
    quality&&!shallow&&pitch>=70?[[far,near,1]]:
    [[near,90,130],[near,115,75],[near,145,38],[near,170,16],
    [Math.max(closest,Math.ceil(near*.96)),frontEnd,24,true],
    [near,210,5],[near,far,3],[near,far,2],[near,far,1],[closest,frontEnd,1,true]];
  for(const [phase,[first,limitD,threshold,unlock]] of phases.entries()){
    for(let depth=first;(first<=limitD?depth<=limitD:depth>=limitD) && points.length<budget*(calcMode==='speed'?1.15:calcMode==='efficiency'?2.5:1.6);depth+=first<=limitD?1:-1){
      if((depth-first)%32===0){

        report('配置を計算中',.4*(phase+(depth-first)/(limitD-first+1))/phases.length);
      }
      const plane=first>limitD?depth:unlock||threshold>=75?limitD+first-depth:depth;
      for(const [d,z,D] of layers[plane]||[]){
        let lines;
        const scale=sub*focal/D,cy=n/2+scale*((d+eyeOffset)*cos-z*sin);
        // ろうそく端の中心からのずれは水平0.1875、鉛直0.375以下。
        const radius=1+sub*focal*(.43+.43*(128/focal+1/D))/(D-.43);
        // 水平成分だけは端まで0.1875。深度のずれによる拡大分を加える。
        const rx=1+sub*focal*(.1875+.43*(128/focal+1/D))/(D-.43);
        const limit=Math.ceil(D*128/focal+1);
        for(let x=-limit;x<=limit && points.length<budget*(calcMode==='speed'?1.15:calcMode==='efficiency'?2.5:1.6);x++){
          if(empty(n/2-scale*x,cy,rx,radius))continue;
          const code=(d<<20)+((z+512)<<10)+x+512;
          if(used.has(code))continue;
          lines??=prepare(d,z);
          let best=threshold-1,choice=0;
          const maxCount=!mixed?k:unlock?4:limitSize(128-x*focal/D,cy/sub,focal/D);
          for(let count=maxCount;count>=(mixed?1:k);count--){
            const a=lines[count];
            let gain=0;
            for(let q=0;q<a.length;q+=4){
              const base=a[q],u=x*a[q+3],end=base+Math.min(n,Math.ceil(a[q+2]-u));
              let j=base+Math.max(0,Math.ceil(a[q+1]-u));
              // 一標本は0か1。4バイトずつ読み、各桁の合計を最上位に集める。
              for(;j+3<end;j+=4)gain+=Math.imul(words.getUint32(j),0x01010101)>>>24;
              for(;j<end;j++)gain+=grid[j];
            }
            if(gain>best||threshold>=38&&choice&&gain===best){best=gain;choice=count}
          }
          if(!choice)continue;
          points.push(code);used.add(code);
          sizes.push(choice);
          const a=lines[choice];
          for(let q=0;q<a.length;q+=4){
            const base=a[q],u=x*a[q+3],end=base+Math.min(n,Math.ceil(a[q+2]-u));
            const first=base+Math.max(0,Math.ceil(a[q+1]-u));
            if(first>=end)continue;
            const page=spans[spanCount>>>16]??=new Uint32Array(65536);
            page[spanCount++&65535]=first|((end-first)<<24);
            for(let j=first;j<end;j++){
              counts[j]++;
              if(grid[j]){
                tiles[((base/n)>>3)*480+((j-base)>>3)]--;
                grid[j]=0;
              }
            }
          }
          offsets.push(spanCount);
        }
      }
    }
  }
  // 前景の印を空いたgridに戻し、各標本から画素番号を逆算せずに済ませる。
  for(let p=0;p<P;p++)for(let y=0;y<sub;y++){
    const base=((p>>8)*sub+y)*n+(p&255)*sub;
    grid.fill(fg[p],base,base+sub);
  }
  function removeIfAllowed(i,loss){
    let unique=0;
    for(let q=offsets[i];q<offsets[i+1];q++){
      const span=spans[q>>>16][q&65535],first=span&0xffffff;
      for(let j=first,end=first+(span>>>24);j<end;j++)
        if(counts[j]===1&&grid[j]&&++unique>loss)return false;
    }
    for(let q=offsets[i];q<offsets[i+1];q++){
      const span=spans[q>>>16][q&65535],first=span&0xffffff;
      for(let j=first,end=first+(span>>>24);j<end;j++)counts[j]--;
    }
    sizes[i]=0;
    return true;
  }
  // 近い束から、取り除いても前景の被覆が変わらないものを間引く。
  const order=Uint32Array.from(points,(_,i)=>i).sort((a,b)=>depthOf(points[a])-depthOf(points[b]));
  for(const i of order)removeIfAllowed(i,0);
  let excess=sizes.reduce((n,k)=>n+Number(k>0),0)-budget;
  const trimmed=excess>0;
  // 単独で覆う標本が少ない束から外す。小さな差を区別し、大幅な超過時だけ倍増する。
  for(let loss=1;excess>0;loss=loss<16?loss+1:loss*2){
    for(const i of order)if(sizes[i]&&removeIfAllowed(i,loss)&&!--excess)break;
  }
  // 通常は間引きで開いた穴を奥の束で補う。候補を使い切っても前景の
  // 4%を超えて空くときは手前も再評価する。tiles は間引き前の未被覆数。
  const sparse=points.length<budget&&tiles.reduce((a,b)=>a+b,0)>.04*area*sub*sub;
  if(mixed){
    function update(a,x,delta){
      let changed=0;
      for(let q=0;q<a.length;q+=4){
        const base=a[q],u=x*a[q+3],end=base+Math.min(n,Math.ceil(a[q+2]-u));
        for(let j=base+Math.max(0,Math.ceil(a[q+1]-u));j<end;j++){
          // 同一束の天面同士の重なりも、0と1の境界を越えたときだけ数える。
          if(delta>0?counts[j]++===0:--counts[j]===0)changed+=grid[j];
        }
      }
      return changed;
    }
    if(trimmed||sparse)for(let t=order.length-1;t>=0;t--){
      const i=order[t],old=sizes[i];
      if(!old)continue;
      const p=points[i],d=depthOf(p),z=pointZ(p),x=pointX(p);
      if(!sparse&&(d+eyeOffset)*sin+z*cos<frontEnd+1)continue;
      const lines=prepare(d,z);
      let best=update(lines[old],x,-1);
      for(let count=4;count;count--)if(count!==old){
        const gain=update(lines[count],x,1);
        update(lines[count],x,-1);
        if(gain>best){best=gain;sizes[i]=count}
      }
      update(lines[sizes[i]],x,1);
    }
    // 手前から、前景の被覆数を維持できる最小の束に置き換える。
    for(const i of order){
      const old=sizes[i];
      if(old<=1)continue;
      const p=points[i],x=pointX(p),lines=prepare(depthOf(p),pointZ(p));
      const loss=update(lines[old],x,-1);
      for(let count=1;count<old;count++){
        if(update(lines[count],x,1)>=loss){sizes[i]=count;break}
        update(lines[count],x,-1);
      }
      if(sizes[i]===old)update(lines[old],x,1);
    }
  }
  // 入れ替え: 単独で覆う標本が少ない束を外し、穴埋めで置き直す。
  let removed=0;
  if(calcMode!=='speed'&&(pitch>=80||(calcMode==='efficiency'&&pitch>=55)))for(const i of order){
    if(removed>=budget*(calcMode==='efficiency'?0.1:0.05))break;
    if(sizes[i]&&removeIfAllowed(i,calcMode==='efficiency'?5:2))removed++;
  }
  // 穴埋め: 間引き後に残った空きだけを狙って全候補を再訪する。
  if(calcMode!=='speed'&&(pitch<80||removed)){
    for(let p=0;p<P;p++)for(let y=0;y<sub;y++){
      const base=((p>>8)*sub+y)*n+(p&255)*sub;
      for(let j=base;j<base+sub;j++)grid[j]=fg[p]&&!counts[j]?1:0;
    }
    tiles.fill(0);
    for(let y=0;y<n;y++)for(let x=0;x<n;x++)tiles[(y>>3)*480+(x>>3)]+=grid[y*n+x];
    const words2=new DataView(grid.buffer);
    let active=sizes.reduce((a,b)=>a+Number(b>0),0);
    for(let depth=closest;depth<far&&active<budget;depth++){
      for(const [d,z,D] of layers[depth]||[]){
        let lines;
        const scale=sub*focal/D,cy=n/2+scale*((d+eyeOffset)*cos-z*sin);
        const radius=1+sub*focal*(.43+.43*(128/focal+1/D))/(D-.43);
        const rx=1+sub*focal*(.1875+.43*(128/focal+1/D))/(D-.43);
        const limit=Math.ceil(D*128/focal+1);
        for(let x=-limit;x<=limit&&active<budget;x++){
          if(empty(n/2-scale*x,cy,rx,radius))continue;
          const code=(d<<20)+((z+512)<<10)+x+512;
          if(used.has(code))continue;
          lines??=prepare(d,z);
          let best=calcMode==='efficiency'?0:1,choice=0;
          for(let count=4;count>=1;count--){
            const a=lines[count];
            let gain=0;
            for(let q=0;q<a.length;q+=4){
              const base=a[q],u=x*a[q+3],end=base+Math.min(n,Math.ceil(a[q+2]-u));
              let j=base+Math.max(0,Math.ceil(a[q+1]-u));
              for(;j+3<end;j+=4)gain+=Math.imul(words2.getUint32(j),0x01010101)>>>24;
              for(;j<end;j++)gain+=grid[j];
            }
            if(gain>best){best=gain;choice=count}
          }
          if(!choice)continue;
          points.push(code);used.add(code);sizes.push(choice);active++;
          const a=lines[choice];
          for(let q=0;q<a.length;q+=4){
            const base=a[q],u=x*a[q+3],end=base+Math.min(n,Math.ceil(a[q+2]-u));
            for(let j=base+Math.max(0,Math.ceil(a[q+1]-u));j<end;j++){
              if(counts[j]<65535)counts[j]++;
              if(grid[j]){tiles[((base/n)>>3)*480+((j-base)>>3)]--;grid[j]=0}
            }
          }
        }
      }
    }
  }
  let kept=0;
  for(let i=0;i<points.length;i++)if(sizes[i]){
    points[kept]=points[i];sizes[kept++]=sizes[i];
  }
  spans.length=offsets.length=0;
  points.length=sizes.length=kept;
  if(candleCap){
    let total=sizes.reduce((n,k)=>n+k,0);
    // 奥の大きい束から本数を減らして上限に収める。
    const farOrder=Uint32Array.from(points,(_,i)=>i).sort((a,b)=>depthOf(points[b])-depthOf(points[a]));
    for(const i of farOrder){
      if(total<=candleCap)break;
      const cut=Math.min(sizes[i]-1,total-candleCap);
      sizes[i]-=cut;total-=cut;
    }
  }
  report('配色を計算中',.4);
  const result={points:Uint32Array.from(points),sizes:Uint8Array.from(sizes),timings:{placement:performance.now()-start}};
  // 天面は近い順に最初の色だけを記録。配置時の領域を再利用する。
  const front=grid.fill(0);
  const sorted=Uint32Array.from(points,(_,i)=>i).sort((a,b)=>depthOf(points[b])-depthOf(points[a]));
  renderBoxes(result,{pixels,fov,pitch,sample,eyeOffset,report,plan:{area,budget,farDepth,quality}},model,counts.buffer);
  const preview=result.preview=new Uint8ClampedArray(P*4);
  for(let t=sorted.length-1;t>=0;t--){
    const i=sorted[t],id=result.colors[i]+1;
    const p=points[i],x=pointX(p),a=prepare(depthOf(p),pointZ(p),sizes[i])[sizes[i]];
    for(let q=0;q<a.length;q+=4){
      const base=a[q],u=x*a[q+3],end=base+Math.min(n,Math.ceil(a[q+2]-u));
      for(let j=base+Math.max(0,Math.ceil(a[q+1]-u));j<end;j++)if(!front[j])front[j]=id;
    }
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
function fit(cols,target,pal,rounds,report,background,totals,timings,plan){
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
  refine(cols,colors,target,pal,totals,report,background,plan);
  timings.refine=performance.now()-local;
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
function refine(cols,colors,target,pal,totals,report,background,plan){
  const sums=background, goals=[]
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
  for(let p=0;p<P;p++)if(totals[p]){
    const j=3*p
    goals[p]=lab(target[j],target[j+1],target[j+2])
  }
  searchPairs(cols,colors,pal,sums,goals,report,target,partner,plan)
}

// 箱の前面を深度比較し、可視部分だけで配色する。face の下位5ビットは陰影×20（実機測定: 天面1.0・側面0.9/0.8）。
function renderBoxes(out,{pixels,fov,pitch,sample,eyeOffset,report,plan},candle,buffer){
 const start=performance.now(),{points,sizes}=out;
 const N=3840,F=1920/Math.tan(fov*Math.PI/360),s=Math.sin(pitch*Math.PI/180),c=Math.cos(pitch*Math.PI/180)
 // 16画素行ずつ処理。深度と面番号を配置時の counts 領域に重ねる。
 const H=240,len=N*H,depth=new Float64Array(buffer,0,len),face=new Int32Array(buffer,len*8,len);
 const sky=boxSky,target=new Float32Array(P*3),areas=new Uint32Array(points.length*3);
 const background=new Int32Array(P*3),totals=new Uint16Array(P);
 const hits=out.boxHits=new Uint8Array(P),spill=[];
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
             depth[k]=t;face[k]=(i+2)*32+(t===top?20:t===enter?18:16)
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
     const valid=a>=128&&(!sample||r+g+b>60);
     const weights=new Map();
     for(let y=0;y<15;y++){
       const j=(((p>>8)*15-y0)+y)*N+(p&255)*15;
       for(let k=j;k<j+15;k++){
         const id=face[k];
         if(!id)continue;
         const i=(id>>5)-2,w=id&31;
         if(valid)areas[i*3+(20-w)/2]++;
         weights.set(i,(weights.get(i)||0)+w);total++;
       }
     }
     hits[p]=total;
     // 背景にはみ出した面は配色に使わず、色の確定後に表示だけに加える。
     for(const [i,w] of weights){
       if(valid)cols[i].push(p,w/4500);
       else spill.push(p,i,w);
     }
     totals[p]=valid&&total?4500:0;
     for(let j=0;j<3;j++)background[3*p+j]=20*(225-total)*sky[j];
   }
   report('配色を計算中',.4+.05*(y0+H)/N);
 }
 out.faceAreas=areas;
 const fitStart=performance.now();
 out.timings.raster=fitStart-start;
 out.colors=fit(cols,target,candle.palette,6,report,background,totals,out.timings,plan);
 const drawStart=performance.now();
 // refine が background に最終色の加重和を残す。空も含め分母は 225×20。
 for(let j=0;j<spill.length;j+=3){
   const rgb=candle.palette[out.colors[spill[j+1]]];
   for(let c=0;c<3;c++)background[3*spill[j]+c]+=spill[j+2]*rgb[c];
 }
 out.box=Float32Array.from(background,v=>v/4500);
 out.timings.draw=performance.now()-drawStart;
 Object.assign(out,{radius,min,max,range,boxMs:performance.now()-start});
 return out;
}
