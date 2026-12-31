const candle = defineMaterial({
  defaultVariant: 4,
  // Center X, Z and height in sixteenths
  shapes: [
    [[8,8,6]],
    [[6,8,5],[10,7,6]],
    [[8,10,3],[6,8,5],[9,7,6]],
    [[7,9,3],[10,9,5],[6,6,5],[9,6,6]]
  ],
  halfWidth: 1,
  palette: [
    [240,202,152],[212,220,220],[222,95,0],[160,42,152],[32,137,201],
    [208,162,44],[94,174,20],[210,95,140],[78,93,94],[116,118,108],
    [16,120,120],[102,32,160],[56,74,160],[107,66,36],[68,91,18],
    [153,36,33],[32,31,50]
  ],
  names: 'plain white orange magenta light_blue yellow lime pink gray light_gray cyan purple blue brown green red black'.split(' '),
  state(i,k) {
    return (i ? this.names[i]+'_' : '')+'candle[candles='+k+',lit=false]';
  }
});
