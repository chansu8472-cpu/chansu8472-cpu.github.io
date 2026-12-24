/* GitHub Pages는 브라우저가 페이지를 10분 동안 저장해 두게 합니다.
   페이지를 열 때 새 버전이 있는지 확인해서, 있으면 바로 새 버전을 보여 줍니다. */
(function () {
  var MARK = 'gmrtor-publishing';
  var build = function (text) { return Number((text.match(/<meta name="build" content="(\d+)"/) || [])[1]) || 0; };
  var own = Number(document.querySelector('meta[name="build"]').content) || 0;
  var live = document.documentElement.hasAttribute('data-live');
  var opened = Date.now(), touched = false, waiting = false;
  ['input', 'keydown'].forEach(function (type) { addEventListener(type, function () { touched = true; }, true); });

  // 글 관리에서 방금 올린 글이 있으면 {at: 저장한 시각(초)} 입니다.
  function publishing() {
    try {
      var mark = JSON.parse(localStorage.getItem(MARK));
      return mark && mark.at > own && Date.now() / 1000 - mark.at < 300 ? mark : null;
    } catch (_) { return null; }
  }

  async function check() {
    var response = await fetch(location.href.split('#')[0], {cache: 'no-cache'});
    var latest = response.ok ? build(await response.text()) : 0;
    if (latest <= own) return false;
    // 같은 버전으로 두 번 새로고침하지 않습니다.
    if (sessionStorage.getItem('gmrtor-fresh:' + location.pathname) === String(latest)) return true;
    sessionStorage.setItem('gmrtor-fresh:' + location.pathname, String(latest));
    location.reload();
    return true;
  }

  function note() {
    var box = document.createElement('div');
    box.setAttribute('role', 'status');
    box.textContent = '방금 바꾼 내용을 반영하고 있습니다. 끝나면 자동으로 바뀝니다.';
    box.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:50;width:max-content;max-width:calc(100vw - 32px);padding:10px 14px;border:1px solid #4b3b7a;border-radius:10px;background:#121626;color:#f4f4fb;font-size:.9rem';
    document.body.append(box);
    return box;
  }

  async function wait() {
    if (waiting || !live || !publishing()) return;
    waiting = true;
    var box = note();
    while (publishing()) {
      await new Promise(function (resolve) { setTimeout(resolve, 4000); });
      if (await check().catch(function () { return false; })) break;
    }
    box.remove();
    waiting = false;
  }

  if (live) {
    wait();
    // 다른 탭에서 글을 올리고 이 탭으로 돌아왔을 때
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState !== 'visible') return;
      if (!touched) check().catch(function () {});
      wait();
    });
  }
  fetch(location.href.split('#')[0], {cache: 'no-cache'}).then(function (response) { return response.ok ? response.text() : ''; }).then(function (text) {
    // 이미 쓰기 시작했거나 늦게 확인된 경우에는 화면을 바꾸지 않습니다.
    if (build(text) > own && !touched && Date.now() - opened < 4000) return check();
  }).catch(function () {});
})();
