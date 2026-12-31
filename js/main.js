'use strict';
const $=id=>document.getElementById(id);
const ctx=document.querySelector('canvas').getContext('2d');
const source=document.createElement('canvas');
source.width=source.height=256;
const input=source.getContext('2d',{willReadFrequently:true});
const statusText=$('status'),download=$('download'),spinner=$('spinner');
let bg=[189,215,245];
let sample=true,result,worker,timer,revision=0,showSource=false,imageState='loading',solid=false,yaw=.6,solidPitch=.5,zoom=1,panX=0,panY=0;
const labels=['配置数','描画距離','半径','高さ','被覆率'];
function stats(values=[]){
  $('stats').replaceChildren(...labels.map((name,i)=>{
    const cell=document.createElement('div'),value=document.createElement('strong');
    value.textContent=values[i]??'—';
    cell.append(name,value);return cell;
  }));
}
function view(original){
  showSource=original;
  $('original').setAttribute('aria-pressed',original&&!solid);
  $('output').setAttribute('aria-pressed',!original&&!solid);
  $('solid').setAttribute('aria-pressed',solid);
  $('solidTools').hidden=!solid;
  $('solidHelp').hidden=!solid;
  if(solid&&result)return drawSolid();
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
    const img=new ImageData(256,256),src=result.preview,box=result.boxImage;
    for(let i=0;i<65536;i++){
      const a=src[4*i+3]/255;
      for(let c=0;c<3;c++)img.data[4*i+c]=box[3*i+c]*a+bg[c]*(1-a);
      img.data[4*i+3]=255;
    }
    ctx.putImageData(img,0,0);
  }
}
$('original').onclick=()=>{solid=false;view(true)};
$('output').onclick=()=>{solid=false;view(false)};
$('solid').onclick=()=>{solid=true;view(false)};
// 立体表示。点を画素に打つだけなので20万点でも軽い
function drawSolid(){
  const img=new ImageData(256,256),zbuf=new Float32Array(65536).fill(-1e9);
  for(let i=0;i<65536;i++){img.data.set(bg,4*i);img.data[4*i+3]=255}
  const cy=Math.cos(yaw),sy=Math.sin(yaw),cp=Math.cos(solidPitch),sp=Math.sin(solidPitch);
  let r=1;
  for(const p of result.points)r=Math.max(r,Math.abs(pointX(p)),Math.abs(pointZ(p)),depthOf(p)/2);
  const scale=120/r*zoom;
  for(let i=0;i<result.points.length;i++){
    const p=result.points[i];
    const x=pointX(p),z=pointZ(p),y=-depthOf(p)+200;
    const a=x*cy-z*sy,b=x*sy+z*cy;
    const sx=Math.round(128+panX+a*scale),syy=Math.round(128+panY-(y*cp-b*sp)*scale),d=y*sp+b*cp;
    if(sx<0||sx>255||syy<0||syy>255)continue;
    const j=syy*256+sx;
    if(d<=zbuf[j])continue;
    zbuf[j]=d;
    const c=candle.palette[result.colors[i]],sh=.75+.25*Math.min(1,Math.max(0,(d/r+1)/2));
    img.data.set([c[0]*sh,c[1]*sh,c[2]*sh,255],4*j);
  }
  ctx.putImageData(img,0,0);
}
let drag=null;
const canvas=document.querySelector('canvas');
const pointers=new Map();
canvas.style.touchAction='none';
canvas.onpointerdown=e=>{
  if(!solid)return;
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId,[e.clientX,e.clientY]);
  drag=[e.clientX,e.clientY,e.shiftKey];
};
canvas.onpointermove=e=>{
  if(!solid||!pointers.has(e.pointerId))return;
  const prev=pointers.get(e.pointerId);
  pointers.set(e.pointerId,[e.clientX,e.clientY]);
  if(pointers.size===2){
    const [a,b]=[...pointers.values()];
    const d=Math.hypot(a[0]-b[0],a[1]-b[1]);
    if(canvas._pinch)zoom=Math.max(.3,Math.min(8,zoom*d/canvas._pinch));
    canvas._pinch=d;
  }else if(drag){
    const rect=canvas.getBoundingClientRect(),unit=256/rect.width;
    if(drag[2]){panX+=(e.clientX-prev[0])*unit;panY+=(e.clientY-prev[1])*unit}
    else{
      yaw+=(e.clientX-prev[0])*.01;
      solidPitch=Math.max(-1.4,Math.min(1.4,solidPitch+(e.clientY-prev[1])*.01));
    }
  }
  drawSolid();
};
canvas.onpointerup=canvas.onpointercancel=e=>{
  pointers.delete(e.pointerId);
  if(pointers.size<2)canvas._pinch=null;
  if(!pointers.size)drag=null;
};
canvas.onwheel=e=>{
  if(!solid)return;
  e.preventDefault();
  zoom=Math.max(.3,Math.min(8,zoom*(e.deltaY<0?1.15:1/1.15)));
  drawSolid();
};
function resetSolid(){yaw=.6;solidPitch=.5;zoom=1;panX=panY=0;if(solid&&result)drawSolid()}
$('zoomIn').onclick=()=>{zoom=Math.min(8,zoom*1.3);drawSolid()};
$('zoomOut').onclick=()=>{zoom=Math.max(.3,zoom/1.3);drawSolid()};
$('zoomReset').onclick=resetSolid;
canvas.ondblclick=()=>{if(solid)resetSolid()};
const coords=()=>['x','y','z'].map(id=>$(id).valueAsNumber);
let format='datapack',saving=false,saveError='';
function update(){
  const angle=+$('pitch').value;
  $('pitchNote').textContent=angle===85?'85°が推奨です':angle===90?'90°では中央に十字が出ます':'85°が推奨です（現在'+angle+'°）';
  const zip=format==='datapack',v=version();
  $('zipHelp').hidden=!zip;
  $('relative').hidden=zip;
  $('relative').textContent=(format==='schem'?'WorldEditで読み込み、貼り付けます。':'Litematicaで読み込み、配置します。')+'視点を原点とした相対配置です。';
  $('guide').textContent=zip?'ZIPを展開せずワールドの datapacks に入れ、/reload 後に飛行中に移動してください。':'読み込み時は原点と貼り付け先の高さを確認してください。';
  $('tp').textContent='';
  const issue=zip?'':nbtError(result?.box);
  let error='';
  if(result){
    const [x,y,z]=coords(),b=result.box;
    const min=v.bottom-b.y0,max=v.top-b.y0-b.h+1;
    if(![x,y,z].every(Number.isSafeInteger)||Math.max(Math.abs(x),Math.abs(z))>29999000){
      error='座標を整数で入力してください。X・Zは±29,999,000以内です。';
      stats();
    }else{
      const g=geometry(result.points,x,y,z);
      stats([result.points.length.toLocaleString('en-US'),g.chunks+' ch',g.radius,g.height,(100*result.coverage).toFixed(2)+'%']);
      if(min>max)error='配置の高さ'+b.h+'が上限'+(v.top-v.bottom+1)+'を超えています（'+(b.h-(v.top-v.bottom+1))+'オーバー）。下のボタンで直せます。';
      else if(y<min||y>max)error='視点Yは '+min+'〜'+max+' にしてください。';
      else if(zip)$('tp').textContent='/tp @s '+(x+.5)+' '+(y-1.62).toFixed(2)+' '+(z+.5)+' 0 '+$('pitch').value;
    }
    statusText.textContent=(error?'収まりません':'')||issue||saveError||(result.ms?'完了 '+(result.ms/1000).toFixed(2)+' s':'変換済み');
  }
  statusText.classList.toggle('done',!!result&&!error&&!issue&&!saveError);
  $('imageError').textContent=imageState==='failed'?statusText.textContent:'';
  $('notice').textContent=[error,issue,saveError,saving?'保存中…':''].filter(Boolean).join(' ');
  const fix=$('fixTools');
  fix.replaceChildren();
  if(result&&error.includes('オーバー')){
    const add=(label,apply)=>{
      const b=document.createElement('button');
      b.type='button';b.textContent=label;
      b.onclick=()=>{apply();convert()};
      fix.append(b);
    };
    if(+$('pitch').value!==85)add('角度を85°に戻す',()=>{$('pitch').value=$('pitchRange').value=85});
    if(version().top-version().bottom+1<384)add('バージョンを1.21.1にする',()=>{
      $('version').value='1.21.1'});
    if(+$('fov').value<60)add('縦画角を10°上げる',()=>{
      $('fov').value=$('angle').value=Math.min(70,+$('fov').value+10)});
    if(+$('budget').value>50000)add('上限を半分にする',()=>{
      $('budget').value=$('amount').value=Math.max(1000,Math.floor(+$('budget').value/2000)*1000)});
  }
  fix.hidden=!fix.children.length;
  download.disabled=saving||!result||!!error||!!issue;
}
function fail(message){
  spinner.hidden=true;
  result=null;drag=null;stats();statusText.textContent=message;update();
}
function convert(){
  if(imageState!=='ready')return;
  const id=++revision;
  worker?.terminate();clearTimeout(timer);
  saveError='';
  fail('計算中');spinner.hidden=false;view(false);
  if(!$('budget').validity.valid||!$('fov').validity.valid||!$('pitch').validity.valid)return fail('設定値を確認');
  const budget=+$('budget').value,fov=+$('fov').value,pitch=+$('pitch').value;
  function finish(data){
    if(id!==revision)return;
    if(data.phase){statusText.textContent=data.phase;return}
    worker?.terminate();spinner.hidden=true;
    if(!data.points?.length)return fail(data.error||'配置できません');
    result={...data,box:bounds(data.points),boxImage:data.boxImage||Uint8ClampedArray.from(data.box)};
    const v=version(),b=result.box;
    const min=v.bottom-b.y0,max=v.top-b.y0-b.h+1;
    if(min<=max)$('y').value=Math.min(max,Math.max(min,+$('y').value||min));
    view(showSource);update();
  }
  timer=setTimeout(async()=>{
    if(sample && budget===200000 && fov===44 && pitch===85){
      try{
        const buf=await (await fetch('assets/sample.bin?v=6')).arrayBuffer();
        const head=new DataView(buf),count=head.getUint32(8,true);
        if(buf.byteLength===12+count*6+458752)return finish({
          coverage:head.getFloat64(0,true),
          points:new Uint32Array(buf,12,count),
          colors:new Uint8Array(buf,12+count*4,count),
          sizes:new Uint8Array(buf,12+count*5,count),
          preview:new Uint8ClampedArray(buf,12+count*6,262144),
          boxImage:new Uint8ClampedArray(buf,12+count*6+262144,196608)
        });
      }catch{} // キャッシュがなければその場で計算する
    }
    if(id!==revision)return;
    try{
      worker=new Worker('js/worker.js');
      worker.onmessage=e=>finish(e.data);
      worker.onerror=()=>{if(id===revision)fail('計算エラー')};
      worker.postMessage({budget,fov,pitch,sample,pixels:input.getImageData(0,0,256,256).data});
    }catch{fail('HTTPで開いてください')}
  },200);
}
let inputTimer;
for(const [a,b] of [['budget','amount'],['fov','angle'],['pitch','pitchRange']]){
  $(a).oninput=()=>{$(b).value=$(a).value;clearTimeout(inputTimer);inputTimer=setTimeout(convert,800)};
  $(b).oninput=()=>{$(a).value=$(b).value};
  $(b).onchange=convert;
}
for(const id of ['x','y','z'])$(id).oninput=settingsChanged;
$('settings').onsubmit=e=>e.preventDefault();
function imageFailed(){
  imageState='failed';
  $('thumb').hidden=true;
  input.clearRect(0,0,256,256);
  fail('画像を読み込めません。別の画像か、縮小した画像を選択してください。');
  view(false);
}
function loaded(){
  const img=$('thumb'),scale=256/Math.max(img.naturalWidth,img.naturalHeight);
  const w=img.naturalWidth*scale,h=img.naturalHeight*scale;
  input.clearRect(0,0,256,256);input.imageSmoothingQuality='high';
  try{input.drawImage(img,(256-w)/2,(256-h)/2,w,h)}
  catch{return imageFailed()}
  img.hidden=false;
  imageState='ready';convert();
}
function load(file){
  if(!file)return;
  ++revision;worker?.terminate();clearTimeout(timer);
  imageState='loading';sample=false;saveError='';
  input.clearRect(0,0,256,256);
  fail('読込中');view(false);
  $('thumb').hidden=true;
  $('filename').textContent=file.name;
  const img=$('thumb');
  if(img.src.startsWith('blob:'))URL.revokeObjectURL(img.src);
  img.src=URL.createObjectURL(file);
}
$('file').onchange=e=>{load(e.target.files[0]);e.target.value=''};
$('drop').ondragover=e=>{e.preventDefault();$('drop').classList.add('drag')};
$('drop').ondragleave=()=>$('drop').classList.remove('drag');
$('drop').ondrop=e=>{e.preventDefault();$('drop').classList.remove('drag');load(e.dataTransfer.files[0])};
// 各行はJava版のリリース、データパックの形式番号、ワールドのデータ版
const versions=[
  ['1.17',7,2724],['1.17.1',7,2730],
  ['1.18',8,2860],['1.18.1',8,2865],['1.18.2',9,2975],
  ['1.19',10,3105],['1.19.1',10,3117],['1.19.2',10,3120],
  ['1.19.3',10,3218],['1.19.4',12,3337],
  ['1.20',15,3463],['1.20.1',15,3465],['1.20.2',18,3578],
  ['1.20.3',26,3698],['1.20.4',26,3700],['1.20.5',41,3837],
  ['1.20.6',41,3839],['1.21',48,3953],['1.21.1',48,3955],
  ['1.21.2',57,4080],['1.21.3',57,4082]
].map(([name,pack,data])=>({name,pack,data,litematic:pack>=41?7:6,
  bottom:pack===7?0:-64,top:pack===7?255:319}));
