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
}
