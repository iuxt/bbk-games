/* 朗文4988拟真机身图坐标。图片为正交俯拍的 1254×1254 PNG，
   展示时裁掉机身外的留白；rect 为键帽中心 x/y 与热区宽/高，单位均为原图像素。
   4988 的数字键兼作词典功能键，目录/双解/现汉/Shift 则是键盘下方的
   四枚独立按键，因此不能沿用旧 4980 机身图的 60 键坐标。 */
(function(global) {
  'use strict';
  const photo = {
    src: 'assets/4988_background.png',
    width: 1254, height: 1254,
    crop: { x: 105, y: 31, width: 1044, height: 1172 },
    lcd: { x: 254, y: 129, width: 746, height: 348 },
    screen: { x: 357, y: 142, width: 543.25, height: 328 },
  };
  const keys = [
    [0, '开关', 207, 732, 54, 54],
    [8, '1 释义', 296, 734, 74, 36],
    [9, '2 例句', 380, 734, 74, 36],
    [10, '3 例证', 464, 734, 74, 36],
    [11, '4 习语', 547, 734, 74, 36],
    [12, '5 同反', 630, 734, 74, 36],
    [13, '6 用法', 713, 734, 74, 36],
    [14, '7 语速', 796, 734, 74, 36],
    [15, '8 反查', 879, 734, 74, 36],
    [48, '9 复读', 963, 734, 74, 36],
    [49, '0 发音', 1045, 734, 74, 36],
    [16, 'Q', 208, 792, 78, 52],
    [17, 'W，计算器乘号', 300, 792, 78, 52],
    [18, 'E', 392, 792, 78, 52],
    [19, 'R', 484, 792, 78, 52],
    [20, 'T', 576, 792, 78, 52],
    [21, 'Y，计算器加号', 669, 792, 78, 52],
    [22, 'U，计算器减号', 761, 792, 78, 52],
    [23, 'I', 855, 792, 78, 52],
    [50, 'O，计算器除号', 950, 792, 78, 52],
    [51, 'P，计算器等号', 1043, 792, 78, 52],
    [24, 'A', 253, 855, 78, 52],
    [25, 'S', 346, 855, 78, 52],
    [26, 'D', 438, 855, 78, 52],
    [27, 'F', 530, 855, 78, 52],
    [28, 'G', 623, 855, 78, 52],
    [29, 'H', 716, 855, 78, 52],
    [30, 'J', 810, 855, 78, 52],
    [31, 'K', 905, 855, 78, 52],
    [52, 'L', 1000, 855, 78, 52],
    [33, 'Z', 205, 917, 80, 54],
    [34, 'X', 298, 917, 80, 54],
    [35, 'C', 390, 917, 80, 54],
    [36, 'V', 483, 917, 80, 54],
    [37, 'B', 576, 917, 80, 54],
    [38, 'N', 670, 917, 80, 54],
    [39, 'M', 765, 917, 80, 54],
    [54, '空格', 860, 917, 80, 54],
    [32, '输入法', 955, 917, 80, 54],
    [40, '中英符', 1050, 917, 80, 54],
    [1, '目录', 442, 984, 108, 32],
    [2, '双解', 563, 984, 108, 32],
    [3, '现汉', 684, 984, 108, 32],
    [45, 'Shift', 805, 984, 108, 32],
    [46, 'Exit 跳出', 520, 1053, 66, 66],
    [47, 'Enter 输入', 656, 1075, 108, 108],
    [53, '上，Shift 加上为修改', 876, 1046, 60, 48],
    [55, '左，Shift 加左为删除', 815, 1086, 58, 52],
    [57, '右，Shift 加右为插入', 938, 1086, 58, 52],
    [56, '下，Shift 加下为查找', 876, 1126, 60, 48],
    [58, '上页', 1042, 1051, 58, 68],
    [59, '下页', 1042, 1121, 58, 68],
  ].map(function(row) {
    return { code: row[0], label: row[1], rect: row.slice(2) };
  });

  function position(rect) {
    return {
      left: rect[0] - rect[2] / 2,
      top: rect[1] - rect[3] / 2,
      width: rect[2], height: rect[3],
    };
  }

  function mount(host) {
    const doc = host.ownerDocument;
    const { x, y, width: cropWidth, height: cropHeight } = photo.crop;
    host.style.aspectRatio = `${cropWidth} / ${cropHeight}`;
    const layer = doc.createElement('div');
    layer.className = 'device-photo-layer';
    const img = doc.createElement('img');
    img.className = 'device-photo';
    img.alt = '';
    img.draggable = false;
    img.decoding = 'async';
    layer.appendChild(img);
    const controls = doc.createElement('div');
    controls.className = 'device-hotspots';
    controls.setAttribute('role', 'group');
    controls.setAttribute('aria-label', '朗文4988原机键盘');
    function addButton(label, rect, code, action) {
      const button = doc.createElement('button');
      button.type = 'button';
      button.className = 'device-key';
      button.setAttribute('aria-label', label);
      if (code !== null) button.dataset.key = String(code);
      if (action) button.dataset.deviceAction = action;
      const bounds = position(rect);
      Object.keys(bounds).forEach(function(name) { button.style[name] = bounds[name] + 'px'; });
      controls.appendChild(button);
    }
    keys.forEach(function(key) {
      addButton(key.label, key.rect, key.code, key.code === 0 ? 'power' : '');
    });
    addButton('RESET 重启', [971, 992, 28, 28], null, 'reset');
    layer.appendChild(controls);
    host.appendChild(layer);
    function resize() {
      const width = host.getBoundingClientRect().width;
      if (width > 0) layer.style.transform = `scale(${width / cropWidth}) translate(${-x}px, ${-y}px)`;
    }
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    return {
      layer: layer,
      show: function() {
        if (!img.getAttribute('src')) img.src = photo.src;
        resize();
      },
    };
  }
  global.BBK4988Skin = { photo: photo, keys: keys, position: position, mount: mount };
}(typeof window !== 'undefined' ? window : globalThis));
