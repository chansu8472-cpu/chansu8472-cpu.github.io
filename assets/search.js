/* 글 검색: search.json 에 모아 둔 모든 글에서 찾습니다. 주소의 ?q= 는 검색어, ?in= 은 찾을 곳, ?tag= 는 고른 태그입니다. */
(async function () {
  const byId = (id) => document.getElementById(id);
  const input = byId("query"), results = byId("results"), count = byId("results-count"), tagList = byId("tag-list");
  const params = new URLSearchParams(location.search);
  let tag = params.get("tag") || "";
  input.value = params.get("q") || "";
  input.form.addEventListener("submit", (event) => { event.preventDefault(); input.blur(); });
  if (!input.value && !tag && matchMedia("(hover: hover)").matches) input.focus();

  const chosen = input.form.querySelector('input[name="in"][value="' + (["title", "body"].includes(params.get("in")) ? params.get("in") : "") + '"]');
  chosen.checked = true;

  const fold = (text) => text.toLowerCase();
  const element = (name, className, text) => {
    const node = document.createElement(name);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  };

  // 검색어와 맞는 부분을 표시합니다.
  function highlight(node, text, words) {
    const folded = fold(text);
    let at = 0;
    while (at < text.length) {
      let next = -1, length = 0;
      for (const word of words) {
        const found = folded.indexOf(word, at);
        if (found >= 0 && (next < 0 || found < next || (found === next && word.length > length))) { next = found; length = word.length; }
      }
      if (next < 0) break;
      node.append(text.slice(at, next), element("mark", "", text.slice(next, next + length)));
      at = next + length;
    }
    node.append(text.slice(at));
    return node;
  }

  // 본문에서 검색어가 처음 나오는 곳의 앞뒤를 보여 줍니다.
  function snippet(post, words) {
    const intro = post.description || (post.private ? "로그인하면 볼 수 있는 글입니다." : "") || post.text.slice(0, 150) + (post.text.length > 150 ? " …" : "");
    const missing = words.find((word) => !fold(intro).includes(word) && fold(post.text).includes(word));
    if (!missing) return intro;
    const at = fold(post.text).indexOf(missing), from = Math.max(0, at - 50), to = at + missing.length + 100;
    return (from ? "… " : "") + post.text.slice(from, to) + (to < post.text.length ? " …" : "");
  }

  function card(post, query, scope) {
    const titleWords = scope === "body" ? [] : query, words = scope === "title" ? [] : query, tagWords = scope ? [] : query;
    const link = element("a", "post");
    link.href = post.url;
    link.append(element("span", "date", post.date), highlight(element("h3"), post.title, titleWords), highlight(element("p"), snippet(post, words), words),
      element("span", "where", [post.category, post.difficulty, post.source].filter(Boolean).join(" · ")));
    if (post.private) link.querySelector("h3").append(" ", element("span", "locked", "나만 보기"));
    if (post.tags.length) {
      const tags = element("span", "tags");
      post.tags.forEach((name) => tags.append(highlight(element("span", "tag"), "#" + name, tagWords)));
      link.append(tags);
    }
    return link;
  }

  let posts;
  try {
    posts = [...await blogSearch.load()];
  } catch (_) {
    count.textContent = "글을 불러오지 못했습니다. 잠시 후 새로고침해 주세요.";
    return;
  }
  const newest = (post) => post.continued || post.date;
  posts.sort((a, b) => newest(b).localeCompare(newest(a)));

  const totals = new Map();
  posts.forEach((post) => post.tags.forEach((name) => {
    const seen = totals.get(fold(name)) || {name, count:0};
    seen.count += 1;
    totals.set(fold(name), seen);
  }));

  function renderTags() {
    tagList.hidden = !totals.size && !tag;
    tagList.replaceChildren(...[...totals.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "ko")).map((item) => {
      const button = element("button", "", "#" + item.name + " " + item.count);
      const active = fold(item.name) === fold(tag);
      button.type = "button";
      button.setAttribute("aria-pressed", String(active));
      button.addEventListener("click", () => { tag = active ? "" : item.name; render(); });
      return button;
    }));
  }

  function render() {
    const query = input.value.trim(), words = blogSearch.words(query), scope = blogSearch.scope(input.form);
    const found = posts.filter((post) => (!tag || post.tags.some((name) => fold(name) === fold(tag))) && blogSearch.matches(post, words, scope));
    renderTags();
    results.replaceChildren(...found.map((post) => card(post, words, scope)));
    if (!found.length) results.append(element("p", "empty", "찾는 글이 없습니다. 다른 검색어로 찾아보세요."));
    count.textContent = (tag ? "#" + tag + " · " : "") + (words.length || tag ? "검색 결과 " + found.length + "개" : "총 " + posts.length + "개의 글");
    const next = new URLSearchParams();
    if (query) next.set("q", query);
    if (scope) next.set("in", scope);
    if (tag) next.set("tag", tag);
    history.replaceState(null, "", location.pathname + (next.size ? "?" + next : ""));
  }
  input.form.addEventListener("input", render);
  render();
})();
