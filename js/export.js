// .schem（Sponge v2）と.litematic。どちらもgzipしたNBT
const NBT={byte:1,short:2,int:3,long:4,string:8,list:9,compound:10,intArray:11,longArray:12};
function nbtWriter(){
  const chunks=[];
  const push=b=>chunks.push(b);
  const num=(v,bytes)=>{const b=new Uint8Array(bytes);let x=BigInt(v);
    for(let i=bytes-1;i>=0;i--){b[i]=Number(x&255n);x>>=8n}push(b)};
  const str=s=>{const b=new TextEncoder().encode(s);num(b.length,2);push(b)};
  function payload(tag,v){
    switch(tag){
      case 1:num(v,1);break;
      case 2:num(v,2);break;
      case 3:num(v,4);break;
      case 4:num(v,8);break;
      case 8:str(v);break;
      case 9:num(v[0],1);num(v[1].length,4);for(const e of v[1])payload(v[0],e);break;
      case 10:for(const [name,t,val] of v){num(t,1);str(name);payload(t,val)}num(0,1);break;
      case 11:num(v.length,4);for(const e of v)num(e,4);break;
      case 12:{
        num(v.length,4);
        const bytes=new Uint8Array(v.buffer),view=new DataView(v.buffer);
        for(let i=0;i<v.length;i++)view.setBigInt64(i*8,v[i],false);
        push(bytes);break;
      }
      case 7:num(v.length,4);push(v);break;
    }
  }
  return {
    root(name,entries){num(10,1);str(name);payload(10,entries);
      return new Blob(chunks)}
  };
}
async function gzip(bytes){
  const stream=bytes.stream().pipeThrough(new CompressionStream('gzip'));
  return new Blob([await new Response(stream).arrayBuffer()]);
}
function bounds(points,glassWidth=0){
  let x0=1e9,x1=-1e9,y0=1e9,y1=-1e9,z0=1e9,z1=-1e9;
  for(const p of points){
    const x=pointX(p),z=pointZ(p),y=-depthOf(p);
    x0=Math.min(x0,x);x1=Math.max(x1,x);z0=Math.min(z0,z);z1=Math.max(z1,z);
    y0=Math.min(y0,y);y1=Math.max(y1,y);
  }
  if(glassWidth){
    const r=(glassWidth-1)/2;
    x0=Math.min(x0,-r);x1=Math.max(x1,r);z0=Math.min(z0,-r);z1=Math.max(z1,r);
    y0=Math.min(y0,-3);y1=Math.max(y1,-3);
  }
  return {x0,y0,z0,w:x1-x0+1,h:y1-y0+1,l:z1-z0+1};
}
const canCompress=typeof CompressionStream==='function';
function nbtError(b){
  if(!canCompress)return 'このブラウザはgzip圧縮に未対応です。データパック（ZIP）を選んでください。';
  if(b&&b.w*b.h*b.l>32000000)return '空気を含む体積が3,200万マスを超えます。データパック（ZIP）を選んでください。';
}
function checkedBounds(points,glassWidth){
  const b=bounds(points,glassWidth),error=nbtError(b);
  if(error)throw Error(error);
  return b;
}
function cellIndex(x,y,z,b){
  return ((y-b.y0)*b.l+z-b.z0)*b.w+x-b.x0;
}
function blockIndex(p,b){
  return cellIndex(pointX(p),-depthOf(p),pointZ(p),b);
}
// ガラス床は原点の3下、中心に置く。データパックと同じ位置。
function glassCells(glassWidth){
  const cells=[];
  if(glassWidth){
    const r=(glassWidth-1)/2;
    for(let x=-r;x<=r;x++)for(let z=-r;z<=r;z++)cells.push([x,-3,z]);
  }
  return cells;
}
async function schem({points,colors,sizes},model,version,glassWidth=0){
  const b=checkedBounds(points,glassWidth),states=[];
  for(let i=0;i<model.palette.length;i++)for(let k=1;k<=4;k++)states.push('minecraft:'+model.state(i,k));
  const data=new Uint8Array(b.w*b.h*b.l);
  for(const [x,y,z] of glassCells(glassWidth))data[cellIndex(x,y,z,b)]=states.length+1;
  for(let i=0;i<points.length;i++){
    data[blockIndex(points[i],b)]=colors[i]*4+sizes[i];
  }
  const palette=[['minecraft:air',NBT.int,0],...states.map((s,i)=>[s,NBT.int,i+1])];
  if(glassWidth)palette.push(['minecraft:glass',NBT.int,states.length+1]);
  return gzip(nbtWriter().root('Schematic',[
    ['Version',NBT.int,2],['DataVersion',NBT.int,version.data],
    ['Width',NBT.short,b.w],['Height',NBT.short,b.h],['Length',NBT.short,b.l],
    ['Offset',NBT.intArray,[b.x0,b.y0,b.z0]],
    // WorldEdit は Offset を領域の最小座標とし、そこから WEOffset を引いて原点を求める。
    ['Metadata',NBT.compound,[
      ['WEOffsetX',NBT.int,b.x0],['WEOffsetY',NBT.int,b.y0],['WEOffsetZ',NBT.int,b.z0]
    ]],
    ['PaletteMax',NBT.int,palette.length],['Palette',NBT.compound,palette],
    ['BlockData',7,data]
  ]));
}
async function litematic({points,colors,sizes},model,version,glassWidth=0){
  const b=checkedBounds(points,glassWidth),volume=b.w*b.h*b.l;
  const palette=[{name:'minecraft:air'}];
  for(let i=0;i<model.palette.length;i++)for(let k=1;k<=4;k++){
    const s=model.state(i,k),m=s.match(/^([a-z_]+)(?:\[(.*)\])?$/);
    const props=m[2]?m[2].split(',').map(p=>p.split('=')):[];
    palette.push({name:'minecraft:'+m[1],props});
  }
  const glass=glassCells(glassWidth);
  if(glassWidth)palette.push({name:'minecraft:glass'});
  const bits=Math.max(2,Math.ceil(Math.log2(palette.length)));
  const longs=new BigInt64Array(Math.ceil(volume*bits/64));
  const put=(idx,v)=>{
    const bit=idx*bits,word=bit>>6,off=bit&63;
    longs[word]|=v<<BigInt(off);
    if(off+bits>64)longs[word+1]|=v>>BigInt(64-off);
  };
  for(const [x,y,z] of glass)put(cellIndex(x,y,z,b),BigInt(palette.length-1));
  for(let i=0;i<points.length;i++){
    put(blockIndex(points[i],b),BigInt(colors[i]*4+sizes[i]));
  }
  const pos=[['x',NBT.int,b.x0],['y',NBT.int,b.y0],['z',NBT.int,b.z0]];
  const size=[['x',NBT.int,b.w],['y',NBT.int,b.h],['z',NBT.int,b.l]];
  const region=[
    ['Position',NBT.compound,pos],['Size',NBT.compound,size],
    ['BlockStatePalette',NBT.list,[NBT.compound,palette.map(e=>{
      const c=[['Name',NBT.string,e.name]];
      if(e.props?.length)c.push(['Properties',NBT.compound,
        e.props.map(([n,v])=>[n,NBT.string,v])]);
      return c;
    })]],
    ['BlockStates',NBT.longArray,longs],
    ['TileEntities',NBT.list,[NBT.compound,[]]],
    ['Entities',NBT.list,[NBT.compound,[]]],
    ['PendingBlockTicks',NBT.list,[NBT.compound,[]]],
    ['PendingFluidTicks',NBT.list,[NBT.compound,[]]]
  ];
  return gzip(nbtWriter().root('',[
    ['MinecraftDataVersion',NBT.int,version.data],['Version',NBT.int,version.litematic],
    ['Metadata',NBT.compound,[
      ['Name',NBT.string,'mc-dotart'],['Author',NBT.string,'mc-dotart'],
      ['Description',NBT.string,''],
      ['RegionCount',NBT.int,1],['TotalBlocks',NBT.int,points.length+glass.length],
      ['TotalVolume',NBT.int,volume],
      ['TimeCreated',NBT.long,BigInt(Date.now())],
      ['TimeModified',NBT.long,BigInt(Date.now())],
      ['EnclosingSize',NBT.compound,size]
    ]],
    ['Regions',NBT.compound,[['mc-dotart',NBT.compound,region]]]
  ]));
}
