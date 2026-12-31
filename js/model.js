// 束ごとの天面の位置。単位は1/16ブロック
function defineMaterial(spec){
  const variants=spec.shapes.map((_,i)=>i+1);
  function projection(k){
    const shape=spec.shapes[k-1];
    if(!shape)throw Error('未対応の形状です');
    return {shape, maxHeight:Math.max(...shape.map(top=>top[2]))};
  }
  return {...spec,variants,projection};
}

// 下位から順に、512を足したX、512を足したZ、視点からの深さを格納する
const pointX=p=>(p&1023)-512;
const pointZ=p=>((p>>>10)&1023)-512;
const depthOf=p=>p>>>20;
