/* 글 관리 페이지의 본문 편집기입니다.
   본문은 Markdown 그대로 보관하고, 한 줄을 차지하는 사진만 실제 사진으로 보여 줍니다.
   올리기 전 사진은 "draft-image:<id>" 주소로 적고 이 브라우저(IndexedDB)에만 보관합니다. */
"use strict";

const DRAFT_IMAGE = /draft-image:([a-z0-9]+)/g;
const OLD_SIZES = ["33", "50", "75"]; // 예전의 작게·보통·크게. 같은 표기(.w-50)로 계속 읽고 씁니다.
const MIN_PHOTO_WIDTH = 10;

/* ---------- Markdown ---------- */

// 코드 블록(```)의 [시작, 끝] 위치
function fenceRanges(text) {
  const ranges = [];
  let open = null, offset = 0;
  for (const line of text.split("\n")) {
    const mark = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (mark && !open) open = {start:offset, char:mark[1][0], size:mark[1].length};
    else if (mark && open && mark[1][0] === open.char && mark[1].length >= open.size && !mark[2].trim()) {
      ranges.push([open.start, offset + line.length]);
      open = null;
    }
    offset += line.length + 1;
  }
  if (open) ranges.push([open.start, text.length]);
  return ranges;
}

/* 블로그를 만드는 kramdown은 | 가 든 줄을 모두 표로 바꾸고, 앞에 빈 줄이 없는 표는 표로 보지 않습니다.
   올릴 때 구분선(|---|)이 있는 것만 표로 나오게 맞추고, 고칠 때는 원래 쓴 모습으로 되돌립니다. */
function mapPlainLines(body, change) {
  const fences = fenceRanges(body), lines = body.split("\n"), result = [];
  const divider = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
  let offset = 0, table = false;
  lines.forEach((line, index) => {
    const inFence = fences.some(([from, to]) => offset >= from && offset < to);
    offset += line.length + 1;
    const next = lines[index + 1] || "";
    if (inFence || !line.trim()) table = false;
    const starts = !inFence && !table && line.includes("|") && next.includes("|") && divider.test(next);
    if (starts) table = true;
    if (table && !line.includes("|")) table = false;
    result.push(...change(line, {plain:!inFence && !table && !/^\s*</.test(line), starts, before:result[result.length - 1] || ""}));
  });
  return result.join("\n");
}
// `코드` 안은 그대로 두고 바깥 글자만 바꿉니다.
const outsideCode = (line, change) => line.split(/((`+)(?!`)[^\n]*?[^`]\2(?!`))/).filter((_, index) => index % 3 !== 2).map((piece, index) => index % 2 ? piece : change(piece)).join("");
const bodyForSite = (body) => mapPlainLines(body, (line, {plain, starts, before}) => [
  ...(starts && before.trim() ? [""] : []),
  plain ? outsideCode(line, (text) => text.replace(/\\[\s\S]|\|/g, (found) => found === "|" ? "\\|" : found)) : line
]);
const bodyForEditor = (body) => mapPlainLines(body, (line, {plain}) => [plain ? outsideCode(line, (text) => text.replace(/\\([\s\S])/g, (found, char) => char === "|" ? "|" : found)) : line]);

