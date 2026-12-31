/* 나만 보기 글을 잠그고 엽니다. 글 관리와 글 페이지가 함께 씁니다.

   저장소가 공개라서 본문과 사진은 암호화한 것만 올립니다.
   - 잠그기: 글마다 새 AES 키로 암호화하고, 그 키를 공개 키(RSA)로 감쌉니다.
   - 열기: 개인 키가 필요합니다. 개인 키는 토큰으로 만든 키로 암호화해 private-key.json 에 둡니다.
   토큰을 새로 만들면, 전에 로그인했던 브라우저에 남은 개인 키로 새 토큰용 항목을 더합니다.
   구글로 로그인하면 토큰 대신 Firebase 에 둔 잠금 값(secret)을 쓰므로, 토큰을 바꿔도 그대로 열립니다. */
const privatePosts = (() => {
  const REPO_FILE = "https://api.github.com/repos/chansu8472-cpu/chansu8472-cpu.github.io/contents/private-key.json";
  const BACKUP = "gmrtor-private-key";
  const RSA = {name:"RSA-OAEP", hash:"SHA-256"}, WRAPPED = 384;
  const encoder = new TextEncoder(), decoder = new TextDecoder();
  let publicKey = null, privateKey = null;

  function toText(bytes) {
    let binary = "";
    for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  const toBytes = (text) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (char) => char.charCodeAt(0));

  async function tokenKey(secret) {
    const material = await crypto.subtle.importKey("raw", encoder.encode(secret), "HKDF", false, ["deriveKey", "deriveBits"]);
    const params = (info) => ({name:"HKDF", hash:"SHA-256", salt:new Uint8Array(16), info:encoder.encode(info)});
    return {
      mark:toText(new Uint8Array(await crypto.subtle.deriveBits(params("gmrtor private post mark v1"), material, 64))),
      key:await crypto.subtle.deriveKey(params("gmrtor private post key v1"), material, {name:"AES-GCM", length:256}, false, ["encrypt", "decrypt"])
    };
  }

  async function readFile(token) {
    const response = await fetch(REPO_FILE + "?_=" + Date.now(), {headers:{Accept:"application/vnd.github+json", Authorization:"Bearer " + token}, cache:"no-store"});
    if (response.status === 404) return null;
    if (!response.ok) throw Object.assign(new Error("GitHub에서 열쇠를 가져오지 못했습니다."), {status:response.status});
    const file = await response.json();
    return {sha:file.sha, ...JSON.parse(atob(file.content.replace(/\s/g, "")))};
  }
  async function writeFile(token, message, keys, sha) {
    const response = await fetch(REPO_FILE, {method:"PUT", headers:{Accept:"application/vnd.github+json", Authorization:"Bearer " + token, "Content-Type":"application/json"},
      body:JSON.stringify({message, branch:"main", content:btoa(JSON.stringify(keys, null, 1) + "\n"), ...(sha ? {sha} : {})})});
    if (!response.ok) throw Object.assign(new Error("나만 보기 글의 열쇠를 저장하지 못했습니다."), {status:response.status});
  }

  async function wrap(secret, pkcs8) {
    const {mark, key} = await tokenKey(secret), iv = crypto.getRandomValues(new Uint8Array(12));
    return {mark, iv:toText(iv), data:toText(new Uint8Array(await crypto.subtle.encrypt({name:"AES-GCM", iv}, key, pkcs8)))};
  }
  async function unwrap(secret, file) {
    const {mark, key} = await tokenKey(secret), item = file.wraps.find((entry) => entry.mark === mark);
    return item ? new Uint8Array(await crypto.subtle.decrypt({name:"AES-GCM", iv:toBytes(item.iv)}, key, toBytes(item.data))) : null;
  }
  const importPublic = (spki) => crypto.subtle.importKey("spki", toBytes(spki), RSA, false, ["encrypt"]);
  async function use(file, pkcs8) {
    publicKey = await importPublic(file.public);
    privateKey = await crypto.subtle.importKey("pkcs8", pkcs8, RSA, false, ["decrypt"]);
  }

  // 글 페이지에서 씁니다. 이 토큰으로 열 수 없으면 false 를 돌려줍니다.
  async function unlock(token, secret = token) {
    const file = await readFile(token), pkcs8 = file && await unwrap(secret, file);
    if (!pkcs8) return false;
    await use(file, pkcs8);
    return true;
  }

  // 글 관리에서 씁니다. 열쇠가 없으면 만들고, 새 토큰이면 이 브라우저에 남은 열쇠로 새 항목을 더합니다.
  async function prepare(token, secret = token) {
    for (let attempt = 0; ; attempt++) {
      try {
        const file = await readFile(token);
        if (!file) {
          const pair = await crypto.subtle.generateKey({...RSA, modulusLength:WRAPPED * 8, publicExponent:new Uint8Array([1, 0, 1])}, true, ["encrypt", "decrypt"]);
          const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
          const keys = {public:toText(new Uint8Array(await crypto.subtle.exportKey("spki", pair.publicKey))), wraps:[await wrap(secret, pkcs8)]};
          await writeFile(token, "Add private post key", keys);
          await use(keys, pkcs8);
          backup(keys, pkcs8);
          return true;
        }
        let pkcs8 = await unwrap(secret, file);
        if (!pkcs8) {
          const saved = JSON.parse(localStorage.getItem(BACKUP) || "null");
          if (!saved || saved.public !== file.public) return false;
          pkcs8 = toBytes(saved.key);
          await writeFile(token, "Update private post key", {public:file.public, wraps:[...file.wraps, await wrap(secret, pkcs8)]}, file.sha);
        }
        await use(file, pkcs8);
        backup(file, pkcs8);
        return true;
      } catch (error) {
        // 다른 브라우저가 동시에 저장했으면 새로 읽어 다시 합니다.
        if ((error.status !== 409 && error.status !== 422) || attempt >= 2) throw error;
      }
    }
  }
  function backup(file, pkcs8) {
    try { localStorage.setItem(BACKUP, JSON.stringify({public:file.public, key:toText(pkcs8)})); } catch (_) {}
  }

  // 앞 384바이트는 감싼 AES 키, 다음 12바이트는 iv, 나머지는 암호문입니다.
  async function sealBytes(bytes) {
    if (!publicKey) throw new Error("나만 보기 글의 열쇠가 없어 저장하지 않았습니다. 새로고침한 뒤 다시 시도해 주세요.");
    const key = await crypto.subtle.generateKey({name:"AES-GCM", length:256}, true, ["encrypt"]), iv = crypto.getRandomValues(new Uint8Array(12));
    const wrapped = new Uint8Array(await crypto.subtle.encrypt(RSA, publicKey, await crypto.subtle.exportKey("raw", key)));
    const data = new Uint8Array(await crypto.subtle.encrypt({name:"AES-GCM", iv}, key, bytes));
    const sealed = new Uint8Array(WRAPPED + 12 + data.length);
    sealed.set(wrapped); sealed.set(iv, WRAPPED); sealed.set(data, WRAPPED + 12);
    return sealed;
  }
  async function openBytes(buffer) {
    if (!privateKey) throw new Error("이 토큰으로는 나만 보기 글을 열 수 없습니다.");
    const sealed = new Uint8Array(buffer);
    const key = await crypto.subtle.importKey("raw", await crypto.subtle.decrypt(RSA, privateKey, sealed.subarray(0, WRAPPED)), "AES-GCM", false, ["decrypt"]);
    return crypto.subtle.decrypt({name:"AES-GCM", iv:sealed.subarray(WRAPPED, WRAPPED + 12)}, key, sealed.subarray(WRAPPED + 12));
  }

  const TYPES = {jpg:"image/jpeg", jpeg:"image/jpeg", png:"image/png", gif:"image/gif", webp:"image/webp", avif:"image/avif", bmp:"image/bmp"};
  const urls = new Map();
  // 잠긴 사진(.sealed)을 열어 화면에 보일 주소를 만듭니다.
  function imageUrl(path, address) {
    if (!urls.has(path)) {
      const opened = openImage(path, address).then((blob) => URL.createObjectURL(blob));
      opened.catch(() => urls.delete(path));
      urls.set(path, opened);
    }
    return urls.get(path);
  }
  async function openImage(path, address) {
    const response = await fetch(address);
    if (!response.ok) throw new Error("사진을 불러오지 못했습니다.");
    return new Blob([await openBytes(await response.arrayBuffer())], {type:TYPES[path.replace(/\.sealed$/, "").split(".").pop().toLowerCase()] || "application/octet-stream"});
  }

  return {
    unlock, prepare, openImage, imageUrl,
    usePublic:async (spki) => { publicKey = await importPublic(spki); },
    ready:() => Boolean(publicKey && privateKey),
    forget() { publicKey = privateKey = null; urls.forEach((url) => url.then(URL.revokeObjectURL, () => {})); urls.clear(); },
    sealText:async (text) => toText(await sealBytes(encoder.encode(text))),
    openText:async (parts) => (await Promise.all(parts.map(async (part) => decoder.decode(await openBytes(toBytes(part)))))).join("\n\n"),
    sealImage:async (blob) => new Blob([await sealBytes(await blob.arrayBuffer())])
  };
})();
if (typeof module !== "undefined") module.exports = privatePosts;