for(const v of versions){
  const option=document.createElement('option');
  option.value=option.textContent=v.name;
  option.selected=v.name==='1.21.1';
  $('version').append(option);
}
const version=()=>versions.find(v=>v.name===$('version').value);
function settingsChanged(){saveError='';update()}
$('version').onchange=settingsChanged;
download.lastChild.textContent='データパックをダウンロード';
for(const b of document.querySelectorAll('#format button'))
  b.onclick=()=>{
    format=b.dataset.fmt;
    for(const o of document.querySelectorAll('#format button'))
      o.setAttribute('aria-pressed',o===b);
    download.lastChild.textContent=b.textContent+'をダウンロード';settingsChanged();
  };
download.onclick=async()=>{
  if(download.disabled||saving||!result)return;
  const fmt=format,data=result,position=coords(),v=version();
  saving=true;saveError='';update();
  try{
    const blob=fmt==='datapack'?datapack(data,candle,...position,v)
      :fmt==='schem'?await schem(data,candle,v)
      :await litematic(data,candle,v);
    const link=document.createElement('a');
    link.href=URL.createObjectURL(blob);
    link.download='mc-dotart.'+(fmt==='datapack'?'zip':fmt);
    document.body.append(link);link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(link.href),30000);
  }catch(error){
    saveError=fmt+' の保存に失敗しました。'+(error.message||String(error));
  }finally{saving=false;update()}
};
$('copyTp').onclick=async()=>{
  const text=$('tp').textContent;
  if(!text)return;
  try{await navigator.clipboard.writeText(text);$('copyTp').textContent='コピーしました'}
  catch{$('copyTp').textContent='コピーできませんでした'}
  setTimeout(()=>$('copyTp').textContent='/tpをコピー',2000);
};
$('thumb').onload=loaded;
$('thumb').onerror=imageFailed;
update();
if($('thumb').complete){
  if($('thumb').naturalWidth)loaded();
  else imageFailed();
}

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