function parsePhotoLine(line) {
  const match = line.match(/^!\[((?:\\.|[^\]\\])*)\]\((draft-image:[a-z0-9]+|\/[^\s()]+|https?:\/\/[^\s()]+)\)(?:\{:\s*(standalone)?\s*(?:\.w-(33|50|75)|style="--w:(\d{1,3})")?\s*\})?\s*$/);
  if (!match) return null;
  return {caption:match[1].replace(/\\([\\[\]*_`])/g, "$1").replace(/&lt;/g, "<").replace(/&gt;/g, ">"), src:match[2], size:match[4] || match[5] || "", shown:Boolean(match[3]) || !match[1]};
}

// 사진 너비는 본문 폭에 대한 퍼센트입니다. 비어 있으면 원본 크기입니다.
function photoSizeMark(size) {
  return !size ? "" : OLD_SIZES.includes(size) ? ".w-" + size : 'style="--w:' + size + '"';
}

function photoLine(photo) {
  const caption = photo.caption.replace(/\s+/g, " ").trim();
  const options = [caption && photo.shown ? "standalone" : "", photoSizeMark(photo.size)].filter(Boolean).join(" ");
  return "![" + caption.replace(/[\\[\]*_`]/g, "\\$&").replace(/</g, "&lt;").replace(/>/g, "&gt;") + "](" + photo.src + ")" + (options ? "{: " + options + "}" : "");
}

// 본문을 글(문자열)과 사진(객체)으로 나눕니다.
function parseBody(source) {
  const text = source.replace(/\r\n?/g, "\n");
  const fences = fenceRanges(text), parts = [];
  let buffer = [], offset = 0;
  for (const line of text.split("\n")) {
    const start = offset;
    offset += line.length + 1;
    const photo = fences.some(([from, to]) => start >= from && start <= to) ? null : parsePhotoLine(line);
    if (photo) { parts.push(buffer.join("\n"), photo); buffer = []; } else buffer.push(line);
  }
  parts.push(buffer.join("\n"));
  return parts;
}

const trimLines = (text) => text.replace(/^(?:[ \t]*\n)+/, "").replace(/\s+$/, "");

function joinBody(parts) {
  if (parts.length === 1) return parts[0];
  return parts.map((part) => typeof part === "string" ? trimLines(part) : photoLine(part)).filter(Boolean).join("\n\n");
}

const normalizeBody = (source) => joinBody(parseBody(source));
const draftImageIds = (source) => [...new Set(Array.from(source.matchAll(DRAFT_IMAGE), (match) => match[1]))];

/* ---------- 올리기 전 사진 보관 ---------- */

const draftImages = (() => {
  const memory = new Map(), urls = new Map();
  let opening = null;

  function database() {
    opening = opening || new Promise((resolve, reject) => {
      const request = indexedDB.open("gmrtor-draft-images", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("images", {keyPath:"id"});
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return opening;
  }

  async function run(mode, action) {
    const db = await database();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction("images", mode);
      const request = action(transaction.objectStore("images"));
      transaction.oncomplete = () => resolve(request && request.result);
      transaction.onerror = transaction.onabort = () => reject(transaction.error);
    });
  }

  return {
    // kept 가 false 이면 창을 닫을 때 사라집니다.
    async put(image, knownId) {
      const id = knownId || Array.from(crypto.getRandomValues(new Uint8Array(6)), (byte) => byte.toString(16).padStart(2, "0")).join("");
      const record = {id, blob:image.blob, extension:image.extension, savedAt:Date.now()};
      memory.set(id, record);
      try { await run("readwrite", (store) => store.put(record)); return {id, kept:true}; } catch (_) { return {id, kept:false}; }
    },
    async get(id) {
      if (memory.has(id)) return memory.get(id);
      try {
        const record = await run("readonly", (store) => store.get(id));
        if (record) memory.set(id, record);
        return record || null;
      } catch (_) { return null; }
    },
    async url(id) {
      if (!urls.has(id)) {
        const record = await this.get(id);
        if (!record) return "";
        if (!urls.has(id)) urls.set(id, URL.createObjectURL(record.blob));
      }
      return urls.get(id);
    },
    // 어느 임시저장에도 없는 사진을 지웁니다. 다른 창에서 막 넣은 사진은 하루 동안 남겨 둡니다.
    async clean(usedIds) {
      try {
        const records = await run("readonly", (store) => store.getAll());
        const old = records.filter((record) => !usedIds.has(record.id) && Date.now() - record.savedAt > 86400000);
        if (old.length) await run("readwrite", (store) => { old.forEach((record) => store.delete(record.id)); });
      } catch (_) {}
    }
  };
})();

// 사진을 다시 그려 크기를 줄입니다. 촬영 위치 같은 사진 속 정보도 함께 빠집니다.
async function prepareImage(file) {
  const name = file.name || "붙여 넣은 사진";
  if (!/^image\/(jpeg|png|webp|gif|avif|bmp)$/.test(file.type)) throw new Error("‘" + name + "’은(는) 넣을 수 없는 형식입니다. JPG, PNG, GIF, WebP 사진을 사용해 주세요.");
  if (file.type === "image/gif") {
    if (file.size > 10 * 1024 * 1024) throw new Error("‘" + name + "’이(가) 너무 큽니다. GIF는 10MB까지 넣을 수 있습니다.");
    return {blob:file.slice(0, file.size, file.type), extension:"gif"};
  }
  let bitmap;
  try { bitmap = await createImageBitmap(file); } catch (_) { throw new Error("‘" + name + "’을(를) 열 수 없습니다. 파일이 손상되지 않았는지 확인해 주세요."); }
  const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  context.imageSmoothingQuality = "high";
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const encode = (type, quality) => new Promise((resolve) => canvas.toBlob(resolve, type, quality));
  let blob = file.type === "image/jpeg" ? await encode("image/jpeg", 0.88) : await encode("image/png");
  if (blob && blob.type === "image/png" && blob.size > 1024 * 1024) {
    const smaller = await encode("image/webp", 0.92);
    if (smaller && smaller.size < blob.size) blob = smaller;
  }
  if (!blob) throw new Error("‘" + name + "’을(를) 처리하지 못했습니다.");
  return {blob, extension:{"image/jpeg":"jpg", "image/png":"png", "image/webp":"webp"}[blob.type]};
}

/* ---------- 편집 화면 ---------- */

function createBodyEditor(root, options) {
  const photos = new WeakMap();
  const marker = document.createElement("div");
  marker.className = "drop-marker";
  marker.hidden = true;
  const undoBar = document.createElement("p");
  undoBar.className = "undo-bar";
  undoBar.hidden = true;
  let active = null, dragged = null, selected = null, allFrom = null;
  let history = [], position = -1, lastTyped = 0;

  const isText = (node) => Boolean(node) && node.tagName === "TEXTAREA";
  const isPhoto = (node) => Boolean(node) && photos.has(node);
  const blocks = () => Array.from(root.children).filter((node) => isText(node) || isPhoto(node));
  const texts = () => blocks().filter(isText);

  // 칸 크기나 커서가 바뀌는 동안에도 보고 있던 화면 위치를 지킵니다.
  function keepView(action) {
    const left = window.scrollX, top = window.scrollY;
    const result = action();
    if (window.scrollX !== left || window.scrollY !== top) window.scrollTo({left, top, behavior:"instant"});
    return result;
  }

  // 사진이 화면 밖에 들어갔을 때만 보일 만큼 움직입니다.
  function reveal(figure) {
    const box = figure.getBoundingClientRect(), edge = 80;
    let move = 0;
    if (box.top > window.innerHeight - 2 * edge) move = Math.min(box.bottom - window.innerHeight + edge, box.top - edge);
    else if (box.bottom < edge) move = box.top - edge;
    if (move) window.scrollBy({top:move, behavior:"instant"});
  }

  function grow(area) {
    if (CSS.supports("field-sizing", "content")) return;
    keepView(() => {
      area.style.height = "auto";
      area.style.height = area.scrollHeight + "px";
    });
  }

  function select(figure) {
    if (selected === figure) return;
    if (selected) { selected.classList.remove("selected"); selected.draggable = false; }
    selected = figure;
    if (selected) { selected.classList.add("selected"); selected.draggable = true; }
  }
  // 사진 밖을 누르거나 다른 칸으로 옮겨 가면 선택을 풉니다. 확인 창은 예외입니다.
  for (const type of ["pointerdown", "focusin"]) document.addEventListener(type, (event) => {
    if (selected && event.target instanceof Element && !selected.contains(event.target) && !event.target.closest("dialog")) select(null);
  });

  function changed(typing) {
    undoBar.hidden = true;
    remember(typing);
    options.onChange();
  }

  /* 되돌리기: 사진을 넣고 빼는 일은 브라우저가 되돌리지 못하므로 본문 전체를 단계별로 기억합니다. */
  function snapshot() {
    const list = blocks(), focused = list.indexOf(document.activeElement), area = list[focused];
    return {
      parts:list.map((node) => isText(node) ? node.value : (({caption, src, size, shown}) => ({caption, src, size, shown}))(photos.get(node))),
      focus:isText(area) ? {index:focused, start:area.selectionStart, end:area.selectionEnd} : null
    };
  }

  function remember(typing) {
    const state = snapshot(), now = Date.now();
    if (position >= 0 && JSON.stringify(history[position].parts) === JSON.stringify(state.parts)) return;
    // 이어서 친 글자는 한 단계로 묶습니다.
    if (typing && now - lastTyped < 800 && position === history.length - 1 && position > 0) history[position] = state;
    else {
      history = history.slice(Math.max(0, position - 198), position + 1);
      history.push(state);
      position = history.length - 1;
    }
    lastTyped = typing ? now : 0;
  }

  function stepHistory(step) {
    const state = history[position + step];
    if (!state) return;
    position += step;
    lastTyped = 0;
    const current = snapshot().parts;
    const samePhotos = current.length === state.parts.length && current.every((part, i) => typeof part === "string" ? typeof state.parts[i] === "string" : JSON.stringify(part) === JSON.stringify(state.parts[i]));
    const changedAt = state.parts.findIndex((part, i) => JSON.stringify(part) !== JSON.stringify(current[i]));
    keepView(() => {
      clearAll();
      if (samePhotos) blocks().forEach((node, i) => { if (isText(node) && node.value !== state.parts[i]) { node.value = state.parts[i]; grow(node); } });
      else render(state.parts);
      const list = blocks(), target = state.focus ? list[state.focus.index] : null;
      if (isText(target)) {
        target.setSelectionRange(state.focus.start, state.focus.end);
        target.focus({preventScroll:true});
      } else texts()[0].focus({preventScroll:true});
    });
    const node = blocks()[changedAt];
    if (node && !samePhotos) (isPhoto(node) ? photos.get(node).ready : Promise.resolve()).then(() => { if (node.isConnected) reveal(node); });
    undoBar.hidden = true;
    options.onChange();
  }

  /* 전체 선택: 글 칸이 사진을 사이에 두고 나뉘어 있어, 모든 칸과 사진을 함께 고른 상태를 따로 둡니다.
     실제 커서는 한 칸(allFrom)에 남겨서 한글 입력도 그대로 받습니다. */
  function selectAll(area) {
    select(null);
    allFrom = area;
    area.focus({preventScroll:true});
    area.select();
    root.classList.add("all-selected");
  }

  function clearAll() {
    allFrom = null;
    root.classList.remove("all-selected");
  }

  // 커서가 있는 칸만 남기고 나머지를 지웁니다. 그 칸의 내용은 이어지는 입력이 바꿉니다.
  function keepOnly(area) {
    const count = blocks().filter(isPhoto).length;
    clearAll();
    keepView(() => {
      blocks().forEach((node) => { if (node !== area) node.remove(); });
      tidy();
    });
    lastTyped = 0;
    return count;
  }

  function offerUndo(count) {
    undoText.textContent = count ? "사진 " + count + "장도 함께 지웠습니다. " : "본문을 모두 지웠습니다. ";
    undoBar.hidden = false;
  }

  function deleteAll() {
    const area = allFrom, count = keepOnly(area);
    area.value = "";
    grow(area);
    area.focus();
    changed();
    offerUndo(count);
    return area;
  }

  root.addEventListener("keydown", async (event) => {
    if (event.isComposing) return;
    const key = event.key.toLowerCase(), command = (event.ctrlKey || event.metaKey) && !event.altKey;
    const inCaption = event.target.classList.contains("photo-caption");
    if (command && (key === "z" || key === "y")) {
      event.preventDefault();
      event.stopPropagation();
      stepHistory(key === "y" || event.shiftKey ? 1 : -1);
    } else if (command && key === "c" && isPhoto(event.target)) {
      const src = photos.get(event.target).src;
      event.preventDefault();
      copyWithPhotos(document, {photos:[() => options.resolve(src)]});
    } else if (command && key === "a" && !inCaption && blocks().some(isPhoto)) {
      event.preventDefault();
      event.stopPropagation();
      selectAll(isText(event.target) ? event.target : texts()[0]);
    } else if (allFrom && !command && !event.altKey) {
      if (key === "backspace" || key === "delete") {
        event.preventDefault();
        event.stopPropagation();
        if (await options.confirmRemoveAll(blocks().filter(isPhoto).length) && allFrom) deleteAll();
      } else if (["arrowleft", "arrowup", "home", "arrowright", "arrowdown", "end", "escape"].includes(key)) {
        event.preventDefault();
        event.stopPropagation();
        const area = allFrom, list = texts();
        clearAll();
        if (key === "escape") caret(area, area.selectionEnd, {preventScroll:true});
        else if (["arrowleft", "arrowup", "home"].includes(key)) caret(list[0], 0);
        else caret(list[list.length - 1], Infinity);
      }
    }
  }, true);
  root.addEventListener("beforeinput", (event) => {
    if (event.inputType === "historyUndo" || event.inputType === "historyRedo") {
      event.preventDefault();
      stepHistory(event.inputType === "historyUndo" ? -1 : 1);
    } else if (allFrom && event.target === allFrom) replacedPhotos = keepOnly(allFrom);
  });
  let replacedPhotos = 0;
  for (const type of ["copy", "cut"]) root.addEventListener(type, (event) => {
    if (!allFrom) return;
    event.preventDefault();
    const text = getValue();
    event.clipboardData.setData("text/plain", text);
    const sources = blocks().filter(isPhoto).map((node) => photos.get(node).src);
    if (sources.length) copyWithPhotos(document, {text, photos:sources.map((src) => () => options.resolve(src))});
    if (type === "cut") deleteAll();
  });
  for (const type of ["pointerdown", "focusin"]) document.addEventListener(type, (event) => {
    if (!allFrom || !(event.target instanceof Element) || event.target.closest("dialog")) return;
    if (type === "focusin" ? event.target !== allFrom : !event.target.closest(".toolbar")) clearAll();
  });

  function textBlock(value) {
    const area = document.createElement("textarea");
    area.className = "text-block";
    area.rows = 1;
    area.value = value;
    area.setAttribute("aria-label", "글 내용");
    area.addEventListener("focus", () => { active = area; });
    area.addEventListener("input", (event) => {
      grow(area);
      changed(Boolean(event.inputType));
      if (replacedPhotos) offerUndo(replacedPhotos);
      replacedPhotos = 0;
    });
    area.addEventListener("keydown", moveBetweenBlocks);
    area.addEventListener("paste", (event) => {
      const data = event.clipboardData;
      const files = Array.from(data.files).filter((file) => file.type.startsWith("image/"));
      const text = data.getData("text/plain");
      if (text) {
        // 이 편집기에서 복사한 사진은 다시 사진으로 붙여 넣습니다.
        const parts = parseBody(text), inFence = !allFrom && fenceRanges(area.value).some(([from, to]) => area.selectionStart > from && area.selectionStart < to);
        if (parts.length === 1 || inFence) return;
        event.preventDefault();
        if (allFrom) deleteAll();
        insertParts(area, parts);
      } else if (files.length) {
        event.preventDefault();
        if (allFrom) deleteAll();
        addFiles(files);
      }
    });
    return area;
  }

  function moveBetweenBlocks(event) {
    const area = event.currentTarget;
    if (event.isComposing || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey || area.selectionStart !== area.selectionEnd) return;
    const list = blocks(), index = list.indexOf(area);
    const atStart = area.selectionStart === 0, atEnd = area.selectionEnd === area.value.length;
    let target = null;
    if (atStart && ["Backspace", "ArrowUp", "ArrowLeft"].includes(event.key)) target = list[index - 1];
    else if (atEnd && ["Delete", "ArrowDown", "ArrowRight"].includes(event.key)) target = list[index + 1];
    if (target) { event.preventDefault(); target.focus(); }
  }

  function photoBlock(photo) {
    const figure = document.createElement("figure");
    figure.className = "photo";
    figure.tabIndex = 0;
    figure.setAttribute("aria-label", "사진. Delete 키로 지우고, Shift와 좌우 화살표로 크기를 바꿉니다.");
    photos.set(figure, photo);

    const frame = document.createElement("div");
    frame.className = "photo-frame";
    const image = document.createElement("img");
    image.alt = "";
    image.draggable = false;
    const missing = document.createElement("p");
    missing.className = "photo-missing";
    missing.hidden = true;
    missing.textContent = "사진을 불러올 수 없습니다. 삭제하고 다시 넣어 주세요.";
    // 사진 높이가 정해진 뒤에 글에 넣을 수 있도록 다 읽었는지 알려 줍니다.
    photo.ready = new Promise((resolve) => {
      const fail = () => { image.hidden = true; missing.hidden = false; resolve(); };
      image.addEventListener("load", resolve);
      image.addEventListener("error", fail);
      options.resolve(photo.src).then((url) => { if (url) image.src = url; else fail(); });
    });

    const tools = document.createElement("div");
    tools.className = "photo-tools";
    const button = (label, title, action) => {
      const node = document.createElement("button");
      node.type = "button";
      node.className = "tool";
      node.textContent = label;
      node.title = title;
      node.addEventListener("click", action);
      tools.append(node);
      return node;
    };
    function showSize() {
      frame.style.width = photo.size ? photo.size + "%" : "";
      frame.classList.toggle("sized", Boolean(photo.size));
    }
    function setSize(size) {
      photo.size = size;
      showSize();
      changed();
    }
    const columnWidth = () => frame.parentElement.clientWidth - parseFloat(getComputedStyle(figure).paddingLeft) * 2;
    const currentSize = () => Math.round(frame.offsetWidth / columnWidth() * 100);
    const limitSize = (size) => String(Math.min(100, Math.max(MIN_PHOTO_WIDTH, Math.round(size))));
    showSize();

    const sizeLabel = document.createElement("span");
    sizeLabel.className = "photo-size";
    sizeLabel.hidden = true;
    const handles = ["nw", "ne", "sw", "se"].map((corner) => {
      const handle = document.createElement("span");
      handle.className = "photo-handle " + corner;
      handle.title = "끌어서 크기 조절";
      handle.addEventListener("pointerdown", (event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        figure.draggable = false;
        handle.setPointerCapture(event.pointerId);
        const startX = event.clientX, startWidth = frame.offsetWidth, column = columnWidth(), before = photo.size;
        const side = corner.endsWith("e") ? 1 : -1;
        root.classList.add("resizing");
        // 사진이 가운데에 있어 양쪽으로 같이 커지므로, 움직인 거리의 두 배만큼 바꿉니다.
        const move = (moved) => {
          photo.size = moved.clientX === startX ? before : limitSize((startWidth + (moved.clientX - startX) * 2 * side) / column * 100);
          keepView(showSize);
          sizeLabel.textContent = photo.size ? photo.size + "%" : "원본";
          sizeLabel.hidden = false;
        };
        const finish = () => {
          handle.removeEventListener("pointermove", move);
          handle.removeEventListener("pointerup", finish);
          handle.removeEventListener("pointercancel", cancel);
          sizeLabel.hidden = true;
          root.classList.remove("resizing");
          figure.draggable = figure === selected;
          if (photo.size !== before) changed();
        };
        const cancel = () => { photo.size = before; showSize(); finish(); };
        handle.addEventListener("pointermove", move);
        handle.addEventListener("pointerup", finish);
        handle.addEventListener("pointercancel", cancel);
      });
      return handle;
    });
    button("복사", "이 사진만 복사하기", () => copyWithPhotos(document, {photos:[() => options.resolve(photo.src)]}));
    button("원본 크기", "사진을 원래 크기로 되돌리기", () => setSize(""));
    button("↑ 위로", "한 문단 위로 옮기기", () => shift(figure, -1));
    button("↓ 아래로", "한 문단 아래로 옮기기", () => shift(figure, 1));
    button("삭제", "사진 빼기", () => removePhoto(figure)).classList.add("photo-delete");

    const caption = document.createElement("input");
    caption.className = "photo-caption";
    caption.value = photo.caption;
    caption.maxLength = 200;
    caption.placeholder = "사진 설명 (선택)";
    caption.setAttribute("aria-label", "사진 설명");
    caption.addEventListener("input", () => { photo.caption = caption.value; photo.shown = true; changed(true); });
    caption.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.isComposing) { event.preventDefault(); figure.nextElementSibling.focus(); }
    });
    // 설명 칸에서 글자를 끌어 선택할 때 사진이 끌려가지 않게 합니다.
    caption.addEventListener("focus", () => { figure.draggable = false; });
    caption.addEventListener("blur", () => { figure.draggable = figure === selected; });

    const toolRail = document.createElement("div");
    toolRail.className = "photo-rail";
    toolRail.append(tools);
    frame.append(image, missing, ...handles, sizeLabel);
    figure.append(toolRail, frame, caption);
    // 누르거나 키보드로 옮겨 온 사진 하나만 고칠 수 있습니다.
    figure.addEventListener("focus", () => select(figure));
    figure.addEventListener("mousedown", (event) => {
      if (event.target === figure) { event.preventDefault(); select(null); } // 사진 옆 빈 곳
      else if (frame.contains(event.target)) figure.focus({preventScroll:true});
    });
    figure.addEventListener("keydown", (event) => {
      if (event.target !== figure) return;
      const list = blocks(), index = list.indexOf(figure);
      if (event.shiftKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
        event.preventDefault();
        setSize(limitSize(currentSize() + (event.key === "ArrowRight" ? 5 : -5)));
      } else if (event.key === "Escape") { event.preventDefault(); figure.blur(); select(null); }
      else if (event.key === "Backspace" || event.key === "Delete") { event.preventDefault(); removePhoto(figure); }
      else if (event.key === "ArrowUp" || event.key === "ArrowLeft") { event.preventDefault(); caret(list[index - 1], Infinity); }
      else if (event.key === "ArrowDown" || event.key === "ArrowRight" || event.key === "Enter") { event.preventDefault(); caret(list[index + 1], 0); }
    });
    figure.addEventListener("dragstart", (event) => {
      dragged = figure;
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("application/x-gmrtor-photo", "1");
      figure.classList.add("dragging");
    });
    figure.addEventListener("dragend", () => { dragged = null; marker.hidden = true; figure.classList.remove("dragging"); });
    return figure;
  }

  // 커서 자리를 먼저 정합니다. 새 글 칸은 커서가 끝에 있어, 먼저 focus 하면 화면이 맨 아래로 내려갑니다.
  function caret(area, position, focusOptions) {
    const at = Math.min(position, area.value.length);
    area.setSelectionRange(at, at);
    area.focus(focusOptions);
  }

  // 사진 앞뒤에는 늘 글 칸이 하나씩 있도록 맞춥니다.
  function tidy() {
    let node = root.firstElementChild;
    if (!isText(node)) root.prepend(textBlock(""));
    for (node = root.firstElementChild; node && (isText(node) || isPhoto(node)); node = node.nextElementSibling) {
      const next = node.nextElementSibling;
      if (isText(node) && isText(next)) {
        const head = trimLines(node.value), tail = trimLines(next.value);
        const focused = document.activeElement === next, position = next.selectionStart;
        node.value = [head, tail].filter(Boolean).join("\n\n");
        if (active === next) active = node;
        next.remove();
        if (focused) caret(node, (head && tail ? head.length + 2 : head.length) + position, {preventScroll:true});
        node = node.previousElementSibling || root.firstElementChild;
        if (isText(node) && isText(node.nextElementSibling)) continue;
      } else if (isPhoto(node) && !isText(next)) node.after(textBlock(""));
    }
    const list = texts();
    list.forEach((area) => {
      area.placeholder = list.length === 1 ? "여기에 글을 작성하세요. 사진은 ‘사진’ 버튼을 누르거나 끌어다 놓거나 Ctrl+V로 넣을 수 있습니다." : "여기에 글 쓰기";
      area.classList.toggle("only", list.length === 1);
      grow(area);
    });
    if (!active || !active.isConnected) active = list[list.length - 1];
  }

  // 코드 블록 안이면 그 블록 뒤로 자리를 옮깁니다.
  function safeOffset(text, offset) {
    const fence = fenceRanges(text).find(([from, to]) => offset > from && offset < to);
    return fence ? fence[1] : offset;
  }

  function place(nodes, area, offset) {
    const at = safeOffset(area.value, offset);
    const after = textBlock(trimLines(area.value.slice(at)));
    area.value = area.value.slice(0, at).replace(/\s+$/, "");
    area.after(...nodes, after);
    tidy();
    return nodes[nodes.length - 1].nextElementSibling;
  }

  async function insertParts(area, parts) {
    const head = area.value.slice(0, area.selectionStart), tail = area.value.slice(area.selectionEnd);
    const nodes = parts.slice(1).map((part) => typeof part === "string" ? textBlock(trimLines(part)) : photoBlock(part));
    const last = nodes[nodes.length - 1], end = last.value.length;
    last.value += tail;
    await Promise.all(nodes.filter(isPhoto).map((node) => photos.get(node).ready));
    if (!area.isConnected) return;
    keepView(() => {
      area.value = head + parts[0].trimEnd();
      area.after(...nodes);
      tidy();
      caret(last, end, {preventScroll:true});
    });
    reveal(nodes.filter(isPhoto).pop());
    changed();
  }

  function shift(figure, direction) {
    const list = blocks(), index = list.indexOf(figure), area = list[index + direction];
    const text = area.value;
    if (text.trim()) {
      const fences = fenceRanges(text);
      const breaks = Array.from(text.matchAll(/\n[ \t]*\n/g), (match) => match.index).filter((at) => !fences.some(([from, to]) => at > from && at < to));
      const inside = breaks.filter((at) => text.slice(0, at).trim() && text.slice(at).trim());
      place([figure], area, direction < 0 ? (inside.length ? inside[inside.length - 1] : 0) : (inside.length ? inside[0] : text.length));
    } else {
      const other = list[index + 2 * direction];
      if (!other) return;
      if (direction < 0) other.before(figure); else other.after(figure);
      tidy();
    }
    figure.scrollIntoView({block:"nearest"});
    figure.focus({preventScroll:true});
    changed();
  }

  async function removePhoto(figure) {
    if (!await options.confirmRemove() || !figure.isConnected) return;
    const previous = figure.previousElementSibling;
    const position = trimLines(previous.value).length;
    keepView(() => {
      figure.remove();
      tidy();
      caret(previous, position, {preventScroll:true});
    });
    changed();
    undoText.textContent = "사진을 뺐습니다. ";
    undoBar.hidden = false;
  }

  async function addFiles(files, target) {
    const area = target ? target.area : active;
    const offset = target ? target.offset : area.selectionEnd;
    clearAll();
    options.onStatus(files.length > 1 ? "사진 " + files.length + "장을 준비하고 있습니다." : "사진을 준비하고 있습니다.");
    root.inert = true;
    const added = [], errors = [];
    let kept = true;
    for (const file of files) {
      try {
        const saved = await draftImages.put(await prepareImage(file));
        kept = kept && saved.kept;
        added.push(photoBlock({caption:"", src:"draft-image:" + saved.id, size:"", shown:true}));
      } catch (error) { errors.push(error.message); }
    }
    if (added.length) {
      await Promise.all(added.map((figure) => photos.get(figure).ready));
      keepView(() => {
        if (area.isConnected) place(added, area, offset);
        else { root.append(...added); tidy(); }
      });
      reveal(added[0]);
      changed();
      options.onPhotoAdded();
    }
    root.inert = false;
    if (added.length && area.isConnected) caret(added[added.length - 1].nextElementSibling, 0, {preventScroll:true});
    if (errors.length) options.onStatus(errors.join(" "), true);
    else if (!kept) options.onStatus("사진을 넣었지만 이 브라우저에 보관하지 못했습니다. 창을 닫기 전에 글을 저장해 주세요.", true);
    else options.onStatus("사진을 넣었습니다. 글을 저장하기 전까지는 공개되지 않습니다.");
  }

  /* 끌어다 놓기: 가장 가까운 줄의 앞이나 뒤에 넣습니다. */
  function lineTop(area, offset) {
    const style = getComputedStyle(area), mirror = document.createElement("div"), end = document.createElement("span");
    for (const name of ["font", "letterSpacing", "lineHeight", "padding", "border", "boxSizing", "wordBreak", "overflowWrap", "tabSize"]) mirror.style[name] = style[name];
    Object.assign(mirror.style, {position:"absolute", visibility:"hidden", whiteSpace:"pre-wrap", top:"0", left:"0", width:area.offsetWidth + "px"});
    end.textContent = "\u200b";
    mirror.append(area.value.slice(0, offset), end);
    root.append(mirror);
    const top = end.offsetTop, height = end.offsetHeight;
    mirror.remove();
    return {top:area.offsetTop + top, bottom:area.offsetTop + top + height};
  }

  function dropTarget(event) {
    const list = blocks();
    const node = list.find((item) => event.clientY <= item.getBoundingClientRect().bottom) || list[list.length - 1];
    if (isPhoto(node)) {
      const box = node.getBoundingClientRect(), above = event.clientY < box.top + box.height / 2;
      const area = above ? node.previousElementSibling : node.nextElementSibling;
      return {area, offset:above ? area.value.length : 0, y:above ? node.offsetTop - 4 : node.offsetTop + node.offsetHeight + 4};
    }
    let offset = node.value.length;
    const box = node.getBoundingClientRect();
    if (document.caretPositionFromPoint) {
      const found = document.caretPositionFromPoint(Math.min(Math.max(event.clientX, box.left + 4), box.right - 4), Math.min(Math.max(event.clientY, box.top + 4), box.bottom - 4));
      if (found && found.offsetNode === node) offset = found.offset;
    } else offset = event.clientY < box.top + box.height / 2 ? 0 : node.value.length;
    const start = node.value.lastIndexOf("\n", offset - 1) + 1;
    const newline = node.value.indexOf("\n", offset), end = newline < 0 ? node.value.length : newline;
    const startLine = lineTop(node, start), endLine = lineTop(node, end), y = event.clientY - root.getBoundingClientRect().top + root.scrollTop;
    const before = Math.abs(y - startLine.top) < Math.abs(y - endLine.bottom);
    const at = safeOffset(node.value, before ? start : end);
    return {area:node, offset:at, y:at === start && before ? startLine.top : lineTop(node, at).bottom};
  }

  const carriesFiles = (event) => Array.from(event.dataTransfer.types).includes("Files");
  root.addEventListener("dragover", (event) => {
    if (!dragged && !carriesFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = dragged ? "move" : "copy";
    marker.style.top = dropTarget(event).y + "px";
    marker.hidden = false;
  });
  root.addEventListener("dragleave", (event) => { if (!root.contains(event.relatedTarget)) marker.hidden = true; });
  root.addEventListener("drop", (event) => {
    if (!dragged && !carriesFiles(event)) return;
    event.preventDefault();
    marker.hidden = true;
    const target = dropTarget(event);
    if (dragged) {
      const figure = dragged;
      place([figure], target.area, target.offset);
      figure.focus({preventScroll:true});
      changed();
    } else addFiles(Array.from(event.dataTransfer.files), target);
  });
  // 편집 칸 밖에 놓은 사진 때문에 페이지가 사진으로 바뀌어 글을 잃지 않게 합니다.
  for (const type of ["dragover", "drop"]) document.addEventListener(type, (event) => { if (carriesFiles(event)) event.preventDefault(); });
  root.addEventListener("mousedown", (event) => {
    if (event.target !== root) return;
    event.preventDefault();
    const list = texts();
    caret(list[list.length - 1], Infinity);
  });

  const undoButton = document.createElement("button");
  undoButton.type = "button";
  undoButton.className = "tool";
  undoButton.textContent = "되돌리기";
  undoButton.addEventListener("click", () => stepHistory(-1));
  const undoText = document.createElement("span");
  undoBar.append(undoText, undoButton);
  root.after(undoBar);

  function getValue() {
    return joinBody(blocks().map((node) => isText(node) ? node.value : photos.get(node)));
  }

  function render(parts) {
    select(null);
    clearAll();
    active = null;
    root.replaceChildren(...parts.map((part) => typeof part === "string" ? textBlock(part) : photoBlock({...part})), marker);
    tidy();
  }

  // 다른 글을 열 때 씁니다. 앞 글의 되돌리기 기록은 이어지지 않습니다.
  function setValue(source) {
    const parts = parseBody(source);
    undoBar.hidden = true;
    render(parts.length > 1 ? parts.map((part) => typeof part === "string" ? trimLines(part) : part) : parts);
    history = [snapshot()];
    position = 0;
    lastTyped = 0;
  }

  setValue("");
  return {getValue, setValue, addFiles, activeText:() => active, isAllSelected:() => Boolean(allFrom)};
}

