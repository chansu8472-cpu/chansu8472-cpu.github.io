/* 글 페이지에 목차와 코드 복사 버튼을 붙입니다. 글 관리의 미리보기도 함께 씁니다. */
function enhancePost(document) {
  var content = document.querySelector('.content');

  // 소제목이 3개 이상이면 목차를 보여 줍니다.
  var heads = Array.from(content.querySelectorAll('h2, h3'));
  if (heads.length >= 3) {
    var toc = document.getElementById('toc'), list = toc.querySelector('ol');
    heads.forEach(function (h, i) {
      if (!h.id) h.id = 'section-' + (i + 1);
      var li = document.createElement('li'), a = document.createElement('a');
      if (h.tagName === 'H3') li.className = 'sub';
      a.href = '#' + encodeURIComponent(h.id);
      a.textContent = h.textContent;
      li.appendChild(a);
      list.appendChild(li);
    });
    toc.hidden = false;
    toc.parentNode.classList.add('has-toc');
    // 넓은 화면에서는 옆에 고정되므로 펼쳐 둡니다.
    toc.open = document.defaultView.matchMedia('(min-width: 1000px)').matches;
  }

  // 코드 블록에 언어 이름과 복사 버튼을 붙입니다.
  content.querySelectorAll('pre').forEach(function (pre) {
    if (!pre.querySelector('code')) return;
    var holder = pre.closest('[class*="language-"]') || pre.querySelector('[class*="language-"]');
    var lang = holder && (holder.className.match(/language-([\w+#-]+)/) || [])[1];
    var box = document.createElement('div'), label = document.createElement('span'), button = document.createElement('button');
    box.className = 'code';
    label.className = 'code-lang';
    label.textContent = lang && lang !== 'plaintext' ? lang : 'code';
    button.className = 'copy';
    button.type = 'button';
    button.textContent = '복사';
    button.addEventListener('click', function () {
      navigator.clipboard.writeText(pre.textContent.replace(/\n$/, '')).then(function () { return '복사됨'; }, function () { return '복사 실패'; }).then(function (text) {
        button.textContent = text;
        setTimeout(function () { button.textContent = '복사'; }, 1500);
      });
    });
    pre.replaceWith(box);
    box.append(label, button, pre);
  });

  // 사진이 든 부분을 복사하면 사진도 클립보드에 함께 담습니다.
  document.addEventListener('copy', function (event) {
    var selection = document.getSelection();
    if (!selection.rangeCount || selection.isCollapsed) return;
    var images = Array.from(document.querySelectorAll('.content img')).filter(function (image) { return selection.containsNode(image, true); });
    if (!images.length) return;
    var holder = document.createElement('div');
    holder.append(selection.getRangeAt(0).cloneContents());
    holder.querySelectorAll('img').forEach(function (image) { image.setAttribute('src', image.src); image.removeAttribute('style'); });
    var marks = images.map(function (image, index) {
      var mark = document.createElement('span');
      mark.textContent = '[사진 ' + (index + 1) + ']';
      image.after(mark);
      return mark;
    });
    var text = selection.toString();
    marks.forEach(function (mark) { mark.remove(); });
    event.preventDefault();
    event.clipboardData.setData('text/plain', text);
    event.clipboardData.setData('text/html', holder.innerHTML);
    copyWithPhotos(document, {text: text, html: holder.innerHTML, photos: images.map(function (image) { return function () { return image.currentSrc || image.src; }; })});
  });
}

/* 클립보드에는 사진을 한 장만 담을 수 있어서, 여러 장이면 번호를 붙여 한 장으로 모읍니다. */
async function photoSheet(photos) {
  const bitmaps = await Promise.all(photos.map(async (source) => {
    try { return await createImageBitmap(await (await fetch(await source())).blob()); } catch (_) { return null; }
  }));
  if (!bitmaps.some(Boolean)) throw new Error('사진을 읽지 못했습니다.');
  const canvas = document.createElement('canvas'), context = canvas.getContext('2d');
  if (photos.length === 1) {
    canvas.width = bitmaps[0].width;
    canvas.height = bitmaps[0].height;
    context.drawImage(bitmaps[0], 0, 0);
  } else {
    const gap = 24, label = 44, cell = Math.min(1200, Math.max(...bitmaps.map((bitmap) => bitmap ? bitmap.width : 0)));
    const sizes = bitmaps.map((bitmap) => {
      const ratio = bitmap ? Math.min(1, cell / bitmap.width) : 0;
      return bitmap ? [bitmap.width * ratio, bitmap.height * ratio] : [cell, 0];
    });
    const layout = (columns) => {
      const spots = [];
      let y = gap;
      for (let i = 0; i < sizes.length; i += columns) {
        const row = sizes.slice(i, i + columns);
        row.forEach((_, n) => spots.push([gap + n * (cell + gap), y]));
        y += label + Math.max(...row.map((size) => size[1])) + gap;
      }
      return {spots, width:gap + columns * (cell + gap), height:y};
    };
    let best = layout(1);
    for (let columns = 2; columns <= sizes.length; columns++) {
      const next = layout(columns);
      if (Math.max(next.width, next.height) < Math.max(best.width, best.height)) best = next;
    }
    const scale = Math.min(1, 6000 / Math.max(best.width, best.height));
    canvas.width = Math.round(best.width * scale);
    canvas.height = Math.round(best.height * scale);
    context.scale(scale, scale);
    context.fillStyle = '#fff';
    context.fillRect(0, 0, best.width, best.height);
    context.fillStyle = '#111';
    context.font = 'bold 28px sans-serif';
    best.spots.forEach(([x, y], i) => {
      context.fillText('사진 ' + (i + 1) + (bitmaps[i] ? '' : ' (불러오지 못함)'), x, y + 30);
      if (bitmaps[i]) context.drawImage(bitmaps[i], x, y + label, sizes[i][0], sizes[i][1]);
    });
  }
  return new Promise((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('사진을 만들지 못했습니다.')), 'image/png'));
}

function copyWithPhotos(doc, data) {
  const view = doc.defaultView, count = data.photos.length;
  const what = count > 1 ? '사진 ' + count + '장' : '사진';
  let sheet = null;
  const write = async (withText, withPhotos) => {
    const parts = {};
    if (withText) {
      parts['text/plain'] = new Blob([data.text], {type: 'text/plain'});
      if (data.html) parts['text/html'] = new Blob([data.html], {type: 'text/html'});
    }
    if (withPhotos) parts['image/png'] = sheet = sheet || photoSheet(data.photos);
    const name = withText && withPhotos ? '글과 ' + what : withText ? '글' : what;
    if (withPhotos) show('사진을 담고 있습니다. 잠시만 기다려 주세요.', true);
    try {
      await view.navigator.clipboard.write([new view.ClipboardItem(parts)]);
      show(name + '을 복사했습니다.');
    } catch (_) {
      sheet = null;
      show(data.text ? '사진은 복사하지 못하고 글만 복사했습니다.' : '사진을 복사하지 못했습니다.');
    }
  };
  const show = (message, working) => {
    const old = doc.getElementById('copy-note');
    if (old) { clearTimeout(old.timer); old.remove(); }
    const note = doc.createElement('div');
    note.id = 'copy-note';
    note.setAttribute('role', 'status');
    note.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:50;display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:8px;width:max-content;max-width:calc(100vw - 32px);padding:10px 14px;border:1px solid #4b3b7a;border-radius:10px;background:#121626;color:#f4f4fb;font-size:.9rem';
    note.append(message);
    if (data.text && !working) for (const [label, text, photos] of [['글만 복사', true, false], ['사진만 복사', false, true]]) {
      const button = doc.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.style.cssText = 'margin:0;padding:6px 10px;border:1px solid #4b3b7a;border-radius:7px;background:#1d1a35;color:#e4dcff;font:inherit;cursor:pointer';
      button.addEventListener('click', () => write(text, photos));
      note.append(button);
    }
    note.timer = setTimeout(() => note.remove(), data.text || working ? 20000 : 4000);
    doc.body.append(note);
  };
  return write(Boolean(data.text), true);
}
