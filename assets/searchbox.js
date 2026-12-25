/* 검색창의 지우기 버튼, / 키로 바로 입력하기, 홈에서 입력하는 동안 아래에 보여 주는 글 제목입니다. */
addEventListener("keydown", (event) => {
  // 한글 입력 상태에서는 key 가 "/" 로 오지 않을 수 있어 자판 위치도 봅니다.
  const slash = event.key === "/" || (event.code === "Slash" && !event.shiftKey);
  if (!slash || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
  if (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable]")) return;
  const input = document.querySelector(".searchbox input");
  if (!input || !input.offsetParent) return;
  event.preventDefault();
  input.focus();
  input.select();
});
document.querySelectorAll(".searchbox").forEach((form) => {
  const input = form.querySelector("input"), clear = form.querySelector(".searchbox-clear");
  const toggle = () => { clear.hidden = !input.value; };
  input.addEventListener("input", toggle);
  clear.addEventListener("click", () => {
    input.value = "";
    input.dispatchEvent(new Event("input", {bubbles:true}));
    input.focus();
  });
  addEventListener("pageshow", toggle);
  toggle();
  if (!form.hasAttribute("data-suggest")) return;

  const list = document.createElement("div");
  list.className = "suggestions";
  list.hidden = true;
  form.append(list);
  let loading;
  const load = () => loading || (loading = fetch("/search.json", {cache:"no-cache"}).then((response) => {
    if (!response.ok) throw new Error();
    return response.json();
  }).then((posts) => {
    // 본문의 &lt; 같은 표기를 원래 글자로 돌려놓습니다.
    for (const post of posts) post.text = new DOMParser().parseFromString(post.text, "text/html").body.textContent;
    return posts;
  }).catch(() => { loading = null; return []; }));
  const close = () => { list.hidden = true; };

  async function suggest() {
    const query = input.value.trim();
    if (!query) { close(); return; }
    const posts = await load();
    if (query !== input.value.trim() || !form.contains(document.activeElement)) return;
    const words = query.toLowerCase().split(/\s+/);
    const found = posts.filter((post) => {
      const text = [post.title, post.description, post.category, ...post.tags.map((tag) => "#" + tag), post.difficulty, post.source, post.tools, post.text].join("\n").toLowerCase();
      return words.every((word) => text.includes(word));
    });
    const inTitle = (post) => words.every((word) => String(post.title).toLowerCase().includes(word));
    found.sort((a, b) => inTitle(b) - inTitle(a));
    list.replaceChildren(...found.slice(0, 5).map((post) => {
      const link = document.createElement("a"), where = document.createElement("span");
      link.href = post.url;
      where.textContent = post.category;
      link.append(String(post.title), where);
      return link;
    }));
    const all = document.createElement("a");
    all.className = "suggestions-all";
    all.href = "/search.html?q=" + encodeURIComponent(query);
    all.textContent = found.length ? "검색 결과 " + found.length + "개 모두 보기" : "찾는 글이 없습니다";
    list.append(all);
    list.hidden = false;
  }
  input.addEventListener("focus", () => { load(); suggest(); });
  input.addEventListener("input", suggest);
  form.addEventListener("focusout", (event) => { if (!form.contains(event.relatedTarget)) close(); });
  // 링크를 누르는 동안 검색창의 포커스가 풀려 목록이 먼저 닫히지 않게 합니다.
  list.addEventListener("mousedown", (event) => event.preventDefault());
  form.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    if (event.key === "Escape" && !list.hidden) { event.preventDefault(); input.focus(); close(); }
    if ((event.key !== "ArrowDown" && event.key !== "ArrowUp") || list.hidden) return;
    event.preventDefault();
    const stops = [input, ...list.querySelectorAll("a")], step = event.key === "ArrowDown" ? 1 : -1;
    stops[(stops.indexOf(document.activeElement) + step + stops.length) % stops.length].focus();
  });
  form.addEventListener("submit", (event) => { if (!input.value.trim()) event.preventDefault(); });
});
