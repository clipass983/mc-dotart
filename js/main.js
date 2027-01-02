'use strict';
const $=id=>document.getElementById(id);
const ctx=document.querySelector('canvas').getContext('2d');
const source=document.createElement('canvas');
source.width=source.height=256;
const input=source.getContext('2d',{willReadFrequently:true});
const statusText=$('status'),download=$('download'),spinner=$('spinner');
let bg=[189,215,245];
let sample=true,result,worker,timer,revision=0,showSource=false,imageState='loading',solid=false,yaw=.6,solidPitch=.5,zoom=1,panX=0,panY=0;
const labels=['配置数','描画距離','半径','高さ','天面被覆率'];
function stats(values=[]){
  $('stats').replaceChildren(...labels.map((name,i)=>{
    const cell=document.createElement('div'),value=document.createElement('strong');
    value.textContent=values[i]??'—';
    cell.append(name,value);return cell;
  }));
}
function detailStats(){
  const body=$('detailBody');
  if(!result){body.replaceChildren();return}
  const bySize=[0,0,0,0,0],byColor=new Array(17).fill(0);
  for(let i=0;i<result.points.length;i++){bySize[result.sizes[i]]++;byColor[result.colors[i]]++}
  const total=result.sizes.reduce((a,n)=>a+n,0),points=result.points.length;
  const pct=n=>(100*n/points).toFixed(1)+'%';
  const el=(tag,cls,text)=>{const d=document.createElement(tag);if(cls)d.className=cls;if(text!=null)d.textContent=text;return d};
  const head=el('div','detailHead','束の内訳（配置 '+points.toLocaleString('ja-JP')+' ／ ろうそく計 '+total.toLocaleString('ja-JP')+' 本）');
  const sizes=el('div','detailSizes');
  [1,2,3,4].forEach(k=>{
    const cell=el('div');
    cell.append(el('span',null,k+'本束'),el('strong',null,bySize[k].toLocaleString('ja-JP')),el('small',null,pct(bySize[k])));
    sizes.append(cell);
  });
  const colors=el('div','detailColors');
  byColor.map((n,i)=>[n,i]).filter(([n])=>n).sort((a,b)=>b[0]-a[0]).forEach(([n,i])=>{
    const row=el('div','detailColor'),sw=el('span','swatch');
    sw.style.background='rgb('+candle.palette[i].join(',')+')';
    row.append(sw,el('span','detailColorName',colorNames[i]),el('span','detailColorCount',n.toLocaleString('ja-JP')),el('small',null,pct(n)));
    colors.append(row);
  });
  body.replaceChildren(head,sizes,el('div','detailHead','色ごとの配置数'),colors);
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
    const img=new ImageData(256,256),hits=result.boxHits,box=result.boxImage;
    for(let i=0;i<65536;i++){
      // 箱描画は空色を合成済み。隙間に相当する分だけ背景色を差し替える。
      const gap=(225-hits[i])/225;
      for(let c=0;c<3;c++)img.data[4*i+c]=box[3*i+c]+(bg[c]-boxSky[c])*gap;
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
  if(!result)return;
  const img=new ImageData(256,256),zbuf=new Float32Array(65536).fill(-1e9);
  for(let i=0;i<65536;i++){img.data.set(bg,4*i);img.data[4*i+3]=255}
  const cy=Math.cos(yaw),sy=Math.sin(yaw),cp=Math.cos(solidPitch),sp=Math.sin(solidPitch);
  // 外接直方体の中心を回転軸にし、どの角度でもリセット時に全点を収める。
  const {x0,y0,z0,w,h,l}=result.box;
  const cx=x0+(w-1)/2,cy0=y0+(h-1)/2,cz=z0+(l-1)/2;
  const r=Math.max(1,Math.hypot(w-1,h-1,l-1)/2);
  const scale=120/r*zoom;
  for(let i=0;i<result.points.length;i++){
    const p=result.points[i];
    const x=pointX(p)-cx,z=pointZ(p)-cz,y=-depthOf(p)-cy0;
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
// 相対出力の原点は床の3上。目線の端数は投影時にだけ加える。
const standing=()=>$('glass').checked;
const coords=()=>[$('x').valueAsNumber,$('y').valueAsNumber+(standing()?3:0),$('z').valueAsNumber];
function placement(){
  const [,y]=coords(),v=version(),bottom=$('bottom').valueAsNumber;
  const eyeOffset=standing()?-.38:0,maxDrop=y-bottom,minDrop=Math.max(1,y-v.top);
  const farDepth=Math.min(400,Math.floor(maxDrop+eyeOffset));
  $('bottom').min=v.bottom;
  $('bottom').max=v.top;
  $('yLabel').textContent=standing()?'床ブロックY':'視点Y';
  $('positionNote').textContent=standing()?'床の中央で直立します。目線は床ブロックY＋約2.62です。':'飛行時の目の高さを入力します。視点は建築上限より上でも構いません。';
  $('floorOptions').hidden=!standing();
  $('method').hidden=!(farDepth<=300&&+$('budget').value>=100000&&+$('budget').value<150000);
  let error='';
  if(!$('bottom').validity.valid)error='下限Yは '+v.bottom+'〜'+v.top+' の整数で指定してください。';
  else if(!Number.isSafeInteger(y))error='高さを整数で入力してください。';
  else if(standing()&&(y-3>v.top||y-3<v.bottom))error='床ブロックYは '+v.bottom+'〜'+v.top+' にしてください。';
  else if(farDepth<80)error='下限まで '+(maxDrop+eyeOffset).toFixed(2)+'。計算には80以上必要です。高さを上げるか下限を下げてください。';
  else if(minDrop>511)error='視点が高すぎます。建築上限に近づけてください。';
  $('depthNote').textContent=error||'';
  if(standing()){
    const rad=Math.PI/180,t=Math.tan(+$('fov').value*rad/2),p=+$('pitch').value*rad;
    // 床の下面と視錐台の交点。最も遠い辺で外枠の入り込みを調べる。
    const reach=2.62*(Math.cos(p)+t*Math.sin(p))/(Math.sin(p)-t*Math.cos(p));
    $('floorNote').textContent=(format==='datapack'?'ZIPに床を含めます。':'相対出力はろうそくのみ。原点の3下に床を別途置いてください。')+
      (reach>+$('width').value/2?'この角度では床の端が画面に入ります。':'')+'ガラスの模様や継ぎ目は絵に重なります。プレビューには含みません。';
  }
  return {y,eyeOffset,maxDrop,minDrop,farDepth,error};
}
let format='datapack',saving=false,saveError='';
function update(){
  const angle=+$('pitch').value;
  $('pitchNote').textContent=angle===85?'85°が推奨です':angle===90?'90°では中央に十字が出ます':'85°が推奨です（現在'+angle+'°）';
  const zip=format==='datapack',v=version(),config=placement();
  $('heightNote').textContent='このバージョンで置ける高さ: Y '+v.bottom+' 〜 '+v.top;
  $('relative').hidden=zip;
  $('relative').textContent=(format==='schem'?'WorldEditで読み込み、貼り付けます。':'Litematicaで読み込み、配置します。')+(standing()?'原点は床の3上です。':'原点は視点です。');
  $('guide').textContent=standing()?'南向き（ヨー0°）、ピッチ'+angle+'°、縦画角（視野）'+$('fov').value+'°。床が完成してから中央に立ってください。':zip?'ダウンロードしたファイルをワールドの datapacks に入れ、/reload 後に飛行中に移動してください。':'読み込み時は原点と貼り付け先の高さを確認してください。';
  $('tp').textContent='';
  $('materials').textContent='';
  const issue=zip?'':nbtError(result?.box);
  let error=config.error;
  if(result){
    const [x,y,z]=coords(),b=result.box;
    const min=$('bottom').valueAsNumber-b.y0,max=v.top-b.y0-b.h+1;
    if(![x,y,z].every(Number.isSafeInteger)||Math.max(Math.abs(x),Math.abs(z))>29999000){
      error='座標を整数で入力してください。X・Zは±29,999,000以内です。';
      stats();
    }else{
      const g=geometry(result.points,x,y,z);
      detailStats();
      $('materials').textContent='ろうそく計 '+result.sizes.reduce((total,n)=>total+n,0).toLocaleString('ja-JP')+' 本 ／ 配置Y '+g.min+'〜'+g.max+(standing()?' ／ ガラス '+($('width').value**2)+' 枚':'');
      if(standing())$('depthNote').textContent+='。中央 X '+(x+.5)+' / Z '+(z+.5)+'、足元Y '+(y-2)+'。南向き、ピッチ '+angle+'°。';
      stats([result.points.length.toLocaleString('en-US'),g.chunks+' ch',g.radius,g.height,(100*result.coverage).toFixed(2)+'%']);
      if(min>max)error='配置の高さ '+b.h+' が利用可能な高さ '+(v.top-$('bottom').valueAsNumber+1)+' を超えています。';
      else if(y<min||y>max)error='視点Yは '+min+'〜'+max+' にしてください。';
      else if(zip)$('tp').textContent='/tp @s '+(x+.5)+' '+(y+config.eyeOffset-1.62).toFixed(2)+' '+(z+.5)+' 0 '+$('pitch').value;
    }
    statusText.textContent=(error?'収まりません':'')||issue||saveError||(result.ms?'完了 '+(result.ms/1000).toFixed(2)+' s':'変換済み');
  }
  $('zipHelp').hidden=!zip||!result||!!error;
  statusText.classList.toggle('done',!!result&&!error&&!issue&&!saveError);
  $('imageError').textContent=imageState==='failed'?statusText.textContent:'';
  $('notice').textContent=[error,issue,saveError,saving?'保存中…':''].filter(Boolean).join(' ');
  $('floorHelp').hidden=!standing();
  const fix=$('fixTools');
  fix.replaceChildren();
  if(config.error){
    const add=(label,id,value)=>{
      const button=document.createElement('button');
      button.type='button';
      button.textContent=label;
      button.onclick=()=>{$(id).value=value;convert()};
      fix.append(button);
    };
    const bottom=$('bottom').valueAsNumber;
    if(!$('bottom').validity.valid)add('下限Yを '+v.bottom+' にする','bottom',v.bottom);
    else{
      const y=Math.max(standing()?200:350,bottom+(standing()?78:80));
      if(!standing()||y<=v.top)add((standing()?'床':'視点')+'Yを '+y+' にする','y',y);
      const low=Math.floor(config.y+config.eyeOffset-80);
      if(low>=v.bottom&&low<bottom)add('下限Yを '+low+' にする','bottom',low);
    }
  }
  fix.hidden=!fix.children.length;
  download.disabled=saving||!result||!!error||!!issue;
}
function fail(message){
  spinner.hidden=true;
  result=null;drag=null;stats();detailStats();statusText.textContent=message;update();
}
function convert(){
  clearTimeout(inputTimer);
  if(imageState!=='ready')return update();
  const id=++revision;
  worker?.terminate();clearTimeout(timer);
  saveError='';
  fail('計算中');spinner.hidden=false;view(false);
  if(!$('budgetAuto').checked&&!$('budget').validity.valid)return fail('配置上限は1,000〜400,000の整数で入力してください。');
  if(!$('fov').validity.valid)return fail('縦画角（視野）は30〜110°の整数で入力してください。');
  if(!$('pitch').validity.valid)return fail('見下ろし角度は0〜360°の整数で入力してください。');
  const budget=$('budgetAuto').checked?200000:+$('budget').value,fov=+$('fov').value,pitch=+$('pitch').value,quality=$('quality').value==='1',calcMode=$('quality').value==='1'?'':$('quality').value,colorsAllowed=allowedColors();
  if(!colorsAllowed.length)return fail('使う色を1つ以上選んでください。');
  const {farDepth,eyeOffset,maxDrop,minDrop,error}=placement();
  if(error)return fail('高さを確認');
  function finish(data){
    if(id!==revision)return;
    if(data.phase){statusText.textContent=data.phase;return}
    worker?.terminate();spinner.hidden=true;
    if(!data.points?.length)return fail(data.error||'配置できません。高さや画角を確認してください。');
    result={...data,box:bounds(data.points),boxImage:data.boxImage||data.box};
    view(showSource);update();
  }
  timer=setTimeout(async()=>{
    if(id!==revision)return;
    if(sample&&!quality&&colorsAllowed.length===17&&$('candleAuto').checked&&budget===200000&&fov===44&&pitch===85&&farDepth>=400&&!eyeOffset){
      try{
        const buf=await (await fetch('assets/sample.bin?v=11')).arrayBuffer();
        const head=new DataView(buf),count=head.getUint32(8,true);
        if(buf.byteLength===12+count*6+458752+65536)return finish({
          coverage:head.getFloat64(0,true),
          points:new Uint32Array(buf,12,count),
          colors:new Uint8Array(buf,12+count*4,count),
          sizes:new Uint8Array(buf,12+count*5,count),
          preview:new Uint8ClampedArray(buf,12+count*6,262144),
          boxImage:new Uint8ClampedArray(buf,12+count*6+262144,196608),
          boxHits:new Uint8Array(buf,12+count*6+458752,65536)
        });
      }catch{} // キャッシュがなければその場で計算する
    }
    if(id!==revision)return;
    try{
      worker=new Worker('js/worker.js');
      worker.onmessage=e=>finish(e.data);
      worker.onerror=()=>{if(id===revision)fail('変換が中断されました。配置上限や深さを小さくして再試行してください。')};
      worker.postMessage({autoBudget:$('budgetAuto').checked,budget:quality?Math.min(budget*10,4000000):budget,fov,pitch,quality,calcMode,farDepth,eyeOffset,minDrop,maxDrop,sample,colorsAllowed,candleCap:$('candleAuto').checked?0:+$('candleCap').value,pixels:input.getImageData(0,0,256,256).data});
    }catch{fail('HTTPで開いてください')}
  },200);
}
let inputTimer;
function queueConversion(){
  ++revision;
  worker?.terminate();
  clearTimeout(timer);
  clearTimeout(inputTimer);
  if(imageState!=='ready')return update();
  fail('入力待ち');
  view(true);
  inputTimer=setTimeout(convert,800);
}
const colorNames='無色 白 橙 赤紫 水色 黄 黄緑 桃 灰 薄灰 青緑 紫 青 茶 緑 赤 黒'.split(' ');
for(let i=0;i<17;i++){
  const label=document.createElement('label');
  const box=document.createElement('input');
  box.type='checkbox';box.checked=true;box.dataset.color=i;
  box.onchange=queueConversion;
  const swatch=document.createElement('span');
  swatch.className='swatch';
  swatch.style.background='rgb('+candle.palette[i].join(',')+')';
  label.append(box,swatch,colorNames[i]);
  $('colorSettings').append(label);
}
const allowedColors=()=>[...document.querySelectorAll('#colorSettings input:checked')].map(b=>+b.dataset.color);
$('candleAuto').onchange=()=>{$('candleCap').disabled=$('candleAuto').checked;queueConversion()};
$('candleCap').oninput=queueConversion;
function updatePitchDiagram(){
  const pitch=+$('pitch').value,fov=+$('fov').value;
  const pt=a=>{
    const r=a*Math.PI/180;
    return (60+52*Math.cos(r)).toFixed(1)+' '+(60+52*Math.sin(r)).toFixed(1);
  };
  $('pitchRay').setAttribute('x2',pt(pitch).split(' ')[0]);
  $('pitchRay').setAttribute('y2',pt(pitch).split(' ')[1]);
  let d='M 60 60';
  for(let a=pitch-fov/2;a<=pitch+fov/2;a+=2)d+=' L '+pt(a);
  d+=' L '+pt(pitch+fov/2)+' Z';
  $('fovSector').setAttribute('d',d);
}
let pitchTimer;
function showPitchDiagram(anchor){
  const overlay=$('pitchOverlay');
  overlay.hidden=false;updatePitchDiagram();
  if(anchor){
    const r=anchor.getBoundingClientRect();
    overlay.style.left=Math.max(8,Math.min(innerWidth-144,r.left+r.width/2-68))+'px';
    overlay.style.top=Math.max(8,r.top-140)+'px';
  }

}
$('pitch').addEventListener('input',e=>showPitchDiagram(e.target));
$('pitchRange').addEventListener('input',e=>{$('pitch').value=$('pitchRange').value;showPitchDiagram(e.target)});
$('pitchRange').addEventListener('pointerdown',e=>showPitchDiagram(e.target));
$('fov').addEventListener('input',e=>{showPitchDiagram(e.target);syncBudgetAuto()});
$('angle').addEventListener('input',e=>{$('fov').value=$('angle').value;showPitchDiagram(e.target);syncBudgetAuto()});
$('angle').addEventListener('pointerdown',e=>showPitchDiagram(e.target));
for(const id of ['pitchRange','angle']){
  $(id).addEventListener('pointerup',()=>$('pitchOverlay').hidden=true);
  $(id).addEventListener('pointercancel',()=>$('pitchOverlay').hidden=true);
  $(id).addEventListener('blur',()=>$('pitchOverlay').hidden=true);
}
// 自動のときは角度に応じた上限を表示し、入力を止める。
function syncBudgetAuto(){
  const auto=$('budgetAuto').checked;
  $('budget').disabled=auto;$('amount').disabled=auto;
  if(auto){let p=((+$('pitch').value%360)+360)%360;
    const eff=p<=90?p:p<=180?180-p:p<=270?p-180:360-p;
    const mult=Math.max(1,Math.min(4,(Math.sin(85*Math.PI/180)/Math.sin(Math.max(10,eff)*Math.PI/180))**2*(Math.tan(+$('fov').value*Math.PI/360)/Math.tan(22*Math.PI/180))**2));
    $('budget').value=Math.round(200000*mult);}
}
$('budgetAuto').onchange=()=>{if(!$('budgetAuto').checked&&+$('budget').value>400000)$('budget').value=200000;syncBudgetAuto();queueConversion()};
const budgetFromSlider=v=>Math.round(1000*Math.pow(400,v/1000)/1000)*1000;
const sliderFromBudget=v=>Math.round(1000*Math.log(v/1000)/Math.log(400));
$('budget').oninput=()=>{$('amount').value=sliderFromBudget(+$('budget').value||1000);queueConversion()};
$('amount').oninput=()=>{$('budget').value=budgetFromSlider(+$('amount').value);queueConversion()};
for(const [a,b] of [['fov','angle'],['pitch','pitchRange']]){
  $(a).oninput=()=>{$(b).value=$(a).value;syncBudgetAuto();queueConversion()};
  $(b).oninput=()=>{$(a).value=$(b).value;syncBudgetAuto();queueConversion()};
}
syncBudgetAuto();
for(const id of ['x','z'])$(id).oninput=settingsChanged;
for(const id of ['y','bottom'])$(id).oninput=()=>{queueConversion()};
$('settings').onsubmit=e=>e.preventDefault();
function imageFailed(message){
  ++revision;worker?.terminate();clearTimeout(timer);clearTimeout(inputTimer);
  // 読み取りが禁止された描画先でも、再初期化すれば次の入力を受け付けられる。
  source.width=256;
  imageState='failed';
  $('thumb').hidden=true;
  input.clearRect(0,0,256,256);
  fail(typeof message==='string'?message:'画像を読み込めません。形式を確認するか、画像を縮小して再選択してください。');
  view(false);
}
function loaded(){
  const img=$('thumb');
  try{
    const rect=imageRect(img.naturalWidth,img.naturalHeight);
    input.clearRect(0,0,256,256);
    input.imageSmoothingQuality='high';
    input.drawImage(img,...rect);
    // 描画に成功しても、読み取り不可や全透明の場合は変換を開始しない。
    const rgba=input.getImageData(0,0,256,256).data;
    if(!rgba.some((a,i)=>i%4===3&&a>=128))
      return imageFailed('縮小後に不透明度が50%以上の画素がありません。透明度を下げるか、絵を大きくしてください。');
  }
  catch{return imageFailed()}
  img.hidden=false;
  imageState='ready';convert();
}
function load(file){
  if(!file)return;
  ++revision;worker?.terminate();clearTimeout(timer);clearTimeout(inputTimer);
  imageState='loading';sample=false;saveError='';
  input.clearRect(0,0,256,256);
  fail('読込中');view(false);
  $('thumb').hidden=true;
  $('filename').textContent=file.name;
  const img=$('thumb');
  if(img.src.startsWith('blob:'))URL.revokeObjectURL(img.src);
  try{img.src=URL.createObjectURL(file)}catch{imageFailed()}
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
let flyingY=350,floorY=200,flyingBottom=-64,floorBottom=0;
$('glass').onchange=()=>{
  if(standing()){
    flyingY=$('y').value;
    flyingBottom=$('bottom').value;
    $('bottom').value=Math.max(version().bottom,floorBottom);
    $('y').value=floorY;
  }else{
    floorY=$('y').value;
    floorBottom=$('bottom').value;
    $('bottom').value=Math.max(version().bottom,flyingBottom);
    $('y').value=flyingY;
  }
  convert();
};
$('width').onchange=settingsChanged;
$('quality').onchange=convert;
$('version').onchange=()=>{
  const b=$('bottom');
  if(b.valueAsNumber<version().bottom)b.value=version().bottom;
  convert();
};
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
    const blob=fmt==='datapack'?await datapack(data,candle,...position,v,standing()?+$('width').value:0)
      :fmt==='schem'?await schem(data,candle,v,standing()?+$('width').value:0)
      :await litematic(data,candle,v,standing()?+$('width').value:0);
    const link=document.createElement('a');
    link.href=URL.createObjectURL(blob);
    link.download='mc-dotart.'+(fmt==='datapack'?'zip':fmt);
    document.body.append(link);link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(link.href),30000);
  }catch(error){
    saveError=fmt+' の保存に失敗しました。'+(error.message||String(error));
  }finally{saving=false;update()}
};
for(const b of document.querySelectorAll('.copyBtn'))b.onclick=async()=>{
  const text=$(b.dataset.copy).textContent;
  if(!text)return;
  try{await navigator.clipboard.writeText(text);b.textContent='コピーしました'}
  catch{b.textContent='失敗'}
  setTimeout(()=>b.textContent='コピー',2000);
};
$('thumb').onload=loaded;
$('thumb').onerror=imageFailed;
update();
if($('thumb').complete){if($('thumb').naturalWidth)loaded();else imageFailed()}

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
