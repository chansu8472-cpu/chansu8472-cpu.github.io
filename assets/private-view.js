/* 나만 보기 글 페이지: 글 관리에서 로그인한 탭이면 본문을 열어 보여 줍니다. */
(async function () {
  const lock = document.getElementById("lock"), message = document.getElementById("lock-message"), content = document.querySelector(".content");
  const stored = (key) => { try { return sessionStorage.getItem(key) || ""; } catch (_) { return ""; } };
  const token = () => stored("gmrtor-token");
  document.getElementById("lock-login").href = "/admin.html?next=" + encodeURIComponent(location.pathname);
  // 로그아웃한 뒤 뒤로 가기로 돌아왔을 때 열린 글이 남지 않게 합니다.
  addEventListener("pageshow", (event) => { if (event.persisted && !token()) location.reload(); });
  if (!token()) return;
  message.textContent = "글을 열고 있습니다.";
  try {
    if (!await privatePosts.unlock(token(), stored("gmrtor-secret") || token())) {
      message.textContent = "지금 로그인한 토큰으로는 이 글을 열 수 없습니다. 글을 쓰던 브라우저에서 새 토큰으로 한 번 로그인하면 열립니다.";
      return;
    }
    const body = await privatePosts.openText(JSON.parse(document.getElementById("sealed").textContent));
    const resolve = (src) => /^\/assets\/posts\/.+\.sealed$/.test(src) ? privatePosts.imageUrl(src, src).catch(() => "") : src;
    content.innerHTML = await renderPostBody(bodyForEditor(body), resolve);
    lock.hidden = true;
    content.hidden = false;
    enhancePost(document);
  } catch (error) {
    message.textContent = error.status === 401 ? "로그인이 만료되었습니다. 다시 로그인해 주세요." : "글을 열지 못했습니다. 잠시 후 새로고침해 주세요.";
  }
})();
