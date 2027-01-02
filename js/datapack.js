// ZIPはdeflateで圧縮する。使えない環境では無圧縮。パスはUTF-8
const crcTable=Uint32Array.from({length:256},(_,v)=>{
  for(let i=0;i<8;i++)v=(v>>>1)^((v&1)?0xedb88320:0);
  return v;
});
async function zip(files){
  const encoder=new TextEncoder(),body=[],index=[];
  let offset=0,size=0;
  function header(...values){
    const bytes=[];
    for(const v of values){
      if(Array.isArray(v))bytes.push(v[0],v[0]>>>8,v[0]>>>16,v[0]>>>24);
      else bytes.push(v,v>>>8);
    }
    return Uint8Array.from(bytes);
  }
  for(const [path,text] of files){
    const name=encoder.encode(path),data=encoder.encode(text);
    let crc=-1;
    for(const b of data)crc=crcTable[(crc^b)&255]^(crc>>>8);
    let stored=data,method=0;
    if(typeof CompressionStream!=='undefined'&&data.length>64){
      const stream=new Blob([data]).stream().pipeThrough(new CompressionStream('deflate-raw'));
      const packed=new Uint8Array(await new Response(stream).arrayBuffer());
      if(packed.length<data.length){stored=packed;method=8}
    }
    const common=[20,2048,method,0,33,[~crc],[stored.length],[data.length],name.length,0];
    const local=header([0x04034b50],...common);
    const central=header([0x02014b50],20,...common,0,0,0,[0],[offset]);
    body.push(local,name,stored); index.push(central,name);
    offset+=local.length+name.length+stored.length;
    size+=central.length+name.length;
  }
  return new Blob([...body,...index,header([0x06054b50],0,0,files.length,files.length,[size],[offset],0)],{type:'application/zip'});
}
function geometry(points,x,y,z){
  let radius=0,low=Infinity,high=0,chunks=0;
  for(const p of points){
    const dx=pointX(p),dz=pointZ(p),d=depthOf(p);
    radius=Math.max(radius,dx*dx+dz*dz);
    low=Math.min(low,d); high=Math.max(high,d);
    chunks=Math.max(chunks,Math.hypot(Math.floor((x+dx)/16)-Math.floor(x/16),Math.floor((z+dz)/16)-Math.floor(z/16)));
  }
  return {radius:Math.ceil(Math.sqrt(radius)),height:high-low+1,chunks:Math.ceil(chunks)+1,min:y-high,max:y-low};
}
async function datapack({points,colors,sizes},model,x,y,z,version,glassWidth=0){
  const files=[['pack.mcmeta',JSON.stringify({pack:{pack_format:version.pack,description:'mc-dotart'}})]];
  const states=[];
  for(let i=0;i<model.palette.length;i++)for(let k=1;k<=4;k++)states.push(model.state(i,k));
  const root='data/dotart/'+(version.pack>=48?'function':'functions')+'/';
  let build='function dotart:part0\n';
  if(glassWidth){
    const r=(glassWidth-1)/2;
    build='fill '+(x-r)+' '+(y-3)+' '+(z-r)+' '+(x+r)+' '+(y-3)+' '+(z+r)+' minecraft:glass\n'+build;
  }
  files.push([root+'build.mcfunction',build]);
  // 同じ高さ・奥行きで横に連続する同じ状態はfill1行にまとめる
  const order=points.map((p,i)=>i).sort((a,b)=>
    depthOf(points[a])-depthOf(points[b])||pointZ(points[a])-pointZ(points[b])||
    pointX(points[a])-pointX(points[b]));
  const commands=[];
  for(let i=0;i<order.length;){
    const first=order[i],p=points[first],state=colors[first]*4+sizes[first]-1;
    let last=pointX(p),j=i+1;
    while(j<order.length){
      const q=points[order[j]];
      if(depthOf(q)!==depthOf(p)||pointZ(q)!==pointZ(p)||pointX(q)!==last+1||
        colors[order[j]]*4+sizes[order[j]]-1!==state)break;
      last=pointX(q);j++;
    }
    const yy=y-depthOf(p),zz=z+pointZ(p);
    commands.push(last>pointX(p)
      ?'fill '+(x+pointX(p))+' '+yy+' '+zz+' '+(x+last)+' '+yy+' '+zz+' minecraft:'+states[state]
      :'setblock '+(x+pointX(p))+' '+yy+' '+zz+' minecraft:'+states[state]);
    i=j;
  }
  for(let i=0,part=0;i<commands.length;i+=4096,part++){
    const lines=commands.slice(i,i+4096);
    lines.push(i+4096<commands.length?'schedule function dotart:part'+(part+1)+' 1t replace':'say mc-dotart complete');
    files.push([root+'part'+part+'.mcfunction',lines.join('\n')+'\n']);
  }
  return zip(files);
}
