const P=65536;
function optimize({pixels,budget,k,fov,sample},model){
  const start=performance.now(), {shape,maxHeight}=model.projection(k), pal=model.palette;
  const fg=new Uint8Array(P), target=new Float32Array(P*3);
  let area=0;
  for(let i=0;i<P;i++){
    let sum=0;
    for(let c=0;c<3;c++) sum+=target[i*3+c]=pixels[4*i+c];
    if(pixels[4*i+3]>=128 && (!sample || sum>60)) { fg[i]=1; area++; }
  }
  if(!area) throw Error('不透明な部分がありません');
  postMessage({phase:'配置を計算中（1/2）'});
  const focal=128/Math.tan(fov*Math.PI/360);
  // Keep the nearest planes available even at high density.
  const near=80;
  let sub,n,grid;
  // Cache the projected intervals per axis. A whole depth plane reuses them.
  const stride=4*shape.length, spans=new Int16Array(401*1024*stride);
  function reset(s,placing=false){
    sub=s; n=s*256; grid=placing ? new Uint8Array(n*n) : new Int32Array(n*n);
    for(let d=near;d<=400;d++){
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
  // 10 bits each for signed X,Z (biased by 512) and positive depth.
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
  // Score on the preview lattice. During placement zero means background
  // or already covered. The two colour passes rebuild their own point IDs.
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
    // Resolve intersections once, in axis, diagonal, then 1:2 order.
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
  // Enumerate only depths whose maximum possible gain reaches this bin.
  let depth=near;
  const bound=d=>weight*shape.length*Math.ceil(2*sub*focal*model.halfWidth/(16*d-maxHeight))**2;
  const points=[];
  for(let g=bound(near);g && points.length<budget;g--){
    while(depth<=400 && bound(depth)>=g){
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
  postMessage({phase:'配色を計算中（2/2）'});
  const order=Uint32Array.from(points,(_,i)=>i).sort((a,b)=>(points[b]>>>20)-(points[a]>>>20));
  function draw(s){
    reset(s);
    for(const i of order)raster(points[i],i+2);
  }
  draw(8);
  const colors=fit(grid,points.length,target,pal);
  grid=null;
  draw(15);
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
    // Alpha carries the covered fraction; the page composites the
    // gaps over the chosen background, as the sky shows in game.
    if(count)preview.set([r/count,g/count,b/count,255*count/225],4*i);
  }
  return {points:Uint32Array.from(points),colors,preview,coverage:covered/225/area,ms:performance.now()-start};
}

// Sparse columns of [A; 2HA], with H normalized on covered neighbours.
function fit(grid,m,target,pal){
  const cols=Array.from({length:m},()=>[]), valid=new Uint8Array(P);
  for(let p=0;p<P;p++){
    const counts=new Map();
    let total=0;
    for(let y=0;y<8;y++){
      const a=((p>>8)*8+y)*2048+(p%256)*8;
      for(let j=a;j<a+8;j++){
        const i=grid[j]-2;
        if(i<0)continue;
        counts.set(i,(counts.get(i)||0)+1); total++;
      }
    }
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
    const a=cols[i], smooth=new Map();
    let r=0,g=0,b=0,mass=0;
    for(let j=0;j<a.length;j+=2){
      const p=a[j],w=a[j+1]; mass+=w;
      r+=w*target[p*3];g+=w*target[p*3+1];b+=w*target[p*3+2];
      neighbours(p,(q,t)=>smooth.set(q,(smooth.get(q)||0)+2*w*t/den[q]));
    }
    if(!mass)continue;
    const rgb=pal[colors[i]=best(r/mass,g/mass,b/mass)];
    for(let j=0;j<a.length;j+=2)for(let c=0;c<3;c++)residual[a[j]*3+c]+=a[j+1]*rgb[c];
    for(const [q,w] of smooth)a.push(P+q,w);
  }
  for(let p=0;p<P;p++)if(valid[p])neighbours(p,(q,w)=>{
    for(let c=0;c<3;c++)residual[(P+p)*3+c]+=2*w*residual[q*3+c]/den[p];
  });
  for(let pass=0;pass<10;pass++)for(let i=0;i<m;i++){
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
  return colors;
}
