/* 글 관리의 구글 로그인입니다. assets/vendor/firebase-login.js 는 이 파일을 묶은 것입니다.
   묶는 방법: npm i firebase@13.5.1 esbuild 를 한 폴더에서
   esbuild _firebase/login.js --bundle --minify --format=iife --global-name=ownerLogin --outfile=assets/vendor/firebase-login.js

   Firestore 의 owner/keys 문서 하나만 씁니다. 주인 계정만 읽고 쓰도록 Firestore 규칙으로 막습니다.
   - github: GitHub에 글을 올리는 토큰. 만료되면 새 토큰으로 바꿉니다.
   - secret: 임시저장, 보관함, 나만 보기 글을 잠그는 값. 한 번 정하면 바꾸지 않습니다. 바꾸면 예전 글을 열 수 없습니다. */
import {initializeApp} from "firebase/app";
import {initializeAuth, inMemoryPersistence, browserPopupRedirectResolver, GoogleAuthProvider, signInWithPopup, signOut} from "firebase/auth";
import {getFirestore, doc, getDoc, runTransaction} from "firebase/firestore/lite";

const app = initializeApp(window.FIREBASE_CONFIG);
// 구글 로그인 상태는 브라우저에 남기지 않습니다. 필요한 값만 받고 바로 끝냅니다.
export const auth = initializeAuth(app, {persistence:inMemoryPersistence, popupRedirectResolver:browserPopupRedirectResolver});
export const db = getFirestore(app);
const keys = () => doc(db, "owner", "keys");

export async function signIn() {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({prompt:"select_account"});
  auth.languageCode = "ko";
  await signInWithPopup(auth, provider);
}
export const leave = () => signOut(auth);
export async function read() {
  const saved = await getDoc(keys());
  return saved.exists() ? saved.data() : null;
}
/* 이미 정해 둔 secret 은 덮어쓰지 않고, 실제로 저장된 값을 돌려줍니다. */
export function save({github, secret}) {
  return runTransaction(db, async (transaction) => {
    const saved = await transaction.get(keys());
    const next = {github, secret:saved.exists() && saved.data().secret || secret};
    transaction.set(keys(), next);
    return next;
  });
}
