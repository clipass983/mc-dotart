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
