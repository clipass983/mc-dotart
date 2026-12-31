'use strict';
const $=id=>document.getElementById(id);
const ctx=document.querySelector('canvas').getContext('2d');
const source=document.createElement('canvas');
source.width=source.height=256;
const input=source.getContext('2d',{willReadFrequently:true});
const statusText=$('status'),download=$('download'),spinner=$('spinner');
let bg=[189,215,245];
let k=candle.defaultVariant,sample=true,result,worker,timer,revision=0,showSource=false,ready=false;
const labels=['ブロック数','半径','高さ','描画距離','被覆率'];
function stats(values=[]){
  $('stats').replaceChildren(...labels.map((name,i)=>{
    const cell=document.createElement('div'),value=document.createElement('strong');
    value.textContent=values[i]??'—';
    cell.append(name,value);return cell;
  }));
}
function view(original){
  showSource=original;
  $('original').setAttribute('aria-pressed',original);
  $('output').setAttribute('aria-pressed',!original);
  if(original||!result){
    const img=input.getImageData(0,0,256,256);
    for(let i=0;i<65536;i++){
      const a=img.data[4*i+3]/255;
      for(let c=0;c<3;c++)img.data[4*i+c]=img.data[4*i+c]*a+bg[c]*(1-a);
      img.data[4*i+3]=255;
    }
    ctx.putImageData(img,0,0);
  }
  else{
    const img=new ImageData(256,256),src=result.preview;
    for(let i=0;i<65536;i++){
      const a=src[4*i+3]/255;
      for(let c=0;c<3;c++)img.data[4*i+c]=src[4*i+c]*a+bg[c]*(1-a);
      img.data[4*i+3]=255;
    }
    ctx.putImageData(img,0,0);
  }
}
$('original').onclick=()=>view(true);
$('output').onclick=()=>view(false);
const coords=()=>['x','y','z'].map(id=>$(id).valueAsNumber);
function update(){
  download.disabled=true;
  $('tp').textContent='';
  if(!result)return;
  const [x,y,z]=coords();
  if(![x,y,z].every(Number.isSafeInteger)||Math.max(Math.abs(x),Math.abs(z))>29999000){
    statusText.textContent='座標を確認';stats();return;
  }
  const g=geometry(result.points,x,y,z);
  stats([result.points.length.toLocaleString('en-US'),g.radius,g.height,g.chunks+' ch',(100*result.coverage).toFixed(2)+'%']);
  if(g.min< -64 || g.max>319){
    statusText.textContent='Y は '+(y-64-g.min)+'〜'+(y+319-g.max);return;
  }
  $('tp').textContent='/tp @s '+(x+.5)+' '+(y-1.62).toFixed(2)+' '+(z+.5)+' 0 90';
  statusText.textContent=result.ms?'完了 '+(result.ms/1000).toFixed(2)+' s':'変換済み';
  download.disabled=false;
}
function fail(message){
  spinner.hidden=true;
  result=null;download.disabled=true;stats();statusText.textContent=message;
}
function convert(){
  const id=++revision;
  worker?.terminate();clearTimeout(timer);
  fail('計算中');spinner.hidden=false;view(false);update();
  if(!ready)return;
  if(!$('budget').validity.valid||!$('fov').validity.valid)return fail('設定値を確認');
  const budget=+$('budget').value,fov=+$('fov').value;
  function finish(data){
    if(id!==revision)return;
    if(data.phase){statusText.textContent=data.phase;return}
    worker?.terminate();spinner.hidden=true;
    if(!data.points?.length)return fail(data.error||'配置できません');
    result=data;view(showSource);update();
  }
  timer=setTimeout(async()=>{
    if(sample && budget===200000 && fov===44 && k===candle.defaultVariant){
      try{
        const buf=await (await fetch('assets/sample.bin?v=5')).arrayBuffer();
        const head=new DataView(buf),count=head.getUint32(8,true);
        if(buf.byteLength===12+count*5+262144)return finish({
          coverage:head.getFloat64(0,true),
          points:new Uint32Array(buf,12,count),
          colors:new Uint8Array(buf,12+count*4,count),
          preview:new Uint8ClampedArray(buf,12+count*5)
        });
      }catch{} // キャッシュがなければその場で計算する
    }
    if(id!==revision)return;
    try{
      worker=new Worker('js/worker.js');
      worker.onmessage=e=>finish(e.data);
      worker.onerror=()=>fail('計算エラー');
      worker.postMessage({budget,k,fov,sample,pixels:input.getImageData(0,0,256,256).data});
    }catch{fail('HTTPで開いてください')}
  },200);
}
for(const i of candle.variants){
  const b=document.createElement('button');b.type='button';b.textContent=i;
  b.setAttribute('aria-label',i+'本束');b.setAttribute('aria-pressed',i===k);
  b.onclick=()=>{
    k=i;
    for(const btn of $('bundle').children)btn.setAttribute('aria-pressed',btn===b);
    convert();
  };
  $('bundle').append(b);
}
for(const [a,b] of [['budget','amount'],['fov','angle']]){
  $(a).oninput=()=>{$(b).value=$(a).value;convert()};
  $(b).oninput=()=>{$(a).value=$(b).value;convert()};
}
for(const id of ['x','y','z'])$(id).oninput=update;
$('settings').onsubmit=e=>e.preventDefault();
function loaded(){
  const img=$('thumb'),scale=256/Math.max(img.naturalWidth,img.naturalHeight);
  const w=img.naturalWidth*scale,h=img.naturalHeight*scale;
  input.clearRect(0,0,256,256);input.imageSmoothingQuality='high';
  input.drawImage(img,(256-w)/2,(256-h)/2,w,h);
  ready=true;convert();
}
function load(file){
  if(!file)return;
  ready=false;sample=false;convert();
  $('filename').textContent=file.name;
  const img=$('thumb');
  if(img.src.startsWith('blob:'))URL.revokeObjectURL(img.src);
  img.src=URL.createObjectURL(file);
}
$('file').onchange=e=>{load(e.target.files[0]);e.target.value=''};
$('drop').ondragover=e=>{e.preventDefault();$('drop').classList.add('drag')};
$('drop').ondragleave=()=>$('drop').classList.remove('drag');
$('drop').ondrop=e=>{e.preventDefault();$('drop').classList.remove('drag');load(e.dataTransfer.files[0])};
let format='datapack';
download.lastChild.textContent='データパックをダウンロード';
// packはpack_format、dataはDataVersion、litematicは形式の版
const versions=[
  {pack:8,data:2975,litematic:6},
  {pack:15,data:3465,litematic:6},
  {pack:41,data:3837,litematic:7},
  {pack:48,data:3955,litematic:7},
  {pack:57,data:4189,litematic:7}
];
const version=()=>versions[+$('version').value];
for(const b of document.querySelectorAll('#format button'))
  b.onclick=()=>{
    format=b.dataset.fmt;
    for(const o of document.querySelectorAll('#format button'))
      o.setAttribute('aria-pressed',o===b);
    download.lastChild.textContent=b.textContent+'をダウンロード';
  };
