/* 검색창의 지우기 버튼, / 키로 바로 입력하기, 홈에서 입력하는 동안 아래에 보여 주는 글 제목입니다. */
// 홈, 카테고리, 검색 결과에서 함께 쓰는 검색입니다. 찾을 곳: "" 전체, "title" 글 제목, "body" 내용(소개와 본문).
const blogSearch = (() => {
  let loading;
  const plain = (html) => new DOMParser().parseFromString(html, "text/html").body.textContent;
  async function fetchPosts() {
    const response = await fetch("/search.json", {cache:"no-cache"});
    if (!response.ok) throw new Error("search.json");
    const posts = await response.json();
    for (const post of posts) {
      post.text = plain(post.text);
      post.tags = post.tags.map(String);
      for (const field of ["title", "description", "difficulty", "source", "tools"]) post[field] = String(post[field]);
      const title = post.title.toLowerCase(), body = (post.description + "\n" + post.text).toLowerCase();
      const rest = [...post.tags.map((tag) => "#" + tag), post.difficulty, post.source, post.tools].join("\n").toLowerCase();
      post.index = {title, body, "":[title, rest, body].join("\n")};
    }
    return posts;
  }
  return {
    load:() => loading || (loading = fetchPosts().catch((error) => { loading = null; throw error; })),
    words:(query) => query.toLowerCase().split(/\s+/).filter(Boolean),
    matches:(post, words, scope) => words.every((word) => post.index[scope].includes(word)),
    scope:(form) => form.querySelector('input[name="in"]:checked').value
  };
})();

addEventListener("keydown", (event) => {
  // 한글 입력 상태에서는 key 가 "/" 로 오지 않을 수 있어 자판 위치도 봅니다.
  const slash = event.key === "/" || (event.code === "Slash" && !event.shiftKey);
  if (!slash || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
  if (event.target instanceof Element && event.target.closest("input:not([type=radio]), textarea, select, [contenteditable]")) return;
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
  const close = () => { list.hidden = true; };

  async function suggest() {
    const query = input.value.trim();
    if (!query) { close(); return; }
    const scope = blogSearch.scope(form), posts = await blogSearch.load().catch(() => []);
    if (query !== input.value.trim() || scope !== blogSearch.scope(form) || !form.contains(document.activeElement)) return;
    const words = blogSearch.words(query);
    const found = posts.filter((post) => blogSearch.matches(post, words, scope));
    const inTitle = (post) => blogSearch.matches(post, words, "title");
    found.sort((a, b) => inTitle(b) - inTitle(a));
    list.replaceChildren(...found.slice(0, 5).map((post) => {
      const link = document.createElement("a"), where = document.createElement("span");
      link.href = post.url;
      where.textContent = post.category;
      link.append(post.title, where);
      return link;
    }));
    const all = document.createElement("a");
    all.className = "suggestions-all";
    all.href = "/search.html?q=" + encodeURIComponent(query) + (scope ? "&in=" + scope : "");
    all.textContent = found.length ? "검색 결과 " + found.length + "개 모두 보기" : "찾는 글이 없습니다";
    list.append(all);
    list.hidden = false;
  }
  input.addEventListener("focus", () => { blogSearch.load().catch(() => {}); suggest(); });
  form.addEventListener("input", suggest);
  form.addEventListener("focusout", (event) => { if (!form.contains(event.relatedTarget)) close(); });
  // 링크를 누르는 동안 검색창의 포커스가 풀려 목록이 먼저 닫히지 않게 합니다.
  list.addEventListener("mousedown", (event) => event.preventDefault());
  form.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    if (event.key === "Escape" && !list.hidden) { event.preventDefault(); input.focus(); close(); }
    if ((event.key !== "ArrowDown" && event.key !== "ArrowUp") || list.hidden) return;
    if (event.target.type === "radio") return;
    event.preventDefault();
    const stops = [input, ...list.querySelectorAll("a")], step = event.key === "ArrowDown" ? 1 : -1;
    stops[(stops.indexOf(document.activeElement) + step + stops.length) % stops.length].focus();
  });
  form.addEventListener("submit", (event) => { if (!input.value.trim()) event.preventDefault(); });
});
