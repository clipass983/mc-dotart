// ZIPは無圧縮で作る。パスはUTF-8
const crcTable=Uint32Array.from({length:256},(_,v)=>{
  for(let i=0;i<8;i++)v=(v>>>1)^((v&1)?0xedb88320:0);
  return v;
});
function zip(files){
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
    const common=[20,2048,0,0,33,[~crc],[data.length],[data.length],name.length,0];
    const local=header([0x04034b50],...common);
    const central=header([0x02014b50],20,...common,0,0,0,[0],[offset]);
    body.push(local,name,data); index.push(central,name);
    offset+=local.length+name.length+data.length;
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
function datapack({points,colors,sizes},model,x,y,z,version,glassWidth=0){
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
  for(let i=0;i<points.length;){
    const part=i/4096,lines=[];
    for(const end=Math.min(i+4096,points.length);i<end;i++){
      const p=points[i];
      lines.push('setblock '+(x+pointX(p))+' '+(y-depthOf(p))+' '+(z+pointZ(p))+' minecraft:'+states[colors[i]*4+sizes[i]-1]);
    }
    lines.push(i<points.length?'schedule function dotart:part'+(part+1)+' 1t replace':'say mc-dotart complete');
    files.push([root+'part'+part+'.mcfunction',lines.join('\n')+'\n']);
  }
  return zip(files);
}