download.onclick=async()=>{
  download.disabled=true;
  try{
    const blob=format==='datapack'?datapack(result,candle,k,...coords(),version())
      :format==='schem'?await schem(result,candle,k,version())
      :await litematic(result,candle,k,version());
    const link=document.createElement('a');
    link.href=URL.createObjectURL(blob);
    link.download='mc-dotart.'+(format==='datapack'?'zip':format);
    document.body.append(link);link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(link.href),30000);
  }finally{download.disabled=false}
};
$('thumb').onload=loaded;
$('thumb').onerror=()=>fail('画像を読み込めません');
if($('thumb').complete && $('thumb').naturalWidth)loaded();

function setBg(hex){
  bg=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));
  $('bg').value=hex;
  for(const b of document.querySelectorAll('#bgpresets button[data-bg]'))
    b.setAttribute('aria-pressed',b.dataset.bg===hex);
  $('bg').classList.toggle('selected',
    ![...document.querySelectorAll('#bgpresets button[data-bg]')]
      .some(b=>b.dataset.bg===hex));
  document.querySelector('canvas').style.background=hex;
  $('thumb').style.background=hex;
  view(showSource);
}
$('bg').oninput=e=>setBg(e.target.value);
for(const b of document.querySelectorAll('#bgpresets button[data-bg]'))
  b.onclick=()=>setBg(b.dataset.bg);