/* ---------- 미리보기 ---------- */

// 실제 글 페이지(_layouts/post.html)와 같은 모양의 문서를 만듭니다.
const escapeHtml = (value) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// 글 내용을 HTML로 바꿉니다. 미리보기와 나만 보기 글 페이지가 함께 씁니다.
async function renderPostBody(body, resolve) {
  const escape = escapeHtml;
  const pieces = await Promise.all(parseBody(body).map(async (part) => {
    if (typeof part === "string") {
      const fences = fenceRanges(part);
      return part.replace(/^## (.+)\n\{: \.part data-date="(\d{4}-\d{2}-\d{2})"\}[ \t]*$/gm, (all, title, date, at) =>
        fences.some(([from, to]) => at >= from && at < to) ? all : '\n<h2 class="part" data-date="' + date + '">' + marked.parseInline(title) + "</h2>\n");
    }
    const url = await resolve(part.src), size = part.size ? ' style="--w:' + part.size + '"' : "";
    const image = (extra) => '<img src="' + escape(url) + '" alt="' + escape(part.caption) + '"' + extra + ">";
    return part.caption && part.shown ? "<figure" + size + ">" + image("") + "<figcaption>" + escape(part.caption) + "</figcaption></figure>" : "<p>" + image(size) + "</p>";
  }));
  return marked.parse(pieces.join("\n\n"), {gfm:true, breaks:true});
}

