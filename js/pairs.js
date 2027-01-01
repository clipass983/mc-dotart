// 箱での寄与が大きい上位2〜4束から、同じ画素を覆う2束を選ぶ。
function searchPairs(cols,colors,pal,sums,goals,report,target,partner,{area=0,budget=0,farDepth=0,quality=false}={}){
  // 箱の加重和の分母は 225×5。出力と同じ単精度にしてから線形化する。
  const linear=Float64Array.from({length:255*4500+1},(_,i)=>{
    const v=Math.fround(i/4500)/255
    return v<=.04045?v/12.92:((v+.055)/1.055)**2.4
  })
  const cost=new Float64Array(P)
  // 大量の一時配列を避けるため、Labの3成分は数値のまま渡す。
  function f(v){return v>216/24389?Math.cbrt(v):841*v/108+4/29}
  function error(p,R,G,B,limit=Infinity){
    const r=linear[R],g=linear[G],b=linear[B]
    const y=f(.2126729*r+.7151522*g+.072175*b)
    const L=116*y-16,l=goals[p][0],t=((l+L)/2-50)**2
    const dl=(L-l)/(1+.015*t/Math.sqrt(20+t))
    if(Math.abs(dl)>limit+1e-8)return Infinity
    const x=f((.4124564*r+.3575761*g+.1804375*b)/.95047)
    const z=f((.0193339*r+.119192*g+.9503041*b)/1.08883)
    return pairDistance(dl,goals[p][1],goals[p][2],500*(x-y),200*(y-z))
  }
  // 広い前景ほど組数が増える。深い低予算経路や束の多い経路も候補を絞る。
  const dense=area>P*.8,large=area>P*.4&&(budget>=150000||farDepth>300)
  const deep=large&&budget<150000
  const passes=quality?6:dense||deep?2:3
  // 同色が多い画像ではRGB格子の色差を使い回す。遠い色でも局所近似の誤差を抑える。
  const tables=[],indexOf=new Int16Array(P).fill(-1)
  if(dense){
    const counts=new Map()
    for(let p=0;p<P;p++)if(goals[p]){
      const j=3*p,key=target[j]*65536+target[j+1]*256+target[j+2]
      counts.set(key,(counts.get(key)||0)+1)
    }
    const ids=new Map()
    for(let p=0;p<P;p++)if(goals[p]){
      const j=3*p,key=target[j]*65536+target[j+1]*256+target[j+2]
      if(counts.get(key)<2048)continue
      if(!ids.has(key)){
        const table=new Float32Array(17**3)
        for(let i=0;i<table.length;i++){
          const coord=x=>Math.round(255*(Math.floor(x)%17)/16*4500)
          table[i]=error(p,coord(i),coord(i/17),coord(i/289))
        }
        ids.set(key,tables.length);tables.push(table)
      }
      indexOf[p]=ids.get(key)
    }
  }
  // 目標RGB付近の微小変化を明度、彩度、色相に投影し、距離の二乗を二次形式で近似する。
  let sum=0,count=0
  const params=new Float64Array(9*P)
  for(let p=0;p<P;p++)if(goals[p]){
    const j=p*3
    cost[p]=error(p,sums[j],sums[j+1],sums[j+2])
    sum+=cost[p];count++
    if(indexOf[p]>=0)continue
    const [l,a,b]=goals[p],t=(l-50)**2,c7=(a*a+b*b)**3.5
    const g=1.5-.5*Math.sqrt(c7/(c7+6103515625)),C=Math.hypot(g*a,b)
    const h=Math.atan2(b,g*a),rad=Math.PI/180
    const T=1-.17*Math.cos(h-30*rad)+.24*Math.cos(2*h)+.32*Math.cos(3*h+6*rad)-.20*Math.cos(4*h-63*rad)
    const rgb=[target[j],target[j+1],target[j+2]]
    const vectors=rgb.map((v,k)=>{
      const step=v>250?-4:4
      rgb[k]+=step
      const [L,A,B]=lab(...rgb)
      rgb[k]=v
      const x=g*(A-a),y=B-b
      return [(L-l)/(1+.015*t/Math.sqrt(20+t)),(x*Math.cos(h)+y*Math.sin(h))/(1+.045*C),
        (y*Math.cos(h)-x*Math.sin(h))/(1+.015*T*C)].map(u=>u/(step*4500))
    })
    const dot=(i,k)=>vectors[i].reduce((s,v,n)=>s+v*vectors[k][n],0)
    params.set([rgb[0]*4500,rgb[1]*4500,rgb[2]*4500,dot(0,0),dot(1,1),dot(2,2),2*dot(0,1),2*dot(0,2),2*dot(1,2)],p*9)
  }
  function estimate(p,R,G,B){
    if(indexOf[p]>=0){
      const step=255*4500/16,lut=tables[indexOf[p]],r=R/step,g=G/step,b=B/step
      const u=Math.min(15,r|0),v=Math.min(15,g|0),w=Math.min(15,b|0)
      const i=u+17*v+289*w,x=r-u,y=g-v,z=b-w
      const lo=(lut[i]*(1-x)+lut[i+1]*x)*(1-y)+(lut[i+17]*(1-x)+lut[i+18]*x)*y
      const hi=(lut[i+289]*(1-x)+lut[i+290]*x)*(1-y)+(lut[i+306]*(1-x)+lut[i+307]*x)*y
      return lo*(1-z)+hi*z
    }
    const i=p*9,r=R-params[i],g=G-params[i+1],b=B-params[i+2]
    return Math.sqrt(Math.max(0,r*(params[i+3]*r+params[i+6]*g+params[i+7]*b)+g*(params[i+4]*g+params[i+8]*b)+params[i+5]*b*b))
  }
  function sumCost(a){
    let total=0
    for(let j=0;j<a.length;j+=2)total+=cost[a[j]]
    return total
  }
  function change(a,from,to,commit,limit=Infinity){
    if(from===to)return 0
    let diff=0
    for(let j=0;j<a.length;j+=2){
      const p=a[j],k=p*3,n=a[j+1]
      const r=sums[k]+n*(to[0]-from[0]),g=sums[k+1]+n*(to[1]-from[1]),b=sums[k+2]+n*(to[2]-from[2])
      const next=error(p,r,g,b,limit)
      limit-=next
      if(limit< -1e-8)return Infinity
      diff+=next-cost[p]
      if(commit){stamp[p]=++tick;sums[k]=r;sums[k+1]=g;sums[k+2]=b;cost[p]=next}
    }
    return diff
  }
  const initial=count?sum/count:0
  // 全面に近い場合は2束、初期色差が小さければ第3束も試す。
  const width=quality?4:dense&&initial>15?2:dense||large?3:4
  const ids=new Int32Array(P*width).fill(-1), weights=new Uint16Array(P*width)
  for(let i=0;i<cols.length;i++){
    const a=cols[i]
    for(let j=0;j<a.length;j+=2){
      const base=a[j]*width,w=a[j+1]
      let k=base+width-1
      if(w<=weights[k])continue
      while(k>base&&weights[k-1]<w){
        weights[k]=weights[k-1];ids[k]=ids[k-1];k--
      }
      weights[k]=w;ids[k]=i
    }
  }
  const left=[],right=[],shared=[],da=new Float64Array(pal.length),db=da.slice()
  function pair(i,k){
    const a=cols[i],b=cols[k],x=pal[colors[i]],y=pal[colors[k]]
    // 列は画素番号順。片方だけが関与する部分は各色につき一度だけ評価する。
    left.length=right.length=shared.length=0
    let budget=0
    for(let u=0,v=0;u<a.length||v<b.length;){
      if(v===b.length||a[u]<b[v]){
        left.push(a[u],a[u+1]);u+=2
      }else if(u===a.length||b[v]<a[u]){
        right.push(b[v],b[v+1]);v+=2
      }else{
        const p=a[u]
        shared.push(p,a[u+1],b[v+1]);budget+=cost[p]
        u+=2;v+=2
      }
    }
    for(let c=0;c<pal.length;c++){
      da[c]=rough(left,x,pal[c])
      db[c]=rough(right,y,pal[c])
    }
    scores.fill(Infinity)
    for(let c=0;c<pal.length;c++)for(let d=0;d<pal.length;d++){
      let total=da[c]+db[d]
      if(total>=scores[last]||c===colors[i]&&d===colors[k])continue
      const A=pal[c],B=pal[d]
      for(let t=0;t<shared.length;t+=3){
        const p=shared[t],j=3*p,m=shared[t+1],n=shared[t+2]
        total+=estimate(p,sums[j]+m*(A[0]-x[0])+n*(B[0]-y[0]),
          sums[j+1]+m*(A[1]-x[1])+n*(B[1]-y[1]),
          sums[j+2]+m*(A[2]-x[2])+n*(B[2]-y[2]))
        if(total>=scores[last])break
      }
      if(total<scores[last])insert(total,c,d)
    }
    // 共有画素では2束の差分を合算し、実際の色差が減るときだけ採用。
    const l=sumCost(left),r=sumCost(right)
    let bestA=colors[i],bestB=colors[k]
    for(let q=0;q<=last&&scores[q]<Infinity;q++){
      const c=ca[q],d=cb[q],A=pal[c],B=pal[d]
      let total=change(left,x,A,false,budget+l+r)
      if(total>=budget+r)continue
      total+=change(right,y,B,false,budget+r-total)
      if(total>=budget)continue
      for(let t=0;t<shared.length;t+=3){
        const p=shared[t],j=3*p,m=shared[t+1],n=shared[t+2]
        total+=error(p,sums[j]+m*(A[0]-x[0])+n*(B[0]-y[0]),
          sums[j+1]+m*(A[1]-x[1])+n*(B[1]-y[1]),
          sums[j+2]+m*(A[2]-x[2])+n*(B[2]-y[2]),budget-total)
        if(total>=budget)break
      }
      if(total<budget-1e-10){budget=total;bestA=c;bestB=d}
    }
    if(bestA!==colors[i])change(a,x,pal[colors[i]=bestA],true)
    if(bestB!==colors[k])change(b,y,pal[colors[k]=bestB],true)
  }
  function rough(a,from,to){
    let total=0
    for(let j=0;j<a.length;j+=2){
      const p=a[j],k=p*3,n=a[j+1]
      total+=estimate(p,sums[k]+n*(to[0]-from[0]),sums[k+1]+n*(to[1]-from[1]),sums[k+2]+n*(to[2]-from[2]))
    }
    return total
  }
  // 小規模で初期の平均色差が大きいときは、近似順位のずれを考慮して精査数を増やす。
  const scores=new Float64Array(quality?12:dense?2:deep?4:large?5:initial>15?8:5),last=scores.length-1
  const ca=new Uint8Array(scores.length),cb=ca.slice()
  function insert(score,c,d){
    let j=last
    while(j>0&&scores[j-1]>score){
      scores[j]=scores[j-1];ca[j]=ca[j-1];cb[j]=cb[j-1];j--
    }
    scores[j]=score;ca[j]=c;cb[j]=d
  }
  const stamp=new Uint32Array(P),checked=new Uint32Array(cols.length)
  // 前に登録された束との交換も、重複画素の重みを相殺してから試す。
  const net=[]
  let tick=1
  for(let pass=0;pass<passes;pass++){
    report('配色を計算中',.65+.05*pass)
    for(let i=0;i<cols.length;i++){
      single(i)
      const k=partner[i]
      if(k<0||colors[k]===colors[i])continue
      const a=cols[i],other=cols[k]
      net.length=a.length
      for(let j=0;j<a.length;j++)net[j]=a[j]
      for(let j=0;j<other.length;j+=2){
        const p=other[j],n=other[j+1]
        let t=0
        while(t<net.length&&net[t]!==p)t+=2
        if(t===net.length)net.push(p,-n)
        else net[t+1]-=n
      }
      const x=colors[i],y=colors[k]
      if(change(net,pal[x],pal[y],false,sumCost(net))<-1e-10){
        change(net,pal[x],pal[y],true)
        colors[i]=y;colors[k]=x
      }
    }
  }
  // 1束が広い範囲を覆うと同じ組が隣接画素で繰り返し現れる。
  // 前の評価開始後にどちらの束の画素も更新されていない場合だけ省略する。
  const evaluated=!quality&&cols.length*4<area?new Map():null
  function unchanged(a,since){
    for(let j=0;j<a.length;j+=2)if(stamp[a[j]]>since)return false
    return true
  }
  for(let round=0;round<(quality?3:1);round++)
  for(let p=0;p<P;p++){
    if(!(p&1023))report('配色を計算中',.85+.13*(round+p/P)/(quality?3:1))
    const base=p*width
    for(let v=base+1;v<base+width&&ids[v]>=0;v++)
      for(let u=dense?v-1:base;u<v;u++){
        const i=ids[u],k=ids[v]
        if(evaluated){
          const key=i*cols.length+k,since=evaluated.get(key)
          if(since&&unchanged(cols[i],since)&&unchanged(cols[k],since))continue
          evaluated.set(key,tick)
        }
        pair(i,k)
      }
  }
  // ペアに入らなかった束も含め、丸め前の色差で単色を再調整する。
  for(let i=cols.length-1;i>=0;i--)single(i)
  function single(i){
    const a=cols[i],old=pal[colors[i]]
    if(!a.length)return
    let dirty=false
    for(let j=0;j<a.length;j+=2)if(stamp[a[j]]>=checked[i])dirty=true
    if(!dirty)return
    checked[i]=tick+1
    const budget=sumCost(a)
    let best=colors[i],min=-1e-10
    scores.fill(Infinity)
    for(let c=0;c<pal.length;c++)if(c!==colors[i]){
      const score=rough(a,old,pal[c])
      if(score<scores[last])insert(score,c,0)
    }
    for(let q=0;q<=last&&scores[q]<Infinity;q++){
      const c=ca[q]
      const diff=change(a,old,pal[c],false,budget+min)
      if(diff<min){min=diff;best=c}
    }
    if(best!==colors[i])change(a,old,pal[colors[i]=best],true)
  }
}
// CIEDE2000 の明度項以外を計算する。
function pairDistance(dl,a,b,A,B){
  const rad=Math.PI/180
  const ratio=c=>{const t=c*c*c,u=t*t*c;return Math.sqrt(u/(u+6103515625))}
  const factor=1.5-.5*ratio((Math.sqrt(a*a+b*b)+Math.sqrt(A*A+B*B))/2)
  a*=factor;A*=factor
  const c=Math.sqrt(a*a+b*b),C=Math.sqrt(A*A+B*B),m=(c+C)/2
  let h=Math.atan2(b,a)/rad,H=Math.atan2(B,A)/rad
  if(h<0)h+=360
  if(H<0)H+=360
  const dh=!c||!C?0:H-h>180?H-h-360:H-h< -180?H-h+360:H-h
  const u=!c||!C?h+H:(h+H+(Math.abs(H-h)<=180?0:h+H<360?360:-360))/2
  const cos=t=>Math.cos(t*rad)
  const T=1-.17*cos(u-30)+.24*cos(2*u)+.32*cos(3*u+6)-.20*cos(4*u-63)
  const dc=(C-c)/(1+.045*m)
  const dH=2*Math.sqrt(c*C)*Math.sin(dh*rad/2)/(1+.015*m*T)
  return Math.sqrt(dl*dl+dc*dc+dH*dH-2*ratio(m)*Math.sin(60*rad*Math.exp(-(((u-275)/25)**2)))*dc*dH)
}