async function previewDocument(post, resolve) {
  const escape = escapeHtml, content = await renderPostBody(post.body, resolve);
  const category = escape(post.category);
  const info = [["난이도", post.difficulty], ["출처", post.source], ["사용한 도구", post.tools]].filter((item) => item[1]);
  return '<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
    + '<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/pretendard@1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.css">'
    + '<link rel="stylesheet" href="/assets/site.css"><style>.topbar,.meta{pointer-events:none}</style></head><body><div class="wrap">'
    + '<header class="topbar"><span class="brand">GMRTOR</span><span class="back">← ' + category + " 글 목록</span></header>"
    + '<main class="article"><div class="meta"><span class="category">' + category + "</span><time>" + escape(post.date.replace(/-/g, ".")) + "</time></div>"
    + "<h1>" + escape(post.title || "제목 없는 글") + "</h1>" + (post.description ? '<p class="lede">' + escape(post.description) + "</p>" : "")
    + (info.length ? '<dl class="post-info">' + info.map(([name, value]) => "<div><dt>" + name + "</dt><dd>" + escape(value) + "</dd></div>").join("") + "</dl>" : "")
    + (post.tags.length ? '<div class="tags post-tags">' + post.tags.map((tag) => '<span class="tag">#' + escape(tag) + "</span>").join("") + "</div>" : "")
    + '<div class="article-body"><details class="toc" id="toc" hidden><summary>목차</summary><ol></ol></details>'
    + '<article class="content">' + content + "</article></div></main></div></body></html>";
}
